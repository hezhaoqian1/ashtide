import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type HtmlTagDescriptor, type Plugin, type UserConfig } from 'vite';
import {
  readEnvCaseAware,
  resolveBuildIdentity,
  type BuildIdentity,
} from './tools/release/version.ts';

export const DEFAULT_SERVER_PORT = 16782;
export const DEFAULT_BASE_PATH = './';
export const CONFIG_ROOT = dirname(fileURLToPath(import.meta.url));
const UNSAFE_BASE_PATH_REGEX = /[\x00-\x1f\x7f"'<>\\]/;

export interface CreateAshtideViteConfigOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly projectRoot?: string;
  readonly identity?: BuildIdentity;
}

export function resolveServerPort(rawPort: string | number | undefined): number {
  if (typeof rawPort === 'number') {
    return Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535
      ? rawPort
      : DEFAULT_SERVER_PORT;
  }
  if (typeof rawPort !== 'string') {
    return DEFAULT_SERVER_PORT;
  }
  const trimmed = rawPort.trim();
  if (!/^\d+$/.test(trimmed)) {
    return DEFAULT_SERVER_PORT;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535
    ? parsed
    : DEFAULT_SERVER_PORT;
}

export function resolveBasePath(rawBase: string | undefined): string {
  if (typeof rawBase !== 'string') {
    return DEFAULT_BASE_PATH;
  }
  const trimmed = rawBase.trim();
  if (trimmed.length === 0) {
    return DEFAULT_BASE_PATH;
  }
  if (UNSAFE_BASE_PATH_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid ASHTIDE_BASE "${rawBase}": must not contain quotes, angle brackets, backslashes, or control characters`,
    );
  }
  return trimmed;
}

function escapeHtmlAttrValue(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface AshtideRuntimeBuildInfo {
  readonly version: string;
  readonly packageVersion: string;
  readonly commit: string;
  readonly shortCommit: string;
  readonly branch: string;
  readonly dirty: boolean;
  readonly buildEpoch: string;
}

export function createBuildMetaTags(identity: BuildIdentity): HtmlTagDescriptor[] {
  return [
    {
      tag: 'meta',
      attrs: { name: 'ashtide-version', content: escapeHtmlAttrValue(identity.versionTag) },
      injectTo: 'head',
    },
    {
      tag: 'meta',
      attrs: { name: 'ashtide-commit', content: escapeHtmlAttrValue(identity.git.shortSha) },
      injectTo: 'head',
    },
    {
      tag: 'meta',
      attrs: { name: 'ashtide-build-epoch', content: escapeHtmlAttrValue(identity.buildDateIso) },
      injectTo: 'head',
    },
  ];
}

function serializeSafeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function createRuntimeBuildInfo(identity: BuildIdentity): AshtideRuntimeBuildInfo {
  return {
    version: identity.versionTag,
    packageVersion: identity.packageVersion,
    commit: identity.git.commitSha,
    shortCommit: identity.git.shortSha,
    branch: identity.git.branch,
    dirty: identity.git.dirty,
    buildEpoch: identity.buildDateIso,
  };
}

export function createBuildRuntimeScriptTag(identity: BuildIdentity): HtmlTagDescriptor {
  const payload = serializeSafeInlineJson(createRuntimeBuildInfo(identity));
  return {
    tag: 'script',
    children: `Object.defineProperty(window,"__ASHTIDE_BUILD__",{value:Object.freeze(${payload}),writable:false,configurable:false,enumerable:true});`,
    injectTo: 'head',
  };
}

export function createBuildMetaPlugin(identity: BuildIdentity): Plugin {
  return {
    name: 'ashtide-build-meta',
    transformIndexHtml(): HtmlTagDescriptor[] {
      return [...createBuildMetaTags(identity), createBuildRuntimeScriptTag(identity)];
    },
  };
}

export function createAshtideViteConfig(
  options: CreateAshtideViteConfigOptions = {},
): UserConfig {
  const env = options.env ?? process.env;
  const projectRoot = options.projectRoot ?? CONFIG_ROOT;
  const base = resolveBasePath(readEnvCaseAware(env, 'ASHTIDE_BASE'));
  const port = resolveServerPort(readEnvCaseAware(env, 'PORT'));
  const identity = options.identity ?? resolveBuildIdentity(projectRoot, { env });

  return {
    base,
    plugins: [createBuildMetaPlugin(identity)],
    build: {
      outDir: 'dist',
      target: 'es2022',
      sourcemap: false,
      assetsInlineLimit: 0,
      reportCompressedSize: true,
    },
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
    },
    preview: {
      host: '127.0.0.1',
      port,
      strictPort: true,
    },
  };
}

export default defineConfig(() => createAshtideViteConfig());
