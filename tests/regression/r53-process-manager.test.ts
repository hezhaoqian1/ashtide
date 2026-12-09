import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ensureViteServer,
  findFreePort,
  isPortListening,
  killProcessTree,
  probeAshtideHttp,
} from '../../tools/playtest/process-manager.ts';
import {
  createEndPhaseHeapTracker,
  finalizeEndHeapBeforeGetResult,
  getProjectRoot,
} from '../../tools/playtest/runner.ts';
import { createViteQaConfig } from '../../tools/playtest/vite-qa.config.ts';

const VALID_ASHTIDE_HTML =
  '<!doctype html><html><head><title>灰潮 · Ashtide</title></head><body><script type="module" src="/src/main.ts"></script></body></html>';
const FOREIGN_APP_HTML =
  '<!doctype html><html><head><title>Foreign Service</title></head><body><p>Not Ashtide</p></body></html>';

interface ManagedHttpServer {
  readonly server: Server;
  listen(port: number): Promise<number>;
  close(): Promise<void>;
}

function createManagedHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): ManagedHttpServer {
  const server = createServer((req, res) => {
    handler(req, res);
  });

  let closed = false;
  let listening = false;

  return {
    server,
    listen(port: number): Promise<number> {
      return new Promise<number>((resolvePort, rejectPort) => {
        server.once('error', rejectPort);
        server.listen(port, '127.0.0.1', () => {
          listening = true;
          const addr = server.address();
          if (addr === null || typeof addr === 'string') {
            rejectPort(new Error('Failed to resolve bound HTTP test server port'));
            return;
          }
          resolvePort(addr.port);
        });
      });
    },
    async close(): Promise<void> {
      if (closed || !listening) {
        return;
      }
      closed = true;
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    },
  };
}

function createFakeViteProjectRoot(viteScriptSource: string): string {
  const fakeRoot = mkdtempSync(join(tmpdir(), 'ashtide-r53-pm-'));
  const viteBinDir = join(fakeRoot, 'node_modules', 'vite', 'bin');
  mkdirSync(viteBinDir, { recursive: true });
  writeFileSync(join(viteBinDir, 'vite.js'), viteScriptSource, 'utf8');
  return fakeRoot;
}

describe('R53-P Process-Manager & Runner Hardening Regressions', () => {
  it('[R53-3] probeAshtideHttp reads X-Ashtide-Qa-Instance cleanly and createViteQaConfig emits it when ASHTIDE_QA_INSTANCE is set', async () => {
    const expectedRoot = resolve(getProjectRoot());

    // 1. Pure factory preserves COOP/COEP/X-Ashtide-Qa-Root and emits X-Ashtide-Qa-Instance only when set
    const prevEnvInstance = process.env['ASHTIDE_QA_INSTANCE'];
    try {
      delete process.env['ASHTIDE_QA_INSTANCE'];

      const withoutInstance = createViteQaConfig('16786', expectedRoot);
      expect(withoutInstance.server.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(withoutInstance.server.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(withoutInstance.server.headers['X-Ashtide-Qa-Root']).toBe(expectedRoot);
      expect(withoutInstance.server.headers['X-Ashtide-Qa-Instance']).toBeUndefined();
      expect(withoutInstance.preview.headers['X-Ashtide-Qa-Instance']).toBeUndefined();

      const blankInstance = createViteQaConfig('16786', expectedRoot, '   ');
      expect(blankInstance.server.headers['X-Ashtide-Qa-Instance']).toBeUndefined();
      expect(blankInstance.preview.headers['X-Ashtide-Qa-Instance']).toBeUndefined();

      const explicitInstance = createViteQaConfig('16786', expectedRoot, '  qa-explicit-42  ');
      expect(explicitInstance.server.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(explicitInstance.server.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(explicitInstance.server.headers['X-Ashtide-Qa-Root']).toBe(expectedRoot);
      expect(explicitInstance.server.headers['X-Ashtide-Qa-Instance']).toBe('qa-explicit-42');
      expect(explicitInstance.preview.headers['X-Ashtide-Qa-Instance']).toBe('qa-explicit-42');

      process.env['ASHTIDE_QA_INSTANCE'] = 'qa-env-inst-99';
      const fromEnvConfig = createViteQaConfig('16786', expectedRoot);
      expect(fromEnvConfig.server.headers['X-Ashtide-Qa-Instance']).toBe('qa-env-inst-99');
      expect(fromEnvConfig.preview.headers['X-Ashtide-Qa-Instance']).toBe('qa-env-inst-99');
    } finally {
      if (prevEnvInstance === undefined) {
        delete process.env['ASHTIDE_QA_INSTANCE'];
      } else {
        process.env['ASHTIDE_QA_INSTANCE'] = prevEnvInstance;
      }
    }

    // 2. probeAshtideHttp reads X-Ashtide-Qa-Instance over real HTTP (absent -> null, present -> exact string)
    let currentStatus = 200;
    let currentHeaders: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      ...createViteQaConfig('0', expectedRoot, '').server.headers,
    };

    const mockServer = createManagedHttpServer((_req, res) => {
      res.writeHead(currentStatus, { Connection: 'close', ...currentHeaders });
      res.end(VALID_ASHTIDE_HTML);
    });

    try {
      const boundPort = await mockServer.listen(0);
      const baseUrl = `http://127.0.0.1:${boundPort}`;

      const absentProbe = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
      expect(absentProbe.ok).toBe(true);
      expect(absentProbe.isAshtide).toBe(true);
      expect(absentProbe.hasCrossOriginIsolation).toBe(true);
      expect(absentProbe.matchesQaRoot).toBe(true);
      expect(absentProbe.instanceId).toBeNull();

      currentHeaders = {
        'Content-Type': 'text/html; charset=utf-8',
        ...createViteQaConfig('0', expectedRoot, 'qa-sibling-alpha-7').server.headers,
      };
      const presentProbe = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
      expect(presentProbe.ok).toBe(true);
      expect(presentProbe.isAshtide).toBe(true);
      expect(presentProbe.hasCrossOriginIsolation).toBe(true);
      expect(presentProbe.matchesQaRoot).toBe(true);
      expect(presentProbe.instanceId).toBe('qa-sibling-alpha-7');

      currentStatus = 503;
      const errProbe = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
      expect(errProbe.ok).toBe(false);
      expect(errProbe.instanceId).toBeNull();
    } finally {
      await mockServer.close();
    }
  });

  it('[R53-3] ensureViteServer never claims ownedByUs=true when a sibling QA server wins the TOCTOU race and reuses it in <1500ms', async () => {
    const targetPort = await findFreePort();
    const siblingInstanceId = 'qa-sibling-winner-live';

    let siblingServer: ManagedHttpServer | null = null;
    let coordServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let spawnedPid: number | null = null;

    try {
      let fakeRootResolved = '';
      siblingServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': siblingInstanceId,
        });
        res.end(VALID_ASHTIDE_HTML);
      });

      let siblingBound = false;
      coordServer = createManagedHttpServer((_req, res) => {
        if (siblingBound) {
          res.writeHead(200, { Connection: 'close' });
          res.end('ok');
          return;
        }
        siblingBound = true;
        void siblingServer!
          .listen(targetPort)
          .then(() => {
            res.writeHead(200, { Connection: 'close' });
            res.end('bound');
          })
          .catch((err) => {
            res.writeHead(500, { Connection: 'close' });
            res.end(String(err));
          });
      });

      const coordPort = await coordServer.listen(0);
      const markerFileName = 'seen-instance.txt';
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const http = require('node:http');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(markerFileName)}), process.env.ASHTIDE_QA_INSTANCE || '', 'utf8');`,
          `http.get('http://127.0.0.1:${coordPort}/bind', (res) => { res.resume(); }).on('error', () => {});`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      const handle = await ensureViteServer(fakeRoot, targetPort);
      spawnedPid = handle.pid;
      const elapsedMs = Date.now() - startedAt;

      expect(handle.ownedByUs).toBe(false);
      expect(handle.pid).toBeNull();
      expect(handle.port).toBe(targetPort);
      expect(handle.baseUrl).toBe(`http://127.0.0.1:${targetPort}`);
      expect(elapsedMs).toBeLessThan(1_500);

      const markerPath = join(fakeRoot, markerFileName);
      expect(existsSync(markerPath)).toBe(true);
      const childInstanceId = readFileSync(markerPath, 'utf8').trim();
      expect(childInstanceId.length).toBeGreaterThan(0);
      expect(childInstanceId).not.toBe(siblingInstanceId);

      // Stopping a reused handle must never disturb or wait on the sibling QA server
      const stopStart = Date.now();
      await handle.stop();
      expect(Date.now() - stopStart).toBeLessThan(500);

      const afterStopProbe = await probeAshtideHttp(handle.baseUrl, 1_500, fakeRootResolved);
      expect(afterStopProbe.ok).toBe(true);
      expect(afterStopProbe.instanceId).toBe(siblingInstanceId);
    } finally {
      if (spawnedPid !== null) {
        killProcessTree(spawnedPid);
      }
      await siblingServer?.close();
      await coordServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R53-3] ensureViteServer recovers cleanly when duplicate child exits early (EADDRINUSE) after sibling QA server wins the port', async () => {
    const targetPort = await findFreePort();
    const siblingInstanceId = 'qa-sibling-winner-eaddrinuse';

    let siblingServer: ManagedHttpServer | null = null;
    let coordServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;

    try {
      let fakeRootResolved = '';
      siblingServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': siblingInstanceId,
        });
        res.end(VALID_ASHTIDE_HTML);
      });

      coordServer = createManagedHttpServer((_req, res) => {
        void siblingServer!
          .listen(targetPort)
          .then(() => {
            res.writeHead(200, { Connection: 'close' });
            res.end('bound');
          })
          .catch((err) => {
            res.writeHead(500, { Connection: 'close' });
            res.end(String(err));
          });
      });

      const coordPort = await coordServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          `http.get('http://127.0.0.1:${coordPort}/bind', (res) => {`,
          '  res.resume();',
          "  res.on('end', () => process.exit(1));",
          "}).on('error', () => process.exit(1));",
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      const handle = await ensureViteServer(fakeRoot, targetPort);
      const elapsedMs = Date.now() - startedAt;

      expect(handle.ownedByUs).toBe(false);
      expect(handle.pid).toBeNull();
      expect(handle.port).toBe(targetPort);
      expect(elapsedMs).toBeLessThan(1_500);
      await handle.stop();
    } finally {
      await siblingServer?.close();
      await coordServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R53-3] ensureViteServer sets ownedByUs=true for matching instanceId and closes the port on stop()', async () => {
    const targetPort = await findFreePort();
    let fakeRoot: string | null = null;
    let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;

    try {
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          `const port = ${targetPort};`,
          'const server = http.createServer((_req, res) => {',
          '  res.writeHead(200, {',
          "    'Content-Type': 'text/html; charset=utf-8',",
          "    'Cross-Origin-Opener-Policy': 'same-origin',",
          "    'Cross-Origin-Embedder-Policy': 'require-corp',",
          "    'X-Ashtide-Qa-Root': process.env.ASHTIDE_QA_ROOT || '',",
          "    'X-Ashtide-Qa-Instance': process.env.ASHTIDE_QA_INSTANCE || '',",
          '  });',
          `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
          '});',
          "server.listen(port, '127.0.0.1');",
        ].join('\n'),
      );

      handle = await ensureViteServer(fakeRoot, targetPort);
      expect(handle.ownedByUs).toBe(true);
      expect(typeof handle.pid).toBe('number');
      expect(handle.port).toBe(targetPort);

      const liveProbe = await probeAshtideHttp(handle.baseUrl, 1_500, resolve(fakeRoot));
      expect(liveProbe.ok).toBe(true);
      expect(typeof liveProbe.instanceId).toBe('string');
      expect(liveProbe.instanceId!.length).toBeGreaterThan(0);

      await handle.stop();
      handle = null;
      expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);
    } finally {
      if (handle !== null) {
        await handle.stop();
      }
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R53-3] failed spawn / immediate exit while a foreign non-Ashtide server holds the port rejects in <1500ms (never stalls 5s in waitForPortClosed)', async () => {
    const targetPort = await findFreePort();

    let foreignServer: ManagedHttpServer | null = null;
    let coordServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;

    try {
      foreignServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FOREIGN_APP_HTML);
      });

      coordServer = createManagedHttpServer((_req, res) => {
        void foreignServer!
          .listen(targetPort)
          .then(() => {
            res.writeHead(200, { Connection: 'close' });
            res.end('bound');
          })
          .catch((err) => {
            res.writeHead(500, { Connection: 'close' });
            res.end(String(err));
          });
      });

      const coordPort = await coordServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          `http.get('http://127.0.0.1:${coordPort}/bind', (res) => {`,
          '  res.resume();',
          "  res.on('end', () => {",
          "    process.stderr.write('Error: Port already in use\\n');",
          '    process.exit(1);',
          '  });',
          "}).on('error', () => process.exit(1));",
        ].join('\n'),
      );

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        await ensureViteServer(fakeRoot, targetPort);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const elapsedMs = Date.now() - startedAt;

      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('Vite exited early with code 1');
      expect(elapsedMs).toBeLessThan(1_500);
      expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(true);
    } finally {
      await foreignServer?.close();
      await coordServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R53-3] aborting startup while a foreign non-Ashtide server holds the port rejects in <1500ms (never stalls 5s in waitForPortClosed)', async () => {
    const targetPort = await findFreePort();

    let foreignServer: ManagedHttpServer | null = null;
    let coordServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;

    try {
      foreignServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FOREIGN_APP_HTML);
      });

      const abortController = new AbortController();
      coordServer = createManagedHttpServer((_req, res) => {
        void foreignServer!
          .listen(targetPort)
          .then(() => {
            res.writeHead(200, { Connection: 'close' });
            res.end('bound');
            abortController.abort(new Error('r53 foreign port abort'));
          })
          .catch((err) => {
            res.writeHead(500, { Connection: 'close' });
            res.end(String(err));
          });
      });

      const coordPort = await coordServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          `http.get('http://127.0.0.1:${coordPort}/bind', (res) => { res.resume(); }).on('error', () => {});`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        await ensureViteServer(fakeRoot, targetPort, abortController.signal);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const elapsedMs = Date.now() - startedAt;

      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r53 foreign port abort');
      expect(elapsedMs).toBeLessThan(1_500);
      expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(true);
    } finally {
      await foreignServer?.close();
      await coordServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R53-6] finalizeEndHeapBeforeGetResult guarantees endPhaseHeap attempt is recorded even when both CDP heap reads return null', async () => {
    const tracker = createEndPhaseHeapTracker();
    expect(tracker.hasAttempted()).toBe(false);
    expect(tracker.shouldRunPostGetResultFallback()).toBe(true);

    const timeline: Array<{ frame: number; tide: number; usedMb: number }> = [];
    const { endHeapSnap, rawResult } = await finalizeEndHeapBeforeGetResult({
      hasEndPhaseHeapSnapshot: tracker.hasAttempted(),
      doneFrame: 1200,
      doneTide: 3,
      cdpHeapTimeline: timeline,
      readHeapMetricsMb: async () => ({ usedMb: null, totalMb: null }),
      collectPostGcMb: async () => null,
      getResult: async () => ({ renderedFrames: 1200, finalTide: 3 }),
    });

    expect(endHeapSnap).not.toBeNull();
    expect(rawResult).toEqual({ renderedFrames: 1200, finalTide: 3 });

    tracker.recordAttempt(endHeapSnap);
    expect(tracker.hasAttempted()).toBe(true);
    expect(tracker.shouldRunPostGetResultFallback()).toBe(false);
  });
});
