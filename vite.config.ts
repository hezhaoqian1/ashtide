import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type HtmlTagDescriptor, type Plugin, type UserConfig } from 'vite';
import { minifyInlineClassicScriptsInHtml } from './tools/release/html-minify.ts';
import {
  readEnvCaseAware,
  resolveBuildIdentity,
  type BuildIdentity,
} from './tools/release/version.ts';

export const DEFAULT_SERVER_PORT = 16782;
export const DEFAULT_BASE_PATH = './';
export const DEFAULT_PHASER_MODE = 'slim' as const;
export type PhaserBuildMode = 'slim' | 'full';
export const CONFIG_ROOT = dirname(fileURLToPath(import.meta.url));
export const PHASER_SLIM_ENTRY = resolve(CONFIG_ROOT, 'tools/release/phaser-slim.js');
export const PHASER_SLIM_PIPELINE_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-pipeline-manager.cjs',
);
export const PHASER_SLIM_FX_STUB = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-fx-stub.cjs',
);
export const PHASER_SLIM_TEXTURE_PARSERS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-texture-parsers.cjs',
);
export const PHASER_SLIM_DYNAMIC_TEXTURE_STUB = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-dynamic-texture-stub.cjs',
);
export const PHASER_SLIM_GENERATE_TEXTURE_STUB = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-generate-texture-stub.cjs',
);
export const PHASER_SLIM_ANIMATION_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-animation-manager.cjs',
);
export const PHASER_SLIM_MATH = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-math.cjs',
);
export const PHASER_SLIM_CAMERA_EFFECTS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-camera-effects.cjs',
);
export const PHASER_SLIM_MATRIX4 = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-matrix4.cjs',
);
export const PHASER_SLIM_DEVICE_VIDEO = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-device-video.cjs',
);
export const PHASER_SLIM_DEVICE_AUDIO = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-device-audio.cjs',
);
export const PHASER_SLIM_DEBUG_HEADER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-debug-header.cjs',
);
export const PHASER_SLIM_COMPONENTS_INDEX = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-components-index.cjs',
);
export const PHASER_SLIM_MASK = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-mask.cjs',
);
export const PHASER_SLIM_ARRAY_UTILS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-array-utils.cjs',
);
export const PHASER_SLIM_DATA_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-data-manager.cjs',
);
export const PHASER_SLIM_CACHE_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-cache-manager.cjs',
);
export const PHASER_SLIM_KEY_COMBO = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-key-combo.cjs',
);
export const PHASER_SLIM_SNAPSHOT_STUB = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-snapshot-stub.cjs',
);
export const PHASER_SLIM_GEOM_CIRCLE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-geom-circle.cjs',
);
export const PHASER_SLIM_GEOM_ELLIPSE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-geom-ellipse.cjs',
);
export const PHASER_SLIM_GEOM_TRIANGLE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-geom-triangle.cjs',
);
const UNSAFE_BASE_PATH_REGEX = /[\x00-\x1f\x7f"'<>\\]/;
const PHASER_SLIM_INTERNAL_SPECIFIER_REGEX =
  /(?:^|\/)(?:PipelineManager|FX|DynamicTexture|GenerateTexture|AnimationManager|Matrix4|Video|Audio|DebugHeader|Mask|DataManager|CacheManager|KeyCombo|WebGLSnapshot|CanvasSnapshot|Circle|Ellipse|Triangle|Contains|(?:parsers|math|effects|components|array)(?:\/index)?)(?:\.js)?\/?$/;
const PHASER_INTERNAL_PIPELINE_MANAGER_SUFFIX =
  '/node_modules/phaser/src/renderer/webgl/PipelineManager.js';
const PHASER_INTERNAL_FX_COMPONENT_SUFFIX =
  '/node_modules/phaser/src/gameobjects/components/FX.js';
const PHASER_INTERNAL_TEXTURE_PARSERS_SUFFIX =
  '/node_modules/phaser/src/textures/parsers/index.js';
const PHASER_INTERNAL_DYNAMIC_TEXTURE_SUFFIX =
  '/node_modules/phaser/src/textures/DynamicTexture.js';
const PHASER_INTERNAL_GENERATE_TEXTURE_SUFFIX =
  '/node_modules/phaser/src/create/GenerateTexture.js';
const PHASER_INTERNAL_ANIMATION_MANAGER_SUFFIX =
  '/node_modules/phaser/src/animations/AnimationManager.js';
const PHASER_INTERNAL_MATH_INDEX_SUFFIX =
  '/node_modules/phaser/src/math/index.js';
const PHASER_INTERNAL_CAMERA_EFFECTS_SUFFIX =
  '/node_modules/phaser/src/cameras/2d/effects/index.js';
const PHASER_INTERNAL_MATRIX4_SUFFIX =
  '/node_modules/phaser/src/math/Matrix4.js';
const PHASER_INTERNAL_DEVICE_VIDEO_SUFFIX =
  '/node_modules/phaser/src/device/Video.js';
const PHASER_INTERNAL_DEVICE_AUDIO_SUFFIX =
  '/node_modules/phaser/src/device/Audio.js';
const PHASER_INTERNAL_DEBUG_HEADER_SUFFIX =
  '/node_modules/phaser/src/core/DebugHeader.js';
const PHASER_INTERNAL_COMPONENTS_INDEX_SUFFIX =
  '/node_modules/phaser/src/gameobjects/components/index.js';
const PHASER_INTERNAL_MASK_COMPONENT_SUFFIX =
  '/node_modules/phaser/src/gameobjects/components/Mask.js';
const PHASER_INTERNAL_ARRAY_UTILS_SUFFIX =
  '/node_modules/phaser/src/utils/array/index.js';
const PHASER_INTERNAL_DATA_MANAGER_SUFFIX =
  '/node_modules/phaser/src/data/DataManager.js';
const PHASER_INTERNAL_CACHE_MANAGER_SUFFIX =
  '/node_modules/phaser/src/cache/CacheManager.js';
const PHASER_INTERNAL_KEY_COMBO_SUFFIX =
  '/node_modules/phaser/src/input/keyboard/combo/KeyCombo.js';
const PHASER_INTERNAL_WEBGL_SNAPSHOT_SUFFIX =
  '/node_modules/phaser/src/renderer/snapshot/WebGLSnapshot.js';
const PHASER_INTERNAL_CANVAS_SNAPSHOT_SUFFIX =
  '/node_modules/phaser/src/renderer/snapshot/CanvasSnapshot.js';
const PHASER_INTERNAL_GEOM_CIRCLE_SUFFIX =
  '/node_modules/phaser/src/geom/circle/Circle.js';
const PHASER_INTERNAL_GEOM_CIRCLE_CONTAINS_SUFFIX =
  '/node_modules/phaser/src/geom/circle/Contains.js';
const PHASER_INTERNAL_GEOM_ELLIPSE_SUFFIX =
  '/node_modules/phaser/src/geom/ellipse/Ellipse.js';
const PHASER_INTERNAL_GEOM_ELLIPSE_CONTAINS_SUFFIX =
  '/node_modules/phaser/src/geom/ellipse/Contains.js';
const PHASER_INTERNAL_GEOM_TRIANGLE_SUFFIX =
  '/node_modules/phaser/src/geom/triangle/Triangle.js';
const PHASER_INTERNAL_GEOM_TRIANGLE_CONTAINS_SUFFIX =
  '/node_modules/phaser/src/geom/triangle/Contains.js';

export const PHASER_SLIM_DEFINES: Readonly<Record<string, string>> = Object.freeze({
  'typeof CANVAS_RENDERER': 'true',
  'typeof WEBGL_RENDERER': 'true',
  'typeof WEBGL_DEBUG': 'false',
  'typeof EXPERIMENTAL': 'false',
  'typeof PLUGIN_3D': 'false',
  'typeof PLUGIN_CAMERA3D': 'false',
  'typeof PLUGIN_FBINSTANT': 'false',
  'typeof FEATURE_SOUND': 'false',
});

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

export function resolvePhaserMode(rawMode: string | undefined): PhaserBuildMode {
  if (typeof rawMode !== 'string') {
    return DEFAULT_PHASER_MODE;
  }
  const normalized = rawMode.trim().toLowerCase();
  if (normalized.length === 0) {
    return DEFAULT_PHASER_MODE;
  }
  if (normalized === 'slim' || normalized === 'full') {
    return normalized;
  }
  throw new Error(
    `Invalid ASHTIDE_PHASER_MODE "${rawMode}": expected "slim" or "full"`,
  );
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

export function createHtmlInlineScriptMinifyPlugin(): Plugin {
  return {
    name: 'ashtide-html-inline-minify',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string): string {
        return minifyInlineClassicScriptsInHtml(html);
      },
    },
  };
}

function normalizePosixModulePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').split('?', 1)[0] ?? '';
}

export function createPhaserSlimInternalsPlugin(projectRoot: string = CONFIG_ROOT): Plugin {
  const slimPipelineManager = resolve(
    projectRoot,
    'tools/release/phaser-slim-pipeline-manager.cjs',
  );
  const slimFxStub = resolve(projectRoot, 'tools/release/phaser-slim-fx-stub.cjs');
  const slimTextureParsers = resolve(
    projectRoot,
    'tools/release/phaser-slim-texture-parsers.cjs',
  );
  const slimDynamicTextureStub = resolve(
    projectRoot,
    'tools/release/phaser-slim-dynamic-texture-stub.cjs',
  );
  const slimGenerateTextureStub = resolve(
    projectRoot,
    'tools/release/phaser-slim-generate-texture-stub.cjs',
  );
  const slimAnimationManager = resolve(
    projectRoot,
    'tools/release/phaser-slim-animation-manager.cjs',
  );
  const slimMath = resolve(projectRoot, 'tools/release/phaser-slim-math.cjs');
  const slimCameraEffects = resolve(
    projectRoot,
    'tools/release/phaser-slim-camera-effects.cjs',
  );
  const slimMatrix4 = resolve(projectRoot, 'tools/release/phaser-slim-matrix4.cjs');
  const slimDeviceVideo = resolve(
    projectRoot,
    'tools/release/phaser-slim-device-video.cjs',
  );
  const slimDeviceAudio = resolve(
    projectRoot,
    'tools/release/phaser-slim-device-audio.cjs',
  );
  const slimDebugHeader = resolve(
    projectRoot,
    'tools/release/phaser-slim-debug-header.cjs',
  );
  const slimComponentsIndex = resolve(
    projectRoot,
    'tools/release/phaser-slim-components-index.cjs',
  );
  const slimMask = resolve(projectRoot, 'tools/release/phaser-slim-mask.cjs');
  const slimArrayUtils = resolve(projectRoot, 'tools/release/phaser-slim-array-utils.cjs');
  const slimDataManager = resolve(projectRoot, 'tools/release/phaser-slim-data-manager.cjs');
  const slimCacheManager = resolve(projectRoot, 'tools/release/phaser-slim-cache-manager.cjs');
  const slimKeyCombo = resolve(projectRoot, 'tools/release/phaser-slim-key-combo.cjs');
  const slimSnapshotStub = resolve(projectRoot, 'tools/release/phaser-slim-snapshot-stub.cjs');
  const slimGeomCircle = resolve(projectRoot, 'tools/release/phaser-slim-geom-circle.cjs');
  const slimGeomEllipse = resolve(projectRoot, 'tools/release/phaser-slim-geom-ellipse.cjs');
  const slimGeomTriangle = resolve(projectRoot, 'tools/release/phaser-slim-geom-triangle.cjs');

  return {
    name: 'ashtide-phaser-slim-internals',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer) {
        return null;
      }
      const normalizedImporter = normalizePosixModulePath(importer);
      if (!normalizedImporter.includes('/node_modules/phaser/src/')) {
        return null;
      }
      const normalizedSource = normalizePosixModulePath(source);
      if (!PHASER_SLIM_INTERNAL_SPECIFIER_REGEX.test(normalizedSource)) {
        return null;
      }
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) {
        return null;
      }
      const resolvedPath = normalizePosixModulePath(resolved.id);
      if (resolvedPath.endsWith(PHASER_INTERNAL_PIPELINE_MANAGER_SUFFIX)) {
        return slimPipelineManager;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_FX_COMPONENT_SUFFIX)) {
        return slimFxStub;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_TEXTURE_PARSERS_SUFFIX)) {
        return slimTextureParsers;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_DYNAMIC_TEXTURE_SUFFIX)) {
        return slimDynamicTextureStub;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_GENERATE_TEXTURE_SUFFIX)) {
        return slimGenerateTextureStub;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_ANIMATION_MANAGER_SUFFIX)) {
        return slimAnimationManager;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_MATH_INDEX_SUFFIX)) {
        return slimMath;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_CAMERA_EFFECTS_SUFFIX)) {
        return slimCameraEffects;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_MATRIX4_SUFFIX)) {
        return slimMatrix4;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_DEVICE_VIDEO_SUFFIX)) {
        return slimDeviceVideo;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_DEVICE_AUDIO_SUFFIX)) {
        return slimDeviceAudio;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_DEBUG_HEADER_SUFFIX)) {
        return slimDebugHeader;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_COMPONENTS_INDEX_SUFFIX)) {
        return slimComponentsIndex;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_MASK_COMPONENT_SUFFIX)) {
        return slimMask;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_ARRAY_UTILS_SUFFIX)) {
        return slimArrayUtils;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_DATA_MANAGER_SUFFIX)) {
        return slimDataManager;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_CACHE_MANAGER_SUFFIX)) {
        return slimCacheManager;
      }
      if (resolvedPath.endsWith(PHASER_INTERNAL_KEY_COMBO_SUFFIX)) {
        return slimKeyCombo;
      }
      if (
        resolvedPath.endsWith(PHASER_INTERNAL_WEBGL_SNAPSHOT_SUFFIX) ||
        resolvedPath.endsWith(PHASER_INTERNAL_CANVAS_SNAPSHOT_SUFFIX)
      ) {
        return slimSnapshotStub;
      }
      if (
        resolvedPath.endsWith(PHASER_INTERNAL_GEOM_CIRCLE_SUFFIX) ||
        resolvedPath.endsWith(PHASER_INTERNAL_GEOM_CIRCLE_CONTAINS_SUFFIX)
      ) {
        return slimGeomCircle;
      }
      if (
        resolvedPath.endsWith(PHASER_INTERNAL_GEOM_ELLIPSE_SUFFIX) ||
        resolvedPath.endsWith(PHASER_INTERNAL_GEOM_ELLIPSE_CONTAINS_SUFFIX)
      ) {
        return slimGeomEllipse;
      }
      if (
        resolvedPath.endsWith(PHASER_INTERNAL_GEOM_TRIANGLE_SUFFIX) ||
        resolvedPath.endsWith(PHASER_INTERNAL_GEOM_TRIANGLE_CONTAINS_SUFFIX)
      ) {
        return slimGeomTriangle;
      }
      return null;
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
  const phaserMode = resolvePhaserMode(readEnvCaseAware(env, 'ASHTIDE_PHASER_MODE'));
  const identity = options.identity ?? resolveBuildIdentity(projectRoot, { env });

  const slimEntry = resolve(projectRoot, 'tools/release/phaser-slim.js');
  const slimConfig: Pick<UserConfig, 'resolve' | 'define' | 'optimizeDeps'> =
    phaserMode === 'slim'
      ? {
          resolve: {
            alias: [{ find: /^phaser$/, replacement: slimEntry }],
          },
          define: { ...PHASER_SLIM_DEFINES },
          optimizeDeps: {
            rolldownOptions: {
              plugins: [createPhaserSlimInternalsPlugin(projectRoot)],
              transform: {
                define: { ...PHASER_SLIM_DEFINES },
              },
            },
          },
        }
      : {};
  const plugins: Plugin[] =
    phaserMode === 'slim'
      ? [
          createBuildMetaPlugin(identity),
          createHtmlInlineScriptMinifyPlugin(),
          createPhaserSlimInternalsPlugin(projectRoot),
        ]
      : [createBuildMetaPlugin(identity), createHtmlInlineScriptMinifyPlugin()];

  return {
    base,
    ...slimConfig,
    plugins,
    build: {
      outDir: 'dist',
      target: 'es2022',
      sourcemap: false,
      assetsInlineLimit: 0,
      reportCompressedSize: true,
      // Slim Phaser Round-4A Batch 2 (WebGL+Canvas2D; unused FX/Utility pipelines, atlas parsers,
      // DynamicTexture, GenerateTexture, AnimationManager, math 3D/easing, Camera2D effects,
      // Matrix4/Vector3 3D, Device Video/Audio/DebugHeader, PathFollower/Texture, Mask,
      // Utils.Array matrix/unused helpers, DataManager, CacheManager, KeyCombo, Snapshot &
      // Geom Circle/Ellipse/Triangle pruned) is ~355 kB while main game chunks (AshtideScene
      // ~846 kB, game-sim ~781 kB) sit well below 1024 kB; 1024 kB keeps zero warnings on healthy
      // 4-chunk builds while still warning if full stock Phaser (~1.19 MB) or collapsed chunks leak back.
      chunkSizeWarningLimit: 1024,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'phaser-engine',
                test: /[\\/](?:node_modules[\\/](?:phaser|eventemitter3)[\\/]|tools[\\/]release[\\/]phaser-slim(?:-[a-z0-9-]+)?\.(?:js|cjs)(?:$|\?))/,
                priority: 30,
              },
              {
                name: 'game-sim',
                test: /[\\/]src[\\/](?:sim|data|meta|audio)[\\/]/,
                priority: 20,
              },
              {
                name: 'game-render',
                test: /[\\/]src[\\/]render[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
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
