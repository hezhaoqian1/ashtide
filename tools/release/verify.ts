/// <reference path="./node-env.d.ts" />
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { createServer, type HttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  brotliCompressSync,
  brotliDecompressSync,
  constants as zlibConstants,
  gunzipSync,
  gzipSync,
} from 'node:zlib';
import {
  BUILD_INFO_FILENAME,
  CHECKSUMS_FILENAME,
  isCanonicalPackageMetadataFile,
  isReservedPackageMetadataFile,
  verifyDirectoryChecksumsWithInventory,
  type BuildInfoDocument,
} from './package.ts';
import {
  assertSafeBaseDir,
  inspectPathColonAndReservedDevice,
  validateChromePath,
  WINDOWS_DEVICE_PREFIX_REGEX,
  WINDOWS_DRIVE_RELATIVE_REGEX,
} from './path-safety.ts';
import {
  sidecarSuffixForEncoding,
  verifyPrecompressedSidecarPayload,
  type PrecompressEncoding,
} from './precompress.ts';
import {
  auditBuiltHtml,
  compareCodePoint,
  computeInventoryManifestSha256,
  validateHtmlIdentityMeta,
  type ArtifactEntry,
} from './repro.ts';
import { extractZipSafe } from './zip.ts';

export const DEFAULT_VERIFY_PORT = 16819;
export const DEFAULT_VERIFY_SUBPATH = '/ashtide-playtest/';
export const MOBILE_VERIFY_VIEWPORT_WIDTH = 390;
export const MOBILE_VERIFY_VIEWPORT_HEIGHT = 844;
export const MOBILE_VERIFY_DEVICE_SCALE_FACTOR = 3;
export const MOBILE_VERIFY_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
export const MOBILE_VERIFY_PLATFORM = 'Linux armv81';
export const DEFAULT_VERIFY_MAX_MOBILE_WEBGL_PROGRAMS = 1;

/**
 * Idempotent preload script injected via CDP `Page.addScriptToEvaluateOnNewDocument` to count
 * non-null WebGL/WebGL2 `createShader` and `createProgram` allocations without polluting
 * enumerable `window` keys. Marks `ready = false` fail-closed if prototype wrapping fails.
 */
export const WEBGL_TELEMETRY_PRELOAD_SCRIPT = `(function () {
  if (typeof window === 'undefined') return;
  var stats = window.__ASHTIDE_BENCH_GL__;
  if (!stats || typeof stats !== 'object') {
    stats = { shaders: 0, programs: 0, ready: true };
    try {
      Object.defineProperty(window, '__ASHTIDE_BENCH_GL__', {
        value: stats,
        configurable: false,
        enumerable: false,
        writable: false,
      });
    } catch (_) {
      try {
        window.__ASHTIDE_BENCH_GL__ = stats;
      } catch (_2) {
        return;
      }
    }
  }
  var shaderDepth = 0;
  var programDepth = 0;
  var hasOwn = Object.prototype.hasOwnProperty;
  function findMethodOwner(proto, key) {
    var cur = proto;
    while (cur && cur !== Object.prototype) {
      if (hasOwn.call(cur, key)) return cur;
      cur = Object.getPrototypeOf(cur);
    }
    return null;
  }
  function wrapMethod(proto, key, counterKey, isShader) {
    var owner = findMethodOwner(proto, key);
    if (!owner) {
      stats.ready = false;
      return;
    }
    var orig;
    try {
      orig = owner[key];
    } catch (_) {
      stats.ready = false;
      return;
    }
    if (typeof orig !== 'function') {
      stats.ready = false;
      return;
    }
    if (orig.__ashtideBenchGlWrapper === true) return;
    var wrapped = function () {
      if (isShader) shaderDepth += 1;
      else programDepth += 1;
      try {
        var res = orig.apply(this, arguments);
        var depth = isShader ? shaderDepth : programDepth;
        if (depth === 1 && res !== null && res !== undefined) {
          stats[counterKey] += 1;
        }
        return res;
      } finally {
        if (isShader) shaderDepth -= 1;
        else programDepth -= 1;
      }
    };
    try {
      Object.defineProperty(wrapped, '__ashtideBenchGlWrapper', {
        value: true,
        configurable: false,
        enumerable: false,
        writable: false,
      });
    } catch (_) {
      wrapped.__ashtideBenchGlWrapper = true;
    }
    try {
      owner[key] = wrapped;
    } catch (_) {
      stats.ready = false;
      return;
    }
    try {
      if (owner[key] !== wrapped) {
        stats.ready = false;
      }
    } catch (_) {
      stats.ready = false;
    }
  }
  function wrapProto(proto) {
    if (!proto) {
      stats.ready = false;
      return;
    }
    wrapMethod(proto, 'createShader', 'shaders', true);
    wrapMethod(proto, 'createProgram', 'programs', false);
  }
  if (typeof window.WebGLRenderingContext === 'function') {
    wrapProto(window.WebGLRenderingContext.prototype);
  }
  if (typeof window.WebGL2RenderingContext === 'function') {
    wrapProto(window.WebGL2RenderingContext.prototype);
  }
})();`;

export type VerifyRendererKind = 'webgl' | 'canvas' | 'unknown';

export function evaluateVerifyWebglProgramBudget(params: {
  readonly label: 'root' | 'subpath' | 'mobile-subpath';
  readonly maxWebglPrograms: number | undefined;
  readonly webglPrograms: number | undefined;
  readonly webglShaders: number | undefined;
  readonly rendererKind?: VerifyRendererKind;
}): string | null {
  if (params.maxWebglPrograms === undefined) {
    return null;
  }
  if (!Number.isSafeInteger(params.maxWebglPrograms) || params.maxWebglPrograms < 0) {
    throw new Error(
      `Invalid maxWebglPrograms=${String(params.maxWebglPrograms)}: expected non-negative safe integer`,
    );
  }
  if (
    params.webglPrograms === undefined ||
    !Number.isFinite(params.webglPrograms) ||
    params.webglPrograms < 0
  ) {
    return `${params.label}: WebGL telemetry unavailable; cannot enforce maxMobileWebglPrograms=${params.maxWebglPrograms}`;
  }
  const programs = Math.floor(params.webglPrograms);
  const shadersText =
    params.webglShaders !== undefined &&
    Number.isFinite(params.webglShaders) &&
    params.webglShaders >= 0
      ? String(Math.floor(params.webglShaders))
      : 'unknown';
  if (params.maxWebglPrograms >= 1) {
    if (params.rendererKind !== undefined && params.rendererKind !== 'webgl') {
      return `${params.label}: expected WebGL renderer to enforce maxMobileWebglPrograms=${params.maxWebglPrograms}, got "${params.rendererKind}" (programs=${programs}, shaders=${shadersText})`;
    }
    if (programs < 1) {
      return `${params.label}: expected >= 1 WebGL program to enforce maxMobileWebglPrograms=${params.maxWebglPrograms}, got ${programs} (shaders=${shadersText})`;
    }
  }
  if (programs > params.maxWebglPrograms) {
    return `${params.label}: WebGL program count ${programs} exceeded maxMobileWebglPrograms=${params.maxWebglPrograms} (shaders=${shadersText})`;
  }
  return null;
}

/**
 * Shared DOM snippet verifying that any optional `#boot-loader` overlay is visually dismissed
 * (either absent from DOM, display:none, visibility:hidden, opacity<=0.01, or zero layout rects).
 * Intentionally does NOT trust `loader.hidden` because CSS `display: flex` overrides `[hidden]`.
 */
export const BOOT_SHELL_DISMISSED_SNIPPET = `
  const loader = document.getElementById('boot-loader');
  let bootShellDismissed = true;
  if (loader) {
    const style = window.getComputedStyle(loader);
    const opacity = Number.parseFloat(style.opacity);
    bootShellDismissed = Boolean(
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      (Number.isFinite(opacity) && opacity <= 0.01 && style.pointerEvents === 'none') ||
      loader.getClientRects().length === 0
    );
  }`;

const COMPRESSIBLE_EXTENSIONS = new Set<string>([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.txt',
  '.map',
  '.xml',
  '.wasm',
]);
const MAX_STATIC_CACHE_ENTRIES = 256;

const DEVTOOLS_ENDPOINT_REGEX =
  /DevTools listening on ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)\//g;
const MAX_CHROME_STDERR_CHARS = 16_384;
const DEVTOOLS_SCAN_WINDOW_CHARS = 2_048;
const SAFE_SUBPATH_REGEX = /^\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/$/;
const ASCII_CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

export interface DevToolsEndpoint {
  readonly host: string;
  readonly port: number;
}

export interface ChromeStderrTracker {
  push(chunkText: string): DevToolsEndpoint | null;
  getTail(): string;
}

export function createChromeStderrTracker(
  maxTailChars = MAX_CHROME_STDERR_CHARS,
): ChromeStderrTracker {
  const effectiveMax = Math.max(256, maxTailChars);
  let tail = '';
  let scanWindow = '';

  return {
    push(chunkText: string): DevToolsEndpoint | null {
      if (chunkText.length === 0) {
        return null;
      }
      if (chunkText.length >= effectiveMax) {
        tail = chunkText.slice(-effectiveMax);
      } else {
        tail += chunkText;
        if (tail.length > effectiveMax) {
          tail = tail.slice(-effectiveMax);
        }
      }
      const combinedScan = scanWindow + chunkText;
      const endpoint = parseDevToolsEndpoint(combinedScan);
      scanWindow =
        combinedScan.length > DEVTOOLS_SCAN_WINDOW_CHARS
          ? combinedScan.slice(-DEVTOOLS_SCAN_WINDOW_CHARS)
          : combinedScan;
      return endpoint;
    },
    getTail(): string {
      return tail;
    },
  };
}

export function parseDevToolsEndpoint(stderrText: string): DevToolsEndpoint | null {
  DEVTOOLS_ENDPOINT_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = DEVTOOLS_ENDPOINT_REGEX.exec(stderrText);
  while (match !== null) {
    const host = match[1];
    const portStr = match[2];
    if (host !== undefined && portStr !== undefined) {
      const port = Number(portStr);
      if (Number.isInteger(port) && port >= 1 && port <= 65_535) {
        return { host, port };
      }
    }
    match = DEVTOOLS_ENDPOINT_REGEX.exec(stderrText);
  }
  return null;
}

function isHttpProtocol(protocol: string): boolean {
  return protocol === 'http:' || protocol === 'https:';
}

function ensureTrailingSlashPath(pathname: string): string {
  return pathname.endsWith('/') ? pathname : `${pathname}/`;
}

export function isExpectedJsBundleUrl(url: string, expectedAssetPrefix: string): boolean {
  try {
    const parsedUrl = new URL(url);
    const parsedPrefix = new URL(expectedAssetPrefix);
    if (!isHttpProtocol(parsedUrl.protocol) || !isHttpProtocol(parsedPrefix.protocol)) {
      return false;
    }
    if (parsedUrl.origin !== parsedPrefix.origin) {
      return false;
    }
    const normalizedPrefixPath = ensureTrailingSlashPath(parsedPrefix.pathname);
    if (!parsedUrl.pathname.startsWith(normalizedPrefixPath)) {
      return false;
    }
    const lowerPath = parsedUrl.pathname.toLowerCase();
    return lowerPath.endsWith('.js') || lowerPath.endsWith('.mjs');
  } catch {
    return false;
  }
}

export function isLeakedSameOriginSubpathRequest(
  reqUrl: string,
  routeOrigin: string,
  expectedRoutePrefix: string,
): boolean {
  try {
    const parsedReq = new URL(reqUrl);
    const parsedPrefix = new URL(expectedRoutePrefix);
    const parsedOrigin = new URL(routeOrigin);
    if (
      !isHttpProtocol(parsedReq.protocol) ||
      !isHttpProtocol(parsedPrefix.protocol) ||
      !isHttpProtocol(parsedOrigin.protocol)
    ) {
      return false;
    }
    if (parsedReq.origin !== parsedOrigin.origin) {
      return false;
    }
    const normalizedPrefixPath = ensureTrailingSlashPath(parsedPrefix.pathname);
    return !parsedReq.pathname.startsWith(normalizedPrefixPath);
  } catch {
    return false;
  }
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.sha256': 'text/plain; charset=utf-8',
};

export interface BrowserRouteCheckResult {
  readonly label: 'root' | 'subpath' | 'mobile-subpath';
  readonly device?: 'desktop' | 'mobile';
  readonly url: string;
  readonly expectedAssetPrefix: string;
  readonly ok: boolean;
  readonly canvasReady: boolean;
  readonly bootShellDismissed: boolean;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly rendererKind?: VerifyRendererKind;
  readonly webglShaders?: number;
  readonly webglPrograms?: number;
  readonly jsLoadedFromExpectedPrefix: boolean;
  readonly loadedUrlCount: number;
  readonly metaTags: Readonly<Record<string, string>>;
  readonly runtimeBuild: Readonly<Record<string, unknown>> | null;
  readonly runtimeBuildFrozen: boolean;
  readonly consoleErrors: readonly string[];
  readonly pageErrors: readonly string[];
  readonly failedRequests: readonly string[];
  readonly errors: readonly string[];
}

export interface VerifyReleaseArtifactOptions {
  readonly zipPath?: string;
  readonly dirPath?: string;
  readonly baseDir?: string;
  readonly port?: number;
  readonly subpath?: string;
  readonly skipBrowser?: boolean;
  readonly skipMobile?: boolean;
  readonly maxMobileWebglPrograms?: number;
  readonly chromePath?: string;
  readonly browserTimeoutMs?: number;
}

export function resolveVerifyChecksumBaseDir(
  tempExtractDir: string | null,
  resolvedBaseDir: string,
  tempRoot: string = resolve(tmpdir()),
): string {
  return tempExtractDir !== null ? tempRoot : resolvedBaseDir;
}

export interface ReleaseVerificationReport {
  readonly ok: boolean;
  readonly sourceKind: 'zip' | 'dir';
  readonly sourcePath: string;
  readonly zipSha256Verified: boolean | null;
  readonly checksumsOk: boolean;
  readonly verifiedFileCount: number;
  readonly htmlAuditErrors: readonly string[];
  readonly buildInfo: BuildInfoDocument | null;
  readonly browserSkipped: boolean;
  readonly browserRoutes: readonly BrowserRouteCheckResult[];
  readonly errors: readonly string[];
}

export interface ParsedVerifyCliArgs {
  readonly help: boolean;
  readonly json: boolean;
  readonly skipBrowser: boolean;
  readonly skipMobile: boolean;
  readonly maxMobileWebglPrograms?: number;
  readonly zipPath?: string;
  readonly dirPath?: string;
  readonly port: number;
  readonly subpath: string;
  readonly chromePath?: string;
}

export function normalizeVerifySubpath(rawSubpath: string): string {
  if (typeof rawSubpath !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(rawSubpath)) {
    throw new Error(
      `Invalid verify subpath ${JSON.stringify(rawSubpath)}: path must not contain ASCII control characters`,
    );
  }
  let trimmed = rawSubpath.trim();
  if (!trimmed.startsWith('/')) {
    trimmed = `/${trimmed}`;
  }
  if (!trimmed.endsWith('/')) {
    trimmed = `${trimmed}/`;
  }
  const segments = trimmed.split('/').filter((seg) => seg.length > 0);
  if (
    !SAFE_SUBPATH_REGEX.test(trimmed) ||
    segments.length === 0 ||
    segments.some((seg) => seg === '.' || seg === '..')
  ) {
    throw new Error(
      `Invalid verify subpath "${rawSubpath}": expected safe path like "/ashtide-playtest/"`,
    );
  }
  return trimmed;
}

function isInsideStrict(parentDir: string, candidatePath: string): boolean {
  const rel = relative(parentDir, candidatePath);
  return (
    rel.length > 0 &&
    rel !== '..' &&
    !rel.startsWith('../') &&
    !rel.startsWith('..\\') &&
    !isAbsolute(rel)
  );
}

export interface StaticReleaseServerHandle {
  readonly port: number;
  readonly close: () => Promise<void>;
}

export interface StaticReleaseServerOptions {
  readonly enableGzip?: boolean;
  readonly enableBrotli?: boolean;
  readonly servePrecompressed?: boolean;
}

export function negotiateContentEncoding(
  acceptEncodingHeader: string | readonly string[] | undefined,
  allowed: { readonly br: boolean; readonly gzip: boolean },
): PrecompressEncoding | null {
  if ((!allowed.br && !allowed.gzip) || acceptEncodingHeader === undefined) {
    return null;
  }
  const raw =
    typeof acceptEncodingHeader === 'string'
      ? acceptEncodingHeader
      : acceptEncodingHeader.join(',');
  let explicitBrQ: number | null = null;
  let explicitGzipQ: number | null = null;
  let explicitIdentityQ: number | null = null;
  let wildcardQ: number | null = null;

  for (const part of raw.split(',')) {
    if (part.trim().length === 0) {
      continue;
    }
    const tokens = part.split(';').map((t) => t.trim().toLowerCase());
    if (tokens.length === 0 || tokens[0]!.length === 0) {
      continue;
    }
    const coding = tokens[0]!;
    let q = 1;
    let seenQ = false;
    let invalidQ = false;
    for (let i = 1; i < tokens.length; i += 1) {
      const param = tokens[i]!;
      if (param.length === 0) {
        invalidQ = true;
        break;
      }
      const qMatch = /^q\s*=\s*(.*)$/.exec(param);
      if (qMatch === null || seenQ) {
        invalidQ = true;
        break;
      }
      seenQ = true;
      const qText = qMatch[1] ?? '';
      if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(qText)) {
        invalidQ = true;
        break;
      }
      q = Number(qText);
    }
    if (invalidQ) {
      continue;
    }
    if (coding === 'br') {
      explicitBrQ = explicitBrQ === null ? q : Math.max(explicitBrQ, q);
    } else if (coding === 'gzip' || coding === 'x-gzip') {
      explicitGzipQ = explicitGzipQ === null ? q : Math.max(explicitGzipQ, q);
    } else if (coding === 'identity') {
      explicitIdentityQ = explicitIdentityQ === null ? q : Math.max(explicitIdentityQ, q);
    } else if (coding === '*') {
      wildcardQ = wildcardQ === null ? q : Math.max(wildcardQ, q);
    }
  }

  const brQ = allowed.br ? (explicitBrQ ?? wildcardQ ?? 0) : 0;
  const gzipQ = allowed.gzip ? (explicitGzipQ ?? wildcardQ ?? 0) : 0;
  const bestCompressedQ = Math.max(brQ, gzipQ);
  const identityQ = explicitIdentityQ ?? wildcardQ;

  if (bestCompressedQ <= 0) {
    return null;
  }
  if (identityQ !== null && identityQ > bestCompressedQ) {
    return null;
  }
  if (brQ >= gzipQ && brQ > 0) {
    return 'br';
  }
  return gzipQ > 0 ? 'gzip' : null;
}

export function clientAcceptsGzip(
  acceptEncodingHeader: string | readonly string[] | undefined,
): boolean {
  return negotiateContentEncoding(acceptEncodingHeader, { br: false, gzip: true }) === 'gzip';
}

export function clientAcceptsBrotli(
  acceptEncodingHeader: string | readonly string[] | undefined,
): boolean {
  return negotiateContentEncoding(acceptEncodingHeader, { br: true, gzip: false }) === 'br';
}

export function resolveStaticRequestFile(
  rootDir: string,
  requestUrl: string,
  subpath: string,
  cachedRealRoot?: string,
):
  | { readonly status: 200; readonly filePath: string; readonly size: number; readonly mtimeMs: number }
  | { readonly status: 301; readonly location: string }
  | { readonly status: 400 | 403 | 404 } {
  const normalizedSubpath = normalizeVerifySubpath(subpath);
  const withoutHash = requestUrl.split('#', 1)[0] ?? '/';
  const queryIdx = withoutHash.indexOf('?');
  const rawPathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const rawQuery = queryIdx >= 0 ? withoutHash.slice(queryIdx) : '';
  if (/[\x00-\x1f\x7f]/.test(rawQuery)) {
    return { status: 400 };
  }
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPathname);
  } catch {
    return { status: 400 };
  }

  if (
    decodedPath.includes('\0') ||
    decodedPath.includes('\\') ||
    decodedPath.includes(':') ||
    /[\x00-\x1f\x7f]/.test(decodedPath)
  ) {
    return { status: 403 };
  }

  const subpathNoSlash = normalizedSubpath.slice(0, -1);
  if (decodedPath === subpathNoSlash) {
    return { status: 301, location: `${normalizedSubpath}${rawQuery}` };
  }

  let relativeFile: string;
  if (decodedPath === '/' || decodedPath === '/index.html') {
    relativeFile = 'index.html';
  } else if (decodedPath === normalizedSubpath) {
    relativeFile = 'index.html';
  } else if (decodedPath.startsWith(normalizedSubpath)) {
    const rest = decodedPath.slice(normalizedSubpath.length);
    relativeFile = rest.length === 0 ? 'index.html' : rest;
  } else if (decodedPath.startsWith('/')) {
    relativeFile = decodedPath.slice(1);
  } else {
    return { status: 403 };
  }

  if (
    relativeFile.length === 0 ||
    relativeFile.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
  ) {
    return { status: 403 };
  }

  const realRoot = cachedRealRoot ?? realpathSync(resolve(rootDir));
  const candidatePath = resolve(realRoot, relativeFile);
  if (!isInsideStrict(realRoot, candidatePath)) {
    return { status: 403 };
  }

  let lstat: ReturnType<typeof lstatSync>;
  try {
    lstat = lstatSync(candidatePath);
  } catch {
    return { status: 404 };
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    return { status: 403 };
  }

  const realCandidate = realpathSync(candidatePath);
  if (!isInsideStrict(realRoot, realCandidate)) {
    return { status: 403 };
  }

  return { status: 200, filePath: realCandidate, size: lstat.size, mtimeMs: lstat.mtimeMs };
}

export async function startStaticReleaseServer(
  rootDir: string,
  port: number,
  subpath = DEFAULT_VERIFY_SUBPATH,
  options: StaticReleaseServerOptions = {},
): Promise<StaticReleaseServerHandle> {
  const normalizedSubpath = normalizeVerifySubpath(subpath);
  const resolvedRoot = resolve(rootDir);
  const realRoot = realpathSync(resolvedRoot);
  const enableGzip = options.enableGzip ?? false;
  const enableBrotli = options.enableBrotli ?? false;
  const servePrecompressed = options.servePrecompressed ?? (enableGzip || enableBrotli);
  const assetCache = new Map<
    string,
    { readonly raw: Uint8Array; gzip?: Uint8Array; br?: Uint8Array }
  >();
  const sidecarValidCache = new Map<string, boolean>();

  const loadCachedAsset = (
    filePath: string,
    size: number,
    mtimeMs: number,
    encoding: PrecompressEncoding | null,
    ext: string,
  ): Uint8Array => {
    const cacheKey = `${filePath}:${size}:${mtimeMs}`;
    let entry = assetCache.get(cacheKey);
    if (entry === undefined) {
      if (assetCache.size >= MAX_STATIC_CACHE_ENTRIES) {
        assetCache.clear();
      }
      entry = { raw: readFileSync(filePath) };
      assetCache.set(cacheKey, entry);
    }
    if (encoding === null) {
      return entry.raw;
    }
    if (encoding === 'gzip') {
      if (entry.gzip === undefined) {
        entry.gzip = gzipSync(entry.raw, { level: 6 });
      }
      return entry.gzip;
    }
    if (entry.br === undefined) {
      const mode =
        ext === '.wasm'
          ? zlibConstants.BROTLI_MODE_GENERIC
          : zlibConstants.BROTLI_MODE_TEXT;
      entry.br = brotliCompressSync(entry.raw, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: 6,
          [zlibConstants.BROTLI_PARAM_MODE]: mode,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: entry.raw.byteLength,
        },
      });
    }
    return entry.br;
  };

  const hasValidPrecompressedSidecar = (
    filePath: string,
    size: number,
    mtimeMs: number,
    sourceFilePath: string,
    expectedSourceSize: number,
    sourceMtimeMs: number,
    encoding: PrecompressEncoding,
    ext: string,
  ): boolean => {
    const cacheKey = `${encoding}:${filePath}:${size}:${mtimeMs}:${sourceFilePath}:${expectedSourceSize}:${sourceMtimeMs}`;
    const cachedValid = sidecarValidCache.get(cacheKey);
    if (cachedValid !== undefined) {
      return cachedValid;
    }
    let valid = false;
    let cacheVerdict = false;
    let loadedBytes: Uint8Array | null = null;
    const assetKey = `${filePath}:${size}:${mtimeMs}`;
    let cachedAsset: { readonly raw: Uint8Array; gzip?: Uint8Array; br?: Uint8Array } | undefined;
    let bytes: Uint8Array;
    try {
      cachedAsset = assetCache.get(assetKey);
      bytes = cachedAsset?.raw ?? readFileSync(filePath);
    } catch {
      return false;
    }
    let decompressed: {
      readonly buffer: Uint8Array;
      readonly engine: { readonly bytesWritten: number };
    } | null = null;
    if (
      encoding !== 'gzip' ||
      (bytes.byteLength >= 20 && bytes[0] === 0x1f && bytes[1] === 0x8b)
    ) {
      try {
        decompressed =
          encoding === 'gzip'
            ? gunzipSync(bytes, { maxOutputLength: expectedSourceSize + 1, info: true })
            : brotliDecompressSync(bytes, { maxOutputLength: expectedSourceSize + 1, info: true });
      } catch {
        decompressed = null;
      }
    }
    if (
      decompressed !== null &&
      decompressed.buffer.byteLength === expectedSourceSize &&
      decompressed.engine.bytesWritten === bytes.byteLength
    ) {
      try {
        const sourceBytes = loadCachedAsset(
          sourceFilePath,
          expectedSourceSize,
          sourceMtimeMs,
          null,
          ext,
        );
        let match = decompressed.buffer.byteLength === sourceBytes.byteLength;
        for (let i = 0; match && i < sourceBytes.byteLength; i += 1) {
          if (decompressed.buffer[i] !== sourceBytes[i]) {
            match = false;
          }
        }
        valid = match;
        cacheVerdict = true;
        if (valid && cachedAsset === undefined) {
          loadedBytes = bytes;
        }
      } catch {
        return false;
      }
    } else {
      cacheVerdict = true;
    }
    if (loadedBytes !== null) {
      if (assetCache.size >= MAX_STATIC_CACHE_ENTRIES) {
        assetCache.clear();
      }
      assetCache.set(assetKey, { raw: loadedBytes });
    }
    if (cacheVerdict) {
      if (sidecarValidCache.size >= MAX_STATIC_CACHE_ENTRIES) {
        sidecarValidCache.clear();
      }
      sidecarValidCache.set(cacheKey, valid);
    }
    return valid;
  };

  const tryResolveSafeSidecar = (
    sourceFilePath: string,
    sourceSize: number,
    sourceMtimeMs: number,
    encoding: PrecompressEncoding,
    ext: string,
  ): { readonly filePath: string; readonly size: number; readonly mtimeMs: number } | null => {
    if (sourceSize <= 0) {
      return null;
    }
    const candidate = `${sourceFilePath}${sidecarSuffixForEncoding(encoding)}`;
    let lstat: ReturnType<typeof lstatSync>;
    try {
      lstat = lstatSync(candidate);
    } catch {
      return null;
    }
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      return null;
    }
    // Reject stale (older than source), empty, truncated (<20B RFC 1952 gzip), or non-shrinking sidecars
    // so stale or corrupted sidecars fall back safely to on-the-fly compression instead of serving stale bytes or ERR_CONTENT_DECODING_FAILED.
    if (
      lstat.mtimeMs < sourceMtimeMs ||
      lstat.size <= 0 ||
      lstat.size >= sourceSize ||
      (encoding === 'gzip' && lstat.size < 20)
    ) {
      return null;
    }
    let realSidecar: string;
    try {
      realSidecar = realpathSync(candidate);
    } catch {
      return null;
    }
    if (!isInsideStrict(realRoot, realSidecar)) {
      return null;
    }
    if (
      !hasValidPrecompressedSidecar(
        realSidecar,
        lstat.size,
        lstat.mtimeMs,
        sourceFilePath,
        sourceSize,
        sourceMtimeMs,
        encoding,
        ext,
      )
    ) {
      return null;
    }
    return { filePath: realSidecar, size: lstat.size, mtimeMs: lstat.mtimeMs };
  };

  const server: HttpServer = createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    try {
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, {
          'content-type': 'text/plain; charset=utf-8',
          connection: 'close',
        });
        res.end('Method Not Allowed');
        return;
      }

      const resolved = resolveStaticRequestFile(
        resolvedRoot,
        req.url ?? '/',
        normalizedSubpath,
        realRoot,
      );
      if (resolved.status === 301) {
        res.writeHead(301, {
          location: resolved.location,
          'cache-control': 'no-store',
        });
        res.end();
        return;
      }
      if (resolved.status !== 200) {
        res.writeHead(resolved.status, {
          'content-type': 'text/plain; charset=utf-8',
        });
        if (method === 'HEAD') {
          res.end();
        } else {
          res.end(`HTTP ${resolved.status}`);
        }
        return;
      }

      const ext = extname(resolved.filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const compressionEnabled = enableBrotli || enableGzip;
      const isCompressible =
        compressionEnabled && resolved.size > 0 && COMPRESSIBLE_EXTENSIONS.has(ext);
      const selectedEncoding = isCompressible
        ? negotiateContentEncoding(req.headers['accept-encoding'], {
            br: enableBrotli,
            gzip: enableGzip,
          })
        : null;

      if (selectedEncoding !== null && servePrecompressed) {
        const precompressedSidecar = tryResolveSafeSidecar(
          resolved.filePath,
          resolved.size,
          resolved.mtimeMs,
          selectedEncoding,
          ext,
        );
        if (precompressedSidecar !== null) {
          if (method === 'HEAD') {
            res.writeHead(200, {
              'content-type': contentType,
              'content-length': precompressedSidecar.size,
              'content-encoding': selectedEncoding,
              vary: 'accept-encoding',
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
            });
            res.end();
            return;
          }
          const sidecarBody = loadCachedAsset(
            precompressedSidecar.filePath,
            precompressedSidecar.size,
            precompressedSidecar.mtimeMs,
            null,
            ext,
          );
          res.writeHead(200, {
            'content-type': contentType,
            'content-length': sidecarBody.byteLength,
            'content-encoding': selectedEncoding,
            vary: 'accept-encoding',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          });
          res.end(sidecarBody);
          return;
        }
      }

      if (method === 'HEAD' && selectedEncoding === null) {
        res.writeHead(200, {
          'content-type': contentType,
          'content-length': resolved.size,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          ...(isCompressible ? { vary: 'accept-encoding' } : {}),
        });
        res.end();
        return;
      }

      const body = loadCachedAsset(
        resolved.filePath,
        resolved.size,
        resolved.mtimeMs,
        selectedEncoding,
        ext,
      );
      res.writeHead(200, {
        'content-type': contentType,
        'content-length': body.byteLength,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...(isCompressible ? { vary: 'accept-encoding' } : {}),
        ...(selectedEncoding !== null ? { 'content-encoding': selectedEncoding } : {}),
      });
      if (method === 'HEAD') {
        res.end();
      } else {
        res.end(body);
      }
    } catch {
      try {
        res.writeHead(500, {
          'content-type': 'text/plain; charset=utf-8',
          connection: 'close',
        });
        if (method === 'HEAD') {
          res.end();
        } else {
          res.end('Internal Server Error');
        }
      } catch {
        // Response already committed or socket closed
      }
    }
  });

  const boundPort = await new Promise<number>((resolveStart, rejectStart) => {
    server.once('error', (err) => rejectStart(err));
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') {
        rejectStart(new Error('Failed to resolve bound HTTP server port'));
        return;
      }
      resolveStart(addr.port);
    });
  });

  return {
    port: boundPort,
    close: (): Promise<void> =>
      new Promise<void>((resolveClose) => {
        server.closeAllConnections?.();
        server.close(() => resolveClose());
      }),
  };
}

function isRegularFilePath(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveChromeExecutable(explicitPath?: string, baseDir?: string): string {
  const resolvedBase = baseDir !== undefined ? assertSafeBaseDir(baseDir) : undefined;
  if (explicitPath !== undefined) {
    const trimmedExplicit = validateChromePath(explicitPath, 'chromePath', resolvedBase);
    const resolved =
      resolvedBase !== undefined ? resolve(resolvedBase, trimmedExplicit) : resolve(trimmedExplicit);
    if (!isRegularFilePath(resolved)) {
      throw new Error(`Explicit Chrome executable not found or not a file: ${resolved}`);
    }
    return resolved;
  }

  const envPath = process.env['CHROME_PATH'];
  if (typeof envPath === 'string') {
    if (ASCII_CONTROL_CHAR_REGEX.test(envPath)) {
      throw new Error('Invalid CHROME_PATH: path must not contain ASCII control characters');
    }
    const trimmedEnv = envPath.trim();
    if (trimmedEnv.length > 0) {
      const safeEnv = validateChromePath(trimmedEnv, 'CHROME_PATH', resolvedBase);
      const resolvedEnv =
        resolvedBase !== undefined ? resolve(resolvedBase, safeEnv) : resolve(safeEnv);
      if (!isRegularFilePath(resolvedEnv)) {
        throw new Error(`CHROME_PATH does not exist or is not a file: ${resolvedEnv}`);
      }
      return resolvedEnv;
    }
  }

  const localAppData = process.env['LOCALAPPDATA'] ?? '';
  const candidates: string[] = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  if (localAppData.length > 0) {
    candidates.push(join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  candidates.push(
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  );

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (isRegularFilePath(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate Chrome/Edge executable. Set CHROME_PATH or pass --chrome-path.`,
  );
}

function killProcessTree(pid: number | undefined): void {
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 10_000,
    });
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Process already exited
  }
}

interface CdpMessage {
  readonly id?: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly message?: string; readonly code?: number };
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

class MinimalCdpClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      readonly resolve: (value: Record<string, unknown>) => void;
      readonly reject: (err: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly listeners = new Map<string, Set<(params: Record<string, unknown>) => void>>();

  public async connect(wsUrl: string, timeoutMs = 10_000): Promise<void> {
    await new Promise<void>((resolveConnect, rejectConnect) => {
      const ws = new WebSocket(wsUrl);
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          rejectConnect(new Error(`Timed out connecting to CDP WebSocket ${wsUrl}`));
        }
      }, timeoutMs);

      ws.addEventListener('open', () => {
        if (settled) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.ws = ws;
        resolveConnect();
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectConnect(new Error(`CDP WebSocket error connecting to ${wsUrl}`));
        }
      });

      ws.addEventListener('close', () => {
        const isCurrent = this.ws === ws;
        if (isCurrent) {
          this.ws = null;
        }
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectConnect(new Error(`CDP WebSocket closed before opening (${wsUrl})`));
          return;
        }
        if (!isCurrent) {
          return;
        }
        for (const [id, entry] of this.pending) {
          clearTimeout(entry.timer);
          this.pending.delete(id);
          entry.reject(new Error('CDP WebSocket closed'));
        }
      });

      ws.addEventListener('message', (ev: MessageEvent) => {
        if (this.ws !== ws) {
          return;
        }
        const raw = typeof ev.data === 'string' ? ev.data : String(ev.data);
        let parsed: CdpMessage;
        try {
          parsed = JSON.parse(raw) as CdpMessage;
        } catch {
          return;
        }
        if (typeof parsed.id === 'number') {
          const entry = this.pending.get(parsed.id);
          if (entry === undefined) {
            return;
          }
          this.pending.delete(parsed.id);
          clearTimeout(entry.timer);
          if (parsed.error !== undefined) {
            entry.reject(new Error(parsed.error.message ?? 'Unknown CDP error'));
          } else {
            entry.resolve(parsed.result ?? {});
          }
          return;
        }
        if (typeof parsed.method === 'string') {
          const set = this.listeners.get(parsed.method);
          if (set !== undefined) {
            const params = parsed.params ?? {};
            for (const fn of set) {
              fn(params);
            }
          }
        }
      });
    });
  }

  public on(method: string, fn: (params: Record<string, unknown>) => void): void {
    let set = this.listeners.get(method);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(fn);
  }

  public send(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 15_000,
  ): Promise<Record<string, unknown>> {
    const ws = this.ws;
    if (ws === null || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP socket not open for "${method}"`));
    }
    const id = this.nextId;
    this.nextId += 1;

    return new Promise((resolveCmd, rejectCmd) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCmd(new Error(`CDP command "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve: resolveCmd, reject: rejectCmd, timer });
      const payload = params === undefined ? { id, method } : { id, method, params };
      try {
        ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectCmd(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async evaluate<T>(expression: string, timeoutMs = 15_000): Promise<T> {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: false },
      timeoutMs,
    );
    if (res['exceptionDetails'] !== undefined) {
      throw new Error(`Runtime.evaluate exception: ${JSON.stringify(res['exceptionDetails'])}`);
    }
    const resultObj = res['result'] as { readonly value?: unknown } | undefined;
    return resultObj?.value as T;
  }

  public close(): void {
    const ws = this.ws;
    this.ws = null;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new Error('CDP client closed'));
    }
    if (ws !== null) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }
}

async function waitForDevToolsWsUrl(
  endpoint: DevToolsEndpoint,
  timeoutMs: number,
  isProcessExited?: () => boolean,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const listUrl = `http://${endpoint.host}:${endpoint.port}/json/list`;
  let lastErr = 'no page target';

  while (Date.now() < deadline) {
    if (isProcessExited?.() === true) {
      throw new Error(
        `Chrome exited before DevTools page target became ready on ${endpoint.host}:${endpoint.port}`,
      );
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      break;
    }
    try {
      const res = await fetch(listUrl, {
        signal: AbortSignal.timeout(Math.max(100, Math.min(2_000, remaining))),
      });
      if (res.ok) {
        const targets = (await res.json()) as unknown;
        if (Array.isArray(targets)) {
          for (let i = 0; i < targets.length; i += 1) {
            const candidate = targets[i] as {
              readonly type?: unknown;
              readonly webSocketDebuggerUrl?: unknown;
            };
            if (
              candidate?.type === 'page' &&
              typeof candidate.webSocketDebuggerUrl === 'string' &&
              candidate.webSocketDebuggerUrl.length > 0
            ) {
              return candidate.webSocketDebuggerUrl;
            }
          }
        }
      } else {
        lastErr = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    const sleepMs = Math.min(100, Math.max(0, deadline - Date.now()));
    if (sleepMs > 0) {
      await new Promise<void>((r) => setTimeout(r, sleepMs));
    }
  }

  throw new Error(
    `Timed out waiting for Chrome DevTools page target on ${endpoint.host}:${endpoint.port}: ${lastErr}`,
  );
}

async function runSingleBrowserRouteCheck(params: {
  readonly label: 'root' | 'subpath' | 'mobile-subpath';
  readonly url: string;
  readonly expectedAssetPrefix: string;
  readonly expectedRoutePrefix?: string;
  readonly mobile?: boolean;
  readonly maxWebglPrograms?: number;
  readonly chromeExecutable: string;
  readonly buildInfo: BuildInfoDocument | null;
  readonly timeoutMs: number;
}): Promise<BrowserRouteCheckResult> {
  const isMobile = params.mobile === true;
  const profileDir = mkdtempSync(join(tmpdir(), 'ashtide-rel-verify-chrome-'));
  let chrome: ReturnType<typeof spawn> | null = null;
  const cdp = new MinimalCdpClient();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  const loadedUrls: { readonly url: string; readonly status: number }[] = [];
  const observedHttpUrls = new Set<string>();
  const requestUrlById = new Map<string, string>();
  const routeErrors: string[] = [];

  try {
    const routeDeadline = Date.now() + params.timeoutMs;
    const remainingMs = (stage: string): number => {
      const left = routeDeadline - Date.now();
      if (left <= 0) {
        throw new Error(`Timed out (${params.timeoutMs}ms) during browser verification stage: ${stage}`);
      }
      return left;
    };

    const windowSizeArg = isMobile
      ? `--window-size=${MOBILE_VERIFY_VIEWPORT_WIDTH},${MOBILE_VERIFY_VIEWPORT_HEIGHT}`
      : '--window-size=1280,720';
    const chromeArgs = [
      '--headless=new',
      '--disable-gpu-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      windowSizeArg,
    ];
    if (isMobile) {
      chromeArgs.push(`--force-device-scale-factor=${MOBILE_VERIFY_DEVICE_SCALE_FACTOR}`);
      chromeArgs.push(`--user-agent=${MOBILE_VERIFY_USER_AGENT}`);
    }
    chromeArgs.push('about:blank');
    const spawned = spawn(params.chromeExecutable, chromeArgs, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    chrome = spawned;

    const decoder = new TextDecoder('utf-8');
    const stderrTracker = createChromeStderrTracker(MAX_CHROME_STDERR_CHARS);
    const debugEndpointPromise = new Promise<DevToolsEndpoint>((resolveEndpoint, rejectEndpoint) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          rejectEndpoint(
            new Error(`Timed out waiting for Chrome DevTools port. stderr=${stderrTracker.getTail()}`),
          );
        }
      }, params.timeoutMs);

      spawned.stderr?.on('data', (chunk) => {
        if (settled) {
          return;
        }
        const chunkText = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
        const endpoint = stderrTracker.push(chunkText);
        if (endpoint !== null) {
          settled = true;
          clearTimeout(timer);
          resolveEndpoint(endpoint);
        }
      });

      spawned.once('close', (code) => {
        if (!settled) {
          const tailFlush = decoder.decode();
          if (tailFlush.length > 0) {
            const flushedEndpoint = stderrTracker.push(tailFlush);
            if (flushedEndpoint !== null) {
              settled = true;
              clearTimeout(timer);
              resolveEndpoint(flushedEndpoint);
              return;
            }
          }
          settled = true;
          clearTimeout(timer);
          rejectEndpoint(
            new Error(`Chrome exited early (code ${String(code)}): ${stderrTracker.getTail()}`),
          );
        }
      });

      spawned.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectEndpoint(err);
        }
      });
    });

    const debugEndpoint = await debugEndpointPromise;
    const wsUrl = await waitForDevToolsWsUrl(
      debugEndpoint,
      remainingMs('waitForDevToolsWsUrl'),
      () => spawned.exitCode !== null || spawned.signalCode !== null,
    );
    await cdp.connect(wsUrl, remainingMs('cdp.connect'));
    await cdp.send('Page.enable', undefined, remainingMs('Page.enable'));
    await cdp.send('Runtime.enable', undefined, remainingMs('Runtime.enable'));
    await cdp.send('Network.enable', undefined, remainingMs('Network.enable'));
    await cdp.send(
      'Network.setCacheDisabled',
      { cacheDisabled: true },
      remainingMs('Network.setCacheDisabled'),
    );
    await cdp.send(
      'Page.addScriptToEvaluateOnNewDocument',
      { source: WEBGL_TELEMETRY_PRELOAD_SCRIPT },
      remainingMs('Page.addScriptToEvaluateOnNewDocument'),
    );
    if (isMobile) {
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        {
          width: MOBILE_VERIFY_VIEWPORT_WIDTH,
          height: MOBILE_VERIFY_VIEWPORT_HEIGHT,
          screenWidth: MOBILE_VERIFY_VIEWPORT_WIDTH,
          screenHeight: MOBILE_VERIFY_VIEWPORT_HEIGHT,
          deviceScaleFactor: MOBILE_VERIFY_DEVICE_SCALE_FACTOR,
          mobile: true,
        },
        remainingMs('Emulation.setDeviceMetricsOverride'),
      );
      await cdp.send(
        'Emulation.setTouchEmulationEnabled',
        {
          enabled: true,
          maxTouchPoints: 5,
        },
        remainingMs('Emulation.setTouchEmulationEnabled'),
      );
      await cdp.send(
        'Emulation.setUserAgentOverride',
        {
          userAgent: MOBILE_VERIFY_USER_AGENT,
          platform: MOBILE_VERIFY_PLATFORM,
        },
        remainingMs('Emulation.setUserAgentOverride'),
      );
    }

    const recordHttpUrl = (rawUrl: unknown): void => {
      if (typeof rawUrl === 'string' && /^https?:\/\//i.test(rawUrl)) {
        observedHttpUrls.add(rawUrl);
      }
    };

    cdp.on('Runtime.consoleAPICalled', (ev) => {
      if (ev['type'] === 'error') {
        consoleErrors.push(JSON.stringify(ev['args'] ?? []));
      }
    });
    cdp.on('Runtime.exceptionThrown', (ev) => {
      pageErrors.push(JSON.stringify(ev['exceptionDetails'] ?? ev));
    });
    cdp.on('Network.requestWillBeSent', (ev) => {
      const requestId = typeof ev['requestId'] === 'string' ? ev['requestId'] : '';
      const reqObj = ev['request'] as { readonly url?: unknown } | undefined;
      const redirectResp = ev['redirectResponse'] as { readonly url?: unknown } | undefined;
      recordHttpUrl(reqObj?.url);
      recordHttpUrl(redirectResp?.url);
      if (requestId.length > 0 && typeof reqObj?.url === 'string') {
        requestUrlById.set(requestId, reqObj.url);
      }
    });
    cdp.on('Network.responseReceived', (ev) => {
      const response = ev['response'] as { readonly url?: unknown; readonly status?: unknown } | undefined;
      const respUrl = typeof response?.url === 'string' ? response.url : '';
      const status = typeof response?.status === 'number' ? response.status : 0;
      loadedUrls.push({ url: respUrl, status });
      recordHttpUrl(respUrl);
      if (status >= 400) {
        failedRequests.push(`HTTP ${status} ${respUrl}`);
      }
    });
    cdp.on('Network.loadingFailed', (ev) => {
      const requestId = typeof ev['requestId'] === 'string' ? ev['requestId'] : '';
      const errText = typeof ev['errorText'] === 'string' ? ev['errorText'] : 'unknown';
      const failedUrl = requestId.length > 0 ? requestUrlById.get(requestId) : undefined;
      failedRequests.push(
        failedUrl !== undefined ? `loadingFailed: ${errText} (${failedUrl})` : `loadingFailed: ${errText}`,
      );
    });

    const navRes = await cdp.send('Page.navigate', { url: params.url }, remainingMs('Page.navigate'));
    const navErrorText = typeof navRes['errorText'] === 'string' ? navRes['errorText'] : '';

    interface DomProbeResult {
      readonly canvasReady: boolean;
      readonly bootShellDismissed: boolean;
      readonly canvasWidth: number;
      readonly canvasHeight: number;
      readonly rendererKind?: VerifyRendererKind;
      readonly webglShaders: number | null;
      readonly webglPrograms: number | null;
      readonly metaTags: Record<string, string>;
      readonly runtimeBuild: Record<string, unknown> | null;
      readonly runtimeBuildFrozen: boolean;
      readonly runtimeBuildLocked: boolean;
    }

    let probe: DomProbeResult = {
      canvasReady: false,
      bootShellDismissed: false,
      canvasWidth: 0,
      canvasHeight: 0,
      webglShaders: null,
      webglPrograms: null,
      metaTags: {},
      runtimeBuild: null,
      runtimeBuildFrozen: false,
      runtimeBuildLocked: false,
    };

    if (navErrorText.length > 0) {
      failedRequests.push(`navigationFailed: ${navErrorText}`);
    } else {
      while (Date.now() < routeDeadline) {
        const evalTimeout = Math.max(100, routeDeadline - Date.now());
        try {
          const nextProbe = await cdp.evaluate<DomProbeResult | undefined>(
            `(() => {
            const canvas = document.querySelector('#app canvas');${BOOT_SHELL_DISMISSED_SNIPPET}
            const metaTags = {};
            for (const el of document.querySelectorAll('meta[name^="ashtide-"]')) {
              const name = el.getAttribute('name');
              if (name) metaTags[name] = el.getAttribute('content') ?? '';
            }
            const rb = window.__ASHTIDE_BUILD__ ?? null;
            const desc = Object.getOwnPropertyDescriptor(window, '__ASHTIDE_BUILD__');
            const glStats = window.__ASHTIDE_BENCH_GL__;
            const glReady = Boolean(glStats && typeof glStats === 'object' && glStats.ready === true);
            const webglShaders =
              glReady && typeof glStats.shaders === 'number' && Number.isFinite(glStats.shaders) && glStats.shaders >= 0
                ? Math.floor(glStats.shaders)
                : null;
            const webglPrograms =
              glReady && typeof glStats.programs === 'number' && Number.isFinite(glStats.programs) && glStats.programs >= 0
                ? Math.floor(glStats.programs)
                : null;
            return {
              canvasReady: Boolean(canvas && canvas.width > 0 && canvas.height > 0),
              bootShellDismissed,
              canvasWidth: canvas ? canvas.width : 0,
              canvasHeight: canvas ? canvas.height : 0,
              webglShaders,
              webglPrograms,
              metaTags,
              runtimeBuild: rb && typeof rb === 'object' ? { ...rb } : null,
              runtimeBuildFrozen: Boolean(rb && Object.isFrozen(rb)),
              runtimeBuildLocked: Boolean(desc && desc.writable === false && desc.configurable === false),
            };
          })()`,
            evalTimeout,
          );
          if (nextProbe !== undefined && nextProbe !== null && typeof nextProbe === 'object') {
            probe = nextProbe;
            if (probe.canvasReady && probe.bootShellDismissed) {
              break;
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/Execution context was destroyed|Cannot find context/i.test(msg)) {
            // Transient navigation context swap; keep polling until deadline
          } else if (/timed out/i.test(msg)) {
            routeErrors.push(`${params.label}: DOM probe timed out (${msg})`);
            break;
          } else {
            throw err;
          }
        }
        const sleepMs = Math.min(100, Math.max(0, routeDeadline - Date.now()));
        if (sleepMs > 0) {
          await new Promise<void>((r) => setTimeout(r, sleepMs));
        }
      }

      // Settle briefly within remaining deadline to catch deferred exceptions, late failed requests,
      // post-boot unmounts/navigations, renderer crashes, or deferred shader/program compilations.
      if (probe.canvasReady && probe.bootShellDismissed) {
        const POST_SETTLE_EVAL_RESERVE_MS = 500;
        const settleSleepMs = Math.min(
          400,
          Math.max(0, routeDeadline - Date.now() - POST_SETTLE_EVAL_RESERVE_MS),
        );
        if (settleSleepMs > 0) {
          await new Promise<void>((r) => setTimeout(r, settleSleepMs));
        }
        const postSettleTimeout = Math.min(2_000, routeDeadline - Date.now());
        if (postSettleTimeout < 100) {
          probe = { ...probe, webglShaders: null, webglPrograms: null };
          routeErrors.push(`${params.label}: route deadline expired before post-settle verification`);
        } else {
          try {
            const postProbe = await cdp.evaluate<
              | {
                  readonly canvasReady: boolean;
                  readonly bootShellDismissed: boolean;
                  readonly canvasWidth: number;
                  readonly canvasHeight: number;
                  readonly rendererKind: VerifyRendererKind;
                  readonly webglShaders: number | null;
                  readonly webglPrograms: number | null;
                }
              | undefined
            >(
              `(() => {
              const canvas = document.querySelector('#app canvas');${BOOT_SHELL_DISMISSED_SNIPPET}
              let rendererKind = 'unknown';
              if (canvas) {
                try {
                  const gl2 = canvas.getContext('webgl2');
                  const gl1 = gl2 ? null : canvas.getContext('webgl');
                  const glExp = gl2 || gl1 ? null : canvas.getContext('experimental-webgl');
                  if (gl2 || gl1 || glExp) {
                    rendererKind = 'webgl';
                  } else if (canvas.getContext('2d')) {
                    rendererKind = 'canvas';
                  }
                } catch {
                  rendererKind = 'unknown';
                }
              }
              const glStats = window.__ASHTIDE_BENCH_GL__;
              const glReady = Boolean(glStats && typeof glStats === 'object' && glStats.ready === true);
              return {
                canvasReady: Boolean(canvas && canvas.width > 0 && canvas.height > 0),
                bootShellDismissed,
                canvasWidth: canvas ? canvas.width : 0,
                canvasHeight: canvas ? canvas.height : 0,
                rendererKind,
                webglShaders:
                  glReady && typeof glStats.shaders === 'number' && Number.isFinite(glStats.shaders) && glStats.shaders >= 0
                    ? Math.floor(glStats.shaders)
                    : null,
                webglPrograms:
                  glReady && typeof glStats.programs === 'number' && Number.isFinite(glStats.programs) && glStats.programs >= 0
                    ? Math.floor(glStats.programs)
                    : null,
              };
            })()`,
              postSettleTimeout,
            );
            if (postProbe !== undefined && postProbe !== null && typeof postProbe === 'object') {
              const parsedRendererKind: VerifyRendererKind =
                postProbe.rendererKind === 'webgl' || postProbe.rendererKind === 'canvas'
                  ? postProbe.rendererKind
                  : 'unknown';
              probe = {
                ...probe,
                canvasReady: postProbe.canvasReady,
                bootShellDismissed: postProbe.bootShellDismissed,
                canvasWidth: postProbe.canvasWidth,
                canvasHeight: postProbe.canvasHeight,
                rendererKind: parsedRendererKind,
                webglShaders: postProbe.webglShaders,
                webglPrograms: postProbe.webglPrograms,
              };
            } else {
              probe = { ...probe, webglShaders: null, webglPrograms: null };
              routeErrors.push(
                `${params.label}: post-settle WebGL telemetry probe returned empty result`,
              );
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            probe = { ...probe, webglShaders: null, webglPrograms: null };
            routeErrors.push(`${params.label}: post-settle verification failed (${msg})`);
          }
        }
      }
    }

    const webglShaders =
      typeof probe.webglShaders === 'number' &&
      Number.isFinite(probe.webglShaders) &&
      probe.webglShaders >= 0
        ? Math.floor(probe.webglShaders)
        : undefined;
    const webglPrograms =
      typeof probe.webglPrograms === 'number' &&
      Number.isFinite(probe.webglPrograms) &&
      probe.webglPrograms >= 0
        ? Math.floor(probe.webglPrograms)
        : undefined;

    const jsLoadedFromExpectedPrefix = loadedUrls.some(
      (u) => u.status === 200 && isExpectedJsBundleUrl(u.url, params.expectedAssetPrefix),
    );

    if (
      (params.label === 'subpath' || params.label === 'mobile-subpath') &&
      params.expectedRoutePrefix !== undefined
    ) {
      const routeOrigin = new URL(params.url).origin;
      for (const reqUrl of observedHttpUrls) {
        if (isLeakedSameOriginSubpathRequest(reqUrl, routeOrigin, params.expectedRoutePrefix)) {
          routeErrors.push(
            `${params.label}: leaked same-origin request outside subpath "${params.expectedRoutePrefix}": ${reqUrl}`,
          );
        }
      }
    }

    if (!probe.canvasReady) {
      routeErrors.push(`${params.label}: #app canvas did not mount with positive dimensions`);
    } else if (!probe.bootShellDismissed) {
      routeErrors.push(`${params.label}: #boot-loader remained visible after canvas mount`);
    }
    if (!jsLoadedFromExpectedPrefix) {
      routeErrors.push(
        `${params.label}: no JS bundle returned HTTP 200 under expected prefix "${params.expectedAssetPrefix}"`,
      );
    }
    const webglBudgetError = evaluateVerifyWebglProgramBudget({
      label: params.label,
      maxWebglPrograms: params.maxWebglPrograms,
      webglPrograms,
      webglShaders,
      ...(probe.rendererKind !== undefined ? { rendererKind: probe.rendererKind } : {}),
    });
    if (webglBudgetError !== null) {
      routeErrors.push(webglBudgetError);
    }
    if (consoleErrors.length > 0) {
      routeErrors.push(`${params.label}: ${consoleErrors.length} console error(s)`);
    }
    if (pageErrors.length > 0) {
      routeErrors.push(`${params.label}: ${pageErrors.length} uncaught page exception(s)`);
    }
    if (failedRequests.length > 0) {
      routeErrors.push(`${params.label}: failed requests: ${failedRequests.join(', ')}`);
    }

    if (params.buildInfo !== null) {
      if (probe.metaTags['ashtide-version'] !== params.buildInfo.versionTag) {
        routeErrors.push(
          `${params.label}: meta[name="ashtide-version"] mismatch (expected "${params.buildInfo.versionTag}", got "${probe.metaTags['ashtide-version'] ?? ''}")`,
        );
      }
      if (probe.metaTags['ashtide-commit'] !== params.buildInfo.git.shortSha) {
        routeErrors.push(
          `${params.label}: meta[name="ashtide-commit"] mismatch (expected "${params.buildInfo.git.shortSha}", got "${probe.metaTags['ashtide-commit'] ?? ''}")`,
        );
      }
      if (probe.metaTags['ashtide-build-epoch'] !== params.buildInfo.buildDateIso) {
        routeErrors.push(
          `${params.label}: meta[name="ashtide-build-epoch"] mismatch (expected "${params.buildInfo.buildDateIso}", got "${probe.metaTags['ashtide-build-epoch'] ?? ''}")`,
        );
      }
      if (probe.runtimeBuild === null || !probe.runtimeBuildFrozen || !probe.runtimeBuildLocked) {
        routeErrors.push(
          `${params.label}: window.__ASHTIDE_BUILD__ missing, unfrozen, or mutable`,
        );
      } else {
        if (probe.runtimeBuild['version'] !== params.buildInfo.versionTag) {
          routeErrors.push(`${params.label}: window.__ASHTIDE_BUILD__.version mismatch`);
        }
        if (probe.runtimeBuild['packageVersion'] !== params.buildInfo.packageVersion) {
          routeErrors.push(`${params.label}: window.__ASHTIDE_BUILD__.packageVersion mismatch`);
        }
        if (probe.runtimeBuild['commit'] !== params.buildInfo.git.commitSha) {
          routeErrors.push(`${params.label}: window.__ASHTIDE_BUILD__.commit mismatch`);
        }
        if (probe.runtimeBuild['shortCommit'] !== params.buildInfo.git.shortSha) {
          routeErrors.push(`${params.label}: window.__ASHTIDE_BUILD__.shortCommit mismatch`);
        }
        if (probe.runtimeBuild['branch'] !== params.buildInfo.git.branch) {
          routeErrors.push(`${params.label}: window.__ASHTIDE_BUILD__.branch mismatch`);
        }
        if (probe.runtimeBuild['dirty'] !== params.buildInfo.git.dirty) {
          routeErrors.push(`${params.label}: window.__ASHTIDE_BUILD__.dirty mismatch`);
        }
        if (probe.runtimeBuild['buildEpoch'] !== params.buildInfo.buildDateIso) {
          routeErrors.push(`${params.label}: window.__ASHTIDE_BUILD__.buildEpoch mismatch`);
        }
      }
    }

    return {
      label: params.label,
      device: isMobile ? 'mobile' : 'desktop',
      url: params.url,
      expectedAssetPrefix: params.expectedAssetPrefix,
      ok: routeErrors.length === 0,
      canvasReady: probe.canvasReady,
      bootShellDismissed: probe.bootShellDismissed,
      canvasWidth: probe.canvasWidth,
      canvasHeight: probe.canvasHeight,
      ...(probe.rendererKind !== undefined ? { rendererKind: probe.rendererKind } : {}),
      ...(webglShaders !== undefined ? { webglShaders } : {}),
      ...(webglPrograms !== undefined ? { webglPrograms } : {}),
      jsLoadedFromExpectedPrefix,
      loadedUrlCount: loadedUrls.length,
      metaTags: probe.metaTags,
      runtimeBuild: probe.runtimeBuild,
      runtimeBuildFrozen: probe.runtimeBuildFrozen,
      consoleErrors,
      pageErrors,
      failedRequests,
      errors: routeErrors,
    };
  } finally {
    cdp.close();
    if (chrome !== null) {
      killProcessTree(chrome.pid);
    }
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch {
      // Best-effort temp profile cleanup on Windows AV/Crashpad transient locks
    }
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateBuildInfoAgainstDir(
  packageDir: string,
  errors: string[],
  actualInventory: readonly ArtifactEntry[] | null,
  retainedSidecarBuffers?: ReadonlyMap<string, Uint8Array>,
): BuildInfoDocument | null {
  const realPkgDir = realpathSync(resolve(packageDir));
  const buildInfoPath = join(realPkgDir, BUILD_INFO_FILENAME);
  let rootEntries: readonly string[];
  try {
    rootEntries = readdirSync(realPkgDir);
  } catch {
    errors.push(`Missing ${BUILD_INFO_FILENAME} in package directory`);
    return null;
  }
  if (!rootEntries.includes(BUILD_INFO_FILENAME)) {
    errors.push(`Missing ${BUILD_INFO_FILENAME} in package directory`);
    return null;
  }
  let buildInfoStat: ReturnType<typeof lstatSync>;
  try {
    buildInfoStat = lstatSync(buildInfoPath);
  } catch {
    errors.push(`Missing ${BUILD_INFO_FILENAME} in package directory`);
    return null;
  }
  if (
    buildInfoStat.isSymbolicLink() ||
    !buildInfoStat.isFile() ||
    !isInsideStrict(realPkgDir, realpathSync(buildInfoPath))
  ) {
    errors.push(`Unsafe or non-regular ${BUILD_INFO_FILENAME} in package directory`);
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(buildInfoPath, 'utf8'));
  } catch (err) {
    errors.push(
      `Invalid JSON in ${BUILD_INFO_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }

  if (!isPlainRecord(parsed)) {
    errors.push(`${BUILD_INFO_FILENAME} root must be an object`);
    return null;
  }

  let structuralValid = true;
  if (parsed['schemaVersion'] !== 1) {
    errors.push(
      `Unsupported ${BUILD_INFO_FILENAME} schemaVersion: ${String(parsed['schemaVersion'])}`,
    );
    structuralValid = false;
  }
  if (typeof parsed['versionTag'] !== 'string' || parsed['versionTag'].trim().length === 0) {
    errors.push(`${BUILD_INFO_FILENAME} missing valid versionTag`);
    structuralValid = false;
  }
  if (
    typeof parsed['packageVersion'] !== 'string' ||
    parsed['packageVersion'].trim().length === 0
  ) {
    errors.push(`${BUILD_INFO_FILENAME} missing valid packageVersion`);
    structuralValid = false;
  }
  if (typeof parsed['buildDateIso'] !== 'string' || parsed['buildDateIso'].trim().length === 0) {
    errors.push(`${BUILD_INFO_FILENAME} missing valid buildDateIso`);
    structuralValid = false;
  }
  if (
    typeof parsed['distManifestSha256'] !== 'string' ||
    !/^[0-9a-f]{64}$/.test(parsed['distManifestSha256'])
  ) {
    errors.push(`${BUILD_INFO_FILENAME} missing valid distManifestSha256`);
    structuralValid = false;
  }
  if (
    typeof parsed['distTotalBytes'] !== 'number' ||
    !Number.isSafeInteger(parsed['distTotalBytes']) ||
    parsed['distTotalBytes'] < 0
  ) {
    errors.push(`${BUILD_INFO_FILENAME} missing valid distTotalBytes`);
    structuralValid = false;
  }
  if (
    typeof parsed['distTotalGzipBytes'] !== 'number' ||
    !Number.isSafeInteger(parsed['distTotalGzipBytes']) ||
    parsed['distTotalGzipBytes'] < 0
  ) {
    errors.push(`${BUILD_INFO_FILENAME} missing valid distTotalGzipBytes`);
    structuralValid = false;
  }

  const gitRaw = parsed['git'];
  if (!isPlainRecord(gitRaw)) {
    errors.push(`${BUILD_INFO_FILENAME} missing valid git metadata object`);
    structuralValid = false;
  } else {
    if (typeof gitRaw['commitSha'] !== 'string' || gitRaw['commitSha'].trim().length === 0) {
      errors.push(`${BUILD_INFO_FILENAME} missing valid git.commitSha`);
      structuralValid = false;
    }
    if (typeof gitRaw['shortSha'] !== 'string' || gitRaw['shortSha'].trim().length === 0) {
      errors.push(`${BUILD_INFO_FILENAME} missing valid git.shortSha`);
      structuralValid = false;
    }
    if (typeof gitRaw['branch'] !== 'string' || gitRaw['branch'].trim().length === 0) {
      errors.push(`${BUILD_INFO_FILENAME} missing valid git.branch`);
      structuralValid = false;
    }
    if (typeof gitRaw['dirty'] !== 'boolean') {
      errors.push(`${BUILD_INFO_FILENAME} missing valid git.dirty boolean`);
      structuralValid = false;
    }
  }

  const rawFiles = parsed['files'];
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    errors.push(`${BUILD_INFO_FILENAME} missing non-empty files array`);
    return null;
  }

  const actualByExactPath = new Map<string, ArtifactEntry>();
  const actualByLowerPath = new Map<string, ArtifactEntry>();
  if (actualInventory !== null) {
    for (let i = 0; i < actualInventory.length; i += 1) {
      const entry = actualInventory[i]!;
      actualByExactPath.set(entry.relativePath, entry);
      const lowerKey = entry.relativePath.toLowerCase();
      if (!actualByLowerPath.has(lowerKey)) {
        actualByLowerPath.set(lowerKey, entry);
      }
    }
  }

  const verifiedInventory: ArtifactEntry[] = [];
  const seenPaths = new Set<string>();
  const seenExactPaths = new Set<string>();
  const verifiedSourceMeta = new Map<
    string,
    { readonly bytes: number; readonly gzipBytes: number; readonly sha256: string }
  >();
  let computedTotalBytes = 0;
  let computedTotalGzipBytes = 0;

  for (let i = 0; i < rawFiles.length; i += 1) {
    const fileRaw: unknown = rawFiles[i];
    if (!isPlainRecord(fileRaw)) {
      errors.push(`${BUILD_INFO_FILENAME} files[${i}] must be an object`);
      structuralValid = false;
      continue;
    }
    const filePath = fileRaw['path'];
    const fileBytes = fileRaw['bytes'];
    const fileGzipBytes = fileRaw['gzipBytes'];
    const fileSha = fileRaw['sha256'];
    if (typeof filePath !== 'string' || filePath.length === 0) {
      errors.push(`${BUILD_INFO_FILENAME} files[${i}] missing valid path string`);
      structuralValid = false;
      continue;
    }
    if (
      filePath.includes('\\') ||
      filePath.startsWith('/') ||
      /^[A-Za-z]:/.test(filePath) ||
      /[\x00-\x1f\x7f]/.test(filePath) ||
      filePath.split('/').some((seg) => seg.length === 0 || seg === '.' || seg === '..')
    ) {
      errors.push(`${BUILD_INFO_FILENAME} contains unsafe file path: "${filePath}"`);
      structuralValid = false;
      continue;
    }
    if (isReservedPackageMetadataFile(filePath)) {
      errors.push(
        `${BUILD_INFO_FILENAME} files[] path collides with reserved release metadata file: "${filePath}"`,
      );
      structuralValid = false;
      continue;
    }
    const foldKey = filePath.toLowerCase();
    if (seenPaths.has(foldKey)) {
      errors.push(`${BUILD_INFO_FILENAME} contains duplicate file path: "${filePath}"`);
      structuralValid = false;
      continue;
    }
    seenPaths.add(foldKey);
    seenExactPaths.add(filePath);

    if (typeof fileBytes !== 'number' || !Number.isSafeInteger(fileBytes) || fileBytes < 0) {
      errors.push(`${BUILD_INFO_FILENAME} files[${i}] (${filePath}) has invalid bytes value`);
      structuralValid = false;
      continue;
    }
    if (
      typeof fileGzipBytes !== 'number' ||
      !Number.isSafeInteger(fileGzipBytes) ||
      fileGzipBytes < 0
    ) {
      errors.push(`${BUILD_INFO_FILENAME} files[${i}] (${filePath}) has invalid gzipBytes value`);
      structuralValid = false;
      continue;
    }
    if (typeof fileSha !== 'string' || !/^[0-9a-f]{64}$/.test(fileSha)) {
      errors.push(`${BUILD_INFO_FILENAME} files[${i}] (${filePath}) has invalid sha256 value`);
      structuralValid = false;
      continue;
    }

    let actualByteLength: number;
    let actualSha: string;
    if (actualInventory !== null) {
      const cached = actualByExactPath.get(filePath);
      if (cached !== undefined) {
        actualByteLength = cached.bytes;
        actualSha = cached.sha256;
      } else {
        const caseMatch = actualByLowerPath.get(foldKey);
        if (caseMatch !== undefined) {
          errors.push(
            `${BUILD_INFO_FILENAME} file path case mismatch: listed "${filePath}", actual "${caseMatch.relativePath}"`,
          );
        } else {
          errors.push(`${BUILD_INFO_FILENAME} references missing file: ${filePath}`);
        }
        continue;
      }
    } else {
      const targetPath = resolve(realPkgDir, filePath);
      if (!isInsideStrict(realPkgDir, targetPath)) {
        errors.push(`${BUILD_INFO_FILENAME} file path escapes package dir: ${filePath}`);
        continue;
      }
      let targetStat: ReturnType<typeof lstatSync>;
      try {
        targetStat = lstatSync(targetPath);
      } catch {
        errors.push(`${BUILD_INFO_FILENAME} references missing file: ${filePath}`);
        continue;
      }
      if (
        targetStat.isSymbolicLink() ||
        !targetStat.isFile() ||
        !isInsideStrict(realPkgDir, realpathSync(targetPath))
      ) {
        errors.push(`${BUILD_INFO_FILENAME} references symlink or non-regular file: ${filePath}`);
        continue;
      }

      const bytes = readFileSync(targetPath);
      actualByteLength = bytes.byteLength;
      actualSha = createHash('sha256').update(bytes).digest('hex');
    }

    if (actualByteLength !== fileBytes) {
      errors.push(
        `${BUILD_INFO_FILENAME} byte size mismatch on ${filePath}: expected ${fileBytes}, got ${actualByteLength}`,
      );
    }
    if (actualSha !== fileSha) {
      errors.push(
        `${BUILD_INFO_FILENAME} SHA-256 mismatch on ${filePath}: expected ${fileSha}, got ${actualSha}`,
      );
    }

    computedTotalBytes += actualByteLength;
    computedTotalGzipBytes += fileGzipBytes;
    verifiedSourceMeta.set(filePath, {
      bytes: actualByteLength,
      gzipBytes: fileGzipBytes,
      sha256: actualSha,
    });
    verifiedInventory.push({
      relativePath: filePath,
      bytes: actualByteLength,
      gzipBytes: fileGzipBytes,
      sha256: actualSha,
    });
  }

  // Reject any precompressed .br/.gz sidecar smuggled inside files[] alongside its source artifact
  // or targeting a reserved root package metadata file (build-info.json.br, README.txt.gz, etc.).
  for (const listedPath of seenExactPaths) {
    const lowerListed = listedPath.toLowerCase();
    if (lowerListed.endsWith('.br') || lowerListed.endsWith('.gz')) {
      const stemLower = lowerListed.slice(0, -3);
      if (
        stemLower.length > 0 &&
        (seenPaths.has(stemLower) || isReservedPackageMetadataFile(stemLower))
      ) {
        errors.push(
          `${BUILD_INFO_FILENAME} files[] must not list precompressed sidecar "${listedPath}" alongside a source or reserved metadata file; declare dist sidecars in precompressed[] instead`,
        );
        structuralValid = false;
      }
    }
  }

  const verifiedPrecompressedExact = new Set<string>();
  const rawPrecompressed = parsed['precompressed'];
  if (rawPrecompressed !== undefined) {
    if (!Array.isArray(rawPrecompressed)) {
      errors.push(`${BUILD_INFO_FILENAME} precompressed field must be an array`);
      structuralValid = false;
    } else {
      for (let i = 0; i < rawPrecompressed.length; i += 1) {
        const itemRaw: unknown = rawPrecompressed[i];
        if (!isPlainRecord(itemRaw)) {
          errors.push(`${BUILD_INFO_FILENAME} precompressed[${i}] must be an object`);
          structuralValid = false;
          continue;
        }
        const sidecarPath = itemRaw['path'];
        const sourcePath = itemRaw['sourcePath'];
        const encoding = itemRaw['encoding'];
        const sidecarBytes = itemRaw['bytes'];
        const sidecarSha = itemRaw['sha256'];

        if (typeof sidecarPath !== 'string' || sidecarPath.length === 0) {
          errors.push(`${BUILD_INFO_FILENAME} precompressed[${i}] missing valid path string`);
          structuralValid = false;
          continue;
        }
        if (
          sidecarPath.includes('\\') ||
          sidecarPath.startsWith('/') ||
          /^[A-Za-z]:/.test(sidecarPath) ||
          /[\x00-\x1f\x7f]/.test(sidecarPath) ||
          sidecarPath.split('/').some((seg) => seg.length === 0 || seg === '.' || seg === '..')
        ) {
          errors.push(
            `${BUILD_INFO_FILENAME} contains unsafe precompressed path: "${sidecarPath}"`,
          );
          structuralValid = false;
          continue;
        }
        if (isReservedPackageMetadataFile(sidecarPath)) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed path collides with metadata file: "${sidecarPath}"`,
          );
          structuralValid = false;
          continue;
        }
        const sidecarFold = sidecarPath.toLowerCase();
        if (seenPaths.has(sidecarFold)) {
          errors.push(
            `${BUILD_INFO_FILENAME} contains duplicate/colliding precompressed path: "${sidecarPath}"`,
          );
          structuralValid = false;
          continue;
        }
        seenPaths.add(sidecarFold);

        if (encoding !== 'br' && encoding !== 'gzip') {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed[${i}] (${sidecarPath}) has invalid encoding "${String(encoding)}"`,
          );
          structuralValid = false;
          continue;
        }
        if (typeof sourcePath !== 'string' || !verifiedSourceMeta.has(sourcePath)) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed[${i}] (${sidecarPath}) references unknown sourcePath "${String(sourcePath)}"`,
          );
          structuralValid = false;
          continue;
        }
        const expectedSidecarPath = `${sourcePath}${sidecarSuffixForEncoding(encoding)}`;
        if (sidecarPath !== expectedSidecarPath) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed[${i}] path "${sidecarPath}" must match "${expectedSidecarPath}"`,
          );
          structuralValid = false;
          continue;
        }
        if (
          typeof sidecarBytes !== 'number' ||
          !Number.isSafeInteger(sidecarBytes) ||
          sidecarBytes < 0
        ) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed[${i}] (${sidecarPath}) has invalid bytes value`,
          );
          structuralValid = false;
          continue;
        }
        if (typeof sidecarSha !== 'string' || !/^[0-9a-f]{64}$/.test(sidecarSha)) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed[${i}] (${sidecarPath}) has invalid sha256 value`,
          );
          structuralValid = false;
          continue;
        }

        let compressedBytes: Uint8Array;
        let actualSidecarBytes: number;
        let actualSha: string;

        const cachedEntry = actualInventory !== null ? actualByExactPath.get(sidecarPath) : undefined;
        const cachedBuf = retainedSidecarBuffers?.get(sidecarPath);

        if (actualInventory !== null && cachedEntry === undefined) {
          const caseMatch = actualByLowerPath.get(sidecarFold);
          if (caseMatch !== undefined) {
            errors.push(
              `${BUILD_INFO_FILENAME} precompressed path case mismatch: listed "${sidecarPath}", actual "${caseMatch.relativePath}"`,
            );
          } else {
            errors.push(
              `${BUILD_INFO_FILENAME} references missing precompressed file: ${sidecarPath}`,
            );
          }
          continue;
        }

        if (cachedEntry !== undefined && cachedBuf !== undefined) {
          compressedBytes = cachedBuf;
          actualSidecarBytes = cachedEntry.bytes;
          actualSha = cachedEntry.sha256;
        } else {
          const targetPath = resolve(realPkgDir, sidecarPath);
          if (!isInsideStrict(realPkgDir, targetPath)) {
            errors.push(
              `${BUILD_INFO_FILENAME} precompressed path escapes package dir: ${sidecarPath}`,
            );
            continue;
          }
          let targetStat: ReturnType<typeof lstatSync>;
          try {
            targetStat = lstatSync(targetPath);
          } catch {
            errors.push(
              `${BUILD_INFO_FILENAME} references missing precompressed file: ${sidecarPath}`,
            );
            continue;
          }
          if (
            targetStat.isSymbolicLink() ||
            !targetStat.isFile() ||
            !isInsideStrict(realPkgDir, realpathSync(targetPath))
          ) {
            errors.push(
              `${BUILD_INFO_FILENAME} precompressed path is symlink or non-regular file: ${sidecarPath}`,
            );
            continue;
          }

          compressedBytes = readFileSync(targetPath);
          actualSidecarBytes = compressedBytes.byteLength;
          actualSha = createHash('sha256').update(compressedBytes).digest('hex');
        }

        if (actualSidecarBytes !== sidecarBytes) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed byte size mismatch on ${sidecarPath}: expected ${sidecarBytes}, got ${actualSidecarBytes}`,
          );
        }
        if (actualSha !== sidecarSha) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed SHA-256 mismatch on ${sidecarPath}: expected ${sidecarSha}, got ${actualSha}`,
          );
        }

        const sourceMeta = verifiedSourceMeta.get(sourcePath)!;
        const payloadCheck = verifyPrecompressedSidecarPayload({
          encoding,
          compressed: compressedBytes,
          expectedSourceSha256: sourceMeta.sha256,
          expectedSourceBytes: sourceMeta.bytes,
        });
        if (!payloadCheck.ok) {
          errors.push(
            `${BUILD_INFO_FILENAME} precompressed payload parity failed on ${sidecarPath}: ${payloadCheck.error ?? 'unknown error'}`,
          );
        }
        if (encoding === 'gzip' && actualSidecarBytes !== sourceMeta.gzipBytes) {
          errors.push(
            `${BUILD_INFO_FILENAME} gzip sidecar byte size mismatch on ${sidecarPath}: files[] gzipBytes=${sourceMeta.gzipBytes}, sidecar=${actualSidecarBytes}`,
          );
        }
        verifiedPrecompressedExact.add(sidecarPath);
      }
    }
  }

  if (structuralValid) {
    if (!seenExactPaths.has('index.html')) {
      errors.push(`${BUILD_INFO_FILENAME} files array is missing required "index.html"`);
    }
    if (actualInventory !== null) {
      for (let i = 0; i < actualInventory.length; i += 1) {
        const entry = actualInventory[i]!;
        if (isCanonicalPackageMetadataFile(entry.relativePath)) {
          continue;
        }
        if (
          !seenExactPaths.has(entry.relativePath) &&
          !verifiedPrecompressedExact.has(entry.relativePath)
        ) {
          errors.push(
            `${BUILD_INFO_FILENAME} omits dist artifact present in package directory: ${entry.relativePath}`,
          );
        }
      }
    }
    if (computedTotalBytes !== parsed['distTotalBytes']) {
      errors.push(
        `${BUILD_INFO_FILENAME} distTotalBytes mismatch: expected ${String(parsed['distTotalBytes'])}, got ${computedTotalBytes}`,
      );
    }
    if (computedTotalGzipBytes !== parsed['distTotalGzipBytes']) {
      errors.push(
        `${BUILD_INFO_FILENAME} distTotalGzipBytes mismatch: expected ${String(parsed['distTotalGzipBytes'])}, got ${computedTotalGzipBytes}`,
      );
    }
    const actualManifestSha = computeInventoryManifestSha256(verifiedInventory);
    if (actualManifestSha !== parsed['distManifestSha256']) {
      errors.push(
        `${BUILD_INFO_FILENAME} distManifestSha256 mismatch: expected ${String(parsed['distManifestSha256'])}, got ${actualManifestSha}`,
      );
    }
  }

  return structuralValid ? (parsed as unknown as BuildInfoDocument) : null;
}

export type OptionalZipSidecarStatResult =
  | { readonly kind: 'missing' }
  | { readonly kind: 'present'; readonly stat: ReturnType<typeof lstatSync> }
  | { readonly kind: 'error'; readonly message: string };

export function statOptionalZipSidecar(
  sidecarPath: string,
  statFn: (path: string) => ReturnType<typeof lstatSync> = lstatSync,
): OptionalZipSidecarStatResult {
  try {
    return { kind: 'present', stat: statFn(sidecarPath) };
  } catch (err) {
    const code = (err as { readonly code?: unknown } | null)?.code;
    if (code === 'ENOENT') {
      return { kind: 'missing' };
    }
    return {
      kind: 'error',
      message: `Failed to stat ZIP sidecar checksum ${sidecarPath}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function validateVerifyTargetPathSyntax(
  rawPath: string,
  label: 'dirPath' | 'zipPath',
): string {
  if (typeof rawPath !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(rawPath)) {
    throw new Error(`Invalid ${label}: path must not contain ASCII control characters`);
  }
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    throw new Error(
      `Invalid ${label}: expected a non-empty ${label === 'dirPath' ? 'directory' : 'ZIP archive'} path`,
    );
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${label}: Windows device prefix path is not allowed ("${trimmed}")`);
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${label}: Windows drive-relative path is not allowed ("${trimmed}")`);
  }
  return trimmed;
}

export async function verifyReleaseArtifact(
  options: VerifyReleaseArtifactOptions,
): Promise<ReleaseVerificationReport> {
  if (options.zipPath === undefined && options.dirPath === undefined) {
    throw new Error('Either zipPath or dirPath must be provided to verifyReleaseArtifact');
  }
  if (options.zipPath !== undefined && options.dirPath !== undefined) {
    throw new Error('Cannot specify both zipPath and dirPath');
  }
  const validatedDirPath =
    options.dirPath !== undefined
      ? validateVerifyTargetPathSyntax(options.dirPath, 'dirPath')
      : undefined;
  const validatedZipPath =
    options.zipPath !== undefined
      ? validateVerifyTargetPathSyntax(options.zipPath, 'zipPath')
      : undefined;
  const resolvedBaseDir =
    options.baseDir !== undefined ? assertSafeBaseDir(options.baseDir) : resolve(process.cwd());
  const validatedChromePath =
    options.chromePath !== undefined
      ? validateChromePath(options.chromePath, 'chromePath', resolvedBaseDir)
      : undefined;

  const sourceKind: 'zip' | 'dir' = validatedZipPath !== undefined ? 'zip' : 'dir';
  const sourceLabel: 'zipPath' | 'dirPath' = sourceKind === 'zip' ? 'zipPath' : 'dirPath';
  const rawSourcePath = validatedZipPath ?? validatedDirPath!;
  const sourcePath = resolve(resolvedBaseDir, rawSourcePath);
  const sourceHazard = inspectPathColonAndReservedDevice(
    rawSourcePath,
    sourcePath,
    resolvedBaseDir,
  );
  if (sourceHazard !== null) {
    throw new Error(
      `Invalid ${sourceLabel}: contains forbidden colon/ADS or Windows reserved device segment (${sourceHazard})`,
    );
  }

  const subpath = normalizeVerifySubpath(options.subpath ?? DEFAULT_VERIFY_SUBPATH);
  const port = options.port ?? DEFAULT_VERIFY_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`Invalid port=${String(port)}: expected integer in [0, 65535]`);
  }
  const skipBrowser = options.skipBrowser ?? false;
  const skipMobile = options.skipMobile ?? false;
  const rawMaxMobileWebglPrograms = options.maxMobileWebglPrograms;
  if (
    rawMaxMobileWebglPrograms !== undefined &&
    (!Number.isSafeInteger(rawMaxMobileWebglPrograms) || rawMaxMobileWebglPrograms < 0)
  ) {
    throw new Error(
      `Invalid maxMobileWebglPrograms=${String(rawMaxMobileWebglPrograms)}: expected non-negative safe integer`,
    );
  }
  if (skipMobile && rawMaxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot combine skipMobile with maxMobileWebglPrograms');
  }
  if (skipBrowser && rawMaxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot combine skipBrowser with maxMobileWebglPrograms');
  }
  const maxMobileWebglPrograms =
    rawMaxMobileWebglPrograms === undefined
      ? DEFAULT_VERIFY_MAX_MOBILE_WEBGL_PROGRAMS
      : rawMaxMobileWebglPrograms === 0
        ? 0
        : rawMaxMobileWebglPrograms;
  const timeoutMs = options.browserTimeoutMs ?? 20_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`Invalid browserTimeoutMs=${String(timeoutMs)}: expected positive number`);
  }

  const errors: string[] = [];
  let zipSha256Verified: boolean | null = null;
  let tempExtractDir: string | null = null;
  let extractTempRoot: string | null = null;
  let checksumsOk = false;
  let verifiedFileCount = 0;
  let htmlAuditErrors: readonly string[] = [];
  let buildInfo: BuildInfoDocument | null = null;
  const browserRoutes: BrowserRouteCheckResult[] = [];

  try {
    let targetDir: string | null = null;
    if (sourceKind === 'zip') {
      let zipStat: ReturnType<typeof lstatSync> | null = null;
      try {
        zipStat = lstatSync(sourcePath);
      } catch {
        zipStat = null;
      }
      if (zipStat === null) {
        errors.push(`Release ZIP archive not found: ${sourcePath}`);
      } else if (zipStat.isSymbolicLink()) {
        errors.push(`Refusing symbolic link as release ZIP archive: ${sourcePath}`);
      } else if (!zipStat.isFile()) {
        errors.push(`Release ZIP archive not found: ${sourcePath}`);
      } else {
        let zipData: Uint8Array | null = null;
        try {
          zipData = readFileSync(sourcePath);
        } catch (err) {
          errors.push(
            `Failed to read release ZIP archive ${sourcePath}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }

        if (zipData !== null) {
          const sidecarPath = `${sourcePath}.sha256`;
          const sidecarProbe = statOptionalZipSidecar(sidecarPath);
          if (sidecarProbe.kind === 'error') {
            zipSha256Verified = false;
            errors.push(sidecarProbe.message);
          } else if (sidecarProbe.kind === 'present') {
            const sidecarStat = sidecarProbe.stat;
            if (sidecarStat.isSymbolicLink() || !sidecarStat.isFile()) {
              zipSha256Verified = false;
              errors.push(`Refusing symlink or non-regular ZIP sidecar checksum: ${sidecarPath}`);
            } else {
              let sidecarText: string | null = null;
              try {
                sidecarText = readFileSync(sidecarPath, 'utf8').trim();
              } catch (err) {
                zipSha256Verified = false;
                errors.push(
                  `Failed to read ZIP sidecar checksum ${sidecarPath}: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
              if (sidecarText !== null) {
                const match = /^([0-9a-fA-F]{64})  (.+)$/.exec(sidecarText);
                if (match === null || match[1] === undefined || match[2] === undefined) {
                  zipSha256Verified = false;
                  errors.push(`Invalid ZIP sidecar checksum format: ${sidecarPath}`);
                } else {
                  const listedFileName = match[2].trim();
                  const expectedFileName = basename(sourcePath);
                  const actualZipSha = createHash('sha256').update(zipData).digest('hex');
                  if (listedFileName !== expectedFileName) {
                    zipSha256Verified = false;
                    errors.push(
                      `ZIP sidecar filename mismatch in ${basename(sidecarPath)}: expected "${expectedFileName}", got "${listedFileName}"`,
                    );
                  } else if (actualZipSha !== match[1].toLowerCase()) {
                    zipSha256Verified = false;
                    errors.push(
                      `ZIP SHA-256 mismatch against ${basename(sidecarPath)}: expected ${match[1]}, got ${actualZipSha}`,
                    );
                  } else {
                    zipSha256Verified = true;
                  }
                }
              }
            }
          }

          try {
            extractTempRoot = resolve(tmpdir());
            tempExtractDir = mkdtempSync(join(extractTempRoot, 'ashtide-rel-extract-'));
            extractZipSafe(zipData, tempExtractDir, { baseDir: extractTempRoot });
            targetDir = tempExtractDir;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            errors.push(`ZIP extraction failed: ${message}`);
          }
        }
      }
    } else {
      let dirStat: ReturnType<typeof lstatSync> | null = null;
      try {
        dirStat = lstatSync(sourcePath);
      } catch {
        dirStat = null;
      }
      if (dirStat === null) {
        errors.push(`Release package directory not found: ${sourcePath}`);
      } else if (dirStat.isSymbolicLink()) {
        errors.push(`Refusing symbolic link as release package directory: ${sourcePath}`);
      } else if (!dirStat.isDirectory()) {
        errors.push(`Release package directory not found: ${sourcePath}`);
      } else {
        targetDir = sourcePath;
      }
    }

    if (targetDir !== null) {
      const checksumTargetDir = tempExtractDir !== null ? targetDir : validatedDirPath!;
      const checksumBaseDir = resolveVerifyChecksumBaseDir(
        tempExtractDir,
        resolvedBaseDir,
        extractTempRoot ?? undefined,
      );
      const {
        result: checksumResult,
        actualFiles,
        fileContents: retainedSidecarBuffers,
      } = verifyDirectoryChecksumsWithInventory(
        checksumTargetDir,
        CHECKSUMS_FILENAME,
        {
          retainFilter: (rel) => /\.(?:br|gz)$/i.test(rel),
        },
        checksumBaseDir,
      );
      checksumsOk = checksumResult.ok;
      verifiedFileCount = checksumResult.verifiedCount;
      if (!checksumResult.ok) {
        for (let i = 0; i < checksumResult.errors.length; i += 1) {
          errors.push(`Checksum: ${checksumResult.errors[i]!}`);
        }
      }

      buildInfo = validateBuildInfoAgainstDir(
        targetDir,
        errors,
        actualFiles,
        retainedSidecarBuffers,
      );
      htmlAuditErrors = auditBuiltHtml(targetDir);
      for (let i = 0; i < htmlAuditErrors.length; i += 1) {
        errors.push(`HTML audit: ${htmlAuditErrors[i]!}`);
      }
      if (buildInfo !== null) {
        const htmlIdentityErrors = validateHtmlIdentityMeta(targetDir, {
          versionTag: buildInfo.versionTag,
          shortSha: buildInfo.git.shortSha,
          buildDateIso: buildInfo.buildDateIso,
        });
        for (let i = 0; i < htmlIdentityErrors.length; i += 1) {
          errors.push(`HTML identity: ${htmlIdentityErrors[i]!}`);
        }
      }

      if (!skipBrowser) {
        let chromeExecutable: string | null = null;
        try {
          chromeExecutable = resolveChromeExecutable(validatedChromePath, resolvedBaseDir);
        } catch (err) {
          errors.push(`Browser setup failed: ${err instanceof Error ? err.message : String(err)}`);
        }

        if (chromeExecutable !== null) {
          let server: StaticReleaseServerHandle | null = null;
          try {
            const hasPrecompressedSidecars = (buildInfo?.precompressed?.length ?? 0) > 0;
            server = await startStaticReleaseServer(
              targetDir,
              port,
              subpath,
              hasPrecompressedSidecars
                ? { enableBrotli: true, enableGzip: true }
                : {},
            );
          } catch (err) {
            errors.push(
              `Static verification server failed on port ${port}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }

          if (server !== null) {
            try {
              const origin = new URL(`http://127.0.0.1:${server.port}`).origin;
              const rootUrl = `${origin}/?seed=20261207`;
              const subpathUrl = `${origin}${subpath}?seed=20261207`;

              try {
                const rootRoute = await runSingleBrowserRouteCheck({
                  label: 'root',
                  url: rootUrl,
                  expectedAssetPrefix: `${origin}/assets/`,
                  chromeExecutable,
                  buildInfo,
                  timeoutMs,
                });
                browserRoutes.push(rootRoute);
                for (let i = 0; i < rootRoute.errors.length; i += 1) {
                  errors.push(`Browser (${rootRoute.label}): ${rootRoute.errors[i]!}`);
                }
              } catch (err) {
                errors.push(
                  `Browser (root): ${err instanceof Error ? err.message : String(err)}`,
                );
              }

              try {
                const subRoute = await runSingleBrowserRouteCheck({
                  label: 'subpath',
                  url: subpathUrl,
                  expectedAssetPrefix: `${origin}${subpath}assets/`,
                  expectedRoutePrefix: `${origin}${subpath}`,
                  chromeExecutable,
                  buildInfo,
                  timeoutMs,
                });
                browserRoutes.push(subRoute);
                for (let i = 0; i < subRoute.errors.length; i += 1) {
                  errors.push(`Browser (${subRoute.label}): ${subRoute.errors[i]!}`);
                }
              } catch (err) {
                errors.push(
                  `Browser (subpath): ${err instanceof Error ? err.message : String(err)}`,
                );
              }

              if (!skipMobile) {
                try {
                  const mobileRoute = await runSingleBrowserRouteCheck({
                    label: 'mobile-subpath',
                    url: subpathUrl,
                    expectedAssetPrefix: `${origin}${subpath}assets/`,
                    expectedRoutePrefix: `${origin}${subpath}`,
                    mobile: true,
                    maxWebglPrograms: maxMobileWebglPrograms,
                    chromeExecutable,
                    buildInfo,
                    timeoutMs,
                  });
                  browserRoutes.push(mobileRoute);
                  for (let i = 0; i < mobileRoute.errors.length; i += 1) {
                    errors.push(`Browser (${mobileRoute.label}): ${mobileRoute.errors[i]!}`);
                  }
                } catch (err) {
                  errors.push(
                    `Browser (mobile-subpath): ${err instanceof Error ? err.message : String(err)}`,
                  );
                }
              }
            } finally {
              await server.close();
            }
          }
        }
      }
    }

    return {
      ok: errors.length === 0,
      sourceKind,
      sourcePath,
      zipSha256Verified,
      checksumsOk,
      verifiedFileCount,
      htmlAuditErrors,
      buildInfo,
      browserSkipped: skipBrowser,
      browserRoutes,
      errors,
    };
  } finally {
    if (tempExtractDir !== null) {
      try {
        rmSync(tempExtractDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      } catch {
        // Best-effort temp extract dir cleanup so cleanup errors cannot mask primary report/errors
      }
    }
  }
}

export function findLatestReleaseZip(releaseDir: string): string | null {
  const resolved = resolve(releaseDir);
  let dirStat: ReturnType<typeof lstatSync>;
  try {
    dirStat = lstatSync(resolved);
  } catch (err) {
    const code = (err as { readonly code?: unknown } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return null;
    }
    throw err;
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return null;
  }
  const zips = readdirSync(resolved)
    .filter((name) => name.endsWith('-playable.zip'))
    .map((name) => {
      const fullPath = join(resolved, name);
      const st = lstatSync(fullPath);
      return { name, fullPath, isFile: !st.isSymbolicLink() && st.isFile(), mtimeMs: st.mtimeMs };
    })
    .filter((entry) => entry.isFile)
    .sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : compareCodePoint(b.name, a.name)));

  return zips[0]?.fullPath ?? null;
}

export function formatVerifyReport(report: ReleaseVerificationReport): string {
  const lines: string[] = [];
  lines.push(`[Ashtide Release Verify] ${report.ok ? 'PASS' : 'FAIL'} (${report.sourceKind})`);
  lines.push(`  source:    ${report.sourcePath}`);
  if (report.buildInfo !== null) {
    lines.push(
      `  version:   ${report.buildInfo.versionTag} (commit=${report.buildInfo.git.shortSha}, epoch=${report.buildInfo.buildDateIso})`,
    );
  }
  if (report.zipSha256Verified !== null) {
    lines.push(`  zipSha256: ${report.zipSha256Verified ? 'MATCH' : 'MISMATCH'}`);
  }
  lines.push(
    `  checksums: ${report.checksumsOk ? 'PASS' : 'FAIL'} (${report.verifiedFileCount} files verified)`,
  );
  lines.push(`  htmlAudit: ${report.htmlAuditErrors.length === 0 ? 'PASS' : 'FAIL'}`);
  if (report.browserSkipped) {
    lines.push('  browser:   SKIPPED');
  } else {
    for (let i = 0; i < report.browserRoutes.length; i += 1) {
      const route = report.browserRoutes[i]!;
      const glInfo =
        route.webglShaders !== undefined && route.webglPrograms !== undefined
          ? ` gl=${route.webglShaders}/${route.webglPrograms}`
          : '';
      lines.push(
        `  browser[${route.label}]: ${route.ok ? 'PASS' : 'FAIL'} url=${route.url} canvas=${route.canvasWidth}x${route.canvasHeight} bootDismissed=${String(route.bootShellDismissed)} jsPrefixOk=${String(route.jsLoadedFromExpectedPrefix)} frozenBuild=${String(route.runtimeBuildFrozen)}${glInfo} errs=${route.consoleErrors.length}/${route.pageErrors.length}/${route.failedRequests.length}`,
      );
    }
  }
  if (report.errors.length > 0) {
    lines.push(`  errors (${report.errors.length}):`);
    for (let i = 0; i < report.errors.length; i += 1) {
      lines.push(`    ! ${report.errors[i]!}`);
    }
  }
  return lines.join('\n');
}

export function formatVerifyCliUsage(): string {
  return [
    'Ashtide Playable Release Archive Verifier',
    '',
    'Usage:',
    '  node tools/release/verify.ts [options]',
    '',
    'Options:',
    '  --zip=<path>          Path to playable .zip archive (default: auto-detect in release/)',
    '  --dir=<path>          Path to unpacked playable package directory',
    `  --port=<N>            Local HTTP server port for Chrome verification (default: ${DEFAULT_VERIFY_PORT})`,
    `  --subpath=<path>      Subpath route to verify (default: ${DEFAULT_VERIFY_SUBPATH})`,
    '  --chrome-path=<path>              Explicit Chrome/Edge executable path',
    '  --skip-browser                    Only verify ZIP extraction, CHECKSUMS.sha256, build-info.json & HTML audit',
    '  --skip-mobile                     Skip the Android Pixel 7 mobile subpath & WebGL program cap check',
    `  --max-mobile-webgl-programs=<N>   Fail-closed ceiling on mobile cold-boot WebGL programs (default: ${DEFAULT_VERIFY_MAX_MOBILE_WEBGL_PROGRAMS})`,
    '  --json                            Emit structured JSON report to stdout',
    '  --help, -h                        Show this message',
  ].join('\n');
}

export function parseVerifyCliArgs(
  argv: readonly string[],
  baseDir?: string,
): ParsedVerifyCliArgs {
  let help = false;
  let json = false;
  let skipBrowser = false;
  let skipMobile = false;
  let maxMobileWebglPrograms: number | undefined;
  let zipPath: string | undefined;
  let dirPath: string | undefined;
  let port = DEFAULT_VERIFY_PORT;
  let subpath = DEFAULT_VERIFY_SUBPATH;
  let chromePath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--skip-browser') {
      skipBrowser = true;
      continue;
    }
    if (arg === '--skip-mobile') {
      skipMobile = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const rawValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = (): string => {
      if (rawValue === undefined) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (ASCII_CONTROL_CHAR_REGEX.test(rawValue)) {
        throw new Error(
          `Invalid value for flag ${flag}: must not contain ASCII control characters`,
        );
      }
      const trimmed = rawValue.trim();
      if (trimmed.length === 0) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (eqIdx < 0) {
        if (trimmed.startsWith('--') || trimmed === '-h') {
          throw new Error(`Missing value for flag ${flag} (got next flag "${trimmed}")`);
        }
        i += 1;
      }
      return trimmed;
    };

    switch (flag) {
      case '--zip':
        zipPath = validateVerifyTargetPathSyntax(consumeValue(), 'zipPath');
        break;
      case '--dir':
        dirPath = validateVerifyTargetPathSyntax(consumeValue(), 'dirPath');
        break;
      case '--port': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(`Invalid --port="${val}": expected integer in [1, 65535]`);
        }
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
          throw new Error(`Invalid --port="${val}": expected integer in [1, 65535]`);
        }
        port = parsed;
        break;
      }
      case '--subpath':
        subpath = normalizeVerifySubpath(consumeValue());
        break;
      case '--chrome-path':
        chromePath = validateChromePath(consumeValue(), 'chromePath', baseDir);
        break;
      case '--max-mobile-webgl-programs': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(
            `Invalid --max-mobile-webgl-programs="${val}": expected non-negative safe integer`,
          );
        }
        const parsed = Number(val);
        if (!Number.isSafeInteger(parsed) || parsed < 0) {
          throw new Error(
            `Invalid --max-mobile-webgl-programs="${val}": expected non-negative safe integer`,
          );
        }
        maxMobileWebglPrograms = parsed;
        break;
      }
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (zipPath !== undefined && dirPath !== undefined) {
    throw new Error('Cannot combine --zip and --dir');
  }
  if (skipMobile && maxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot combine --skip-mobile with --max-mobile-webgl-programs');
  }
  if (skipBrowser && maxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot combine --skip-browser with --max-mobile-webgl-programs');
  }

  return {
    help,
    json,
    skipBrowser,
    skipMobile,
    port,
    subpath,
    ...(maxMobileWebglPrograms !== undefined ? { maxMobileWebglPrograms } : {}),
    ...(zipPath !== undefined ? { zipPath } : {}),
    ...(dirPath !== undefined ? { dirPath } : {}),
    ...(chromePath !== undefined ? { chromePath } : {}),
  };
}

export async function runVerifyCli(
  argv: readonly string[],
  projectRoot = process.cwd(),
): Promise<number> {
  const wantsJson = argv.includes('--json');
  let parseBaseDir: string | undefined;
  try {
    parseBaseDir = assertSafeBaseDir(projectRoot);
  } catch {
    parseBaseDir = undefined;
  }
  let args: ParsedVerifyCliArgs;
  try {
    args = parseVerifyCliArgs(argv, parseBaseDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (wantsJson) {
      console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
      return 1;
    }
    throw err;
  }
  if (args.help) {
    console.log(formatVerifyCliUsage());
    return 0;
  }

  let resolvedRoot: string;
  try {
    resolvedRoot = assertSafeBaseDir(projectRoot);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (args.json) {
      console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
      return 1;
    }
    throw err;
  }
  let resolvedZipPath = args.zipPath;
  if (resolvedZipPath === undefined && args.dirPath === undefined) {
    let discovered: string | null;
    try {
      discovered = findLatestReleaseZip(join(resolvedRoot, 'release'));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (args.json) {
        console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
        return 1;
      }
      throw err;
    }
    if (discovered === null) {
      const message = `No playable .zip archive found in ${join(resolvedRoot, 'release')}. Run "npm run release" first or pass --zip=<path>.`;
      if (args.json) {
        console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
        return 1;
      }
      throw new Error(message);
    }
    resolvedZipPath = discovered;
  }

  let report: ReleaseVerificationReport;
  try {
    report = await verifyReleaseArtifact({
      ...(resolvedZipPath !== undefined ? { zipPath: resolvedZipPath } : {}),
      ...(args.dirPath !== undefined ? { dirPath: args.dirPath } : {}),
      baseDir: resolvedRoot,
      port: args.port,
      subpath: args.subpath,
      skipBrowser: args.skipBrowser,
      skipMobile: args.skipMobile,
      ...(args.maxMobileWebglPrograms !== undefined
        ? { maxMobileWebglPrograms: args.maxMobileWebglPrograms }
        : {}),
      ...(args.chromePath !== undefined
        ? { chromePath: resolve(resolvedRoot, args.chromePath) }
        : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (args.json) {
      console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
      return 1;
    }
    throw err;
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const formatted = formatVerifyReport(report);
    if (report.ok) {
      console.log(formatted);
    } else {
      console.error(formatted);
    }
  }

  return report.ok ? 0 : 1;
}

function isExecutedDirectly(metaUrl: string): boolean {
  const entryArg = process.argv[1];
  if (entryArg === undefined) {
    return false;
  }
  const modulePath = resolve(fileURLToPath(metaUrl));
  const invokedPath = resolve(entryArg);
  if (process.platform === 'win32') {
    return modulePath.toLowerCase() === invokedPath.toLowerCase();
  }
  return modulePath === invokedPath;
}

if (isExecutedDirectly(import.meta.url)) {
  const cliArgv = process.argv.slice(2);
  runVerifyCli(cliArgv)
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      if (cliArgv.includes('--json')) {
        console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
      } else {
        console.error(err instanceof Error ? (err.stack ?? message) : message);
      }
      process.exitCode = 1;
    });
}
