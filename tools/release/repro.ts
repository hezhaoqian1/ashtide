/// <reference path="./node-env.d.ts" />
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { decodeBasicHtmlEntities, isAsciiWhitespace, scanHtmlDocument } from './html-scanner.ts';
import {
  assertSafeBaseDir,
  dirnameForPathPlatform,
  inspectPathColonAndReservedDevice,
  relativeForPathPlatform,
  resolveForPathPlatform,
  WINDOWS_DEVICE_PREFIX_REGEX,
  WINDOWS_DRIVE_RELATIVE_REGEX,
} from './path-safety.ts';
import { resolveBuildIdentity, type BuildIdentity } from './version.ts';

const DEFAULT_BUILD_TIMEOUT_MS = 120_000;
const MAX_SPAWN_BUFFER_BYTES = 16 * 1024 * 1024;
const EXTERNAL_OR_FRAGMENT_REF_REGEX = /^(?:data:|https?:|mailto:|javascript:|blob:|\/\/|#)/i;
const PROTECTED_REPO_DIRS = new Set([
  '.git',
  'node_modules',
  'src',
  'tests',
  'tools',
  'types',
  'docs',
]);
const ASSET_LINK_REL_TOKENS = new Set([
  'stylesheet',
  'modulepreload',
  'preload',
  'icon',
  'manifest',
]);

export interface ArtifactEntry {
  readonly relativePath: string;
  readonly bytes: number;
  readonly gzipBytes: number;
  readonly sha256: string;
}

export interface ArtifactSizeDrift {
  readonly relativePath: string;
  readonly firstBytes: number;
  readonly secondBytes: number;
}

export interface ArtifactHashDrift {
  readonly relativePath: string;
  readonly firstSha256: string;
  readonly secondSha256: string;
  readonly firstBytes: number;
  readonly secondBytes: number;
}

export interface ReproDiffResult {
  readonly identical: boolean;
  readonly onlyInFirst: readonly string[];
  readonly onlyInSecond: readonly string[];
  readonly hashMismatches: readonly ArtifactHashDrift[];
  readonly sizeMismatches: readonly ArtifactSizeDrift[];
}

export interface CleanBuildOptions {
  readonly outDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
  readonly runIndex?: number;
  readonly reuseGzipFrom?: ReadonlyMap<string, number>;
  readonly onGzipBuffer?: (relativePath: string, sha256: string, gzipData: Uint8Array) => void;
}

export interface CleanBuildResult {
  readonly runIndex: number;
  readonly outDir: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly inventory: readonly ArtifactEntry[];
  readonly htmlAuditErrors: readonly string[];
  readonly totalBytes: number;
  readonly totalGzipBytes: number;
  readonly manifestSha256: string;
}

export interface VerifyReproducibleBuildOptions {
  readonly runs?: number;
  readonly outDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
  readonly onGzipBuffer?: (relativePath: string, sha256: string, gzipData: Uint8Array) => void;
}

export interface ReproVerificationReport {
  readonly ok: boolean;
  readonly projectRoot: string;
  readonly outDir: string;
  readonly runs: number;
  readonly identity: BuildIdentity;
  readonly builds: readonly CleanBuildResult[];
  readonly diffs: readonly ReproDiffResult[];
  readonly errors: readonly string[];
}

export interface ParsedReproCliArgs {
  readonly help: boolean;
  readonly json: boolean;
  readonly single: boolean;
  readonly runs: number;
  readonly outDir?: string;
}

export function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPathInsideDir(
  parentDir: string,
  candidatePath: string,
  platform: string = process.platform,
): boolean {
  const rel = relativeForPathPlatform(platform, parentDir, candidatePath);
  if (rel.length === 0 || rel === '..') {
    return false;
  }
  if (
    rel.startsWith('../') ||
    rel.startsWith('..\\') ||
    rel.startsWith('/') ||
    rel.startsWith('\\\\') ||
    /^[A-Za-z]:[\\/]/.test(rel) ||
    isAbsolute(rel)
  ) {
    return false;
  }
  return true;
}

function isSameOrAncestorPath(ancestor: string, target: string): boolean {
  const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  const a = norm(resolve(ancestor));
  const t = norm(resolve(target));
  if (a === t) {
    return true;
  }
  const rel = relative(a, t);
  return (
    rel.length > 0 &&
    rel !== '..' &&
    !rel.startsWith('../') &&
    !rel.startsWith('..\\') &&
    !isAbsolute(rel)
  );
}

function mergeProcessEnv(
  envOverride?: Readonly<Record<string, string | undefined>>,
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  if (envOverride === undefined) {
    return merged;
  }

  const isWindows = process.platform === 'win32';
  for (const [key, value] of Object.entries(envOverride)) {
    if (isWindows) {
      const upper = key.toUpperCase();
      for (const existingKey of Object.keys(merged)) {
        if (existingKey.toUpperCase() === upper) {
          delete merged[existingKey];
        }
      }
    }
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

export function computeInventoryManifestSha256(inventory: readonly ArtifactEntry[]): string {
  const hash = createHash('sha256');
  const sorted = [...inventory].sort((a, b) => compareCodePoint(a.relativePath, b.relativePath));
  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i]!;
    hash.update(`${entry.relativePath}\t${entry.bytes}\t${entry.sha256}\n`, 'utf8');
  }
  return hash.digest('hex');
}

export interface CollectDirectoryInventoryOptions {
  readonly computeGzip?: boolean;
  readonly reuseGzipFrom?: ReadonlyMap<string, number>;
  readonly onFileContent?: (relativePath: string, content: Uint8Array) => void;
  readonly onGzipBuffer?: (relativePath: string, sha256: string, gzipData: Uint8Array) => void;
  readonly onUnsupportedEntry?: (relativePath: string, kind: 'symlink' | 'special') => void;
}

export function buildGzipCacheKey(relativePath: string, sha256: string): string {
  return `${relativePath}\0${sha256}`;
}

export function buildGzipCacheFromInventory(
  inventory: readonly ArtifactEntry[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < inventory.length; i += 1) {
    const entry = inventory[i]!;
    if (entry.gzipBytes > 0) {
      map.set(buildGzipCacheKey(entry.relativePath, entry.sha256), entry.gzipBytes);
    }
  }
  return map;
}

export function collectDirectoryInventory(
  dir: string,
  options: CollectDirectoryInventoryOptions = {},
): readonly ArtifactEntry[] {
  const resolvedDir = resolve(dir);
  if (!existsSync(resolvedDir)) {
    throw new Error(`Inventory directory does not exist: ${resolvedDir}`);
  }
  const rootStat = statSync(resolvedDir);
  if (!rootStat.isDirectory()) {
    throw new Error(`Inventory path is not a directory: ${resolvedDir}`);
  }

  const computeGzip = options.computeGzip ?? true;
  const reuseGzipFrom = options.reuseGzipFrom;
  const entries: ArtifactEntry[] = [];

  const walk = (currentDir: string): void => {
    const names = readdirSync(currentDir).sort(compareCodePoint);
    for (let i = 0; i < names.length; i += 1) {
      const name = names[i]!;
      const fullPath = join(currentDir, name);
      const stat = lstatSync(fullPath);
      const relativePath = relative(resolvedDir, fullPath).replace(/\\/g, '/');
      if (stat.isSymbolicLink()) {
        options.onUnsupportedEntry?.(relativePath, 'symlink');
        continue;
      }
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const content = readFileSync(fullPath);
        const sha256 = createHash('sha256').update(content).digest('hex');
        let gzipBytes = 0;
        if (computeGzip) {
          const cachedGzip = reuseGzipFrom?.get(buildGzipCacheKey(relativePath, sha256));
          if (cachedGzip !== undefined) {
            gzipBytes = cachedGzip;
          } else {
            const gzipData = gzipSync(content, { level: 9 });
            gzipBytes = gzipData.byteLength;
            options.onGzipBuffer?.(relativePath, sha256, gzipData);
          }
        }
        options.onFileContent?.(relativePath, content);
        entries.push({
          relativePath,
          bytes: content.byteLength,
          gzipBytes,
          sha256,
        });
      } else {
        options.onUnsupportedEntry?.(relativePath, 'special');
      }
    }
  };

  walk(resolvedDir);
  entries.sort((a, b) => compareCodePoint(a.relativePath, b.relativePath));
  return entries;
}

export function parseSrcsetUrls(rawSrcset: string): readonly string[] {
  const urls: string[] = [];
  const len = rawSrcset.length;
  let i = 0;

  while (i < len) {
    while (i < len && (isAsciiWhitespace(rawSrcset[i]!) || rawSrcset[i] === ',')) {
      i += 1;
    }
    if (i >= len) {
      break;
    }

    const urlStart = i;
    while (i < len && !isAsciiWhitespace(rawSrcset[i]!)) {
      i += 1;
    }
    let url = rawSrcset.slice(urlStart, i);
    let candidateEnded = false;
    if (url.endsWith(',')) {
      while (url.endsWith(',')) {
        url = url.slice(0, -1);
      }
      candidateEnded = true;
    }
    if (url.length > 0) {
      urls.push(url);
    }

    if (!candidateEnded) {
      let inParens = false;
      while (i < len) {
        const ch = rawSrcset[i]!;
        if (inParens) {
          if (ch === ')') {
            inParens = false;
          }
        } else if (ch === '(') {
          inParens = true;
        } else if (ch === ',') {
          i += 1;
          break;
        }
        i += 1;
      }
    }
  }

  return urls;
}

type DistDirEntriesCache = Map<string, ReadonlySet<string>>;

function readDistDirEntries(dirPath: string, cache: DistDirEntriesCache): ReadonlySet<string> | null {
  const cached = cache.get(dirPath);
  if (cached !== undefined) {
    return cached;
  }
  try {
    const entries = new Set<string>(readdirSync(dirPath));
    cache.set(dirPath, entries);
    return entries;
  } catch {
    return null;
  }
}

type ExactDistFileCheck =
  | { readonly ok: true; readonly realPath: string }
  | {
      readonly ok: false;
      readonly reason:
        | 'missing'
        | 'case-mismatch'
        | 'symlink'
        | 'symlink-escape'
        | 'not-file'
        | 'escape';
    };

function verifyExactDistFile(
  resolvedDist: string,
  realDist: string,
  targetPath: string,
  cache: DistDirEntriesCache,
): ExactDistFileCheck {
  if (!isPathInsideDir(resolvedDist, targetPath)) {
    return { ok: false, reason: 'escape' };
  }
  const rel = relative(resolvedDist, targetPath);
  const segments = rel.split(/[\\/]+/).filter((seg) => seg.length > 0);
  if (segments.length === 0) {
    return { ok: false, reason: 'not-file' };
  }

  let curDir = realDist;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const entries = readDistDirEntries(curDir, cache);
    if (entries === null) {
      return { ok: false, reason: 'missing' };
    }
    const curPath = join(curDir, seg);
    if (!entries.has(seg)) {
      try {
        lstatSync(curPath);
        return { ok: false, reason: 'case-mismatch' };
      } catch {
        return { ok: false, reason: 'missing' };
      }
    }
    let st: ReturnType<typeof lstatSync>;
    try {
      st = lstatSync(curPath);
    } catch {
      return { ok: false, reason: 'missing' };
    }
    if (st.isSymbolicLink()) {
      try {
        if (!isPathInsideDir(realDist, realpathSync(curPath))) {
          return { ok: false, reason: 'symlink-escape' };
        }
      } catch {
        // Broken symlink still rejected below as 'symlink'
      }
      return { ok: false, reason: 'symlink' };
    }
    const isLeaf = i === segments.length - 1;
    if (isLeaf) {
      if (!st.isFile()) {
        return { ok: false, reason: 'not-file' };
      }
    } else if (!st.isDirectory()) {
      return { ok: false, reason: 'missing' };
    }
    curDir = curPath;
  }

  let realTarget: string;
  try {
    realTarget = realpathSync(curDir);
  } catch {
    return { ok: false, reason: 'missing' };
  }
  if (!isPathInsideDir(realDist, realTarget)) {
    return { ok: false, reason: 'escape' };
  }
  return { ok: true, realPath: realTarget };
}

function verifyRelativeDistFile(
  rawRef: string,
  resolvedDist: string,
  realDist: string,
  dirCache: DistDirEntriesCache,
  errors: string[],
): void {
  const withoutQueryOrHash = rawRef.split(/[?#]/, 1)[0] ?? '';
  if (withoutQueryOrHash.length === 0) {
    errors.push(`Empty asset path in reference: "${rawRef}"`);
    return;
  }

  let decodedRef = withoutQueryOrHash;
  try {
    decodedRef = decodeURIComponent(withoutQueryOrHash);
  } catch {
    decodedRef = withoutQueryOrHash;
  }

  if (decodedRef.includes('\\') || decodedRef.includes('\0') || decodedRef.includes(':')) {
    errors.push(`Forbidden non-portable path separator in asset reference: "${rawRef}"`);
    return;
  }

  const targetPath = resolve(resolvedDist, decodedRef);
  const check = verifyExactDistFile(resolvedDist, realDist, targetPath, dirCache);
  if (check.ok) {
    return;
  }
  switch (check.reason) {
    case 'escape':
      errors.push(`Referenced asset escapes dist directory: "${rawRef}"`);
      break;
    case 'symlink-escape':
      errors.push(`Referenced asset escapes dist directory via symlink: "${rawRef}"`);
      break;
    case 'symlink':
      errors.push(`Forbidden symlink asset reference in dist: "${rawRef}"`);
      break;
    case 'not-file':
      errors.push(`Referenced asset is not a regular file in dist: "${rawRef}"`);
      break;
    case 'case-mismatch':
      errors.push(
        `Case mismatch on referenced asset in dist (breaks case-sensitive hosts): "${rawRef}"`,
      );
      break;
    case 'missing':
      errors.push(`Referenced asset does not exist in dist: "${rawRef}"`);
      break;
  }
}

function auditHtmlAttributeUrl(
  tagName: string,
  attrName: string,
  rawUrl: string,
  attrs: ReadonlyMap<string, string>,
  resolvedDist: string,
  realDist: string,
  dirCache: DistDirEntriesCache,
  errors: string[],
): void {
  const rawRef = rawUrl.trim();

  if (rawRef.startsWith('/assets/') || rawRef.startsWith('/src/')) {
    errors.push(
      `Forbidden absolute asset/source reference in <${tagName} ${attrName}="${rawRef}"> (breaks subpath portability)`,
    );
    return;
  }
  if (rawRef.startsWith('/') && !rawRef.startsWith('//')) {
    errors.push(
      `Forbidden root-absolute reference in <${tagName} ${attrName}="${rawRef}"> (breaks subpath portability)`,
    );
    return;
  }

  const isAssetTag =
    attrName === 'poster' ||
    attrName === 'srcset' ||
    (attrName === 'src' &&
      (tagName === 'script' ||
        tagName === 'img' ||
        tagName === 'source' ||
        tagName === 'video' ||
        tagName === 'audio' ||
        tagName === 'iframe' ||
        tagName === 'embed')) ||
    (tagName === 'link' && attrName === 'href') ||
    ((attrName === 'xlink:href' || attrName === 'href') &&
      (tagName === 'script' || tagName === 'image' || tagName === 'use' || tagName === 'feimage')) ||
    (tagName === 'object' && attrName === 'data');
  const isRelativeAssetsPath =
    rawRef.startsWith('./assets/') ||
    rawRef.startsWith('assets/') ||
    rawRef.startsWith('.\\assets\\') ||
    rawRef.startsWith('assets\\');

  if (rawRef.length === 0) {
    if (tagName === 'script' && attrName === 'src') {
      errors.push('Empty src attribute on <script> tag');
    } else if (tagName === 'link' && attrName === 'href') {
      const decodedRel = decodeBasicHtmlEntities(attrs.get('rel') ?? '', true);
      const relTokens = decodedRel
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter((token) => token.length > 0);
      if (relTokens.some((token) => ASSET_LINK_REL_TOKENS.has(token))) {
        errors.push(`Empty href attribute on <link rel="${decodedRel}"> tag`);
      }
    }
    return;
  }

  if (EXTERNAL_OR_FRAGMENT_REF_REGEX.test(rawRef)) {
    return;
  }

  if (rawRef.includes('\\')) {
    errors.push(
      `Forbidden backslash path separator in <${tagName} ${attrName}="${rawRef}"> (breaks subpath portability)`,
    );
    return;
  }

  if (!isAssetTag && !isRelativeAssetsPath) {
    return;
  }

  verifyRelativeDistFile(rawRef, resolvedDist, realDist, dirCache, errors);
}

function auditInlineScriptBody(body: string, errors: string[]): void {
  const badImportRegex =
    /(?:\bimport\s*\(\s*(?:'(\/(?:assets|src)\/[^'\r\n]+)'|"(\/(?:assets|src)\/[^"\r\n]+)"|`(\/(?:assets|src)\/[^`\r\n]+)`)|\b(?:import|from)\s*(?:'(\/(?:assets|src)\/[^'\r\n]+)'|"(\/(?:assets|src)\/[^"\r\n]+)"))/g;
  let match: RegExpExecArray | null = badImportRegex.exec(body);
  while (match !== null) {
    const matchedPath = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
    if (matchedPath !== undefined) {
      errors.push(
        `Forbidden absolute import path in inline <script>: "${matchedPath}" (breaks subpath portability)`,
      );
    }
    match = badImportRegex.exec(body);
  }
}

function isCssHexDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function isCssIdentStartChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code >= 0x80
  );
}

function isCssIdentChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 45 ||
    code >= 0x80
  );
}

function isCssValidEscape(css: string, pos: number): boolean {
  return pos < css.length && css[pos] === '\\' && (pos + 1 >= css.length || css[pos + 1] !== '\n');
}

function isCssIdentStartAt(css: string, pos: number): boolean {
  if (pos >= css.length) {
    return false;
  }
  const ch = css[pos]!;
  if (ch === '-') {
    const next = css[pos + 1];
    if (next === undefined) {
      return false;
    }
    return next === '-' || isCssIdentStartChar(next) || isCssValidEscape(css, pos + 1);
  }
  return isCssIdentStartChar(ch) || isCssValidEscape(css, pos);
}

// CSS Syntax Level 3 §4.3.7: consume an escaped code point starting right after '\'.
function consumeCssEscape(css: string, afterBackslash: number): { readonly ch: string; readonly nextPos: number } {
  const len = css.length;
  if (afterBackslash >= len) {
    return { ch: '\uFFFD', nextPos: len };
  }
  if (isCssHexDigit(css[afterBackslash]!)) {
    let end = afterBackslash + 1;
    while (end < len && end - afterBackslash < 6 && isCssHexDigit(css[end]!)) {
      end += 1;
    }
    const codePoint = Number.parseInt(css.slice(afterBackslash, end), 16);
    if (end < len && (css[end] === ' ' || css[end] === '\t' || css[end] === '\n')) {
      end += 1;
    }
    const decoded =
      codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ? '\uFFFD'
        : String.fromCodePoint(codePoint);
    return { ch: decoded, nextPos: end };
  }
  return { ch: css[afterBackslash]!, nextPos: afterBackslash + 1 };
}

function consumeCssIdent(css: string, start: number): { readonly value: string; readonly nextPos: number } {
  const len = css.length;
  let i = start;
  let value = '';
  while (i < len) {
    const ch = css[i]!;
    if (isCssIdentChar(ch)) {
      value += ch;
      i += 1;
      continue;
    }
    if (isCssValidEscape(css, i)) {
      const esc = consumeCssEscape(css, i + 1);
      value += esc.ch;
      i = esc.nextPos;
      continue;
    }
    break;
  }
  return { value, nextPos: i };
}

// CSS Syntax Level 3 §4.3.5: consume a <string-token> starting at the opening quote.
function consumeCssString(
  css: string,
  start: number,
): { readonly value: string; readonly bad: boolean; readonly nextPos: number } {
  const len = css.length;
  const quote = css[start]!;
  let i = start + 1;
  let value = '';
  while (i < len) {
    const ch = css[i]!;
    if (ch === quote) {
      return { value, bad: false, nextPos: i + 1 };
    }
    if (ch === '\n') {
      return { value, bad: true, nextPos: i };
    }
    if (ch === '\\') {
      if (i + 1 >= len) {
        return { value, bad: false, nextPos: len };
      }
      if (css[i + 1] === '\n') {
        // Escaped newline in CSS string is a line continuation (ignored)
        i += 2;
        continue;
      }
      const esc = consumeCssEscape(css, i + 1);
      value += esc.ch;
      i = esc.nextPos;
      continue;
    }
    value += ch;
    i += 1;
  }
  return { value, bad: false, nextPos: len };
}

// CSS Syntax Level 3 §4.3.6 & §4.3.14: consume an unquoted <url-token> starting after leading
// whitespace of `url(`, honoring valid CSS escapes even when recovering <bad-url-token> remnants.
function consumeCssUnquotedUrl(
  css: string,
  start: number,
): { readonly value: string; readonly bad: boolean; readonly nextPos: number } {
  const len = css.length;
  let i = start;
  let value = '';
  let bad = false;
  let sawTrailingWs = false;
  while (i < len) {
    const ch = css[i]!;
    if (ch === ')') {
      return { value, bad, nextPos: i + 1 };
    }
    if (ch === '\\') {
      if (isCssValidEscape(css, i)) {
        const esc = consumeCssEscape(css, i + 1);
        if (sawTrailingWs || bad) {
          bad = true;
        } else {
          value += esc.ch;
        }
        i = esc.nextPos;
      } else {
        bad = true;
        i += 1;
      }
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\n') {
      sawTrailingWs = true;
      i += 1;
      continue;
    }
    if (sawTrailingWs || bad || ch === '"' || ch === "'" || ch === '(') {
      bad = true;
      i += 1;
      continue;
    }
    value += ch;
    i += 1;
  }
  return { value, bad, nextPos: len };
}

function auditInlineStyleBody(
  body: string,
  resolvedDist: string,
  realDist: string,
  dirCache: DistDirEntriesCache,
  errors: string[],
): void {
  // CSS Syntax Level 3 §3.3 preprocessing normalizes CRLF / CR / FF to LF before tokenization
  const css = body.replace(/\r\n?|\f/g, '\n');
  const len = css.length;

  const checkStyleRef = (rawUrl: string, kind: 'url' | '@import'): void => {
    const trimmed = rawUrl.trim();
    if (trimmed.length === 0 || EXTERNAL_OR_FRAGMENT_REF_REGEX.test(trimmed)) {
      return;
    }
    if (trimmed.startsWith('/assets/') || trimmed.startsWith('/src/')) {
      errors.push(
        `Forbidden absolute asset ${kind} in inline <style>: "${trimmed}" (breaks subpath portability)`,
      );
      return;
    }
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      errors.push(
        `Forbidden root-absolute ${kind} in inline <style>: "${trimmed}" (breaks subpath portability)`,
      );
      return;
    }
    if (trimmed.includes('\\')) {
      errors.push(
        `Forbidden backslash path separator in inline <style> ${kind}: "${trimmed}" (breaks subpath portability)`,
      );
      return;
    }
    verifyRelativeDistFile(trimmed, resolvedDist, realDist, dirCache, errors);
  };

  let i = 0;
  let expectImportString = false;

  while (i < len) {
    const ch = css[i]!;

    // CSS comments (skipped without resetting @import expectation)
    if (ch === '/' && i + 1 < len && css[i + 1] === '*') {
      const closeIdx = css.indexOf('*/', i + 2);
      i = closeIdx >= 0 ? closeIdx + 2 : len;
      continue;
    }

    // CSS whitespace (skipped without resetting @import expectation)
    if (ch === ' ' || ch === '\t' || ch === '\n') {
      i += 1;
      continue;
    }

    // CSS <string-token>: ONLY audited when directly following @import (never in content:"url(...)")
    if (ch === '"' || ch === "'") {
      const str = consumeCssString(css, i);
      if (expectImportString && !str.bad) {
        checkStyleRef(str.value, '@import');
      }
      expectImportString = false;
      i = str.nextPos;
      continue;
    }

    // CSS <at-keyword-token> (e.g. @import, @\69mport)
    if (ch === '@' && isCssIdentStartAt(css, i + 1)) {
      const ident = consumeCssIdent(css, i + 1);
      expectImportString = ident.value.toLowerCase() === 'import';
      i = ident.nextPos;
      continue;
    }

    // CSS <hash-token> (e.g. #url(...)) must not misparse ident tail as url(...)
    if (
      ch === '#' &&
      i + 1 < len &&
      (isCssIdentChar(css[i + 1]!) || isCssValidEscape(css, i + 1))
    ) {
      expectImportString = false;
      i = consumeCssIdent(css, i + 1).nextPos;
      continue;
    }

    // CSS numeric/dimension tokens (e.g. 1url(...)) must not misparse trailing unit ident as url(...)
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' && i + 1 < len && css[i + 1]! >= '0' && css[i + 1]! <= '9')
    ) {
      expectImportString = false;
      while (i < len && css[i]! >= '0' && css[i]! <= '9') {
        i += 1;
      }
      if (i < len && css[i] === '.' && i + 1 < len && css[i + 1]! >= '0' && css[i + 1]! <= '9') {
        i += 1;
        while (i < len && css[i]! >= '0' && css[i]! <= '9') {
          i += 1;
        }
      }
      if (isCssIdentStartAt(css, i)) {
        i = consumeCssIdent(css, i).nextPos;
      }
      continue;
    }

    // CSS <ident-token> / <function-token> / <url-token>
    if (isCssIdentStartAt(css, i)) {
      const ident = consumeCssIdent(css, i);
      i = ident.nextPos;
      expectImportString = false;
      if (ident.value.toLowerCase() === 'url' && i < len && css[i] === '(') {
        i += 1;
        while (i < len && (css[i] === ' ' || css[i] === '\t' || css[i] === '\n')) {
          i += 1;
        }
        if (i < len && (css[i] === '"' || css[i] === "'")) {
          const str = consumeCssString(css, i);
          if (!str.bad) {
            checkStyleRef(str.value, 'url');
          }
          i = str.nextPos;
        } else {
          const unquoted = consumeCssUnquotedUrl(css, i);
          if (!unquoted.bad) {
            checkStyleRef(unquoted.value, 'url');
          }
          i = unquoted.nextPos;
        }
      }
      continue;
    }

    expectImportString = false;
    i += 1;
  }
}

export function auditBuiltHtml(distDir: string): readonly string[] {
  const resolvedDist = resolve(distDir);
  const indexPath = join(resolvedDist, 'index.html');
  let realDist: string;
  try {
    realDist = realpathSync(resolvedDist);
  } catch {
    return [`Missing built HTML entrypoint: ${indexPath}`];
  }
  const dirCache: DistDirEntriesCache = new Map();
  const indexCheck = verifyExactDistFile(resolvedDist, realDist, indexPath, dirCache);
  if (!indexCheck.ok) {
    switch (indexCheck.reason) {
      case 'symlink-escape':
        return [`Built HTML entrypoint escapes dist directory via symlink: ${indexPath}`];
      case 'symlink':
        return [`Forbidden symlink HTML entrypoint: ${indexPath}`];
      case 'not-file':
        return [`Built HTML entrypoint is not a regular file: ${indexPath}`];
      case 'escape':
        return [`Built HTML entrypoint escapes dist directory: ${indexPath}`];
      case 'case-mismatch':
        return [`Case mismatch on built HTML entrypoint (expected exact "index.html"): ${indexPath}`];
      case 'missing':
        return [`Missing built HTML entrypoint: ${indexPath}`];
    }
  }

  const rawHtml = readFileSync(indexCheck.realPath, 'utf8');
  const errors: string[] = [];
  let foundVersionMeta = false;

  scanHtmlDocument(rawHtml, {
    onOpenTag(openTag, inForeignContent, _contextDepth, inTemplate) {
      const { tagName, attrs } = openTag;
      if (!inForeignContent && !inTemplate && tagName === 'meta') {
        const metaName = decodeBasicHtmlEntities(attrs.get('name') ?? '', true)
          .trim()
          .toLowerCase();
        const metaContent = decodeBasicHtmlEntities(attrs.get('content') ?? '', true).trim();
        if (metaName === 'ashtide-version') {
          foundVersionMeta = true;
          if (metaContent.length === 0) {
            errors.push('Empty content attribute on <meta name="ashtide-version">');
          }
        } else if (metaName === 'ashtide-commit' || metaName === 'ashtide-build-epoch') {
          if (metaContent.length === 0) {
            errors.push(`Empty content attribute on <meta name="${metaName}">`);
          }
        }
      }

      for (const attrName of ['src', 'href', 'xlink:href', 'poster'] as const) {
        if (!attrs.has(attrName)) {
          continue;
        }
        auditHtmlAttributeUrl(
          tagName,
          attrName,
          decodeBasicHtmlEntities(attrs.get(attrName) ?? '', true),
          attrs,
          resolvedDist,
          realDist,
          dirCache,
          errors,
        );
      }

      if (tagName === 'object' && attrs.has('data')) {
        auditHtmlAttributeUrl(
          tagName,
          'data',
          decodeBasicHtmlEntities(attrs.get('data') ?? '', true),
          attrs,
          resolvedDist,
          realDist,
          dirCache,
          errors,
        );
      }

      if (attrs.has('style')) {
        auditInlineStyleBody(
          decodeBasicHtmlEntities(attrs.get('style') ?? '', true),
          resolvedDist,
          realDist,
          dirCache,
          errors,
        );
      }

      if (attrs.has('srcset')) {
        const candidates = parseSrcsetUrls(
          decodeBasicHtmlEntities(attrs.get('srcset') ?? '', true),
        );
        for (let c = 0; c < candidates.length; c += 1) {
          auditHtmlAttributeUrl(
            tagName,
            'srcset',
            candidates[c]!,
            attrs,
            resolvedDist,
            realDist,
            dirCache,
            errors,
          );
        }
      }
    },
    onHtmlRawText(openTag, bodyStart, bodyEnd) {
      if (openTag.tagName === 'style') {
        auditInlineStyleBody(rawHtml.slice(bodyStart, bodyEnd), resolvedDist, realDist, dirCache, errors);
      }
    },
    onHtmlScript(_openTag, bodyStart, bodyEnd) {
      auditInlineScriptBody(rawHtml.slice(bodyStart, bodyEnd), errors);
    },
    onForeignStyle(_openTag, decodedBody) {
      auditInlineStyleBody(decodedBody, resolvedDist, realDist, dirCache, errors);
    },
    onForeignScript(_openTag, decodedBody) {
      auditInlineScriptBody(decodedBody, errors);
    },
  });

  if (!foundVersionMeta) {
    errors.push('Missing required <meta name="ashtide-version" content="..."> tag in index.html');
  }

  return errors;
}

export interface BuiltHtmlMetaTags {
  readonly version?: string;
  readonly commit?: string;
  readonly buildEpoch?: string;
  readonly conflicts: readonly string[];
}

export interface ExpectedHtmlIdentityMeta {
  readonly versionTag: string;
  readonly shortSha: string;
  readonly buildDateIso: string;
}

export function extractBuiltHtmlMetaTags(distDir: string): BuiltHtmlMetaTags {
  const resolvedDist = resolve(distDir);
  const indexPath = join(resolvedDist, 'index.html');
  let realDist: string;
  try {
    realDist = realpathSync(resolvedDist);
  } catch {
    return { conflicts: [] };
  }
  const indexCheck = verifyExactDistFile(resolvedDist, realDist, indexPath, new Map());
  if (!indexCheck.ok) {
    return { conflicts: [] };
  }

  const rawHtml = readFileSync(indexCheck.realPath, 'utf8');
  let version: string | undefined;
  let commit: string | undefined;
  let buildEpoch: string | undefined;
  const conflicts: string[] = [];

  scanHtmlDocument(rawHtml, {
    onOpenTag(openTag, inForeignContent, _contextDepth, inTemplate) {
      if (inForeignContent || inTemplate || openTag.tagName !== 'meta') {
        return;
      }
      const metaName = decodeBasicHtmlEntities(openTag.attrs.get('name') ?? '', true)
        .trim()
        .toLowerCase();
      const metaContent = decodeBasicHtmlEntities(openTag.attrs.get('content') ?? '', true).trim();
      if (metaName === 'ashtide-version') {
        if (version !== undefined && version !== metaContent) {
          conflicts.push(`Conflicting duplicate <meta name="ashtide-version"> tags in index.html`);
        }
        version = metaContent;
      } else if (metaName === 'ashtide-commit') {
        if (commit !== undefined && commit !== metaContent) {
          conflicts.push(`Conflicting duplicate <meta name="ashtide-commit"> tags in index.html`);
        }
        commit = metaContent;
      } else if (metaName === 'ashtide-build-epoch') {
        if (buildEpoch !== undefined && buildEpoch !== metaContent) {
          conflicts.push(
            `Conflicting duplicate <meta name="ashtide-build-epoch"> tags in index.html`,
          );
        }
        buildEpoch = metaContent;
      }
    },
  });

  return {
    ...(version !== undefined ? { version } : {}),
    ...(commit !== undefined ? { commit } : {}),
    ...(buildEpoch !== undefined ? { buildEpoch } : {}),
    conflicts,
  };
}

export function validateHtmlIdentityMeta(
  distDir: string,
  expected: ExpectedHtmlIdentityMeta,
): readonly string[] {
  const meta = extractBuiltHtmlMetaTags(distDir);
  const errors: string[] = [...meta.conflicts];
  if (meta.version !== expected.versionTag) {
    errors.push(
      `index.html meta[name="ashtide-version"] mismatch (expected "${expected.versionTag}", got "${meta.version ?? ''}")`,
    );
  }
  if (meta.commit !== expected.shortSha) {
    errors.push(
      `index.html meta[name="ashtide-commit"] mismatch (expected "${expected.shortSha}", got "${meta.commit ?? ''}")`,
    );
  }
  if (meta.buildEpoch !== expected.buildDateIso) {
    errors.push(
      `index.html meta[name="ashtide-build-epoch"] mismatch (expected "${expected.buildDateIso}", got "${meta.buildEpoch ?? ''}")`,
    );
  }
  return errors;
}

export function compareInventories(
  first: readonly ArtifactEntry[],
  second: readonly ArtifactEntry[],
): ReproDiffResult {
  const firstMap = new Map<string, ArtifactEntry>();
  for (let i = 0; i < first.length; i += 1) {
    const entry = first[i]!;
    firstMap.set(entry.relativePath, entry);
  }

  const secondMap = new Map<string, ArtifactEntry>();
  for (let i = 0; i < second.length; i += 1) {
    const entry = second[i]!;
    secondMap.set(entry.relativePath, entry);
  }

  const allPaths = Array.from(new Set([...firstMap.keys(), ...secondMap.keys()])).sort(
    compareCodePoint,
  );

  const onlyInFirst: string[] = [];
  const onlyInSecond: string[] = [];
  const hashMismatches: ArtifactHashDrift[] = [];
  const sizeMismatches: ArtifactSizeDrift[] = [];

  for (let i = 0; i < allPaths.length; i += 1) {
    const relPath = allPaths[i]!;
    const a = firstMap.get(relPath);
    const b = secondMap.get(relPath);

    if (a !== undefined && b === undefined) {
      onlyInFirst.push(relPath);
      continue;
    }
    if (a === undefined && b !== undefined) {
      onlyInSecond.push(relPath);
      continue;
    }
    if (a !== undefined && b !== undefined) {
      if (a.bytes !== b.bytes) {
        sizeMismatches.push({
          relativePath: relPath,
          firstBytes: a.bytes,
          secondBytes: b.bytes,
        });
      }
      if (a.sha256 !== b.sha256) {
        hashMismatches.push({
          relativePath: relPath,
          firstSha256: a.sha256,
          secondSha256: b.sha256,
          firstBytes: a.bytes,
          secondBytes: b.bytes,
        });
      }
    }
  }

  const identical =
    onlyInFirst.length === 0 &&
    onlyInSecond.length === 0 &&
    hashMismatches.length === 0 &&
    sizeMismatches.length === 0;

  return {
    identical,
    onlyInFirst,
    onlyInSecond,
    hashMismatches,
    sizeMismatches,
  };
}

function assertNotProtectedRepoPath(
  rootDir: string,
  candidateDir: string,
  platform: string = process.platform,
): void {
  if (!isPathInsideDir(rootDir, candidateDir, platform)) {
    return;
  }
  const rel = relativeForPathPlatform(platform, rootDir, candidateDir);
  const firstSegment = rel.split(/[/\\]/, 1)[0] ?? '';
  const normalizedSegment = firstSegment.toLowerCase();
  if (PROTECTED_REPO_DIRS.has(normalizedSegment)) {
    throw new Error(
      `Refusing to clean protected repository path "${firstSegment}" as outDir: ${candidateDir}`,
    );
  }
}

export function resolveOutDirSafe(
  projectRoot: string,
  outDirOption?: string,
  platform: string = process.platform,
): string {
  const resolvedRoot = assertSafeBaseDir(projectRoot, platform);
  if (outDirOption !== undefined && /[\x00-\x1f\x7f]/.test(outDirOption)) {
    throw new Error('Refusing outDir containing NUL or control characters');
  }
  const rawOutDir = outDirOption !== undefined ? outDirOption.trim() : 'dist';
  if (rawOutDir.length === 0) {
    throw new Error('Build outDir must not be empty');
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(rawOutDir)) {
    throw new Error(`Refusing Windows device/verbatim path as outDir: ${rawOutDir}`);
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(rawOutDir)) {
    throw new Error(`Refusing Windows drive-relative path as outDir: ${rawOutDir}`);
  }

  const resolvedOutDir = resolveForPathPlatform(platform, resolvedRoot, rawOutDir);

  const hazard = inspectPathColonAndReservedDevice(rawOutDir, resolvedOutDir, resolvedRoot, platform);
  if (hazard === 'raw-colon' || hazard === 'resolved-colon') {
    throw new Error(`Refusing outDir containing colons / NTFS alternate data streams: ${rawOutDir}`);
  }
  if (hazard === 'raw-reserved' || hazard === 'resolved-reserved') {
    throw new Error(`Refusing outDir containing Windows reserved device name: ${rawOutDir}`);
  }

  const normalizeKey = (p: string): string => (platform === 'win32' ? p.toLowerCase() : p);
  const hostNormalizeKey = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (normalizeKey(resolvedOutDir) === normalizeKey(resolvedRoot)) {
    throw new Error(`Refusing to clean outDir equal to projectRoot: ${resolvedOutDir}`);
  }
  if (isPathInsideDir(resolvedOutDir, resolvedRoot, platform)) {
    throw new Error(`Refusing to clean outDir that is an ancestor of projectRoot: ${resolvedOutDir}`);
  }
  if (normalizeKey(dirnameForPathPlatform(platform, resolvedOutDir)) === normalizeKey(resolvedOutDir)) {
    throw new Error(`Refusing to clean filesystem root as outDir: ${resolvedOutDir}`);
  }
  assertNotProtectedRepoPath(resolvedRoot, resolvedOutDir, platform);

  // Only probe the host filesystem when validating paths for the current host OS;
  // foreign-platform callers (platform !== process.platform) perform pure lexical validation.
  if (platform !== process.platform) {
    return resolvedOutDir;
  }

  const realRoot = existsSync(resolvedRoot) ? realpathSync(resolvedRoot) : resolvedRoot;
  const assertCanonicalSafe = (candidatePath: string): void => {
    if (hostNormalizeKey(candidatePath) === hostNormalizeKey(realRoot)) {
      throw new Error(`Refusing to clean outDir equal to projectRoot: ${resolvedOutDir}`);
    }
    if (isPathInsideDir(candidatePath, realRoot, process.platform)) {
      throw new Error(
        `Refusing to clean outDir that is an ancestor of projectRoot: ${resolvedOutDir}`,
      );
    }
    if (hostNormalizeKey(dirname(candidatePath)) === hostNormalizeKey(candidatePath)) {
      throw new Error(`Refusing to clean filesystem root as outDir: ${resolvedOutDir}`);
    }
    assertNotProtectedRepoPath(realRoot, candidatePath, process.platform);
  };

  let existingStat: ReturnType<typeof lstatSync> | null = null;
  try {
    existingStat = lstatSync(resolvedOutDir);
  } catch {
    existingStat = null;
  }

  const isInsideAnyRoot = (candidate: string): boolean =>
    isPathInsideDir(resolvedRoot, candidate) || isPathInsideDir(realRoot, candidate);

  const cwdPath = resolve(process.cwd());
  let realCwd = cwdPath;
  try {
    realCwd = realpathSync(cwdPath);
  } catch {
    realCwd = cwdPath;
  }
  const rawTmp = tmpdir();
  const sysTmp =
    isAbsolute(rawTmp) &&
    !WINDOWS_DEVICE_PREFIX_REGEX.test(rawTmp) &&
    !WINDOWS_DRIVE_RELATIVE_REGEX.test(rawTmp)
      ? resolve(rawTmp)
      : null;
  const darwinSystemLinks =
    process.platform === 'darwin' ? new Set(['/tmp', '/var', '/etc']) : null;
  const isStrictDescendantOf = (base: string, candidate: string): boolean => {
    const b = hostNormalizeKey(resolve(base));
    const c = hostNormalizeKey(resolve(candidate));
    return b !== c && isSameOrAncestorPath(base, candidate);
  };
  const isAmbientSystemPrefix = (candidate: string): boolean => {
    if (darwinSystemLinks !== null && darwinSystemLinks.has(candidate)) {
      return true;
    }
    if (
      isSameOrAncestorPath(candidate, resolvedRoot) ||
      isSameOrAncestorPath(candidate, realRoot) ||
      isSameOrAncestorPath(candidate, cwdPath) ||
      isSameOrAncestorPath(candidate, realCwd)
    ) {
      return true;
    }
    if (
      sysTmp !== null &&
      isSameOrAncestorPath(candidate, sysTmp) &&
      !isStrictDescendantOf(resolvedRoot, candidate) &&
      !isStrictDescendantOf(realRoot, candidate) &&
      !isStrictDescendantOf(cwdPath, candidate) &&
      !isStrictDescendantOf(realCwd, candidate)
    ) {
      return true;
    }
    return false;
  };
  const assertNoSymlinkAncestors = (startDir: string): void => {
    let cur = startDir;
    while (true) {
      if (isAmbientSystemPrefix(cur)) {
        break;
      }
      const curStat = lstatSync(cur);
      if (curStat.isSymbolicLink()) {
        if (isInsideAnyRoot(cur)) {
          throw new Error(
            `Refusing outDir traversing symbolic link inside projectRoot: ${resolvedOutDir}`,
          );
        }
        throw new Error(
          `Refusing outDir traversing symbolic link "${cur}": ${resolvedOutDir}`,
        );
      }
      if (!curStat.isDirectory()) {
        throw new Error(`Refusing outDir under non-directory path: ${resolvedOutDir}`);
      }
      const parent = dirname(cur);
      if (hostNormalizeKey(parent) === hostNormalizeKey(cur)) {
        break;
      }
      cur = parent;
    }
  };

  if (existingStat !== null) {
    if (existingStat.isSymbolicLink()) {
      throw new Error(`Refusing to clean symbolic link as outDir: ${resolvedOutDir}`);
    }
    if (!existingStat.isDirectory()) {
      throw new Error(`Refusing to clean non-directory file as outDir: ${resolvedOutDir}`);
    }

    assertCanonicalSafe(realpathSync(resolvedOutDir));
    assertNoSymlinkAncestors(dirname(resolvedOutDir));
  } else {
    // Walk up to nearest existing ancestor to catch symlinks/junctions & protected paths under non-existent leaf
    const tailSegments: string[] = [];
    let probePath = resolvedOutDir;
    let ancestorStat: ReturnType<typeof lstatSync> | null = null;
    while (true) {
      const parent = dirnameForPathPlatform(platform, probePath);
      const seg = relativeForPathPlatform(platform, parent, probePath);
      if (seg.length > 0 && seg !== '.') {
        tailSegments.push(seg);
      }
      if (normalizeKey(parent) === normalizeKey(probePath)) {
        break;
      }
      probePath = parent;
      try {
        ancestorStat = lstatSync(probePath);
        break;
      } catch {
        // Keep walking upward
      }
    }

    if (ancestorStat !== null) {
      if (!ancestorStat.isSymbolicLink() && !ancestorStat.isDirectory()) {
        throw new Error(`Refusing outDir under non-directory path: ${resolvedOutDir}`);
      }

      let realAncestor: string;
      let realAncestorStat: ReturnType<typeof statSync>;
      try {
        realAncestor = realpathSync(probePath);
        realAncestorStat = statSync(realAncestor);
      } catch {
        throw new Error(
          `Refusing outDir traversing broken or unreadable symbolic link: ${resolvedOutDir}`,
        );
      }
      if (!realAncestorStat.isDirectory()) {
        throw new Error(`Refusing outDir under non-directory path: ${resolvedOutDir}`);
      }
      const canonicalOutDir = resolve(realAncestor, ...tailSegments.reverse());
      assertCanonicalSafe(canonicalOutDir);
      assertNoSymlinkAncestors(probePath);
    }
  }

  return resolvedOutDir;
}

export function runCleanViteBuild(
  projectRoot: string,
  options: CleanBuildOptions = {},
): CleanBuildResult {
  const resolvedRoot = assertSafeBaseDir(projectRoot);
  const resolvedOutDir = resolveOutDirSafe(resolvedRoot, options.outDir);
  const runIndex = options.runIndex ?? 1;

  const viteBin = join(resolvedRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) {
    return {
      runIndex,
      outDir: resolvedOutDir,
      exitCode: 1,
      durationMs: 0,
      stdout: '',
      stderr: `Vite CLI entrypoint not found at ${viteBin}`,
      inventory: [],
      htmlAuditErrors: [],
      totalBytes: 0,
      totalGzipBytes: 0,
      manifestSha256: computeInventoryManifestSha256([]),
    };
  }

  rmSync(resolvedOutDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });

  const viteArgs: string[] = [viteBin, 'build'];
  if (options.outDir !== undefined) {
    viteArgs.push('--outDir', resolvedOutDir);
  }

  const childEnv = mergeProcessEnv(options.env);
  const startedAt = performance.now();
  const res = spawnSync(process.execPath, viteArgs, {
    cwd: resolvedRoot,
    env: childEnv,
    encoding: 'utf8',
    stdio: 'pipe',
    windowsHide: true,
    timeout: options.timeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS,
    maxBuffer: MAX_SPAWN_BUFFER_BYTES,
  });
  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));

  const stdout = typeof res.stdout === 'string' ? res.stdout : '';
  const baseStderr = typeof res.stderr === 'string' ? res.stderr : '';
  const stderr =
    res.error !== undefined
      ? `${baseStderr}${baseStderr.length > 0 ? '\n' : ''}${res.error.message}`
      : baseStderr;
  const exitCode = res.error !== undefined ? 1 : (res.status ?? 1);

  let inventory: readonly ArtifactEntry[] = [];
  let htmlAuditErrors: readonly string[] = [];

  if (exitCode === 0) {
    let outDirStat: ReturnType<typeof lstatSync> | null = null;
    try {
      outDirStat = lstatSync(resolvedOutDir);
    } catch {
      outDirStat = null;
    }
    if (outDirStat !== null && outDirStat.isSymbolicLink()) {
      throw new Error(
        `Refusing build output directory that is a symbolic link: ${resolvedOutDir}`,
      );
    }
    if (outDirStat !== null && outDirStat.isDirectory()) {
      // Re-validate newly created intermediate ancestors & canonical safety post-build
      resolveOutDirSafe(resolvedRoot, options.outDir);
      const unsupportedEntries: string[] = [];
      inventory = collectDirectoryInventory(resolvedOutDir, {
        computeGzip: true,
        ...(options.reuseGzipFrom !== undefined ? { reuseGzipFrom: options.reuseGzipFrom } : {}),
        ...(options.onGzipBuffer !== undefined ? { onGzipBuffer: options.onGzipBuffer } : {}),
        onUnsupportedEntry: (relativePath, kind) => {
          unsupportedEntries.push(`${kind}: ${relativePath}`);
        },
      });
      if (unsupportedEntries.length > 0) {
        throw new Error(
          `Refusing build output containing symlinks or special files: ${unsupportedEntries.join(', ')}`,
        );
      }
      htmlAuditErrors = auditBuiltHtml(resolvedOutDir);
    } else {
      htmlAuditErrors = [`Build exited 0 but outDir was not created: ${resolvedOutDir}`];
    }
  }

  let totalBytes = 0;
  let totalGzipBytes = 0;
  for (let i = 0; i < inventory.length; i += 1) {
    const entry = inventory[i]!;
    totalBytes += entry.bytes;
    totalGzipBytes += entry.gzipBytes;
  }

  return {
    runIndex,
    outDir: resolvedOutDir,
    exitCode,
    durationMs,
    stdout,
    stderr,
    inventory,
    htmlAuditErrors,
    totalBytes,
    totalGzipBytes,
    manifestSha256: computeInventoryManifestSha256(inventory),
  };
}

export function verifyReproducibleBuild(
  projectRoot: string,
  options: VerifyReproducibleBuildOptions = {},
): ReproVerificationReport {
  const runs = options.runs ?? 2;
  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error(`Invalid runs count "${String(runs)}": expected integer >= 1`);
  }

  const resolvedRoot = assertSafeBaseDir(projectRoot);
  const resolvedOutDir = resolveOutDirSafe(resolvedRoot, options.outDir);
  const effectiveEnv = options.env !== undefined ? mergeProcessEnv(options.env) : undefined;
  // Validate package.json & release env vars BEFORE cleaning resolvedOutDir.
  // Only pre-clean & re-probe git identity when a dirty inside-repo outDir could have caused dirty=true.
  let identity = resolveBuildIdentity(resolvedRoot, {
    ...(effectiveEnv !== undefined ? { env: effectiveEnv } : {}),
  });
  const viteBin = join(resolvedRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (
    existsSync(viteBin) &&
    existsSync(resolvedOutDir) &&
    identity.git.available &&
    identity.git.dirty &&
    (isPathInsideDir(resolvedRoot, resolvedOutDir) ||
      isPathInsideDir(realpathSync(resolvedRoot), realpathSync(resolvedOutDir)))
  ) {
    rmSync(resolvedOutDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    identity = resolveBuildIdentity(resolvedRoot, {
      ...(effectiveEnv !== undefined ? { env: effectiveEnv } : {}),
    });
  }

  const builds: CleanBuildResult[] = [];
  const diffs: ReproDiffResult[] = [];
  const errors: string[] = [];
  let sharedGzipCache: Map<string, number> | undefined;

  for (let i = 1; i <= runs; i += 1) {
    const result = runCleanViteBuild(resolvedRoot, {
      ...(options.outDir !== undefined ? { outDir: options.outDir } : {}),
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(sharedGzipCache !== undefined ? { reuseGzipFrom: sharedGzipCache } : {}),
      ...(options.onGzipBuffer !== undefined ? { onGzipBuffer: options.onGzipBuffer } : {}),
      runIndex: i,
    });
    builds.push(result);
    if (sharedGzipCache === undefined && result.exitCode === 0 && result.inventory.length > 0) {
      sharedGzipCache = buildGzipCacheFromInventory(result.inventory);
    }

    if (result.exitCode !== 0) {
      const detail = result.stderr.trim() || result.stdout.trim() || 'no output';
      errors.push(`Run #${i}: Vite build failed with exit code ${result.exitCode}: ${detail}`);
    } else {
      if (result.inventory.length === 0) {
        errors.push(`Run #${i}: Build produced zero files in ${result.outDir}`);
      }
      for (let e = 0; e < result.htmlAuditErrors.length; e += 1) {
        errors.push(`Run #${i} HTML audit: ${result.htmlAuditErrors[e]!}`);
      }
    }
  }

  const baseline = builds[0];
  if (baseline !== undefined && baseline.exitCode === 0) {
    for (let i = 1; i < builds.length; i += 1) {
      const current = builds[i]!;
      if (current.exitCode !== 0) {
        continue;
      }
      const diff = compareInventories(baseline.inventory, current.inventory);
      diffs.push(diff);
      if (!diff.identical) {
        for (const p of diff.onlyInFirst) {
          errors.push(`Repro diff (Run #1 vs Run #${current.runIndex}): missing in Run #${current.runIndex}: ${p}`);
        }
        for (const p of diff.onlyInSecond) {
          errors.push(`Repro diff (Run #1 vs Run #${current.runIndex}): unexpected extra file in Run #${current.runIndex}: ${p}`);
        }
        for (const s of diff.sizeMismatches) {
          errors.push(
            `Repro diff (Run #1 vs Run #${current.runIndex}): size drift on ${s.relativePath} (${s.firstBytes}B vs ${s.secondBytes}B)`,
          );
        }
        for (const h of diff.hashMismatches) {
          errors.push(
            `Repro diff (Run #1 vs Run #${current.runIndex}): SHA-256 drift on ${h.relativePath} (${h.firstSha256} vs ${h.secondSha256})`,
          );
        }
      }
    }
  }

  const ok =
    errors.length === 0 &&
    builds.length === runs &&
    builds.every((b) => b.exitCode === 0 && b.htmlAuditErrors.length === 0 && b.inventory.length > 0) &&
    diffs.length === runs - 1 &&
    diffs.every((d) => d.identical);

  return {
    ok,
    projectRoot: resolvedRoot,
    outDir: resolvedOutDir,
    runs,
    identity,
    builds,
    diffs,
    errors,
  };
}

function formatKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KiB`;
}

export function formatReproReport(report: ReproVerificationReport): string {
  const lines: string[] = [];
  const status = report.ok ? 'PASS' : 'FAIL';
  const modeLabel = report.runs === 1 ? 'single clean build + HTML audit' : `${report.runs}x reproducible build verification`;

  lines.push(`[Ashtide Build Verify] ${status} (${modeLabel})`);
  lines.push(
    `  identity: version=${report.identity.versionTag} slug=${report.identity.artifactSlug} commit=${report.identity.git.shortSha} branch=${report.identity.git.branch} dirty=${String(report.identity.git.dirty)} epoch=${report.identity.buildDateIso}`,
  );
  lines.push(`  outDir:   ${report.outDir}`);

  for (let i = 0; i < report.builds.length; i += 1) {
    const build = report.builds[i]!;
    lines.push(
      `  run #${build.runIndex}: exit=${build.exitCode} duration=${build.durationMs}ms files=${build.inventory.length} raw=${build.totalBytes}B (${formatKiB(build.totalBytes)}) gzip=${build.totalGzipBytes}B (${formatKiB(build.totalGzipBytes)}) htmlErrors=${build.htmlAuditErrors.length} manifestSha256=${build.manifestSha256}`,
    );
  }

  const referenceBuild = report.builds[0];
  if (referenceBuild !== undefined && referenceBuild.inventory.length > 0) {
    lines.push(`  artifacts (${referenceBuild.inventory.length}):`);
    for (let i = 0; i < referenceBuild.inventory.length; i += 1) {
      const entry = referenceBuild.inventory[i]!;
      lines.push(
        `    - ${entry.relativePath} | ${entry.bytes} B (gzip ${entry.gzipBytes} B) | sha256=${entry.sha256}`,
      );
    }
  }

  if (report.runs >= 2 && report.diffs.length === report.runs - 1) {
    const allIdentical = report.diffs.every((d) => d.identical);
    lines.push(
      `  reproducibility: ${allIdentical ? '100% BYTE-IDENTICAL across all runs' : 'DRIFT DETECTED'}`,
    );
  }

  if (report.errors.length > 0) {
    lines.push(`  errors (${report.errors.length}):`);
    for (let i = 0; i < report.errors.length; i += 1) {
      lines.push(`    ! ${report.errors[i]!}`);
    }
  }

  return lines.join('\n');
}

export function formatReproCliUsage(): string {
  return [
    'Ashtide Reproducible Build & HTML Portability Verifier',
    '',
    'Usage:',
    '  node tools/release/repro.ts [options]',
    '',
    'Options:',
    '  --out-dir=<path>  Custom Vite output directory (default: dist)',
    '  --single          Run a single clean build + HTML portability audit (runs=1)',
    '  --runs=<N>        Number of clean builds to compare (default: 2)',
    '  --json            Print full structured JSON report to stdout',
    '  --help, -h        Show this message',
  ].join('\n');
}

export function parseReproCliArgs(argv: readonly string[]): ParsedReproCliArgs {
  let help = false;
  let json = false;
  let single = false;
  let explicitRuns: number | undefined;
  let outDir: string | undefined;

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
    if (arg === '--single') {
      single = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const rawValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = (): string => {
      if (rawValue !== undefined && /[\x00-\x1f\x7f]/.test(rawValue)) {
        throw new Error(`Invalid value for flag ${flag}: must not contain NUL or control characters`);
      }
      const trimmedVal = rawValue?.trim() ?? '';
      if (trimmedVal.length === 0) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (eqIdx < 0) {
        if (trimmedVal.startsWith('--') || trimmedVal === '-h') {
          throw new Error(`Missing value for flag ${flag} (got next flag "${trimmedVal}")`);
        }
        i += 1;
      }
      return trimmedVal;
    };

    switch (flag) {
      case '--out-dir': {
        outDir = consumeValue();
        break;
      }
      case '--runs': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(`Invalid --runs="${val}": expected positive integer`);
        }
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
          throw new Error(`Invalid --runs="${val}": expected integer in [1, 10]`);
        }
        explicitRuns = parsed;
        break;
      }
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (single && explicitRuns !== undefined && explicitRuns !== 1) {
    throw new Error('Cannot combine --single with --runs > 1');
  }

  const runs = single ? 1 : (explicitRuns ?? 2);

  return {
    help,
    json,
    single,
    runs,
    ...(outDir !== undefined ? { outDir } : {}),
  };
}

export function runReproCli(argv: readonly string[], projectRoot = process.cwd()): number {
  const wantsJson = argv.includes('--json');
  let args: ParsedReproCliArgs;
  try {
    args = parseReproCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (wantsJson) {
      console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
      return 1;
    }
    throw err;
  }
  if (args.help) {
    console.log(formatReproCliUsage());
    return 0;
  }

  let report: ReproVerificationReport;
  try {
    report = verifyReproducibleBuild(projectRoot, {
      runs: args.runs,
      ...(args.outDir !== undefined ? { outDir: args.outDir } : {}),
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
    const formatted = formatReproReport(report);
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
  try {
    process.exitCode = runReproCli(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exitCode = 1;
  }
}
