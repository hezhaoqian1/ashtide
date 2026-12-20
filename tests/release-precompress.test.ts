import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseReleaseCliArgs, runReleasePipeline } from '../tools/release/cli.ts';
import {
  assembleReleasePackage,
  BUILD_INFO_FILENAME,
  CHECKSUMS_FILENAME,
  formatChecksumsFile,
  type BuildInfoDocument,
} from '../tools/release/package.ts';
import {
  compressDeterministicBrotli,
  compressDeterministicGzip,
  generatePrecompressedSidecars,
  isPrecompressiblePath,
  verifyPrecompressedSidecarPayload,
} from '../tools/release/precompress.ts';
import {
  buildGzipCacheFromInventory,
  buildGzipCacheKey,
  collectDirectoryInventory,
  computeInventoryManifestSha256,
} from '../tools/release/repro.ts';
import { resolveBuildIdentity } from '../tools/release/version.ts';
import {
  clientAcceptsBrotli,
  clientAcceptsGzip,
  negotiateContentEncoding,
  startStaticReleaseServer,
  verifyReleaseArtifact,
} from '../tools/release/verify.ts';
import { createDeterministicZip, readZipEntries } from '../tools/release/zip.ts';

const TEXT_ENCODER = new TextEncoder();

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    total += chunks[i]!.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    out.set(chunks[i]!, offset);
    offset += chunks[i]!.byteLength;
  }
  return out;
}

function sha256(buf: Uint8Array | string): string {
  const h = createHash('sha256');
  if (typeof buf === 'string') {
    h.update(buf, 'utf8');
  } else {
    h.update(buf);
  }
  return h.digest('hex');
}

async function withTempDirAsync(prefix: string, fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}

function rawHttpRequest(params: {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
}): Promise<{
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: Uint8Array;
}> {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port: params.port,
        path: params.path,
        method: params.method ?? 'GET',
        headers: params.headers ?? {},
        agent: false,
      },
      (res) => {
        const chunks: Uint8Array[] = [];
        res.on('data', (chunk) => {
          chunks.push(typeof chunk === 'string' ? TEXT_ENCODER.encode(chunk) : chunk);
        });
        res.once('end', () => {
          resolveReq({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: concatBytes(chunks),
          });
        });
        res.once('error', rejectReq);
      },
    );
    req.once('error', rejectReq);
    req.end();
  });
}

describe('tools/release/precompress.ts deterministic .gz/.br sidecars & Brotli static verification', () => {
  it('produces cross-OS normalized GZIP & deterministic Brotli Q11 payloads with strict parameter bounds', () => {
    const sampleText = TEXT_ENCODER.encode(
      `export const gameState = ${JSON.stringify({ entities: Array.from({ length: 120 }, (_, i) => ({ id: i, x: i * 1.5, y: 100 })) })};\n`,
    );
    const gz1 = compressDeterministicGzip(sampleText);
    const gz2 = compressDeterministicGzip(sampleText);
    expect(bytesEqual(gz1, gz2)).toBe(true);
    // RFC 1952 magic + zeroed mtime [4..7] + unknown OS byte [9] = 0xFF
    expect(gz1[0]).toBe(0x1f);
    expect(gz1[1]).toBe(0x8b);
    expect([gz1[4], gz1[5], gz1[6], gz1[7]]).toEqual([0, 0, 0, 0]);
    expect(gz1[9]).toBe(0xff);
    expect(bytesEqual(gunzipSync(gz1), sampleText)).toBe(true);

    const br1 = compressDeterministicBrotli(sampleText, 'assets/game-sim-Ab12Cd34.js');
    const br2 = compressDeterministicBrotli(sampleText, 'assets/game-sim-Ab12Cd34.js');
    expect(bytesEqual(br1, br2)).toBe(true);
    expect(br1.byteLength).toBeLessThan(gz1.byteLength);
    expect(bytesEqual(brotliDecompressSync(br1), sampleText)).toBe(true);

    // Binary .wasm uses GENERIC mode cleanly and round-trips identically
    const wasmSample = new Uint8Array(2048);
    for (let i = 0; i < wasmSample.length; i += 1) {
      wasmSample[i] = i % 17;
    }
    const wasmBr = compressDeterministicBrotli(wasmSample, 'assets/engine.wasm');
    expect(bytesEqual(brotliDecompressSync(wasmBr), wasmSample)).toBe(true);

    expect(() => compressDeterministicGzip(sampleText, 0)).toThrow(/Invalid gzip level/);
    expect(() => compressDeterministicGzip(sampleText, 10)).toThrow(/Invalid gzip level/);
    expect(() => compressDeterministicBrotli(sampleText, 'a.js', -1)).toThrow(/Invalid brotli quality/);
    expect(() => compressDeterministicBrotli(sampleText, 'a.js', 12)).toThrow(/Invalid brotli quality/);
  });

  it('generates sorted sidecars only when smaller, skips non-compressible/empty/tiny assets, and rejects collisions', () => {
    expect(isPrecompressiblePath('index.html')).toBe(true);
    expect(isPrecompressiblePath('assets/index-Ab12Cd34.js')).toBe(true);
    expect(isPrecompressiblePath('assets/engine.wasm')).toBe(true);
    expect(isPrecompressiblePath('assets/sprite.png')).toBe(false);
    expect(isPrecompressiblePath('assets/font.woff2')).toBe(false);

    const bigJs = TEXT_ENCODER.encode(`export const data = "${'A'.repeat(2048)}";\n`);
    const tinyJs = TEXT_ENCODER.encode('x'); // 1 byte: neither .gz nor .br shrinks it
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const resA = generatePrecompressedSidecars([
      { relativePath: 'assets/sprite.png', data: pngBytes },
      { relativePath: 'assets/tiny.js', data: tinyJs },
      { relativePath: 'assets/empty.js', data: new Uint8Array(0) },
      { relativePath: 'index.html', data: bigJs },
      { relativePath: 'assets/app.js', data: bigJs },
    ]);
    const resB = generatePrecompressedSidecars([
      { relativePath: 'assets/app.js', data: bigJs },
      { relativePath: 'index.html', data: bigJs },
      { relativePath: 'assets/empty.js', data: new Uint8Array(0) },
      { relativePath: 'assets/tiny.js', data: tinyJs },
      { relativePath: 'assets/sprite.png', data: pngBytes },
    ]);

    expect(resA.sidecars.map((s) => s.path)).toEqual([
      'assets/app.js.br',
      'assets/app.js.gz',
      'index.html.br',
      'index.html.gz',
    ]);
    expect(resA.sidecars.map((s) => s.sha256)).toEqual(resB.sidecars.map((s) => s.sha256));
    expect(resA.totalBrotliSidecarBytes).toBeGreaterThan(0);
    expect(resA.totalGzipSidecarBytes).toBeGreaterThan(0);
    // Exact mathematical invariant: emitted sidecars + skipped encoding slots === inputs.length * 2
    expect(resA.sidecars.length + resA.skippedCount).toBe(10);
    // [Audit Finding #4] gzipByteLengths records exact L9 gzip sizes for all compressible assets (including tiny unemitted ones)
    expect(resA.gzipByteLengths.get('assets/app.js')).toBe(
      resA.sidecars.find((s) => s.path === 'assets/app.js.gz')!.bytes,
    );
    expect(resA.gzipByteLengths.get('assets/tiny.js')).toBe(
      compressDeterministicGzip(tinyJs).byteLength,
    );

    // Collision with pre-existing .gz/.br (including case-insensitive on Windows AND file-vs-directory ancestor collisions) MUST throw
    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js.BR', data: new Uint8Array([1, 2, 3]) },
      ]),
    ).toThrow(/collides/i);
    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js.gz', data: new Uint8Array([1, 2, 3]) },
      ]),
    ).toThrow(/collides/i);
    // [Audit Finding #4] Ancestor directory collision (assets/app.js.br/meta.bin) MUST throw before touching stageDir
    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js.br/meta.bin', data: new Uint8Array([1, 2, 3]) },
      ]),
    ).toThrow(/collides/i);
    // [Audit P3 #3] Unsafe relative paths MUST throw
    expect(() =>
      generatePrecompressedSidecars([{ relativePath: '../evil.js', data: bigJs }]),
    ).toThrow(/Unsafe/i);
    expect(() =>
      generatePrecompressedSidecars([{ relativePath: '', data: bigJs }]),
    ).toThrow(/Unsafe/i);

    // [Audit R152 #3] Cross-platform path safety & case-colliding directory guards in generatePrecompressedSidecars
    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/a.js', data: bigJs },
        { relativePath: 'ASSETS/b.js', data: bigJs },
      ]),
    ).toThrow(/Case-colliding/i);
    for (const badPath of [
      'assets:ads/app.js',
      'assets/CON.js',
      'assets/NUL.json',
      'assets /app.js',
      'assets./app.js',
      'assets/a<b.js',
      'assets/bad\uD800.js',
      'assets\\app.js',
    ]) {
      expect(
        () => generatePrecompressedSidecars([{ relativePath: badPath, data: bigJs }]),
        `expected unsafe path ${JSON.stringify(badPath)} to throw`,
      ).toThrow(/Unsafe/i);
    }

    // Payload verification + bomb protection
    const brSidecar = resA.sidecars.find((s) => s.path === 'assets/app.js.br')!;
    const gzSidecar = resA.sidecars.find((s) => s.path === 'assets/app.js.gz')!;
    const expectedHash = sha256(bigJs);
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'br',
        compressed: brSidecar.data,
        expectedSourceSha256: expectedHash,
        expectedSourceBytes: bigJs.byteLength,
      }).ok,
    ).toBe(true);
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'br',
        compressed: brSidecar.data,
        expectedSourceSha256: expectedHash,
        expectedSourceBytes: bigJs.byteLength,
        maxOutputLength: 64,
      }).ok,
    ).toBe(false);
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'br',
        compressed: new Uint8Array([0xff, 0x00, 0xaa]),
        expectedSourceSha256: expectedHash,
      }).ok,
    ).toBe(false);

    // [Audit R152 #4] Fail-closed input validation in verifyPrecompressedSidecarPayload (never throw TypeError, reject unknown encoding & invalid expectedSourceBytes)
    const badEncRes = verifyPrecompressedSidecarPayload({
      encoding: 'deflate' as unknown as 'gzip',
      compressed: gzSidecar.data,
      expectedSourceSha256: expectedHash,
    });
    expect(badEncRes.ok).toBe(false);
    expect(badEncRes.error).toMatch(/Unsupported sidecar encoding/i);

    const undefShaRes = verifyPrecompressedSidecarPayload({
      encoding: 'gzip',
      compressed: gzSidecar.data,
      expectedSourceSha256: undefined as unknown as string,
    });
    expect(undefShaRes.ok).toBe(false);
    expect(undefShaRes.error).toMatch(/Invalid expectedSourceSha256/i);

    const badShaRes = verifyPrecompressedSidecarPayload({
      encoding: 'gzip',
      compressed: gzSidecar.data,
      expectedSourceSha256: 'not-hex',
    });
    expect(badShaRes.ok).toBe(false);
    expect(badShaRes.error).toMatch(/Invalid expectedSourceSha256/i);

    const badBufRes = verifyPrecompressedSidecarPayload({
      encoding: 'gzip',
      compressed: 'not-uint8array' as unknown as Uint8Array,
      expectedSourceSha256: expectedHash,
    });
    expect(badBufRes.ok).toBe(false);
    expect(badBufRes.error).toMatch(/Uint8Array/i);

    for (const badExpectedBytes of [Number.POSITIVE_INFINITY, -1, 1.5, Number.NaN]) {
      const res = verifyPrecompressedSidecarPayload({
        encoding: 'gzip',
        compressed: gzSidecar.data,
        expectedSourceSha256: expectedHash,
        expectedSourceBytes: badExpectedBytes,
      });
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/Invalid expectedSourceBytes/i);
    }

    // [Audit R175-2 P1] Reject trailing garbage on .br/.gz sidecars and empty/truncated streams while preserving valid empty payloads
    const emptySha256 = createHash('sha256').update(new Uint8Array(0)).digest('hex');
    const brWithJunk = new Uint8Array(brSidecar.data.byteLength + 4);
    brWithJunk.set(brSidecar.data, 0);
    brWithJunk.set([0xde, 0xad, 0xbe, 0xef], brSidecar.data.byteLength);
    const brJunkRes = verifyPrecompressedSidecarPayload({
      encoding: 'br',
      compressed: brWithJunk,
      expectedSourceSha256: expectedHash,
      expectedSourceBytes: bigJs.byteLength,
    });
    expect(brJunkRes.ok).toBe(false);
    expect(brJunkRes.error).toMatch(/trailing|unconsumed/i);

    const brWithOneByte = new Uint8Array(brSidecar.data.byteLength + 1);
    brWithOneByte.set(brSidecar.data, 0);
    brWithOneByte[brSidecar.data.byteLength] = 0x00;
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'br',
        compressed: brWithOneByte,
        expectedSourceSha256: expectedHash,
        expectedSourceBytes: bigJs.byteLength,
      }).ok,
    ).toBe(false);

    const gzWithTrailingZero = new Uint8Array(gzSidecar.data.byteLength + 1);
    gzWithTrailingZero.set(gzSidecar.data, 0);
    gzWithTrailingZero[gzSidecar.data.byteLength] = 0x00;
    const gzZeroRes = verifyPrecompressedSidecarPayload({
      encoding: 'gzip',
      compressed: gzWithTrailingZero,
      expectedSourceSha256: expectedHash,
      expectedSourceBytes: bigJs.byteLength,
    });
    expect(gzZeroRes.ok).toBe(false);
    expect(gzZeroRes.error).toMatch(/trailing|unconsumed/i);

    const emptyBrRes = verifyPrecompressedSidecarPayload({
      encoding: 'br',
      compressed: new Uint8Array(0),
      expectedSourceSha256: emptySha256,
      expectedSourceBytes: 0,
    });
    expect(emptyBrRes.ok).toBe(false);
    expect(emptyBrRes.error).toMatch(/empty|invalid/i);

    const emptyGzRes = verifyPrecompressedSidecarPayload({
      encoding: 'gzip',
      compressed: new Uint8Array(0),
      expectedSourceSha256: emptySha256,
      expectedSourceBytes: 0,
    });
    expect(emptyGzRes.ok).toBe(false);
    expect(emptyGzRes.error).toMatch(/empty|short|invalid/i);

    const shortGzRes = verifyPrecompressedSidecarPayload({
      encoding: 'gzip',
      compressed: new Uint8Array(19),
      expectedSourceSha256: emptySha256,
      expectedSourceBytes: 0,
    });
    expect(shortGzRes.ok).toBe(false);
    expect(shortGzRes.error).toMatch(/too short|20 B/i);

    // Truncated Brotli (1-byte 0x00 and full stream minus last byte), lone trailing 0x1f on gzip, and multi-member gzip + trailing byte MUST all reject
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'br',
        compressed: new Uint8Array([0x00]),
        expectedSourceSha256: emptySha256,
        expectedSourceBytes: 0,
      }).ok,
    ).toBe(false);
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'br',
        compressed: brSidecar.data.subarray(0, brSidecar.data.byteLength - 1),
        expectedSourceSha256: expectedHash,
        expectedSourceBytes: bigJs.byteLength,
      }).ok,
    ).toBe(false);
    const gzWithTrailing1f = new Uint8Array(gzSidecar.data.byteLength + 1);
    gzWithTrailing1f.set(gzSidecar.data, 0);
    gzWithTrailing1f[gzSidecar.data.byteLength] = 0x1f;
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'gzip',
        compressed: gzWithTrailing1f,
        expectedSourceSha256: expectedHash,
        expectedSourceBytes: bigJs.byteLength,
      }).ok,
    ).toBe(false);
    const validEmptyGzForMulti = compressDeterministicGzip(new Uint8Array(0));
    const gzMultiWithTrailingZero = new Uint8Array(
      gzSidecar.data.byteLength + validEmptyGzForMulti.byteLength + 1,
    );
    gzMultiWithTrailingZero.set(gzSidecar.data, 0);
    gzMultiWithTrailingZero.set(validEmptyGzForMulti, gzSidecar.data.byteLength);
    gzMultiWithTrailingZero[gzMultiWithTrailingZero.byteLength - 1] = 0x00;
    const gzMultiJunkRes = verifyPrecompressedSidecarPayload({
      encoding: 'gzip',
      compressed: gzMultiWithTrailingZero,
      expectedSourceSha256: expectedHash,
      expectedSourceBytes: bigJs.byteLength,
    });
    expect(gzMultiJunkRes.ok).toBe(false);
    expect(gzMultiJunkRes.error).toMatch(/trailing|unconsumed/i);

    // Valid compressed empty payloads (1-byte RFC 7932 Brotli & 20-byte RFC 1952 GZIP) MUST still verify ok
    const validEmptyBr = compressDeterministicBrotli(new Uint8Array(0), 'assets/empty.js');
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'br',
        compressed: validEmptyBr,
        expectedSourceSha256: emptySha256,
        expectedSourceBytes: 0,
      }).ok,
    ).toBe(true);
    const validEmptyGz = compressDeterministicGzip(new Uint8Array(0));
    expect(
      verifyPrecompressedSidecarPayload({
        encoding: 'gzip',
        compressed: validEmptyGz,
        expectedSourceSha256: emptySha256,
        expectedSourceBytes: 0,
      }).ok,
    ).toBe(true);
  });

  it('negotiates RFC 9110 Accept-Encoding for br and gzip with strict qvalues and precedence', () => {
    expect(negotiateContentEncoding('gzip, deflate, br', { br: true, gzip: true })).toBe('br');
    expect(negotiateContentEncoding('gzip, deflate, br', { br: false, gzip: true })).toBe('gzip');
    expect(negotiateContentEncoding('gzip, deflate, br', { br: false, gzip: false })).toBeNull();
    expect(negotiateContentEncoding('gzip;q=1.0, br;q=0.5', { br: true, gzip: true })).toBe('gzip');
    expect(negotiateContentEncoding('br;q=0, gzip;q=1', { br: true, gzip: true })).toBe('gzip');
    expect(negotiateContentEncoding('*;q=0.8, br;q=0', { br: true, gzip: true })).toBe('gzip');
    expect(negotiateContentEncoding('*;q=0', { br: true, gzip: true })).toBeNull();
    expect(negotiateContentEncoding('br;q=2.0, gzip;q=0.5', { br: true, gzip: true })).toBe('gzip');
    expect(negotiateContentEncoding('x-gzip;q=0.9', { br: true, gzip: true })).toBe('gzip');
    // [Audit Finding #2] Explicit identity preference ranked higher than br/gzip MUST return null (identity)
    expect(
      negotiateContentEncoding('identity;q=1.0, br;q=0.2, gzip;q=0.1', { br: true, gzip: true }),
    ).toBeNull();
    expect(negotiateContentEncoding('identity, gzip;q=0.5', { br: false, gzip: true })).toBeNull();
    // [Audit Finding #2] Duplicate ;q= or unknown non-q parameters MUST discard malformed member
    expect(negotiateContentEncoding('br;q=0;q=1', { br: true, gzip: false })).toBeNull();
    expect(negotiateContentEncoding('br;foo=bar', { br: true, gzip: false })).toBeNull();
    expect(negotiateContentEncoding('br;q=0;q=1, gzip;q=0.5', { br: true, gzip: true })).toBe('gzip');
    // [Audit 9a1c6afb #3] Wildcard '*' applies to identity ranking & empty semicolon params MUST be discarded
    expect(negotiateContentEncoding('br;q=0.2, *;q=1.0', { br: true, gzip: false })).toBeNull();
    expect(clientAcceptsGzip('gzip;q=0.2, *')).toBe(false);
    expect(negotiateContentEncoding('br;', { br: true, gzip: false })).toBeNull();
    expect(negotiateContentEncoding('br;;q=0.5', { br: true, gzip: false })).toBeNull();
    expect(clientAcceptsBrotli('gzip, deflate, br')).toBe(true);
    expect(clientAcceptsBrotli('br;q=0, *')).toBe(false);
    expect(clientAcceptsGzip('gzip, deflate, br')).toBe(true);
    expect(clientAcceptsGzip('gzip;q=0, br')).toBe(false);
  });

  it('assembleReleasePackage({ precompress: true }) produces byte-identical ZIPs, verifies cleanly, and rejects forged/tampered or stray sidecars', async () => {
    await withTempDirAsync('ashtide-rel-precomp-pkg-', async (repoDir) => {
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );
      const identity = resolveBuildIdentity(repoDir, {
        env: { SOURCE_DATE_EPOCH: '1740000000' },
      });
      const distDir = join(repoDir, 'dist');
      mkdirSync(join(distDir, 'assets'), { recursive: true });

      const jsBody = `export const payload = "${'AshtidePlayableChunk_'.repeat(160)}";\n`;
      const htmlBody = [
        '<!doctype html><html><head>',
        `<meta name="ashtide-version" content="${identity.versionTag}">`,
        `<meta name="ashtide-commit" content="${identity.git.shortSha}">`,
        `<meta name="ashtide-build-epoch" content="${identity.buildDateIso}">`,
        '<script type="module" src="./assets/index-Ab12Cd34.js"></script>',
        '</head><body><div id="app"></div><!-- ',
        'P'.repeat(400),
        ' --></body></html>',
      ].join('');
      writeFileSync(join(distDir, 'index.html'), htmlBody, 'utf8');
      writeFileSync(join(distDir, 'assets', 'index-Ab12Cd34.js'), jsBody, 'utf8');
      // [01fc7cf7 P3 #2] Include non-precompressible .png and 0-byte .js to exercise deferGzipToPrecompress fallback parity
      writeFileSync(
        join(distDir, 'assets', 'icon.png'),
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]),
      );
      writeFileSync(join(distDir, 'assets', 'empty-Ab12Cd34.js'), new Uint8Array(0));

      // 1) Default (precompress omitted) omits buildInfo.precompressed and produces zero sidecars
      const defaultPkg = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel-default'),
        identity,
      });
      expect(defaultPkg.precompressSummary.enabled).toBe(false);
      expect(defaultPkg.buildInfo.precompressed).toBeUndefined();
      expect(existsSync(join(defaultPkg.stageDir, 'index.html.br'))).toBe(false);

      // 2) Two independent precompressed runs produce 100% SHA-256 identical ZIP archives
      const pkgA = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel-a'),
        identity,
        precompress: true,
      });
      const pkgB = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel-b'),
        identity,
        precompress: true,
      });
      expect(pkgA.precompressSummary.enabled).toBe(true);
      expect(pkgA.precompressSummary.sidecars.map((s) => s.path)).toEqual([
        'assets/index-Ab12Cd34.js.br',
        'assets/index-Ab12Cd34.js.gz',
        'index.html.br',
        'index.html.gz',
      ]);
      expect(pkgA.zipSha256).toBe(pkgB.zipSha256);
      expect(pkgA.buildInfo.files).toEqual(defaultPkg.buildInfo.files);
      expect(pkgA.buildInfo.distTotalBytes).toBe(defaultPkg.buildInfo.distTotalBytes);
      expect(pkgA.buildInfo.distTotalGzipBytes).toBe(defaultPkg.buildInfo.distTotalGzipBytes);
      expect(pkgA.buildInfo.precompressed).toHaveLength(4);

      // [Audit R47 P2-1] Reusing L9 gzip buffers captured during Gate #3 inventory avoids redundant L9 compression
      // while remaining bit-identical and safely falling back on non-L9 levels or corrupt/mismatched cache entries
      const capturedBuffers = new Map<string, Uint8Array>();
      const capturedInv = collectDirectoryInventory(distDir, {
        computeGzip: true,
        onGzipBuffer: (rel, sha, buf) => {
          capturedBuffers.set(buildGzipCacheKey(rel, sha), buf);
        },
      });
      expect(capturedBuffers.size).toBe(capturedInv.length);
      let secondPassCallbacks = 0;
      collectDirectoryInventory(distDir, {
        computeGzip: true,
        reuseGzipFrom: buildGzipCacheFromInventory(capturedInv),
        onGzipBuffer: () => {
          secondPassCallbacks += 1;
        },
      });
      expect(secondPassCallbacks).toBe(0);

      const pkgReused = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel-pre-reused'),
        identity,
        reuseGzipFrom: buildGzipCacheFromInventory(capturedInv),
        reuseGzipBuffers: capturedBuffers,
        precompress: true,
      });
      expect(pkgReused.precompressSummary.gzipReusedCount).toBe(2);
      expect(pkgReused.zipSha256).toBe(pkgA.zipSha256);

      // Non-L9 gzipLevel, non-L9 cached buffer (XFL !== 0x02), non-zero FLG, 18B truncated, or body/CRC-corrupt cached buffers
      // must safely fall back to fresh L9 compression, and valid cached buffers must never be mutated in place
      const htmlBytes = readFileSync(join(distDir, 'index.html'));
      const htmlKey = buildGzipCacheKey('index.html', sha256(htmlBytes));
      const origCachedSnapshot = new Uint8Array(capturedBuffers.get(htmlKey)!);
      const validReuseRes = generatePrecompressedSidecars(
        [{ relativePath: 'index.html', data: htmlBytes }],
        { reuseGzipBuffers: capturedBuffers },
      );
      expect(validReuseRes.gzipReusedCount).toBe(1);
      expect(bytesEqual(capturedBuffers.get(htmlKey)!, origCachedSnapshot)).toBe(true);

      const nonL9Res = generatePrecompressedSidecars(
        [{ relativePath: 'index.html', data: htmlBytes }],
        { gzipLevel: 6, reuseGzipBuffers: capturedBuffers },
      );
      expect(nonL9Res.gzipReusedCount).toBe(0);

      const level6Cached = new Uint8Array(gzipSync(htmlBytes, { level: 6 }));
      const badIsize = new Uint8Array(origCachedSnapshot);
      badIsize[badIsize.byteLength - 1] = (badIsize[badIsize.byteLength - 1]! ^ 0xff) & 0xff;
      const badFhcrc = new Uint8Array(origCachedSnapshot);
      badFhcrc[3] = 0x02;
      const badFname = new Uint8Array(origCachedSnapshot);
      badFname[3] = 0x08;
      const badReservedFlg = new Uint8Array(origCachedSnapshot);
      badReservedFlg[3] = 0x80;
      const badCrcBody = new Uint8Array(origCachedSnapshot);
      badCrcBody[badCrcBody.byteLength - 6] = (badCrcBody[badCrcBody.byteLength - 6]! ^ 0xff) & 0xff;
      const truncated18 = new Uint8Array(18);
      truncated18.set([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x02, 0xff], 0);
      truncated18[14] = htmlBytes.byteLength & 0xff;
      truncated18[15] = (htmlBytes.byteLength >>> 8) & 0xff;
      truncated18[16] = (htmlBytes.byteLength >>> 16) & 0xff;
      truncated18[17] = (htmlBytes.byteLength >>> 24) & 0xff;

      // [Audit R152 #2] Multi-member concatenated GZIP (empty L9 member + L1 member with non-zero mtime & OS)
      // and trailing-garbage single-member GZIP MUST NOT be reused!
      const emptyL9Member = new Uint8Array(gzipSync(new Uint8Array(0), { level: 9 }));
      const fastL1Member = new Uint8Array(gzipSync(htmlBytes, { level: 1 }));
      fastL1Member[4] = 0x12;
      fastL1Member[5] = 0x34;
      fastL1Member[6] = 0x56;
      fastL1Member[7] = 0x78;
      fastL1Member[9] = 0x03;
      const multiMemberBypass = new Uint8Array(emptyL9Member.byteLength + fastL1Member.byteLength);
      multiMemberBypass.set(emptyL9Member, 0);
      multiMemberBypass.set(fastL1Member, emptyL9Member.byteLength);

      const trailingGarbage = new Uint8Array(origCachedSnapshot.byteLength + 4);
      trailingGarbage.set(origCachedSnapshot.subarray(0, origCachedSnapshot.byteLength - 8), 0);
      trailingGarbage.set([0xde, 0xad, 0xbe, 0xef], origCachedSnapshot.byteLength - 8);
      trailingGarbage.set(
        origCachedSnapshot.subarray(origCachedSnapshot.byteLength - 8),
        origCachedSnapshot.byteLength - 4,
      );

      const expectedFreshGz = compressDeterministicGzip(htmlBytes);
      for (const badBuf of [
        level6Cached,
        badIsize,
        badFhcrc,
        badFname,
        badReservedFlg,
        badCrcBody,
        truncated18,
        multiMemberBypass,
        trailingGarbage,
        new Uint8Array([1, 2, 3]),
      ]) {
        const fbRes = generatePrecompressedSidecars(
          [{ relativePath: 'index.html', data: htmlBytes }],
          { reuseGzipBuffers: new Map([[htmlKey, badBuf]]) },
        );
        expect(fbRes.gzipReusedCount).toBe(0);
        const gzOut = fbRes.sidecars.find((s) => s.encoding === 'gzip');
        expect(gzOut).toBeDefined();
        expect(bytesEqual(gzOut!.data, expectedFreshGz)).toBe(true);
        expect(bytesEqual(gunzipSync(gzOut!.data), htmlBytes)).toBe(true);
      }

      // [Audit R57 P2-2] Precomputed item.sha256 avoids redundant SHA-256 hashing while keeping
      // strict payload verification safe against stale/poisoned digests, malformed hex, and non-zero byteOffset subarrays
      const syntheticSha = 'a'.repeat(64);
      const syntheticKey = buildGzipCacheKey('index.html', syntheticSha);
      const precomputedHitRes = generatePrecompressedSidecars(
        [{ relativePath: 'index.html', data: htmlBytes, sha256: syntheticSha.toUpperCase() }],
        { reuseGzipBuffers: new Map([[syntheticKey, origCachedSnapshot]]) },
      );
      expect(precomputedHitRes.gzipReusedCount).toBe(1);

      const poisonedSha = 'b'.repeat(64);
      const poisonedKey = buildGzipCacheKey('index.html', poisonedSha);
      const otherGz = new Uint8Array(gzipSync(new TextEncoder().encode('other payload '.repeat(30)), { level: 9 }));
      const poisonedRes = generatePrecompressedSidecars(
        [{ relativePath: 'index.html', data: htmlBytes, sha256: poisonedSha }],
        { reuseGzipBuffers: new Map([[poisonedKey, otherGz]]) },
      );
      expect(poisonedRes.gzipReusedCount).toBe(0);
      expect(
        bytesEqual(
          gunzipSync(poisonedRes.sidecars.find((s) => s.encoding === 'gzip')!.data),
          htmlBytes,
        ),
      ).toBe(true);

      const malformedShaRes = generatePrecompressedSidecars(
        [{ relativePath: 'index.html', data: htmlBytes, sha256: 'not-a-valid-hex-sha' }],
        { reuseGzipBuffers: capturedBuffers },
      );
      expect(malformedShaRes.gzipReusedCount).toBe(1);

      const paddedBacking = new Uint8Array(htmlBytes.byteLength + 2);
      paddedBacking[0] = 0x55;
      paddedBacking.set(htmlBytes, 1);
      paddedBacking[paddedBacking.byteLength - 1] = 0xaa;
      const htmlSubarray = paddedBacking.subarray(1, 1 + htmlBytes.byteLength);
      expect(htmlSubarray.byteOffset).toBe(1);
      const subarrayHitRes = generatePrecompressedSidecars(
        [{ relativePath: 'index.html', data: htmlSubarray }],
        { reuseGzipBuffers: capturedBuffers },
      );
      expect(subarrayHitRes.gzipReusedCount).toBe(1);
      const flippedSubBacking = new Uint8Array(paddedBacking);
      flippedSubBacking[1] = (flippedSubBacking[1]! ^ 0x01) & 0xff;
      const flippedSubarray = flippedSubBacking.subarray(1, 1 + htmlBytes.byteLength);
      const flippedSubKey = buildGzipCacheKey('index.html', createHash('sha256').update(flippedSubarray).digest('hex'));
      const subarrayMismatchRes = generatePrecompressedSidecars(
        [{ relativePath: 'index.html', data: flippedSubarray }],
        { reuseGzipBuffers: new Map([[flippedSubKey, origCachedSnapshot]]) },
      );
      expect(subarrayMismatchRes.gzipReusedCount).toBe(0);

      // [Audit e576ecf1 P3-2] Verify zip.ts ALREADY_COMPRESSED_EXTENSIONS STORE fast-path:
      // .br/.gz/.png use STORE (0) while .js/.html and files inside a .gz-named dir use DEFLATE (8)
      const parsedPkgZip = readZipEntries(readFileSync(pkgA.zipPath));
      const methodByPath = new Map(parsedPkgZip.map((e) => [e.path, e.compressionMethod]));
      expect(methodByPath.get('assets/index-Ab12Cd34.js.br')).toBe(0);
      expect(methodByPath.get('assets/index-Ab12Cd34.js.gz')).toBe(0);
      expect(methodByPath.get('assets/icon.png')).toBe(0);
      expect(methodByPath.get('assets/index-Ab12Cd34.js')).toBe(8);
      expect(methodByPath.get('index.html')).toBe(8);

      // Non-vacuous check: identical highly-compressible payload MUST use STORE (0) under .png/.br
      // (proving ALREADY_COMPRESSED_EXTENSIONS skips deflate) and DEFLATE (8) under assets.gz/readme
      const repeatable = TEXT_ENCODER.encode('Repeatable text inside a .gz-named folder '.repeat(25));
      const dirDotGzZip = createDeterministicZip([
        { path: 'assets.gz/readme', data: repeatable },
        { path: 'assets/compressible-fake.png', data: repeatable },
        { path: 'assets/compressible-fake.br', data: repeatable },
      ]);
      const dirDotGzMethods = new Map(
        readZipEntries(dirDotGzZip).map((e) => [e.path, e.compressionMethod]),
      );
      expect(dirDotGzMethods.get('assets.gz/readme')).toBe(8);
      expect(dirDotGzMethods.get('assets/compressible-fake.png')).toBe(0);
      expect(dirDotGzMethods.get('assets/compressible-fake.br')).toBe(0);

      // 3) verifyReleaseArtifact passes cleanly on the precompressed ZIP
      const okReport = await verifyReleaseArtifact({
        zipPath: pkgA.zipPath,
        skipBrowser: true,
      });
      expect(okReport.ok).toBe(true);
      expect(okReport.checksumsOk).toBe(true);
      expect(okReport.errors).toEqual([]);

      // 4) Even if an attacker tampers with a .br sidecar AND re-signs both build-info.json & CHECKSUMS.sha256,
      //    verifyReleaseArtifact MUST catch the decompressed payload mismatch!
      const forgedDir = pkgA.stageDir;
      const bogusBr = compressDeterministicBrotli(
        TEXT_ENCODER.encode('export const evil = true;\n'),
        'assets/index-Ab12Cd34.js',
      );
      const targetBrRel = 'assets/index-Ab12Cd34.js.br';
      writeFileSync(join(forgedDir, targetBrRel), bogusBr);
      const forgedBuildInfo = JSON.parse(
        readFileSync(join(forgedDir, BUILD_INFO_FILENAME), 'utf8'),
      ) as BuildInfoDocument;
      const updatedPrecompressed = (forgedBuildInfo.precompressed ?? []).map((entry) =>
        entry.path === targetBrRel
          ? { ...entry, bytes: bogusBr.byteLength, sha256: sha256(bogusBr) }
          : entry,
      );
      const forgedBuildInfoText = `${JSON.stringify({ ...forgedBuildInfo, precompressed: updatedPrecompressed }, null, 2)}\n`;
      writeFileSync(join(forgedDir, BUILD_INFO_FILENAME), forgedBuildInfoText, 'utf8');

      // Re-sign CHECKSUMS.sha256 cleanly so ONLY decompression parity can catch this forgery
      const updatedChecksums = pkgA.checksumEntries.map((entry) => {
        if (entry.relativePath === targetBrRel) {
          return { relativePath: entry.relativePath, sha256: sha256(bogusBr) };
        }
        if (entry.relativePath === BUILD_INFO_FILENAME) {
          return { relativePath: entry.relativePath, sha256: sha256(forgedBuildInfoText) };
        }
        return entry;
      });
      writeFileSync(join(forgedDir, CHECKSUMS_FILENAME), formatChecksumsFile(updatedChecksums), 'utf8');

      const forgedReport = await verifyReleaseArtifact({
        dirPath: forgedDir,
        skipBrowser: true,
      });
      expect(forgedReport.ok).toBe(false);
      expect(forgedReport.checksumsOk).toBe(true);
      expect(forgedReport.errors.some((e) => e.includes('precompressed payload parity failed'))).toBe(
        true,
      );

      // 5) Unlisted stray .br file inside pkgB.stageDir MUST fail verification
      writeFileSync(join(pkgB.stageDir, 'assets', 'stray.js.br'), bogusBr);
      const strayReport = await verifyReleaseArtifact({
        dirPath: pkgB.stageDir,
        skipBrowser: true,
      });
      expect(strayReport.ok).toBe(false);

      // 6) [Audit Finding #1] Smuggling a malicious .br inside build-info.json files[] (omitting precompressed[])
      //    MUST be rejected by verifyReleaseArtifact (isolating ONLY the smuggling error) AND rejected by assembleReleasePackage!
      const smuggleBasePkg = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel-smuggle-base'),
        identity,
      });
      const smuggleStage = smuggleBasePkg.stageDir;
      writeFileSync(join(smuggleStage, targetBrRel), bogusBr);
      const smuggleInfo = JSON.parse(
        readFileSync(join(smuggleStage, BUILD_INFO_FILENAME), 'utf8'),
      ) as BuildInfoDocument;
      const smuggledFiles = [
        ...smuggleInfo.files,
        {
          path: targetBrRel,
          bytes: bogusBr.byteLength,
          gzipBytes: bogusBr.byteLength,
          sha256: sha256(bogusBr),
        },
      ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const smuggledManifestSha = computeInventoryManifestSha256(
        smuggledFiles.map((f) => ({
          relativePath: f.path,
          bytes: f.bytes,
          gzipBytes: f.gzipBytes,
          sha256: f.sha256,
        })),
      );
      const smuggledInfoText = `${JSON.stringify(
        {
          ...smuggleInfo,
          distTotalBytes: smuggleInfo.distTotalBytes + bogusBr.byteLength,
          distTotalGzipBytes: smuggleInfo.distTotalGzipBytes + bogusBr.byteLength,
          distManifestSha256: smuggledManifestSha,
          files: smuggledFiles,
        },
        null,
        2,
      )}\n`;
      writeFileSync(join(smuggleStage, BUILD_INFO_FILENAME), smuggledInfoText, 'utf8');
      const smuggledChecksums = [
        ...smuggleBasePkg.checksumEntries.map((e) =>
          e.relativePath === BUILD_INFO_FILENAME
            ? { relativePath: e.relativePath, sha256: sha256(smuggledInfoText) }
            : e,
        ),
        { relativePath: targetBrRel, sha256: sha256(bogusBr) },
      ];
      writeFileSync(join(smuggleStage, CHECKSUMS_FILENAME), formatChecksumsFile(smuggledChecksums), 'utf8');

      const smuggleReport = await verifyReleaseArtifact({
        dirPath: smuggleStage,
        skipBrowser: true,
      });
      expect(smuggleReport.ok).toBe(false);
      expect(smuggleReport.buildInfo).toBeNull();
      expect(smuggleReport.checksumsOk).toBe(true);
      expect(smuggleReport.errors).toHaveLength(1);
      expect(smuggleReport.errors[0]).toMatch(/precompressed/i);

      // 6c) [Audit 9a1c6afb #1] Direct reserved metadata files (README.txt) + README.txt.br in precompressed[]
      //     AND reserved-name subdirectory substitution (KNOWN_ISSUES.md/injected.js) inside files[] MUST be rejected!
      {
        const directMetaPkg = assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: join(repoDir, 'rel-direct-meta'),
          identity,
        });
        const dmStage = directMetaPkg.stageDir;
        const readmeRaw = readFileSync(join(dmStage, 'README.txt'));
        const readmeBr = compressDeterministicBrotli(readmeRaw, 'README.txt');
        writeFileSync(join(dmStage, 'README.txt.br'), readmeBr);
        const dmBaseInfo = JSON.parse(
          readFileSync(join(dmStage, BUILD_INFO_FILENAME), 'utf8'),
        ) as BuildInfoDocument;
        const dmFiles = [
          ...dmBaseInfo.files,
          {
            path: 'README.txt',
            bytes: readmeRaw.byteLength,
            gzipBytes: compressDeterministicGzip(readmeRaw).byteLength,
            sha256: sha256(readmeRaw),
          },
        ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        const dmInfoText = `${JSON.stringify(
          {
            ...dmBaseInfo,
            distTotalBytes: dmBaseInfo.distTotalBytes + readmeRaw.byteLength,
            distManifestSha256: computeInventoryManifestSha256(
              dmFiles.map((f) => ({
                relativePath: f.path,
                bytes: f.bytes,
                gzipBytes: f.gzipBytes,
                sha256: f.sha256,
              })),
            ),
            files: dmFiles,
            precompressed: [
              {
                path: 'README.txt.br',
                sourcePath: 'README.txt',
                encoding: 'br',
                bytes: readmeBr.byteLength,
                sha256: sha256(readmeBr),
              },
            ],
          },
          null,
          2,
        )}\n`;
        writeFileSync(join(dmStage, BUILD_INFO_FILENAME), dmInfoText, 'utf8');
        const dmChecksums = [
          ...directMetaPkg.checksumEntries.map((e) =>
            e.relativePath === BUILD_INFO_FILENAME
              ? { relativePath: e.relativePath, sha256: sha256(dmInfoText) }
              : e,
          ),
          { relativePath: 'README.txt.br', sha256: sha256(readmeBr) },
        ];
        writeFileSync(join(dmStage, CHECKSUMS_FILENAME), formatChecksumsFile(dmChecksums), 'utf8');
        const dmReport = await verifyReleaseArtifact({ dirPath: dmStage, skipBrowser: true });
        expect(dmReport.ok).toBe(false);
        expect(dmReport.buildInfo).toBeNull();
        expect(dmReport.errors.some((e) => /reserved release metadata/i.test(e))).toBe(true);
      }

      {
        const subDirMetaPkg = assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: join(repoDir, 'rel-subdir-meta'),
          identity,
        });
        const sdStage = subDirMetaPkg.stageDir;
        rmSync(join(sdStage, 'KNOWN_ISSUES.md'), { force: true });
        mkdirSync(join(sdStage, 'KNOWN_ISSUES.md'), { recursive: true });
        const injectedJs = TEXT_ENCODER.encode('export const injected = 1;\n');
        writeFileSync(join(sdStage, 'KNOWN_ISSUES.md', 'injected.js'), injectedJs);
        const sdBaseInfo = JSON.parse(
          readFileSync(join(sdStage, BUILD_INFO_FILENAME), 'utf8'),
        ) as BuildInfoDocument;
        const sdFiles = [
          ...sdBaseInfo.files,
          {
            path: 'KNOWN_ISSUES.md/injected.js',
            bytes: injectedJs.byteLength,
            gzipBytes: compressDeterministicGzip(injectedJs).byteLength,
            sha256: sha256(injectedJs),
          },
        ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        const sdInfoText = `${JSON.stringify(
          {
            ...sdBaseInfo,
            distTotalBytes: sdBaseInfo.distTotalBytes + injectedJs.byteLength,
            distManifestSha256: computeInventoryManifestSha256(
              sdFiles.map((f) => ({
                relativePath: f.path,
                bytes: f.bytes,
                gzipBytes: f.gzipBytes,
                sha256: f.sha256,
              })),
            ),
            files: sdFiles,
          },
          null,
          2,
        )}\n`;
        writeFileSync(join(sdStage, BUILD_INFO_FILENAME), sdInfoText, 'utf8');
        const sdChecksums = [
          ...subDirMetaPkg.checksumEntries
            .filter((e) => e.relativePath !== 'KNOWN_ISSUES.md')
            .map((e) =>
              e.relativePath === BUILD_INFO_FILENAME
                ? { relativePath: e.relativePath, sha256: sha256(sdInfoText) }
                : e,
            ),
          { relativePath: 'KNOWN_ISSUES.md/injected.js', sha256: sha256(injectedJs) },
        ];
        writeFileSync(join(sdStage, CHECKSUMS_FILENAME), formatChecksumsFile(sdChecksums), 'utf8');
        const sdReport = await verifyReleaseArtifact({ dirPath: sdStage, skipBrowser: true });
        expect(sdReport.ok).toBe(false);
        expect(sdReport.buildInfo).toBeNull();
        expect(sdReport.errors.some((e) => /reserved release metadata/i.test(e))).toBe(true);
      }

      // 6b) [Audit B2 P2 #1] Unverified .br/.gz sidecars targeting canonical root metadata files
      //     (build-info.json.br, README.txt.gz) MUST be rejected by BOTH verifyReleaseArtifact and assembleReleasePackage!
      const metaSmugglePkg = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel-meta-smuggle'),
        identity,
      });
      const metaStage = metaSmugglePkg.stageDir;
      const spoofedMetaBr = compressDeterministicBrotli(
        TEXT_ENCODER.encode('{"versionTag":"v9.9.9-spoofed"}'),
        'build-info.json',
      );
      const metaBrRel = `${BUILD_INFO_FILENAME}.br`;
      writeFileSync(join(metaStage, metaBrRel), spoofedMetaBr);
      const metaBaseInfo = JSON.parse(
        readFileSync(join(metaStage, BUILD_INFO_FILENAME), 'utf8'),
      ) as BuildInfoDocument;
      const metaSmuggledFiles = [
        ...metaBaseInfo.files,
        {
          path: metaBrRel,
          bytes: spoofedMetaBr.byteLength,
          gzipBytes: spoofedMetaBr.byteLength,
          sha256: sha256(spoofedMetaBr),
        },
      ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const metaManifestSha = computeInventoryManifestSha256(
        metaSmuggledFiles.map((f) => ({
          relativePath: f.path,
          bytes: f.bytes,
          gzipBytes: f.gzipBytes,
          sha256: f.sha256,
        })),
      );
      const metaSmuggledInfoText = `${JSON.stringify(
        {
          ...metaBaseInfo,
          distTotalBytes: metaBaseInfo.distTotalBytes + spoofedMetaBr.byteLength,
          distTotalGzipBytes: metaBaseInfo.distTotalGzipBytes + spoofedMetaBr.byteLength,
          distManifestSha256: metaManifestSha,
          files: metaSmuggledFiles,
        },
        null,
        2,
      )}\n`;
      writeFileSync(join(metaStage, BUILD_INFO_FILENAME), metaSmuggledInfoText, 'utf8');
      const metaSmuggledChecksums = [
        ...metaSmugglePkg.checksumEntries.map((e) =>
          e.relativePath === BUILD_INFO_FILENAME
            ? { relativePath: e.relativePath, sha256: sha256(metaSmuggledInfoText) }
            : e,
        ),
        { relativePath: metaBrRel, sha256: sha256(spoofedMetaBr) },
      ];
      writeFileSync(join(metaStage, CHECKSUMS_FILENAME), formatChecksumsFile(metaSmuggledChecksums), 'utf8');

      const metaSmuggleReport = await verifyReleaseArtifact({
        dirPath: metaStage,
        skipBrowser: true,
      });
      expect(metaSmuggleReport.ok).toBe(false);
      expect(metaSmuggleReport.checksumsOk).toBe(true);
      expect(metaSmuggleReport.errors).toHaveLength(1);
      expect(metaSmuggleReport.errors[0]).toMatch(/sidecar|precompressed/i);

      // And assembleReleasePackage MUST reject pre-existing .br/.gz sidecars matching dist files OR canonical metadata files
      const dirtyDist = join(repoDir, 'dist-with-sidecar');
      mkdirSync(join(dirtyDist, 'assets'), { recursive: true });
      writeFileSync(join(dirtyDist, 'index.html'), htmlBody, 'utf8');
      writeFileSync(join(dirtyDist, 'assets', 'index-Ab12Cd34.js'), jsBody, 'utf8');
      writeFileSync(join(dirtyDist, 'assets', 'index-Ab12Cd34.js.br'), bogusBr);
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir: dirtyDist,
          releaseDir: join(repoDir, 'rel-dirty-dist'),
          identity,
        }),
      ).toThrow(/sidecar|precompress/i);

      const dirtyMetaDist = join(repoDir, 'dist-with-meta-sidecar');
      mkdirSync(join(dirtyMetaDist, 'assets'), { recursive: true });
      writeFileSync(join(dirtyMetaDist, 'index.html'), htmlBody, 'utf8');
      writeFileSync(join(dirtyMetaDist, 'assets', 'index-Ab12Cd34.js'), jsBody, 'utf8');
      writeFileSync(join(dirtyMetaDist, 'README.txt.gz'), compressDeterministicGzip(TEXT_ENCODER.encode('spoofed readme')));
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir: dirtyMetaDist,
          releaseDir: join(repoDir, 'rel-dirty-meta-dist'),
          identity,
        }),
      ).toThrow(/sidecar|precompress/i);

      // 7) [Audit Finding #6] Malformed buildInfo.precompressed fields MUST be rejected cleanly
      const malformedInfoText = `${JSON.stringify({ ...smuggleInfo, precompressed: 'not-an-array' }, null, 2)}\n`;
      writeFileSync(join(smuggleStage, BUILD_INFO_FILENAME), malformedInfoText, 'utf8');
      const malformedReport = await verifyReleaseArtifact({
        dirPath: smuggleStage,
        skipBrowser: true,
      });
      expect(malformedReport.ok).toBe(false);
      expect(malformedReport.errors.some((e) => e.includes('precompressed field must be an array'))).toBe(true);

      // 8) [Audit R47 P2-2] Corrupt distTotalGzipBytes, files[i].gzipBytes, sum mismatch, or .gz sidecar byte mismatch
      //    MUST fail verifyReleaseArtifact so corrupt baselines cannot slip through to budget.ts --baseline
      const gzPkg = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel-gz-schema-check'),
        identity,
        precompress: true,
      });
      const writeTamperedGzInfo = (doc: Record<string, unknown>) => {
        const text = `${JSON.stringify(doc, null, 2)}\n`;
        writeFileSync(join(gzPkg.stageDir, BUILD_INFO_FILENAME), text, 'utf8');
        const updatedChecksums = gzPkg.checksumEntries.map((e) =>
          e.relativePath === BUILD_INFO_FILENAME
            ? { relativePath: e.relativePath, sha256: sha256(text) }
            : e,
        );
        writeFileSync(join(gzPkg.stageDir, CHECKSUMS_FILENAME), formatChecksumsFile(updatedChecksums), 'utf8');
      };

      // 8a) Negative / non-integer distTotalGzipBytes
      writeTamperedGzInfo({ ...gzPkg.buildInfo, distTotalGzipBytes: -1 });
      const negTotalGzReport = await verifyReleaseArtifact({ dirPath: gzPkg.stageDir, skipBrowser: true });
      expect(negTotalGzReport.ok).toBe(false);
      expect(negTotalGzReport.buildInfo).toBeNull();
      expect(negTotalGzReport.errors.some((e) => e.includes('distTotalGzipBytes'))).toBe(true);

      // 8b) Non-integer files[i].gzipBytes
      writeTamperedGzInfo({
        ...gzPkg.buildInfo,
        files: gzPkg.buildInfo.files.map((f, idx) => (idx === 0 ? { ...f, gzipBytes: 'bad' } : f)),
      });
      const badFileGzReport = await verifyReleaseArtifact({ dirPath: gzPkg.stageDir, skipBrowser: true });
      expect(badFileGzReport.ok).toBe(false);
      expect(badFileGzReport.buildInfo).toBeNull();
      expect(badFileGzReport.errors.some((e) => e.includes('gzipBytes'))).toBe(true);

      // 8c) Sum of files[i].gzipBytes mismatches distTotalGzipBytes
      writeTamperedGzInfo({
        ...gzPkg.buildInfo,
        distTotalGzipBytes: gzPkg.buildInfo.distTotalGzipBytes + 11,
      });
      const sumMismatchGzReport = await verifyReleaseArtifact({ dirPath: gzPkg.stageDir, skipBrowser: true });
      expect(sumMismatchGzReport.ok).toBe(false);
      expect(sumMismatchGzReport.errors.some((e) => e.includes('distTotalGzipBytes mismatch'))).toBe(true);

      // 8d) Valid integer files[i].gzipBytes & matching sum, BUT contradicting verified .gz sidecar byte length
      const jsFileIdx = gzPkg.buildInfo.files.findIndex((f) => f.path === 'assets/index-Ab12Cd34.js');
      expect(jsFileIdx).toBeGreaterThanOrEqual(0);
      writeTamperedGzInfo({
        ...gzPkg.buildInfo,
        distTotalGzipBytes: gzPkg.buildInfo.distTotalGzipBytes + 17,
        files: gzPkg.buildInfo.files.map((f, idx) =>
          idx === jsFileIdx ? { ...f, gzipBytes: f.gzipBytes + 17 } : f,
        ),
      });
      const sidecarGzMismatchReport = await verifyReleaseArtifact({ dirPath: gzPkg.stageDir, skipBrowser: true });
      expect(sidecarGzMismatchReport.ok).toBe(false);
      expect(sidecarGzMismatchReport.errors.some((e) => e.includes('gzip sidecar byte size mismatch'))).toBe(true);
    });
  }, 30_000);

  it('startStaticReleaseServer serves precompressed .br/.gz sidecars directly, rejects 0-byte/oversized/junction sidecars, and honors servePrecompressed=false', async () => {
    await withTempDirAsync('ashtide-rel-br-srv-', async (rootDir) => {
      const siteDir = join(rootDir, 'site');
      mkdirSync(join(siteDir, 'assets'), { recursive: true });

      const appJs = TEXT_ENCODER.encode(`export const msg = "${'BrotliStaticHost_'.repeat(120)}";\n`);
      const fallbackJs = TEXT_ENCODER.encode(`export const fb = "${'OnTheFlyBrotli_'.repeat(120)}";\n`);
      const badSidecarJs = TEXT_ENCODER.encode(`export const bad = "${'CorruptZeroSidecar_'.repeat(100)}";\n`);
      const oversizedSidecarJs = TEXT_ENCODER.encode(`export const big = "${'OversizedSidecar_'.repeat(20)}";\n`);
      const appBr = compressDeterministicBrotli(appJs, 'assets/app.js');
      const appGz = compressDeterministicGzip(appJs);

      writeFileSync(join(siteDir, 'index.html'), '<!doctype html><html><body>ok</body></html>', 'utf8');
      writeFileSync(join(siteDir, 'assets', 'app.js'), appJs);
      writeFileSync(join(siteDir, 'assets', 'app.js.br'), appBr);
      writeFileSync(join(siteDir, 'assets', 'app.js.gz'), appGz);
      writeFileSync(join(siteDir, 'assets', 'fallback.js'), fallbackJs);
      writeFileSync(join(siteDir, 'assets', 'zero.js'), badSidecarJs);
      writeFileSync(join(siteDir, 'assets', 'zero.js.br'), new Uint8Array(0)); // 0-byte corrupt sidecar!
      writeFileSync(join(siteDir, 'assets', 'zero.js.gz'), new Uint8Array([1, 2, 3])); // truncated <20B gzip!
      writeFileSync(join(siteDir, 'assets', 'oversized.js'), oversizedSidecarJs);
      writeFileSync(
        join(siteDir, 'assets', 'oversized.js.br'),
        new Uint8Array(oversizedSidecarJs.byteLength + 128),
      );
      // [Audit 9a1c6afb #2] Stale-mtime sidecar (older than source) AND 25-byte non-gzip placeholder MUST fall back
      const staleOldJs = TEXT_ENCODER.encode(`export const v = "${'STALE_OLD_CONTENT_'.repeat(80)}";\n`);
      const staleNewJs = TEXT_ENCODER.encode(`export const v = "${'FRESH_NEW_CONTENT_'.repeat(80)}";\n`);
      const staleOldBr = compressDeterministicBrotli(staleOldJs, 'assets/stale.js');
      const staleSrcPath = join(siteDir, 'assets', 'stale.js');
      const staleBrPath = join(siteDir, 'assets', 'stale.js.br');
      writeFileSync(staleSrcPath, staleNewJs);
      writeFileSync(staleBrPath, staleOldBr);
      utimesSync(staleBrPath, 1_700_000_000, 1_700_000_000);
      utimesSync(staleSrcPath, 1_740_000_000, 1_740_000_000);

      const badMagicJs = TEXT_ENCODER.encode(`export const m = "${'BadGzipMagicSource_'.repeat(80)}";\n`);
      writeFileSync(join(siteDir, 'assets', 'badmagic.js'), badMagicJs);
      writeFileSync(
        join(siteDir, 'assets', 'badmagic.js.gz'),
        TEXT_ENCODER.encode('NOT_A_VALID_GZIP_STREAM_25B'),
      );

      // [Audit Finding #6] Unprivileged Windows junction (or POSIX dir symlink) ALWAYS runs on Windows!
      const outsideDir = join(rootDir, 'external-secret-dir');
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(join(outsideDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_ROOT', 'utf8');
      symlinkSync(
        outsideDir,
        join(siteDir, 'assets', 'fallback.js.br'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );

      const server = await startStaticReleaseServer(siteDir, 0, '/ashtide-playtest/', {
        enableBrotli: true,
        enableGzip: true,
      });
      try {
        // 1) Precompressed .br sidecar served with exact precompressed bytes + HEAD parity
        const brGet = await rawHttpRequest({
          port: server.port,
          path: '/assets/app.js',
          headers: { 'accept-encoding': 'gzip, deflate, br' },
        });
        expect(brGet.statusCode).toBe(200);
        expect(brGet.headers['content-encoding']).toBe('br');
        expect(brGet.headers['vary']).toBe('accept-encoding');
        expect(bytesEqual(brGet.body, appBr)).toBe(true);
        expect(bytesEqual(brotliDecompressSync(brGet.body), appJs)).toBe(true);

        const brHead = await rawHttpRequest({
          port: server.port,
          path: '/assets/app.js',
          method: 'HEAD',
          headers: { 'accept-encoding': 'gzip, deflate, br' },
        });
        expect(brHead.statusCode).toBe(200);
        expect(brHead.headers['content-encoding']).toBe('br');
        expect(Number(brHead.headers['content-length'])).toBe(appBr.byteLength);
        expect(brHead.body.byteLength).toBe(0);

        // 2) Precompressed .gz sidecar served with exact precompressed bytes + HEAD parity
        const gzGet = await rawHttpRequest({
          port: server.port,
          path: '/assets/app.js',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(gzGet.statusCode).toBe(200);
        expect(gzGet.headers['content-encoding']).toBe('gzip');
        expect(bytesEqual(gzGet.body, appGz)).toBe(true);
        expect(bytesEqual(gunzipSync(gzGet.body), appJs)).toBe(true);

        const gzHead = await rawHttpRequest({
          port: server.port,
          path: '/assets/app.js',
          method: 'HEAD',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(gzHead.statusCode).toBe(200);
        expect(gzHead.headers['content-encoding']).toBe('gzip');
        expect(Number(gzHead.headers['content-length'])).toBe(appGz.byteLength);

        // 3) Direct request for /assets/app.js.br MUST NOT double-compress
        const directBr = await rawHttpRequest({
          port: server.port,
          path: '/assets/app.js.br',
          headers: { 'accept-encoding': 'gzip, deflate, br' },
        });
        expect(directBr.statusCode).toBe(200);
        expect(directBr.headers['content-encoding']).toBeUndefined();
        expect(bytesEqual(directBr.body, appBr)).toBe(true);

        // 4) [Audit Finding #3] 0-byte .br, truncated <20B .gz, and oversized .br sidecars MUST fall back cleanly to valid on-the-fly compression
        const zeroBr = await rawHttpRequest({
          port: server.port,
          path: '/assets/zero.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(zeroBr.statusCode).toBe(200);
        expect(zeroBr.headers['content-encoding']).toBe('br');
        expect(zeroBr.body.byteLength).toBeGreaterThan(0);
        expect(bytesEqual(brotliDecompressSync(zeroBr.body), badSidecarJs)).toBe(true);

        const truncGz = await rawHttpRequest({
          port: server.port,
          path: '/assets/zero.js',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(truncGz.statusCode).toBe(200);
        expect(truncGz.headers['content-encoding']).toBe('gzip');
        expect(bytesEqual(gunzipSync(truncGz.body), badSidecarJs)).toBe(true);

        const overBr = await rawHttpRequest({
          port: server.port,
          path: '/assets/oversized.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(overBr.statusCode).toBe(200);
        expect(overBr.headers['content-encoding']).toBe('br');
        expect(bytesEqual(brotliDecompressSync(overBr.body), oversizedSidecarJs)).toBe(true);

        // 4b) [Audit 9a1c6afb #2] Stale-mtime .br MUST serve fresh content; 25-byte non-gzip .gz MUST fall back cleanly
        const staleGet = await rawHttpRequest({
          port: server.port,
          path: '/assets/stale.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(staleGet.statusCode).toBe(200);
        expect(staleGet.headers['content-encoding']).toBe('br');
        expect(bytesEqual(brotliDecompressSync(staleGet.body), staleNewJs)).toBe(true);

        const badMagicGet = await rawHttpRequest({
          port: server.port,
          path: '/assets/badmagic.js',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(badMagicGet.statusCode).toBe(200);
        expect(badMagicGet.headers['content-encoding']).toBe('gzip');
        expect(bytesEqual(gunzipSync(badMagicGet.body), badMagicJs)).toBe(true);
        const badMagicHead = await rawHttpRequest({
          port: server.port,
          path: '/assets/badmagic.js',
          method: 'HEAD',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(Number(badMagicHead.headers['content-length'])).toBe(badMagicGet.body.byteLength);

        // 5) Junction/symlinked .br sidecar falls back safely to on-the-fly Brotli of real fallback.js
        const fbGet = await rawHttpRequest({
          port: server.port,
          path: '/assets/fallback.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(fbGet.statusCode).toBe(200);
        expect(fbGet.headers['content-encoding']).toBe('br');
        expect(bytesEqual(brotliDecompressSync(fbGet.body), fallbackJs)).toBe(true);
      } finally {
        await server.close();
      }

      // 6) servePrecompressed: false ignores on-disk .br sidecar and compresses on the fly
      const noSidecarServer = await startStaticReleaseServer(siteDir, 0, '/ashtide-playtest/', {
        enableBrotli: true,
        servePrecompressed: false,
      });
      try {
        const res = await rawHttpRequest({
          port: noSidecarServer.port,
          path: '/assets/app.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-encoding']).toBe('br');
        expect(bytesEqual(brotliDecompressSync(res.body), appJs)).toBe(true);
        // On-the-fly Brotli uses quality 6 whereas precompressed appBr used quality 11
        expect(bytesEqual(res.body, appBr)).toBe(false);
      } finally {
        await noSidecarServer.close();
      }
    });
  });

  it('[Audit R47 P2-1 & R57 P2-2] runReleasePipeline --precompress reuses Gate #3 L9 gzip buffers across default 2-run repro with zero redundant L9 pass', async () => {
    const configRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
    await withTempDirAsync('ashtide-rel-cli-precomp-reuse-', async (tmpDir) => {
      const distOut = join(tmpDir, 'dist');
      const relOut = join(tmpDir, 'release');
      const args = parseReleaseCliArgs([
        '--skip-checks',
        '--no-budget',
        '--precompress',
        `--dist-dir=${distOut}`,
        `--out-dir=${relOut}`,
      ]);
      const report = await runReleasePipeline(configRoot, args);
      expect(report.ok, `pipeline errors: ${report.errors.join('; ')}`).toBe(true);
      expect(report.reproReport?.runs).toBe(2);
      expect(report.packageResult).not.toBeNull();
      const preSummary = report.packageResult!.precompressSummary;
      expect(preSummary.enabled).toBe(true);
      const expectedPrecompressibleCount = report.packageResult!.buildInfo.files.filter(
        (f) => isPrecompressiblePath(f.path) && f.bytes > 0,
      ).length;
      expect(expectedPrecompressibleCount).toBeGreaterThan(0);
      expect(preSummary.gzipReusedCount).toBe(expectedPrecompressibleCount);
      expect(preSummary.sidecars.length).toBeGreaterThanOrEqual(10);
    });
  }, 60_000);

  it('[R183-1] generatePrecompressedSidecars stays O(N) on deep paths via PathCollisionTrie and preserves exact collision semantics', () => {
    const bigJs = TEXT_ENCODER.encode(`export const data = "${'A'.repeat(2048)}";\n`);

    // 1. Deep nesting (depth = 8_000): O(total path bytes) fast completion & bounded heap growth
    const deepPrefix = 'a/'.repeat(8_000);
    const deepFileA = `${deepPrefix}app.js`;
    const deepFileB = `${deepPrefix}other.js`;

    const heapBefore = process.memoryUsage().heapUsed;
    const startedAt = performance.now();
    const deepRes = generatePrecompressedSidecars([
      { relativePath: deepFileA, data: bigJs },
      { relativePath: deepFileB, data: new Uint8Array(0) },
    ]);
    const durationMs = performance.now() - startedAt;
    const heapDelta = process.memoryUsage().heapUsed - heapBefore;

    expect(deepRes.sidecars.map((s) => s.path)).toEqual([`${deepFileA}.br`, `${deepFileA}.gz`]);
    expect(deepRes.skippedCount).toBe(2);
    expect(durationMs).toBeLessThan(2_000);
    expect(heapDelta).toBeLessThan(64 * 1024 * 1024);

    // 2. Exact collision semantics & error messages preserved across every collision kind
    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js', data: bigJs },
      ]),
    ).toThrow('Duplicate or colliding input path for precompression: "assets/app.js"');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/APP.js', data: bigJs },
      ]),
    ).toThrow('Duplicate or colliding input path for precompression: "assets/APP.js"');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app', data: new Uint8Array([1]) },
        { relativePath: 'assets/app/child.js', data: bigJs },
      ]),
    ).toThrow('Input path "assets/app/child.js" collides with file "assets/app"');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/APP', data: new Uint8Array([1]) },
        { relativePath: 'assets/app/child.js', data: bigJs },
      ]),
    ).toThrow('Input path "assets/app/child.js" collides with file "assets/app"');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app/child.js', data: bigJs },
        { relativePath: 'assets/app', data: new Uint8Array([1]) },
      ]),
    ).toThrow('Duplicate or colliding input path for precompression: "assets/app"');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/sub/a.js', data: bigJs },
        { relativePath: 'assets/SUB/b.js', data: bigJs },
      ]),
    ).toThrow('Case-colliding directory path "assets/SUB" conflicts with "assets/sub" for precompression');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js.BR', data: new Uint8Array([1]) },
      ]),
    ).toThrow('Precompressed sidecar "assets/app.js.br" collides with an existing artifact or directory in dist');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js.GZ', data: new Uint8Array([1]) },
      ]),
    ).toThrow('Precompressed sidecar "assets/app.js.gz" collides with an existing artifact or directory in dist');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js.br/meta.bin', data: new Uint8Array([1]) },
      ]),
    ).toThrow('Precompressed sidecar "assets/app.js.br" collides with an existing artifact or directory in dist');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: 'assets/app.js', data: bigJs },
        { relativePath: 'assets/app.js.gz/meta.bin', data: new Uint8Array([1]) },
      ]),
    ).toThrow('Precompressed sidecar "assets/app.js.gz" collides with an existing artifact or directory in dist');

    expect(() =>
      generatePrecompressedSidecars([
        { relativePath: deepFileA, data: bigJs },
        { relativePath: `${deepFileA}.br/meta.bin`, data: new Uint8Array([1]) },
      ]),
    ).toThrow(
      `Precompressed sidecar "${deepFileA}.br" collides with an existing artifact or directory in dist`,
    );
  });

  it('[R202-5 P2] startStaticReleaseServer rejects corrupted .br sidecars and falls back cleanly to on-the-fly Brotli compression', async () => {
    await withTempDirAsync('ashtide-r202-5-br-fallback-', async (dir) => {
      mkdirSync(join(dir, 'assets'), { recursive: true });
      const originalJs = `export const payload = "${'ashtide-brotli-fallback-'.repeat(120)}";\n`;
      const jsPath = join(dir, 'assets', 'index-test1234.js');
      writeFileSync(jsPath, originalJs, 'utf8');
      // Overwrite .br sidecar with 4 corrupted bytes (non-empty, smaller than source, mtime >= source)
      writeFileSync(`${jsPath}.br`, new Uint8Array([0x58, 0x58, 0x58, 0x58]));

      const server = await startStaticReleaseServer(dir, 0, '/ashtide-playtest/', {
        enableBrotli: true,
        enableGzip: true,
        servePrecompressed: true,
      });
      try {
        const res = await rawHttpRequest({
          port: server.port,
          path: '/assets/index-test1234.js',
          headers: { 'accept-encoding': 'br, gzip' },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-encoding']).toBe('br');
        // Must NOT serve raw 'XXXX' — must decompress cleanly to originalJs!
        expect(new TextDecoder().decode(brotliDecompressSync(res.body))).toBe(originalJs);
      } finally {
        await server.close();
      }
    });
  });

  it('[Audit Q1-A2 P1] startStaticReleaseServer validates .gz sidecars end-to-end (corrupt magic+body, wrong uncompressed size, trailing bytes) and falls back cleanly', async () => {
    await withTempDirAsync('ashtide-q1-a2-gz-fallback-', async (dir) => {
      mkdirSync(join(dir, 'assets'), { recursive: true });
      const originalJs = `export const payload = "${'ashtide-gzip-integrity-check-'.repeat(120)}";\n`;
      const originalBytes = TEXT_ENCODER.encode(originalJs);

      // 1. Valid 2-byte gzip magic (0x1f 0x8b) + >=20B corrupt DEFLATE body (passes 2-byte magic check!)
      const corruptBodyPath = join(dir, 'assets', 'corrupt-body.js');
      writeFileSync(corruptBodyPath, originalBytes);
      const corruptGz = new Uint8Array(40);
      corruptGz.set([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x02, 0xff], 0);
      corruptGz.fill(0xaa, 10);
      writeFileSync(`${corruptBodyPath}.gz`, corruptGz);

      // 2. Valid RFC 1952 gzip of a DIFFERENT smaller payload (wrong decompressed size!)
      const wrongSizePath = join(dir, 'assets', 'wrong-size.js');
      writeFileSync(wrongSizePath, originalBytes);
      writeFileSync(
        `${wrongSizePath}.gz`,
        compressDeterministicGzip(TEXT_ENCODER.encode('export const stale = true;\n')),
      );

      // 3. Valid gzip of originalJs + 1 trailing garbage byte (unconsumed trailer!)
      const trailingPath = join(dir, 'assets', 'trailing-byte.js');
      writeFileSync(trailingPath, originalBytes);
      const validGz = compressDeterministicGzip(originalBytes);
      const gzWithTrailing = new Uint8Array(validGz.byteLength + 1);
      gzWithTrailing.set(validGz, 0);
      gzWithTrailing[validGz.byteLength] = 0x00;
      writeFileSync(`${trailingPath}.gz`, gzWithTrailing);

      // 4. Genuine valid .gz and .br sidecars must still be served directly with exact bytes
      const validPath = join(dir, 'assets', 'valid.js');
      const validBr = compressDeterministicBrotli(originalBytes, 'assets/valid.js');
      writeFileSync(validPath, originalBytes);
      writeFileSync(`${validPath}.gz`, validGz);
      writeFileSync(`${validPath}.br`, validBr);

      const server = await startStaticReleaseServer(dir, 0, '/ashtide-playtest/', {
        enableBrotli: true,
        enableGzip: true,
        servePrecompressed: true,
      });
      try {
        for (const rel of ['corrupt-body.js', 'wrong-size.js', 'trailing-byte.js']) {
          const res = await rawHttpRequest({
            port: server.port,
            path: `/assets/${rel}`,
            headers: { 'accept-encoding': 'gzip' },
          });
          expect(res.statusCode).toBe(200);
          expect(res.headers['content-encoding']).toBe('gzip');
          expect(new TextDecoder().decode(gunzipSync(res.body))).toBe(originalJs);

          const head = await rawHttpRequest({
            port: server.port,
            path: `/assets/${rel}`,
            method: 'HEAD',
            headers: { 'accept-encoding': 'gzip' },
          });
          expect(head.statusCode).toBe(200);
          expect(Number(head.headers['content-length'])).toBe(res.body.byteLength);
        }

        const validGzRes = await rawHttpRequest({
          port: server.port,
          path: '/assets/valid.js',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(validGzRes.statusCode).toBe(200);
        expect(validGzRes.headers['content-encoding']).toBe('gzip');
        expect(bytesEqual(validGzRes.body, validGz)).toBe(true);

        const validBrRes = await rawHttpRequest({
          port: server.port,
          path: '/assets/valid.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(validBrRes.statusCode).toBe(200);
        expect(validBrRes.headers['content-encoding']).toBe('br');
        expect(bytesEqual(validBrRes.body, validBr)).toBe(true);
      } finally {
        await server.close();
      }
    });
  });

  it('[R211-3 P1] startStaticReleaseServer rejects stale same-byte-length .br/.gz sidecars and revalidates when source mtime changes in place', async () => {
    await withTempDirAsync('ashtide-r211-3-same-len-sidecar-', async (dir) => {
      mkdirSync(join(dir, 'assets'), { recursive: true });
      const v1 = `export const ver = "v1.0.0"; const pad = "${'A'.repeat(1600)}";\n`;
      const v2 = `export const ver = "v1.0.1"; const pad = "${'A'.repeat(1600)}";\n`;
      const v3 = `export const ver = "v1.0.2"; const pad = "${'A'.repeat(1600)}";\n`;
      expect(TEXT_ENCODER.encode(v1).byteLength).toBe(TEXT_ENCODER.encode(v2).byteLength);
      expect(TEXT_ENCODER.encode(v2).byteLength).toBe(TEXT_ENCODER.encode(v3).byteLength);

      const jsPath = join(dir, 'assets', 'app.js');
      const brPath = `${jsPath}.br`;
      const gzPath = `${jsPath}.gz`;
      const v1Br = compressDeterministicBrotli(TEXT_ENCODER.encode(v1), 'assets/app.js');
      const v1Gz = compressDeterministicGzip(TEXT_ENCODER.encode(v1));

      // Case 1: Source already at v2 while sidecars hold v1 with sidecar.mtimeMs >= source.mtimeMs (same byte length!)
      writeFileSync(jsPath, v2, 'utf8');
      writeFileSync(brPath, v1Br);
      writeFileSync(gzPath, v1Gz);
      utimesSync(jsPath, 1_740_000_000, 1_740_000_000);
      utimesSync(brPath, 1_740_000_010, 1_740_000_010);
      utimesSync(gzPath, 1_740_000_010, 1_740_000_010);

      const server = await startStaticReleaseServer(dir, 0, '/ashtide-playtest/', {
        enableBrotli: true,
        enableGzip: true,
        servePrecompressed: true,
      });
      try {
        const brRes = await rawHttpRequest({
          port: server.port,
          path: '/assets/app.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(brRes.statusCode).toBe(200);
        expect(brRes.headers['content-encoding']).toBe('br');
        expect(new TextDecoder().decode(brotliDecompressSync(brRes.body))).toBe(v2);

        const gzRes = await rawHttpRequest({
          port: server.port,
          path: '/assets/app.js',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(gzRes.statusCode).toBe(200);
        expect(gzRes.headers['content-encoding']).toBe('gzip');
        expect(new TextDecoder().decode(gunzipSync(gzRes.body))).toBe(v2);

        // Case 2: Warm sidecarValidCache with matching v2 sidecars, then edit source in-place to same-length v3
        // while keeping sourceMtimeMs <= sidecar.mtimeMs -> cache MUST NOT serve stale v2 sidecars!
        const livePath = join(dir, 'assets', 'live.js');
        const liveBr = `${livePath}.br`;
        const liveGz = `${livePath}.gz`;
        writeFileSync(livePath, v2, 'utf8');
        writeFileSync(liveBr, compressDeterministicBrotli(TEXT_ENCODER.encode(v2), 'assets/live.js'));
        writeFileSync(liveGz, compressDeterministicGzip(TEXT_ENCODER.encode(v2)));
        utimesSync(livePath, 1_740_000_000, 1_740_000_000);
        utimesSync(liveBr, 1_740_000_020, 1_740_000_020);
        utimesSync(liveGz, 1_740_000_020, 1_740_000_020);

        const warmBr = await rawHttpRequest({
          port: server.port,
          path: '/assets/live.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(new TextDecoder().decode(brotliDecompressSync(warmBr.body))).toBe(v2);

        const warmGz = await rawHttpRequest({
          port: server.port,
          path: '/assets/live.js',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(new TextDecoder().decode(gunzipSync(warmGz.body))).toBe(v2);

        // Edit live.js in-place to same-length v3 with mtime still <= sidecar mtime
        writeFileSync(livePath, v3, 'utf8');
        utimesSync(livePath, 1_740_000_005, 1_740_000_005);

        const afterEditBr = await rawHttpRequest({
          port: server.port,
          path: '/assets/live.js',
          headers: { 'accept-encoding': 'br' },
        });
        expect(new TextDecoder().decode(brotliDecompressSync(afterEditBr.body))).toBe(v3);

        const afterEditGz = await rawHttpRequest({
          port: server.port,
          path: '/assets/live.js',
          headers: { 'accept-encoding': 'gzip' },
        });
        expect(new TextDecoder().decode(gunzipSync(afterEditGz.body))).toBe(v3);
      } finally {
        await server.close();
      }
    });
  });
});
