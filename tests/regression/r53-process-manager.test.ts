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
  resolveFinalPreGcCdpHeapMb,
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
        (server as Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      });
    },
  };
}

const CHILD_PID_MARKER_FILE = 'child-pid.txt';

function createFakeViteProjectRoot(viteScriptSource: string): string {
  const fakeRoot = mkdtempSync(join(tmpdir(), 'ashtide-r53-pm-'));
  const viteBinDir = join(fakeRoot, 'node_modules', 'vite', 'bin');
  mkdirSync(viteBinDir, { recursive: true });
  writeFileSync(join(viteBinDir, 'vite.js'), viteScriptSource, 'utf8');
  return fakeRoot;
}

function readChildPidMarker(fakeRoot: string): number | null {
  const pidPath = join(fakeRoot, CHILD_PID_MARKER_FILE);
  if (!existsSync(pidPath)) {
    return null;
  }
  const parsed = Number(readFileSync(pidPath, 'utf8').trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForProcessExit(pid: number, timeoutMs = 1_500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!isProcessAlive(pid)) {
      return true;
    }
    if (Date.now() >= deadline) {
      return false;
    }
    await new Promise<void>((r) => setTimeout(r, 25));
  }
}

function getErrorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return null;
  }
  const code = (err as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

function isAddrInUseError(err: unknown): boolean {
  if (getErrorCode(err) === 'EADDRINUSE') {
    return true;
  }
  return err instanceof Error && err.message.includes('EADDRINUSE');
}

function isTransientPortStealError(err: unknown, targetPort: number): boolean {
  return (
    isAddrInUseError(err) ||
    (err instanceof Error &&
      (err.message.includes(`Port ${targetPort} is already occupied`) ||
        err.message.includes(`Port ${targetPort} is occupied`)))
  );
}

async function withRetryableFreePort<T>(
  run: (targetPort: number) => Promise<T>,
  maxAttempts = 5,
): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const targetPort = await findFreePort();
    try {
      return await run(targetPort);
    } catch (err) {
      lastErr = err;
      if (!isTransientPortStealError(err, targetPort) || attempt === maxAttempts) {
        throw err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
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

  it('[R53-3][R54-5][R55-5] ensureViteServer never claims ownedByUs=true when a sibling QA server wins the race and reuses it in <4000ms', async () => {
    const siblingInstanceId = 'qa-sibling-winner-live';

    let siblingServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;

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

      const siblingPort = await siblingServer.listen(0);
      const markerFileName = 'seen-instance.txt';
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(markerFileName)}), process.env.ASHTIDE_QA_INSTANCE || '', 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${siblingPort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      const handle = await ensureViteServer(fakeRoot, 0);
      const elapsedMs = Date.now() - startedAt;

      expect(handle.ownedByUs).toBe(false);
      expect(handle.pid).toBeNull();
      expect(handle.port).toBe(siblingPort);
      expect(handle.baseUrl).toBe(`http://127.0.0.1:${siblingPort}`);
      expect(handle.reusePath).toBe('live-poll');
      expect(elapsedMs).toBeLessThan(4_000);

      childPid = readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      expect(childPid!).toBeGreaterThan(0);
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);

      const markerPath = join(fakeRoot, markerFileName);
      expect(existsSync(markerPath)).toBe(true);
      const childInstanceId = readFileSync(markerPath, 'utf8').trim();
      expect(childInstanceId.length).toBeGreaterThan(0);
      expect(childInstanceId).not.toBe(siblingInstanceId);

      // Stopping a reused handle must never disturb or wait on the sibling QA server
      const stopStart = Date.now();
      await handle.stop();
      expect(Date.now() - stopStart).toBeLessThan(1_000);

      const afterStopProbe = await probeAshtideHttp(handle.baseUrl, 1_500, fakeRootResolved);
      expect(afterStopProbe.ok).toBe(true);
      expect(afterStopProbe.instanceId).toBe(siblingInstanceId);
    } finally {
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await siblingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R53-3][R54-5][R56-3][R57-8][R58-2] ensureViteServer recovers cleanly via early-exit (EADDRINUSE) grace window after duplicate child exits and sibling QA server warms up', async () => {
    const siblingInstanceId = 'qa-sibling-winner-eaddrinuse';

    await withRetryableFreePort(async (targetPort) => {
      let siblingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const barrier: { release: (() => void) | null } = { release: null };

      try {
        let fakeRootResolved = '';
        let postExitReadyAt: number | null = null;
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let saw200AfterChildExit = false;
        let fallbackTriggered = false;
        let childExitReady: Promise<void> | null = null;

        const respond200 = (res: ServerResponse): void => {
          saw200AfterChildExit = true;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': siblingInstanceId,
          });
          res.end(VALID_ASHTIDE_HTML);
        };

        siblingServer = createManagedHttpServer((_req, res) => {
          if (
            childConfirmedDead &&
            postExitReadyAt !== null &&
            Date.now() >= postExitReadyAt &&
            saw503AfterChildExit >= 1
          ) {
            respond200(res);
            return;
          }
          if (childConfirmedDead) {
            saw503AfterChildExit += 1;
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          void siblingServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              const pidToWatch = childPid;
              if (pidToWatch !== null) {
                childExitReady = waitForProcessExit(pidToWatch, 2_000).then((dead) => {
                  childConfirmedDead = dead;
                  if (dead) {
                    postExitReadyAt = Date.now() + 220;
                  }
                });
              }
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        let handle: Awaited<ReturnType<typeof ensureViteServer>>;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const elapsedMs = Date.now() - startedAt;

        if (childExitReady !== null) {
          await childExitReady;
        }
        expect(childPid).not.toBeNull();
        expect(childConfirmedDead).toBe(true);
        expect(fallbackTriggered).toBe(false);
        expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(1);
        expect(saw200AfterChildExit).toBe(true);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(targetPort);
        expect(handle.reusePath).toBe('early-exit');
        expect(elapsedMs).toBeLessThan(4_000);
        await handle.stop();
      } finally {
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        if (!childConfirmedDead && childPid !== null) {
          killProcessTree(childPid);
        }
        await siblingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  });

  it('[R53-3][R54-5] ensureViteServer sets ownedByUs=true for matching instanceId and closes the port on stop()', async () => {
    let fakeRoot: string | null = null;
    let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;

    try {
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          'const server = http.createServer((_req, res) => {',
          '  res.writeHead(200, {',
          "    Connection: 'close',",
          "    'Content-Type': 'text/html; charset=utf-8',",
          "    'Cross-Origin-Opener-Policy': 'same-origin',",
          "    'Cross-Origin-Embedder-Policy': 'require-corp',",
          "    'X-Ashtide-Qa-Root': process.env.ASHTIDE_QA_ROOT || '',",
          "    'X-Ashtide-Qa-Instance': process.env.ASHTIDE_QA_INSTANCE || '',",
          '  });',
          `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
          '});',
          "server.listen(0, '127.0.0.1', () => {",
          '  const addr = server.address();',
          "  if (addr && typeof addr !== 'string') {",
          "    process.stdout.write('  Local:   http://127.0.0.1:' + addr.port + '/\\n');",
          '  }',
          '});',
        ].join('\n'),
      );

      handle = await ensureViteServer(fakeRoot, 0);
      expect(handle.ownedByUs).toBe(true);
      expect(typeof handle.pid).toBe('number');
      expect(handle.port).toBeGreaterThan(0);
      expect(handle.reusePath).toBeUndefined();

      const boundPort = handle.port;
      const liveProbe = await probeAshtideHttp(handle.baseUrl, 1_500, resolve(fakeRoot));
      expect(liveProbe.ok).toBe(true);
      expect(typeof liveProbe.instanceId).toBe('string');
      expect(liveProbe.instanceId!.length).toBeGreaterThan(0);

      await handle.stop();
      handle = null;
      expect(await isPortListening(boundPort, '127.0.0.1', 400)).toBe(false);
    } finally {
      if (handle !== null) {
        await handle.stop();
      }
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R53-3][R54-5] failed spawn / immediate exit while a foreign non-Ashtide server holds the port rejects in <4000ms (never stalls 5s in waitForPortClosed)', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let foreignServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;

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
            .catch((err: unknown) => {
              serverBindError = err;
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
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const elapsedMs = Date.now() - startedAt;

        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain('Vite exited early with code 1');
        expect(elapsedMs).toBeLessThan(4_000);
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(true);
      } finally {
        await foreignServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  });

  it('[R53-3][R54-5][R55-5] aborting startup while a foreign non-Ashtide server holds the port rejects in <4000ms (never stalls 5s in waitForPortClosed)', async () => {
    let foreignServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;

    try {
      const abortController = new AbortController();
      foreignServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FOREIGN_APP_HTML);
        if (!abortController.signal.aborted) {
          abortController.abort(new Error('r53 foreign port abort'));
        }
      });

      const foreignPort = await foreignServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${foreignPort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        await ensureViteServer(fakeRoot, 0, abortController.signal);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const elapsedMs = Date.now() - startedAt;

      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r53 foreign port abort');
      expect(elapsedMs).toBeLessThan(4_000);
      expect(await isPortListening(foreignPort, '127.0.0.1', 400)).toBe(true);

      childPid = readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      expect(childPid!).toBeGreaterThan(0);
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);
    } finally {
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await foreignServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R84-D2][R55-5] ensureViteServer reuses an external matching QA Vite server without X-Ashtide-Qa-Instance header across live poll and early-exit races', async () => {
    // 1. Live readiness poll path: external same-root COOP/COEP server omits X-Ashtide-Qa-Instance (instanceId === null)
    {
      let externalServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let fakeRootResolved = '';
        externalServer = createManagedHttpServer((_req, res) => {
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
          });
          res.end(VALID_ASHTIDE_HTML);
        });

        const externalPort = await externalServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            `process.stdout.write('  Local:   http://127.0.0.1:${externalPort}/\\n');`,
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        const handle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(4_500));
        const elapsedMs = Date.now() - startedAt;

        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(externalPort);
        expect(handle.baseUrl).toBe(`http://127.0.0.1:${externalPort}`);
        expect(handle.reusePath).toBe('live-poll');
        expect(elapsedMs).toBeLessThan(4_000);

        childPid = readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        expect(childPid!).toBeGreaterThan(0);
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);

        await handle.stop();
        const afterStopProbe = await probeAshtideHttp(handle.baseUrl, 1_500, fakeRootResolved);
        expect(afterStopProbe.ok).toBe(true);
        expect(afterStopProbe.instanceId).toBeNull();
      } finally {
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await externalServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }

    // 2. Early-exit (EADDRINUSE) path: duplicate child exits after external headerless QA server binds targetPort
    await withRetryableFreePort(async (targetPort) => {
      let externalServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const barrier: { release: (() => void) | null } = { release: null };

      try {
        let fakeRootResolved = '';
        let postExitReadyAt: number | null = null;
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let saw200AfterChildExit = false;
        let fallbackTriggered = false;
        let childExitReady: Promise<void> | null = null;

        const respond200 = (res: ServerResponse): void => {
          saw200AfterChildExit = true;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
          });
          res.end(VALID_ASHTIDE_HTML);
        };

        externalServer = createManagedHttpServer((_req, res) => {
          if (
            childConfirmedDead &&
            postExitReadyAt !== null &&
            Date.now() >= postExitReadyAt &&
            saw503AfterChildExit >= 1
          ) {
            respond200(res);
            return;
          }
          if (childConfirmedDead) {
            saw503AfterChildExit += 1;
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          void externalServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              const pidToWatch = childPid;
              if (pidToWatch !== null) {
                childExitReady = waitForProcessExit(pidToWatch, 2_000).then((dead) => {
                  childConfirmedDead = dead;
                  if (dead) {
                    postExitReadyAt = Date.now() + 220;
                  }
                });
              }
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        let handle: Awaited<ReturnType<typeof ensureViteServer>>;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const elapsedMs = Date.now() - startedAt;

        if (childExitReady !== null) {
          await childExitReady;
        }
        expect(childPid).not.toBeNull();
        expect(childConfirmedDead).toBe(true);
        expect(fallbackTriggered).toBe(false);
        expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(1);
        expect(saw200AfterChildExit).toBe(true);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(targetPort);
        expect(handle.reusePath).toBe('early-exit');
        expect(elapsedMs).toBeLessThan(4_000);
        await handle.stop();
      } finally {
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        if (!childConfirmedDead && childPid !== null) {
          killProcessTree(childPid);
        }
        await externalServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  });

  it('[R84-D2] aborting ensureViteServer after spawned child bound resolvedPort detects matching instanceId in stop() and waits for port close', async () => {
    let fakeOwnServer: ManagedHttpServer | null = null;
    let coordServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    let portClosedByTimer = false;
    let childPid: number | null = null;
    let childConfirmedDead = false;

    try {
      let fakeRootResolved = '';
      let capturedInstanceId = '';
      let requestCount = 0;
      let ownershipProbeCount = 0;
      const abortController = new AbortController();

      fakeOwnServer = createManagedHttpServer((_req, res) => {
        requestCount += 1;
        if (requestCount === 1) {
          // Force main readiness poll to see ok=false (leaving boundByUs=false) and immediately abort before next poll.
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          abortController.abort(new Error('r84-d2 abort after bind'));
          return;
        }
        // Ownership probe inside stop() before killing pid: respond with our child's exact instanceId,
        // then close the port after 350ms to prove stop() sets boundByUs=true and waits for waitForPortClosed.
        ownershipProbeCount += 1;
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': capturedInstanceId,
        });
        res.end(VALID_ASHTIDE_HTML);
        if (closeTimer === null) {
          closeTimer = setTimeout(() => {
            portClosedByTimer = true;
            void fakeOwnServer?.close();
          }, 350);
        }
      });

      const boundPort = await fakeOwnServer.listen(0);

      coordServer = createManagedHttpServer((req, res) => {
        const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
        capturedInstanceId = parsed.searchParams.get('instance') ?? '';
        const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
        if (Number.isInteger(parsedPid) && parsedPid > 0) {
          childPid = parsedPid;
        }
        res.writeHead(200, { Connection: 'close' });
        res.end('registered');
      });

      const coordPort = await coordServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
          `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
          '  res.resume();',
          "  res.on('end', () => {",
          `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
          '  });',
          "}).on('error', () => {});",
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        await ensureViteServer(fakeRoot, 0, abortController.signal);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const elapsedMs = Date.now() - startedAt;

      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r84-d2 abort after bind');
      expect(ownershipProbeCount).toBe(1);
      // Synchronous check before entering the timers phase: proves stop() waited inside
      // waitForPortClosed rather than returning via microtask before closeTimer fired.
      expect(portClosedByTimer).toBe(true);
      expect(await isPortListening(boundPort, '127.0.0.1', 400)).toBe(false);
      expect(elapsedMs).toBeLessThan(4_000);

      expect(childPid).not.toBeNull();
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);
    } finally {
      if (closeTimer !== null) {
        clearTimeout(closeTimer);
      }
      if (!childConfirmedDead && childPid !== null) {
        killProcessTree(childPid);
      }
      await fakeOwnServer?.close();
      await coordServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R57-8] early-exit grace window fast-fails in <1000ms after child exit on foreign non-Ashtide or mismatched-root servers (never waits 2.5s)', async () => {
    const scenarios: readonly {
      readonly label: string;
      readonly respond: (res: ServerResponse, otherRoot: string) => void;
    }[] = [
      {
        label: 'foreign-non-ashtide',
        respond: (res) => {
          res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/html; charset=utf-8' });
          res.end(FOREIGN_APP_HTML);
        },
      },
      {
        label: 'mismatched-qa-root',
        respond: (res, otherRoot) => {
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': otherRoot,
            'X-Ashtide-Qa-Instance': 'qa-other-worktree',
          });
          res.end(VALID_ASHTIDE_HTML);
        },
      },
      {
        label: 'foreign-http-404',
        respond: (res) => {
          res.writeHead(404, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
        },
      },
      {
        label: 'foreign-http-500',
        respond: (res) => {
          res.writeHead(500, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal Server Error');
        },
      },
    ];

    for (const scenario of scenarios) {
      await withRetryableFreePort(async (targetPort) => {
        let occupierServer: ManagedHttpServer | null = null;
        let coordServer: ManagedHttpServer | null = null;
        let fakeRoot: string | null = null;
        let serverBindError: unknown = null;
        let childPid: number | null = null;
        let childConfirmedDead = false;
        let childReleasedAt = 0;
        let totalProbes = 0;
        let probesAfterRelease = 0;
        let childExitReady: Promise<void> | null = null;

        try {
          const otherRoot = resolve(join(tmpdir(), `ashtide-other-root-${scenario.label}`));
          const markChildExitedIfDead = (): void => {
            if (!childConfirmedDead && childPid !== null && !isProcessAlive(childPid)) {
              childConfirmedDead = true;
              childReleasedAt = Date.now();
            }
          };

          occupierServer = createManagedHttpServer((_req, res) => {
            totalProbes += 1;
            markChildExitedIfDead();
            if (childReleasedAt > 0) {
              probesAfterRelease += 1;
            }
            scenario.respond(res, otherRoot);
          });

          coordServer = createManagedHttpServer((req, res) => {
            const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
            const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
            if (Number.isInteger(parsedPid) && parsedPid > 0) {
              childPid = parsedPid;
            }
            void occupierServer!
              .listen(targetPort)
              .then(() => {
                const pidToWatch = childPid;
                if (pidToWatch !== null) {
                  childExitReady = waitForProcessExit(pidToWatch, 2_000).then((dead) => {
                    if (dead && !childConfirmedDead) {
                      childConfirmedDead = true;
                      childReleasedAt = Date.now();
                    }
                  });
                }
                res.writeHead(200, { Connection: 'close' });
                res.end('bound');
              })
              .catch((err: unknown) => {
                serverBindError = err;
                res.writeHead(500, { Connection: 'close' });
                res.end(String(err));
              });
          });

          const coordPort = await coordServer.listen(0);
          fakeRoot = createFakeViteProjectRoot(
            [
              "const http = require('node:http');",
              `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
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
          let rejectedAt = 0;
          try {
            await ensureViteServer(fakeRoot, targetPort);
          } catch (err) {
            rejectedAt = Date.now();
            if (
              (serverBindError !== null && isAddrInUseError(serverBindError)) ||
              isTransientPortStealError(err, targetPort)
            ) {
              throw serverBindError ?? err;
            }
            caughtError = err instanceof Error ? err : new Error(String(err));
          }
          if (childExitReady !== null) {
            await childExitReady;
          }
          const elapsedMs = rejectedAt - startedAt;
          const postExitRejectMs = Math.max(0, rejectedAt - childReleasedAt);

          expect(caughtError).not.toBeNull();
          expect(caughtError!.message).toContain('Vite exited early with code 1');
          expect(childPid).not.toBeNull();
          expect(childConfirmedDead).toBe(true);
          expect(childReleasedAt).toBeGreaterThan(0);
          expect(postExitRejectMs).toBeLessThan(1_000);
          expect(totalProbes).toBeGreaterThanOrEqual(1);
          expect(probesAfterRelease).toBeLessThanOrEqual(3);
          expect(elapsedMs).toBeLessThan(4_000);
          expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(true);
        } finally {
          if (!childConfirmedDead && childPid !== null) {
            killProcessTree(childPid);
          }
          await occupierServer?.close();
          await coordServer?.close();
          if (fakeRoot !== null) {
            rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
          }
        }
      });
    }
  });

  it('[R57-8][R60-4] early-exit grace window respects AbortSignal and rejects in <400ms while sibling stays 503', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let warmingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let abortTimer: ReturnType<typeof setTimeout> | null = null;
      const responseTimers: ReturnType<typeof setTimeout>[] = [];
      const barrier: { release: (() => void) | null } = { release: null };

      try {
        const abortController = new AbortController();
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let fallbackTriggered = false;
        let abortedAt = 0;
        let childExitReady: Promise<void> | null = null;

        warmingServer = createManagedHttpServer((_req, res) => {
          if (childConfirmedDead) {
            saw503AfterChildExit += 1;
            if (saw503AfterChildExit === 2 && !abortController.signal.aborted) {
              if (abortTimer === null) {
                abortTimer = setTimeout(() => {
                  abortedAt = Date.now();
                  abortController.abort(new Error('r57-8 grace abort'));
                }, 50);
              }
              // Delay 1500ms (> 500ms early-exit probe timeout) so dropping `signal` from the
              // grace-window probeAshtideHttp call reliably stalls >=450ms and fails <400ms.
              const responseTimer = setTimeout(() => {
                try {
                  res.writeHead(503, {
                    Connection: 'close',
                    'Content-Type': 'text/plain; charset=utf-8',
                  });
                  res.end('warming up');
                } catch {
                  // Client already closed connection on abort
                }
              }, 1_500);
              responseTimers.push(responseTimer);
              return;
            }
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          void warmingServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              const pidToWatch = childPid;
              if (pidToWatch !== null) {
                childExitReady = waitForProcessExit(pidToWatch, 2_000).then((dead) => {
                  childConfirmedDead = dead;
                });
              }
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        let rejectedAt = 0;
        try {
          await ensureViteServer(fakeRoot, targetPort, abortController.signal);
        } catch (err) {
          rejectedAt = Date.now();
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        if (childExitReady !== null) {
          await childExitReady;
        }
        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain('r57-8 grace abort');
        expect(fallbackTriggered).toBe(false);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
        expect(abortedAt).toBeGreaterThan(0);
        expect(Math.max(0, rejectedAt - abortedAt)).toBeLessThan(400);
        expect(rejectedAt - startedAt).toBeLessThan(4_000);
      } finally {
        if (abortTimer !== null) {
          clearTimeout(abortTimer);
        }
        for (const timer of responseTimers) {
          clearTimeout(timer);
        }
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        if (!childConfirmedDead && childPid !== null) {
          killProcessTree(childPid);
        }
        await warmingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  });

  it('[R58-2] ensureViteServer reports reusePath="preexisting" when a matching QA server is already listening before spawn', async () => {
    let existingServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;

    try {
      let fakeRootResolved = '';
      existingServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': 'qa-preexisting-server',
        });
        res.end(VALID_ASHTIDE_HTML);
      });

      const boundPort = await existingServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      const handle = await ensureViteServer(fakeRoot, boundPort);
      const elapsedMs = Date.now() - startedAt;

      expect(handle.ownedByUs).toBe(false);
      expect(handle.pid).toBeNull();
      expect(handle.port).toBe(boundPort);
      expect(handle.reusePath).toBe('preexisting');
      expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
      expect(elapsedMs).toBeLessThan(1_000);
      await handle.stop();
    } finally {
      await existingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R59-4] preexisting slow QA server honors AbortSignal in <500ms after abort and never resolves reusePath="preexisting"', async () => {
    let existingServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    const responseTimers: ReturnType<typeof setTimeout>[] = [];
    let abortTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      let fakeRootResolved = '';
      let probeRequests = 0;
      let abortedAt = 0;
      const abortController = new AbortController();

      existingServer = createManagedHttpServer((_req, res) => {
        probeRequests += 1;
        if (probeRequests === 1 && abortTimer === null) {
          abortTimer = setTimeout(() => {
            abortedAt = Date.now();
            abortController.abort(new Error('r59-4 preexisting abort'));
          }, 50);
        }
        const timer = setTimeout(() => {
          try {
            res.writeHead(200, {
              Connection: 'close',
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'X-Ashtide-Qa-Root': fakeRootResolved,
              'X-Ashtide-Qa-Instance': 'qa-slow-preexisting',
            });
            res.end(VALID_ASHTIDE_HTML);
          } catch {
            // Client already closed connection on abort
          }
          // Delay 1200ms (< preexisting 2000ms timeout, > 1000ms assertion) so dropping `signal` from probeAshtideHttp fails both timing bounds
        }, 1_200);
        responseTimers.push(timer);
      });

      const boundPort = await existingServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let caughtError: Error | null = null;
      let settledAt = 0;
      try {
        resolvedHandle = await ensureViteServer(fakeRoot, boundPort, abortController.signal);
        settledAt = Date.now();
      } catch (err) {
        settledAt = Date.now();
        caughtError = err instanceof Error ? err : new Error(String(err));
      }

      if (resolvedHandle !== null) {
        await resolvedHandle.stop();
      }
      expect(resolvedHandle).toBeNull();
      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r59-4 preexisting abort');
      expect(probeRequests).toBe(1);
      expect(abortedAt).toBeGreaterThan(0);
      expect(settledAt - startedAt).toBeLessThan(1_000);
      expect(Math.max(0, settledAt - abortedAt)).toBeLessThan(500);
      expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
    } finally {
      if (abortTimer !== null) {
        clearTimeout(abortTimer);
      }
      for (const timer of responseTimers) {
        clearTimeout(timer);
      }
      await existingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R59-4] live-poll slow candidate server honors AbortSignal in <1000ms without blocking 1500ms (and probeAshtideHttp guards non-finite & overflowing timeoutMs)', async () => {
    let slowCandidateServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;
    const responseTimers: ReturnType<typeof setTimeout>[] = [];
    let abortTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      let fakeRootResolved = '';
      let probeRequests = 0;
      let ownershipProbeRequests = 0;
      let abortedAt = 0;
      const abortController = new AbortController();

      const respondSibling200 = (res: ServerResponse): void => {
        try {
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': 'qa-slow-live-sibling',
          });
          res.end(VALID_ASHTIDE_HTML);
        } catch {
          // Client already closed connection on abort
        }
      };

      slowCandidateServer = createManagedHttpServer((_req, res) => {
        probeRequests += 1;
        if (probeRequests === 1) {
          if (abortTimer === null) {
            abortTimer = setTimeout(() => {
              abortedAt = Date.now();
              abortController.abort(new Error('r59-4 live-poll abort'));
            }, 50);
          }
          // Delay longer than live-poll's 1500ms probe timeout so unpropagated AbortSignal stalls ~1500ms
          const timer = setTimeout(() => respondSibling200(res), 2_000);
          responseTimers.push(timer);
          return;
        }
        // Subsequent probe from stop()'s ownershipProbe (without aborted signal) or verification probe
        if (probeRequests === 2) {
          ownershipProbeRequests += 1;
        }
        // Delay 30ms on probeRequests >= 5 so unclamped >2^31-1 timeoutMs collapsing to 1ms reliably fails
        if (probeRequests >= 5) {
          const timer = setTimeout(() => respondSibling200(res), 30);
          responseTimers.push(timer);
          return;
        }
        respondSibling200(res);
      });

      const candidatePort = await slowCandidateServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${candidatePort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let caughtError: Error | null = null;
      let rejectedAt = 0;
      try {
        resolvedHandle = await ensureViteServer(fakeRoot, 0, abortController.signal);
        rejectedAt = Date.now();
      } catch (err) {
        rejectedAt = Date.now();
        caughtError = err instanceof Error ? err : new Error(String(err));
      }

      if (resolvedHandle !== null) {
        await resolvedHandle.stop();
      }
      expect(resolvedHandle).toBeNull();
      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r59-4 live-poll abort');
      expect(abortedAt).toBeGreaterThan(0);
      expect(Math.max(0, rejectedAt - abortedAt)).toBeLessThan(1_000);
      expect(rejectedAt - startedAt).toBeLessThan(4_000);
      expect(ownershipProbeRequests).toBe(1);

      childPid = readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);

      // Verify probeAshtideHttp sanitizes non-finite (NaN / Infinity) and 32-bit-overflowing timeoutMs
      const nanProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        Number.NaN,
        fakeRootResolved,
      );
      expect(nanProbe.ok).toBe(true);
      expect(nanProbe.instanceId).toBe('qa-slow-live-sibling');
      const infProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        Number.POSITIVE_INFINITY,
        fakeRootResolved,
      );
      expect(infProbe.ok).toBe(true);
      expect(infProbe.instanceId).toBe('qa-slow-live-sibling');
      const maxValueProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        Number.MAX_VALUE,
        fakeRootResolved,
      );
      expect(maxValueProbe.ok).toBe(true);
      expect(maxValueProbe.instanceId).toBe('qa-slow-live-sibling');
      const overflow32BitProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        2_147_483_648,
        fakeRootResolved,
      );
      expect(overflow32BitProbe.ok).toBe(true);
      expect(overflow32BitProbe.instanceId).toBe('qa-slow-live-sibling');
    } finally {
      if (abortTimer !== null) {
        clearTimeout(abortTimer);
      }
      for (const timer of responseTimers) {
        clearTimeout(timer);
      }
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await slowCandidateServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R60-5] early-exit on idle explicit port fast-fails in <1000ms without stalling 2.5s grace window', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let fakeRoot: string | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);

        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            "fs.writeSync(2, 'Fatal Vite config crash\\n');",
            'process.exit(1);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        let rejectedAt = 0;
        try {
          await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          rejectedAt = Date.now();
          if (isTransientPortStealError(err, targetPort)) {
            throw err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        const elapsedMs = rejectedAt - startedAt;
        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain('Vite exited early with code 1');
        expect(caughtError!.message).toContain('Fatal Vite config crash');

        childPid = readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);
        expect(elapsedMs).toBeLessThan(1_000);
      } finally {
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  });

  it('[R60-5] preexisting warming QA server returning 503 for ~250ms recovers to reusePath="preexisting" (and fast-fails on non-503 transition)', async () => {
    // 1. Preexisting sibling returns 503 for ~250ms then becomes matching QA 200 -> reuses without spawning child
    {
      let warmingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;

      try {
        let fakeRootResolved = '';
        let firstProbeAt: number | null = null;
        let saw503Count = 0;
        let saw200Count = 0;

        warmingServer = createManagedHttpServer((_req, res) => {
          const now = Date.now();
          if (firstProbeAt === null) {
            firstProbeAt = now;
          }
          if (now - firstProbeAt >= 250 && saw503Count >= 2) {
            saw200Count += 1;
            res.writeHead(200, {
              Connection: 'close',
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'X-Ashtide-Qa-Root': fakeRootResolved,
              'X-Ashtide-Qa-Instance': 'qa-preexisting-warming',
            });
            res.end(VALID_ASHTIDE_HTML);
            return;
          }
          saw503Count += 1;
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
        });

        const boundPort = await warmingServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        const handle = await ensureViteServer(fakeRoot, boundPort);
        const elapsedMs = Date.now() - startedAt;

        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(boundPort);
        expect(handle.baseUrl).toBe(`http://127.0.0.1:${boundPort}`);
        expect(handle.reusePath).toBe('preexisting');
        expect(saw503Count).toBeGreaterThanOrEqual(2);
        expect(saw200Count).toBe(1);
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
        expect(elapsedMs).toBeGreaterThanOrEqual(240);
        expect(elapsedMs).toBeLessThan(2_000);
        await handle.stop();
      } finally {
        await warmingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }

    // 2. Preexisting server returns 503 then transitions to 404 -> breaks immediately and preserves HTTP status 404 error
    {
      let transitionServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;

      try {
        let probeCount = 0;
        transitionServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          if (probeCount === 1) {
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming up');
            return;
          }
          res.writeHead(404, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
        });

        const boundPort = await transitionServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        try {
          await ensureViteServer(fakeRoot, boundPort);
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const elapsedMs = Date.now() - startedAt;

        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain(`Port ${boundPort} is already occupied`);
        expect(caughtError!.message).toContain('HTTP status 404');
        expect(probeCount).toBe(2);
        expect(elapsedMs).toBeLessThan(1_000);
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
      } finally {
        await transitionServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  });

  it('[R60-5] preexisting 503 warmup honors AbortSignal in <500ms (strictly <400ms during slow in-flight grace probe) and never spawns child', async () => {
    let warmingServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    const responseTimers: ReturnType<typeof setTimeout>[] = [];
    let abortTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      let probeRequests = 0;
      let abortedAt = 0;
      const abortController = new AbortController();

      warmingServer = createManagedHttpServer((_req, res) => {
        probeRequests += 1;
        if (probeRequests === 1) {
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          return;
        }
        if (probeRequests === 2) {
          if (abortTimer === null) {
            abortTimer = setTimeout(() => {
              abortedAt = Date.now();
              abortController.abort(new Error('r60-5 preexisting warmup abort'));
            }, 50);
          }
          const timer = setTimeout(() => {
            try {
              res.writeHead(503, {
                Connection: 'close',
                'Content-Type': 'text/plain; charset=utf-8',
              });
              res.end('still warming');
            } catch {
              // Client already closed connection on abort
            }
          }, 1_500);
          responseTimers.push(timer);
          return;
        }
        res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('warming up');
      });

      const boundPort = await warmingServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );

      const startedAt = Date.now();
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let caughtError: Error | null = null;
      let settledAt = 0;
      try {
        resolvedHandle = await ensureViteServer(fakeRoot, boundPort, abortController.signal);
        settledAt = Date.now();
      } catch (err) {
        settledAt = Date.now();
        caughtError = err instanceof Error ? err : new Error(String(err));
      }

      if (resolvedHandle !== null) {
        await resolvedHandle.stop();
      }
      expect(resolvedHandle).toBeNull();
      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r60-5 preexisting warmup abort');
      expect(probeRequests).toBe(2);
      expect(abortedAt).toBeGreaterThan(0);
      expect(Math.max(0, settledAt - abortedAt)).toBeLessThan(400);
      expect(settledAt - startedAt).toBeLessThan(1_000);
      expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
    } finally {
      if (abortTimer !== null) {
        clearTimeout(abortTimer);
      }
      for (const timer of responseTimers) {
        clearTimeout(timer);
      }
      await warmingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R60-5] early-exit keeps polling after probe timeout (status=0) while sibling TCP port stays listening and recovers on subsequent 200', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let siblingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      const responseTimers: ReturnType<typeof setTimeout>[] = [];

      try {
        let fakeRootResolved = '';
        let probeAfterExit = 0;
        let sawStalledProbe = false;
        let late503Sent = false;
        let sawRecovered200 = false;
        let childExitReady: Promise<void> | null = null;

        siblingServer = createManagedHttpServer((_req, res) => {
          if (!childConfirmedDead) {
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming before exit');
            return;
          }
          probeAfterExit += 1;
          if (probeAfterExit === 1) {
            // Absorb any trailing live-poll probe right after child exit so probe #2 is guaranteed inside early-exit grace loop
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming after exit');
            return;
          }
          if (probeAfterExit === 2) {
            // Hang 1500ms (> 500ms early-exit probe timeout) so pollWarmingQaServer observes status=0 while TCP stays listening
            sawStalledProbe = true;
            const timer = setTimeout(() => {
              late503Sent = true;
              try {
                res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('late 503');
              } catch {
                // Client aborted on 500ms probe timeout
              }
            }, 1_500);
            responseTimers.push(timer);
            return;
          }
          sawRecovered200 = true;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': 'qa-early-exit-stalled-sibling',
          });
          res.end(VALID_ASHTIDE_HTML);
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          void siblingServer!
            .listen(targetPort)
            .then(() => {
              const pidToWatch = childPid;
              if (pidToWatch !== null) {
                childExitReady = waitForProcessExit(pidToWatch, 2_000).then((dead) => {
                  childConfirmedDead = dead;
                });
              }
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        if (childExitReady !== null) {
          await childExitReady;
        }
        expect(handle).not.toBeNull();
        expect(handle!.ownedByUs).toBe(false);
        expect(handle!.reusePath).toBe('early-exit');
        expect(probeAfterExit).toBeGreaterThanOrEqual(3);
        expect(sawStalledProbe).toBe(true);
        expect(late503Sent).toBe(false);
        expect(sawRecovered200).toBe(true);
        await handle!.stop();
      } finally {
        for (const timer of responseTimers) {
          clearTimeout(timer);
        }
        if (!childConfirmedDead && childPid !== null) {
          killProcessTree(childPid);
        }
        await siblingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  });

  it('[R60-5] preexisting 503 port-close falls back to spawning own server, while stalled 503 timeout preserves HTTP status 503 without spawning', async () => {
    // 1. Preexisting server returns 503 then immediately closes port -> pollWarmingQaServer detects port-closed -> spawns own fake Vite
    await withRetryableFreePort(async (targetPort) => {
      let closingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let sawInitial503 = false;
        closingServer = createManagedHttpServer((_req, res) => {
          sawInitial503 = true;
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('shutting down');
          // Stop accepting new connections without closeAllConnections() so the flushed 503 response completes cleanly
          closingServer?.server.close();
        });
        await closingServer.listen(targetPort);

        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'const port = Number(process.env.ASHTIDE_QA_PORT);',
            'const qaRoot = process.env.ASHTIDE_QA_ROOT;',
            'const qaInstance = process.env.ASHTIDE_QA_INSTANCE;',
            'const server = http.createServer((_req, res) => {',
            '  res.writeHead(200, {',
            "    Connection: 'close',",
            "    'Content-Type': 'text/html; charset=utf-8',",
            "    'Cross-Origin-Opener-Policy': 'same-origin',",
            "    'Cross-Origin-Embedder-Policy': 'require-corp',",
            "    'X-Ashtide-Qa-Root': qaRoot,",
            "    'X-Ashtide-Qa-Instance': qaInstance,",
            '  });',
            `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
            '});',
            "server.listen(port, '127.0.0.1', () => {",
            "  process.stdout.write('  Local:   http://127.0.0.1:' + port + '/\\n');",
            '});',
          ].join('\n'),
        );

        handle = await ensureViteServer(fakeRoot, targetPort);
        expect(sawInitial503).toBe(true);
        expect(handle.ownedByUs).toBe(true);
        expect(handle.port).toBe(targetPort);
        expect(handle.pid).not.toBeNull();
        expect(handle.reusePath).toBeUndefined();
        childPid = handle.pid;
        await handle.stop();
        handle = null;
        if (childPid !== null) {
          childConfirmedDead = await waitForProcessExit(childPid);
          expect(childConfirmedDead).toBe(true);
        }
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);
      } finally {
        if (handle !== null) {
          await handle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await closingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });

    // 2. Preexisting server returns 503 then hangs on all follow-up probes until grace window expires -> preserves HTTP status 503 and never spawns child
    {
      let stalledServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      const responseTimers: ReturnType<typeof setTimeout>[] = [];

      try {
        let probeCount = 0;
        stalledServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          if (probeCount === 1) {
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming up');
            return;
          }
          // Stall every subsequent probe past 500ms so trailing probe returns status=0 while TCP stays listening
          const timer = setTimeout(() => {
            try {
              res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('still stalled');
            } catch {
              // Client already timed out
            }
          }, 5_000);
          responseTimers.push(timer);
        });

        const boundPort = await stalledServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        try {
          await ensureViteServer(fakeRoot, boundPort);
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const elapsedMs = Date.now() - startedAt;

        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain(`Port ${boundPort} is already occupied`);
        expect(caughtError!.message).toContain('HTTP status 503');
        expect(caughtError!.message).not.toContain('HTTP status 0');
        expect(probeCount).toBeGreaterThanOrEqual(2);
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
        expect(elapsedMs).toBeGreaterThanOrEqual(2_000);
        expect(elapsedMs).toBeLessThan(4_500);

        // Verify isPortListening / probeTcpPortState sanitizes non-finite & 32-bit-overflowing timeoutMs safely
        expect(await isPortListening(boundPort, '127.0.0.1', Number.NaN)).toBe(true);
        expect(await isPortListening(boundPort, '127.0.0.1', Number.POSITIVE_INFINITY)).toBe(true);
        expect(await isPortListening(boundPort, '127.0.0.1', 2_147_483_648)).toBe(true);
      } finally {
        for (const timer of responseTimers) {
          clearTimeout(timer);
        }
        await stalledServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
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

  it('[R54-10] resolveFinalPreGcCdpHeapMb fails closed after attempted end-phase capture (preGcUsedMb=null, postGcEndMb=17.2) without reading post-GC heap', async () => {
    // 1. Transient pre-GC null + valid post-GC (17.2 MB): must fail closed with { usedMb: null, totalMb: null } and NEVER call fallback reader
    const attemptedNullPre = createEndPhaseHeapTracker();
    attemptedNullPre.recordAttempt({
      preGcUsedMb: null,
      preGcTotalMb: null,
      postGcEndMb: 17.2,
      postGcEndFrame: 1200,
    });
    expect(attemptedNullPre.hasAttempted()).toBe(true);
    expect(attemptedNullPre.getPreGcUsedMb()).toBeNull();
    expect(attemptedNullPre.getPostGcEndMb()).toBe(17.2);

    let fallbackCalls = 0;
    const failedClosed = await resolveFinalPreGcCdpHeapMb(attemptedNullPre, async () => {
      fallbackCalls += 1;
      return { usedMb: 17.2, totalMb: 32.0 };
    });
    expect(failedClosed).toEqual({ usedMb: null, totalMb: null });
    expect(fallbackCalls).toBe(0);

    // 2. Attempted end-phase capture where both pre-GC and post-GC returned null: still fails closed
    const attemptedBothNull = createEndPhaseHeapTracker();
    attemptedBothNull.recordAttempt({
      preGcUsedMb: null,
      preGcTotalMb: null,
      postGcEndMb: null,
      postGcEndFrame: null,
    });
    const failedClosedBothNull = await resolveFinalPreGcCdpHeapMb(attemptedBothNull, async () => {
      fallbackCalls += 1;
      return { usedMb: 19.4, totalMb: 36.0 };
    });
    expect(failedClosedBothNull).toEqual({ usedMb: null, totalMb: null });
    expect(fallbackCalls).toBe(0);

    // 3. Valid pre-GC capture: returns captured pre-GC metrics directly without calling fallback reader
    const capturedPre = createEndPhaseHeapTracker();
    capturedPre.recordAttempt({
      preGcUsedMb: 48.5,
      preGcTotalMb: 64.0,
      postGcEndMb: 17.2,
      postGcEndFrame: 1200,
    });
    const resolvedCaptured = await resolveFinalPreGcCdpHeapMb(capturedPre, async () => {
      fallbackCalls += 1;
      return { usedMb: 17.2, totalMb: 32.0 };
    });
    expect(resolvedCaptured).toEqual({ usedMb: 48.5, totalMb: 64.0 });
    expect(fallbackCalls).toBe(0);

    // 4. Unattempted tracker (no GC has run yet): invokes fallback reader once
    const unattempted = createEndPhaseHeapTracker();
    const resolvedFallback = await resolveFinalPreGcCdpHeapMb(unattempted, async () => {
      fallbackCalls += 1;
      return { usedMb: 41.25, totalMb: 58.0 };
    });
    expect(resolvedFallback).toEqual({ usedMb: 41.25, totalMb: 58.0 });
    expect(fallbackCalls).toBe(1);
  });
});
