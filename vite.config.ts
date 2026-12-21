import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type HtmlTagDescriptor, type Plugin, type UserConfig } from 'vite';
import { minifyInlineClassicScriptsInHtml } from './tools/release/html-minify.ts';
import {
  PHASER_SLIM_EVENT_BARRELS,
  PHASER_SLIM_EVENT_VIRTUAL_PREFIX,
} from './tools/release/phaser-slim-event-barrels.ts';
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
export const PHASER_SLIM_GEOM_RECTANGLE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-geom-rectangle.cjs',
);
export const PHASER_SLIM_COLOR = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-color.cjs',
);
export const PHASER_SLIM_VALUE_TO_COLOR = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-value-to-color.cjs',
);
export const PHASER_SLIM_POST_PIPELINE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-post-pipeline.cjs',
);
export const PHASER_SLIM_MAP = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-map.cjs',
);
export const PHASER_SLIM_CANVAS_FEATURES = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-canvas-features.cjs',
);
export const PHASER_SLIM_STABLE_SORT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-stable-sort.cjs',
);
export const PHASER_SLIM_LIST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-list.cjs',
);
export const PHASER_SLIM_LOADER_EVENTS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-loader-events.cjs',
);
export const PHASER_SLIM_GET_PHYSICS_PLUGINS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-physics-plugins.cjs',
);
export const PHASER_SLIM_CREATE_DOM_CONTAINER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-create-dom-container.cjs',
);
export const PHASER_SLIM_GET_BOUNDS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-bounds.cjs',
);
export const PHASER_SLIM_VECTOR2 = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-vector2.cjs',
);
export const PHASER_SLIM_UPDATE_LIST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-update-list.cjs',
);
export const PHASER_SLIM_FULLSCREEN = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-fullscreen.cjs',
);
export const PHASER_SLIM_SCENE_PLUGIN = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scene-plugin.cjs',
);
export const PHASER_SLIM_CAMERA = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-camera.cjs',
);
export const PHASER_SLIM_INPUT_PLUGIN = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-input-plugin.cjs',
);
export const PHASER_SLIM_PLUGIN_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-plugin-manager.cjs',
);
export const PHASER_SLIM_FEATURES = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-features.cjs',
);
export const PHASER_SLIM_TO_JSON = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-to-json.cjs',
);
export const PHASER_SLIM_SCENE_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scene-manager.cjs',
);
export const PHASER_SLIM_SCALE_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scale-manager.cjs',
);
export const PHASER_SLIM_CAMERA_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-camera-manager.cjs',
);
export const PHASER_SLIM_BASE_CAMERA = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-base-camera.cjs',
);
export const PHASER_SLIM_TEXTURE_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-texture-manager.cjs',
);
export const PHASER_SLIM_CANVAS_TEXTURE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-canvas-texture.cjs',
);
export const PHASER_SLIM_INPUT_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-input-manager.cjs',
);
export const PHASER_SLIM_MOUSE_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-mouse-manager.cjs',
);
export const PHASER_SLIM_TOUCH_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-touch-manager.cjs',
);
export const PHASER_SLIM_KEYBOARD_MANAGER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-keyboard-manager.cjs',
);
export const PHASER_SLIM_POINTER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-pointer.cjs',
);
export const PHASER_SLIM_CONFIG = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-config.cjs',
);
export const PHASER_SLIM_VISIBILITY_HANDLER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-visibility-handler.cjs',
);
export const PHASER_SLIM_TIME_STEP = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-time-step.cjs',
);
export const PHASER_SLIM_RAF = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-raf.cjs',
);
export const PHASER_SLIM_KEYBOARD_PLUGIN = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-keyboard-plugin.cjs',
);
export const PHASER_SLIM_TEXT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-text.cjs',
);
export const PHASER_SLIM_TEXT_STYLE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-text-style.cjs',
);
export const PHASER_SLIM_CANVAS_RENDERER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-canvas-renderer.cjs',
);
export const PHASER_SLIM_WEBGL_RENDERER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-renderer.cjs',
);
export const PHASER_SLIM_WEBGL_PIPELINE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-pipeline.cjs',
);
export const PHASER_SLIM_MULTI_PIPELINE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-multi-pipeline.cjs',
);
export const PHASER_SLIM_WEBGL_SHADER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-shader.cjs',
);
export const PHASER_SLIM_WEBGL_PROGRAM_WRAPPER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-program-wrapper.cjs',
);
export const PHASER_SLIM_WEBGL_TEXTURE_WRAPPER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-texture-wrapper.cjs',
);
export const PHASER_SLIM_TEXTURE_SOURCE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-texture-source.cjs',
);
export const PHASER_SLIM_DEVICE_OS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-device-os.cjs',
);
export const PHASER_SLIM_DEVICE_BROWSER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-device-browser.cjs',
);
export const PHASER_SLIM_EARCUT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-earcut.cjs',
);
export const PHASER_SLIM_FRAME = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-frame.cjs',
);
export const PHASER_SLIM_TEXTURE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-texture.cjs',
);
export const PHASER_SLIM_GRAPHICS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-graphics.cjs',
);
export const PHASER_SLIM_GRAPHICS_WEBGL_RENDERER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-graphics-webgl-renderer.cjs',
);
export const PHASER_SLIM_GRAPHICS_CANVAS_RENDERER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-graphics-canvas-renderer.cjs',
);
export const PHASER_SLIM_GAME_OBJECT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-game-object.cjs',
);
export const PHASER_SLIM_SIZE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-size.cjs',
);
export const PHASER_SLIM_TRANSFORM_MATRIX = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-transform-matrix.cjs',
);
export const PHASER_SLIM_TRANSFORM = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-transform.cjs',
);
export const PHASER_SLIM_SYSTEMS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-systems.cjs',
);
export const PHASER_SLIM_DISPLAY_LIST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-display-list.cjs',
);
export const PHASER_SLIM_GAME_OBJECT_CREATOR = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-game-object-creator.cjs',
);
export const PHASER_SLIM_CANVAS_POOL = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-canvas-pool.cjs',
);
export const PHASER_SLIM_KEY = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-key.cjs',
);
export const PHASER_SLIM_WEBGL_UTILS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-utils.cjs',
);
export const PHASER_SLIM_GAME_OBJECT_FACTORY = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-game-object-factory.cjs',
);
export const PHASER_SLIM_PIPELINE_COMPONENT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-pipeline-component.cjs',
);
export const PHASER_SLIM_TEXTURE_CROP = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-texture-crop.cjs',
);
export const PHASER_SLIM_GAME = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-game.cjs',
);
export const PHASER_SLIM_CREATE_RENDERER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-create-renderer.cjs',
);
export const PHASER_SLIM_MEASURE_TEXT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-measure-text.cjs',
);
export const PHASER_SLIM_ALPHA = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-alpha.cjs',
);
export const PHASER_SLIM_ORIGIN = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-origin.cjs',
);
export const PHASER_SLIM_TINT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-tint.cjs',
);
export const PHASER_SLIM_DEPTH = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-depth.cjs',
);
export const PHASER_SLIM_GET_TEXT_SIZE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-text-size.cjs',
);
export const PHASER_SLIM_WEBGL_BUFFER_WRAPPER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-buffer-wrapper.cjs',
);
export const PHASER_SLIM_WEBGL_UNIFORM_LOCATION_WRAPPER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-uniform-location-wrapper.cjs',
);
export const PHASER_SLIM_WEBGL_ATTRIB_LOCATION_WRAPPER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-attrib-location-wrapper.cjs',
);
export const PHASER_SLIM_MOBILE_PIPELINE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-mobile-pipeline.cjs',
);
export const PHASER_SLIM_SIZE_COMPONENT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-size-component.cjs',
);
export const PHASER_SLIM_COMPUTED_SIZE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-computed-size.cjs',
);
export const PHASER_SLIM_CROP = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-crop.cjs',
);
export const PHASER_SLIM_FLIP = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-flip.cjs',
);
export const PHASER_SLIM_ALPHA_SINGLE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-alpha-single.cjs',
);
export const PHASER_SLIM_BLEND_MODE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-blend-mode.cjs',
);
export const PHASER_SLIM_IMAGE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-image.cjs',
);
export const PHASER_SLIM_GET_CALC_MATRIX = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-calc-matrix.cjs',
);
export const PHASER_SLIM_TEXT_WEBGL_RENDERER = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-text-webgl-renderer.cjs',
);
export const PHASER_SLIM_CLASS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-class.cjs',
);
export const PHASER_SLIM_PLUGIN_CACHE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-plugin-cache.cjs',
);
export const PHASER_SLIM_INPUT_PLUGIN_CACHE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-input-plugin-cache.cjs',
);
export const PHASER_SLIM_GET_VALUE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-value.cjs',
);
export const PHASER_SLIM_EXTEND = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-extend.cjs',
);
export const PHASER_SLIM_GET_INNER_HEIGHT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-inner-height.cjs',
);
export const PHASER_SLIM_SCENE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scene.cjs',
);
export const PHASER_SLIM_ARRAY_REMOVE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-array-remove.cjs',
);
export const PHASER_SLIM_ARRAY_EACH = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-array-each.cjs',
);
export const PHASER_SLIM_VISIBLE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-visible.cjs',
);
export const PHASER_SLIM_SCROLL_FACTOR = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scroll-factor.cjs',
);
export const PHASER_SLIM_GET_TARGET = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-target.cjs',
);
export const PHASER_SLIM_SCALE_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scale-const.cjs',
);
export const PHASER_SLIM_SCALE_INDEX = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scale-index.cjs',
);
export const PHASER_SLIM_TEXTURES_INDEX = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-textures-index.cjs',
);
export const PHASER_SLIM_DEFAULT_PLUGINS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-default-plugins.cjs',
);
export const PHASER_SLIM_GET_FAST_VALUE = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-fast-value.cjs',
);
export const PHASER_SLIM_UUID = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-uuid.cjs',
);
export const PHASER_SLIM_IS_SIZE_POWER_OF_TWO = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-is-size-power-of-two.cjs',
);
export const PHASER_SLIM_GET_SCREEN_ORIENTATION = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-get-screen-orientation.cjs',
);
export const PHASER_SLIM_DEVICE_INPUT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-device-input.cjs',
);
export const PHASER_SLIM_MULTI_FRAG = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-multi-frag.cjs',
);
export const PHASER_SLIM_MULTI_VERT = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-multi-vert.cjs',
);
export const PHASER_SLIM_KEY_CODES = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-key-codes.cjs',
);
export const PHASER_SLIM_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-const.cjs',
);
export const PHASER_SLIM_PIPELINES_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-pipelines-const.cjs',
);
export const PHASER_SLIM_WEBGL_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-webgl-const.cjs',
);
export const PHASER_SLIM_GRAPHICS_COMMANDS = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-graphics-commands.cjs',
);
export const PHASER_SLIM_MATH_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-math-const.cjs',
);
export const PHASER_SLIM_INPUT_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-input-const.cjs',
);
export const PHASER_SLIM_SCENE_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-scene-const.cjs',
);
export const PHASER_SLIM_GEOM_CONST = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-geom-const.cjs',
);
export const PHASER_SLIM_DEVICE_INDEX = resolve(
  CONFIG_ROOT,
  'tools/release/phaser-slim-device-index.cjs',
);
export { PHASER_SLIM_EVENT_BARRELS, PHASER_SLIM_EVENT_VIRTUAL_PREFIX };
const PHASER_SLIM_CONST_VIRTUAL_PREFIX = '\0ashtide-phaser-slim-const:';
const PHASER_SLIM_CONST_REEXPORTS: Readonly<Record<string, string>> = Object.freeze({
  'renderer/BlendModes.js': 'BlendModes',
  'renderer/ScaleModes.js': 'ScaleModes',
});
const UNSAFE_BASE_PATH_REGEX = /[\x00-\x1f\x7f"'<>\\]/;
const PHASER_SRC_MARKER = '/node_modules/phaser/src/';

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

function normalizePosixSubpath(rawPath: string): string {
  const parts = rawPath.split('/');
  const stack: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const seg = parts[i]!;
    if (seg === '' || seg === '.') {
      continue;
    }
    if (seg === '..') {
      if (stack.length === 0 || stack[stack.length - 1] === '..') {
        stack.push('..');
      } else {
        stack.pop();
      }
      continue;
    }
    stack.push(seg);
  }
  return stack.join('/');
}

function getPosixDirname(subpath: string): string {
  const lastSlash = subpath.lastIndexOf('/');
  return lastSlash < 0 ? '' : subpath.slice(0, lastSlash);
}

export interface CreatePhaserSlimInternalsPluginOptions {
  readonly apply?: 'build';
}

export function createPhaserSlimInternalsPlugin(
  projectRoot: string = CONFIG_ROOT,
  options: CreatePhaserSlimInternalsPluginOptions = {},
): Plugin {
  const resolveSlimTarget = (relPath: string): string =>
    normalizePosixModulePath(resolve(projectRoot, relPath));
  const slimToolsDirPrefix = `${normalizePosixModulePath(resolve(projectRoot, 'tools/release'))}/`;
  const slimToolsDirPrefixLower = slimToolsDirPrefix.toLowerCase();
  const isWin32 = process.platform === 'win32';
  const SLIM_RELATIVE_CJS_RE = /^\.\/phaser-slim-[a-z0-9-]+\.cjs$/;
  const VITE_ASSET_QUERY_RE = /[?&](?:raw|url|inline|worker|sharedworker)(?:=|&|$)/;

  const slimPipelineManager = resolveSlimTarget('tools/release/phaser-slim-pipeline-manager.cjs');
  const slimFxStub = resolveSlimTarget('tools/release/phaser-slim-fx-stub.cjs');
  const slimTextureParsers = resolveSlimTarget('tools/release/phaser-slim-texture-parsers.cjs');
  const slimDynamicTextureStub = resolveSlimTarget('tools/release/phaser-slim-dynamic-texture-stub.cjs');
  const slimGenerateTextureStub = resolveSlimTarget('tools/release/phaser-slim-generate-texture-stub.cjs');
  const slimAnimationManager = resolveSlimTarget('tools/release/phaser-slim-animation-manager.cjs');
  const slimMath = resolveSlimTarget('tools/release/phaser-slim-math.cjs');
  const slimCameraEffects = resolveSlimTarget('tools/release/phaser-slim-camera-effects.cjs');
  const slimMatrix4 = resolveSlimTarget('tools/release/phaser-slim-matrix4.cjs');
  const slimDeviceVideo = resolveSlimTarget('tools/release/phaser-slim-device-video.cjs');
  const slimDeviceAudio = resolveSlimTarget('tools/release/phaser-slim-device-audio.cjs');
  const slimDebugHeader = resolveSlimTarget('tools/release/phaser-slim-debug-header.cjs');
  const slimComponentsIndex = resolveSlimTarget('tools/release/phaser-slim-components-index.cjs');
  const slimMask = resolveSlimTarget('tools/release/phaser-slim-mask.cjs');
  const slimArrayUtils = resolveSlimTarget('tools/release/phaser-slim-array-utils.cjs');
  const slimDataManager = resolveSlimTarget('tools/release/phaser-slim-data-manager.cjs');
  const slimCacheManager = resolveSlimTarget('tools/release/phaser-slim-cache-manager.cjs');
  const slimKeyCombo = resolveSlimTarget('tools/release/phaser-slim-key-combo.cjs');
  const slimSnapshotStub = resolveSlimTarget('tools/release/phaser-slim-snapshot-stub.cjs');
  const slimGeomCircle = resolveSlimTarget('tools/release/phaser-slim-geom-circle.cjs');
  const slimGeomEllipse = resolveSlimTarget('tools/release/phaser-slim-geom-ellipse.cjs');
  const slimGeomTriangle = resolveSlimTarget('tools/release/phaser-slim-geom-triangle.cjs');
  const slimGeomRectangle = resolveSlimTarget('tools/release/phaser-slim-geom-rectangle.cjs');
  const slimColor = resolveSlimTarget('tools/release/phaser-slim-color.cjs');
  const slimValueToColor = resolveSlimTarget('tools/release/phaser-slim-value-to-color.cjs');
  const slimPostPipeline = resolveSlimTarget('tools/release/phaser-slim-post-pipeline.cjs');
  const slimMap = resolveSlimTarget('tools/release/phaser-slim-map.cjs');
  const slimCanvasFeatures = resolveSlimTarget('tools/release/phaser-slim-canvas-features.cjs');
  const slimStableSort = resolveSlimTarget('tools/release/phaser-slim-stable-sort.cjs');
  const slimList = resolveSlimTarget('tools/release/phaser-slim-list.cjs');
  const slimLoaderEvents = resolveSlimTarget('tools/release/phaser-slim-loader-events.cjs');
  const slimGetPhysicsPlugins = resolveSlimTarget('tools/release/phaser-slim-get-physics-plugins.cjs');
  const slimCreateDomContainer = resolveSlimTarget('tools/release/phaser-slim-create-dom-container.cjs');
  const slimGetBounds = resolveSlimTarget('tools/release/phaser-slim-get-bounds.cjs');
  const slimVector2 = resolveSlimTarget('tools/release/phaser-slim-vector2.cjs');
  const slimUpdateList = resolveSlimTarget('tools/release/phaser-slim-update-list.cjs');
  const slimFullscreen = resolveSlimTarget('tools/release/phaser-slim-fullscreen.cjs');
  const slimScenePlugin = resolveSlimTarget('tools/release/phaser-slim-scene-plugin.cjs');
  const slimCamera = resolveSlimTarget('tools/release/phaser-slim-camera.cjs');
  const slimInputPlugin = resolveSlimTarget('tools/release/phaser-slim-input-plugin.cjs');
  const slimPluginManager = resolveSlimTarget('tools/release/phaser-slim-plugin-manager.cjs');
  const slimFeatures = resolveSlimTarget('tools/release/phaser-slim-features.cjs');
  const slimToJson = resolveSlimTarget('tools/release/phaser-slim-to-json.cjs');
  const slimSceneManager = resolveSlimTarget('tools/release/phaser-slim-scene-manager.cjs');
  const slimScaleManager = resolveSlimTarget('tools/release/phaser-slim-scale-manager.cjs');
  const slimCameraManager = resolveSlimTarget('tools/release/phaser-slim-camera-manager.cjs');
  const slimBaseCamera = resolveSlimTarget('tools/release/phaser-slim-base-camera.cjs');
  const slimTextureManager = resolveSlimTarget('tools/release/phaser-slim-texture-manager.cjs');
  const slimCanvasTexture = resolveSlimTarget('tools/release/phaser-slim-canvas-texture.cjs');
  const slimInputManager = resolveSlimTarget('tools/release/phaser-slim-input-manager.cjs');
  const slimMouseManager = resolveSlimTarget('tools/release/phaser-slim-mouse-manager.cjs');
  const slimTouchManager = resolveSlimTarget('tools/release/phaser-slim-touch-manager.cjs');
  const slimKeyboardManager = resolveSlimTarget('tools/release/phaser-slim-keyboard-manager.cjs');
  const slimPointer = resolveSlimTarget('tools/release/phaser-slim-pointer.cjs');
  const slimConfig = resolveSlimTarget('tools/release/phaser-slim-config.cjs');
  const slimVisibilityHandler = resolveSlimTarget(
    'tools/release/phaser-slim-visibility-handler.cjs',
  );
  const slimTimeStep = resolveSlimTarget('tools/release/phaser-slim-time-step.cjs');
  const slimRaf = resolveSlimTarget('tools/release/phaser-slim-raf.cjs');
  const slimKeyboardPlugin = resolveSlimTarget('tools/release/phaser-slim-keyboard-plugin.cjs');
  const slimText = resolveSlimTarget('tools/release/phaser-slim-text.cjs');
  const slimTextStyle = resolveSlimTarget('tools/release/phaser-slim-text-style.cjs');
  const slimCanvasRenderer = resolveSlimTarget('tools/release/phaser-slim-canvas-renderer.cjs');
  const slimWebGLRenderer = resolveSlimTarget('tools/release/phaser-slim-webgl-renderer.cjs');
  const slimWebGLPipeline = resolveSlimTarget('tools/release/phaser-slim-webgl-pipeline.cjs');
  const slimMultiPipeline = resolveSlimTarget('tools/release/phaser-slim-multi-pipeline.cjs');
  const slimWebGLShader = resolveSlimTarget('tools/release/phaser-slim-webgl-shader.cjs');
  const slimWebGLProgramWrapper = resolveSlimTarget(
    'tools/release/phaser-slim-webgl-program-wrapper.cjs',
  );
  const slimWebGLTextureWrapper = resolveSlimTarget(
    'tools/release/phaser-slim-webgl-texture-wrapper.cjs',
  );
  const slimTextureSource = resolveSlimTarget('tools/release/phaser-slim-texture-source.cjs');
  const slimDeviceOS = resolveSlimTarget('tools/release/phaser-slim-device-os.cjs');
  const slimDeviceBrowser = resolveSlimTarget('tools/release/phaser-slim-device-browser.cjs');
  const slimEarcut = resolveSlimTarget('tools/release/phaser-slim-earcut.cjs');
  const slimFrame = resolveSlimTarget('tools/release/phaser-slim-frame.cjs');
  const slimTexture = resolveSlimTarget('tools/release/phaser-slim-texture.cjs');
  const slimGraphics = resolveSlimTarget('tools/release/phaser-slim-graphics.cjs');
  const slimGraphicsWebGLRenderer = resolveSlimTarget(
    'tools/release/phaser-slim-graphics-webgl-renderer.cjs',
  );
  const slimGraphicsCanvasRenderer = resolveSlimTarget(
    'tools/release/phaser-slim-graphics-canvas-renderer.cjs',
  );
  const slimGameObject = resolveSlimTarget('tools/release/phaser-slim-game-object.cjs');
  const slimSize = resolveSlimTarget('tools/release/phaser-slim-size.cjs');
  const slimTransformMatrix = resolveSlimTarget('tools/release/phaser-slim-transform-matrix.cjs');
  const slimTransform = resolveSlimTarget('tools/release/phaser-slim-transform.cjs');
  const slimSystems = resolveSlimTarget('tools/release/phaser-slim-systems.cjs');
  const slimDisplayList = resolveSlimTarget('tools/release/phaser-slim-display-list.cjs');
  const slimGameObjectCreator = resolveSlimTarget(
    'tools/release/phaser-slim-game-object-creator.cjs',
  );
  const slimCanvasPool = resolveSlimTarget('tools/release/phaser-slim-canvas-pool.cjs');
  const slimKey = resolveSlimTarget('tools/release/phaser-slim-key.cjs');
  const slimWebGLUtils = resolveSlimTarget('tools/release/phaser-slim-webgl-utils.cjs');
  const slimGameObjectFactory = resolveSlimTarget(
    'tools/release/phaser-slim-game-object-factory.cjs',
  );
  const slimPipelineComponent = resolveSlimTarget(
    'tools/release/phaser-slim-pipeline-component.cjs',
  );
  const slimTextureCrop = resolveSlimTarget('tools/release/phaser-slim-texture-crop.cjs');
  const slimGame = resolveSlimTarget('tools/release/phaser-slim-game.cjs');
  const slimCreateRenderer = resolveSlimTarget('tools/release/phaser-slim-create-renderer.cjs');
  const slimMeasureText = resolveSlimTarget('tools/release/phaser-slim-measure-text.cjs');
  const slimAlpha = resolveSlimTarget('tools/release/phaser-slim-alpha.cjs');
  const slimOrigin = resolveSlimTarget('tools/release/phaser-slim-origin.cjs');
  const slimTint = resolveSlimTarget('tools/release/phaser-slim-tint.cjs');
  const slimDepth = resolveSlimTarget('tools/release/phaser-slim-depth.cjs');
  const slimGetTextSize = resolveSlimTarget('tools/release/phaser-slim-get-text-size.cjs');
  const slimWebGLBufferWrapper = resolveSlimTarget(
    'tools/release/phaser-slim-webgl-buffer-wrapper.cjs',
  );
  const slimWebGLUniformLocationWrapper = resolveSlimTarget(
    'tools/release/phaser-slim-webgl-uniform-location-wrapper.cjs',
  );
  const slimWebGLAttribLocationWrapper = resolveSlimTarget(
    'tools/release/phaser-slim-webgl-attrib-location-wrapper.cjs',
  );
  const slimMobilePipeline = resolveSlimTarget('tools/release/phaser-slim-mobile-pipeline.cjs');
  const slimSizeComponent = resolveSlimTarget('tools/release/phaser-slim-size-component.cjs');
  const slimComputedSize = resolveSlimTarget('tools/release/phaser-slim-computed-size.cjs');
  const slimCrop = resolveSlimTarget('tools/release/phaser-slim-crop.cjs');
  const slimFlip = resolveSlimTarget('tools/release/phaser-slim-flip.cjs');
  const slimAlphaSingle = resolveSlimTarget('tools/release/phaser-slim-alpha-single.cjs');
  const slimBlendMode = resolveSlimTarget('tools/release/phaser-slim-blend-mode.cjs');
  const slimImage = resolveSlimTarget('tools/release/phaser-slim-image.cjs');
  const slimGetCalcMatrix = resolveSlimTarget('tools/release/phaser-slim-get-calc-matrix.cjs');
  const slimTextWebGLRenderer = resolveSlimTarget(
    'tools/release/phaser-slim-text-webgl-renderer.cjs',
  );
  const slimClass = resolveSlimTarget('tools/release/phaser-slim-class.cjs');
  const slimPluginCache = resolveSlimTarget('tools/release/phaser-slim-plugin-cache.cjs');
  const slimInputPluginCache = resolveSlimTarget(
    'tools/release/phaser-slim-input-plugin-cache.cjs',
  );
  const slimGetValue = resolveSlimTarget('tools/release/phaser-slim-get-value.cjs');
  const slimExtend = resolveSlimTarget('tools/release/phaser-slim-extend.cjs');
  const slimGetInnerHeight = resolveSlimTarget('tools/release/phaser-slim-get-inner-height.cjs');
  const slimScene = resolveSlimTarget('tools/release/phaser-slim-scene.cjs');
  const slimArrayRemove = resolveSlimTarget('tools/release/phaser-slim-array-remove.cjs');
  const slimArrayEach = resolveSlimTarget('tools/release/phaser-slim-array-each.cjs');
  const slimVisible = resolveSlimTarget('tools/release/phaser-slim-visible.cjs');
  const slimScrollFactor = resolveSlimTarget('tools/release/phaser-slim-scroll-factor.cjs');
  const slimGetTarget = resolveSlimTarget('tools/release/phaser-slim-get-target.cjs');
  const slimScaleConst = resolveSlimTarget('tools/release/phaser-slim-scale-const.cjs');
  const slimScaleIndex = resolveSlimTarget('tools/release/phaser-slim-scale-index.cjs');
  const slimTexturesIndex = resolveSlimTarget('tools/release/phaser-slim-textures-index.cjs');
  const slimDefaultPlugins = resolveSlimTarget('tools/release/phaser-slim-default-plugins.cjs');
  const slimGetFastValue = resolveSlimTarget('tools/release/phaser-slim-get-fast-value.cjs');
  const slimUuid = resolveSlimTarget('tools/release/phaser-slim-uuid.cjs');
  const slimIsSizePowerOfTwo = resolveSlimTarget(
    'tools/release/phaser-slim-is-size-power-of-two.cjs',
  );
  const slimGetScreenOrientation = resolveSlimTarget(
    'tools/release/phaser-slim-get-screen-orientation.cjs',
  );
  const slimDeviceInput = resolveSlimTarget('tools/release/phaser-slim-device-input.cjs');
  const slimMultiFrag = resolveSlimTarget('tools/release/phaser-slim-multi-frag.cjs');
  const slimMultiVert = resolveSlimTarget('tools/release/phaser-slim-multi-vert.cjs');
  const slimKeyCodes = resolveSlimTarget('tools/release/phaser-slim-key-codes.cjs');
  const slimConst = resolveSlimTarget('tools/release/phaser-slim-const.cjs');
  const slimPipelinesConst = resolveSlimTarget('tools/release/phaser-slim-pipelines-const.cjs');
  const slimWebGLConst = resolveSlimTarget('tools/release/phaser-slim-webgl-const.cjs');
  const slimGraphicsCommands = resolveSlimTarget(
    'tools/release/phaser-slim-graphics-commands.cjs',
  );
  const slimMathConst = resolveSlimTarget('tools/release/phaser-slim-math-const.cjs');
  const slimInputConst = resolveSlimTarget('tools/release/phaser-slim-input-const.cjs');
  const slimSceneConst = resolveSlimTarget('tools/release/phaser-slim-scene-const.cjs');
  const slimGeomConst = resolveSlimTarget('tools/release/phaser-slim-geom-const.cjs');
  const slimDeviceIndex = resolveSlimTarget('tools/release/phaser-slim-device-index.cjs');

  const slimTargetMap = new Map<string, string>([
    ['renderer/webgl/PipelineManager.js', slimPipelineManager],
    ['gameobjects/components/FX.js', slimFxStub],
    ['textures/parsers/index.js', slimTextureParsers],
    ['textures/DynamicTexture.js', slimDynamicTextureStub],
    ['create/GenerateTexture.js', slimGenerateTextureStub],
    ['animations/AnimationManager.js', slimAnimationManager],
    ['math/index.js', slimMath],
    ['cameras/2d/effects/index.js', slimCameraEffects],
    ['math/Matrix4.js', slimMatrix4],
    ['device/Video.js', slimDeviceVideo],
    ['device/Audio.js', slimDeviceAudio],
    ['core/DebugHeader.js', slimDebugHeader],
    ['gameobjects/components/index.js', slimComponentsIndex],
    ['gameobjects/components/Mask.js', slimMask],
    ['utils/array/index.js', slimArrayUtils],
    ['data/DataManager.js', slimDataManager],
    ['cache/CacheManager.js', slimCacheManager],
    ['input/keyboard/combo/KeyCombo.js', slimKeyCombo],
    ['renderer/snapshot/WebGLSnapshot.js', slimSnapshotStub],
    ['renderer/snapshot/CanvasSnapshot.js', slimSnapshotStub],
    ['geom/circle/Circle.js', slimGeomCircle],
    ['geom/circle/Contains.js', slimGeomCircle],
    ['geom/ellipse/Ellipse.js', slimGeomEllipse],
    ['geom/ellipse/Contains.js', slimGeomEllipse],
    ['geom/triangle/Triangle.js', slimGeomTriangle],
    ['geom/triangle/Contains.js', slimGeomTriangle],
    ['geom/rectangle/Rectangle.js', slimGeomRectangle],
    ['display/color/Color.js', slimColor],
    ['display/color/ValueToColor.js', slimValueToColor],
    ['gameobjects/components/PostPipeline.js', slimPostPipeline],
    ['structs/Map.js', slimMap],
    ['device/CanvasFeatures.js', slimCanvasFeatures],
    ['utils/array/StableSort.js', slimStableSort],
    ['structs/List.js', slimList],
    ['loader/events/index.js', slimLoaderEvents],
    ['scene/GetPhysicsPlugins.js', slimGetPhysicsPlugins],
    ['dom/CreateDOMContainer.js', slimCreateDomContainer],
    ['gameobjects/components/GetBounds.js', slimGetBounds],
    ['math/Vector2.js', slimVector2],
    ['gameobjects/UpdateList.js', slimUpdateList],
    ['device/Fullscreen.js', slimFullscreen],
    ['scene/ScenePlugin.js', slimScenePlugin],
    ['cameras/2d/Camera.js', slimCamera],
    ['input/InputPlugin.js', slimInputPlugin],
    ['plugins/PluginManager.js', slimPluginManager],
    ['device/Features.js', slimFeatures],
    ['gameobjects/components/ToJSON.js', slimToJson],
    ['scene/SceneManager.js', slimSceneManager],
    ['scale/ScaleManager.js', slimScaleManager],
    ['cameras/2d/CameraManager.js', slimCameraManager],
    ['cameras/2d/BaseCamera.js', slimBaseCamera],
    ['textures/TextureManager.js', slimTextureManager],
    ['textures/CanvasTexture.js', slimCanvasTexture],
    ['input/InputManager.js', slimInputManager],
    ['input/mouse/MouseManager.js', slimMouseManager],
    ['input/touch/TouchManager.js', slimTouchManager],
    ['input/keyboard/KeyboardManager.js', slimKeyboardManager],
    ['input/Pointer.js', slimPointer],
    ['core/Config.js', slimConfig],
    ['core/VisibilityHandler.js', slimVisibilityHandler],
    ['core/TimeStep.js', slimTimeStep],
    ['dom/RequestAnimationFrame.js', slimRaf],
    ['input/keyboard/KeyboardPlugin.js', slimKeyboardPlugin],
    ['gameobjects/text/Text.js', slimText],
    ['gameobjects/text/TextStyle.js', slimTextStyle],
    ['renderer/canvas/CanvasRenderer.js', slimCanvasRenderer],
    ['renderer/webgl/WebGLRenderer.js', slimWebGLRenderer],
    ['renderer/webgl/WebGLPipeline.js', slimWebGLPipeline],
    ['renderer/webgl/pipelines/MultiPipeline.js', slimMultiPipeline],
    ['renderer/webgl/WebGLShader.js', slimWebGLShader],
    ['renderer/webgl/wrappers/WebGLProgramWrapper.js', slimWebGLProgramWrapper],
    ['renderer/webgl/wrappers/WebGLTextureWrapper.js', slimWebGLTextureWrapper],
    ['textures/TextureSource.js', slimTextureSource],
    ['device/OS.js', slimDeviceOS],
    ['device/Browser.js', slimDeviceBrowser],
    ['geom/polygon/Earcut.js', slimEarcut],
    ['textures/Frame.js', slimFrame],
    ['textures/Texture.js', slimTexture],
    ['gameobjects/graphics/Graphics.js', slimGraphics],
    ['gameobjects/graphics/GraphicsWebGLRenderer.js', slimGraphicsWebGLRenderer],
    ['gameobjects/graphics/GraphicsCanvasRenderer.js', slimGraphicsCanvasRenderer],
    ['gameobjects/GameObject.js', slimGameObject],
    ['structs/Size.js', slimSize],
    ['gameobjects/components/TransformMatrix.js', slimTransformMatrix],
    ['gameobjects/components/Transform.js', slimTransform],
    ['scene/Systems.js', slimSystems],
    ['gameobjects/DisplayList.js', slimDisplayList],
    ['gameobjects/GameObjectCreator.js', slimGameObjectCreator],
    ['display/canvas/CanvasPool.js', slimCanvasPool],
    ['input/keyboard/keys/Key.js', slimKey],
    ['renderer/webgl/Utils.js', slimWebGLUtils],
    ['gameobjects/GameObjectFactory.js', slimGameObjectFactory],
    ['gameobjects/components/Pipeline.js', slimPipelineComponent],
    ['gameobjects/components/TextureCrop.js', slimTextureCrop],
    ['core/Game.js', slimGame],
    ['core/CreateRenderer.js', slimCreateRenderer],
    ['gameobjects/text/MeasureText.js', slimMeasureText],
    ['gameobjects/components/Alpha.js', slimAlpha],
    ['gameobjects/components/Origin.js', slimOrigin],
    ['gameobjects/components/Tint.js', slimTint],
    ['gameobjects/components/Depth.js', slimDepth],
    ['gameobjects/text/GetTextSize.js', slimGetTextSize],
    ['renderer/webgl/wrappers/WebGLBufferWrapper.js', slimWebGLBufferWrapper],
    ['renderer/webgl/wrappers/WebGLUniformLocationWrapper.js', slimWebGLUniformLocationWrapper],
    ['renderer/webgl/wrappers/WebGLAttribLocationWrapper.js', slimWebGLAttribLocationWrapper],
    ['renderer/webgl/pipelines/MobilePipeline.js', slimMobilePipeline],
    ['gameobjects/components/Size.js', slimSizeComponent],
    ['gameobjects/components/ComputedSize.js', slimComputedSize],
    ['gameobjects/components/Crop.js', slimCrop],
    ['gameobjects/components/Flip.js', slimFlip],
    ['gameobjects/components/AlphaSingle.js', slimAlphaSingle],
    ['gameobjects/components/BlendMode.js', slimBlendMode],
    ['gameobjects/image/Image.js', slimImage],
    ['gameobjects/GetCalcMatrix.js', slimGetCalcMatrix],
    ['gameobjects/text/TextWebGLRenderer.js', slimTextWebGLRenderer],
    ['utils/Class.js', slimClass],
    ['plugins/PluginCache.js', slimPluginCache],
    ['input/InputPluginCache.js', slimInputPluginCache],
    ['utils/object/GetValue.js', slimGetValue],
    ['utils/object/Extend.js', slimExtend],
    ['dom/GetInnerHeight.js', slimGetInnerHeight],
    ['scene/Scene.js', slimScene],
    ['utils/array/Remove.js', slimArrayRemove],
    ['utils/array/Each.js', slimArrayEach],
    ['gameobjects/components/Visible.js', slimVisible],
    ['gameobjects/components/ScrollFactor.js', slimScrollFactor],
    ['dom/GetTarget.js', slimGetTarget],
    ['scale/const/index.js', slimScaleConst],
    ['scale/index.js', slimScaleIndex],
    ['textures/index.js', slimTexturesIndex],
    ['plugins/DefaultPlugins.js', slimDefaultPlugins],
    ['utils/object/GetFastValue.js', slimGetFastValue],
    ['utils/string/UUID.js', slimUuid],
    ['math/pow2/IsSizePowerOfTwo.js', slimIsSizePowerOfTwo],
    ['dom/GetScreenOrientation.js', slimGetScreenOrientation],
    ['device/Input.js', slimDeviceInput],
    ['renderer/webgl/shaders/Multi-frag.js', slimMultiFrag],
    ['renderer/webgl/shaders/Multi-vert.js', slimMultiVert],
    ['input/keyboard/keys/KeyCodes.js', slimKeyCodes],
    ['const.js', slimConst],
    ['renderer/webgl/pipelines/const.js', slimPipelinesConst],
    ['renderer/webgl/const.js', slimWebGLConst],
    ['gameobjects/graphics/Commands.js', slimGraphicsCommands],
    ['math/const.js', slimMathConst],
    ['input/const.js', slimInputConst],
    ['scene/const.js', slimSceneConst],
    ['geom/const.js', slimGeomConst],
    ['device/index.js', slimDeviceIndex],
    ...Object.keys(PHASER_SLIM_CONST_REEXPORTS).map(
      (subpath): [string, string] => [subpath, `${PHASER_SLIM_CONST_VIRTUAL_PREFIX}${subpath}`],
    ),
    ...Object.keys(PHASER_SLIM_EVENT_BARRELS).map(
      (subpath): [string, string] => [subpath, `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}${subpath}`],
    ),
  ]);

  function lookupSlimTarget(rawSubpath: string): string | null {
    const normalized = normalizePosixSubpath(rawSubpath);
    if (normalized === '..' || normalized.startsWith('../')) {
      return null;
    }
    return (
      slimTargetMap.get(normalized) ??
      slimTargetMap.get(`${normalized}.js`) ??
      slimTargetMap.get(normalized ? `${normalized}/index.js` : 'index.js') ??
      null
    );
  }

  return {
    name: 'ashtide-phaser-slim-internals',
    ...(options.apply ? { apply: options.apply } : {}),
    enforce: 'pre',
    async resolveId(source, importer) {
      if (source.startsWith(PHASER_SLIM_EVENT_VIRTUAL_PREFIX)) {
        const virtualSubpath = source.slice(PHASER_SLIM_EVENT_VIRTUAL_PREFIX.length);
        return Object.prototype.hasOwnProperty.call(PHASER_SLIM_EVENT_BARRELS, virtualSubpath)
          ? source
          : null;
      }
      if (source.startsWith(PHASER_SLIM_CONST_VIRTUAL_PREFIX)) {
        const virtualSubpath = source.slice(PHASER_SLIM_CONST_VIRTUAL_PREFIX.length);
        return Object.prototype.hasOwnProperty.call(PHASER_SLIM_CONST_REEXPORTS, virtualSubpath)
          ? source
          : null;
      }
      if (source.startsWith('\0') || VITE_ASSET_QUERY_RE.test(source)) {
        return null;
      }
      const normalizedSource = normalizePosixModulePath(source);
      if (normalizedSource.startsWith('phaser/src/')) {
        return lookupSlimTarget(normalizedSource.slice('phaser/src/'.length));
      }
      const sourceMarkerIdx = normalizedSource.lastIndexOf(PHASER_SRC_MARKER);
      if (sourceMarkerIdx >= 0) {
        return lookupSlimTarget(normalizedSource.slice(sourceMarkerIdx + PHASER_SRC_MARKER.length));
      }
      if (!importer) {
        return null;
      }
      const normalizedImporter = normalizePosixModulePath(importer);
      // Keep slim-to-slim relative requires (e.g. ./phaser-slim-color.cjs) in exact POSIX ID parity
      // across both production `vite build` and Windows dev `optimizeDeps` Rolldown passes.
      const inSlimToolsDir = isWin32
        ? normalizedImporter.toLowerCase().startsWith(slimToolsDirPrefixLower)
        : normalizedImporter.startsWith(slimToolsDirPrefix);
      if (inSlimToolsDir && SLIM_RELATIVE_CJS_RE.test(normalizedSource)) {
        return resolveSlimTarget(`tools/release/${normalizedSource.slice(2)}`);
      }
      const markerIdx = normalizedImporter.lastIndexOf(PHASER_SRC_MARKER);
      if (markerIdx < 0) {
        return null;
      }
      if (normalizedSource.startsWith('.')) {
        const importerSubpath = normalizedImporter.slice(markerIdx + PHASER_SRC_MARKER.length);
        const importerDir = getPosixDirname(importerSubpath);
        const joined = importerDir ? `${importerDir}/${normalizedSource}` : normalizedSource;
        return lookupSlimTarget(joined);
      }
      return null;
    },
    load(id) {
      if (id.startsWith(PHASER_SLIM_CONST_VIRTUAL_PREFIX)) {
        const subpath = id.slice(PHASER_SLIM_CONST_VIRTUAL_PREFIX.length);
        if (!Object.prototype.hasOwnProperty.call(PHASER_SLIM_CONST_REEXPORTS, subpath)) {
          return null;
        }
        return `module.exports=require('phaser/src/const.js').${PHASER_SLIM_CONST_REEXPORTS[subpath]};\n`;
      }
      if (!id.startsWith(PHASER_SLIM_EVENT_VIRTUAL_PREFIX)) {
        return null;
      }
      const subpath = id.slice(PHASER_SLIM_EVENT_VIRTUAL_PREFIX.length);
      if (!Object.prototype.hasOwnProperty.call(PHASER_SLIM_EVENT_BARRELS, subpath)) {
        return null;
      }
      return `module.exports=${JSON.stringify(PHASER_SLIM_EVENT_BARRELS[subpath])};\n`;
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
          // Apply top-level slim internals interception only during `vite build`: during `vite dev`
          // (and QA `vite-qa.config.ts`), bare `phaser/src/...` imports in `phaser-slim.js` MUST pass
          // through Vite's `optimizeDeps` pre-bundler (which runs this same plugin without `apply: 'build'`)
          // so every slim `.cjs` module is cleanly wrapped into browser ESM instead of leaking raw CJS.
          createPhaserSlimInternalsPlugin(projectRoot, { apply: 'build' }),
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
      // Slim Phaser Round-4K-5 (~249 kB / 243.2 KiB, -79.2% vs stock, 0 boot FBOs, 1 cold-boot WebGL shader, shared fail-loud helper + pruned GameObject/Size/TransformMatrix/Transform/Graphics/Earcut/Frame/Texture/WebGLShader/Device/Text/Renderers/Event barrels) + 7-chunk zero-cycle architectural split:
      // phaser-engine (~249 kB), game-audio (~161 kB), game-data (~195 kB), game-sim (~641 kB),
      // game-render (~761 kB), game-ui (~133 kB), and index (~976 kB) keep every chunk well below
      // 1024 kB with zero warnings while catching full stock Phaser (~1.19 MB) or collapsed chunks.
      chunkSizeWarningLimit: 1024,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'phaser-engine',
                test: /(?:^\0ashtide-phaser-slim-(?:events|const):|[\\/](?:node_modules[\\/](?:phaser|eventemitter3)[\\/]|tools[\\/]release[\\/]phaser-slim(?:-[a-z0-9-]+)?\.(?:js|cjs)(?:$|\?)))/,
                priority: 30,
              },
              {
                name: 'game-audio',
                test: /[\\/]src[\\/]audio[\\/]/,
                priority: 26,
              },
              {
                name: 'game-data',
                test: /[\\/]src[\\/]data[\\/]/,
                priority: 24,
              },
              {
                name: 'game-sim',
                test: /[\\/]src[\\/](?:sim|meta)[\\/]/,
                priority: 20,
              },
              {
                name: 'game-render',
                test: /[\\/]src[\\/]render[\\/]/,
                priority: 10,
              },
              {
                name: 'game-ui',
                test: /[\\/]src[\\/]game[\\/](?!AshtideScene\.ts(?:$|\?))/,
                priority: 5,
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
