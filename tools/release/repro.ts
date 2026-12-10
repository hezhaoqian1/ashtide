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
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { resolveBuildIdentity, type BuildIdentity } from './version.ts';

const DEFAULT_BUILD_TIMEOUT_MS = 120_000;
const MAX_SPAWN_BUFFER_BYTES = 16 * 1024 * 1024;
const EXTERNAL_OR_FRAGMENT_REF_REGEX = /^(?:data:|https?:|mailto:|javascript:|blob:|\/\/|#)/i;
const WINDOWS_DEVICE_PREFIX_REGEX = /^[\\/]{2}[?.][\\/]/;
const WINDOWS_DRIVE_RELATIVE_REGEX = /^[A-Za-z]:(?![\\/])/;
const WINDOWS_RESERVED_DEVICE_STEM_REGEX = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;

function hasWindowsReservedDeviceSegment(pathValue: string): boolean {
  const withoutDrive = pathValue.replace(/^[A-Za-z]:/, '');
  const segments = withoutDrive.split(/[\\/]+/);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.length === 0) {
      continue;
    }
    const stem = seg.split(/[.:]/, 1)[0]!.replace(/ +$/, '');
    if (stem.length > 0 && WINDOWS_RESERVED_DEVICE_STEM_REGEX.test(stem)) {
      return true;
    }
  }
  return false;
}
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

function isPathInsideDir(parentDir: string, candidatePath: string): boolean {
  const rel = relative(parentDir, candidatePath);
  if (rel.length === 0 || rel === '..') {
    return false;
  }
  if (rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
    return false;
  }
  return true;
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

interface ParsedOpenTag {
  readonly tagName: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly endPos: number;
}

function isAsciiWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function parseOpenTag(html: string, startPos: number): ParsedOpenTag | null {
  const len = html.length;
  let i = startPos + 1;
  if (i >= len || !/[A-Za-z]/.test(html[i]!)) {
    return null;
  }

  const nameStart = i;
  i += 1;
  while (i < len && !isAsciiWhitespace(html[i]!) && html[i] !== '/' && html[i] !== '>') {
    i += 1;
  }
  const tagName = html.slice(nameStart, i).toLowerCase();
  const attrs = new Map<string, string>();

  while (i < len) {
    while (i < len && isAsciiWhitespace(html[i]!)) {
      i += 1;
    }
    if (i >= len) {
      break;
    }
    const ch = html[i]!;
    if (ch === '>') {
      return { tagName, attrs, endPos: i + 1 };
    }
    if (ch === '/') {
      i += 1;
      continue;
    }

    const attrNameStart = i;
    while (i < len && !isAsciiWhitespace(html[i]!) && !/[=/>"']/.test(html[i]!)) {
      i += 1;
    }
    if (i === attrNameStart) {
      i += 1;
      continue;
    }
    const attrName = html.slice(attrNameStart, i).toLowerCase();

    while (i < len && isAsciiWhitespace(html[i]!)) {
      i += 1;
    }

    let value = '';
    if (i < len && html[i] === '=') {
      i += 1;
      while (i < len && isAsciiWhitespace(html[i]!)) {
        i += 1;
      }
      if (i < len && (html[i] === '"' || html[i] === "'")) {
        const quote = html[i]!;
        i += 1;
        const valStart = i;
        while (i < len && html[i] !== quote) {
          i += 1;
        }
        value = html.slice(valStart, i);
        if (i < len && html[i] === quote) {
          i += 1;
        }
      } else {
        const valStart = i;
        while (i < len && !isAsciiWhitespace(html[i]!) && html[i] !== '>') {
          i += 1;
        }
        value = html.slice(valStart, i);
      }
    }

    if (!attrs.has(attrName)) {
      attrs.set(attrName, value);
    }
  }

  return { tagName, attrs, endPos: len };
}

function consumeRawTextElement(
  html: string,
  tagName: 'script' | 'style' | 'title' | 'textarea',
  bodyStart: number,
): { readonly body: string; readonly endPos: number } {
  const closeRegex = new RegExp(`</${tagName}(?:[\\s>/]|$)`, 'gi');
  closeRegex.lastIndex = bodyStart;
  const match = closeRegex.exec(html);
  if (match === null) {
    return { body: html.slice(bodyStart), endPos: html.length };
  }
  const closeGt = html.indexOf('>', match.index);
  return {
    body: html.slice(bodyStart, match.index),
    endPos: closeGt >= 0 ? closeGt + 1 : html.length,
  };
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
    const isDataUri = /^data:/i.test(rawSrcset.slice(i, i + 5));
    let candidateEnded = false;
    let urlEnd = i;
    if (isDataUri) {
      while (i < len && !isAsciiWhitespace(rawSrcset[i]!)) {
        i += 1;
      }
      urlEnd = i;
    } else {
      while (i < len && !isAsciiWhitespace(rawSrcset[i]!) && rawSrcset[i] !== ',') {
        i += 1;
      }
      urlEnd = i;
      if (i < len && rawSrcset[i] === ',') {
        i += 1;
        candidateEnded = true;
      }
    }

    let url = rawSrcset.slice(urlStart, urlEnd).trim();
    if (isDataUri && url.endsWith(',')) {
      while (url.endsWith(',')) {
        url = url.slice(0, -1);
      }
      candidateEnded = true;
    }
    if (url.length > 0) {
      urls.push(url);
    }

    if (!candidateEnded) {
      while (i < len && rawSrcset[i] !== ',') {
        i += 1;
      }
      if (i < len && rawSrcset[i] === ',') {
        i += 1;
      }
    }
  }

  return urls;
}

function verifyRelativeDistFile(
  rawRef: string,
  resolvedDist: string,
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

  if (decodedRef.includes('\\') || decodedRef.includes('\0')) {
    errors.push(`Forbidden non-portable path separator in asset reference: "${rawRef}"`);
    return;
  }

  const targetPath = resolve(resolvedDist, decodedRef);
  if (!isPathInsideDir(resolvedDist, targetPath)) {
    errors.push(`Referenced asset escapes dist directory: "${rawRef}"`);
    return;
  }

  let targetLstat: ReturnType<typeof lstatSync>;
  try {
    targetLstat = lstatSync(targetPath);
  } catch {
    errors.push(`Referenced asset does not exist in dist: "${rawRef}"`);
    return;
  }

  if (targetLstat.isSymbolicLink()) {
    errors.push(`Forbidden symlink asset reference in dist: "${rawRef}"`);
    return;
  }
  if (!targetLstat.isFile()) {
    errors.push(`Referenced asset is not a regular file in dist: "${rawRef}"`);
    return;
  }

  const realDist = realpathSync(resolvedDist);
  const realTarget = realpathSync(targetPath);
  if (!isPathInsideDir(realDist, realTarget)) {
    errors.push(`Referenced asset escapes dist directory via symlink: "${rawRef}"`);
  }
}

function auditHtmlAttributeUrl(
  tagName: string,
  attrName: string,
  rawUrl: string,
  attrs: ReadonlyMap<string, string>,
  resolvedDist: string,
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
    (tagName === 'link' && attrName === 'href');
  const isRelativeAssetsPath =
    rawRef.startsWith('./assets/') ||
    rawRef.startsWith('assets/') ||
    rawRef.startsWith('.\\assets\\') ||
    rawRef.startsWith('assets\\');

  if (rawRef.length === 0) {
    if (tagName === 'script' && attrName === 'src') {
      errors.push('Empty src attribute on <script> tag');
    } else if (tagName === 'link' && attrName === 'href') {
      const relTokens = (attrs.get('rel') ?? '')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter((token) => token.length > 0);
      if (relTokens.some((token) => ASSET_LINK_REL_TOKENS.has(token))) {
        errors.push(`Empty href attribute on <link rel="${attrs.get('rel') ?? ''}"> tag`);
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

  verifyRelativeDistFile(rawRef, resolvedDist, errors);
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

function auditInlineStyleBody(body: string, resolvedDist: string, errors: string[]): void {
  const stripped = body.replace(/\/\*[\s\S]*?\*\//g, '');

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
    verifyRelativeDistFile(trimmed, resolvedDist, errors);
  };

  const urlRegex = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/gi;
  let urlMatch: RegExpExecArray | null = urlRegex.exec(stripped);
  while (urlMatch !== null) {
    const rawUrl = urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? '';
    checkStyleRef(rawUrl, 'url');
    urlMatch = urlRegex.exec(stripped);
  }

  const bareImportRegex = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;
  let importMatch: RegExpExecArray | null = bareImportRegex.exec(stripped);
  while (importMatch !== null) {
    const rawUrl = importMatch[1] ?? importMatch[2] ?? '';
    checkStyleRef(rawUrl, '@import');
    importMatch = bareImportRegex.exec(stripped);
  }
}

export function auditBuiltHtml(distDir: string): readonly string[] {
  const resolvedDist = resolve(distDir);
  const indexPath = join(resolvedDist, 'index.html');
  let indexLstat: ReturnType<typeof lstatSync>;
  try {
    indexLstat = lstatSync(indexPath);
  } catch {
    return [`Missing built HTML entrypoint: ${indexPath}`];
  }
  if (indexLstat.isSymbolicLink()) {
    return [`Forbidden symlink HTML entrypoint: ${indexPath}`];
  }
  if (!indexLstat.isFile()) {
    return [`Built HTML entrypoint is not a regular file: ${indexPath}`];
  }
  if (!isPathInsideDir(realpathSync(resolvedDist), realpathSync(indexPath))) {
    return [`Built HTML entrypoint escapes dist directory: ${indexPath}`];
  }

  const rawHtml = readFileSync(indexPath, 'utf8');
  const errors: string[] = [];
  let foundVersionMeta = false;

  let pos = 0;
  const len = rawHtml.length;

  while (pos < len) {
    const lt = rawHtml.indexOf('<', pos);
    if (lt < 0) {
      break;
    }

    if (rawHtml.startsWith('<!--', lt)) {
      pos = findHtmlCommentEnd(rawHtml, lt);
      continue;
    }

    if (rawHtml.startsWith('<!', lt) || rawHtml.startsWith('<?', lt) || rawHtml.startsWith('</', lt)) {
      const gt = rawHtml.indexOf('>', lt + 2);
      pos = gt >= 0 ? gt + 1 : len;
      continue;
    }

    const parsedTag = parseOpenTag(rawHtml, lt);
    if (parsedTag === null) {
      pos = lt + 1;
      continue;
    }

    pos = parsedTag.endPos;
    const { tagName, attrs } = parsedTag;

    if (tagName === 'meta') {
      const metaName = attrs.get('name')?.trim().toLowerCase();
      const metaContent = attrs.get('content')?.trim() ?? '';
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

    for (const attrName of ['src', 'href', 'poster'] as const) {
      if (!attrs.has(attrName)) {
        continue;
      }
      auditHtmlAttributeUrl(
        tagName,
        attrName,
        attrs.get(attrName) ?? '',
        attrs,
        resolvedDist,
        errors,
      );
    }

    if (attrs.has('srcset')) {
      const candidates = parseSrcsetUrls(attrs.get('srcset') ?? '');
      for (let c = 0; c < candidates.length; c += 1) {
        auditHtmlAttributeUrl(tagName, 'srcset', candidates[c]!, attrs, resolvedDist, errors);
      }
    }

    if (
      tagName === 'script' ||
      tagName === 'style' ||
      tagName === 'title' ||
      tagName === 'textarea'
    ) {
      const rawElement = consumeRawTextElement(rawHtml, tagName, pos);
      pos = rawElement.endPos;
      if (tagName === 'script') {
        auditInlineScriptBody(rawElement.body, errors);
      } else if (tagName === 'style') {
        auditInlineStyleBody(rawElement.body, resolvedDist, errors);
      }
    }
  }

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

function findHtmlCommentEnd(html: string, lt: number): number {
  const len = html.length;
  // WHATWG HTML5 13.2.5.42–49: abrupt closing of empty comment <!--> and <!--->
  if (html.startsWith('<!-->', lt)) {
    return lt + 5;
  }
  if (html.startsWith('<!--->', lt)) {
    return lt + 6;
  }
  let idx = lt + 4;
  while (idx < len) {
    const dashes = html.indexOf('--', idx);
    if (dashes < 0) {
      return len;
    }
    const next = html[dashes + 2];
    if (next === '>') {
      return dashes + 3;
    }
    if (next === '!' && html[dashes + 3] === '>') {
      return dashes + 4;
    }
    idx = dashes + 1;
  }
  return len;
}

function decodeBasicHtmlEntities(value: string): string {
  return value.replace(/&(quot|#39|lt|gt|amp);/g, (_match, entity: string) => {
    switch (entity) {
      case 'quot':
        return '"';
      case '#39':
        return "'";
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      default:
        return _match;
    }
  });
}

export function extractBuiltHtmlMetaTags(distDir: string): BuiltHtmlMetaTags {
  const resolvedDist = resolve(distDir);
  const indexPath = join(resolvedDist, 'index.html');
  let indexLstat: ReturnType<typeof lstatSync>;
  try {
    indexLstat = lstatSync(indexPath);
  } catch {
    return { conflicts: [] };
  }
  if (
    indexLstat.isSymbolicLink() ||
    !indexLstat.isFile() ||
    !isPathInsideDir(realpathSync(resolvedDist), realpathSync(indexPath))
  ) {
    return { conflicts: [] };
  }

  const rawHtml = readFileSync(indexPath, 'utf8');
  let version: string | undefined;
  let commit: string | undefined;
  let buildEpoch: string | undefined;
  const conflicts: string[] = [];

  let pos = 0;
  const len = rawHtml.length;
  while (pos < len) {
    const lt = rawHtml.indexOf('<', pos);
    if (lt < 0) {
      break;
    }
    if (rawHtml.startsWith('<!--', lt)) {
      pos = findHtmlCommentEnd(rawHtml, lt);
      continue;
    }
    if (rawHtml.startsWith('<!', lt) || rawHtml.startsWith('<?', lt) || rawHtml.startsWith('</', lt)) {
      const gt = rawHtml.indexOf('>', lt + 2);
      pos = gt >= 0 ? gt + 1 : len;
      continue;
    }

    const parsedTag = parseOpenTag(rawHtml, lt);
    if (parsedTag === null) {
      pos = lt + 1;
      continue;
    }
    pos = parsedTag.endPos;
    const { tagName, attrs } = parsedTag;

    if (tagName === 'meta') {
      const metaName = attrs.get('name')?.trim().toLowerCase();
      const metaContent = decodeBasicHtmlEntities(attrs.get('content')?.trim() ?? '');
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
    }

    if (
      tagName === 'script' ||
      tagName === 'style' ||
      tagName === 'title' ||
      tagName === 'textarea'
    ) {
      const rawElement = consumeRawTextElement(rawHtml, tagName, pos);
      pos = rawElement.endPos;
    }
  }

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

function assertNotProtectedRepoPath(rootDir: string, candidateDir: string): void {
  if (!isPathInsideDir(rootDir, candidateDir)) {
    return;
  }
  const rel = relative(rootDir, candidateDir);
  const firstSegment = rel.split(/[/\\]/, 1)[0] ?? '';
  const normalizedSegment = firstSegment.toLowerCase();
  if (PROTECTED_REPO_DIRS.has(normalizedSegment)) {
    throw new Error(
      `Refusing to clean protected repository path "${firstSegment}" as outDir: ${candidateDir}`,
    );
  }
}

export function resolveOutDirSafe(projectRoot: string, outDirOption?: string): string {
  const resolvedRoot = resolve(projectRoot);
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

  const resolvedOutDir = resolve(resolvedRoot, rawOutDir);

  const isWin32 = process.platform === 'win32';
  const rootPrefix = resolvedRoot.endsWith('/') ? resolvedRoot : `${resolvedRoot}/`;
  const rawInspect =
    !isWin32 && rawOutDir.startsWith(rootPrefix)
      ? rawOutDir.slice(rootPrefix.length)
      : rawOutDir;
  const resolvedInspect = isWin32 ? resolvedOutDir : relative(resolvedRoot, resolvedOutDir);
  if (
    rawInspect.replace(/^[A-Za-z]:/, '').includes(':') ||
    resolvedInspect.replace(/^[A-Za-z]:/, '').includes(':')
  ) {
    throw new Error(`Refusing outDir containing colons / NTFS alternate data streams: ${rawOutDir}`);
  }
  if (
    hasWindowsReservedDeviceSegment(rawInspect) ||
    hasWindowsReservedDeviceSegment(resolvedInspect)
  ) {
    throw new Error(`Refusing outDir containing Windows reserved device name: ${rawOutDir}`);
  }

  const normalizeKey = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (normalizeKey(resolvedOutDir) === normalizeKey(resolvedRoot)) {
    throw new Error(`Refusing to clean outDir equal to projectRoot: ${resolvedOutDir}`);
  }
  if (isPathInsideDir(resolvedOutDir, resolvedRoot)) {
    throw new Error(`Refusing to clean outDir that is an ancestor of projectRoot: ${resolvedOutDir}`);
  }
  if (normalizeKey(dirname(resolvedOutDir)) === normalizeKey(resolvedOutDir)) {
    throw new Error(`Refusing to clean filesystem root as outDir: ${resolvedOutDir}`);
  }
  assertNotProtectedRepoPath(resolvedRoot, resolvedOutDir);

  const realRoot = existsSync(resolvedRoot) ? realpathSync(resolvedRoot) : resolvedRoot;
  const assertCanonicalSafe = (candidatePath: string): void => {
    if (normalizeKey(candidatePath) === normalizeKey(realRoot)) {
      throw new Error(`Refusing to clean outDir equal to projectRoot: ${resolvedOutDir}`);
    }
    if (isPathInsideDir(candidatePath, realRoot)) {
      throw new Error(
        `Refusing to clean outDir that is an ancestor of projectRoot: ${resolvedOutDir}`,
      );
    }
    if (normalizeKey(dirname(candidatePath)) === normalizeKey(candidatePath)) {
      throw new Error(`Refusing to clean filesystem root as outDir: ${resolvedOutDir}`);
    }
    assertNotProtectedRepoPath(realRoot, candidatePath);
  };

  let existingStat: ReturnType<typeof lstatSync> | null = null;
  try {
    existingStat = lstatSync(resolvedOutDir);
  } catch {
    existingStat = null;
  }

  const isInsideAnyRoot = (candidate: string): boolean =>
    isPathInsideDir(resolvedRoot, candidate) || isPathInsideDir(realRoot, candidate);

  if (existingStat !== null) {
    if (existingStat.isSymbolicLink()) {
      throw new Error(`Refusing to clean symbolic link as outDir: ${resolvedOutDir}`);
    }
    if (!existingStat.isDirectory()) {
      throw new Error(`Refusing to clean non-directory file as outDir: ${resolvedOutDir}`);
    }

    // Reject if any intermediate path component inside projectRoot is a symlink
    if (isInsideAnyRoot(resolvedOutDir)) {
      let cur = dirname(resolvedOutDir);
      while (isInsideAnyRoot(cur)) {
        const curStat = lstatSync(cur);
        if (curStat.isSymbolicLink()) {
          throw new Error(`Refusing outDir traversing symbolic link inside projectRoot: ${resolvedOutDir}`);
        }
        const parent = dirname(cur);
        if (normalizeKey(parent) === normalizeKey(cur)) {
          break;
        }
        cur = parent;
      }
    }

    assertCanonicalSafe(realpathSync(resolvedOutDir));
  } else {
    // Walk up to nearest existing ancestor to catch symlinks/junctions & protected paths under non-existent leaf
    const tailSegments: string[] = [];
    let probePath = resolvedOutDir;
    let ancestorStat: ReturnType<typeof lstatSync> | null = null;
    while (true) {
      const parent = dirname(probePath);
      const seg = relative(parent, probePath);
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
      if (ancestorStat.isSymbolicLink()) {
        if (isInsideAnyRoot(probePath)) {
          throw new Error(`Refusing outDir traversing symbolic link inside projectRoot: ${resolvedOutDir}`);
        }
      } else if (!ancestorStat.isDirectory()) {
        throw new Error(`Refusing outDir under non-directory path: ${resolvedOutDir}`);
      }

      if (isInsideAnyRoot(probePath)) {
        let cur = probePath;
        while (isInsideAnyRoot(cur)) {
          const curStat = lstatSync(cur);
          if (curStat.isSymbolicLink()) {
            throw new Error(`Refusing outDir traversing symbolic link inside projectRoot: ${resolvedOutDir}`);
          }
          const parent = dirname(cur);
          if (normalizeKey(parent) === normalizeKey(cur)) {
            break;
          }
          cur = parent;
        }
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
    }
  }

  return resolvedOutDir;
}

export function runCleanViteBuild(
  projectRoot: string,
  options: CleanBuildOptions = {},
): CleanBuildResult {
  const resolvedRoot = resolve(projectRoot);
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
    if (existsSync(resolvedOutDir) && statSync(resolvedOutDir).isDirectory()) {
      inventory = collectDirectoryInventory(resolvedOutDir, {
        computeGzip: true,
        ...(options.reuseGzipFrom !== undefined ? { reuseGzipFrom: options.reuseGzipFrom } : {}),
        ...(options.onGzipBuffer !== undefined ? { onGzipBuffer: options.onGzipBuffer } : {}),
      });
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

  const resolvedRoot = resolve(projectRoot);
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
