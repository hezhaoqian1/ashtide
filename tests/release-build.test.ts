import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { build as viteBuild, createServer, type HtmlTagDescriptor, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  isDestroyedText,
  isEligibleWebGLText,
  setTextAndColorAtomic,
  WebGLTextTextureCache,
  type PhaserTextInternal,
} from '../src/render/cachedWebGLText.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { minifyInlineClassicScriptsInHtml } from '../tools/release/html-minify.ts';
import { decodeBasicHtmlEntities, scanHtmlDocument } from '../tools/release/html-scanner.ts';
import {
  auditBuiltHtml,
  buildGzipCacheFromInventory,
  buildGzipCacheKey,
  collectDirectoryInventory,
  compareInventories,
  extractBuiltHtmlMetaTags,
  formatReproReport,
  parseReproCliArgs,
  parseSrcsetUrls,
  resolveOutDirSafe,
  runCleanViteBuild,
  runReproCli,
  validateHtmlIdentityMeta,
  verifyReproducibleBuild,
  type ArtifactEntry,
  type ReproVerificationReport,
} from '../tools/release/repro.ts';
import {
  normalizeReleaseTag,
  readGitBuildMetadata,
  readPackageVersion,
  resolveBuildIdentity,
  toSafeArtifactSlug,
  type BuildIdentity,
} from '../tools/release/version.ts';
import {
  CONFIG_ROOT,
  createAshtideViteConfig,
  createBuildMetaTags,
  createBuildRuntimeScriptTag,
  createHtmlInlineScriptMinifyPlugin,
  createPhaserSlimInternalsPlugin,
  DEFAULT_BASE_PATH,
  DEFAULT_PHASER_MODE,
  DEFAULT_SERVER_PORT,
  PHASER_SLIM_ANIMATION_MANAGER,
  PHASER_SLIM_ARRAY_UTILS,
  PHASER_SLIM_BASE_CAMERA,
  PHASER_SLIM_CACHE_MANAGER,
  PHASER_SLIM_CAMERA,
  PHASER_SLIM_CAMERA_EFFECTS,
  PHASER_SLIM_CAMERA_MANAGER,
  PHASER_SLIM_CANVAS_FEATURES,
  PHASER_SLIM_CANVAS_TEXTURE,
  PHASER_SLIM_COLOR,
  PHASER_SLIM_COMPONENTS_INDEX,
  PHASER_SLIM_CONFIG,
  PHASER_SLIM_CREATE_DOM_CONTAINER,
  PHASER_SLIM_DATA_MANAGER,
  PHASER_SLIM_DEBUG_HEADER,
  PHASER_SLIM_DEFINES,
  PHASER_SLIM_DEVICE_AUDIO,
  PHASER_SLIM_DEVICE_VIDEO,
  PHASER_SLIM_DYNAMIC_TEXTURE_STUB,
  PHASER_SLIM_ENTRY,
  PHASER_SLIM_EVENT_BARRELS,
  PHASER_SLIM_EVENT_VIRTUAL_PREFIX,
  PHASER_SLIM_FEATURES,
  PHASER_SLIM_FULLSCREEN,
  PHASER_SLIM_FX_STUB,
  PHASER_SLIM_GENERATE_TEXTURE_STUB,
  PHASER_SLIM_GEOM_CIRCLE,
  PHASER_SLIM_GEOM_ELLIPSE,
  PHASER_SLIM_GEOM_RECTANGLE,
  PHASER_SLIM_GEOM_TRIANGLE,
  PHASER_SLIM_GET_BOUNDS,
  PHASER_SLIM_GET_PHYSICS_PLUGINS,
  PHASER_SLIM_INPUT_MANAGER,
  PHASER_SLIM_INPUT_PLUGIN,
  PHASER_SLIM_KEY_COMBO,
  PHASER_SLIM_KEYBOARD_PLUGIN,
  PHASER_SLIM_TEXT,
  PHASER_SLIM_TEXT_STYLE,
  PHASER_SLIM_CANVAS_RENDERER,
  PHASER_SLIM_DEVICE_BROWSER,
  PHASER_SLIM_DEVICE_OS,
  PHASER_SLIM_EARCUT,
  PHASER_SLIM_FRAME,
  PHASER_SLIM_GRAPHICS,
  PHASER_SLIM_GRAPHICS_CANVAS_RENDERER,
  PHASER_SLIM_GRAPHICS_WEBGL_RENDERER,
  PHASER_SLIM_GAME_OBJECT,
  PHASER_SLIM_SIZE,
  PHASER_SLIM_TRANSFORM,
  PHASER_SLIM_TRANSFORM_MATRIX,
  PHASER_SLIM_TEXTURE,
  PHASER_SLIM_WEBGL_PIPELINE,
  PHASER_SLIM_WEBGL_RENDERER,
  PHASER_SLIM_WEBGL_SHADER,
  PHASER_SLIM_LIST,
  PHASER_SLIM_LOADER_EVENTS,
  PHASER_SLIM_MAP,
  PHASER_SLIM_MASK,
  PHASER_SLIM_MATH,
  PHASER_SLIM_MATRIX4,
  PHASER_SLIM_PIPELINE_MANAGER,
  PHASER_SLIM_PLUGIN_MANAGER,
  PHASER_SLIM_POINTER,
  PHASER_SLIM_POST_PIPELINE,
  PHASER_SLIM_SCALE_MANAGER,
  PHASER_SLIM_SCENE_MANAGER,
  PHASER_SLIM_SCENE_PLUGIN,
  PHASER_SLIM_SNAPSHOT_STUB,
  PHASER_SLIM_STABLE_SORT,
  PHASER_SLIM_TEXTURE_MANAGER,
  PHASER_SLIM_TEXTURE_PARSERS,
  PHASER_SLIM_TO_JSON,
  PHASER_SLIM_UPDATE_LIST,
  PHASER_SLIM_VALUE_TO_COLOR,
  PHASER_SLIM_VECTOR2,
  resolveBasePath,
  resolvePhaserMode,
  resolveServerPort,
} from '../vite.config.ts';

const PROJECT_ROOT = CONFIG_ROOT;

function withTempDir<T>(prefix: string, fn: (tmpDir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

function runGitIn(repoDir: string, args: readonly string[], extraEnv?: Readonly<Record<string, string>>): string {
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(cleanEnv)) {
    if (key.toUpperCase().startsWith('GIT_')) {
      delete cleanEnv[key];
    }
  }
  if (extraEnv !== undefined) {
    Object.assign(cleanEnv, extraEnv);
  }
  const res = spawnSync('git', ['-C', repoDir, ...args], {
    cwd: repoDir,
    env: cleanEnv,
    encoding: 'utf8',
    stdio: 'pipe',
    windowsHide: true,
    timeout: 10_000,
  });
  if (res.error !== undefined || res.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed in ${repoDir}: status=${String(res.status)} stderr=${String(res.stderr ?? '')} error=${String(res.error ?? '')}`,
    );
  }
  return typeof res.stdout === 'string' ? res.stdout.trim() : '';
}

function initTempGitRepo(
  repoDir: string,
  options: { readonly version?: string; readonly commitEpochSec?: number; readonly message?: string } = {},
): { readonly sha: string; readonly shortSha: string; readonly commitEpochSec: number } {
  const version = options.version ?? '0.1.0';
  const commitEpochSec = options.commitEpochSec ?? 1_735_689_600;
  const message = options.message ?? 'initial commit';

  runGitIn(repoDir, ['init', '-b', 'main']);
  writeFileSync(
    join(repoDir, 'package.json'),
    `${JSON.stringify({ name: 'ashtide-fixture', version }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(repoDir, 'README.md'), '# Ashtide fixture\n', 'utf8');
  runGitIn(repoDir, ['add', '.']);
  runGitIn(
    repoDir,
    [
      '-c',
      'user.name=Ashtide Release Test',
      '-c',
      'user.email=release-test@ashtide.local',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      message,
    ],
    {
      GIT_AUTHOR_DATE: `${commitEpochSec} +0000`,
      GIT_COMMITTER_DATE: `${commitEpochSec} +0000`,
    },
  );
  const sha = runGitIn(repoDir, ['rev-parse', 'HEAD']).toLowerCase();
  return { sha, shortSha: sha.slice(0, 7), commitEpochSec };
}

function invokeMetaPluginTags(plugins: readonly unknown[] | undefined): HtmlTagDescriptor[] {
  const flat = (plugins ?? []).flat() as readonly Plugin[];
  const metaPlugin = flat.find((p) => p && typeof p === 'object' && p.name === 'ashtide-build-meta');
  expect(metaPlugin, 'ashtide-build-meta plugin must be registered').toBeDefined();
  const hook = metaPlugin!.transformIndexHtml;
  expect(typeof hook).toBe('function');
  const result = (hook as () => HtmlTagDescriptor[])();
  return result;
}

describe('vite.config.ts build hardening & determinism', () => {
  const fixedIdentity: BuildIdentity = {
    packageVersion: '0.1.0',
    versionTag: 'v0.1.0+00d4db5',
    artifactSlug: 'ashtide-v0.1.0-00d4db5',
    buildEpochSec: 1_700_000_000,
    buildDateIso: '2023-11-14T22:13:20.000Z',
    sourceDateEpochUsed: true,
    releaseTagUsed: false,
    git: {
      available: true,
      commitSha: '00d4db5000000000000000000000000000000000',
      shortSha: '00d4db5',
      commitEpochSec: 1_700_000_000,
      commitDateIso: '2023-11-14T22:13:20.000Z',
      branch: 'main',
      dirty: false,
      commitCount: 42,
    },
  };

  it('defaults base to "./", falls back on empty/whitespace ASHTIDE_BASE, and honors explicit overrides', () => {
    expect(resolveBasePath(undefined)).toBe('./');
    expect(resolveBasePath('')).toBe('./');
    expect(resolveBasePath('   ')).toBe('./');
    expect(resolveBasePath('/ashtide/')).toBe('/ashtide/');
    expect(resolveBasePath('  /games/ashtide/  ')).toBe('/games/ashtide/');
    expect(() => resolveBasePath('"/evil"')).toThrow(/Invalid ASHTIDE_BASE/);
    expect(() => resolveBasePath('/a<script>/')).toThrow(/Invalid ASHTIDE_BASE/);
    expect(() => resolveBasePath('.\\assets\\')).toThrow(/Invalid ASHTIDE_BASE/);
    expect(() => resolveBasePath('/bad\nline/')).toThrow(/Invalid ASHTIDE_BASE/);

    const defaultCfg = createAshtideViteConfig({ env: {}, identity: fixedIdentity });
    expect(defaultCfg.base).toBe(DEFAULT_BASE_PATH);

    const emptyBaseCfg = createAshtideViteConfig({
      env: { ASHTIDE_BASE: '   ' },
      identity: fixedIdentity,
    });
    expect(emptyBaseCfg.base).toBe('./');

    const customBaseCfg = createAshtideViteConfig({
      env: { ASHTIDE_BASE: '/sub/ashtide/' },
      identity: fixedIdentity,
    });
    expect(customBaseCfg.base).toBe('/sub/ashtide/');

    if (process.platform === 'win32') {
      const lowercaseEnvCfg = createAshtideViteConfig({
        env: { ashtide_base: '/win-sub/', port: '18888' },
        identity: fixedIdentity,
      });
      expect(lowercaseEnvCfg.base).toBe('/win-sub/');
      expect(lowercaseEnvCfg.server?.port).toBe(18888);
      expect(lowercaseEnvCfg.preview?.port).toBe(18888);
    }
  });

  it('resolves server/preview port with strict boundary validation and preserves host/strictPort', () => {
    expect(resolveServerPort(undefined)).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('   ')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('0')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('-1')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('65536')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('8080.5')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('1e4')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort('not-a-port')).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort(0)).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort(65536)).toBe(DEFAULT_SERVER_PORT);
    expect(resolveServerPort(Number.NaN)).toBe(DEFAULT_SERVER_PORT);

    expect(resolveServerPort('1')).toBe(1);
    expect(resolveServerPort('65535')).toBe(65535);
    expect(resolveServerPort(' 18080 ')).toBe(18080);
    expect(resolveServerPort(16782)).toBe(16782);

    const cfg = createAshtideViteConfig({
      env: { PORT: '19001' },
      identity: fixedIdentity,
    });
    expect(cfg.server).toEqual({ host: '127.0.0.1', port: 19001, strictPort: true });
    expect(cfg.preview).toEqual({ host: '127.0.0.1', port: 19001, strictPort: true });

    const invalidPortCfg = createAshtideViteConfig({
      env: { PORT: '99999' },
      identity: fixedIdentity,
    });
    expect(invalidPortCfg.server?.port).toBe(16782);
    expect(invalidPortCfg.preview?.port).toBe(16782);
  });

  it('sets explicit reproducible build options and injects deterministic HTML head meta tags', () => {
    const cfg1 = createAshtideViteConfig({ env: {}, identity: fixedIdentity });
    const cfg2 = createAshtideViteConfig({ env: {}, identity: fixedIdentity });

    expect(Object.keys(cfg1.build ?? {}).sort()).toEqual([
      'assetsInlineLimit',
      'chunkSizeWarningLimit',
      'outDir',
      'reportCompressedSize',
      'rolldownOptions',
      'sourcemap',
      'target',
    ]);
    expect(cfg1.build).toMatchObject({
      outDir: 'dist',
      target: 'es2022',
      sourcemap: false,
      assetsInlineLimit: 0,
      reportCompressedSize: true,
      chunkSizeWarningLimit: 1024,
    });
    expect(cfg1.build).toEqual(cfg2.build);

    const codeSplitting = cfg1.build?.rolldownOptions?.output;
    expect(codeSplitting && !Array.isArray(codeSplitting)).toBe(true);
    const groups =
      codeSplitting && !Array.isArray(codeSplitting) && typeof codeSplitting.codeSplitting === 'object'
        ? codeSplitting.codeSplitting.groups
        : undefined;
    expect(groups?.map((g) => g.name)).toEqual([
      'phaser-engine',
      'game-audio',
      'game-data',
      'game-sim',
      'game-render',
      'game-ui',
    ]);
    const phaserGroup = groups?.[0];
    const audioGroup = groups?.[1];
    const dataGroup = groups?.[2];
    const simGroup = groups?.[3];
    const renderGroup = groups?.[4];
    const uiGroup = groups?.[5];
    expect((phaserGroup?.priority ?? 0) > (audioGroup?.priority ?? 0)).toBe(true);
    expect((audioGroup?.priority ?? 0) > (dataGroup?.priority ?? 0)).toBe(true);
    expect((dataGroup?.priority ?? 0) > (simGroup?.priority ?? 0)).toBe(true);
    expect((simGroup?.priority ?? 0) > (renderGroup?.priority ?? 0)).toBe(true);
    expect((renderGroup?.priority ?? 0) > (uiGroup?.priority ?? 0)).toBe(true);
    expect(phaserGroup?.test instanceof RegExp).toBe(true);
    expect(audioGroup?.test instanceof RegExp).toBe(true);
    expect(dataGroup?.test instanceof RegExp).toBe(true);
    expect(simGroup?.test instanceof RegExp).toBe(true);
    expect(renderGroup?.test instanceof RegExp).toBe(true);
    expect(uiGroup?.test instanceof RegExp).toBe(true);
    if (phaserGroup?.test instanceof RegExp) {
      expect(phaserGroup.test.test('/repo/node_modules/phaser/src/core/Game.js')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\node_modules\\eventemitter3\\index.js')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim.js')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim.js?commonjs-entry')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-pipeline-manager.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-fx-stub.cjs?commonjs-proxy')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-texture-parsers.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-dynamic-texture-stub.cjs?commonjs-proxy')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-generate-texture-stub.cjs')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-animation-manager.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-math.cjs?commonjs-proxy')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-camera-effects.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-matrix4.cjs?commonjs-proxy')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-device-video.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-device-audio.cjs')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-debug-header.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-components-index.cjs?commonjs-proxy')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-mask.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-array-utils.cjs?commonjs-proxy')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-data-manager.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-cache-manager.cjs')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-key-combo.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-snapshot-stub.cjs')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-geom-circle.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/phaser-slim-geom-ellipse.cjs')).toBe(true);
      expect(phaserGroup.test.test('D:\\repo\\tools\\release\\phaser-slim-geom-triangle.cjs')).toBe(true);
      expect(phaserGroup.test.test('/repo/tools/release/other.js')).toBe(false);
      expect(phaserGroup.test.test('/repo/src/game/AshtideScene.ts')).toBe(false);
    }
    if (audioGroup?.test instanceof RegExp) {
      expect(audioGroup.test.test('/repo/src/audio/soundEngine.ts')).toBe(true);
      expect(audioGroup.test.test('D:\\repo\\src\\audio\\musicEngine.ts')).toBe(true);
      expect(audioGroup.test.test('/repo/src/sim/engine.ts')).toBe(false);
    }
    if (dataGroup?.test instanceof RegExp) {
      expect(dataGroup.test.test('D:\\repo\\src\\data\\cardsExpansion.ts')).toBe(true);
      expect(dataGroup.test.test('/repo/src/data/enemies.ts')).toBe(true);
      expect(dataGroup.test.test('/repo/src/sim/engine.ts')).toBe(false);
    }
    if (simGroup?.test instanceof RegExp) {
      expect(simGroup.test.test('/repo/src/sim/engine.ts')).toBe(true);
      expect(simGroup.test.test('/repo/src/meta/store.ts')).toBe(true);
      expect(simGroup.test.test('D:\\repo\\src\\data\\cardsExpansion.ts')).toBe(false);
      expect(simGroup.test.test('/repo/src/audio/soundEngine.ts')).toBe(false);
      expect(simGroup.test.test('/repo/src/render/damageNumbers.ts')).toBe(false);
    }
    if (renderGroup?.test instanceof RegExp) {
      expect(renderGroup.test.test('/repo/src/render/damageNumbers.ts')).toBe(true);
      expect(renderGroup.test.test('D:\\repo\\src\\render\\bossDeathFx.ts')).toBe(true);
      expect(renderGroup.test.test('/repo/src/game/AshtideScene.ts')).toBe(false);
    }
    if (uiGroup?.test instanceof RegExp) {
      expect(uiGroup.test.test('/repo/src/game/hudOverlay.ts')).toBe(true);
      expect(uiGroup.test.test('D:\\repo\\src\\game\\AshtideSceneHelper.ts')).toBe(true);
      expect(uiGroup.test.test('/repo/src/game/sub/panel.ts')).toBe(true);
      expect(uiGroup.test.test('/repo/src/game/AshtideScene.ts')).toBe(false);
      expect(uiGroup.test.test('D:\\repo\\src\\game\\AshtideScene.ts?import')).toBe(false);
      expect(uiGroup.test.test('/repo/src/main.ts')).toBe(false);
    }

    const tags1 = invokeMetaPluginTags(cfg1.plugins);
    const tags2 = invokeMetaPluginTags(cfg2.plugins);
    expect(tags1).toEqual(tags2);
    expect(tags1).toEqual([
      ...createBuildMetaTags(fixedIdentity),
      createBuildRuntimeScriptTag(fixedIdentity),
    ]);
    expect(tags1.slice(0, 3)).toEqual([
      {
        tag: 'meta',
        attrs: { name: 'ashtide-version', content: 'v0.1.0+00d4db5' },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'ashtide-commit', content: '00d4db5' },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'ashtide-build-epoch', content: '2023-11-14T22:13:20.000Z' },
        injectTo: 'head',
      },
    ]);
    expect(tags1[3]?.tag).toBe('script');
    expect(typeof tags1[3]?.children).toBe('string');
    expect(tags1[3]?.children).toContain('window,"__ASHTIDE_BUILD__"');
    expect(tags1[3]?.children).toContain('"version":"v0.1.0+00d4db5"');

    // Runtime script JSON serialization must escape </script> breakout characters
    const maliciousScriptTag = createBuildRuntimeScriptTag({
      ...fixedIdentity,
      versionTag: 'v1.0.0</script><script>alert(1)</script>&\u2028\u2029',
    });
    expect(String(maliciousScriptTag.children)).not.toContain('</script>');
    expect(String(maliciousScriptTag.children)).toContain('\\u003c/script\\u003e');
    expect(String(maliciousScriptTag.children)).toContain('\\u0026');
    expect(String(maliciousScriptTag.children)).toContain('\\u2028');
    expect(String(maliciousScriptTag.children)).toContain('\\u2029');

    // Exported createBuildMetaTags must HTML-escape special attribute chars on custom identities
    const escapedTags = createBuildMetaTags({
      ...fixedIdentity,
      versionTag: 'v1.0.0" onclick="alert(1)&<x>',
    });
    expect(escapedTags[0]?.attrs?.['content']).toBe(
      'v1.0.0&quot; onclick=&quot;alert(1)&amp;&lt;x&gt;',
    );

    // CONFIG_ROOT points to repo root containing package.json independent of process.cwd()
    expect(existsSync(join(CONFIG_ROOT, 'package.json'))).toBe(true);
  });

  it('resolves ASHTIDE_PHASER_MODE slim/full cleanly, configures slim alias/defines, and ships boot shell HTML', () => {
    expect(DEFAULT_PHASER_MODE).toBe('slim');
    expect(resolvePhaserMode(undefined)).toBe('slim');
    expect(resolvePhaserMode('')).toBe('slim');
    expect(resolvePhaserMode('   ')).toBe('slim');
    expect(resolvePhaserMode('slim')).toBe('slim');
    expect(resolvePhaserMode(' SLIM ')).toBe('slim');
    expect(resolvePhaserMode('full')).toBe('full');
    expect(resolvePhaserMode(' FULL ')).toBe('full');
    expect(() => resolvePhaserMode('minimal')).toThrow(/Invalid ASHTIDE_PHASER_MODE/);
    expect(() => resolvePhaserMode('none')).toThrow(/Invalid ASHTIDE_PHASER_MODE/);

    const slimCfg = createAshtideViteConfig({ env: {}, identity: fixedIdentity });
    expect(slimCfg.define).toEqual(PHASER_SLIM_DEFINES);
    expect(slimCfg.define?.['typeof CANVAS_RENDERER']).toBe('true');
    expect(slimCfg.define?.['typeof WEBGL_RENDERER']).toBe('true');
    expect(slimCfg.define?.['typeof FEATURE_SOUND']).toBe('false');
    expect(Array.isArray(slimCfg.resolve?.alias)).toBe(true);
    const slimAliases = slimCfg.resolve?.alias as ReadonlyArray<{
      find: string | RegExp;
      replacement: string;
    }>;
    expect(slimAliases).toHaveLength(1);
    expect(slimAliases[0]?.find instanceof RegExp && slimAliases[0].find.test('phaser')).toBe(true);
    expect(slimAliases[0]?.find instanceof RegExp && slimAliases[0].find.test('phaser/src/const.js')).toBe(false);
    expect(slimAliases[0]?.replacement).toBe(PHASER_SLIM_ENTRY);
    expect(existsSync(PHASER_SLIM_ENTRY)).toBe(true);
    expect(existsSync(PHASER_SLIM_PIPELINE_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_FX_STUB)).toBe(true);
    expect(existsSync(PHASER_SLIM_TEXTURE_PARSERS)).toBe(true);
    expect(existsSync(PHASER_SLIM_DYNAMIC_TEXTURE_STUB)).toBe(true);
    expect(existsSync(PHASER_SLIM_GENERATE_TEXTURE_STUB)).toBe(true);
    expect(existsSync(PHASER_SLIM_ANIMATION_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_MATH)).toBe(true);
    expect(existsSync(PHASER_SLIM_CAMERA_EFFECTS)).toBe(true);
    expect(existsSync(PHASER_SLIM_MATRIX4)).toBe(true);
    expect(existsSync(PHASER_SLIM_DEVICE_VIDEO)).toBe(true);
    expect(existsSync(PHASER_SLIM_DEVICE_AUDIO)).toBe(true);
    expect(existsSync(PHASER_SLIM_DEBUG_HEADER)).toBe(true);
    expect(existsSync(PHASER_SLIM_COMPONENTS_INDEX)).toBe(true);
    expect(existsSync(PHASER_SLIM_MASK)).toBe(true);
    expect(existsSync(PHASER_SLIM_ARRAY_UTILS)).toBe(true);
    expect(existsSync(PHASER_SLIM_DATA_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_CACHE_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_KEY_COMBO)).toBe(true);
    expect(existsSync(PHASER_SLIM_SNAPSHOT_STUB)).toBe(true);
    expect(existsSync(PHASER_SLIM_GEOM_CIRCLE)).toBe(true);
    expect(existsSync(PHASER_SLIM_GEOM_ELLIPSE)).toBe(true);
    expect(existsSync(PHASER_SLIM_GEOM_TRIANGLE)).toBe(true);
    expect(existsSync(PHASER_SLIM_GEOM_RECTANGLE)).toBe(true);
    expect(existsSync(PHASER_SLIM_COLOR)).toBe(true);
    expect(existsSync(PHASER_SLIM_VALUE_TO_COLOR)).toBe(true);
    expect(existsSync(PHASER_SLIM_POST_PIPELINE)).toBe(true);
    expect(existsSync(PHASER_SLIM_MAP)).toBe(true);
    expect(existsSync(PHASER_SLIM_CANVAS_FEATURES)).toBe(true);
    expect(existsSync(PHASER_SLIM_STABLE_SORT)).toBe(true);
    expect(existsSync(PHASER_SLIM_LIST)).toBe(true);
    expect(existsSync(PHASER_SLIM_LOADER_EVENTS)).toBe(true);
    expect(existsSync(PHASER_SLIM_GET_PHYSICS_PLUGINS)).toBe(true);
    expect(existsSync(PHASER_SLIM_CREATE_DOM_CONTAINER)).toBe(true);
    expect(existsSync(PHASER_SLIM_GET_BOUNDS)).toBe(true);
    expect(existsSync(PHASER_SLIM_VECTOR2)).toBe(true);
    expect(existsSync(PHASER_SLIM_UPDATE_LIST)).toBe(true);
    expect(existsSync(PHASER_SLIM_FULLSCREEN)).toBe(true);
    expect(existsSync(PHASER_SLIM_SCENE_PLUGIN)).toBe(true);
    expect(existsSync(PHASER_SLIM_CAMERA)).toBe(true);
    expect(existsSync(PHASER_SLIM_INPUT_PLUGIN)).toBe(true);
    expect(existsSync(PHASER_SLIM_PLUGIN_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_FEATURES)).toBe(true);
    expect(existsSync(PHASER_SLIM_TO_JSON)).toBe(true);
    expect(existsSync(PHASER_SLIM_SCENE_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_SCALE_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_CAMERA_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_BASE_CAMERA)).toBe(true);
    expect(existsSync(PHASER_SLIM_TEXTURE_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_CANVAS_TEXTURE)).toBe(true);
    expect(existsSync(PHASER_SLIM_INPUT_MANAGER)).toBe(true);
    expect(existsSync(PHASER_SLIM_POINTER)).toBe(true);
    expect(existsSync(PHASER_SLIM_CONFIG)).toBe(true);
    expect(existsSync(PHASER_SLIM_KEYBOARD_PLUGIN)).toBe(true);
    expect(existsSync(PHASER_SLIM_TEXT)).toBe(true);
    expect(existsSync(PHASER_SLIM_TEXT_STYLE)).toBe(true);
    expect(existsSync(PHASER_SLIM_CANVAS_RENDERER)).toBe(true);
    expect(existsSync(PHASER_SLIM_GAME_OBJECT)).toBe(true);
    expect(existsSync(PHASER_SLIM_SIZE)).toBe(true);
    expect(existsSync(PHASER_SLIM_TRANSFORM_MATRIX)).toBe(true);
    expect(existsSync(PHASER_SLIM_TRANSFORM)).toBe(true);
    const slimPluginNames = (slimCfg.plugins ?? []).map((p) =>
      p && typeof p === 'object' && !Array.isArray(p) && 'name' in p ? p.name : undefined,
    );
    expect(slimPluginNames).toEqual([
      'ashtide-build-meta',
      'ashtide-html-inline-minify',
      'ashtide-phaser-slim-internals',
    ]);
    // Top-level slim internals plugin applies only in `vite build` so `vite dev` / QA routes
    // direct `phaser/src/...` imports from `phaser-slim.js` through `optimizeDeps` CJS-to-ESM conversion.
    const topLevelSlimPlugin = (slimCfg.plugins ?? []).find(
      (p) => p && typeof p === 'object' && !Array.isArray(p) && 'name' in p && p.name === 'ashtide-phaser-slim-internals',
    ) as { apply?: string } | undefined;
    expect(topLevelSlimPlugin?.apply).toBe('build');
    // [Audit R47 P0] optimizeDeps MUST mirror slim defines and internals plugin so `npm run dev` stays in parity with `vite build`
    expect(slimCfg.optimizeDeps?.rolldownOptions?.transform?.define).toEqual(PHASER_SLIM_DEFINES);
    const optPlugins = slimCfg.optimizeDeps?.rolldownOptions?.plugins;
    const optPluginList = Array.isArray(optPlugins) ? optPlugins : optPlugins ? [optPlugins] : [];
    const optPluginNames = optPluginList.map(
      (p) => (p && typeof p === 'object' && !Array.isArray(p) && 'name' in p ? p.name : undefined),
    );
    expect(optPluginNames).toEqual(['ashtide-phaser-slim-internals']);
    expect((optPluginList[0] as { apply?: string } | undefined)?.apply).toBeUndefined();

    // Custom projectRoot must resolve slim entry relative to projectRoot
    const customRootCfg = createAshtideViteConfig({
      env: {},
      projectRoot: resolve(CONFIG_ROOT, 'custom-root-fixture'),
      identity: fixedIdentity,
    });
    const customAliases = customRootCfg.resolve?.alias as ReadonlyArray<{ replacement: string }>;
    expect(customAliases[0]?.replacement).toBe(
      resolve(CONFIG_ROOT, 'custom-root-fixture', 'tools/release/phaser-slim.js'),
    );

    // Full fallback mode omits slim alias, internals plugin, and defines while preserving codeSplitting
    const fullCfg = createAshtideViteConfig({
      env: { ASHTIDE_PHASER_MODE: 'full' },
      identity: fixedIdentity,
    });
    expect(fullCfg.resolve).toBeUndefined();
    expect(fullCfg.define).toBeUndefined();
    expect(fullCfg.optimizeDeps).toBeUndefined();
    const fullPluginNames = (fullCfg.plugins ?? []).map((p) =>
      p && typeof p === 'object' && !Array.isArray(p) && 'name' in p ? p.name : undefined,
    );
    expect(fullPluginNames).toEqual(['ashtide-build-meta', 'ashtide-html-inline-minify']);
    const minifyPlugin = createHtmlInlineScriptMinifyPlugin();
    expect(minifyPlugin.name).toBe('ashtide-html-inline-minify');
    expect(minifyPlugin.apply).toBe('build');
    expect(
      typeof minifyPlugin.transformIndexHtml === 'object' &&
        minifyPlugin.transformIndexHtml !== null &&
        'order' in minifyPlugin.transformIndexHtml
        ? minifyPlugin.transformIndexHtml.order
        : undefined,
    ).toBe('pre');
    expect(fullCfg.build?.rolldownOptions?.output).toBeDefined();

    if (process.platform === 'win32') {
      const lowerModeCfg = createAshtideViteConfig({
        env: { ashtide_phaser_mode: 'FULL' },
        identity: fixedIdentity,
      });
      expect(lowerModeCfg.resolve).toBeUndefined();
      expect(lowerModeCfg.define).toBeUndefined();
    }

    // Slim entry file must avoid browser-breaking global.Phaser assignment, register all required plugins/factories, and export every Phaser.* symbol used in src/
    const slimSource = readFileSync(PHASER_SLIM_ENTRY, 'utf8');
    expect(slimSource).toContain('export default Phaser;');
    expect(slimSource).not.toContain('global.Phaser');
    for (const requiredImport of [
      'phaser/src/const.js',
      'phaser/src/core/Game.js',
      'phaser/src/core/events/index.js',
      'phaser/src/scene/Scene.js',
      'phaser/src/scene/events/index.js',
      'phaser/src/scene/ScenePlugin.js',
      'phaser/src/cameras/2d/CameraManager.js',
      'phaser/src/gameobjects/DisplayList.js',
      'phaser/src/gameobjects/UpdateList.js',
      'phaser/src/gameobjects/GameObjectFactory.js',
      'phaser/src/gameobjects/graphics/Graphics.js',
      'phaser/src/gameobjects/image/Image.js',
      'phaser/src/gameobjects/text/Text.js',
      'phaser/src/gameobjects/graphics/GraphicsFactory.js',
      'phaser/src/gameobjects/image/ImageFactory.js',
      'phaser/src/gameobjects/text/TextFactory.js',
      'phaser/src/input/InputManager.js',
      'phaser/src/input/InputPlugin.js',
      'phaser/src/input/keyboard/KeyboardPlugin.js',
      'phaser/src/input/keyboard/keys/KeyCodes.js',
      'phaser/src/scale/index.js',
      'phaser/src/textures/index.js',
    ]) {
      expect(slimSource, `phaser-slim.js must import ${requiredImport}`).toContain(requiredImport);
    }

    // Cross-check ACTUAL exported Phaser object (stripped of comments/imports) against ALL dotted runtime Phaser.* paths across src/**/*.ts
    const stripJsComments = (src: string): string =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const cjsCache = new Map<string, unknown>();
    const loadPureCjs = (absFile: string): unknown => {
      const candidates = [absFile, `${absFile}.js`, join(absFile, 'index.js')];
      const resolvedFile = candidates.find((p) => existsSync(p) && statSync(p).isFile());
      if (!resolvedFile) {
        return {};
      }
      if (cjsCache.has(resolvedFile)) {
        return cjsCache.get(resolvedFile);
      }
      const mod: { exports: unknown } = { exports: {} };
      cjsCache.set(resolvedFile, mod.exports);
      const code = readFileSync(resolvedFile, 'utf8');
      const dir = resolve(resolvedFile, '..');
      const req = (spec: string): unknown => {
        if (spec.startsWith('.')) {
          return loadPureCjs(resolve(dir, spec));
        }
        return {};
      };
      const ctx = createContext({ module: mod, exports: mod.exports, require: req });
      runInContext(code, ctx);
      cjsCache.set(resolvedFile, mod.exports);
      return mod.exports;
    };

    const strippedSlim = stripJsComments(slimSource);
    const pureConstantSpecs = new Set([
      'phaser/src/const.js',
      'phaser/src/utils/object/Extend.js',
      'phaser/src/input/keyboard/keys/KeyCodes.js',
      'phaser/src/renderer/BlendModes.js',
      'phaser/src/renderer/ScaleModes.js',
    ]);
    const evalBindings: Record<string, unknown> = {};
    for (const m of strippedSlim.matchAll(
      /^\s*import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+['"]([^'"]+)['"]\s*;/gm,
    )) {
      const ident = m[1]!;
      const spec = m[2]!;
      const eventSubpath = spec.startsWith('phaser/src/') ? spec.slice('phaser/src/'.length) : '';
      if (eventSubpath && Object.prototype.hasOwnProperty.call(PHASER_SLIM_EVENT_BARRELS, eventSubpath)) {
        // [Audit R104 P1 #4] Load Round-4I intercepted event barrels from PHASER_SLIM_EVENT_BARRELS (not stock Phaser)
        evalBindings[ident] = PHASER_SLIM_EVENT_BARRELS[eventSubpath];
      } else if (pureConstantSpecs.has(spec)) {
        evalBindings[ident] = loadPureCjs(join(CONFIG_ROOT, 'node_modules', spec));
      } else if (spec === 'phaser/src/scale/index.js') {
        // Scale index merges ScaleManager + pure constants/events; load its pure constants + Round-4I Scale.Events
        const scaleConst = loadPureCjs(
          join(CONFIG_ROOT, 'node_modules/phaser/src/scale/const/index.js'),
        ) as Record<string, Record<string, unknown>>;
        const scaleEvents = PHASER_SLIM_EVENT_BARRELS['scale/events/index.js'];
        evalBindings[ident] = {
          Events: scaleEvents,
          ScaleManager: function ScaleManager() {},
          ...(scaleConst['CENTER'] ?? {}),
          ...(scaleConst['ORIENTATION'] ?? {}),
          ...(scaleConst['SCALE_MODE'] ?? {}),
          ...(scaleConst['ZOOM'] ?? {}),
        };
      } else {
        evalBindings[ident] = function StubCtor() {};
      }
    }

    const exportBodyMatch = /const\s+Phaser\s*=\s*([\s\S]+?);\s*export\s+default\s+Phaser\s*;/.exec(
      strippedSlim,
    );
    expect(exportBodyMatch, 'phaser-slim.js must assign const Phaser = ...; export default Phaser;').not.toBeNull();
    const exportedPhaser = runInContext(
      `(${exportBodyMatch![1]!})`,
      createContext(evalBindings),
    ) as Record<string, unknown>;

    // Excluded subsystems mentioned in header comments MUST NOT exist on the real exported Phaser object
    for (const excluded of ['Tweens', 'Physics', 'Tilemaps', 'Sound', 'Loader', 'Time', 'Actions', 'Curves', 'FX']) {
      expect(exportedPhaser[excluded], `excluded Phaser.${excluded} must be undefined`).toBeUndefined();
    }

    // Recursively walk all src/**/*.ts files and verify every runtime dotted Phaser.* access resolves on exportedPhaser
    const collectSrcTsFiles = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) {
          collectSrcTsFiles(full, out);
        } else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) {
          out.push(full);
        }
      }
      return out;
    };
    const runtimePaths = new Set<string>();
    for (const tsFile of collectSrcTsFiles(join(CONFIG_ROOT, 'src'))) {
      const content = stripJsComments(readFileSync(tsFile, 'utf8'));
      // Only scan files that actually import runtime Phaser (not `import type Phaser`)
      if (!/^\s*import\s+Phaser\s+from\s+['"]phaser['"]/m.test(content)) {
        continue;
      }
      for (const m of content.matchAll(/\bPhaser((?:\.[A-Za-z_][A-Za-z0-9_]*)+)\b/g)) {
        const fullChain = m[1]!.slice(1);
        const firstSeg = fullChain.split('.')[0]!;
        if (firstSeg === 'Types') {
          continue;
        }
        runtimePaths.add(fullChain);
      }
    }
    expect(runtimePaths.size).toBeGreaterThanOrEqual(8);
    expect(runtimePaths.has('AUTO')).toBe(true);
    expect(runtimePaths.has('Game')).toBe(true);
    expect(runtimePaths.has('Scene')).toBe(true);
    expect(runtimePaths.has('Scale.FIT')).toBe(true);
    expect(runtimePaths.has('Scale.NO_CENTER')).toBe(true);
    expect(runtimePaths.has('Core.Events.DESTROY')).toBe(true);
    expect(runtimePaths.has('Scenes.Events.SHUTDOWN')).toBe(true);
    expect(runtimePaths.has('Input.Keyboard.KeyCodes.SPACE')).toBe(true);
    for (const dotted of runtimePaths) {
      let cur: unknown = exportedPhaser;
      for (const seg of dotted.split('.')) {
        expect(
          cur !== null && cur !== undefined && (typeof cur === 'object' || typeof cur === 'function'),
          `Phaser.${dotted} failed resolving parent before "${seg}"`,
        ).toBe(true);
        cur = (cur as Record<string, unknown>)[seg];
      }
      expect(cur, `Phaser.${dotted} must be exported by phaser-slim.js`).toBeDefined();
    }

    // Source index.html must include instant inline FCP boot shell with clean dismissal, error fallback, and file:// hint
    const indexHtml = readFileSync(join(CONFIG_ROOT, 'index.html'), 'utf8');
    expect(indexHtml).toContain('id="boot-loader"');
    expect(indexHtml).toContain('#boot-loader.is-dismissed');
    expect(indexHtml).toContain('prefers-reduced-motion');
    expect(indexHtml).toContain("window.location.protocol === 'file:'");
    expect(indexHtml).toContain('MutationObserver');
    expect(indexHtml).not.toContain('/assets/');
  });

  it('intercepts Phaser PipelineManager/FX internals only in slim mode and preserves slim PipelineManager & FX runtime contracts', async () => {
    // 1. Verify createPhaserSlimInternalsPlugin resolveId routing & strict scoping
    const customRoot = resolve(CONFIG_ROOT, 'custom-slim-root');
    const plugin = createPhaserSlimInternalsPlugin(customRoot);
    expect(plugin.name).toBe('ashtide-phaser-slim-internals');
    expect(plugin.enforce).toBe('pre');
    const resolveHook = typeof plugin.resolveId === 'function' ? plugin.resolveId : plugin.resolveId?.handler;
    expect(typeof resolveHook).toBe('function');

    const mockResolveMap = new Map<string, string>([
      [
        './PipelineManager::D:\\repo\\node_modules\\phaser\\src\\renderer\\webgl\\WebGLRenderer.js',
        'D:\\repo\\node_modules\\phaser\\src\\renderer\\webgl\\PipelineManager.js',
      ],
      [
        '../components/FX::D:/repo/node_modules/phaser/src/gameobjects/components/PostPipeline.js',
        'D:/repo/node_modules/phaser/src/gameobjects/components/FX.js?commonjs-proxy',
      ],
      [
        './parsers::D:/repo/node_modules/phaser/src/textures/TextureManager.js',
        'D:/repo/node_modules/phaser/src/textures/parsers/index.js',
      ],
      [
        './parsers::D:/repo/node_modules/phaser/src/tilemaps/index.js',
        'D:/repo/node_modules/phaser/src/tilemaps/parsers/index.js',
      ],
      [
        './DynamicTexture::D:/repo/node_modules/phaser/src/textures/TextureManager.js',
        'D:/repo/node_modules/phaser/src/textures/DynamicTexture.js',
      ],
      [
        '../create/GenerateTexture::D:/repo/node_modules/phaser/src/textures/TextureManager.js',
        'D:/repo/node_modules/phaser/src/create/GenerateTexture.js',
      ],
      [
        '../animations/AnimationManager::D:/repo/node_modules/phaser/src/core/Game.js',
        'D:/repo/node_modules/phaser/src/animations/AnimationManager.js',
      ],
      [
        '../math/::D:/repo/node_modules/phaser/src/core/Config.js',
        'D:/repo/node_modules/phaser/src/math/index.js',
      ],
      [
        '../../math::D:/repo/node_modules/phaser/src/utils/object/GetAdvancedValue.js',
        'D:/repo/node_modules/phaser/src/math/index.js',
      ],
      [
        './effects::D:/repo/node_modules/phaser/src/cameras/2d/Camera.js',
        'D:/repo/node_modules/phaser/src/cameras/2d/effects/index.js',
      ],
      [
        './effects::D:/repo/node_modules/phaser/src/sound/index.js',
        'D:/repo/node_modules/phaser/src/sound/effects/index.js',
      ],
      [
        '../../math/Matrix4::D:/repo/node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
        'D:/repo/node_modules/phaser/src/math/Matrix4.js',
      ],
      [
        './Video::D:/repo/node_modules/phaser/src/device/index.js',
        'D:/repo/node_modules/phaser/src/device/Video.js',
      ],
      [
        './Video::D:/repo/node_modules/phaser/src/gameobjects/index.js',
        'D:/repo/node_modules/phaser/src/gameobjects/video/Video.js',
      ],
      [
        './Audio::D:/repo/node_modules/phaser/src/device/index.js',
        'D:/repo/node_modules/phaser/src/device/Audio.js',
      ],
      [
        './Audio::D:/repo/node_modules/phaser/src/sound/index.js',
        'D:/repo/node_modules/phaser/src/sound/Audio.js',
      ],
      [
        './DebugHeader::D:/repo/node_modules/phaser/src/core/Game.js',
        'D:/repo/node_modules/phaser/src/core/DebugHeader.js',
      ],
      [
        '../components::D:/repo/node_modules/phaser/src/gameobjects/graphics/Graphics.js',
        'D:/repo/node_modules/phaser/src/gameobjects/components/index.js',
      ],
      [
        './Mask::D:/repo/node_modules/phaser/src/gameobjects/components/index.js',
        'D:/repo/node_modules/phaser/src/gameobjects/components/Mask.js',
      ],
      [
        './Mask::D:/repo/node_modules/phaser/src/display/mask/index.js',
        'D:/repo/node_modules/phaser/src/display/mask/Mask.js',
      ],
      [
        '../utils/array::D:/repo/node_modules/phaser/src/structs/List.js',
        'D:/repo/node_modules/phaser/src/utils/array/index.js',
      ],
      [
        '../../utils/array::D:/repo/node_modules/phaser/src/gameobjects/components/Depth.js',
        'D:/repo/node_modules/phaser/src/utils/array/index.js',
      ],
      [
        '../data/DataManager::D:/repo/node_modules/phaser/src/core/Game.js',
        'D:/repo/node_modules/phaser/src/data/DataManager.js',
      ],
      [
        '../cache/CacheManager::D:/repo/node_modules/phaser/src/core/Game.js',
        'D:/repo/node_modules/phaser/src/cache/CacheManager.js',
      ],
      [
        './combo/KeyCombo::D:/repo/node_modules/phaser/src/input/keyboard/KeyboardPlugin.js',
        'D:/repo/node_modules/phaser/src/input/keyboard/combo/KeyCombo.js',
      ],
      [
        '../snapshot/WebGLSnapshot::D:/repo/node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
        'D:/repo/node_modules/phaser/src/renderer/snapshot/WebGLSnapshot.js',
      ],
      [
        '../snapshot/CanvasSnapshot::D:/repo/node_modules/phaser/src/renderer/canvas/CanvasRenderer.js',
        'D:/repo/node_modules/phaser/src/renderer/snapshot/CanvasSnapshot.js',
      ],
      [
        '../geom/circle/Circle::D:/repo/node_modules/phaser/src/input/InputPlugin.js',
        'D:/repo/node_modules/phaser/src/geom/circle/Circle.js',
      ],
      [
        '../geom/circle/Contains::D:/repo/node_modules/phaser/src/input/InputPlugin.js',
        'D:/repo/node_modules/phaser/src/geom/circle/Contains.js',
      ],
      [
        '../../geom/ellipse/Ellipse::D:/repo/node_modules/phaser/src/gameobjects/graphics/Graphics.js',
        'D:/repo/node_modules/phaser/src/geom/ellipse/Ellipse.js',
      ],
      [
        '../geom/ellipse/Contains::D:/repo/node_modules/phaser/src/input/InputPlugin.js',
        'D:/repo/node_modules/phaser/src/geom/ellipse/Contains.js',
      ],
      [
        '../geom/triangle/Triangle::D:/repo/node_modules/phaser/src/input/InputPlugin.js',
        'D:/repo/node_modules/phaser/src/geom/triangle/Triangle.js',
      ],
      [
        '../geom/triangle/Contains::D:/repo/node_modules/phaser/src/input/InputPlugin.js',
        'D:/repo/node_modules/phaser/src/geom/triangle/Contains.js',
      ],
      [
        '../geom/rectangle/Contains::D:/repo/node_modules/phaser/src/input/InputPlugin.js',
        'D:/repo/node_modules/phaser/src/geom/rectangle/Contains.js',
      ],
      [
        './Ellipse::D:/repo/node_modules/phaser/src/gameobjects/shape/ellipse/index.js',
        'D:/repo/node_modules/phaser/src/gameobjects/shape/ellipse/Ellipse.js',
      ],
      [
        './Triangle::D:/repo/node_modules/phaser/src/gameobjects/shape/triangle/index.js',
        'D:/repo/node_modules/phaser/src/gameobjects/shape/triangle/Triangle.js',
      ],
      [
        './fx::D:/repo/node_modules/phaser/src/phaser.js',
        'D:/repo/node_modules/phaser/src/fx/index.js',
      ],
      [
        './MultiPipeline::D:/repo/node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
        'D:/repo/node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js',
      ],
      [
        './PipelineManager::D:/repo/src/game/AshtideScene.ts',
        'D:/repo/src/game/PipelineManager.ts',
      ],
    ]);
    let resolveCalls = 0;
    const mockCtx = {
      async resolve(source: string, importer: string) {
        resolveCalls += 1;
        const hit = mockResolveMap.get(`${source}::${importer}`);
        return hit ? { id: hit } : null;
      },
    };
    const invokeResolve = (source: string, importer: string | undefined) =>
      (resolveHook as (this: unknown, s: string, i: string | undefined, o: Record<string, unknown>) => Promise<unknown>).call(
        mockCtx,
        source,
        importer,
        {},
      );

    const expectSlimTarget = (relPath: string): string =>
      resolve(customRoot, relPath).replace(/\\/g, '/');

    const resolvedPm = await invokeResolve(
      './PipelineManager',
      'D:\\repo\\node_modules\\phaser\\src\\renderer\\webgl\\WebGLRenderer.js',
    );
    expect(resolvedPm).toBe(expectSlimTarget('tools/release/phaser-slim-pipeline-manager.cjs'));
    // POSIX forward-slash return is required so Rolldown never duplicates CJS modules on Windows
    expect(String(resolvedPm)).not.toContain('\\');
    expect(
      await invokeResolve(
        '../components/FX',
        'D:/repo/node_modules/phaser/src/gameobjects/components/PostPipeline.js',
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-fx-stub.cjs'));
    expect(
      await invokeResolve(
        './parsers',
        'D:/repo/node_modules/phaser/src/textures/TextureManager.js',
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-texture-parsers.cjs'));
    expect(
      await invokeResolve(
        './DynamicTexture',
        'D:/repo/node_modules/phaser/src/textures/TextureManager.js',
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-dynamic-texture-stub.cjs'));
    expect(
      await invokeResolve(
        '../create/GenerateTexture',
        'D:/repo/node_modules/phaser/src/textures/TextureManager.js',
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-generate-texture-stub.cjs'));
    expect(
      await invokeResolve(
        '../animations/AnimationManager',
        'D:/repo/node_modules/phaser/src/core/Game.js',
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-animation-manager.cjs'));
    // Unrelated ./parsers in tilemaps & ./effects outside cameras/2d MUST NOT collide
    expect(
      await invokeResolve('./parsers', 'D:/repo/node_modules/phaser/src/tilemaps/index.js'),
    ).toBeNull();
    expect(
      await invokeResolve('../math/', 'D:/repo/node_modules/phaser/src/core/Config.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-math.cjs'));
    expect(
      await invokeResolve('../../math', 'D:/repo/node_modules/phaser/src/utils/object/GetAdvancedValue.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-math.cjs'));
    expect(
      await invokeResolve('./effects', 'D:/repo/node_modules/phaser/src/cameras/2d/Camera.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-camera-effects.cjs'));
    expect(
      await invokeResolve('./effects', 'D:/repo/node_modules/phaser/src/sound/index.js'),
    ).toBeNull();
    expect(
      await invokeResolve(
        '../../math/Matrix4',
        'D:/repo/node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-matrix4.cjs'));
    expect(
      await invokeResolve('./Video', 'D:/repo/node_modules/phaser/src/device/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-device-video.cjs'));
    expect(
      await invokeResolve('./Video', 'D:/repo/node_modules/phaser/src/gameobjects/index.js'),
    ).toBeNull();
    expect(
      await invokeResolve('./Audio', 'D:/repo/node_modules/phaser/src/device/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-device-audio.cjs'));
    expect(
      await invokeResolve('./Audio', 'D:/repo/node_modules/phaser/src/sound/index.js'),
    ).toBeNull();
    expect(
      await invokeResolve('./DebugHeader', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-debug-header.cjs'));
    expect(
      await invokeResolve(
        '../components',
        'D:/repo/node_modules/phaser/src/gameobjects/graphics/Graphics.js',
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-components-index.cjs'));
    expect(
      await invokeResolve('./Mask', 'D:/repo/node_modules/phaser/src/gameobjects/components/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-mask.cjs'));
    expect(
      await invokeResolve('./Mask', 'D:/repo/node_modules/phaser/src/display/mask/index.js'),
    ).toBeNull();
    // Round-4A Batch 2 intercepts & non-collision checks
    expect(
      await invokeResolve('../utils/array', 'D:/repo/node_modules/phaser/src/structs/List.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-array-utils.cjs'));
    expect(
      await invokeResolve('../../utils/array', 'D:/repo/node_modules/phaser/src/gameobjects/components/Depth.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-array-utils.cjs'));
    expect(
      await invokeResolve('../data/DataManager', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-data-manager.cjs'));
    expect(
      await invokeResolve('../cache/CacheManager', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-cache-manager.cjs'));
    expect(
      await invokeResolve('./combo/KeyCombo', 'D:/repo/node_modules/phaser/src/input/keyboard/KeyboardPlugin.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-key-combo.cjs'));
    expect(
      await invokeResolve('../snapshot/WebGLSnapshot', 'D:/repo/node_modules/phaser/src/renderer/webgl/WebGLRenderer.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-snapshot-stub.cjs'));
    expect(
      await invokeResolve('../snapshot/CanvasSnapshot', 'D:/repo/node_modules/phaser/src/renderer/canvas/CanvasRenderer.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-snapshot-stub.cjs'));
    expect(
      await invokeResolve('../geom/circle/Circle', 'D:/repo/node_modules/phaser/src/input/InputPlugin.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-geom-circle.cjs'));
    expect(
      await invokeResolve('../geom/circle/Contains', 'D:/repo/node_modules/phaser/src/input/InputPlugin.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-geom-circle.cjs'));
    expect(
      await invokeResolve('../../geom/ellipse/Ellipse', 'D:/repo/node_modules/phaser/src/gameobjects/graphics/Graphics.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-geom-ellipse.cjs'));
    expect(
      await invokeResolve('../geom/ellipse/Contains', 'D:/repo/node_modules/phaser/src/input/InputPlugin.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-geom-ellipse.cjs'));
    expect(
      await invokeResolve('../geom/triangle/Triangle', 'D:/repo/node_modules/phaser/src/input/InputPlugin.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-geom-triangle.cjs'));
    expect(
      await invokeResolve('../geom/triangle/Contains', 'D:/repo/node_modules/phaser/src/input/InputPlugin.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-geom-triangle.cjs'));
    // Round-4B intercepts (Geom.Rectangle, Display.Color, ValueToColor, PostPipeline, Structs.Map)
    expect(
      await invokeResolve('../../geom/rectangle/Rectangle', 'D:/repo/node_modules/phaser/src/cameras/2d/BaseCamera.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-geom-rectangle.cjs'));
    expect(
      await invokeResolve('../display/color/Color', 'D:/repo/node_modules/phaser/src/textures/CanvasTexture.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-color.cjs'));
    expect(
      await invokeResolve('../display/color/ValueToColor', 'D:/repo/node_modules/phaser/src/core/Config.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-value-to-color.cjs'));
    expect(
      await invokeResolve('./PostPipeline', 'D:/repo/node_modules/phaser/src/gameobjects/components/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-post-pipeline.cjs'));
    expect(
      await invokeResolve('../structs/Map', 'D:/repo/node_modules/phaser/src/textures/TextureManager.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-map.cjs'));
    // Round-4C intercepts (Device.CanvasFeatures, StableSort, Structs.List, Loader.Events, GetPhysicsPlugins, CreateDOMContainer)
    expect(
      await invokeResolve('./CanvasFeatures', 'D:/repo/node_modules/phaser/src/device/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-canvas-features.cjs'));
    expect(
      await invokeResolve('../utils/array/StableSort', 'D:/repo/node_modules/phaser/src/gameobjects/DisplayList.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-stable-sort.cjs'));
    expect(
      await invokeResolve('../structs/List', 'D:/repo/node_modules/phaser/src/gameobjects/DisplayList.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-list.cjs'));
    expect(
      await invokeResolve('../loader/events', 'D:/repo/node_modules/phaser/src/scene/SceneManager.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-loader-events.cjs'));
    expect(
      await invokeResolve('./GetPhysicsPlugins', 'D:/repo/node_modules/phaser/src/scene/Systems.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-get-physics-plugins.cjs'));
    expect(
      await invokeResolve('../dom/CreateDOMContainer', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-create-dom-container.cjs'));
    expect(
      await invokeResolve('./GetBounds', 'D:/repo/node_modules/phaser/src/gameobjects/components/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-get-bounds.cjs'));
    // Round-4D intercepts (Math.Vector2, UpdateList, Device.Fullscreen, ScenePlugin, Camera)
    expect(
      await invokeResolve('../math/Vector2', 'D:/repo/node_modules/phaser/src/input/Pointer.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-vector2.cjs'));
    expect(
      await invokeResolve('phaser/src/gameobjects/UpdateList.js', resolve(customRoot, 'tools/release/phaser-slim.js')),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-update-list.cjs'));
    expect(
      await invokeResolve('./Fullscreen', 'D:/repo/node_modules/phaser/src/device/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-fullscreen.cjs'));
    expect(
      await invokeResolve('phaser/src/scene/ScenePlugin.js', resolve(customRoot, 'tools/release/phaser-slim.js')),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-scene-plugin.cjs'));
    expect(
      await invokeResolve('./Camera', 'D:/repo/node_modules/phaser/src/cameras/2d/CameraManager.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-camera.cjs'));
    expect(
      await invokeResolve('phaser/src/input/InputPlugin.js', resolve(customRoot, 'tools/release/phaser-slim.js')),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-input-plugin.cjs'));
    expect(
      await invokeResolve('../plugins/PluginManager', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-plugin-manager.cjs'));
    expect(
      await invokeResolve('./Features', 'D:/repo/node_modules/phaser/src/device/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-features.cjs'));
    expect(
      await invokeResolve('./components/ToJSON', 'D:/repo/node_modules/phaser/src/gameobjects/GameObject.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-to-json.cjs'));
    expect(
      await invokeResolve('../scene/SceneManager', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-scene-manager.cjs'));
    expect(
      await invokeResolve('../scale/ScaleManager', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-scale-manager.cjs'));
    expect(
      await invokeResolve('phaser/src/cameras/2d/CameraManager.js', resolve(customRoot, 'tools/release/phaser-slim.js')),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-camera-manager.cjs'));
    expect(
      await invokeResolve('phaser/src/cameras/2d/BaseCamera.js', resolve(customRoot, 'tools/release/phaser-slim.js')),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-base-camera.cjs'));
    expect(
      await invokeResolve('./BaseCamera', 'D:/repo/node_modules/phaser/src/cameras/2d/Camera.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-base-camera.cjs'));
    expect(
      await invokeResolve('../textures/TextureManager', 'D:/repo/node_modules/phaser/src/core/Game.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-texture-manager.cjs'));
    expect(
      await invokeResolve('./CanvasTexture', 'D:/repo/node_modules/phaser/src/textures/index.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-canvas-texture.cjs'));
    expect(
      await invokeResolve('phaser/src/input/InputManager.js', resolve(customRoot, 'tools/release/phaser-slim.js')),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-input-manager.cjs'));
    expect(
      await invokeResolve('./Pointer', 'D:/repo/node_modules/phaser/src/input/InputManager.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-pointer.cjs'));
    // Slim-to-slim relative requires normalize to identical POSIX IDs across build & Windows dev optimizeDeps
    expect(
      await invokeResolve(
        './phaser-slim-color.cjs',
        resolve(customRoot, 'tools/release/phaser-slim-value-to-color.cjs'),
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-color.cjs'));
    expect(
      await invokeResolve(
        './other-helper.cjs',
        resolve(customRoot, 'tools/release/phaser-slim-value-to-color.cjs'),
      ),
    ).toBeNull();
    // [Audit R87 P2 #8] Bare 'phaser/src/...' specifiers MUST be intercepted even when imported outside node_modules/phaser/src/
    expect(
      await invokeResolve(
        'phaser/src/display/color/Color.js',
        resolve(customRoot, 'tools/release/phaser-slim.js'),
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-color.cjs'));
    expect(
      await invokeResolve(
        'phaser/src/geom/rectangle/Contains.js',
        resolve(customRoot, 'tools/release/phaser-slim.js'),
      ),
    ).toBeNull();
    // Vite dev `optimizeDeps` entry points resolve with `importer === undefined` (bare or absolute `node_modules/phaser/src/...`)
    expect(await invokeResolve('phaser/src/scene/ScenePlugin.js', undefined)).toBe(
      expectSlimTarget('tools/release/phaser-slim-scene-plugin.cjs'),
    );
    expect(
      await invokeResolve('D:/repo/node_modules/phaser/src/gameobjects/UpdateList.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-update-list.cjs'));
    expect(
      await invokeResolve('D:\\repo\\node_modules\\phaser\\src\\cameras\\2d\\Camera.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-camera.cjs'));
    expect(
      await invokeResolve('D:/repo/node_modules/phaser/src/input/InputPlugin.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-input-plugin.cjs'));
    expect(
      await invokeResolve('D:/repo/node_modules/phaser/src/cameras/2d/CameraManager.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-camera-manager.cjs'));
    expect(
      await invokeResolve('D:/repo/node_modules/phaser/src/cameras/2d/BaseCamera.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-base-camera.cjs'));
    expect(
      await invokeResolve('phaser/src/cameras/2d/BaseCamera.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-base-camera.cjs'));
    expect(
      await invokeResolve('D:/repo/node_modules/phaser/src/input/InputManager.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-input-manager.cjs'));
    expect(
      await invokeResolve('phaser/src/input/Pointer.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-pointer.cjs'));
    // Round-4K-4D intercepts (GameObject, Structs.Size, TransformMatrix, Transform)
    expect(
      await invokeResolve('../GameObject', 'D:/repo/node_modules/phaser/src/gameobjects/image/Image.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-game-object.cjs'));
    expect(
      await invokeResolve('phaser/src/gameobjects/GameObject.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-game-object.cjs'));
    expect(
      await invokeResolve('../structs/Size', 'D:/repo/node_modules/phaser/src/scale/ScaleManager.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-size.cjs'));
    expect(
      await invokeResolve('phaser/src/structs/Size.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-size.cjs'));
    expect(
      await invokeResolve('./components/TransformMatrix', 'D:/repo/node_modules/phaser/src/gameobjects/GetCalcMatrix.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-transform-matrix.cjs'));
    expect(
      await invokeResolve('phaser/src/gameobjects/components/Transform.js', undefined),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-transform.cjs'));
    // Round-4K-5: shared fail-loud helper relative slim-to-slim resolution
    expect(
      await invokeResolve(
        './phaser-slim-unsupported.cjs',
        expectSlimTarget('tools/release/phaser-slim-vector2.cjs'),
      ),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-unsupported.cjs'));
    expect(
      await invokeResolve('D:/repo/node_modules/phaser/src/core/Game.js', undefined),
    ).toBeNull();
    // Rollup/Rolldown virtual `\0` helper IDs MUST never be intercepted
    expect(
      await invokeResolve('\0D:/repo/node_modules/phaser/src/cameras/2d/Camera.js?commonjs-exports', undefined),
    ).toBeNull();
    // [Audit R84 P1 #2] Relative index imports ('./index', './', '../') inside intercepted dirs MUST be caught
    expect(
      await invokeResolve('./index', 'D:/repo/node_modules/phaser/src/utils/array/Add.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-array-utils.cjs'));
    expect(
      await invokeResolve('./index.js', 'D:/repo/node_modules/phaser/src/gameobjects/components/Alpha.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-components-index.cjs'));
    expect(
      await invokeResolve('./', 'D:/repo/node_modules/phaser/src/math/Clamp.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-math.cjs'));
    expect(
      await invokeResolve('../', 'D:/repo/node_modules/phaser/src/utils/array/matrix/RotateMatrix.js'),
    ).toBe(expectSlimTarget('tools/release/phaser-slim-array-utils.cjs'));
    // Unrelated Rectangle.Contains/CenterOn, Shape Ellipse/Triangle, KeyMap MUST NOT collide AND MUST NOT incur fallback this.resolve()
    const callsBeforeNonCollisions = resolveCalls;
    expect(
      await invokeResolve('../geom/rectangle/Contains', 'D:/repo/node_modules/phaser/src/input/InputPlugin.js'),
    ).toBeNull();
    expect(
      await invokeResolve('../../geom/rectangle/CenterOn', 'D:/repo/node_modules/phaser/src/cameras/2d/Camera.js'),
    ).toBeNull();
    expect(
      await invokeResolve('./keys/KeyMap', 'D:/repo/node_modules/phaser/src/input/keyboard/KeyboardPlugin.js'),
    ).toBeNull();
    expect(
      await invokeResolve('./Ellipse', 'D:/repo/node_modules/phaser/src/gameobjects/shape/ellipse/index.js'),
    ).toBeNull();
    expect(
      await invokeResolve('./Triangle', 'D:/repo/node_modules/phaser/src/gameobjects/shape/triangle/index.js'),
    ).toBeNull();
    // Unrelated / lowercase ./fx / non-Phaser / missing-importer paths must short-circuit cleanly with 0 this.resolve() calls
    expect(await invokeResolve('./fx', 'D:/repo/node_modules/phaser/src/phaser.js')).toBeNull();
    expect(
      await invokeResolve(
        './MultiPipeline',
        'D:/repo/node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
      ),
    ).toBeNull();
    expect(await invokeResolve('./PipelineManager', 'D:/repo/src/game/AshtideScene.ts')).toBeNull();
    expect(await invokeResolve('./PipelineManager', undefined)).toBeNull();
    expect(resolveCalls).toBe(callsBeforeNonCollisions);

    // 2. Shared phaser-slim-unsupported.cjs helper + PipelineManager VM verification
    const PHASER_SLIM_UNSUPPORTED = resolve(CONFIG_ROOT, 'tools/release/phaser-slim-unsupported.cjs');
    const slimUnsupportedSource = readFileSync(PHASER_SLIM_UNSUPPORTED, 'utf8');
    const loadSlimUnsupportedInContext = (vmCtx: ReturnType<typeof createContext>): unknown => {
      const helperMod: { exports: unknown } = { exports: {} };
      (
        runInContext(
          `(function(require, module, exports) {\n${slimUnsupportedSource}\n})`,
          vmCtx,
        ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
      )(
        (id: string) => {
          throw new Error(`Unexpected require in phaser-slim-unsupported.cjs: ${id}`);
        },
        helperMod,
        helperMod.exports,
      );
      return helperMod.exports;
    };
    const slimUnsupportedUnit = loadSlimUnsupportedInContext(createContext({ Error, Object })) as {
      unsupported: (q: string) => never;
      makePruned: (q: string) => ((...a: unknown[]) => never) & (new (...a: unknown[]) => unknown);
      attachPruned: (t: Record<string, unknown>, prefix: string, names: string | string[]) => Record<string, unknown>;
      attachPrunedAccessors: (
        t: Record<string, unknown>,
        prefix: string,
        names: string | string[],
        enumerable?: boolean,
      ) => Record<string, unknown>;
      createGuard: () => {
        capture: (err: unknown) => void;
        run: (fn: unknown, ctx?: unknown, ...args: unknown[]) => void;
        off: (emitter: unknown, ev: unknown, fn?: unknown, ctx?: unknown) => void;
        rethrow: () => void;
      };
    };
    expect(() => slimUnsupportedUnit.unsupported('Demo.Feature')).toThrow(
      /\[Ashtide Phaser Slim\] Demo\.Feature is pruned in ASHTIDE_PHASER_MODE=slim[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );
    const PrunedCtor = slimUnsupportedUnit.makePruned('Demo.Ctor');
    expect(() => PrunedCtor()).toThrow(/Demo\.Ctor[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => new PrunedCtor()).toThrow(/Demo\.Ctor[\s\S]*ASHTIDE_PHASER_MODE=full/);
    const attachedTarget: Record<string, unknown> = {};
    expect(slimUnsupportedUnit.attachPruned(attachedTarget, 'Demo.Cls', ' foo\t\n bar ')).toBe(attachedTarget);
    expect(Object.keys(attachedTarget).sort()).toEqual(['bar', 'foo']);
    expect(() => (attachedTarget.foo as () => void)()).toThrow(/Demo\.Cls\.foo[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => (attachedTarget.bar as () => void)()).toThrow(/Demo\.Cls\.bar[\s\S]*ASHTIDE_PHASER_MODE=full/);
    // [Audit R132 #3] null/undefined/non-array/whitespace-only inputs are safe no-ops without TypeError or junk keys
    const bareTarget: Record<string, unknown> = {};
    slimUnsupportedUnit.attachPruned(bareTarget, '', [' Solo ', '', '   ']);
    slimUnsupportedUnit.attachPruned(bareTarget, 'Demo.Noop', null as unknown as string);
    slimUnsupportedUnit.attachPruned(bareTarget, 'Demo.Noop', undefined as unknown as string);
    expect(Object.keys(bareTarget)).toEqual(['Solo']);
    expect(() => (bareTarget.Solo as () => void)()).toThrow(/\[Ashtide Phaser Slim\] Solo is pruned/);
    // [Audit R134 #2] Default attachPrunedAccessors uses enumerable: true so Phaser Class({ Mixins }) preserves throwing getters/setters
    const accMixinTarget: Record<string, unknown> = {};
    expect(slimUnsupportedUnit.attachPrunedAccessors(accMixinTarget, 'Demo.Acc', 'alpha\n\tbeta')).toBe(accMixinTarget);
    slimUnsupportedUnit.attachPrunedAccessors(accMixinTarget, 'Demo.Acc', null as unknown as string);
    const alphaDesc = Object.getOwnPropertyDescriptor(accMixinTarget, 'alpha');
    expect(alphaDesc?.configurable).toBe(true);
    expect(alphaDesc?.enumerable).toBe(true);
    expect(() => accMixinTarget.alpha).toThrow(/Demo\.Acc\.alpha[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => {
      accMixinTarget.beta = 42;
    }).toThrow(/Demo\.Acc\.beta[\s\S]*ASHTIDE_PHASER_MODE=full/);
    const unitClassMod = { exports: {} as unknown };
    (
      runInContext(
        `(function(require, module, exports) { ${readFileSync(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'), 'utf8')}\n })`,
        createContext({ Object }),
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(() => { throw new Error('Unexpected Class.js require'); }, unitClassMod, unitClassMod.exports);
    const MixedAccessorCtor = (
      unitClassMod.exports as (def: Record<string, unknown>) => new () => Record<string, unknown>
    )({
      Mixins: [accMixinTarget],
      initialize: function () {},
    });
    const mixedAccInst = new MixedAccessorCtor();
    expect(() => mixedAccInst.alpha).toThrow(/Demo\.Acc\.alpha[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => {
      mixedAccInst.beta = 99;
    }).toThrow(/Demo\.Acc\.beta[\s\S]*ASHTIDE_PHASER_MODE=full/);
    // [Audit R132 #3] Explicit enumerable=false opt-out keeps prototype-attached accessors non-enumerable so Object.assign never triggers throws
    const nonEnumAccTarget: Record<string, unknown> = {};
    expect(slimUnsupportedUnit.attachPrunedAccessors(nonEnumAccTarget, 'Demo.Proto', 'gamma', false)).toBe(nonEnumAccTarget);
    const gammaDesc = Object.getOwnPropertyDescriptor(nonEnumAccTarget, 'gamma');
    expect(gammaDesc?.configurable).toBe(true);
    expect(gammaDesc?.enumerable).toBe(false);
    expect(() => Object.assign({}, nonEnumAccTarget)).not.toThrow();
    expect(() => nonEnumAccTarget.gamma).toThrow(/Demo\.Proto\.gamma[\s\S]*ASHTIDE_PHASER_MODE=full/);

    // [R162] Shared createGuard() cold-path error-isolation helper preserves exact arity, detaches single & paired listeners, and rethrows first error only
    {
      const gOk = slimUnsupportedUnit.createGuard();
      const recordedCalls: Array<{ ctx: unknown; argc: number; args: unknown[] }> = [];
      const recFn = function (this: unknown, ...args: unknown[]) {
        recordedCalls.push({ ctx: this, argc: args.length, args });
      };
      const ctxTag = { id: 'ctx' };
      gOk.run(recFn, ctxTag);
      gOk.run(recFn, ctxTag, 'a');
      gOk.run(recFn, ctxTag, 'a', 'b');
      gOk.run(recFn, ctxTag, 'a', 'b', 'c');
      gOk.run(null, ctxTag);
      gOk.run(undefined, ctxTag);
      expect(recordedCalls).toEqual([
        { ctx: ctxTag, argc: 0, args: [] },
        { ctx: ctxTag, argc: 1, args: ['a'] },
        { ctx: ctxTag, argc: 2, args: ['a', 'b'] },
        { ctx: ctxTag, argc: 3, args: ['a', 'b', 'c'] },
      ]);
      expect(() => gOk.rethrow()).not.toThrow();

      const gErr = slimUnsupportedUnit.createGuard();
      const offLog: Array<[unknown, unknown, unknown]> = [];
      const flakyEmitter = {
        off: (ev: unknown, fn: unknown, ctx: unknown) => {
          offLog.push([ev, fn, ctx]);
          if (ev === 'ev1') throw new Error('guard-ev1-boom');
          if (ev === 'ev2') throw new Error('guard-ev2-secondary');
        },
      };
      const fnA = () => undefined;
      const fnB = () => undefined;
      let ranAfterErr = 0;
      gErr.off(null, 'ignored', fnA, ctxTag);
      gErr.off(flakyEmitter, ['ev1', fnA, 'ev2', fnB, 'ev3', fnA], ctxTag);
      gErr.off(flakyEmitter, 'ev4', fnB, ctxTag);
      gErr.run(() => {
        ranAfterErr += 1;
        throw new Error('guard-run-secondary');
      }, ctxTag);
      gErr.capture(new Error('guard-capture-secondary'));
      expect(ranAfterErr).toBe(1);
      expect(offLog).toEqual([
        ['ev1', fnA, ctxTag],
        ['ev2', fnB, ctxTag],
        ['ev3', fnA, ctxTag],
        ['ev4', fnB, ctxTag],
      ]);
      expect(() => gErr.rethrow()).toThrow('guard-ev1-boom');

      // Falsy first errors (undefined, '', 0) MUST still be captured and rethrown without being overwritten by later errors
      for (const falsyErr of [undefined, '', 0]) {
        const gFalsy = slimUnsupportedUnit.createGuard();
        gFalsy.run(() => { throw falsyErr; });
        gFalsy.run(() => { throw new Error('secondary-should-not-win'); });
        let caught: unknown = Symbol('not-thrown');
        try {
          gFalsy.rethrow();
        } catch (e) {
          caught = e;
        }
        expect(Object.is(caught, falsyErr)).toBe(true);
      }
    }

    const pmSource = readFileSync(PHASER_SLIM_PIPELINE_MANAGER, 'utf8');
    const pmRequires: string[] = [];
    const deviceState = { os: { desktop: true } };
    function makeSimpleClass(def: Record<string, unknown>) {
      const Ctor = function (this: Record<string, unknown>, ...args: unknown[]) {
        const init = def.initialize as ((...a: unknown[]) => void) | undefined;
        if (init) init.apply(this, args);
      } as unknown as new (...args: unknown[]) => Record<string, unknown>;
      for (const [k, v] of Object.entries(def)) {
        if (k !== 'initialize') (Ctor.prototype as Record<string, unknown>)[k] = v;
      }
      return Ctor;
    }
    class MockCustomMap {
      entries: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      constructor(initial?: Array<[string, unknown]>) {
        if (initial) {
          for (const [k, v] of initial) this.entries[k] = v;
        }
      }
      has(k: string) {
        return Object.prototype.hasOwnProperty.call(this.entries, k);
      }
      get(k: string) {
        return this.has(k) ? this.entries[k] : undefined;
      }
      set(k: string, v: unknown) {
        this.entries[k] = v;
        return this;
      }
      delete(k: string) {
        delete this.entries[k];
        return this;
      }
      contains(v: unknown) {
        return Object.values(this.entries).includes(v);
      }
      each(cb: (k: string, v: unknown) => void) {
        for (const [k, v] of Object.entries(this.entries)) cb(k, v);
      }
      clear() {
        this.entries = Object.create(null) as Record<string, unknown>;
      }
    }
    const pipelineConst = {
      MULTI_PIPELINE: 'MultiPipeline',
      SINGLE_PIPELINE: 'SinglePipeline',
      MOBILE_PIPELINE: 'MobilePipeline',
    };
    const makeMockPipelineClass = (kind: string, forceZero = false) =>
      class MockPipeline {
        kind = kind;
        forceZero = forceZero;
        isPostFX = false;
        isPreFX = false;
        hasBooted = false;
        glReset = false;
        name = '';
        manager: unknown = null;
        currentShader = { program: Symbol(kind) };
        bootCount = 0;
        resizeCalls: Array<[number, number]> = [];
        bindCount = 0;
        unbindCount = 0;
        flushCount = 0;
        rebindCount = 0;
        restoreCount = 0;
        destroyCount = 0;
        callOrder: string[] = [];
        onBindArgs: unknown[] = [];
        updateProjCount = 0;
        boot() {
          this.hasBooted = true;
          this.bootCount += 1;
        }
        resize(w: number, h: number) {
          this.resizeCalls.push([w, h]);
        }
        bind() {
          this.bindCount += 1;
        }
        unbind() {
          this.unbindCount += 1;
        }
        flush() {
          this.flushCount += 1;
        }
        rebind() {
          this.rebindCount += 1;
          this.glReset = false;
          this.callOrder.push('rebind');
        }
        restoreContext() {
          this.restoreCount += 1;
          this.callOrder.push('restoreContext');
        }
        destroy() {
          this.destroyCount += 1;
        }
        updateProjectionMatrix() {
          this.updateProjCount += 1;
        }
        onBind(go: unknown) {
          this.onBindArgs.push(go);
        }
      };

    const realPmClassSource = readFileSync(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'), 'utf8');
    const realPmClassMod = { exports: {} as unknown };
    (
      runInContext(
        `(function(require, module, exports) { ${realPmClassSource}\n })`,
        createContext({ console, Object, Error, Boolean }),
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(
      (id: string) => {
        throw new Error(`Unexpected Class.js require: ${id}`);
      },
      realPmClassMod,
      realPmClassMod.exports,
    );
    const pmModule = { exports: {} as unknown };
    const pmVmCtx = createContext({ console, Object, Error, Boolean });
    (
      runInContext(
        `(function(require, module, exports) { ${pmSource}\n })`,
        pmVmCtx,
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(
      (id: string) => {
        pmRequires.push(id);
        if (id === './phaser-slim-map.cjs') return MockCustomMap;
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(pmVmCtx);
        expect(existsSync(resolve(CONFIG_ROOT, 'node_modules', id)), `missing Phaser dep: ${id}`).toBe(true);
        if (id.endsWith('/utils/Class.js')) return realPmClassMod.exports;
        if (id.endsWith('/pipelines/const.js')) return pipelineConst;
        if (id.endsWith('/device/index.js')) return deviceState;
        if (id.endsWith('/MultiPipeline.js')) return makeMockPipelineClass('multi', false);
        if (id.endsWith('/MobilePipeline.js')) return makeMockPipelineClass('mobile', true);
        if (id.endsWith('/array/Each.js')) {
          return (arr: unknown[], cb: (v: unknown) => void) => arr.forEach(cb);
        }
        if (id.endsWith('/array/Remove.js')) {
          return (arr: unknown[], item: unknown) => {
            const idx = arr.indexOf(item);
            if (idx !== -1) arr.splice(idx, 1);
          };
        }
        throw new Error(`Unexpected require in phaser-slim-pipeline-manager.cjs: ${id}`);
      },
      pmModule,
      pmModule.exports,
    );
    // Ensure zero FX/Utility/Light/Rope/BitmapMask/RenderTarget/SinglePipeline requires slipped in
    expect(
      pmRequires.some((r) => /FX|Utility|Light|Rope|BitmapMask|RenderTarget|SinglePipeline/.test(r)),
    ).toBe(false);

    const SlimPipelineManager = pmModule.exports as new (renderer: unknown) => Record<string, unknown>;
    const glCalls: string[] = [];
    const mockRenderer = {
      game: { id: 'ashtide-test-game' },
      width: 540,
      height: 960,
      currentProgram: null as unknown,
      vaoExtension: { bindVertexArrayOES: () => glCalls.push('vao:null') },
      hasActiveStencilMask: () => false,
      setBlendMode: () => glCalls.push('blend:0'),
      gl: {
        DEPTH_TEST: 1,
        CULL_FACE: 2,
        STENCIL_TEST: 3,
        DEPTH_BUFFER_BIT: 4,
        STENCIL_BUFFER_BIT: 8,
        disable: (cap: number) => glCalls.push(`disable:${cap}`),
        clear: (mask: number) => glCalls.push(`clear:${mask}`),
        viewport: (x: number, y: number, w: number, h: number) => glCalls.push(`vp:${x},${y},${w},${h}`),
      },
    };

    const pm = new SlimPipelineManager(mockRenderer);
    (pm.boot as (cfg: unknown, def: string, autoMobile: boolean) => void)(
      { frameInc: 64 },
      'MultiPipeline',
      true,
    );
    expect((pm.renderTargets as unknown[]).length).toBe(0);
    expect(pm.UTILITY_PIPELINE).toBeNull();
    expect(pm.FX_PIPELINE).toBeNull();
    expect(pm.BITMAPMASK_PIPELINE).toBeNull();
    // Round-4K-4A + [Audit R124 #1]: cold boot on desktop boots ONLY MultiPipeline (3 -> 1 shaders),
    // while has('MobilePipeline') & lazy MOBILE_PIPELINE getter remain 100% coherent with get('MobilePipeline')!
    const pmBootedMap = pm.pipelines as { has: (k: string) => boolean };
    expect(pmBootedMap.has('MultiPipeline')).toBe(true);
    expect(pmBootedMap.has('MobilePipeline')).toBe(false); // 3 -> 1 cold-boot proof: NOT instantiated yet!
    expect(pm.MULTI_PIPELINE).toBeTruthy();
    expect(pm.default).toBe(pm.MULTI_PIPELINE);
    expect((pm.has as (k: string) => boolean)('MultiPipeline')).toBe(true);
    expect((pm.has as (k: string) => boolean)('SinglePipeline')).toBe(false);
    expect((pm.has as (k: string) => boolean)('MobilePipeline')).toBe(true);
    expect(pmBootedMap.has('MobilePipeline')).toBe(false); // has() MUST NOT instantiate MobilePipeline!

    // Switching active pipeline binds, updates projection, and tracks forceZero
    const multi = (pm.setMulti as () => Record<string, unknown>)();
    expect(multi).toBe(pm.MULTI_PIPELINE);
    expect(multi.bindCount).toBe(1);
    expect(multi.updateProjCount).toBe(1);
    expect((pm.forceZero as () => boolean)()).toBe(false);
    mockRenderer.currentProgram = (multi.currentShader as { program: symbol }).program;
    expect((pm.isCurrent as (p: unknown) => boolean)(multi)).toBe(true);

    // Lazy instantiation: get('MobilePipeline') boots MobilePipeline on demand and populates MOBILE_PIPELINE
    const mobile = (pm.get as (k: string) => Record<string, unknown>)('MobilePipeline');
    expect(mobile).toBeTruthy();
    expect(pm.MOBILE_PIPELINE).toBe(mobile);
    expect((pm.has as (k: string) => boolean)('MobilePipeline')).toBe(true);
    (pm.set as (p: unknown) => unknown)(mobile);
    expect(multi.flushCount).toBe(1);
    expect(multi.unbindCount).toBe(1);
    expect(mobile.bindCount).toBe(1);
    expect((pm.forceZero as () => boolean)()).toBe(true);

    // clear -> rebind -> restoreContext lifecycle (restoreContext runs before rebind, zero double-rebind churn)
    (pm.clear as () => void)();
    expect(pm.current).toBeNull();
    expect(pm.previous).toBe(mobile);
    (pm.restoreContext as () => void)();
    expect(pm.current).toBe(mobile);
    expect(mobile.rebindCount).toBe(1);
    expect(mobile.restoreCount).toBe(1);
    expect(mobile.callOrder).toEqual(['restoreContext', 'rebind']);
    expect(mobile.glReset).toBe(false);
    expect(glCalls).toContain('vp:0,0,540,960');

    // [Audit R118 #3] Mid-frame context loss (current !== null, previous === null) must restore active pipeline cleanly
    pm.previous = null;
    (pm.restoreContext as () => void)();
    expect(pm.current).toBe(mobile);
    expect(mobile.glReset).toBe(false);
    expect(mobile.restoreCount).toBe(2);
    expect(mobile.rebindCount).toBe(2);

    // [Audit R118 #3] remove('MultiPipeline', false) must clear cached ref AND NOT resurrect on get()/setMulti()
    (pm.remove as (k: string, removeClass?: boolean) => void)('MultiPipeline', false);
    expect(pm.MULTI_PIPELINE).toBeNull();
    expect((pm.has as (k: string) => boolean)('MultiPipeline')).toBe(false);
    expect((pm.get as (k: string) => unknown)('MultiPipeline')).toBeUndefined();
    expect((pm.setMulti as () => unknown)()).toBeUndefined();

    // [Audit R118 #3 + R143 #3] After remove('MobilePipeline', false), add('MobilePipeline', custom) on desktop PM must populate MOBILE_PIPELINE (stock Phaser 3.90 semantics)
    const customAddPm = new SlimPipelineManager(mockRenderer);
    (customAddPm.boot as (cfg: unknown, def: string, autoMobile: boolean) => void)(undefined, 'MultiPipeline', false);
    (customAddPm.remove as (k: string, removeClass?: boolean) => void)('MobilePipeline', false);
    const customMobileInst = new (makeMockPipelineClass('custom-mobile', true))();
    (customAddPm.add as (n: string, p: unknown) => unknown)('MobilePipeline', customMobileInst);
    expect(customAddPm.MOBILE_PIPELINE).toBe(customMobileInst);
    // [Audit R118 #2] destroy() must invoke destroy() on booted pipelines & postPipelines AND skip flush() when contextLost=true
    const fakePostPipe = { destroyCount: 0, destroy() { this.destroyCount += 1; } };
    (customAddPm.postPipelineInstances as unknown[]).push(fakePostPipe);
    const bootedCustomMulti = customAddPm.MULTI_PIPELINE as Record<string, unknown>;
    (customAddPm.set as (p: unknown) => unknown)(bootedCustomMulti);
    const flushBeforeLostDestroy = bootedCustomMulti.flushCount as number;
    (mockRenderer as Record<string, unknown>).contextLost = true;
    (customAddPm.destroy as () => void)();
    (mockRenderer as Record<string, unknown>).contextLost = false;
    expect(bootedCustomMulti.flushCount).toBe(flushBeforeLostDestroy);
    expect(bootedCustomMulti.destroyCount).toBe(1);
    expect(customMobileInst.destroyCount).toBe(1);
    expect(fakePostPipe.destroyCount).toBe(1);

    // preBatch / postBatch / preBatchCamera / postBatchCamera no-op cleanly when hasPostPipeline=false
    (pm.preBatch as (g: unknown) => void)({ hasPostPipeline: false });
    (pm.postBatch as (g: unknown) => void)({ hasPostPipeline: false });
    (pm.preBatchCamera as (c: unknown) => void)({ hasPostPipeline: false });
    (pm.postBatchCamera as (c: unknown) => void)({ hasPostPipeline: false });

    // Unsupported FX/Utility methods must fail loudly with actionable slim-mode error
    for (const badMethod of [
      'copyFrame',
      'copyToGame',
      'drawFrame',
      'blendFrames',
      'blendFramesAdditive',
      'clearFrame',
      'blitFrame',
      'copyFrameRect',
      'setUtility',
      'setFX',
      'getRenderTarget',
      'getSwapRenderTarget',
      'getAltSwapRenderTarget',
    ]) {
      expect(() => (pm[badMethod] as () => void)()).toThrow(/ASHTIDE_PHASER_MODE=slim/);
    }

    // autoMobilePipeline boots ONLY MobilePipeline on mobile, while has('MultiPipeline') & lazy MULTI_PIPELINE stay coherent ([Audit R124 #1])
    deviceState.os.desktop = false;
    const mobilePm = new SlimPipelineManager(mockRenderer);
    (mobilePm.boot as (cfg: unknown, def: string, autoMobile: boolean) => void)(
      undefined,
      'MultiPipeline',
      true,
    );
    const mobileBootedMap = mobilePm.pipelines as { has: (k: string) => boolean };
    expect(mobileBootedMap.has('MobilePipeline')).toBe(true);
    expect(mobileBootedMap.has('MultiPipeline')).toBe(false); // 1 shader at mobile cold boot
    expect(mobilePm.MOBILE_PIPELINE).toBeTruthy();
    expect(mobilePm.default).toBe(mobilePm.MOBILE_PIPELINE);
    expect((mobilePm.has as (k: string) => boolean)('MultiPipeline')).toBe(true);
    expect(mobileBootedMap.has('MultiPipeline')).toBe(false);
    // Accessing MULTI_PIPELINE directly on mobile lazily boots MultiPipeline (no TypeError!)
    const lazyMultiProp = mobilePm.MULTI_PIPELINE as Record<string, unknown>;
    expect(lazyMultiProp).toBeTruthy();
    expect(mobileBootedMap.has('MultiPipeline')).toBe(true);
    expect((mobilePm.setMulti as () => Record<string, unknown>)()).toBe(lazyMultiProp);

    // [Audit R124 #5 + R130 #2] Transient throw during lazy _ensureBuiltIn MUST destroy the failed orphan instance (clearing manager) and MUST NOT permanently brick future get()/setMulti() calls!
    const flakyPm = new SlimPipelineManager(mockRenderer);
    (flakyPm.boot as (cfg: unknown, def: string, autoMobile: boolean) => void)(undefined, 'MultiPipeline', true);
    let failFirstMulti = true;
    const flakyOrphans: Array<Record<string, unknown>> = [];
    let flakyOrphanDestroyCount = 0;
    const FlakyMulti = class extends makeMockPipelineClass('flaky-multi', false) {
      override boot() {
        if (failFirstMulti) {
          failFirstMulti = false;
          flakyOrphans.push(this as unknown as Record<string, unknown>);
          throw new Error('transient-context-lost-boot');
        }
        super.boot();
      }
      override destroy() {
        flakyOrphanDestroyCount += 1;
        super.destroy();
      }
    };
    (flakyPm.classes as { set: (k: string, v: unknown) => void }).set('MultiPipeline', FlakyMulti);
    expect(() => (flakyPm.get as (k: string) => unknown)('MultiPipeline')).toThrow('transient-context-lost-boot');
    expect(flakyOrphans).toHaveLength(1);
    expect(flakyOrphanDestroyCount).toBe(1);
    expect(flakyOrphans[0]?.manager).toBeNull();
    const recoveredMulti = (flakyPm.get as (k: string) => Record<string, unknown>)('MultiPipeline');
    expect(recoveredMulti).toBeTruthy();
    expect(flakyPm.MULTI_PIPELINE).toBe(recoveredMulti);
    // Direct pm.add() boot failure must also roll back pipeline.manager to null
    const DirectFailPipe = class extends makeMockPipelineClass('direct-fail', false) {
      override boot() {
        throw new Error('direct-add-boot-fail');
      }
    };
    const directFailInst = new DirectFailPipe() as unknown as Record<string, unknown>;
    expect(() => (flakyPm.add as (n: string, p: unknown) => unknown)('DirectFail', directFailInst)).toThrow('direct-add-boot-fail');
    expect(directFailInst.manager).toBeNull();
    expect((flakyPm.has as (k: string) => boolean)('DirectFail')).toBe(false);
    // Prototype keys ('toString') must NOT pass _lazyBuiltIns check
    expect((flakyPm.has as (k: string) => boolean)('toString')).toBe(false);
    expect((flakyPm.get as (k: string) => unknown)('toString')).toBeUndefined();
    (flakyPm.destroy as () => void)();
    expect(flakyPm.MULTI_PIPELINE).toBeNull();
    expect(flakyPm.MOBILE_PIPELINE).toBeNull();

    // [Audit R124 #2] Array-form pipelineConfig ([Class, { name, pipeline }]), PostFX probe destroy(), & null/'' defaultPipeline fallback
    deviceState.os.desktop = true;
    let postProbeDestroyed = 0;
    const NamedPipeClass = class extends makeMockPipelineClass('arr-pipe', false) {
      override name = 'ArrCustomPipe';
    };
    const EntryPipeClass = makeMockPipelineClass('entry-pipe', false);
    const ProbePostFXClass = class {
      isPostFX = true;
      name = 'ProbePostFX';
      destroy() {
        postProbeDestroyed += 1;
      }
    };
    const arrPm = new SlimPipelineManager(mockRenderer);
    (arrPm.boot as (cfg: unknown, def: unknown, autoMobile?: boolean) => void)(
      [NamedPipeClass, { name: 'NamedEntryPipe', pipeline: EntryPipeClass }, { name: 'ProbeFX', pipeline: ProbePostFXClass }],
      '',
      false,
    );
    expect((arrPm.has as (k: string) => boolean)('ArrCustomPipe')).toBe(true);
    expect((arrPm.has as (k: string) => boolean)('NamedEntryPipe')).toBe(true);
    expect((arrPm.has as (k: string) => boolean)('0')).toBe(false);
    expect((arrPm.postPipelineClasses as { has: (k: string) => boolean }).has('ProbeFX')).toBe(true);
    expect(postProbeDestroyed).toBe(1);
    expect(arrPm.default).toBe(arrPm.MULTI_PIPELINE);
    (arrPm.destroy as () => void)();
    const nullDefPm = new SlimPipelineManager(mockRenderer);
    (nullDefPm.boot as (cfg: unknown, def: unknown, autoMobile?: boolean) => void)(undefined, null, false);
    expect(nullDefPm.default).toBe(nullDefPm.MULTI_PIPELINE);
    (nullDefPm.destroy as () => void)();

    // [Audit R134 #4] Built-in precedence parity with stock Phaser 3.90 (PipelineManager.js:483): pipelineConfig entry named 'MultiPipeline' MUST NOT hijack built-in MultiPipeline, destroys its unused probe cleanly, and object pipelineConfig.frameInc is honored
    let ignoredMultiProbeDestroyCount = 0;
    const CustomMultiOverride = class extends makeMockPipelineClass('custom-multi', false) {
      override destroy() {
        ignoredMultiProbeDestroyCount += 1;
        super.destroy();
      }
    };
    deviceState.os.desktop = true;
    const overridePm = new SlimPipelineManager(mockRenderer);
    const builtInMultiClass = (overridePm.classes as { get: (k: string) => unknown }).get('MultiPipeline');
    (overridePm.boot as (cfg: unknown, def?: string, autoMobile?: boolean) => void)(
      { MultiPipeline: CustomMultiOverride, frameInc: 64 },
      undefined,
      false,
    );
    expect(overridePm.MULTI_PIPELINE).toBe(overridePm.default);
    expect((overridePm.MULTI_PIPELINE as Record<string, unknown>).kind).toBe('multi');
    expect((overridePm.classes as { get: (k: string) => unknown }).get('MultiPipeline')).toBe(builtInMultiClass);
    expect(ignoredMultiProbeDestroyCount).toBe(1);
    expect(overridePm.frameInc).toBe(64);
    (overridePm.destroy as () => void)();
    (mobilePm.destroy as () => void)();

    // [Audit R130 #2 + R134 #3] Transactional boot() rollback: failing custom entry OR invalid defaultPipeline MUST destroy & remove ALL earlier custom pipelines/classes/postClasses from that failed boot() and restore frameInc
    deviceState.os.desktop = true;
    const rollbackPm1 = new SlimPipelineManager(mockRenderer);
    const rolledBackA: Array<Record<string, unknown>> = [];
    let rolledBackADestroyCount = 0;
    const GoodCustomA = class extends makeMockPipelineClass('good-custom-a', false) {
      override name = 'GoodCustomA';
      override boot() {
        rolledBackA.push(this as unknown as Record<string, unknown>);
        super.boot();
      }
      override destroy() {
        rolledBackADestroyCount += 1;
        super.destroy();
      }
    };
    const failedCustomB: Array<Record<string, unknown>> = [];
    let failedCustomBDestroyCount = 0;
    const ThrowingCustomB = class extends makeMockPipelineClass('throwing-custom-b', false) {
      override name = 'ThrowingCustomB';
      override boot() {
        failedCustomB.push(this as unknown as Record<string, unknown>);
        throw new Error('custom-b-boot-fail');
      }
      override destroy() {
        failedCustomBDestroyCount += 1;
        super.destroy();
      }
    };
    expect(() =>
      (rollbackPm1.boot as (cfg: unknown, def?: string, autoMobile?: boolean) => void)(
        [GoodCustomA, ThrowingCustomB],
        undefined,
        false,
      ),
    ).toThrow('custom-b-boot-fail');
    expect(rolledBackA).toHaveLength(1);
    expect(rolledBackADestroyCount).toBe(1);
    expect(rolledBackA[0]?.manager).toBeNull();
    expect(failedCustomB).toHaveLength(1);
    expect(failedCustomBDestroyCount).toBe(1);
    expect(failedCustomB[0]?.manager).toBeNull();
    expect((rollbackPm1.pipelines as { has: (k: string) => boolean }).has('GoodCustomA')).toBe(false);
    expect((rollbackPm1.classes as { has: (k: string) => boolean }).has('GoodCustomA')).toBe(false);
    expect((rollbackPm1.classes as { has: (k: string) => boolean }).has('ThrowingCustomB')).toBe(false);
    expect((rollbackPm1.has as (k: string) => boolean)('MultiPipeline')).toBe(false);
    expect(rollbackPm1.MULTI_PIPELINE).toBeNull();
    expect(rollbackPm1.default).toBeNull();
    (rollbackPm1.destroy as () => void)();

    // [Audit R47 P3-3 + R130 #2 + R134 #3] Configuring a pruned defaultPipeline in slim mode MUST fail fast, roll back earlier custom/postFX config registrations + frameInc, AND leave _booted=false
    const badDefPm = new SlimPipelineManager(mockRenderer);
    let badDefCustomDestroyed = 0;
    const BadDefCustomPipe = class extends makeMockPipelineClass('bad-def-custom', false) {
      override destroy() {
        badDefCustomDestroyed += 1;
        super.destroy();
      }
    };
    expect(() =>
      (badDefPm.boot as (cfg: unknown, def: string, autoMobile: boolean) => void)(
        { CustomBeforeFail: BadDefCustomPipe, PostBeforeFail: ProbePostFXClass, frameInc: 48 },
        'SinglePipeline',
        false,
      ),
    ).toThrow(/ASHTIDE_PHASER_MODE=slim/);
    expect(badDefCustomDestroyed).toBe(1);
    expect((badDefPm.pipelines as { has: (k: string) => boolean }).has('CustomBeforeFail')).toBe(false);
    expect((badDefPm.classes as { has: (k: string) => boolean }).has('CustomBeforeFail')).toBe(false);
    expect((badDefPm.postPipelineClasses as { has: (k: string) => boolean }).has('PostBeforeFail')).toBe(false);
    expect(badDefPm.frameInc).toBe(32);
    expect((badDefPm.has as (k: string) => boolean)('MultiPipeline')).toBe(false);
    expect((badDefPm.has as (k: string) => boolean)('MobilePipeline')).toBe(false);
    expect(badDefPm.MULTI_PIPELINE).toBeNull();
    expect(badDefPm.MOBILE_PIPELINE).toBeNull();
    expect(badDefPm.default).toBeNull();
    (badDefPm.destroy as () => void)();

    // [Audit R137 #1] Re-entrant MULTI_PIPELINE read + manager.set(this) during a failing lazy boot()/resize() MUST NOT cache a destroyed instance in _multiPipeline or leave current/previous dangling!
    deviceState.os.desktop = false;
    const reentrantPm = new SlimPipelineManager(mockRenderer);
    (reentrantPm.boot as (cfg: unknown, def: string, autoMobile: boolean) => void)(undefined, 'MultiPipeline', true);
    let failReentrantOnce = true;
    const reentrantInstances: Array<Record<string, unknown>> = [];
    const ReentrantFailMulti = class extends makeMockPipelineClass('reentrant-multi', false) {
      override boot() {
        reentrantInstances.push(this as unknown as Record<string, unknown>);
        super.boot();
        if (failReentrantOnce) {
          failReentrantOnce = false;
          // Re-entrantly read MULTI_PIPELINE & activate this pipeline before throwing in boot/resize
          const mgr = this.manager as Record<string, unknown>;
          void mgr.MULTI_PIPELINE;
          (mgr.set as (p: unknown) => unknown)(this);
          throw new Error('reentrant-multi-boot-fail');
        }
      }
    };
    (reentrantPm.classes as { set: (k: string, v: unknown) => void }).set('MultiPipeline', ReentrantFailMulti);
    expect(() => reentrantPm.MULTI_PIPELINE).toThrow('reentrant-multi-boot-fail');
    expect(reentrantPm._multiPipeline).toBeNull();
    expect(reentrantPm.current).toBeNull();
    expect(reentrantPm.previous).toBeNull();
    const freshMulti = reentrantPm.MULTI_PIPELINE as Record<string, unknown>;
    expect(freshMulti).toBeTruthy();
    expect(freshMulti).not.toBe(reentrantInstances[0]);
    expect(freshMulti.destroyCount).toBe(0);
    (reentrantPm.destroy as () => void)();
    deviceState.os.desktop = true;

    // [Audit R137 #2 & #3] boot() rollback clears dangling current/previous, restores pre-existing classes entries, guards unbooted PostFX/duplicate probe destroy() throws, AND exposes built-ins during pipelineConfig boot (rolling back materialized built-ins if boot() later fails!)
    const rollbackPm2 = new SlimPipelineManager(mockRenderer);
    const PriorRetainedClass = makeMockPipelineClass('prior-retained', false);
    (rollbackPm2.classes as { set: (k: string, v: unknown) => void }).set('SharedCustom', PriorRetainedClass);
    let probeSawBuiltInHas = false;
    let probeSawMultiPipe: unknown = null;
    const BootProbeCustom = class extends makeMockPipelineClass('boot-probe-custom', false) {
      override name = 'SharedCustom';
      override boot() {
        super.boot();
        const mgr = this.manager as Record<string, unknown>;
        probeSawBuiltInHas = (mgr.has as (k: string) => boolean)('MultiPipeline');
        probeSawMultiPipe = mgr.MULTI_PIPELINE;
        (mgr.set as (p: unknown) => unknown)(this);
      }
    };
    const LateFailCustom = class extends makeMockPipelineClass('late-fail-custom', false) {
      override name = 'LateFailCustom';
      override boot() {
        throw new Error('late-config-boom');
      }
    };
    expect(() =>
      (rollbackPm2.boot as (cfg: unknown, def?: string, autoMobile?: boolean) => void)(
        [BootProbeCustom, LateFailCustom],
        undefined,
        false,
      ),
    ).toThrow('late-config-boom');
    // Built-in MultiPipeline WAS accessible during BootProbeCustom.boot() (stock Phaser 3.90 parity), then rolled back cleanly when LateFailCustom threw!
    expect(probeSawBuiltInHas).toBe(true);
    expect(probeSawMultiPipe).toBeTruthy();
    expect((probeSawMultiPipe as Record<string, unknown>).destroyCount).toBe(1);
    expect(rollbackPm2.current).toBeNull();
    expect(rollbackPm2.previous).toBeNull();
    expect(rollbackPm2._multiPipeline).toBeNull();
    expect((rollbackPm2.pipelines as { has: (k: string) => boolean }).has('MultiPipeline')).toBe(false);
    expect((rollbackPm2.classes as { get: (k: string) => unknown }).get('SharedCustom')).toBe(PriorRetainedClass);
    (rollbackPm2.destroy as () => void)();

    // Unguarded PostFX / duplicate probe destroy() throwing when manager == null must NOT abort boot()
    const probeThrowPm = new SlimPipelineManager(mockRenderer);
    const ThrowingProbePostFX = class {
      isPostFX = true;
      name = 'ThrowingProbeFX';
      destroy() {
        throw new Error('unbooted-postfx-destroy-boom');
      }
    };
    const ThrowingDupMulti = class extends makeMockPipelineClass('dup-multi-throw', false) {
      override destroy() {
        throw new Error('unbooted-dup-destroy-boom');
      }
    };
    expect(() =>
      (probeThrowPm.boot as (cfg: unknown, def?: string, autoMobile?: boolean) => void)(
        { ThrowingProbeFX: ThrowingProbePostFX, MultiPipeline: ThrowingDupMulti },
        undefined,
        false,
      ),
    ).not.toThrow();
    expect((probeThrowPm.postPipelineClasses as { has: (k: string) => boolean }).has('ThrowingProbeFX')).toBe(true);
    expect((probeThrowPm.MULTI_PIPELINE as Record<string, unknown>).kind).toBe('multi');
    (probeThrowPm.destroy as () => void)();

    // [Audit R143 #3] Post-boot add() colliding with an unmaterialized lazy built-in MUST warn and preserve the built-in (stock Phaser 3.90 parity), while post-remove() re-add still works!
    const lazyAddPm = new SlimPipelineManager(mockRenderer);
    (lazyAddPm.boot as (cfg?: unknown, def?: string, autoMobile?: boolean) => void)(
      undefined,
      'MultiPipeline',
      true,
    );
    expect((lazyAddPm.has as (k: string) => boolean)('MobilePipeline')).toBe(true);
    const warnMessages: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnMessages.push(args.map((a) => String(a)).join(' '));
    };
    try {
      const fakeCustomMobile = {
        kind: 'fake-custom-mobile',
        hasBooted: true,
        isPreFX: false,
        isPostFX: false,
        boot: () => undefined,
        resize: () => undefined,
        destroy: () => undefined,
      };
      (lazyAddPm.add as (n: string, p: unknown) => unknown)('MobilePipeline', fakeCustomMobile);
      expect(warnMessages).toContain('Pipeline exists: MobilePipeline');
      expect(((lazyAddPm.get as (n: string) => Record<string, unknown>)('MobilePipeline')).kind).toBe('mobile');
      expect((lazyAddPm.MOBILE_PIPELINE as Record<string, unknown>).kind).toBe('mobile');
      // After remove(), adding a replacement with the same name MUST succeed
      (lazyAddPm.remove as (n: string) => void)('MobilePipeline');
      expect((lazyAddPm.has as (k: string) => boolean)('MobilePipeline')).toBe(false);
      (lazyAddPm.add as (n: string, p: unknown) => unknown)('MobilePipeline', fakeCustomMobile);
      expect((lazyAddPm.get as (n: string) => unknown)('MobilePipeline')).toBe(fakeCustomMobile);
    } finally {
      console.warn = origWarn;
    }
    (lazyAddPm.destroy as () => void)();

    // [Audit R145 #2] destroy() MUST clear live/lazy state BEFORE teardown callbacks, survive flush()/element destroy() throws without leaking remaining pipelines or manager refs, and rethrow the first error
    const teardownPm = new SlimPipelineManager(mockRenderer);
    (teardownPm.boot as (cfg?: unknown, def?: string, autoMobile?: boolean) => void)(
      undefined,
      'MultiPipeline',
      true,
    );
    let sawHasMobileDuringTeardown: boolean | null = null;
    let sawMultiDuringTeardown: unknown = 'unset';
    let pipeBDestroyed = false;
    let postPDestroyed = false;
    (teardownPm.add as (n: string, p: unknown) => unknown)('PipeA', {
      hasBooted: true,
      isPreFX: false,
      isPostFX: false,
      boot: () => undefined,
      resize: () => undefined,
      destroy: () => {
        sawHasMobileDuringTeardown = (teardownPm.has as (k: string) => boolean)('MobilePipeline');
        sawMultiDuringTeardown = teardownPm.MULTI_PIPELINE;
        throw new Error('pipe-a-teardown-boom');
      },
    });
    (teardownPm.add as (n: string, p: unknown) => unknown)('PipeB', {
      hasBooted: true,
      isPreFX: false,
      isPostFX: false,
      boot: () => undefined,
      resize: () => undefined,
      destroy: () => {
        pipeBDestroyed = true;
      },
    });
    (teardownPm.postPipelineInstances as unknown[]).push({
      destroy: () => {
        postPDestroyed = true;
      },
    });
    expect(() => (teardownPm.destroy as () => void)()).toThrow('pipe-a-teardown-boom');
    expect(sawHasMobileDuringTeardown).toBe(false);
    expect(sawMultiDuringTeardown).toBeNull();
    expect(pipeBDestroyed).toBe(true);
    expect(postPDestroyed).toBe(true);
    expect(teardownPm._booted).toBe(false);
    expect(teardownPm.pipelines).toBeNull();
    expect(teardownPm.renderer).toBeNull();
    expect(teardownPm.game).toBeNull();
    expect(teardownPm.default).toBeNull();
    expect(teardownPm.current).toBeNull();
    expect(teardownPm.MULTI_PIPELINE).toBeNull();
    expect(() => (teardownPm.destroy as () => void)()).not.toThrow();

    // flush() throwing inside destroy() MUST still destroy all pipelines and null manager refs
    const flushFailPm = new SlimPipelineManager(mockRenderer);
    (flushFailPm.boot as (cfg?: unknown, def?: string, autoMobile?: boolean) => void)(
      undefined,
      'MultiPipeline',
      false,
    );
    let flushFailPipeDestroyed = false;
    const throwingCurrentPipe = {
      hasBooted: true,
      isPreFX: false,
      isPostFX: false,
      boot: () => undefined,
      resize: () => undefined,
      flush: () => {
        throw new Error('flush-on-destroy-boom');
      },
      destroy: () => {
        flushFailPipeDestroyed = true;
      },
    };
    (flushFailPm.add as (n: string, p: unknown) => unknown)('FlushFailPipe', throwingCurrentPipe);
    flushFailPm.current = throwingCurrentPipe;
    expect(() => (flushFailPm.destroy as () => void)()).toThrow('flush-on-destroy-boom');
    expect(flushFailPipeDestroyed).toBe(true);
    expect(flushFailPm.pipelines).toBeNull();
    expect(flushFailPm.renderer).toBeNull();

    // [Audit R145 #3] Explicit MULTI_PIPELINE / MOBILE_PIPELINE property setters MUST NOT resurrect lazy built-ins after = null nor get clobbered by read-only get()
    deviceState.os.desktop = false;
    const setterMobilePm = new SlimPipelineManager(mockRenderer);
    (setterMobilePm.boot as (cfg?: unknown, def?: string, autoMobile?: boolean) => void)(
      undefined,
      undefined,
      true,
    );
    setterMobilePm.MULTI_PIPELINE = null;
    expect(setterMobilePm.MULTI_PIPELINE).toBeNull();
    expect((setterMobilePm.pipelines as { has: (k: string) => boolean }).has('MultiPipeline')).toBe(false);
    (setterMobilePm.destroy as () => void)();
    deviceState.os.desktop = true;

    const setterDesktopPm = new SlimPipelineManager(mockRenderer);
    (setterDesktopPm.boot as (cfg?: unknown, def?: string, autoMobile?: boolean) => void)(
      undefined,
      'MultiPipeline',
      false,
    );
    const explicitCustomMobile = { name: 'ExplicitCustomMobile' };
    setterDesktopPm.MOBILE_PIPELINE = explicitCustomMobile;
    const fetchedBuiltInMobile = (setterDesktopPm.get as (k: string) => Record<string, unknown>)('MobilePipeline');
    expect(fetchedBuiltInMobile.kind).toBe('mobile');
    expect(setterDesktopPm.MOBILE_PIPELINE).toBe(explicitCustomMobile);
    // remove('MobilePipeline') resets explicit override so re-add populates MOBILE_PIPELINE
    (setterDesktopPm.remove as (k: string, removeClass?: boolean) => void)('MobilePipeline', false);
    const reAddedMobile = new (makeMockPipelineClass('readded-mobile', true))();
    (setterDesktopPm.add as (n: string, p: unknown) => unknown)('MobilePipeline', reAddedMobile);
    expect(setterDesktopPm.MOBILE_PIPELINE).toBe(reAddedMobile);
    (setterDesktopPm.destroy as () => void)();

    // [Audit R150 #2] postBatch / postBatchCamera MUST re-evaluate postPipelines.length dynamically so a callback removing a sibling post-pipeline never crashes with TypeError
    const mutatingPostTarget: { hasPostPipeline: boolean; postPipelines: Array<{ active: boolean; postBatch: () => void }> } = {
      hasPostPipeline: true,
      postPipelines: [],
    };
    const postCalls: string[] = [];
    mutatingPostTarget.postPipelines.push(
      {
        active: true,
        postBatch: () => {
          postCalls.push('p0');
          mutatingPostTarget.postPipelines.pop();
        },
      },
      {
        active: true,
        postBatch: () => {
          postCalls.push('p1');
        },
      },
    );
    expect(() => (pm.postBatch as (t: unknown) => void)(mutatingPostTarget)).not.toThrow();
    expect(postCalls).toEqual(['p0']);

    // destroy() must clean up and remain safely idempotent if called twice
    (pm.destroy as () => void)();
    expect(pm.renderer).toBeNull();
    expect(pm.MULTI_PIPELINE).toBeNull();
    expect(() => (pm.destroy as () => void)()).not.toThrow();

    // 3. Execute phaser-slim-fx-stub.cjs in VM and verify lifecycle + fail-loudly guards
    const fxSource = readFileSync(PHASER_SLIM_FX_STUB, 'utf8');
    const fxRequires: string[] = [];
    const fxModule = { exports: {} as unknown };
    const fxVmCtx = createContext({ Error, Boolean, Object });
    (
      runInContext(
        `(function(require, module, exports) { ${fxSource}\n })`,
        fxVmCtx,
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(
      (id: string) => {
        fxRequires.push(id);
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(fxVmCtx);
        expect(existsSync(resolve(CONFIG_ROOT, 'node_modules', id)), `missing Phaser dep: ${id}`).toBe(true);
        if (id.endsWith('/utils/Class.js')) return makeSimpleClass;
        throw new Error(`Unexpected require in phaser-slim-fx-stub.cjs: ${id}`);
      },
      fxModule,
      fxModule.exports,
    );
    expect(fxRequires.sort()).toEqual(['./phaser-slim-unsupported.cjs', 'phaser/src/utils/Class.js']);

    const SlimFX = fxModule.exports as new (go: unknown, isPost: boolean) => Record<string, unknown>;
    let resetPostCalls = 0;
    let resetPipelineCalls = 0;
    const mockGo = {
      resetPostPipeline: () => {
        resetPostCalls += 1;
      },
      resetPipeline: () => {
        resetPipelineCalls += 1;
      },
    };
    const postFx = new SlimFX(mockGo, true);
    const preFx = new SlimFX(mockGo, false);
    expect(postFx.isPost).toBe(true);
    expect(preFx.isPost).toBe(false);
    expect((preFx.setPadding as (n: number) => unknown)(8)).toBe(mockGo);
    expect(preFx.padding).toBe(8);
    // [Audit R47 P3-2] postFX.enable() no-ops cleanly like stock Phaser, while preFX.enable() fails loudly in slim mode
    expect(() => (postFx.enable as () => void)()).not.toThrow();
    expect(() => (preFx.enable as () => void)()).toThrow(/ASHTIDE_PHASER_MODE=slim/);
    expect(preFx.enabled).toBe(false);
    expect((preFx.disable as (c: boolean) => unknown)(true)).toBe(mockGo);
    expect(resetPipelineCalls).toBe(1);
    expect((postFx.clear as () => unknown)()).toBe(mockGo);
    expect(resetPostCalls).toBe(1);
    for (const fxMethod of ['add', 'addGlow', 'addBloom', 'addBlur', 'addColorMatrix', 'addShadow', 'addVignette']) {
      expect(() => (postFx[fxMethod] as () => void)()).toThrow(/ASHTIDE_PHASER_MODE=slim/);
    }
    (postFx.destroy as () => void)();
    (preFx.destroy as () => void)();
    expect(postFx.gameObject).toBeNull();
    expect(preFx.gameObject).toBeNull();

    // 4. Execute Phaser Slim Round-3A stubs in VM & verify deps, lifecycle, and fail-loudly guards
    const parsersModule: { exports: Record<string, unknown> } = { exports: {} };
    const parserRequires: string[] = [];
    const mockCanvasParser = () => 'canvas-parsed';
    const mockImageParser = () => 'image-parsed';
    const parsersVmCtx = createContext({});
    const parsersFactory = runInContext(
      `(function(require, module, exports) {\n${readFileSync(PHASER_SLIM_TEXTURE_PARSERS, 'utf8')}\n})`,
      parsersVmCtx,
    ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void;
    parsersFactory(
      (id: string) => {
        parserRequires.push(id);
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(parsersVmCtx);
        expect(existsSync(resolve(CONFIG_ROOT, 'node_modules', id)), `missing Phaser dep: ${id}`).toBe(true);
        if (id.endsWith('/textures/parsers/Canvas.js')) return mockCanvasParser;
        if (id.endsWith('/textures/parsers/Image.js')) return mockImageParser;
        throw new Error(`Unexpected require in phaser-slim-texture-parsers.cjs: ${id}`);
      },
      parsersModule,
      parsersModule.exports,
    );
    expect(parserRequires.sort()).toEqual([
      './phaser-slim-unsupported.cjs',
      'phaser/src/textures/parsers/Canvas.js',
      'phaser/src/textures/parsers/Image.js',
    ]);
    expect(parsersModule.exports.Canvas).toBe(mockCanvasParser);
    expect(parsersModule.exports.Image).toBe(mockImageParser);
    for (const prunedParser of [
      'AtlasXML',
      'JSONArray',
      'JSONHash',
      'KTXParser',
      'PVRParser',
      'SpriteSheet',
      'SpriteSheetFromAtlas',
      'UnityYAML',
    ]) {
      expect(() => (parsersModule.exports[prunedParser] as () => void)()).toThrow(
        /ASHTIDE_PHASER_MODE=slim[\s\S]*ASHTIDE_PHASER_MODE=full/,
      );
    }

    const dynTexModule: { exports: unknown } = { exports: {} };
    const dynTexVmCtx = createContext({});
    (
      runInContext(
        `(function(require, module, exports) {\n${readFileSync(PHASER_SLIM_DYNAMIC_TEXTURE_STUB, 'utf8')}\n})`,
        dynTexVmCtx,
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(
      (id: string) => {
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(dynTexVmCtx);
        throw new Error(`Unexpected require in phaser-slim-dynamic-texture-stub.cjs: ${id}`);
      },
      dynTexModule,
      dynTexModule.exports,
    );
    expect(typeof dynTexModule.exports).toBe('function');
    expect(() => new (dynTexModule.exports as new () => unknown)()).toThrow(
      /ASHTIDE_PHASER_MODE=slim[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );

    const genTexModule: { exports: unknown } = { exports: {} };
    const genTexVmCtx = createContext({});
    (
      runInContext(
        `(function(require, module, exports) {\n${readFileSync(PHASER_SLIM_GENERATE_TEXTURE_STUB, 'utf8')}\n})`,
        genTexVmCtx,
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(
      (id: string) => {
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(genTexVmCtx);
        throw new Error(`Unexpected require in phaser-slim-generate-texture-stub.cjs: ${id}`);
      },
      genTexModule,
      genTexModule.exports,
    );
    expect(typeof genTexModule.exports).toBe('function');
    expect(() => (genTexModule.exports as () => unknown)()).toThrow(
      /ASHTIDE_PHASER_MODE=slim[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );

    type MockListener = { event: string; fn: (...args: unknown[]) => void; ctx: unknown; once: boolean };
    interface MockEventEmitterInstance {
      listeners: MockListener[];
      on(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): MockEventEmitterInstance;
      once(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): MockEventEmitterInstance;
      off(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): MockEventEmitterInstance;
      emit(event: string, ...args: unknown[]): boolean;
      removeAllListeners(): MockEventEmitterInstance;
    }
    const MockEventEmitter = function (this: MockEventEmitterInstance) {
      this.listeners = [];
    } as unknown as new () => MockEventEmitterInstance;
    MockEventEmitter.prototype.on = function (
      this: MockEventEmitterInstance,
      event: string,
      fn: (...args: unknown[]) => void,
      ctx?: unknown,
    ) {
      this.listeners.push({ event, fn, ctx, once: false });
      return this;
    };
    MockEventEmitter.prototype.once = function (
      this: MockEventEmitterInstance,
      event: string,
      fn: (...args: unknown[]) => void,
      ctx?: unknown,
    ) {
      this.listeners.push({ event, fn, ctx, once: true });
      return this;
    };
    MockEventEmitter.prototype.off = function (
      this: MockEventEmitterInstance,
      event: string,
      fn: (...args: unknown[]) => void,
      ctx?: unknown,
    ) {
      this.listeners = this.listeners.filter(
        (l) => !(l.event === event && l.fn === fn && l.ctx === ctx),
      );
      return this;
    };
    MockEventEmitter.prototype.emit = function (
      this: MockEventEmitterInstance,
      event: string,
      ...args: unknown[]
    ) {
      const snapshot = this.listeners.filter((l) => l.event === event);
      this.listeners = this.listeners.filter((l) => !(l.event === event && l.once));
      for (const l of snapshot) {
        l.fn.apply(l.ctx, args);
      }
      return snapshot.length > 0;
    };
    MockEventEmitter.prototype.removeAllListeners = function (this: MockEventEmitterInstance) {
      this.listeners = [];
      return this;
    };
    function makeExtensibleClass(def: Record<string, unknown>) {
      const Ctor = function (this: Record<string, unknown>, ...args: unknown[]) {
        const init = def.initialize as ((...a: unknown[]) => void) | undefined;
        if (init) init.apply(this, args);
      } as unknown as new (...args: unknown[]) => Record<string, unknown>;
      const Base = def.Extends as (new () => Record<string, unknown>) | undefined;
      if (Base) {
        Ctor.prototype = Object.create(Base.prototype);
        (Ctor.prototype as Record<string, unknown>).constructor = Ctor;
      }
      for (const [k, v] of Object.entries(def)) {
        if (k !== 'initialize' && k !== 'Extends') {
          (Ctor.prototype as Record<string, unknown>)[k] = v;
        }
      }
      return Ctor;
    }

    const animModule: { exports: unknown } = { exports: {} };
    const animRequires: string[] = [];
    const animVmCtx = createContext({});
    const animFactory = runInContext(
      `(function(require, module, exports) {\n${readFileSync(PHASER_SLIM_ANIMATION_MANAGER, 'utf8')}\n})`,
      animVmCtx,
    ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void;
    animFactory(
      (id: string) => {
        animRequires.push(id);
        if (id === './phaser-slim-map.cjs') return MockCustomMap;
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(animVmCtx);
        expect(existsSync(resolve(CONFIG_ROOT, 'node_modules', id)), `missing Phaser dep: ${id}`).toBe(true);
        if (id.endsWith('/events/EventEmitter.js')) return MockEventEmitter;
        if (id.endsWith('/utils/Class.js')) return makeExtensibleClass;
        if (id.endsWith('/core/events/index.js')) return { BOOT: 'boot', DESTROY: 'destroy' };
        throw new Error(`Unexpected require in phaser-slim-animation-manager.cjs: ${id}`);
      },
      animModule,
      animModule.exports,
    );
    expect(animRequires.sort()).toEqual([
      './phaser-slim-map.cjs',
      './phaser-slim-unsupported.cjs',
      'phaser/src/core/events/index.js',
      'phaser/src/events/EventEmitter.js',
      'phaser/src/utils/Class.js',
    ]);

    const SlimAnimationManager = animModule.exports as new (game: unknown) => Record<string, unknown>;
    const mockGameEvents = new MockEventEmitter();
    const mockTextureManager = { id: 'textures-stub' };
    const mockGame = { events: mockGameEvents, textures: mockTextureManager };
    const anims = new SlimAnimationManager(mockGame);
    expect(anims.game).toBe(mockGame);
    expect(anims.textureManager).toBeNull();
    expect(anims.globalTimeScale).toBe(1);
    expect(anims.paused).toBe(false);
    expect(anims.name).toBe('AnimationManager');
    expect(anims.anims).toBeInstanceOf(MockCustomMap);
    expect(anims.mixes).toBeInstanceOf(MockCustomMap);
    expect((anims.exists as (k: string) => boolean)('walk')).toBe(false);
    expect((anims.get as (k: string) => unknown)('walk')).toBeUndefined();
    expect((anims.getMix as () => number)()).toBe(0);
    expect((anims.getAnimsFromTexture as () => unknown[])()).toEqual([]);
    expect((anims.remove as () => unknown)()).toBeUndefined();
    expect((anims.removeMix as () => unknown)()).toBe(anims);
    expect((anims.pauseAll as () => unknown)()).toBe(anims);
    expect(anims.paused).toBe(true);
    expect((anims.resumeAll as () => unknown)()).toBe(anims);
    expect(anims.paused).toBe(false);
    expect((anims.toJSON as () => unknown)()).toEqual({ anims: [], globalTimeScale: 1 });
    // EventEmitter mixin works cleanly (Sprite/AnimationState listener attach/detach compatibility)
    let customEvtCount = 0;
    const onCustom = () => {
      customEvtCount += 1;
    };
    (anims.on as (e: string, fn: () => void) => unknown)('remove', onCustom);
    (anims.emit as (e: string) => boolean)('remove');
    expect(customEvtCount).toBe(1);
    (anims.off as (e: string, fn: () => void) => unknown)('remove', onCustom);
    (anims.emit as (e: string) => boolean)('remove');
    expect(customEvtCount).toBe(1);
    // Boot wires textureManager and registers DESTROY hook
    mockGameEvents.emit('boot');
    expect(anims.textureManager).toBe(mockTextureManager);
    for (const animMethod of [
      'add',
      'addMix',
      'create',
      'createFromAseprite',
      'fromJSON',
      'generateFrameNames',
      'generateFrameNumbers',
      'play',
      'staggerPlay',
    ]) {
      expect(() => (anims[animMethod] as () => void)()).toThrow(
        /ASHTIDE_PHASER_MODE=slim[\s\S]*ASHTIDE_PHASER_MODE=full/,
      );
    }
    mockGameEvents.emit('destroy');
    expect(anims.textureManager).toBeNull();
    expect(anims.game).toBeNull();

    // 5. Execute Phaser Slim Round-3B/4B stubs (math Alea RND & camera effects) in VM and verify runtime contracts
    const mathModule: { exports: Record<string, unknown> } = { exports: {} };
    const mathRequires: string[] = [];
    const mathVmCtx = createContext({ Date, Math, Error, parseFloat });
    (
      runInContext(
        `(function(require, module, exports) {\n${readFileSync(PHASER_SLIM_MATH, 'utf8')}\n})`,
        mathVmCtx,
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(
      (id: string) => {
        mathRequires.push(id);
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(mathVmCtx);
        throw new Error(`Unexpected require in phaser-slim-math.cjs: ${id}`);
      },
      mathModule,
      mathModule.exports,
    );
    expect(mathRequires).toEqual(['./phaser-slim-unsupported.cjs']);
    expect(typeof mathModule.exports.RandomDataGenerator).toBe('function');
    expect(mathModule.exports.RND).toBeNull();
    // Mutable singleton contract + bit-exact Alea determinism against stock Phaser RandomDataGenerator
    type SlimRndInstance = {
      rnd(): number;
      frac(): number;
      integer(): number;
      real(): number;
      integerInRange(min: number, max: number): number;
      between(min: number, max: number): number;
      realInRange(min: number, max: number): number;
      pick<T>(arr: T[]): T;
      state(s?: string): string;
      [k: string]: unknown;
    };
    const RndCtor = mathModule.exports.RandomDataGenerator as new (seeds?: unknown) => SlimRndInstance;
    const stockRndModule = { exports: {} as unknown };
    (
      runInContext(
        `(function(require, module, exports) {\n${readFileSync(
          resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/random-data-generator/RandomDataGenerator.js'),
          'utf8',
        )}\n})`,
        createContext({ Date, Math, parseFloat }),
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(() => makeSimpleClass, stockRndModule, stockRndModule.exports);
    const StockRndCtor = stockRndModule.exports as new (seeds?: unknown) => SlimRndInstance;
    const slimRnd = new RndCtor(['ashtide-seed-42', 'round-4b']);
    const stockRnd = new StockRndCtor(['ashtide-seed-42', 'round-4b']);
    expect(slimRnd.state()).toBe(stockRnd.state());
    expect(slimRnd.frac()).toBe(stockRnd.frac());
    expect(slimRnd.integer()).toBe(stockRnd.integer());
    expect(slimRnd.real()).toBe(stockRnd.real());
    expect(slimRnd.integerInRange(3, 19)).toBe(stockRnd.integerInRange(3, 19));
    expect(slimRnd.between(-10, 10)).toBe(stockRnd.between(-10, 10));
    expect(slimRnd.realInRange(0.5, 9.5)).toBe(stockRnd.realInRange(0.5, 9.5));
    expect(slimRnd.pick(['a', 'b', 'c', 'd'])).toBe(stockRnd.pick(['a', 'b', 'c', 'd']));
    // State save/restore parity
    const savedRndState = slimRnd.state();
    const restoredSlim = new RndCtor(savedRndState);
    const restoredStock = new StockRndCtor(savedRndState);
    expect(restoredSlim.frac()).toBe(restoredStock.frac());
    mathModule.exports.RND = slimRnd;
    expect(mathModule.exports.RND).toBe(slimRnd);
    for (const prunedRndMethod of ['normal', 'uuid', 'sign', 'weightedPick', 'timestamp', 'angle', 'rotation', 'shuffle']) {
      expect(() => (slimRnd[prunedRndMethod] as () => void)()).toThrow(
        new RegExp(`Math\\.RandomDataGenerator\\.${prunedRndMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    const camFxModule: { exports: Record<string, unknown> } = { exports: {} };
    const camFxVmCtx = createContext({});
    (
      runInContext(
        `(function(require, module, exports) {\n${readFileSync(PHASER_SLIM_CAMERA_EFFECTS, 'utf8')}\n})`,
        camFxVmCtx,
      ) as (req: (id: string) => unknown, mod: unknown, exp: unknown) => void
    )(
      (id: string) => {
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(camFxVmCtx);
        throw new Error(`Unexpected require in phaser-slim-camera-effects.cjs: ${id}`);
      },
      camFxModule,
      camFxModule.exports,
    );
    const mockCamera = { id: 'cam-main' };
    for (const effectName of ['Fade', 'Flash', 'Pan', 'Shake', 'RotateTo', 'Zoom'] as const) {
      const EffectCtor = camFxModule.exports[effectName] as new (cam: unknown) => Record<string, unknown>;
      expect(typeof EffectCtor).toBe('function');
      const eff = new EffectCtor(mockCamera);
      expect(eff.camera).toBe(mockCamera);
      expect(eff.isRunning).toBe(false);
      expect(eff.duration).toBe(0);
      expect(eff.progress).toBe(0);
      if (effectName === 'Fade') {
        expect(eff.isComplete).toBe(false);
        expect((eff.postRenderCanvas as () => boolean)()).toBe(false);
        expect((eff.postRenderWebGL as () => boolean)()).toBe(false);
      } else if (effectName === 'Flash') {
        expect((eff.postRenderCanvas as () => boolean)()).toBe(false);
        expect((eff.postRenderWebGL as () => boolean)()).toBe(false);
      } else if (effectName === 'Shake') {
        expect(() => (eff.preRender as () => void)()).not.toThrow();
      }
      expect(() => (eff.update as (t: number, d: number) => void)(0, 16)).not.toThrow();
      expect(() => (eff.start as () => void)()).toThrow(
        new RegExp(`Cameras\\.Scene2D\\.Effects\\.${effectName}\\.start[\\s\\S]*ASHTIDE_PHASER_MODE=slim[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
      (eff.reset as () => void)();
      expect(eff.isRunning).toBe(false);
      if (effectName === 'Fade') {
        expect(eff.isComplete).toBe(false);
      }
      (eff.destroy as () => void)();
      expect(eff.camera).toBeNull();
    }

    // 6. Execute Phaser Slim Round-4A Batch 1 stubs (Matrix4, Device Video/Audio, DebugHeader, Components, Mask) in VM
    const runCjsStub = (
      stubPath: string,
      resolver: (id: string) => unknown = (id) => {
        throw new Error(`Unexpected require in ${stubPath}: ${id}`);
      },
      extraGlobals: Record<string, unknown> = {},
    ): unknown => {
      const mod: { exports: unknown } = { exports: {} };
      const vmCtx = createContext({ ArrayBuffer, Float32Array, Uint8Array, Uint32Array, ...extraGlobals });
      let cachedUnsupported: unknown = null;
      const wrappedResolver = (id: string): unknown => {
        if (id === './phaser-slim-unsupported.cjs') {
          if (cachedUnsupported === null) {
            cachedUnsupported = loadSlimUnsupportedInContext(vmCtx);
          }
          return cachedUnsupported;
        }
        return resolver(id);
      };
      (
        runInContext(
          `(function(require, module, exports) {\n${readFileSync(stubPath, 'utf8')}\n})`,
          vmCtx,
        ) as (req: (id: string) => unknown, m: unknown, e: unknown) => void
      )(wrappedResolver, mod, mod.exports);
      return mod.exports;
    };

    const SlimMatrix4 = runCjsStub(PHASER_SLIM_MATRIX4) as new (m?: unknown) => {
      val: Float32Array;
      identity(): unknown;
      ortho(l: number, r: number, b: number, t: number, n: number, f: number): unknown;
      copy(src: unknown): unknown;
      set(src: unknown): unknown;
      clone(): { val: Float32Array };
      zero(): unknown;
      fromArray(arr: number[]): unknown;
      perspective(): void;
      lookAt(): void;
      multiply(): void;
      invert(): void;
      translate(): void;
      scale(): void;
      rotate(): void;
    };
    const mat = new SlimMatrix4();
    expect(Array.from(mat.val)).toEqual([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ]);
    // Exact 2D WebGL orthographic projection parity with stock Phaser Matrix4.ortho(0, 405, 720, 0, -1000, 1000)
    expect(mat.ortho(0, 405, 720, 0, -1000, 1000)).toBe(mat);
    expect(mat.val[0]).toBeCloseTo(2 / 405, 6);
    expect(mat.val[5]).toBeCloseTo(-2 / 720, 6);
    expect(mat.val[10]).toBeCloseTo(-2 / 2000, 6);
    expect(mat.val[12]).toBeCloseTo(-1, 6);
    expect(mat.val[13]).toBeCloseTo(1, 6);
    expect(mat.val[14]).toBeCloseTo(0, 6);
    expect(mat.val[15]).toBe(1);
    const matClone = mat.clone();
    expect(Array.from(matClone.val)).toEqual(Array.from(mat.val));
    // Division-by-zero degenerate ortho guard must stay finite (never NaN/Infinity)
    mat.ortho(0, 0, 0, 0, 0, 0);
    expect(Array.from(mat.val).every((n) => Number.isFinite(n))).toBe(true);
    expect(mat.val[15]).toBe(1);
    mat.zero();
    expect(Array.from(mat.val).every((n) => n === 0)).toBe(true);
    mat.fromArray([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(mat.val[7]).toBe(7);
    for (const mName of ['perspective', 'lookAt', 'multiply', 'invert', 'translate', 'scale', 'rotate'] as const) {
      expect(() => mat[mName]()).toThrow(
        new RegExp(`Math\\.Matrix4\\.${mName}[\\s\\S]*ASHTIDE_PHASER_MODE=slim[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    const slimVideo = runCjsStub(PHASER_SLIM_DEVICE_VIDEO) as Record<string, unknown>;
    expect(Object.keys(slimVideo).sort()).toEqual([
      'getVideoURL',
      'h264',
      'hasRequestVideoFrame',
      'hls',
      'm4v',
      'mp4',
      'ogg',
      'vp9',
      'webm',
    ]);
    for (const k of ['h264', 'hls', 'mp4', 'm4v', 'ogg', 'vp9', 'webm', 'hasRequestVideoFrame'] as const) {
      expect(slimVideo[k]).toBe(false);
    }
    expect((slimVideo.getVideoURL as (u: string) => unknown)('test.mp4')).toBeNull();

    const slimAudio = runCjsStub(PHASER_SLIM_DEVICE_AUDIO) as Record<string, unknown>;
    expect(Object.keys(slimAudio).sort()).toEqual([
      'aac',
      'audioData',
      'dolby',
      'flac',
      'm4a',
      'mp3',
      'ogg',
      'opus',
      'wav',
      'webAudio',
      'webm',
    ]);
    for (const k of Object.keys(slimAudio)) {
      expect(slimAudio[k]).toBe(false);
    }

    const slimDebugHeader = runCjsStub(PHASER_SLIM_DEBUG_HEADER) as (g?: unknown) => void;
    expect(typeof slimDebugHeader).toBe('function');
    expect(() => slimDebugHeader({})).not.toThrow();

    const slimMask = runCjsStub(PHASER_SLIM_MASK) as {
      mask: unknown;
      setMask(m: unknown): unknown;
      clearMask(destroyMask?: boolean): unknown;
      createBitmapMask(): void;
      createGeometryMask(): void;
    };
    expect(slimMask.mask).toBeNull();
    let maskDestroyed = false;
    const mockMaskObj = { destroy: () => { maskDestroyed = true; } };
    expect(slimMask.setMask(mockMaskObj)).toBe(slimMask);
    expect(slimMask.mask).toBe(mockMaskObj);
    expect(slimMask.clearMask(false)).toBe(slimMask);
    expect(slimMask.mask).toBeNull();
    expect(maskDestroyed).toBe(false);
    slimMask.setMask(mockMaskObj);
    slimMask.clearMask(true);
    expect(slimMask.mask).toBeNull();
    expect(maskDestroyed).toBe(true);
    expect(() => slimMask.createBitmapMask()).toThrow(/GameObjects\.Components\.Mask\.createBitmapMask[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => slimMask.createGeometryMask()).toThrow(/GameObjects\.Components\.Mask\.createGeometryMask[\s\S]*ASHTIDE_PHASER_MODE=full/);

    const compRequires: string[] = [];
    const slimComponents = runCjsStub(PHASER_SLIM_COMPONENTS_INDEX, (id) => {
      compRequires.push(id);
      if (id === './phaser-slim-fx-stub.cjs') {
        return { __fxStub: true };
      }
      if (id === './phaser-slim-mask.cjs') {
        return slimMask;
      }
      if (id === './phaser-slim-post-pipeline.cjs') {
        return { __postPipelineStub: true };
      }
      if (id === './phaser-slim-get-bounds.cjs') {
        return { __getBoundsStub: true };
      }
      expect(existsSync(resolve(CONFIG_ROOT, 'node_modules', id)), `missing Phaser component: ${id}`).toBe(true);
      return { __phaserComponent: id };
    }) as Record<string, unknown>;
    expect(compRequires).toContain('./phaser-slim-fx-stub.cjs');
    expect(compRequires).toContain('./phaser-slim-mask.cjs');
    expect(compRequires).toContain('./phaser-slim-post-pipeline.cjs');
    expect(compRequires).toContain('./phaser-slim-get-bounds.cjs');
    expect(compRequires.some((r) => r.includes('PathFollower'))).toBe(false);
    expect(compRequires.some((r) => r.endsWith('/Texture.js'))).toBe(false);
    expect(compRequires.some((r) => r.endsWith('/PostPipeline.js'))).toBe(false);
    expect(compRequires.some((r) => r.endsWith('/GetBounds.js'))).toBe(false);
    expect(slimComponents.PathFollower).toEqual({});
    expect(slimComponents.Texture).toEqual({});
    expect(slimComponents.GetBounds).toEqual({ __getBoundsStub: true });
    expect(slimComponents.Mask).toBe(slimMask);
    expect(slimComponents.FX).toEqual({ __fxStub: true });
    expect(slimComponents.PostPipeline).toEqual({ __postPipelineStub: true });

    // Round-4C tightened Utils.Array contract (Depth.js + SlimList only: BringToTop, SendToBack, MoveAbove, MoveBelow, Remove)
    const arrayRequires: string[] = [];
    const slimArrayUtils = runCjsStub(PHASER_SLIM_ARRAY_UTILS, (id) => {
      arrayRequires.push(id);
      const depPath = resolve(CONFIG_ROOT, 'node_modules', id);
      expect(existsSync(depPath), `missing Phaser array helper: ${id}`).toBe(true);
      if (id === 'phaser/src/utils/array/Remove.js') {
        return runCjsStub(depPath, (subId) => {
          if (subId === './SpliceOne') {
            return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/array/SpliceOne.js'));
          }
          throw new Error(`Unexpected sub-require in Remove.js: ${subId}`);
        });
      }
      throw new Error(`Unexpected require in phaser-slim-array-utils.cjs: ${id}`);
    }) as {
      BringToTop: (arr: unknown[], item: unknown) => unknown;
      SendToBack: (arr: unknown[], item: unknown) => unknown;
      MoveAbove: (arr: unknown[], a: unknown, b: unknown) => unknown[];
      MoveBelow: (arr: unknown[], a: unknown, b: unknown) => unknown[];
      Remove: (arr: unknown[], item: unknown, cb?: unknown, ctx?: unknown) => unknown;
    };
    expect(Object.keys(slimArrayUtils).sort()).toEqual([
      'BringToTop',
      'MoveAbove',
      'MoveBelow',
      'Remove',
      'SendToBack',
    ]);
    expect(arrayRequires).toEqual(['phaser/src/utils/array/Remove.js']);
    const reorderArr = ['a', 'b', 'c', 'd'];
    expect(slimArrayUtils.BringToTop(reorderArr, 'b')).toBe('b');
    expect(reorderArr).toEqual(['a', 'c', 'd', 'b']);
    expect(slimArrayUtils.SendToBack(reorderArr, 'd')).toBe('d');
    expect(reorderArr).toEqual(['d', 'a', 'c', 'b']);
    expect(slimArrayUtils.MoveAbove(reorderArr, 'd', 'c')).toBe(reorderArr);
    expect(reorderArr).toEqual(['a', 'c', 'd', 'b']);
    expect(slimArrayUtils.MoveBelow(reorderArr, 'b', 'a')).toBe(reorderArr);
    expect(reorderArr).toEqual(['b', 'a', 'c', 'd']);
    expect(() => slimArrayUtils.MoveAbove(reorderArr, 'missing', 'a')).toThrow(/same array/);
    expect(() => slimArrayUtils.MoveBelow(reorderArr, 'a', 'missing')).toThrow(/same array/);

    const SlimDataManager = runCjsStub(PHASER_SLIM_DATA_MANAGER) as new (
      parent: Record<string, unknown>,
      ev?: Record<string, unknown>,
    ) => {
      parent: unknown;
      events: unknown;
      list: Record<string, unknown>;
      values: Record<string, unknown>;
      _frozen: boolean;
      freeze: boolean;
      count: number;
      get(k: unknown): unknown;
      getAll(): Record<string, unknown>;
      query(): Record<string, unknown>;
      has(k: string): boolean;
      each(): unknown;
      set(): void;
      inc(): void;
      toggle(): void;
      merge(): void;
      pop(): void;
      remove(): void;
      setFreeze(v: boolean): unknown;
      reset(): unknown;
      destroy(): void;
    };
    let dmDestroyCb: (() => void) | null = null;
    let dmDestroyCtx: unknown = null;
    const dmOffCalls: Array<{ ev: string; fn?: unknown; ctx?: unknown }> = [];
    const dmEmitter = {
      once: (ev: string, fn: () => void, ctx?: unknown) => {
        if (ev === 'destroy') {
          dmDestroyCb = fn;
          dmDestroyCtx = ctx;
        }
      },
      off: (ev: string, fn?: unknown, ctx?: unknown) => {
        dmOffCalls.push({ ev, fn, ctx });
      },
    };
    const dmParent = { id: 'game' };
    const dm = new SlimDataManager(dmParent, dmEmitter);
    expect(dm.parent).toBe(dmParent);
    expect(dm.events).toBe(dmEmitter);
    expect(dm.list).toEqual({});
    expect(dm.values).toEqual({});
    expect(dm.count).toBe(0);
    expect(dm.freeze).toBe(false);
    dm.freeze = true;
    expect(dm._frozen).toBe(true);
    expect(dm.setFreeze(false)).toBe(dm);
    expect(dm.freeze).toBe(false);
    expect(dm.get('gold')).toBeUndefined();
    // [Audit R84 P1 #1] Stock DataManager.get(Array) preserves array length with undefined entries
    expect(dm.get(['a', 'b'])).toEqual([undefined, undefined]);
    expect(dm.get([])).toEqual([]);
    expect(dm.getAll()).toEqual({});
    expect(dm.query()).toEqual({});
    expect(dm.has('gold')).toBe(false);
    expect(dm.each()).toBe(dm);
    for (const mName of ['set', 'inc', 'toggle', 'merge', 'pop', 'remove'] as const) {
      expect(() => dm[mName]()).toThrow(
        new RegExp(`Data\\.DataManager\\.${mName}[\\s\\S]*ASHTIDE_PHASER_MODE=slim[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    // [Audit R84 P2 #5] Verify context binding on once('destroy', fn, this) + actual callback execution + double destroy
    expect(dmDestroyCb).not.toBeNull();
    expect(dmDestroyCtx).toBe(dm);
    dmDestroyCb!.call(dmDestroyCtx);
    expect(dm.parent).toBeNull();
    expect(dmOffCalls.map((c) => c.ev)).toEqual(['changedata', 'setdata', 'removedata', 'destroy']);
    expect(() => dm.destroy()).not.toThrow();

    // [Audit R84 P2 #5] DataManager omitted eventEmitter (GameObject path) & Scene parent with own 'sys' (no destroy hook)
    let goDestroyCb: (() => void) | null = null;
    let goDestroyCtx: unknown = null;
    const goParent = {
      once: (ev: string, fn: () => void, ctx?: unknown) => {
        if (ev === 'destroy') {
          goDestroyCb = fn;
          goDestroyCtx = ctx;
        }
      },
      off: () => {},
    };
    const goDm = new SlimDataManager(goParent);
    expect(goDm.events).toBe(goParent);
    expect(goDestroyCtx).toBe(goDm);
    goDestroyCb!.call(goDestroyCtx);
    expect(goDm.parent).toBeNull();

    let sceneSubscribed = false;
    const sceneParent = {
      sys: {},
      events: {
        once: () => {
          sceneSubscribed = true;
        },
        off: () => {},
      },
    };
    const sceneDm = new SlimDataManager(sceneParent);
    expect(sceneDm.events).toBe(sceneParent.events);
    expect(sceneSubscribed).toBe(false);
    expect(() => sceneDm.destroy()).not.toThrow();

    const SlimCacheManager = runCjsStub(PHASER_SLIM_CACHE_MANAGER) as new (
      game: Record<string, unknown>,
    ) => Record<string, unknown> & {
      addCustom(k: string): void;
      destroy(): void;
    };
    let cmDestroyCb: (() => void) | null = null;
    let cmDestroyCtx: unknown = null;
    const cmOffCalls: Array<{ ev: string; fn?: unknown; ctx?: unknown }> = [];
    const cmGame = {
      events: {
        once: (ev: string, fn: () => void, ctx?: unknown) => {
          if (ev === 'destroy') {
            cmDestroyCb = fn;
            cmDestroyCtx = ctx;
          }
        },
        off: (ev: string, fn?: unknown, ctx?: unknown) => {
          cmOffCalls.push({ ev, fn, ctx });
        },
      },
    };
    const cm = new SlimCacheManager(cmGame);
    const expectedCacheSlots = [
      'binary',
      'bitmapFont',
      'json',
      'physics',
      'shader',
      'audio',
      'video',
      'text',
      'html',
      'obj',
      'tilemap',
      'xml',
    ] as const;
    for (const slot of expectedCacheSlots) {
      const c = cm[slot] as {
        entries: { size: number; has(k: string): boolean; get(k: string): unknown; keys(): string[] };
        events: { off(): void; removeAllListeners(): void };
        has(k: string): boolean;
        exists(k: string): boolean;
        get(k: string): unknown;
        getKeys(): string[];
        add(): void;
        remove(): void;
      };
      // [Audit R84 P2 #5] Live read-only entries/events pre-destroy (matches BaseCache shape)
      expect(c.entries.size).toBe(0);
      expect(c.entries.has('x')).toBe(false);
      expect(c.entries.get('x')).toBeUndefined();
      expect(c.entries.keys()).toEqual([]);
      expect(typeof c.events.off).toBe('function');
      expect(c.has('x')).toBe(false);
      expect(c.exists('x')).toBe(false);
      expect(c.get('x')).toBeUndefined();
      expect(c.getKeys()).toEqual([]);
      expect(() => c.add()).toThrow(/Cache\.BaseCache\.add[\s\S]*ASHTIDE_PHASER_MODE=full/);
      expect(() => c.remove()).toThrow(/Cache\.BaseCache\.remove[\s\S]*ASHTIDE_PHASER_MODE=full/);
    }
    expect(() => cm.addCustom('foo')).toThrow(/Cache\.CacheManager\.addCustom[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(cmDestroyCb).not.toBeNull();
    expect(cmDestroyCtx).toBe(cm);
    // [Audit R84 P2 #5] Manual destroy() must detach 'destroy' listener from game.events & remain idempotent
    cm.destroy();
    expect(cmOffCalls).toHaveLength(1);
    expect(cmOffCalls[0]).toEqual({ ev: 'destroy', fn: cm.destroy, ctx: cm });
    for (const slot of expectedCacheSlots) {
      expect(cm[slot]).toBeNull();
    }
    expect(cm.custom).toBeNull();
    expect(cm.game).toBeNull();
    expect(() => cm.destroy()).not.toThrow();
    // Verify once('destroy', fn, ctx) callback execution path on a fresh instance
    const cm2 = new SlimCacheManager(cmGame);
    expect(cmDestroyCtx).toBe(cm2);
    cmDestroyCb!.call(cmDestroyCtx);
    expect(cm2.game).toBeNull();

    const SlimKeyCombo = runCjsStub(PHASER_SLIM_KEY_COMBO) as new () => unknown;
    expect(() => new SlimKeyCombo()).toThrow(/Input\.Keyboard\.KeyCombo[\s\S]*ASHTIDE_PHASER_MODE=full/);
    const SlimSnapshot = runCjsStub(PHASER_SLIM_SNAPSHOT_STUB) as () => unknown;
    expect(() => SlimSnapshot()).toThrow(/Renderer\.Snapshot[\s\S]*ASHTIDE_PHASER_MODE=full/);
    const SlimGeomCircle = runCjsStub(PHASER_SLIM_GEOM_CIRCLE) as new () => unknown;
    expect(() => new SlimGeomCircle()).toThrow(/Geom\.Circle[\s\S]*ASHTIDE_PHASER_MODE=full/);
    const SlimGeomEllipse = runCjsStub(PHASER_SLIM_GEOM_ELLIPSE) as new () => unknown;
    expect(() => new SlimGeomEllipse()).toThrow(/Geom\.Ellipse[\s\S]*ASHTIDE_PHASER_MODE=full/);
    const SlimGeomTriangle = runCjsStub(PHASER_SLIM_GEOM_TRIANGLE) as new () => unknown;
    expect(() => new SlimGeomTriangle()).toThrow(/Geom\.Triangle[\s\S]*ASHTIDE_PHASER_MODE=full/);

    // Round-4B VM contract tests (Geom.Rectangle, Display.Color, ValueToColor, PostPipeline, Structs.Map)
    const rectRequires: string[] = [];
    const SlimRectangle = runCjsStub(PHASER_SLIM_GEOM_RECTANGLE, (id) => {
      rectRequires.push(id);
      const depPath = resolve(CONFIG_ROOT, 'node_modules', id);
      expect(existsSync(depPath), `missing Phaser dep: ${id}`).toBe(true);
      if (id === 'phaser/src/geom/const.js' || id === 'phaser/src/geom/rectangle/Contains.js') {
        return runCjsStub(depPath);
      }
      throw new Error(`Unexpected require in phaser-slim-geom-rectangle.cjs: ${id}`);
    }) as new (x?: number, y?: number, w?: number, h?: number) => {
      type: number;
      x: number;
      y: number;
      width: number;
      height: number;
      left: number;
      right: number;
      top: number;
      bottom: number;
      centerX: number;
      centerY: number;
      contains(x: number, y: number): boolean;
      setTo(x: number, y: number, w: number, h: number): unknown;
      setEmpty(): unknown;
      setPosition(x: number, y?: number): unknown;
      setSize(w: number, h?: number): unknown;
      isEmpty(): boolean;
      [k: string]: unknown;
    };
    expect(rectRequires.sort()).toEqual([
      'phaser/src/geom/const.js',
      'phaser/src/geom/rectangle/Contains.js',
    ]);
    const defaultRect = new SlimRectangle();
    expect([defaultRect.x, defaultRect.y, defaultRect.width, defaultRect.height]).toEqual([0, 0, 0, 0]);
    expect(defaultRect.isEmpty()).toBe(true);
    expect(defaultRect.contains(0, 0)).toBe(false);
    const rect = new SlimRectangle(10, 20, 100, 50);
    expect(rect.type).toBe(5);
    expect(rect.isEmpty()).toBe(false);
    expect(rect.contains(50, 40)).toBe(true);
    expect(rect.contains(111, 40)).toBe(false);
    expect([rect.left, rect.right, rect.top, rect.bottom, rect.centerX, rect.centerY]).toEqual([
      10, 110, 20, 70, 60, 45,
    ]);
    rect.left = 30;
    expect([rect.x, rect.width]).toEqual([30, 80]);
    rect.left = 200;
    expect([rect.x, rect.width]).toEqual([200, 0]);
    rect.setTo(10, 20, 40, 30);
    rect.right = 70;
    expect(rect.width).toBe(60);
    rect.right = 5;
    expect(rect.width).toBe(0);
    rect.setTo(10, 20, 40, 30);
    rect.top = 35;
    expect([rect.y, rect.height]).toEqual([35, 15]);
    rect.top = 100;
    expect([rect.y, rect.height]).toEqual([100, 0]);
    rect.setTo(10, 20, 40, 30);
    rect.bottom = 65;
    expect(rect.height).toBe(45);
    rect.bottom = 5;
    expect(rect.height).toBe(0);
    rect.setSize(20);
    expect([rect.width, rect.height]).toEqual([20, 20]);
    rect.setPosition(7);
    expect([rect.x, rect.y]).toEqual([7, 7]);
    rect.centerX = 50;
    rect.centerY = 80;
    expect([rect.x, rect.y]).toEqual([40, 70]);
    rect.setEmpty();
    expect(rect.isEmpty()).toBe(true);
    expect([rect.x, rect.y, rect.width, rect.height]).toEqual([0, 0, 0, 0]);
    for (const prunedRectMethod of ['getPoint', 'getPoints', 'getRandomPoint', 'getLineA', 'getLineB', 'getLineC', 'getLineD']) {
      expect(() => (rect[prunedRectMethod] as () => void)()).toThrow(
        new RegExp(`Geom\\.Rectangle\\.${prunedRectMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    type SlimColorInstance = {
      r: number;
      g: number;
      b: number;
      a: number;
      red: number;
      green: number;
      blue: number;
      alpha: number;
      redGL: number;
      greenGL: number;
      blueGL: number;
      alphaGL: number;
      gl: number[];
      color: number;
      color32: number;
      rgba: string;
      setTo(r: number, g: number, b: number, a?: number): SlimColorInstance;
      setGLTo(r: number, g: number, b: number, a?: number): SlimColorInstance;
      setFromRGB(c: { r: number; g: number; b: number; a?: number }): SlimColorInstance;
      transparent(): SlimColorInstance;
      gray(shade: number): SlimColorInstance;
      clone(): SlimColorInstance;
      [k: string]: unknown;
    };
    const SlimColor = runCjsStub(PHASER_SLIM_COLOR) as new (
      r?: number,
      g?: number,
      b?: number,
      a?: number,
    ) => SlimColorInstance;
    const c = new SlimColor(13, 16, 21);
    expect([c.r, c.g, c.b, c.a]).toEqual([13, 16, 21, 255]);
    expect(c.color).toBe(0x0d1015);
    expect(c.color32).toBe((255 << 24) | 0x0d1015);
    expect(c.rgba).toBe('rgba(13,16,21,1)');
    expect(c.redGL).toBeCloseTo(13 / 255, 6);
    expect(c.alphaGL).toBe(1);
    c.alpha = 0;
    expect(c.alpha).toBe(0);
    expect(c.alphaGL).toBe(0);
    expect(c.rgba).toBe('rgba(13,16,21,0)');
    c.setGLTo(0.5, 1.5, -0.25, 0.5);
    expect([c.r, c.g, c.b, c.a]).toEqual([127, 255, 63, 127]);
    expect([c.redGL, c.greenGL, c.blueGL, c.alphaGL]).toEqual([0.5, 1, 0.25, 0.5]);
    // [Audit R89 P3 #1] Out-of-range red/green/blue/alpha setters match stock Phaser 3.90 Color.js:
    // channel byte is clamped to 255, while gl[i] = Math.floor(Math.abs(value)) / 255 (unclamped).
    c.red = 510;
    expect([c.r, c.redGL]).toEqual([255, 2]);
    c.green = 510;
    expect([c.g, c.greenGL]).toEqual([255, 2]);
    c.blue = 510;
    expect([c.b, c.blueGL]).toEqual([255, 2]);
    c.alpha = 510;
    expect([c.a, c.alphaGL]).toEqual([255, 2]);
    c.alpha = 127;
    c.setFromRGB({ r: 10, g: 20, b: 30 });
    expect([c.r, c.g, c.b, c.a]).toEqual([10, 20, 30, 127]);
    c.setFromRGB({ r: 1, g: 2, b: 3, a: 64 });
    expect([c.r, c.g, c.b, c.a]).toEqual([1, 2, 3, 64]);
    const clonedColor = c.clone();
    expect(clonedColor).not.toBe(c);
    expect([clonedColor.r, clonedColor.g, clonedColor.b, clonedColor.a]).toEqual([1, 2, 3, 64]);
    c.gray(128);
    expect([c.r, c.g, c.b, c.a]).toEqual([128, 128, 128, 255]);
    c.transparent();
    expect([c.r, c.g, c.b, c.a]).toEqual([0, 0, 0, 0]);
    for (const prunedColorMethod of ['setFromHSV', 'updateHSV', 'random', 'randomGray', 'saturate', 'desaturate', 'lighten', 'darken', 'brighten']) {
      expect(() => (c[prunedColorMethod] as () => void)()).toThrow(
        new RegExp(`Display\\.Color\\.${prunedColorMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    // [Audit R85 P2 #3 + R132 #3] Pruned HSV accessors h/s/v MUST fail loudly on both read and write while remaining non-enumerable on Color.prototype
    expect(() => Object.assign({}, SlimColor.prototype)).not.toThrow();
    for (const hsvProp of ['h', 's', 'v'] as const) {
      expect(() => c[hsvProp]).toThrow(
        new RegExp(`Display\\.Color\\.${hsvProp}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
      expect(() => {
        c[hsvProp] = 0.5;
      }).toThrow(
        new RegExp(`Display\\.Color\\.${hsvProp}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    const slimValueToColor = runCjsStub(PHASER_SLIM_VALUE_TO_COLOR, (id) => {
      if (id === './phaser-slim-color.cjs') return SlimColor;
      throw new Error(`Unexpected require in phaser-slim-value-to-color.cjs: ${id}`);
    }) as (input: unknown) => SlimColorInstance | undefined;
    expect(slimValueToColor('#0d1015')?.color).toBe(0x0d1015);
    expect(slimValueToColor('#03f')?.color).toBe(0x0033ff);
    expect(slimValueToColor('0x112233')?.color).toBe(0x112233);
    const rgbaZero = slimValueToColor('rgba(0,0,0,0)')!;
    expect([rgbaZero.r, rgbaZero.g, rgbaZero.b, rgbaZero.a]).toEqual([0, 0, 0, 0]);
    const rgbaHalf = slimValueToColor('rgba(255, 128, 0, 0.5)')!;
    expect([rgbaHalf.r, rgbaHalf.g, rgbaHalf.b, rgbaHalf.a]).toEqual([255, 128, 0, 127]);
    const rgbSolid = slimValueToColor('rgb(10, 20, 30)')!;
    expect([rgbSolid.r, rgbSolid.g, rgbSolid.b, rgbSolid.a]).toEqual([10, 20, 30, 255]);
    const badHex = slimValueToColor('not-a-color')!;
    expect([badHex.r, badHex.g, badHex.b, badHex.a]).toEqual([0, 0, 0, 255]);
    const int24 = slimValueToColor(0x112233)!;
    expect([int24.r, int24.g, int24.b, int24.a]).toEqual([0x11, 0x22, 0x33, 255]);
    const int32 = slimValueToColor(0x80112233)!;
    expect([int32.r, int32.g, int32.b, int32.a]).toEqual([0x11, 0x22, 0x33, 0x80]);
    const objColor = slimValueToColor({ r: 4, g: 5, b: 6, a: 7 })!;
    expect([objColor.r, objColor.g, objColor.b, objColor.a]).toEqual([4, 5, 6, 7]);
    const nullColor = slimValueToColor(null)!;
    expect([nullColor.r, nullColor.g, nullColor.b, nullColor.a]).toEqual([0, 0, 0, 255]);
    expect(slimValueToColor(undefined)).toBeUndefined();

    const clearedFx: string[] = [];
    class MockSlimFxForPost {
      go: unknown;
      isPost: boolean;
      constructor(go: unknown, isPost: boolean) {
        this.go = go;
        this.isPost = isPost;
      }
      clear() {
        clearedFx.push(this.isPost ? 'post' : 'pre');
      }
    }
    const slimPostPipeline = runCjsStub(PHASER_SLIM_POST_PIPELINE, (id) => {
      if (id === './phaser-slim-fx-stub.cjs') return MockSlimFxForPost;
      throw new Error(`Unexpected require in phaser-slim-post-pipeline.cjs: ${id}`);
    }) as Record<string, unknown>;
    const hostGo: Record<string, unknown> = Object.assign({}, slimPostPipeline);
    (hostGo.initPostPipeline as (pre?: boolean) => void)(true);
    expect(hostGo.hasPostPipeline).toBe(false);
    expect(hostGo.postPipelines).toEqual([]);
    expect(hostGo.postFX).toBeInstanceOf(MockSlimFxForPost);
    expect(hostGo.preFX).toBeInstanceOf(MockSlimFxForPost);
    expect((hostGo.setPostPipelineData as (k: string, v: unknown) => unknown)('k', 42)).toBe(hostGo);
    expect(hostGo.postPipelineData).toEqual({ k: 42 });
    (hostGo.setPostPipelineData as (k: string, v: unknown) => unknown)('k', undefined);
    expect(hostGo.postPipelineData).toEqual({});
    expect((hostGo.getPostPipeline as () => unknown[])()).toEqual([]);
    expect((hostGo.removePostPipeline as () => unknown)()).toBe(hostGo);
    expect((hostGo.clearFX as () => unknown)()).toBe(hostGo);
    expect(clearedFx).toEqual(['pre', 'post']);
    let fakePipeDestroyed = false;
    (hostGo.postPipelines as unknown[]).push({ destroy: () => { fakePipeDestroyed = true; } });
    (hostGo.resetPostPipeline as (resetData?: boolean) => void)(true);
    expect(fakePipeDestroyed).toBe(true);
    expect(hostGo.postPipelines).toEqual([]);
    expect(hostGo.postPipelineData).toEqual({});
    expect(() => (hostGo.setPostPipeline as () => void)()).toThrow(
      /GameObjects\.Components\.PostPipeline\.setPostPipeline[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );

    const SlimMap = runCjsStub(PHASER_SLIM_MAP) as new (initial?: Array<[string, unknown]>) => {
      entries: Record<string, unknown>;
      size: number;
      set(k: string, v: unknown): unknown;
      get(k: string): unknown;
      has(k: string): boolean;
      delete(k: string): unknown;
      clear(): unknown;
      keys(): string[];
      values(): unknown[];
      getArray(): unknown[];
      each(cb: (k: string, v: unknown) => unknown): unknown;
      contains(v: unknown): boolean;
      merge(other: { entries: Record<string, unknown> }, override?: boolean): unknown;
      dump(): void;
    };
    const sm = new SlimMap([['a', 1], ['b', 2]]);
    expect(sm.size).toBe(2);
    expect(sm.has('a')).toBe(true);
    expect(sm.has('toString')).toBe(false);
    expect(sm.get('b')).toBe(2);
    expect(sm.get('toString')).toBeUndefined();
    sm.set('b', 20);
    expect(sm.size).toBe(2);
    expect(sm.get('b')).toBe(20);
    expect(sm.keys()).toEqual(['a', 'b']);
    expect(sm.values()).toEqual([1, 20]);
    expect(sm.getArray()).toEqual([1, 20]);
    expect(sm.contains(20)).toBe(true);
    expect(sm.contains(999)).toBe(false);
    const seenEach: string[] = [];
    sm.each((k) => {
      seenEach.push(k);
      return false;
    });
    expect(seenEach).toEqual(['a']);
    // [Audit R85 P2 #1] Null-prototype entries prevents __proto__/constructor/hasOwnProperty corruption
    const protoSentinel = { leaked: 1 };
    for (const trickyKey of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(sm.has(trickyKey)).toBe(false);
      sm.set(trickyKey, protoSentinel);
      expect(sm.has(trickyKey)).toBe(true);
      expect(sm.get(trickyKey)).toBe(protoSentinel);
    }
    expect(sm.size).toBe(6);
    expect(Object.getPrototypeOf(sm.entries)).toBeNull();
    sm.set('__proto__', { updated: 2 });
    expect(sm.size).toBe(6);
    for (const trickyKey of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      sm.delete(trickyKey);
      expect(sm.has(trickyKey)).toBe(false);
    }
    expect(sm.size).toBe(2);
    // [Audit R85 P2 #2] merge(map, override) parity + fail-loud dump()
    const smOther = new SlimMap([['b', 200], ['c', 3]]);
    expect(sm.merge(smOther, false)).toBe(sm);
    expect(sm.get('b')).toBe(20);
    expect(sm.get('c')).toBe(3);
    expect(sm.size).toBe(3);
    expect(sm.merge(smOther, true)).toBe(sm);
    expect(sm.get('b')).toBe(200);
    expect(sm.size).toBe(3);
    expect(() => sm.dump()).toThrow(/Structs\.Map\.dump[\s\S]*ASHTIDE_PHASER_MODE=full/);
    sm.delete('c');
    sm.delete('a');
    expect(sm.size).toBe(1);
    sm.delete('missing');
    expect(sm.size).toBe(1);
    const entriesRef = sm.entries;
    sm.clear();
    expect(sm.entries).toBe(entriesRef);
    expect(sm.size).toBe(0);
    expect(sm.keys()).toEqual([]);

    // Round-4C VM contract tests (CanvasFeatures, StableSort, Structs.List, LoaderEvents, GetPhysicsPlugins, CreateDOMContainer)
    const canvasFeatNode = runCjsStub(PHASER_SLIM_CANVAS_FEATURES) as {
      supportInverseAlpha: boolean;
      supportNewBlendModes: boolean;
    };
    expect(canvasFeatNode).toEqual({ supportInverseAlpha: false, supportNewBlendModes: false });
    const canvasFeatBrowserMod = { exports: {} as unknown };
    (
      runInContext(
        `(function(module, exports) { ${readFileSync(PHASER_SLIM_CANVAS_FEATURES, 'utf8')} })`,
        createContext({ document: {} }),
      ) as (mod: unknown, exp: unknown) => void
    )(canvasFeatBrowserMod, canvasFeatBrowserMod.exports);
    expect(canvasFeatBrowserMod.exports).toEqual({
      supportInverseAlpha: true,
      supportNewBlendModes: true,
    });
    const canvasFeatWorkerMod = { exports: {} as unknown };
    (
      runInContext(
        `(function(module, exports) { ${readFileSync(PHASER_SLIM_CANVAS_FEATURES, 'utf8')} })`,
        createContext({ document: {}, importScripts: () => {} }),
      ) as (mod: unknown, exp: unknown) => void
    )(canvasFeatWorkerMod, canvasFeatWorkerMod.exports);
    expect(canvasFeatWorkerMod.exports).toEqual({
      supportInverseAlpha: false,
      supportNewBlendModes: false,
    });

    const slimStableSort = runCjsStub(PHASER_SLIM_STABLE_SORT) as <T>(
      arr: T[],
      cmp?: (a: T, b: T) => number,
    ) => T[];
    const sortItems = [
      { id: 'a', d: 2 },
      { id: 'b', d: 1 },
      { id: 'c', d: 2 },
      { id: 'd', d: 1 },
    ];
    expect(slimStableSort(sortItems, (x, y) => x.d - y.d)).toBe(sortItems);
    expect(sortItems.map((x) => x.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(slimStableSort(['b', 'a'])).toEqual(['a', 'b']);
    expect(slimStableSort([42])).toEqual([42]);

    const SlimList = runCjsStub(PHASER_SLIM_LIST, (id) => {
      if (id === './phaser-slim-array-utils.cjs') return slimArrayUtils;
      if (id === './phaser-slim-stable-sort.cjs') return slimStableSort;
      if (id === 'phaser/src/utils/Class.js') {
        return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
      }
      if (id === 'phaser/src/utils/NOOP.js') {
        return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/NOOP.js'));
      }
      throw new Error(`Unexpected require in phaser-slim-list.cjs: ${id}`);
    }) as new (parent: unknown) => {
      parent: unknown;
      list: unknown[];
      length: number;
      first: unknown;
      last: unknown;
      next: unknown;
      previous: unknown;
      addCallback: (c: unknown) => void;
      removeCallback: (c: unknown) => void;
      add(c: unknown, skip?: boolean): unknown;
      getAt(i: number): unknown;
      getIndex(c: unknown): number;
      sort(prop: string, handler?: (a: unknown, b: unknown) => number): unknown;
      remove(c: unknown, skip?: boolean): unknown;
      removeAll(skip?: boolean): unknown;
      bringToTop(c: unknown): unknown;
      sendToBack(c: unknown): unknown;
      moveAbove(a: unknown, b: unknown): unknown;
      moveBelow(a: unknown, b: unknown): unknown;
      reverse(): unknown;
      exists(c: unknown): boolean;
      each(cb: (...args: unknown[]) => void, ctx?: unknown, ...extra: unknown[]): void;
      shutdown(): void;
      destroy(): void;
      [k: string]: unknown;
    };
    const addedLog: unknown[] = [];
    const removedLog: unknown[] = [];
    const listParent = { tag: 'scene' };
    const sl = new SlimList(listParent);
    sl.addCallback = (c) => addedLog.push(c);
    sl.removeCallback = (c) => removedLog.push(c);
    const go1 = { id: 1, depth: 20 };
    const go2 = { id: 2, depth: 10 };
    const go3 = { id: 3, depth: 10 };
    expect(sl.add(go1)).toBe(go1);
    expect(sl.add(go1)).toBeNull();
    expect(sl.add([go1, go2, go3])).toEqual([go2, go3]);
    expect(addedLog).toEqual([go1, go2, go3]);
    expect(sl.length).toBe(3);
    expect(sl.exists(go2)).toBe(true);
    expect(sl.getIndex(go2)).toBe(1);
    expect(sl.getAt(2)).toBe(go3);
    expect(sl.first).toBe(go1);
    expect(sl.next).toBe(go2);
    expect(sl.previous).toBe(go1);
    expect(sl.last).toBe(go3);
    sl.sort('depth');
    expect(sl.list).toEqual([go2, go3, go1]);
    sl.bringToTop(go2);
    expect(sl.list).toEqual([go3, go1, go2]);
    sl.sendToBack(go2);
    expect(sl.list).toEqual([go2, go3, go1]);
    const visitedIds: number[] = [];
    sl.each((item: unknown, mult: unknown) => {
      visitedIds.push((item as { id: number }).id * (mult as number));
    }, null, 10);
    expect(visitedIds).toEqual([20, 30, 10]);
    expect(sl.remove(go3)).toBe(go3);
    expect(removedLog).toEqual([go3]);
    expect(sl.exists(go3)).toBe(false);
    sl.reverse();
    expect(sl.list).toEqual([go1, go2]);
    sl.destroy();
    expect(sl.length).toBe(0);
    expect(sl.parent).toBeNull();
    expect(removedLog).toEqual([go3, go2, go1]);
    for (const prunedListMethod of ['addAt', 'getByName', 'getRandom', 'getFirst', 'getAll', 'count', 'swap', 'moveTo', 'removeAt', 'removeBetween', 'moveUp', 'moveDown', 'shuffle', 'replace', 'setAll']) {
      expect(() => (sl[prunedListMethod] as () => void)()).toThrow(
        new RegExp(`Structs\\.List\\.${prunedListMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    const slimLoaderEvents = runCjsStub(PHASER_SLIM_LOADER_EVENTS) as Record<string, string>;
    expect(slimLoaderEvents).toEqual({ COMPLETE: 'complete' });

    const slimGetPhysics = runCjsStub(PHASER_SLIM_GET_PHYSICS_PLUGINS) as (sys: unknown) => unknown;
    expect(slimGetPhysics({ game: { config: {} }, settings: {} })).toBeUndefined();
    // [Audit R91 P0] Stock Phaser 3.90 Settings.create('AshtideScene') initializes settings.physics = {} (truthy empty object);
    // GetPhysicsPlugins MUST return [] (matching stock Phaser) rather than crashing Scene boot!
    const stockSettingsCreate = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/Settings.js'),
      (id) => {
        if (id === './const') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/const.js'));
        if (id === '../utils/object/GetValue') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/GetValue.js'));
        if (id === '../utils/object/Merge') {
          return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/Merge.js'), (sub) => {
            if (sub === './Clone') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/Clone.js'));
            throw new Error(`Unexpected sub-require in Merge.js: ${sub}`);
          });
        }
        if (id === '../plugins/DefaultPlugins') return { DefaultScene: [] };
        if (id === './InjectionMap') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/InjectionMap.js'));
        throw new Error(`Unexpected require in Settings.js: ${id}`);
      },
    ) as { create: (cfg: unknown) => { physics: Record<string, unknown> } };
    const defaultSceneSettings = stockSettingsCreate.create('AshtideScene');
    expect(defaultSceneSettings.physics).toEqual({});
    expect(
      slimGetPhysics({ game: { config: { defaultPhysicsSystem: false } }, settings: defaultSceneSettings }),
    ).toEqual([]);
    expect(() => slimGetPhysics({ game: { config: { defaultPhysicsSystem: 'arcade' } }, settings: {} })).toThrow(
      /Scenes\.GetPhysicsPlugins[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );
    expect(() => slimGetPhysics({ game: { config: {} }, settings: { physics: { arcade: {} } } })).toThrow(
      /Scenes\.GetPhysicsPlugins[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );

    const slimCreateDom = runCjsStub(PHASER_SLIM_CREATE_DOM_CONTAINER) as (game: unknown) => unknown;
    expect(slimCreateDom({ config: { parent: 'app', domCreateContainer: false } })).toBeUndefined();
    expect(() => slimCreateDom({ config: { parent: 'app', domCreateContainer: true } })).toThrow(
      /DOM\.CreateDOMContainer[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );

    // [Audit R91 P2] Fail-loud GetBounds stub covers all 11 mixed-in methods on Image/Text
    const slimGetBounds = runCjsStub(PHASER_SLIM_GET_BOUNDS) as Record<string, () => void>;
    for (const boundsMethod of [
      'prepareBoundsOutput',
      'getCenter',
      'getTopLeft',
      'getTopCenter',
      'getTopRight',
      'getLeftCenter',
      'getRightCenter',
      'getBottomLeft',
      'getBottomCenter',
      'getBottomRight',
      'getBounds',
    ]) {
      expect(() => slimGetBounds[boundsMethod]!()).toThrow(
        new RegExp(`GameObjects\\.Components\\.GetBounds\\.${boundsMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // Round-4D VM contract tests (Vector2, UpdateList, Fullscreen, ScenePlugin, Camera)
    const SlimVector2 = runCjsStub(PHASER_SLIM_VECTOR2, (id) => {
      if (id === 'phaser/src/utils/Class.js') {
        return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
      }
      throw new Error(`Unexpected require in phaser-slim-vector2.cjs: ${id}`);
    }) as (new (x?: number | { x?: number; y?: number }, y?: number) => {
      x: number;
      y: number;
      clone(): { x: number; y: number };
      copy(src: { x?: number; y?: number }): unknown;
      setFromObject(obj: { x?: number; y?: number }): unknown;
      set(x: number, y?: number): unknown;
      setTo(x: number, y?: number): unknown;
      equals(v: { x: number; y: number }): boolean;
      reset(): unknown;
      [k: string]: unknown;
    }) & {
      ZERO: { x: number; y: number };
      RIGHT: { x: number; y: number };
      LEFT: { x: number; y: number };
      UP: { x: number; y: number };
      DOWN: { x: number; y: number };
      ONE: { x: number; y: number };
    };
    const v0 = new SlimVector2();
    expect([v0.x, v0.y]).toEqual([0, 0]);
    const vObj = new SlimVector2({ x: 3, y: 4 });
    expect([vObj.x, vObj.y]).toEqual([3, 4]);
    const vSingle = new SlimVector2(7);
    expect([vSingle.x, vSingle.y]).toEqual([7, 7]);
    v0.set(10, 20);
    expect(v0.equals(v0.clone())).toBe(true);
    v0.setTo(5);
    expect([v0.x, v0.y]).toEqual([5, 5]);
    v0.copy({ x: 8, y: 9 });
    expect([v0.x, v0.y]).toEqual([8, 9]);
    v0.setFromObject({ x: 1 });
    expect([v0.x, v0.y]).toEqual([1, 0]);
    v0.reset();
    expect([v0.x, v0.y]).toEqual([0, 0]);
    expect([SlimVector2.ZERO.x, SlimVector2.RIGHT.x, SlimVector2.LEFT.x, SlimVector2.UP.y, SlimVector2.DOWN.y, SlimVector2.ONE.y]).toEqual([0, 1, -1, -1, 1, 1]);
    for (const prunedVecMethod of ['add', 'subtract', 'scale', 'length', 'normalize', 'dot', 'lerp', 'rotate', 'fuzzyEquals']) {
      expect(() => (v0[prunedVecMethod] as () => void)()).toThrow(
        new RegExp(`Math\\.Vector2\\.${prunedVecMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    const registeredPlugins: Array<{ key: string; mapping: string }> = [];
    const mockPluginCache = {
      register: (key: string, _plugin: unknown, mapping: string) => {
        registeredPlugins.push({ key, mapping });
      },
    };
    const SlimUpdateList = runCjsStub(PHASER_SLIM_UPDATE_LIST, (id) => {
      if (id === 'phaser/src/utils/Class.js') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
      if (id === 'phaser/src/plugins/PluginCache.js') return mockPluginCache;
      if (id === 'phaser/src/scene/events/index.js') return { BOOT: 'boot', START: 'start', SHUTDOWN: 'shutdown', DESTROY: 'destroy' };
      throw new Error(`Unexpected require in phaser-slim-update-list.cjs: ${id}`);
    }) as new (scene: unknown) => {
      length: number;
      add(x: unknown): void;
      remove(x: unknown): unknown;
      removeAll(): unknown;
      update(): unknown[];
      getActive(): unknown[];
      sceneUpdate(): void;
      boot(): void;
      start(): void;
      destroy(): void;
      scene: unknown;
      systems: unknown;
    };
    expect(registeredPlugins).toContainEqual({ key: 'UpdateList', mapping: 'updateList' });
    const ulOffs: string[] = [];
    const ulScene = {
      sys: {
        events: {
          once: () => {},
          on: () => {},
          off: (ev: string) => ulOffs.push(ev),
        },
      },
    };
    const ul = new SlimUpdateList(ulScene);
    expect(ul.length).toBe(0);
    expect(ul.remove({})).toBe(ul);
    expect(ul.removeAll()).toBe(ul);
    expect(ul.update()).toEqual([]);
    expect(ul.getActive()).toEqual([]);
    expect(() => ul.add({})).toThrow(/GameObjects\.UpdateList\.add[\s\S]*ASHTIDE_PHASER_MODE=full/);
    ul.boot();
    ul.start();
    ul.destroy();
    expect(ul.scene).toBeNull();
    expect(ul.systems).toBeNull();
    expect(ulOffs).toEqual(['shutdown', 'boot', 'start', 'destroy']);
    expect(() => ul.destroy()).not.toThrow();

    const slimFullscreen = runCjsStub(PHASER_SLIM_FULLSCREEN) as Record<string, unknown>;
    expect(slimFullscreen).toEqual({
      available: false,
      active: false,
      cancel: '',
      keyboard: false,
      request: '',
    });

    const SlimScenePlugin = runCjsStub(PHASER_SLIM_SCENE_PLUGIN, (id) => {
      if (id === 'phaser/src/utils/Class.js') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
      if (id === 'phaser/src/plugins/PluginCache.js') return mockPluginCache;
      if (id === 'phaser/src/scene/events/index.js') return { BOOT: 'boot', START: 'start', SHUTDOWN: 'shutdown', DESTROY: 'destroy', TRANSITION_OUT: 'transitionout' };
      throw new Error(`Unexpected require in phaser-slim-scene-plugin.cjs: ${id}`);
    }) as new (scene: unknown) => {
      key: string;
      _target: unknown;
      _duration: number;
      get(k: string): unknown;
      getStatus(k: string): unknown;
      getIndex(k?: string): number;
      isActive(k?: string): boolean;
      boot(): void;
      pluginStart(): void;
      destroy(): void;
      [k: string]: unknown;
    };
    expect(registeredPlugins).toContainEqual({ key: 'ScenePlugin', mapping: 'scenePlugin' });
    const spOffs: string[] = [];
    const spScene = {
      sys: {
        settings: { key: 'AshtideScene' },
        getStatus: () => 5,
        events: { once: () => {}, on: () => {}, off: (ev: string) => spOffs.push(ev) },
        game: {
          scene: {
            getScene: (k: string) => (k === 'AshtideScene' ? spScene : null),
            getIndex: () => 0,
            isSleeping: () => false,
            isActive: () => true,
            isPaused: () => false,
            isVisible: () => true,
          },
        },
      },
    };
    const sp = new SlimScenePlugin(spScene);
    expect(sp.key).toBe('AshtideScene');
    expect(sp._target).toBeNull();
    expect(sp._duration).toBe(0);
    expect(sp.get('AshtideScene')).toBe(spScene);
    expect(sp.getStatus('AshtideScene')).toBe(5);
    expect(sp.getIndex()).toBe(0);
    expect(sp.isActive()).toBe(true);
    for (const prunedSpMethod of ['start', 'restart', 'transition', 'launch', 'pause', 'resume', 'stop']) {
      expect(() => (sp[prunedSpMethod] as () => void)()).toThrow(
        new RegExp(`Scenes\\.ScenePlugin\\.${prunedSpMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    sp.boot();
    sp.pluginStart();
    sp.destroy();
    expect(spOffs).toEqual(['shutdown', 'transitionout', 'boot', 'start', 'destroy']);
    expect(() => sp.destroy()).not.toThrow();

    let baseCamDestroyed = false;
    let matrixApplied = false;
    let matrixTranslated = false;
    let baseCamCtorArgs: unknown[] = [];
    const MockBaseCamera = function (this: Record<string, unknown>, x: number, y: number, w: number, h: number) {
      baseCamCtorArgs = [x, y, w, h];
      this.x = x;
      this.y = y;
      this.width = w;
      this.height = h;
      this.zoomX = 1;
      this.zoomY = 1;
      this.originX = 0.5;
      this.originY = 0.5;
      this.scrollX = 10.7;
      this.scrollY = 20.3;
      this.rotation = 0;
      this.roundPixels = true;
      this.useBounds = false;
      this.visible = true;
      this.renderList = ['stale'];
      this.midPoint = new SlimVector2();
      const mockWorldView = {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        setTo(a: number, b: number, c: number, d: number) {
          mockWorldView.x = a;
          mockWorldView.y = b;
          mockWorldView.width = c;
          mockWorldView.height = d;
        },
      };
      this.worldView = mockWorldView;
      this.matrix = {
        applyITRS: () => { matrixApplied = true; },
        translate: () => { matrixTranslated = true; },
      };
    };
    MockBaseCamera.prototype.destroy = function () { baseCamDestroyed = true; };
    const SlimCamera = runCjsStub(PHASER_SLIM_CAMERA, (id) => {
      if (id === 'phaser/src/utils/Class.js') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
      if (id === 'phaser/src/cameras/2d/BaseCamera.js') return MockBaseCamera;
      if (id === './phaser-slim-components-index.cjs') return { PostPipeline: slimPostPipeline };
      if (id === './phaser-slim-camera-effects.cjs') return runCjsStub(PHASER_SLIM_CAMERA_EFFECTS);
      if (id === './phaser-slim-vector2.cjs') return SlimVector2;
      throw new Error(`Unexpected require in phaser-slim-camera.cjs: ${id}`);
    }) as new (x: number, y: number, w: number, h: number) => {
      inputEnabled: boolean;
      scrollX: number;
      scrollY: number;
      renderList: unknown[];
      renderRoundPixels: boolean;
      midPoint: { x: number; y: number };
      worldView: { x: number; y: number; width: number; height: number };
      _follow: unknown;
      deadzone: unknown;
      preRender(): void;
      update(t: number, d: number): void;
      resetFX(): unknown;
      stopFollow(): unknown;
      destroy(): void;
      [k: string]: unknown;
    };
    const cam = new SlimCamera(0, 0, 400, 300);
    expect(baseCamCtorArgs).toEqual([0, 0, 400, 300]);
    expect(cam.inputEnabled).toBe(true);
    cam.preRender();
    expect(cam.renderList).toEqual([]);
    expect(cam.renderRoundPixels).toBe(true);
    expect([cam.scrollX, cam.scrollY]).toEqual([10, 20]);
    expect([cam.midPoint.x, cam.midPoint.y]).toEqual([210, 170]);
    expect([cam.worldView.x, cam.worldView.y, cam.worldView.width, cam.worldView.height]).toEqual([10, 20, 400, 300]);
    expect(matrixApplied).toBe(true);
    expect(matrixTranslated).toBe(true);
    expect(cam.resetFX()).toBe(cam);
    expect(cam.stopFollow()).toBe(cam);
    expect(() => cam.update(16, 16)).not.toThrow();
    for (const prunedCamMethod of ['setDeadzone', 'fadeIn', 'fadeOut', 'fade', 'flash', 'shake', 'pan', 'rotateTo', 'zoomTo', 'startFollow']) {
      expect(() => (cam[prunedCamMethod] as () => void)()).toThrow(
        new RegExp(`Cameras\\.Scene2D\\.Camera\\.${prunedCamMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    cam.destroy();
    expect(baseCamDestroyed).toBe(true);
    expect(cam._follow).toBeNull();
    expect(cam.deadzone).toBeNull();

    // 10. Execute Round-4E slim stubs (InputPlugin, PluginManager, Features, ToJSON) in VM
    interface TinyEmitterInstance {
      listeners: Map<string, Array<{ fn: (...a: unknown[]) => void; ctx: unknown; once: boolean }>>;
      on(ev: string, fn: (...a: unknown[]) => void, ctx?: unknown): TinyEmitterInstance;
      once(ev: string, fn: (...a: unknown[]) => void, ctx?: unknown): TinyEmitterInstance;
      off(ev: string, fn: (...a: unknown[]) => void, ctx?: unknown): TinyEmitterInstance;
      emit(ev: string, ...args: unknown[]): boolean;
      removeAllListeners(): TinyEmitterInstance;
    }
    const TinyEmitter = function (this: TinyEmitterInstance) {
      this.listeners = new Map();
    } as unknown as new () => TinyEmitterInstance;
    TinyEmitter.prototype.on = function (
      this: TinyEmitterInstance,
      ev: string,
      fn: (...a: unknown[]) => void,
      ctx?: unknown,
    ) {
      const list = this.listeners.get(ev) ?? [];
      list.push({ fn, ctx, once: false });
      this.listeners.set(ev, list);
      return this;
    };
    TinyEmitter.prototype.once = function (
      this: TinyEmitterInstance,
      ev: string,
      fn: (...a: unknown[]) => void,
      ctx?: unknown,
    ) {
      const list = this.listeners.get(ev) ?? [];
      list.push({ fn, ctx, once: true });
      this.listeners.set(ev, list);
      return this;
    };
    TinyEmitter.prototype.off = function (
      this: TinyEmitterInstance,
      ev: string,
      fn: (...a: unknown[]) => void,
      ctx?: unknown,
    ) {
      const list = this.listeners.get(ev);
      if (!list) return this;
      this.listeners.set(ev, list.filter((l) => !(l.fn === fn && l.ctx === ctx)));
      return this;
    };
    TinyEmitter.prototype.emit = function (
      this: TinyEmitterInstance,
      ev: string,
      ...args: unknown[]
    ) {
      const list = [...(this.listeners.get(ev) ?? [])];
      for (const entry of list) {
        if (entry.once) this.off(ev, entry.fn, entry.ctx);
        entry.fn.apply(entry.ctx, args);
      }
      return list.length > 0;
    };
    TinyEmitter.prototype.removeAllListeners = function (this: TinyEmitterInstance) {
      this.listeners.clear();
      return this;
    };
    function makeExtendingClass(def: Record<string, unknown>) {
      const Parent = def.Extends as (new (...a: unknown[]) => Record<string, unknown>) | undefined;
      const Ctor = function (this: Record<string, unknown>, ...args: unknown[]) {
        const init = def.initialize as ((...a: unknown[]) => void) | undefined;
        if (init) init.apply(this, args);
      } as unknown as new (...args: unknown[]) => Record<string, unknown>;
      if (Parent) {
        Ctor.prototype = Object.create(Parent.prototype);
        Ctor.prototype.constructor = Ctor;
      }
      for (const [k, v] of Object.entries(def)) {
        if (k === 'initialize' || k === 'Extends') continue;
        if (v && typeof v === 'object' && ('get' in v || 'set' in v)) {
          Object.defineProperty(Ctor.prototype, k, v as PropertyDescriptor);
        } else {
          (Ctor.prototype as Record<string, unknown>)[k] = v;
        }
      }
      return Ctor;
    }

    // 10a. phaser-slim-input-plugin.cjs
    const inputRegistered: Array<[string, unknown, string]> = [];
    let inputSubPluginsInstalled = false;
    const SlimInputPlugin = runCjsStub(PHASER_SLIM_INPUT_PLUGIN, (id) => {
      if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
      if (id === 'phaser/src/input/const.js') {
        return { MOUSE_DOWN: 0, MOUSE_MOVE: 1, MOUSE_UP: 2, TOUCH_START: 3, TOUCH_MOVE: 4, TOUCH_END: 5, TOUCH_CANCEL: 7, MOUSE_WHEEL: 9 };
      }
      if (id === 'phaser/src/input/events/index.js') {
        return {
          BOOT: 'boot', START: 'start', PRE_UPDATE: 'preupdate', UPDATE: 'update', SHUTDOWN: 'shutdown', DESTROY: 'destroy',
          GAME_OUT: 'gameout', GAME_OVER: 'gameover',
          POINTER_DOWN: 'pointerdown', POINTER_DOWN_OUTSIDE: 'pointerdownoutside',
          POINTER_MOVE: 'pointermove', POINTER_UP: 'pointerup', POINTER_UP_OUTSIDE: 'pointerupoutside',
          POINTER_WHEEL: 'pointerwheel',
        };
      }
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/input/InputPluginCache.js') {
        return { install: (plugin: Record<string, unknown>) => { inputSubPluginsInstalled = true; plugin.keyboard = { ok: true }; } };
      }
      if (id === 'phaser/src/plugins/PluginCache.js') {
        return { register: (k: string, fn: unknown, m: string) => inputRegistered.push([k, fn, m]) };
      }
      if (id === 'phaser/src/scene/events/index.js') {
        return { BOOT: 'boot', START: 'start', PRE_UPDATE: 'preupdate', SHUTDOWN: 'shutdown', DESTROY: 'destroy' };
      }
      throw new Error(`Unexpected InputPlugin require: ${id}`);
    }) as new (scene: unknown) => Record<string, unknown>;
    expect(inputRegistered).toHaveLength(1);
    expect(inputRegistered[0]?.[0]).toBe('InputPlugin');
    expect(inputRegistered[0]?.[2]).toBe('input');

    const mockCanvas = { style: { cursor: 'pointer' } };
    let motionUpdated = 0;
    let pointersReset = 0;
    let addedPointersQty = 0;
    const mockPointer0 = {
      x: 42, y: 84, downElement: mockCanvas, upElement: mockCanvas, deltaX: 1, deltaY: -2, deltaZ: 0,
      updateMotion: () => { motionUpdated += 1; },
      reset: () => { pointersReset += 1; },
    };
    const mockPointer1 = { x: 10, y: 20, updateMotion: () => { motionUpdated += 1; }, reset: () => { pointersReset += 1; } };
    const managerEvents = new TinyEmitter();
    const sceneEvents = new TinyEmitter();
    let canInputFlag = true;
    const mockInputManager = {
      enabled: true,
      globalTopOnly: true,
      isOver: true,
      mouse: { tag: 'mouse' },
      mousePointer: mockPointer0,
      activePointer: mockPointer0,
      pointers: [mockPointer0, mockPointer1],
      canvas: mockCanvas,
      defaultCursor: 'default',
      game: { canvas: mockCanvas },
      events: managerEvents,
      addPointer: (qty: number) => { addedPointersQty = qty; return []; },
      setDefaultCursor: (c: string) => { mockInputManager.defaultCursor = c; },
    };
    const mockSceneForInput = {
      sys: {
        settings: { key: 'AshtideScene' },
        game: { input: mockInputManager },
        events: sceneEvents,
        cameras: { tag: 'cams' },
        displayList: { tag: 'dl' },
        canInput: () => canInputFlag,
      },
    };
    const inputPlugin = new SlimInputPlugin(mockSceneForInput);
    expect(inputSubPluginsInstalled).toBe(true);
    expect(inputPlugin.keyboard).toEqual({ ok: true });
    expect([inputPlugin.x, inputPlugin.y, inputPlugin.isOver]).toEqual([42, 84, true]);
    expect(inputPlugin.mousePointer).toBe(mockPointer0);
    expect(inputPlugin.activePointer).toBe(mockPointer0);
    expect(inputPlugin.pointer1).toBe(mockPointer1);
    expect(inputPlugin.pointer2).toBeUndefined();

    const pluginLifecycle: string[] = [];
    const pluginEvents = inputPlugin.pluginEvents as InstanceType<typeof TinyEmitter>;
    for (const ev of ['boot', 'start', 'preupdate', 'update', 'shutdown', 'destroy']) {
      pluginEvents.on(ev, () => pluginLifecycle.push(ev));
    }
    sceneEvents.emit('boot');
    sceneEvents.emit('start');
    sceneEvents.emit('preupdate');
    expect(pluginLifecycle).toEqual(['boot', 'start', 'preupdate']);

    const dispatched: Array<[string, unknown[]]> = [];
    for (const ev of ['pointerdown', 'pointerdownoutside', 'pointermove', 'pointerup', 'pointerupoutside', 'pointerwheel', 'gameover', 'gameout']) {
      (inputPlugin.on as (e: string, fn: (...a: unknown[]) => void) => void)(ev, (...a: unknown[]) => dispatched.push([ev, a]));
    }
    expect((inputPlugin.update as (t: number, p: unknown[]) => boolean)(0, [mockPointer0])).toBe(false);
    expect((inputPlugin.update as (t: number, p: unknown[]) => boolean)(1, [mockPointer0])).toBe(false);
    expect((inputPlugin.update as (t: number, p: unknown[]) => boolean)(2, [mockPointer0])).toBe(false);
    expect((inputPlugin.update as (t: number, p: unknown[]) => boolean)(7, [{ upElement: null }])).toBe(false);
    expect((inputPlugin.update as (t: number, p: unknown[]) => boolean)(3, [{ downElement: null }])).toBe(false);
    expect((inputPlugin.update as (t: number, p: unknown[]) => boolean)(9, [mockPointer0])).toBe(false);
    managerEvents.emit('gameover', { timeStamp: 100 });
    managerEvents.emit('gameout', { timeStamp: 200 });
    expect(dispatched.map(([ev]) => ev)).toEqual([
      'pointerdown', 'pointermove', 'pointerup', 'pointerupoutside', 'pointerdownoutside', 'pointerwheel', 'gameover', 'gameout',
    ]);
    // Second arg for canvas pointer events MUST be empty array [] matching stock Phaser
    expect(dispatched[0]?.[1]?.[1]).toEqual([]);
    expect(dispatched[5]?.[1]?.slice(2)).toEqual([1, -2, 0]);

    // updatePoll: first call after update() clears _updatedThisFrame without updateMotion; second call runs updateMotion
    expect((inputPlugin.updatePoll as (t: number, d: number) => boolean)(16, 16)).toBe(false);
    expect(motionUpdated).toBe(0);
    expect((inputPlugin.updatePoll as (t: number, d: number) => boolean)(32, 16)).toBe(false);
    expect(motionUpdated).toBe(2);
    // Inactive input suppresses events
    canInputFlag = false;
    expect((inputPlugin.update as (t: number, p: unknown[]) => boolean)(0, [mockPointer0])).toBe(false);
    expect(dispatched).toHaveLength(8);
    canInputFlag = true;

    const fakeGo = { input: { enabled: true } };
    expect((inputPlugin.clear as (go: unknown) => unknown)(fakeGo)).toBe(fakeGo);
    expect(fakeGo.input).toBeNull();
    (inputPlugin.resetPointers as () => void)();
    expect(pointersReset).toBe(2);
    (inputPlugin.addPointer as (n: number) => unknown)(2);
    expect(addedPointersQty).toBe(2);
    (inputPlugin.setDefaultCursor as (c: string) => unknown)('crosshair');
    expect(mockInputManager.defaultCursor).toBe('crosshair');
    (inputPlugin.resetCursor as () => void)();
    expect(mockCanvas.style.cursor).toBe('crosshair');
    for (const prunedInputMethod of [
      'setCursor', 'disable', 'enable', 'hitTestPointer', 'setDragState',
      'forceDownState', 'forceUpState', 'forceOverState', 'forceOutState',
      'queueForInsertion', 'queueForRemoval', 'setDraggable', 'makePixelPerfect',
      'setHitArea', 'setHitAreaCircle', 'setHitAreaEllipse', 'setHitAreaFromTexture',
      'setHitAreaRectangle', 'setHitAreaTriangle', 'enableDebug', 'removeDebug',
      'sortGameObjects', 'sortDropZones',
    ]) {
      expect(() => (inputPlugin[prunedInputMethod] as () => void)()).toThrow(
        new RegExp(`Input\\.InputPlugin\\.${prunedInputMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    sceneEvents.emit('destroy');
    // Double destroy MUST be idempotent
    expect(() => (inputPlugin.destroy as () => void)()).not.toThrow();
    expect(inputPlugin.manager).toBeNull();
    expect(pluginLifecycle).toContain('shutdown');
    expect(pluginLifecycle).toContain('destroy');

    // [Audit R158 3.1..3.6] InputPlugin stopPropagation, resetCursor, re-entrant shutdown/destroy/updatePoll, exception isolation & BOOT/DESTROY listener detach
    {
      // 3.1 & 3.6: stopPropagation() sets manager._tempSkip = true; resetCursor() prefers manager.resetCursor(null, true)
      const ipEvents = new TinyEmitter();
      const ipMgrEvents = new TinyEmitter();
      let resetCursorArgs: unknown[] | null = null;
      const ipMgr: Record<string, unknown> = {
        enabled: true,
        globalTopOnly: true,
        _tempSkip: false,
        mouse: {},
        pointers: [{ updateMotion: () => {} }],
        canvas: { style: { cursor: 'pointer' } },
        defaultCursor: 'default',
        game: { canvas: {} },
        events: ipMgrEvents,
        resetCursor: (...args: unknown[]) => { resetCursorArgs = args; },
      };
      const ip = new SlimInputPlugin({
        sys: { settings: { key: 'IP' }, game: { input: ipMgr }, events: ipEvents, cameras: {}, displayList: {}, canInput: () => true },
      });
      ipEvents.emit('boot');
      ipEvents.emit('start');
      expect((ip.stopPropagation as () => unknown)()).toBe(ip);
      expect(ipMgr._tempSkip).toBe(true);
      (ip.resetCursor as () => void)();
      expect(resetCursorArgs).toEqual([null, true]);

      // 3.4: Re-entrant destroy() inside Events.UPDATE during updatePoll() must NOT null-deref this.manager.pointers
      let updateDestroyFired = false;
      (ip.pluginEvents as InstanceType<typeof TinyEmitter>).once('update', () => {
        updateDestroyFired = true;
        (ip.destroy as () => void)();
      });
      expect(() => (ip.updatePoll as (t: number, d: number) => boolean)(16, 16)).not.toThrow();
      expect(updateDestroyFired).toBe(true);
      expect(ip.manager).toBeNull();
      // 3.5: Direct destroy() after boot() must detach BOOT, START, and DESTROY from scene.sys.events
      expect(ipEvents.listeners.get('boot')?.length ?? 0).toBe(0);
      expect(ipEvents.listeners.get('start')?.length ?? 0).toBe(0);
      expect(ipEvents.listeners.get('destroy')?.length ?? 0).toBe(0);
      expect(ipEvents.listeners.get('preupdate')?.length ?? 0).toBe(0);
      expect(ipEvents.listeners.get('shutdown')?.length ?? 0).toBe(0);
      expect(ipMgrEvents.listeners.get('gameout')?.length ?? 0).toBe(0);
      expect(ipMgrEvents.listeners.get('gameover')?.length ?? 0).toBe(0);

      // 3.5 (pre-boot): destroy() before SceneEvents.BOOT must detach BOOT and START
      const ipPreEvents = new TinyEmitter();
      const ipPre = new SlimInputPlugin({
        sys: { settings: { key: 'IPPre' }, game: { input: ipMgr }, events: ipPreEvents, cameras: {}, displayList: {}, canInput: () => true },
      });
      (ipPre.destroy as () => void)();
      expect(ipPreEvents.listeners.get('boot')?.length ?? 0).toBe(0);
      expect(ipPreEvents.listeners.get('start')?.length ?? 0).toBe(0);

      // 3.2: Re-entrant destroy() from .on(SHUTDOWN) (infinite recursion guard) AND .once(SHUTDOWN) (null-deref systems.events guard)
      const ipRe1Events = new TinyEmitter();
      const ipRe1 = new SlimInputPlugin({
        sys: { settings: { key: 'IPRe1' }, game: { input: ipMgr }, events: ipRe1Events, cameras: {}, displayList: {}, canInput: () => true },
      });
      ipRe1Events.emit('boot');
      ipRe1Events.emit('start');
      (ipRe1.pluginEvents as InstanceType<typeof TinyEmitter>).on('shutdown', () => {
        (ipRe1.destroy as () => void)();
      });
      expect(() => (ipRe1.destroy as () => void)()).not.toThrow();
      expect(ipRe1.systems).toBeNull();

      const ipRe2Events = new TinyEmitter();
      const ipRe2 = new SlimInputPlugin({
        sys: { settings: { key: 'IPRe2' }, game: { input: ipMgr }, events: ipRe2Events, cameras: {}, displayList: {}, canInput: () => true },
      });
      ipRe2Events.emit('boot');
      ipRe2Events.emit('start');
      (ipRe2.pluginEvents as InstanceType<typeof TinyEmitter>).once('shutdown', () => {
        (ipRe2.destroy as () => void)();
      });
      expect(() => (ipRe2.shutdown as () => void)()).not.toThrow();
      expect(ipRe2.systems).toBeNull();

      // 3.3: Throwing SHUTDOWN and DESTROY listeners must still run Events.DESTROY (for KeyboardPlugin), detach all listeners, null all refs, and preserve first error
      const ipErrEvents = new TinyEmitter();
      const ipErrMgrEvents = new TinyEmitter();
      const ipErrMgr = { ...ipMgr, events: ipErrMgrEvents };
      const ipErr = new SlimInputPlugin({
        sys: { settings: { key: 'IPErr' }, game: { input: ipErrMgr }, events: ipErrEvents, cameras: {}, displayList: {}, canInput: () => true },
      });
      ipErrEvents.emit('boot');
      ipErrEvents.emit('start');
      let destroyEmittedAfterShutdownThrow = 0;
      (ipErr.pluginEvents as InstanceType<typeof TinyEmitter>).on('shutdown', () => {
        throw new Error('ip-shutdown-boom');
      });
      (ipErr.pluginEvents as InstanceType<typeof TinyEmitter>).on('destroy', () => {
        destroyEmittedAfterShutdownThrow += 1;
        throw new Error('ip-destroy-secondary-boom');
      });
      expect(() => (ipErr.destroy as () => void)()).toThrow('ip-shutdown-boom');
      expect(destroyEmittedAfterShutdownThrow).toBe(1);
      expect(ipErrEvents.listeners.get('preupdate')?.length ?? 0).toBe(0);
      expect(ipErrEvents.listeners.get('shutdown')?.length ?? 0).toBe(0);
      expect(ipErrEvents.listeners.get('start')?.length ?? 0).toBe(0);
      expect(ipErrEvents.listeners.get('destroy')?.length ?? 0).toBe(0);
      expect(ipErrMgrEvents.listeners.get('gameout')?.length ?? 0).toBe(0);
      expect(ipErrMgrEvents.listeners.get('gameover')?.length ?? 0).toBe(0);
      expect([ipErr.scene, ipErr.systems, ipErr.settings, ipErr.cameras, ipErr.displayList, ipErr.manager, ipErr.mouse]).toEqual([
        null, null, null, null, null, null, null,
      ]);
    }

    // 10b. phaser-slim-plugin-manager.cjs
    let customPluginsDestroyed = 0;
    let corePluginsDestroyed = 0;
    let fakeCorePluginBooted = 0;
    const corePluginRegistry = new Map<string, { plugin: new (s: unknown, pm: unknown, k: string) => Record<string, unknown>; mapping: string; custom: boolean }>([
      [
        'MockCore',
        {
          plugin: class {
            scene: unknown;
            boot() { fakeCorePluginBooted += 1; }
            constructor(scene: unknown) { this.scene = scene; }
          } as unknown as new (s: unknown, pm: unknown, k: string) => Record<string, unknown>,
          mapping: 'mockCore',
          custom: false,
        },
      ],
    ]);
    const SlimPluginManager = runCjsStub(PHASER_SLIM_PLUGIN_MANAGER, (id) => {
      if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
      if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', DESTROY: 'destroy' };
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/const.js') return { HEADLESS: 3 };
      if (id === 'phaser/src/plugins/PluginCache.js') {
        return {
          hasCore: (k: string) => corePluginRegistry.has(k),
          getCore: (k: string) => corePluginRegistry.get(k),
          destroyCustomPlugins: () => { customPluginsDestroyed += 1; },
          destroyCorePlugins: () => { corePluginsDestroyed += 1; },
        };
      }
      throw new Error(`Unexpected PluginManager require: ${id}`);
    }) as new (game: unknown) => Record<string, unknown>;
    const pmGameEvents = new TinyEmitter();
    const pmGame = {
      isBooted: false,
      noReturn: true,
      events: pmGameEvents,
      textures: { tag: 'tex' },
      config: { renderType: 1, installGlobalPlugins: [], installScenePlugins: [], defaultPlugins: ['InputPlugin'] },
    };
    const pluginMgr = new SlimPluginManager(pmGame);
    pmGameEvents.emit('boot');
    expect((pluginMgr.getDefaultScenePlugins as () => string[])()).toEqual(['InputPlugin']);
    const fakeSceneObj: Record<string, unknown> = {};
    const fakeSys: Record<string, unknown> = {
      scene: fakeSceneObj,
      settings: { map: { textures: 'textures', game: 'game', mockCore: 'myCore' }, isBooted: true },
    };
    (pluginMgr.addToScene as (s: unknown, g: string[], sp: string[][]) => void)(fakeSys, ['textures', 'game'], [['MockCore', 'MissingPlugin']]);
    expect(fakeSys.textures).toBe(pmGame.textures);
    expect(fakeSceneObj.textures).toBe(pmGame.textures);
    expect(fakeSceneObj.game).toBe(pmGame);
    expect(fakeSceneObj.myCore).toBe(fakeSys.mockCore);
    expect(fakeCorePluginBooted).toBe(1);
    for (const prunedPmMethod of [
      'installScenePlugin', 'install', 'getIndex', 'getEntry', 'isActive',
      'start', 'stop', 'get', 'getClass', 'removeGlobalPlugin', 'removeScenePlugin',
      'registerGameObject', 'removeGameObject', 'registerFileType',
    ]) {
      expect(() => (pluginMgr[prunedPmMethod] as () => void)()).toThrow(
        new RegExp(`Plugins\\.PluginManager\\.${prunedPmMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    // Non-empty installGlobalPlugins/installScenePlugins MUST fail loudly on boot
    const pmBadGlobal = new SlimPluginManager({
      isBooted: false,
      events: new TinyEmitter(),
      config: { renderType: 1, installGlobalPlugins: [{ key: 'Custom' }], installScenePlugins: [], defaultPlugins: [] },
    });
    expect(() => (pmBadGlobal.boot as () => void)()).toThrow(/Plugins\.PluginManager\.install/);
    pmGameEvents.emit('destroy');
    expect(() => (pluginMgr.destroy as () => void)()).not.toThrow();
    expect(customPluginsDestroyed).toBe(1);
    expect(corePluginsDestroyed).toBe(1);

    // [Audit R158 1.1..1.3] PluginManager destroy() re-entrancy, null-entry safety, exception isolation, and BOOT/DESTROY listener detach
    {
      // 1.3: Pre-boot destroy() detaches GameEvents.BOOT; direct post-boot destroy() detaches GameEvents.DESTROY
      const pmPreEv = new TinyEmitter();
      const pmPre = new SlimPluginManager({ isBooted: false, events: pmPreEv, config: { renderType: 1 } });
      (pmPre.destroy as () => void)();
      expect(pmPreEv.listeners.get('boot')?.length ?? 0).toBe(0);

      const pmPostEv = new TinyEmitter();
      const pmPost = new SlimPluginManager({ isBooted: false, events: pmPostEv, config: { renderType: 1 } });
      pmPostEv.emit('boot');
      (pmPost.destroy as () => void)();
      expect(pmPostEv.listeners.get('destroy')?.length ?? 0).toBe(0);

      // 1.1: Re-entrant destroy() (unconditional + one-shot with noReturn=true) and null entry do not recurse or throw
      const pmReEv = new TinyEmitter();
      const pmRe = new SlimPluginManager({ isBooted: false, noReturn: true, events: pmReEv, config: { renderType: 1 } });
      let pmReDestroyCalls = 0;
      (pmRe.plugins as unknown[]).push(
        null,
        {
          plugin: {
            destroy: () => {
              pmReDestroyCalls += 1;
              (pmRe.destroy as () => void)();
            },
          },
        },
      );
      expect(() => (pmRe.destroy as () => void)()).not.toThrow();
      expect(pmReDestroyCalls).toBe(1);
      expect(pmRe.game).toBeNull();
      expect(pmRe.plugins).toEqual([]);

      // 1.2: Throwing plugin[0].destroy() still destroys plugin[1], calls PluginCache cleanup, detaches game.events, removes listeners, clears refs, and rethrows first error
      const pmErrEv = new TinyEmitter();
      const pmErr = new SlimPluginManager({ isBooted: false, noReturn: true, events: pmErrEv, config: { renderType: 1 } });
      pmErrEv.emit('boot');
      let pmErrEvtCalls = 0;
      (pmErr.on as (e: string, fn: () => void) => void)('custom', () => { pmErrEvtCalls += 1; });
      let plugin2Destroyed = 0;
      const customBefore = customPluginsDestroyed;
      const coreBefore = corePluginsDestroyed;
      (pmErr.plugins as unknown[]).push(
        { plugin: { destroy: () => { throw new Error('pm-plugin1-boom'); } } },
        { plugin: { destroy: () => { plugin2Destroyed += 1; throw new Error('pm-plugin2-secondary'); } } },
      );
      expect(() => (pmErr.destroy as () => void)()).toThrow('pm-plugin1-boom');
      expect(plugin2Destroyed).toBe(1);
      expect(customPluginsDestroyed).toBe(customBefore + 1);
      expect(corePluginsDestroyed).toBe(coreBefore + 1);
      expect(pmErrEv.listeners.get('destroy')?.length ?? 0).toBe(0);
      (pmErr.emit as (e: string) => void)('custom');
      expect(pmErrEvtCalls).toBe(0);
      expect(pmErr.game).toBeNull();
      expect(pmErr.plugins).toEqual([]);
    }

    // [R162 B-1 P1] PluginManager.destroy() keeps this.game/plugins/scenePlugins intact during plugin.destroy(), snapshots plugins, guards re-entrancy via _destroyed, and clears refs in finally
    {
      const b1Ev = new TinyEmitter();
      const b1Game = {
        isBooted: false,
        noReturn: true,
        events: b1Ev,
        config: { renderType: 1, installGlobalPlugins: [], installScenePlugins: [], defaultPlugins: [] },
      };
      const b1Pm = new SlimPluginManager(b1Game);
      b1Ev.emit('boot');
      (b1Pm.scenePlugins as string[]).push('CustomScenePlugin');
      let sawGameDuringDestroy: unknown = 'unset';
      let sawPluginsLenDuringDestroy = -1;
      let sawScenePluginsLenDuringDestroy = -1;
      let p1DestroyCalls = 0;
      let p2DestroyCalls = 0;
      (b1Pm.plugins as unknown[]).push(
        {
          plugin: {
            destroy: () => {
              p1DestroyCalls += 1;
              sawGameDuringDestroy = b1Pm.game;
              sawPluginsLenDuringDestroy = (b1Pm.plugins as unknown[]).length;
              sawScenePluginsLenDuringDestroy = (b1Pm.scenePlugins as unknown[]).length;
              // Re-entrant destroy() MUST be a no-op via _destroyed guard, and mutating this.plugins MUST NOT skip sibling plugin[1]
              (b1Pm.destroy as () => void)();
              (b1Pm.plugins as unknown[]).length = 0;
              throw new Error('b1-plugin1-boom');
            },
          },
        },
        {
          plugin: {
            destroy: () => {
              p2DestroyCalls += 1;
              throw new Error('b1-plugin2-secondary');
            },
          },
        },
      );
      expect(() => (b1Pm.destroy as () => void)()).toThrow('b1-plugin1-boom');
      expect(sawGameDuringDestroy).toBe(b1Game);
      expect(sawPluginsLenDuringDestroy).toBe(2);
      expect(sawScenePluginsLenDuringDestroy).toBe(1);
      expect(p1DestroyCalls).toBe(1);
      expect(p2DestroyCalls).toBe(1);
      expect(b1Pm.game).toBeNull();
      expect(b1Pm.plugins).toEqual([]);
      expect(b1Pm.scenePlugins).toEqual([]);
      expect(() => (b1Pm.destroy as () => void)()).not.toThrow();
      expect(() => (b1Pm.boot as () => void)()).not.toThrow();
    }

    // 10c. phaser-slim-features.cjs (WebGL on, WebGL off/Canvas2D fallback, WebGL throws + finally cleanup, zero create2D/global mutations)
    const runFeaturesVm = (env: {
      hasWindow?: boolean;
      hasWebGLCtor?: boolean;
      getContextImpl?: () => unknown;
      userAgent?: string;
    }) => {
      let create2DCalls = 0;
      let createWebGLCalls = 0;
      let removeCalls = 0;
      const navObj: Record<string, unknown> = { userAgent: env.userAgent ?? 'Mozilla/5.0 Chrome/120.0.0.0' };
      const winObj: Record<string, unknown> = {
        CanvasRenderingContext2D: function () {},
        WebGLRenderingContext: env.hasWebGLCtor === false ? undefined : function () {},
        Worker: function () {},
        File: function () {},
        FileReader: function () {},
        FileList: function () {},
        Blob: function () {},
        URL: { createObjectURL: () => '' },
      };
      const fakeCanvas = { getContext: env.getContextImpl ?? (() => ({})) };
      const mod: { exports: unknown } = { exports: {} };
      const sandbox: Record<string, unknown> = {
        module: mod,
        exports: mod.exports,
        ArrayBuffer,
        Uint8Array,
        Uint32Array,
        Uint8ClampedArray,
        Int32Array,
        require: (id: string) => {
          if (id === 'phaser/src/display/canvas/CanvasPool.js') {
            return {
              createWebGL: () => { createWebGLCalls += 1; return fakeCanvas; },
              create2D: () => { create2DCalls += 1; return fakeCanvas; },
              remove: () => { removeCalls += 1; },
            };
          }
          throw new Error(`Unexpected Features require: ${id}`);
        },
      };
      if (env.hasWindow !== false) {
        sandbox.window = winObj;
        sandbox.navigator = navObj;
        sandbox.document = { pointerLockElement: null };
      }
      runInContext(readFileSync(PHASER_SLIM_FEATURES, 'utf8'), createContext(sandbox));
      return {
        features: mod.exports as Record<string, unknown>,
        create2DCalls,
        createWebGLCalls,
        removeCalls,
        navObj,
      };
    };
    const webglOn = runFeaturesVm({ hasWebGLCtor: true, getContextImpl: () => ({ gl: true }) });
    expect(webglOn.features.canvas).toBe(true);
    expect(webglOn.features.webGL).toBe(true);
    expect(webglOn.features.support32bit).toBe(true);
    expect(webglOn.features.canvasBitBltShift).toBe(true);
    expect(webglOn.createWebGLCalls).toBe(1);
    expect(webglOn.removeCalls).toBe(1);
    expect(webglOn.create2DCalls).toBe(0);
    // MUST NOT mutate global navigator
    expect('vibrate' in webglOn.navObj).toBe(false);
    expect('getUserMedia' in webglOn.navObj).toBe(false);

    const webglDisabled = runFeaturesVm({ hasWebGLCtor: true, getContextImpl: () => null });
    expect(webglDisabled.features.webGL).toBe(false);
    expect(webglDisabled.features.canvas).toBe(true);
    expect(webglDisabled.removeCalls).toBe(1);

    const webglThrows = runFeaturesVm({
      hasWebGLCtor: true,
      getContextImpl: () => { throw new Error('blocked'); },
    });
    expect(webglThrows.features.webGL).toBe(false);
    expect(webglThrows.removeCalls).toBe(1);

    const ssrFeatures = runFeaturesVm({ hasWindow: false });
    expect(ssrFeatures.features.canvas).toBe(false);
    expect(ssrFeatures.features.webGL).toBe(false);

    // 10d. phaser-slim-to-json.cjs
    const SlimToJSON = runCjsStub(PHASER_SLIM_TO_JSON) as () => void;
    expect(() => SlimToJSON()).toThrow(/GameObjects\.Components\.ToJSON[\s\S]*ASHTIDE_PHASER_MODE=full/);

    // 11. Execute Round-4F slim managers (SceneManager, ScaleManager, CameraManager) in VM
    // 11a. phaser-slim-scene-manager.cjs
    const smNoop = () => {};
    const SCENE_CONST = {
      PENDING: 0, INIT: 1, START: 2, LOADING: 3, CREATING: 4, RUNNING: 5, PAUSED: 6, SLEEPING: 7, SHUTDOWN: 8, DESTROYED: 9,
    };
    const destroyedSysKeys: string[] = [];
    const steppedSysKeys: string[] = [];
    const renderedSysKeys: string[] = [];
    class MockSceneBase {
      sys: Record<string, unknown>;
      constructor(cfg?: { key?: string; active?: boolean }) {
        const events = new TinyEmitter();
        const settings: Record<string, unknown> = {
          key: cfg?.key ?? '',
          active: cfg?.active ?? false,
          visible: true,
          status: SCENE_CONST.PENDING,
          data: {},
        };
        this.sys = {
          settings,
          events,
          sceneUpdate: smNoop,
          init: () => {},
          start: (data: unknown) => {
            if (data) { settings.data = data; }
            settings.status = SCENE_CONST.START;
          },
          shutdown: () => { settings.status = SCENE_CONST.SHUTDOWN; },
          step: () => { steppedSysKeys.push(String(settings.key)); },
          render: () => { renderedSysKeys.push(String(settings.key)); },
          isActive: () => settings.status === SCENE_CONST.RUNNING,
          isPaused: () => settings.status === SCENE_CONST.PAUSED,
          isVisible: () => Boolean(settings.visible),
          isSleeping: () => settings.status === SCENE_CONST.SLEEPING,
          destroy: () => { settings.status = SCENE_CONST.DESTROYED; destroyedSysKeys.push(String(settings.key)); },
        };
      }
    }
    const SlimSceneManager = runCjsStub(PHASER_SLIM_SCENE_MANAGER, (id) => {
      if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
      if (id === 'phaser/src/scene/const.js') return SCENE_CONST;
      if (id === 'phaser/src/scene/events/index.js') return { CREATE: 'create' };
      if (id === 'phaser/src/core/events/index.js') return { READY: 'ready', SYSTEM_READY: 'systemready' };
      if (id === 'phaser/src/utils/object/GetValue.js') {
        return (obj: Record<string, unknown>, k: string, def: unknown) => (obj && k in obj ? obj[k] : def);
      }
      if (id === 'phaser/src/utils/NOOP.js') return smNoop;
      if (id === 'phaser/src/scene/Scene.js') return MockSceneBase;
      if (id === 'phaser/src/scene/Systems.js') return function MockSystems() { return new MockSceneBase().sys; };
      throw new Error(`Unexpected SceneManager require: ${id}`);
    }) as new (game: unknown, sceneConfig: unknown) => Record<string, unknown>;

    let smInitCalled = 0;
    let smCreateCalled = 0;
    class SampleGameScene extends MockSceneBase {
      constructor() {
        super({ key: 'AshtideScene' });
      }
      init() { smInitCalled += 1; }
      create() { smCreateCalled += 1; }
      update() {}
    }
    const smGameEvents = new TinyEmitter();
    let systemReadySeen = false;
    smGameEvents.on('systemready', () => { systemReadySeen = true; });
    const sceneMgr = new SlimSceneManager({ events: smGameEvents }, [SampleGameScene]);
    smGameEvents.emit('ready');
    expect(systemReadySeen).toBe(true);
    expect(sceneMgr.isBooted).toBe(true);
    expect(smInitCalled).toBe(1);
    expect(smCreateCalled).toBe(1);
    expect((sceneMgr.isActive as (k: string) => boolean | null)('AshtideScene')).toBe(true);
    expect((sceneMgr.isPaused as (k: string) => boolean | null)('AshtideScene')).toBe(false);
    expect((sceneMgr.isVisible as (k: string) => boolean | null)('AshtideScene')).toBe(true);
    expect((sceneMgr.isSleeping as (k: string) => boolean | null)('AshtideScene')).toBe(false);
    expect((sceneMgr.getIndex as (k: string) => number)('AshtideScene')).toBe(0);
    expect((sceneMgr.getScenes as (a: boolean, r: boolean) => unknown[])(true, true)).toHaveLength(1);
    (sceneMgr.update as (t: number, d: number) => void)(16, 16);
    expect(sceneMgr.isProcessing).toBe(true);
    (sceneMgr.render as (r: unknown) => void)({});
    expect(sceneMgr.isProcessing).toBe(false);
    expect(steppedSysKeys).toEqual(['AshtideScene']);
    expect(renderedSysKeys).toEqual(['AshtideScene']);
    // Object scene via runtime add()
    const addedObj = (sceneMgr.add as (k: string, c: unknown, a: boolean) => MockSceneBase)('ObjScene', {
      key: 'ObjScene',
      create() { smCreateCalled += 1; },
      extend: { customTag: 7 },
    }, true);
    expect((addedObj as unknown as Record<string, unknown>).customTag).toBe(7);
    expect(smCreateCalled).toBe(2);
    // [Audit R99 P2 #4 & #7] Null/undefined sceneConfig safety, init() destroy guard, preload fail-loud,
    // deferred add() during isProcessing, start() restart, duplicate key throw, PAUSED/SLEEPING/invisible filtering
    expect((sceneMgr.getKey as (k: string, c: unknown) => string)('nullKey', null)).toBe('nullKey');
    expect((sceneMgr.add as (k: string, c: unknown) => unknown)('nullAdded', null)).toBeNull();
    expect((sceneMgr.add as (k: string, c: unknown) => unknown)('undefAdded', undefined)).toBeNull();
    expect(() => (sceneMgr.add as (k: string, c: unknown) => unknown)('ObjScene', { key: 'ObjScene' })).toThrow(/duplicate key/i);
    let destroyedInInitCreates = 0;
    const initDestroyScene = (sceneMgr.add as (k: string, c: unknown, a: boolean) => MockSceneBase)('InitDestroy', {
      key: 'InitDestroy',
      init(this: MockSceneBase) {
        (this.sys.settings as Record<string, unknown>).status = SCENE_CONST.DESTROYED;
      },
      create() { destroyedInInitCreates += 1; },
    }, true);
    expect((initDestroyScene.sys.settings as Record<string, unknown>).status).toBe(SCENE_CONST.DESTROYED);
    expect(destroyedInInitCreates).toBe(0);
    expect(() => (sceneMgr.add as (k: string, c: unknown, a: boolean) => unknown)('WithPreload', {
      key: 'WithPreload',
      preload() {},
    }, true)).toThrow(/Scenes\.SceneManager\.preload[\s\S]*ASHTIDE_PHASER_MODE=full/);
    // Restarting a running scene via start() calls shutdown + re-runs create
    (sceneMgr.start as (k: string, d?: unknown) => unknown)('ObjScene', { restarted: true });
    expect(smCreateCalled).toBe(3);
    expect((addedObj.sys.settings as Record<string, unknown>).data).toEqual({ restarted: true });
    // Deferred add() while isProcessing === true runs on next processQueue()
    sceneMgr.isProcessing = true;
    expect((sceneMgr.add as (k: string, c: unknown, a: boolean) => unknown)('DeferredScene', { key: 'DeferredScene' }, true)).toBeNull();
    expect((sceneMgr.getScene as (k: string) => unknown)('DeferredScene')).toBeNull();
    sceneMgr.isProcessing = false;
    (sceneMgr.processQueue as () => void)();
    const deferredScene = (sceneMgr.getScene as (k: string) => MockSceneBase | null)('DeferredScene');
    expect(deferredScene).not.toBeNull();
    // PAUSED/SLEEPING/visible=false filtering in update() & render()
    const steppedBeforeFilter = steppedSysKeys.length;
    const renderedBeforeFilter = renderedSysKeys.length;
    (deferredScene!.sys.settings as Record<string, unknown>).status = SCENE_CONST.PAUSED;
    (addedObj.sys.settings as Record<string, unknown>).status = SCENE_CONST.SLEEPING;
    const mainSceneRef = (sceneMgr.getScene as (k: string) => MockSceneBase)('AshtideScene');
    (mainSceneRef.sys.settings as Record<string, unknown>).visible = false;
    (sceneMgr.update as (t: number, d: number) => void)(32, 16);
    (sceneMgr.render as (r: unknown) => void)({});
    expect(steppedSysKeys.slice(steppedBeforeFilter)).toEqual(['AshtideScene']);
    expect(renderedSysKeys.slice(renderedBeforeFilter)).toEqual(['DeferredScene']);
    (mainSceneRef.sys.settings as Record<string, unknown>).visible = true;
    // Pre-boot start()->add() _data preservation, entry.data forwarding, prototype key 'toString' safety, null config & pre-boot destroy READY cleanup
    const preSmEvents = new TinyEmitter();
    const receivedPreData: Record<string, unknown> = {};
    class PreAliasScene extends MockSceneBase {
      constructor() { super({ key: 'RealKey' }); }
      init(d: unknown) { receivedPreData.alias = d; }
    }
    const preSm = new SlimSceneManager({ events: preSmEvents }, [null, {
      key: 'toString',
      active: true,
      init(d: unknown) { receivedPreData.protoToString = d; },
    }]);
    (preSm.start as (k: string, d: unknown) => unknown)('BootTarget', { level: 3 });
    (preSm.add as (k: string, c: unknown, a: boolean) => unknown)('BootTarget', {
      key: 'BootTarget',
      init(d: unknown) { receivedPreData.bootTarget = d; },
    }, false);
    (preSm.add as (k: string, c: unknown, a: boolean, d: unknown) => unknown)('aliasKey', PreAliasScene, true, { level: 9 });
    // [Audit R100 P1] Trailing null/undefined entries after a valid scene MUST NOT duplicate the previous scene or clobber its data
    (preSm.add as (k: string, c: unknown, a: boolean) => unknown)('trailingNull', null, false);
    (preSm.add as (k: string, c: unknown, a: boolean) => unknown)('trailingUndef', undefined, false);
    preSmEvents.emit('ready');
    expect((preSm.scenes as unknown[]).length).toBe(3);
    expect(receivedPreData.bootTarget).toEqual({ level: 3 });
    expect(receivedPreData.alias).toEqual({ level: 9 });
    expect(receivedPreData.protoToString).toEqual({});
    expect((preSm.isActive as (k: string) => boolean | null)('BootTarget')).toBe(true);
    // [Audit R104 P1 #1 & P2 #6] Pre-boot add() MUST NOT cross-hijack another scene via unresolved key in _data,
    // keys/_data MUST be null-prototype safe for '__proto__', and post-boot add() MUST NOT mutate frozen sceneConfig
    const hijackEvents = new TinyEmitter();
    let defaultStarted = false;
    let hudReceived: unknown = null;
    const hijackSm = new SlimSceneManager({ events: hijackEvents }, []);
    expect(Object.getPrototypeOf(hijackSm.keys)).toBeNull();
    expect(Object.getPrototypeOf(hijackSm._data)).toBeNull();
    (hijackSm.add as (k: string, c: unknown, a: boolean, d: unknown) => unknown)(
      'default',
      { create() { defaultStarted = true; } },
      false,
      { owner: 'A' },
    );
    (hijackSm.add as (k: string, c: unknown, a: boolean, d: unknown) => unknown)(
      'default',
      { key: 'HUD', create(d: unknown) { hudReceived = d; } },
      true,
      { owner: 'HUD' },
    );
    (hijackSm.start as (k: string, d: unknown) => unknown)('__proto__', { p: 1 });
    expect(Object.getPrototypeOf(hijackSm._data)).toBeNull();
    hijackEvents.emit('ready');
    const defaultSceneObj = (hijackSm.getScene as (k: string) => MockSceneBase | null)('default');
    expect(defaultStarted).toBe(false);
    expect((hijackSm.isActive as (k: string) => boolean | null)('default')).toBe(false);
    expect((defaultSceneObj?.sys.settings as Record<string, unknown> | undefined)?.data).toEqual({ owner: 'A' });
    expect(hudReceived).toEqual({ owner: 'HUD' });
    expect((hijackSm.isActive as (k: string) => boolean | null)('HUD')).toBe(true);
    // Post-boot frozen sceneConfig (with & without key) MUST NOT throw in strict mode
    const frozenWithKey = Object.freeze({ key: 'FrozenHud', create() {} });
    const frozenNoKey = Object.freeze({ create() {} });
    expect(() => (hijackSm.add as (k: string, c: unknown, a: boolean) => unknown)('FrozenHud', frozenWithKey, true)).not.toThrow();
    expect(() => (hijackSm.add as (k: string, c: unknown, a: boolean) => unknown)('FrozenAnon', frozenNoKey, true)).not.toThrow();
    expect((hijackSm.isActive as (k: string) => boolean | null)('FrozenHud')).toBe(true);
    expect((hijackSm.isActive as (k: string) => boolean | null)('FrozenAnon')).toBe(true);
    // Post-boot '__proto__' key MUST stay null-prototype safe & enforce duplicate detection
    const protoScene = (hijackSm.add as (k: string, c: unknown, a: boolean) => unknown)('__proto__', { create() {} }, false);
    expect(Object.getPrototypeOf(hijackSm.keys)).toBeNull();
    expect((hijackSm.getScene as (k: string) => unknown)('__proto__')).toBe(protoScene);
    expect(() => (hijackSm.add as (k: string, c: unknown, a: boolean) => unknown)('__proto__', { create() {} }, false)).toThrow(/duplicate key/);
    (hijackSm.destroy as () => void)();
    expect(Object.getPrototypeOf(hijackSm.keys)).toBeNull();
    expect(Object.getPrototypeOf(hijackSm._data)).toBeNull();
    (preSm.destroy as () => void)();
    const preDestroySmEvents = new TinyEmitter();
    const preDestroySm = new SlimSceneManager({ events: preDestroySmEvents }, []);
    (preDestroySm.destroy as () => void)();
    expect(preDestroySmEvents.listeners.get('ready')?.length ?? 0).toBe(0);
    for (const prunedSmMethod of [
      'remove', 'pause', 'resume', 'sleep', 'wake', 'run', 'stop', 'switch',
      'bringToTop', 'sendToBack', 'moveDown', 'moveUp', 'moveAbove', 'moveBelow',
      'queueOp', 'swapPosition', 'dump',
    ]) {
      expect(() => (sceneMgr[prunedSmMethod] as () => void)()).toThrow(
        new RegExp(`Scenes\\.SceneManager\\.${prunedSmMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    (sceneMgr.destroy as () => void)();
    expect(() => (sceneMgr.destroy as () => void)()).not.toThrow();
    expect(destroyedSysKeys).toContain('AshtideScene');
    expect(destroyedSysKeys).toContain('ObjScene');
    expect(destroyedSysKeys).toContain('__SYSTEM');

    // [Audit R156 4.1..4.4] SceneManager bootScene stock status/re-entrancy, bootQueue/update/processQueue/render safety, and destroy() re-entrancy + exception isolation
    {
      // 4.1: Scene init() calling sceneManager.start(self) must match stock Phaser 3.90 (status === START during init, no infinite recursion)
      const r41Events = new TinyEmitter();
      let r41StatusDuringInit = -1;
      let r41InitCount = 0;
      let r41CreateCount = 0;
      let r41Sm!: Record<string, unknown>;
      class SelfStartScene extends MockSceneBase {
        constructor() { super({ key: 'SelfStart' }); }
        init() {
          r41InitCount += 1;
          r41StatusDuringInit = Number((this.sys.settings as Record<string, unknown>).status);
          (r41Sm.start as (k: string) => unknown)('SelfStart');
        }
        create() { r41CreateCount += 1; }
      }
      r41Sm = new SlimSceneManager({ events: r41Events }, [SelfStartScene]);
      expect(() => r41Events.emit('ready')).not.toThrow();
      expect([r41InitCount, r41CreateCount, r41StatusDuringInit]).toEqual([1, 1, SCENE_CONST.START]);
      (r41Sm.destroy as () => void)();

      // 4.2a: destroy() during SYSTEM_READY must leave isBooted=false and scenes empty
      const r42aEvents = new TinyEmitter();
      let r42aSm!: Record<string, unknown>;
      let r42aFired = false;
      r42aEvents.once('systemready', () => {
        r42aFired = true;
        (r42aSm.destroy as () => void)();
      });
      r42aSm = new SlimSceneManager({ events: r42aEvents }, [SampleGameScene]);
      r42aEvents.emit('ready');
      expect([r42aFired, r42aSm.isBooted, (r42aSm.scenes as unknown[]).length]).toEqual([true, false, 0]);

      // 4.2b: destroy() during pending scene constructor in bootQueue must NOT call sys.init(null), re-insert zombie scene, or start it
      const r42bEvents = new TinyEmitter();
      let r42bSm!: Record<string, unknown>;
      let r42bZombieStarted = false;
      let r42bInitCalledWithNull = false;
      class DestroyingScene extends MockSceneBase {
        constructor() {
          super({ key: 'Killer' });
          this.sys.init = (g?: unknown) => {
            if (!g) {
              r42bInitCalledWithNull = true;
              throw new Error('real-phaser-systems-init-null-game');
            }
          };
          (r42bSm.destroy as () => void)();
        }
        create() { r42bZombieStarted = true; }
      }
      r42bSm = new SlimSceneManager({ events: r42bEvents }, [DestroyingScene]);
      expect(() => r42bEvents.emit('ready')).not.toThrow();
      expect([r42bSm.isBooted, (r42bSm.scenes as unknown[]).length, r42bZombieStarted, r42bInitCalledWithNull]).toEqual([
        false, 0, false, false,
      ]);

      // 4.3a: update() where scene[1].step() calls destroy() must NOT crash with TypeError on i=0
      const r43aEvents = new TinyEmitter();
      let r43aSm!: Record<string, unknown>;
      r43aSm = new SlimSceneManager({ events: r43aEvents }, [
        { key: 'S0', active: true, create() {} },
        { key: 'S1', active: true, create() {} },
      ]);
      r43aEvents.emit('ready');
      const r43aScenes = r43aSm.scenes as MockSceneBase[];
      let s0Stepped = 0;
      r43aScenes[0]!.sys.step = () => { s0Stepped += 1; };
      r43aScenes[1]!.sys.step = () => { (r43aSm.destroy as () => void)(); };
      expect(() => (r43aSm.update as (t: number, d: number) => void)(16, 16)).not.toThrow();
      expect(s0Stepped).toBe(0);

      // 4.3b: processQueue() throwing add() must NOT retry forever; throwing update() / render() must reset isProcessing=false
      const r43bEvents = new TinyEmitter();
      const r43bSm = new SlimSceneManager({ events: r43bEvents }, [{ key: 'Base', active: true, create() {} }]);
      r43bEvents.emit('ready');
      r43bSm.isProcessing = true;
      (r43bSm.add as (k: string, c: unknown, a: boolean) => unknown)('Base', { create() {} }, false); // duplicate key throws inside processQueue
      r43bSm.isProcessing = false;
      expect(() => (r43bSm.processQueue as () => void)()).toThrow(/duplicate key/);
      // Next processQueue must NOT retry the failed entry forever!
      expect(() => (r43bSm.processQueue as () => void)()).not.toThrow();
      // Throwing update() must reset isProcessing = false so subsequent processQueue() doesn't re-queue
      const baseSceneRef = (r43bSm.getScene as (k: string) => MockSceneBase)('Base');
      baseSceneRef.sys.step = () => { throw new Error('step-boom'); };
      expect(() => (r43bSm.update as (t: number, d: number) => void)(16, 16)).toThrow('step-boom');
      expect(r43bSm.isProcessing).toBe(false);
      // Throwing render() must reset isProcessing = false
      baseSceneRef.sys.render = () => { throw new Error('render-boom'); };
      r43bSm.isProcessing = true;
      expect(() => (r43bSm.render as (r: unknown) => void)({})).toThrow('render-boom');
      expect(r43bSm.isProcessing).toBe(false);
      (r43bSm.destroy as () => void)();

      // [Audit R159 B-2 P1] processQueue() MUST add ALL pending scenes before starting any autoStart scene
      // (matching stock Phaser 3.90 SceneManager.js:287-307,395-405), while still resetting _flushingPending on throw
      const r159b2Events = new TinyEmitter();
      const r159b2Sm = new SlimSceneManager({ events: r159b2Events }, [{ key: 'Root', active: true, create() {} }]);
      r159b2Events.emit('ready');
      let seenBatchBInA = false;
      let batchBCreated = false;
      r159b2Sm.isProcessing = true;
      (r159b2Sm.add as (k: string, c: unknown, a: boolean) => unknown)(
        'BatchA',
        {
          create() {
            seenBatchBInA = Boolean((r159b2Sm.getScene as (k: string) => unknown)('BatchB'));
            (r159b2Sm.start as (k: string) => unknown)('BatchB');
          },
        },
        true,
      );
      (r159b2Sm.add as (k: string, c: unknown, a: boolean) => unknown)(
        'BatchB',
        {
          create() {
            batchBCreated = true;
          },
        },
        false,
      );
      r159b2Sm.isProcessing = false;
      (r159b2Sm.processQueue as () => void)();
      expect(seenBatchBInA).toBe(true);
      expect(batchBCreated).toBe(true);
      expect(r159b2Sm._pending).toEqual([]);
      // Verify throwing add() inside processQueue() resets _flushingPending AND clears leaked _start entries
      // so (a) direct add(..., true) still starts immediately and (b) earlier autoStart scenes from the failed batch
      // are NOT spuriously started/restarted by a later unrelated processQueue() (R160-2 P1)
      let afterThrowCreated = false;
      let leakedAutoStartCount = 0;
      r159b2Sm.isProcessing = true;
      (r159b2Sm.add as (k: string, c: unknown, a: boolean) => unknown)(
        'BatchGoodBeforeThrow',
        { create() { leakedAutoStartCount += 1; } },
        true,
      );
      (r159b2Sm.add as (k: string, c: unknown, a: boolean) => unknown)('BatchA', { create() {} }, false); // duplicate throws
      r159b2Sm.isProcessing = false;
      expect(() => (r159b2Sm.processQueue as () => void)()).toThrow(/duplicate key/);
      expect(r159b2Sm._start).toEqual([]);
      expect(leakedAutoStartCount).toBe(0);
      // Flushing a later unrelated non-autoStart pending scene must NOT spuriously start BatchGoodBeforeThrow
      r159b2Sm.isProcessing = true;
      (r159b2Sm.add as (k: string, c: unknown, a: boolean) => unknown)('UnrelatedPending', { create() {} }, false);
      r159b2Sm.isProcessing = false;
      (r159b2Sm.processQueue as () => void)();
      expect(leakedAutoStartCount).toBe(0);
      (r159b2Sm.add as (k: string, c: unknown, a: boolean) => unknown)(
        'DirectAfterThrow',
        { create() { afterThrowCreated = true; } },
        true,
      );
      expect(afterThrowCreated).toBe(true);
      (r159b2Sm.destroy as () => void)();

      // [Audit R148-2 #2/#3/#4 P1] SceneManager re-entrant destroy() inside start()->SHUTDOWN, add()/bootQueue()->sys.init/BOOT, start()->START, and bootScene()/create()
      // #2: start() on running scene where SHUTDOWN re-entrantly calls destroy() must NOT crash on sys.events.emit or pollute status to START (2)
      {
        const s2Events = new TinyEmitter();
        let s2Sm!: Record<string, unknown>;
        s2Sm = new SlimSceneManager({ events: s2Events }, [{ key: 'S2', active: true, create() {} }]);
        s2Events.emit('ready');
        const s2 = (s2Sm.getScene as (k: string) => MockSceneBase)('S2');
        s2.sys.shutdown = () => {
          (s2.sys.settings as Record<string, unknown>).status = 8; // CONST.SHUTDOWN
          (s2Sm.destroy as () => void)();
        };
        s2.sys.destroy = () => {
          (s2.sys.settings as Record<string, unknown>).status = 9; // DESTROYED
          (s2.sys as Record<string, unknown>).events = null;
        };
        s2.sys.start = () => {
          (s2.sys.settings as Record<string, unknown>).status = 2; // START
          (s2.sys.events as { emit: (e: string) => void }).emit('start');
        };
        expect(() => (s2Sm.start as (k: string) => unknown)('S2')).not.toThrow();
        expect((s2.sys.settings as Record<string, unknown>).status).toBe(9);
      }

      // #3: add() where sys.init/BOOT re-entrantly calls destroy() must destroy the unattached newly created scene (no leak!)
      {
        const s3Events = new TinyEmitter();
        let s3Sm!: Record<string, unknown>;
        s3Sm = new SlimSceneManager({ events: s3Events }, [{ key: 'S3Base', active: true, create() {} }]);
        s3Events.emit('ready');
        let leakedDestroyCount = 0;
        const leakedScene = new MockSceneBase({ key: 'S3Leaked' });
        leakedScene.sys.init = () => {
          (leakedScene.sys.settings as Record<string, unknown>).status = 1; // INIT
          (s3Sm.destroy as () => void)();
        };
        leakedScene.sys.destroy = () => {
          leakedDestroyCount += 1;
          (leakedScene.sys.settings as Record<string, unknown>).status = 9; // DESTROYED
        };
        const added = (s3Sm.add as (k: string, c: unknown, a: boolean) => unknown)('S3Leaked', leakedScene, false);
        expect(added).toBeNull();
        expect(leakedDestroyCount).toBe(1);
        expect((leakedScene.sys.settings as Record<string, unknown>).status).toBe(9);
      }

      // #4: start() where START callback re-entrantly calls destroy() must NOT call scene.init() on the destroyed scene
      {
        const s4Events = new TinyEmitter();
        let s4Sm!: Record<string, unknown>;
        let initCalledAfterDestroy = false;
        s4Sm = new SlimSceneManager({ events: s4Events }, [
          { key: 'S4Base', active: true, create() {} },
          {
            key: 'S4Target',
            active: false,
            init() { initCalledAfterDestroy = true; },
            create() {},
          },
        ]);
        s4Events.emit('ready');
        const s4 = (s4Sm.getScene as (k: string) => MockSceneBase)('S4Target');
        s4.sys.start = () => {
          (s4.sys.settings as Record<string, unknown>).status = 2; // START
          (s4Sm.destroy as () => void)();
        };
        s4.sys.destroy = () => {
          (s4.sys.settings as Record<string, unknown>).status = 9; // DESTROYED
          (s4.sys as Record<string, unknown>).game = null;
        };
        expect(() => (s4Sm.start as (k: string) => unknown)('S4Target')).not.toThrow();
        expect(initCalledAfterDestroy).toBe(false);
        expect((s4.sys.settings as Record<string, unknown>).status).toBe(9);
      }

      // #3b: bootQueue() where pending scene's sys.init re-entrantly calls destroy() must destroy the unattached scene (no leak!)
      {
        const bqEvents = new TinyEmitter();
        let bqLeakedDestroy = 0;
        const bqScene = new MockSceneBase({ key: 'BQLeaked' });
        let bqSm!: Record<string, unknown>;
        bqScene.sys.init = () => {
          (bqScene.sys.settings as Record<string, unknown>).status = 1;
          (bqSm.destroy as () => void)();
        };
        bqScene.sys.destroy = () => {
          bqLeakedDestroy += 1;
          (bqScene.sys.settings as Record<string, unknown>).status = 9;
        };
        bqSm = new SlimSceneManager({ events: bqEvents }, [bqScene]);
        bqEvents.emit('ready');
        expect(bqLeakedDestroy).toBe(1);
        expect(bqSm.game).toBeNull();
      }

      // 4.3c: processQueue() -> add() where constructor calls destroy() must NOT call sys.init(null), insert zombie scene, or queue post-destroy adds/starts
      const r43cEvents = new TinyEmitter();
      let r43cSm!: Record<string, unknown>;
      r43cSm = new SlimSceneManager({ events: r43cEvents }, [{ key: 'Live', active: true, create() {} }]);
      r43cEvents.emit('ready');
      r43cSm.isProcessing = true;
      class KillerPending extends MockSceneBase {
        constructor() {
          super({ key: 'KP1' });
          this.sys.init = (g?: unknown) => {
            if (!g) { throw new Error('real-phaser-systems-init-null-game'); }
          };
          (r43cSm.destroy as () => void)();
        }
      }
      (r43cSm.add as (k: string, c: unknown, a: boolean) => unknown)('KP1', KillerPending, true);
      (r43cSm.add as (k: string, c: unknown, a: boolean) => unknown)('KP2', { create() {} }, true);
      r43cSm.isProcessing = false;
      expect(() => (r43cSm.processQueue as () => void)()).not.toThrow();
      expect(r43cSm.game).toBeNull();
      expect(r43cSm.scenes).toEqual([]);
      expect(Object.keys(r43cSm.keys as object)).toEqual([]);
      expect((r43cSm.add as (k: string, c: unknown, a: boolean) => unknown)('AfterDestroy', { create() {} }, true)).toBeNull();
      expect(r43cSm._pending).toEqual([]);
      (r43cSm.start as (k: string, d: unknown) => unknown)('AfterDestroy', { x: 1 });
      expect(Object.keys(r43cSm._data as object)).toEqual([]);

      // 4.4: destroy() re-entrancy (no double destroy / recursion) + throwing scene0.sys.destroy() still destroys scene1, systemScene, detaches READY, resets state (incl. customViewports=0 even after BaseCamera decrement), and rethrows first error
      const r44Events = new TinyEmitter();
      let r44Sm!: Record<string, unknown>;
      r44Sm = new SlimSceneManager({ events: r44Events }, [
        { key: 'D0', active: true, create() {} },
        { key: 'D1', active: true, create() {} },
      ]);
      r44Events.emit('ready');
      r44Sm.customViewports = 1;
      let d0DestroyCount = 0;
      let d1DestroyCount = 0;
      let sysDestroyCount = 0;
      const d0 = (r44Sm.getScene as (k: string) => MockSceneBase)('D0');
      const d1 = (r44Sm.getScene as (k: string) => MockSceneBase)('D1');
      const sysSc = r44Sm.systemScene as MockSceneBase;
      d0.sys.destroy = () => {
        d0DestroyCount += 1;
        // Simulate real BaseCamera.destroy() decrementing sceneManager.customViewports during teardown
        r44Sm.customViewports = Number(r44Sm.customViewports) - 1;
        // Re-entrant destroy() MUST be a no-op (no recursion / double destroy)
        (r44Sm.destroy as () => void)();
        throw new Error('d0-destroy-boom');
      };
      d1.sys.destroy = () => {
        d1DestroyCount += 1;
        throw new Error('d1-secondary-boom');
      };
      sysSc.sys.destroy = () => { sysDestroyCount += 1; };
      expect(() => (r44Sm.destroy as () => void)()).toThrow('d0-destroy-boom');
      expect([d0DestroyCount, d1DestroyCount, sysDestroyCount]).toEqual([1, 1, 1]);
      expect(r44Events.listeners.get('ready')?.length ?? 0).toBe(0);
      expect([r44Sm.game, r44Sm.systemScene, r44Sm.isBooted, r44Sm.isProcessing, r44Sm.customViewports]).toEqual([
        null, null, false, false, 0,
      ]);
      expect(r44Sm.scenes).toEqual([]);
      expect(() => (r44Sm.render as (r: unknown) => void)({})).not.toThrow();
    }

    // 11b. phaser-slim-scale-manager.cjs (using REAL phaser/src/structs/Size.js, real DOM listeners & step())
    const SCALE_CONST = {
      SCALE_MODE: { NONE: 0, WIDTH_CONTROLS_HEIGHT: 1, HEIGHT_CONTROLS_WIDTH: 2, FIT: 3, ENVELOP: 4, RESIZE: 5, EXPAND: 6 },
      CENTER: { NO_CENTER: 0, CENTER_BOTH: 1, CENTER_HORIZONTALLY: 2, CENTER_VERTICALLY: 3 },
      ORIENTATION: { LANDSCAPE: 'landscape-primary', PORTRAIT: 'portrait-primary' },
      ZOOM: { NO_ZOOM: 1, ZOOM_2X: 2, ZOOM_4X: 4, MAX_ZOOM: -1 },
    };
    const RealClamp = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/Clamp.js'));
    const RealSnapFloor = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/snap/SnapFloor.js'));
    const RealSize = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/structs/Size.js'),
      (id) => {
        if (id === '../math/Clamp') return RealClamp;
        if (id === '../utils/Class') return makeExtendingClass;
        if (id === '../math/snap/SnapFloor') return RealSnapFloor;
        if (id === '../math/Vector2') return SlimVector2;
        throw new Error(`Unexpected Size.js require: ${id}`);
      },
    );
    class MockRect {
      x = 0; y = 0; width = 0; height = 0;
      get left() { return this.x; }
      get top() { return this.y; }
    }
    class MockVec2 {
      x: number; y: number;
      constructor(x = 0, y = 0) { this.x = x; this.y = y; }
      set(x: number, y: number) { this.x = x; this.y = y; return this; }
    }
    const winListeners = new Map<string, Set<() => void>>();
    let mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 1280, height: 720 };
    let mockCanvasRectOverride: { x: number; y: number; left: number; top: number; width: number; height: number } | null = {
      x: 10, y: 20, left: 10, top: 20, width: 640, height: 360,
    };
    const mockParentEl = {
      style: {} as Record<string, string>,
      getBoundingClientRect: () => ({ ...mockParentRect }),
    };
    const mockScaleCanvas = {
      width: 1280,
      height: 720,
      style: {} as Record<string, string>,
      getBoundingClientRect: () => {
        if (mockCanvasRectOverride) return { ...mockCanvasRectOverride };
        const w = Number.parseFloat(mockScaleCanvas.style.width || String(mockScaleCanvas.width)) || 0;
        const h = Number.parseFloat(mockScaleCanvas.style.height || String(mockScaleCanvas.height)) || 0;
        return { x: 0, y: 0, left: 0, top: 0, width: w, height: h };
      },
    };
    const mockScaleWindow = {
      innerWidth: 1280,
      innerHeight: 720,
      pageXOffset: 0,
      pageYOffset: 0,
      addEventListener: (ev: string, fn: () => void) => {
        const s = winListeners.get(ev) ?? new Set(); s.add(fn); winListeners.set(ev, s);
      },
      removeEventListener: (ev: string, fn: () => void) => { winListeners.get(ev)?.delete(fn); },
    };
    const scaleMod: { exports: unknown } = { exports: {} };
    const scaleSandbox = createContext({
      module: scaleMod,
      exports: scaleMod.exports,
      window: mockScaleWindow,
      document: { body: {}, documentElement: { clientLeft: 0, clientTop: 0, style: {} } },
      screen: {},
      require: (id: string) => {
        if (id === 'phaser/src/scale/const/index.js') return SCALE_CONST;
        if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
        if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
        if (id === 'phaser/src/scale/events/index.js') return { RESIZE: 'resize', ORIENTATION_CHANGE: 'orientationchange' };
        if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', PRE_STEP: 'prestep', READY: 'ready', DESTROY: 'destroy' };
        if (id === 'phaser/src/dom/GetInnerHeight.js') return () => mockParentRect.height;
        if (id === 'phaser/src/dom/GetTarget.js') return () => mockParentEl;
        if (id === 'phaser/src/dom/GetScreenOrientation.js') return (w: number, h: number) => (w >= h ? 'landscape-primary' : 'portrait-primary');
        if (id === 'phaser/src/utils/NOOP.js') return smNoop;
        if (id === './phaser-slim-geom-rectangle.cjs') return MockRect;
        if (id === 'phaser/src/structs/Size.js') return RealSize;
        if (id === './phaser-slim-vector2.cjs') return MockVec2;
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(scaleSandbox);
        throw new Error(`Unexpected ScaleManager require: ${id}`);
      },
    });
    runInContext(readFileSync(PHASER_SLIM_SCALE_MANAGER, 'utf8'), scaleSandbox);
    const SlimScaleManager = scaleMod.exports as new (game: unknown) => Record<string, unknown>;
    const scaleGameEvents = new TinyEmitter();
    const scaleGame = {
      events: scaleGameEvents,
      canvas: mockScaleCanvas,
      device: { os: { iOS: false }, fullscreen: { available: false, active: false } },
      config: {
        parent: 'app',
        width: 1280,
        height: 720,
        scaleMode: SCALE_CONST.SCALE_MODE.FIT,
        zoom: 1,
        autoRound: true,
        autoCenter: SCALE_CONST.CENTER.NO_CENTER,
        resizeInterval: 500,
        expandParent: false,
        minWidth: 0, minHeight: 0, maxWidth: 0, maxHeight: 0, snapWidth: 0, snapHeight: 0,
      },
    };
    const scaleMgr = new SlimScaleManager(scaleGame);
    const resizeLog: Array<{ dispW: number; dispH: number; prevW: number; prevH: number }> = [];
    (scaleMgr.on as (e: string, fn: (gs: unknown, bs: unknown, ds: { width: number; height: number }, pw: number, ph: number) => void) => void)(
      'resize',
      (_gs, _bs, ds, pw, ph) => { resizeLog.push({ dispW: ds.width, dispH: ds.height, prevW: pw, prevH: ph }); },
    );
    (scaleMgr.preBoot as () => void)();
    scaleGameEvents.emit('boot');
    expect([scaleMgr.width, scaleMgr.height, scaleMgr.isFullscreen, scaleMgr.isLandscape, scaleMgr.isGameLandscape]).toEqual([1280, 720, false, true, true]);
    expect(resizeLog).toHaveLength(1);
    expect([mockScaleCanvas.style.width, mockScaleCanvas.style.height]).toEqual(['1280px', '720px']);
    expect((scaleMgr.transformX as (x: number) => number)(110)).toBe(200);
    expect((scaleMgr.transformY as (y: number) => number)(120)).toBe(200);
    (scaleMgr.setGameSize as (w: number, h: number) => void)(1600.9, 900.7);
    expect([scaleMgr.width, scaleMgr.height, mockScaleCanvas.width, mockScaleCanvas.height]).toEqual([1600, 900, 1600, 900]);
    expect(resizeLog).toHaveLength(2);
    expect([resizeLog[1]!.prevW, resizeLog[1]!.prevH]).toEqual([1280, 720]);
    expect(winListeners.get('resize')?.size).toBe(1);
    // [Audit R99 P1 #1 & #3] Mobile portrait -> landscape orientationChange MUST update parentSize BEFORE refresh() so canvas is NOT wedged at portrait size!
    mockCanvasRectOverride = null;
    mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 390, height: 844 };
    const rotGameEvents = new TinyEmitter();
    const rotCanvas = {
      width: 1280,
      height: 720,
      style: {} as Record<string, string>,
      getBoundingClientRect: () => ({
        x: 0, y: 0, left: 0, top: 0,
        width: Number.parseFloat(rotCanvas.style.width || '0') || 0,
        height: Number.parseFloat(rotCanvas.style.height || '0') || 0,
      }),
    };
    const rotMgr = new SlimScaleManager({
      ...scaleGame,
      events: rotGameEvents,
      canvas: rotCanvas,
    });
    const rotResizes: Array<[number, number]> = [];
    (rotMgr.on as (e: string, fn: (gs: unknown, bs: unknown, ds: { width: number; height: number }) => void) => void)(
      'resize',
      (_gs, _bs, ds) => rotResizes.push([Math.floor(ds.width), Math.floor(ds.height)]),
    );
    (rotMgr.preBoot as () => void)();
    rotGameEvents.emit('boot');
    expect([rotCanvas.style.width, rotCanvas.style.height]).toEqual(['390px', '219px']);
    // Rotate device to landscape 844x390 and fire orientationchange + step()
    mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 844, height: 390 };
    for (const cb of [...(winListeners.get('orientationchange') ?? [])]) cb();
    (rotMgr.step as (t: number, d: number) => void)(16, 16);
    expect([rotCanvas.style.width, rotCanvas.style.height]).toEqual(['693px', '390px']);
    expect(rotResizes[rotResizes.length - 1]).toEqual([693, 390]);
    // Window resize callback + step() also updates canvas cleanly
    mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 1000, height: 600 };
    for (const cb of [...(winListeners.get('resize') ?? [])]) cb();
    (rotMgr.step as (t: number, d: number) => void)(32, 16);
    expect([rotCanvas.style.width, rotCanvas.style.height]).toEqual(['1000px', '562px']);
    // [Audit R104 P1 #3] Scrolled host page (pageYOffset=80) & DOMRect without .x/.y MUST NOT cause infinite step() refresh/RESIZE storm
    mockScaleWindow.pageYOffset = 80;
    const prevCanvasRectFn = rotCanvas.getBoundingClientRect;
    rotCanvas.getBoundingClientRect = () => ({
      left: 0,
      top: 12,
      width: Number.parseFloat(rotCanvas.style.width || '0') || 0,
      height: Number.parseFloat(rotCanvas.style.height || '0') || 0,
    } as never);
    (rotMgr.refresh as () => unknown)();
    const resizeCountAfterScrollSync = rotResizes.length;
    (rotMgr.step as (t: number, d: number) => void)(600, 600);
    (rotMgr.step as (t: number, d: number) => void)(1200, 600);
    (rotMgr.step as (t: number, d: number) => void)(1800, 600);
    expect(rotResizes.length).toBe(resizeCountAfterScrollSync);
    rotCanvas.getBoundingClientRect = prevCanvasRectFn;
    mockScaleWindow.pageYOffset = 0;
    // [Audit R104 P2 #5 & R105 P2] setGameSize MUST ignore non-finite, non-positive, and post-autoRound sub-pixel-to-0 dimensions
    const styleBeforeBadSize = [rotCanvas.style.width, rotCanvas.style.height];
    for (const [bw, bh] of [
      [0, 0], [540, 0], [Number.NaN, 720], [-10, 720], [Number.POSITIVE_INFINITY, 720],
      [0.5, 0.5], [540, 0.5], [0.5, 720],
    ] as const) {
      (rotMgr.setGameSize as (w: number, h: number) => unknown)(bw, bh);
    }
    expect([rotCanvas.style.width, rotCanvas.style.height]).toEqual(styleBeforeBadSize);
    expect(Number.isFinite((rotMgr.displaySize as { aspectRatio: number }).aspectRatio)).toBe(true);
    // [Audit R99 P2 #5] Zero-size canvas rect MUST NOT produce Infinity/NaN displayScale
    mockCanvasRectOverride = { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0 };
    mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 1280, height: 720 };
    (scaleMgr.refresh as () => unknown)();
    expect(Number.isFinite((scaleMgr.displayScale as MockVec2).x)).toBe(true);
    expect(Number.isFinite((scaleMgr.displayScale as MockVec2).y)).toBe(true);
    mockCanvasRectOverride = { x: 10, y: 20, left: 10, top: 20, width: 640, height: 360 };
    rotGameEvents.emit('destroy');
    // [Audit R104 P2 #5] Trailing DOM pointer transformX/transformY after ScaleManager.destroy() MUST NOT crash
    expect((rotMgr.transformX as (x: number) => number)(100)).toBe(0);
    expect((rotMgr.transformY as (y: number) => number)(100)).toBe(0);
    // [Audit R99 P1 #2] Pre-boot destroy() MUST detach BOOT listener and NEVER crash if BOOT fires afterward
    const preDestroyScaleEvents = new TinyEmitter();
    const preDestroyScale = new SlimScaleManager({ ...scaleGame, events: preDestroyScaleEvents });
    (preDestroyScale.preBoot as () => void)();
    (preDestroyScale.destroy as () => void)();
    expect(preDestroyScaleEvents.listeners.get('boot')?.length ?? 0).toBe(0);
    expect(() => preDestroyScaleEvents.emit('boot')).not.toThrow();
    // [Audit R99 P2 #5] Headless (canvas === null) ScaleManager MUST NOT throw on boot/setGameSize/resize/refresh
    const headlessScaleEvents = new TinyEmitter();
    const headlessScale = new SlimScaleManager({ ...scaleGame, events: headlessScaleEvents, canvas: null });
    (headlessScale.preBoot as () => void)();
    expect(() => headlessScaleEvents.emit('boot')).not.toThrow();
    expect(() => (headlessScale.setGameSize as (w: number, h: number) => unknown)(800, 600)).not.toThrow();
    expect(() => (headlessScale.resize as (w: number, h: number) => unknown)(640, 480)).not.toThrow();
    expect(() => (headlessScale.refresh as () => unknown)()).not.toThrow();
    headlessScaleEvents.emit('destroy');
    // [Audit R99 P1 #3] Exercise NONE/setZoom, RESIZE, autoCenter, setSnap, percentage width, and MAX_ZOOM fail-loud
    const noneScaleEvents = new TinyEmitter();
    const noneCanvas = { width: 400, height: 300, style: {} as Record<string, string>, getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600 }) };
    const noneScale = new SlimScaleManager({
      ...scaleGame,
      events: noneScaleEvents,
      canvas: noneCanvas,
      config: { ...scaleGame.config, width: '50%', height: 300, scaleMode: SCALE_CONST.SCALE_MODE.NONE, autoCenter: SCALE_CONST.CENTER.CENTER_BOTH },
    });
    (noneScale.preBoot as () => void)();
    noneScaleEvents.emit('boot');
    expect(noneScale.width).toBe(640);
    (noneScale.setZoom as (z: number) => unknown)(2);
    expect([noneCanvas.style.width, noneCanvas.style.height]).toEqual(['1280px', '600px']);
    expect(noneCanvas.style.marginLeft).toBeDefined();
    (noneScale.setSnap as (w: number, h?: number) => unknown)(16, 16);
    noneScaleEvents.emit('destroy');
    const resizeModeEvents = new TinyEmitter();
    const resizeModeCanvas = { width: 100, height: 100, style: {} as Record<string, string>, getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 1280, height: 720 }) };
    const resizeModeMgr = new SlimScaleManager({
      ...scaleGame,
      events: resizeModeEvents,
      canvas: resizeModeCanvas,
      config: { ...scaleGame.config, scaleMode: SCALE_CONST.SCALE_MODE.RESIZE },
    });
    (resizeModeMgr.preBoot as () => void)();
    resizeModeEvents.emit('boot');
    expect([resizeModeCanvas.width, resizeModeCanvas.height]).toEqual([1280, 720]);
    resizeModeEvents.emit('destroy');
    const maxZoomScale = new SlimScaleManager({
      ...scaleGame,
      events: new TinyEmitter(),
      config: { ...scaleGame.config, zoom: SCALE_CONST.ZOOM.MAX_ZOOM },
    });
    expect(() => (maxZoomScale.preBoot as () => void)()).toThrow(/Scale\.ScaleManager\.getMaxZoom[\s\S]*ASHTIDE_PHASER_MODE=full/);
    for (const prunedScaleMethod of [
      'lockOrientation', 'setMaxZoom', 'getMaxZoom', 'startFullscreen', 'fullscreenSuccessHandler',
      'fullscreenErrorHandler', 'getFullscreenTarget', 'removeFullscreenTarget', 'stopFullscreen',
      'leaveFullScreenSuccessHandler', 'toggleFullscreen', 'onFullScreenChange', 'onFullScreenError', 'getViewPort',
    ]) {
      expect(() => (scaleMgr[prunedScaleMethod] as () => void)()).toThrow(
        new RegExp(`Scale\\.ScaleManager\\.${prunedScaleMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    const expandScaleMgr = new SlimScaleManager({
      ...scaleGame,
      events: new TinyEmitter(),
      config: { ...scaleGame.config, scaleMode: SCALE_CONST.SCALE_MODE.EXPAND },
    });
    expect(() => (expandScaleMgr.preBoot as () => void)()).toThrow(/Scale\.ScaleManager\.EXPAND/);
    scaleGameEvents.emit('destroy');
    expect(() => (scaleMgr.destroy as () => void)()).not.toThrow();
    expect(winListeners.get('resize')?.size).toBe(0);

    // [Audit R149-1 & R163-2] ScaleManager boot idempotency, re-entrant destroy in RESIZE/ORIENTATION_CHANGE,
    // startListeners double-attach guard, post-destroy startListeners guard, and exact _orientationTarget teardown
    {
      // R149-1a: Re-entrant destroy() inside ScaleEvents.RESIZE during boot() (FIT & NONE) MUST NOT leak game.events or DOM listeners
      for (const mode of [SCALE_CONST.SCALE_MODE.FIT, SCALE_CONST.SCALE_MODE.NONE] as const) {
        const reBootEvents = new TinyEmitter();
        const reBootMgr = new SlimScaleManager({
          ...scaleGame,
          events: reBootEvents,
          config: { ...scaleGame.config, scaleMode: mode },
        });
        const resizeBefore = winListeners.get('resize')?.size ?? 0;
        const oriBefore = winListeners.get('orientationchange')?.size ?? 0;
        let reResizeCount = 0;
        (reBootMgr.on as (e: string, fn: () => void) => void)('resize', () => {
          reResizeCount += 1;
          (reBootMgr.destroy as () => void)();
        });
        (reBootMgr.preBoot as () => void)();
        expect(() => reBootEvents.emit('boot')).not.toThrow();
        expect(reResizeCount).toBe(1);
        expect(reBootMgr.game).toBeNull();
        expect(reBootMgr._booted).toBe(false);
        expect(reBootEvents.listeners.get('prestep')?.length ?? 0).toBe(0);
        expect(reBootEvents.listeners.get('ready')?.length ?? 0).toBe(0);
        expect(reBootEvents.listeners.get('destroy')?.length ?? 0).toBe(0);
        expect(winListeners.get('resize')?.size ?? 0).toBe(resizeBefore);
        expect(winListeners.get('orientationchange')?.size ?? 0).toBe(oriBefore);
        // Post-destroy startListeners() MUST be a no-op
        (reBootMgr.startListeners as () => void)();
        expect(winListeners.get('resize')?.size ?? 0).toBe(resizeBefore);
        expect(winListeners.get('orientationchange')?.size ?? 0).toBe(oriBefore);
      }

      // R149-1b: Duplicate boot() and duplicate startListeners() MUST NOT leak game.events or DOM listeners; stopListeners() skips NOOP & resets
      const dupEvents = new TinyEmitter();
      const dupMgr = new SlimScaleManager({ ...scaleGame, events: dupEvents });
      (dupMgr.preBoot as () => void)();
      (dupMgr.boot as () => void)();
      (dupMgr.boot as () => void)();
      expect(dupEvents.listeners.get('prestep')?.length ?? 0).toBe(1);
      expect(dupEvents.listeners.get('ready')?.length ?? 0).toBe(1);
      expect(dupEvents.listeners.get('destroy')?.length ?? 0).toBe(1);
      expect(winListeners.get('resize')?.size ?? 0).toBe(1);
      expect(winListeners.get('orientationchange')?.size ?? 0).toBe(1);
      (dupMgr.startListeners as () => void)();
      expect(winListeners.get('resize')?.size ?? 0).toBe(1);
      expect(winListeners.get('orientationchange')?.size ?? 0).toBe(1);
      (dupMgr.stopListeners as () => void)();
      expect((dupMgr.domlisteners as Record<string, unknown>).orientationChange).toBe(smNoop);
      expect((dupMgr.domlisteners as Record<string, unknown>).windowResize).toBe(smNoop);
      expect(dupMgr._orientationTarget).toBeNull();
      expect(winListeners.get('resize')?.size ?? 0).toBe(0);
      expect(winListeners.get('orientationchange')?.size ?? 0).toBe(0);
      (dupMgr.destroy as () => void)();
      expect(dupMgr._booted).toBe(false);

      // R149-1c: Recorded _orientationTarget detaches from exact screen.orientation even if screen.orientation swaps,
      // and falls back to window when screen.orientation lacks removeEventListener
      const oriAListeners = new Set<() => void>();
      let oriARemoves = 0;
      const oriA = {
        addEventListener: (_ev: string, fn: () => void) => { oriAListeners.add(fn); },
        removeEventListener: (_ev: string, fn: () => void) => { oriARemoves += 1; oriAListeners.delete(fn); },
      };
      let oriBRemoves = 0;
      const oriB = {
        addEventListener: () => undefined,
        removeEventListener: () => { oriBRemoves += 1; },
      };
      const oriWinMap = new Map<string, Set<() => void>>();
      let oriWinRemoves = 0;
      const oriWin = {
        innerWidth: 1280,
        innerHeight: 720,
        pageXOffset: 0,
        pageYOffset: 0,
        addEventListener: (ev: string, fn: () => void) => {
          const s = oriWinMap.get(ev) ?? new Set(); s.add(fn); oriWinMap.set(ev, s);
        },
        removeEventListener: (ev: string, fn: () => void) => {
          oriWinRemoves += 1;
          oriWinMap.get(ev)?.delete(fn);
        },
      };
      const dynScreen: { orientation?: unknown } = { orientation: oriA };
      const oriScaleMod: { exports: unknown } = { exports: {} };
      const oriScaleSandbox = createContext({
        module: oriScaleMod,
        exports: oriScaleMod.exports,
        window: oriWin,
        document: { body: {}, documentElement: { clientLeft: 0, clientTop: 0, style: {} } },
        screen: dynScreen,
        require: (id: string) => {
          if (id === 'phaser/src/scale/const/index.js') return SCALE_CONST;
          if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
          if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
          if (id === 'phaser/src/scale/events/index.js') return { RESIZE: 'resize', ORIENTATION_CHANGE: 'orientationchange' };
          if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', PRE_STEP: 'prestep', READY: 'ready', DESTROY: 'destroy' };
          if (id === 'phaser/src/dom/GetInnerHeight.js') return () => mockParentRect.height;
          if (id === 'phaser/src/dom/GetTarget.js') return () => mockParentEl;
          if (id === 'phaser/src/dom/GetScreenOrientation.js') return (w: number, h: number) => (w >= h ? 'landscape-primary' : 'portrait-primary');
          if (id === 'phaser/src/utils/NOOP.js') return smNoop;
          if (id === './phaser-slim-geom-rectangle.cjs') return MockRect;
          if (id === 'phaser/src/structs/Size.js') return RealSize;
          if (id === './phaser-slim-vector2.cjs') return MockVec2;
          if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(oriScaleSandbox);
          throw new Error(`Unexpected ori ScaleManager require: ${id}`);
        },
      });
      runInContext(readFileSync(PHASER_SLIM_SCALE_MANAGER, 'utf8'), oriScaleSandbox);
      const OriSlimScaleManager = oriScaleMod.exports as new (game: unknown) => Record<string, unknown>;
      const oriMgr1 = new OriSlimScaleManager({ ...scaleGame, events: new TinyEmitter() });
      // Calling stopListeners() before startListeners() MUST NOT call removeEventListener with NOOP
      (oriMgr1.stopListeners as () => void)();
      expect([oriARemoves, oriWinRemoves]).toEqual([0, 0]);
      (oriMgr1.startListeners as () => void)();
      expect(oriMgr1._orientationTarget).toBe(oriA);
      expect(oriAListeners.size).toBe(1);
      expect(oriWinMap.get('orientationchange')?.size ?? 0).toBe(0);
      // Swap screen.orientation BEFORE stopListeners(): must still detach from exact recorded oriA!
      dynScreen.orientation = oriB;
      (oriMgr1.stopListeners as () => void)();
      expect(oriAListeners.size).toBe(0);
      expect([oriARemoves, oriBRemoves]).toEqual([1, 0]);
      expect(oriMgr1._orientationTarget).toBeNull();
      // Second stopListeners() MUST NOT issue spurious NOOP removals
      const winRemovesAfterStop = oriWinRemoves;
      (oriMgr1.stopListeners as () => void)();
      expect([oriARemoves, oriWinRemoves]).toEqual([1, winRemovesAfterStop]);
      (oriMgr1.destroy as () => void)();

      // Partial screen.orientation (addEventListener without removeEventListener) MUST fall back to window
      let partialAddCalls = 0;
      dynScreen.orientation = { addEventListener: () => { partialAddCalls += 1; } };
      const oriMgr2 = new OriSlimScaleManager({ ...scaleGame, events: new TinyEmitter() });
      (oriMgr2.startListeners as () => void)();
      expect(partialAddCalls).toBe(0);
      expect(oriMgr2._orientationTarget).toBe(oriWin);
      expect(oriWinMap.get('orientationchange')?.size ?? 0).toBe(1);
      (oriMgr2.destroy as () => void)();
      expect(oriWinMap.get('orientationchange')?.size ?? 0).toBe(0);
      expect(oriWinMap.get('resize')?.size ?? 0).toBe(0);

      // R163-2: Re-entrant destroy() inside ORIENTATION_CHANGE during refresh() MUST NOT crash on null canvasBounds or emit RESIZE
      const oriDestroyEvents = new TinyEmitter();
      const oriDestroyCanvas = {
        width: 1280,
        height: 720,
        style: {} as Record<string, string>,
        getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 390, height: 844 }),
      };
      mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 1280, height: 720 };
      const oriDestroyMgr = new SlimScaleManager({
        ...scaleGame,
        events: oriDestroyEvents,
        canvas: oriDestroyCanvas,
        config: { ...scaleGame.config, scaleMode: SCALE_CONST.SCALE_MODE.RESIZE },
      });
      (oriDestroyMgr.preBoot as () => void)();
      oriDestroyEvents.emit('boot');
      let oriChangeCalls = 0;
      let resizeAfterOriChange = 0;
      (oriDestroyMgr.on as (e: string, fn: () => void) => void)('orientationchange', () => {
        oriChangeCalls += 1;
        (oriDestroyMgr.destroy as () => void)();
      });
      (oriDestroyMgr.on as (e: string, fn: () => void) => void)('resize', () => {
        resizeAfterOriChange += 1;
      });
      mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 390, height: 844 };
      expect(() => {
        for (const cb of [...(winListeners.get('orientationchange') ?? [])]) cb();
      }).not.toThrow();
      expect(oriChangeCalls).toBe(1);
      expect(resizeAfterOriChange).toBe(0);
      expect(oriDestroyMgr.game).toBeNull();
      expect(oriDestroyMgr.canvasBounds).toBeNull();
      expect(winListeners.get('resize')?.size ?? 0).toBe(0);
      expect(winListeners.get('orientationchange')?.size ?? 0).toBe(0);
      mockParentRect = { x: 0, y: 0, left: 0, top: 0, width: 1280, height: 720 };

      // R170-E #2: ScaleManager.boot() throwing on EXPAND or inside RESIZE listener MUST NOT wedge _booted = true
      const expandEvents = new TinyEmitter();
      const expandMgr = new SlimScaleManager({
        ...scaleGame,
        events: expandEvents,
        config: { ...scaleGame.config, scaleMode: SCALE_CONST.SCALE_MODE.NONE },
      });
      (expandMgr.preBoot as () => void)();
      expandMgr.scaleMode = SCALE_CONST.SCALE_MODE.EXPAND;
      expect(() => (expandMgr.boot as () => void)()).toThrow(/Scale\.ScaleManager\.EXPAND/);
      expect(expandMgr._booted).toBe(false);
      // Fixing scaleMode and retrying boot() MUST succeed and attach runtime/DOM listeners
      expandMgr.scaleMode = SCALE_CONST.SCALE_MODE.NONE;
      expect(() => (expandMgr.boot as () => void)()).not.toThrow();
      expect(expandMgr._booted).toBe(true);
      expect(expandEvents.listeners.get('prestep')?.length ?? 0).toBe(1);
      (expandMgr.destroy as () => void)();

      const resizeThrowEvents = new TinyEmitter();
      const resizeThrowMgr = new SlimScaleManager({
        ...scaleGame,
        events: resizeThrowEvents,
        config: { ...scaleGame.config, scaleMode: SCALE_CONST.SCALE_MODE.NONE },
      });
      (resizeThrowMgr.preBoot as () => void)();
      let throwOnce = true;
      (resizeThrowMgr.on as (e: string, fn: () => void) => void)('resize', () => {
        if (throwOnce) {
          throwOnce = false;
          throw new Error('scale-boot-resize-boom');
        }
      });
      expect(() => (resizeThrowMgr.boot as () => void)()).toThrow('scale-boot-resize-boom');
      expect(resizeThrowMgr._booted).toBe(false);
      expect(resizeThrowEvents.listeners.get('prestep')?.length ?? 0).toBe(0);
      expect(() => (resizeThrowMgr.boot as () => void)()).not.toThrow();
      expect(resizeThrowMgr._booted).toBe(true);
      expect(resizeThrowEvents.listeners.get('prestep')?.length ?? 0).toBe(1);
      (resizeThrowMgr.destroy as () => void)();
    }

    // 11c. phaser-slim-camera-manager.cjs
    const camMgrRegistered: Array<[string, unknown, string]> = [];
    let createdCamCount = 0;
    let destroyedCamCount = 0;
    class MockSlimCamera {
      _x: number; _y: number; _width: number; _height: number;
      id = 0; name = ''; visible = true; alpha = 1; preRendered = 0; updated = 0;
      constructor(x: number, y: number, w: number, h: number) {
        this._x = x; this._y = y; this._width = w; this._height = h;
        createdCamCount += 1;
      }
      setName(n: string) { this.name = n; return this; }
      setScene() { return this; }
      setRoundPixels() { return this; }
      setSize(w: number, h: number) { this._width = w; this._height = h; return this; }
      preRender() { this.preRendered += 1; }
      update() { this.updated += 1; }
      destroy() { destroyedCamCount += 1; }
    }
    const SlimCameraManager = runCjsStub(PHASER_SLIM_CAMERA_MANAGER, (id) => {
      if (id === './phaser-slim-camera.cjs') return MockSlimCamera;
      if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
      if (id === 'phaser/src/plugins/PluginCache.js') {
        return { register: (k: string, fn: unknown, m: string) => camMgrRegistered.push([k, fn, m]) };
      }
      if (id === 'phaser/src/scale/events/index.js') return { RESIZE: 'resize' };
      if (id === 'phaser/src/scene/events/index.js') return { BOOT: 'boot', START: 'start', UPDATE: 'update', SHUTDOWN: 'shutdown', DESTROY: 'destroy' };
      throw new Error(`Unexpected CameraManager require: ${id}`);
    }) as new (scene: unknown) => Record<string, unknown>;
    expect(camMgrRegistered).toHaveLength(1);
    expect(camMgrRegistered[0]?.[0]).toBe('CameraManager');
    expect(camMgrRegistered[0]?.[2]).toBe('cameras');

    const cmSceneEvents = new TinyEmitter();
    const cmScaleEvents = new TinyEmitter();
    const cmScene = {
      sys: {
        settings: { cameras: null },
        events: cmSceneEvents,
        scale: { width: 1280, height: 720 },
        game: { config: { roundPixels: false }, scale: cmScaleEvents },
      },
    };
    const camMgr = new SlimCameraManager(cmScene);
    cmSceneEvents.emit('boot');
    cmSceneEvents.emit('start');
    expect(createdCamCount).toBe(2); // main + default
    expect((camMgr.getTotal as (v?: boolean) => number)(true)).toBe(1);
    expect((camMgr.getNextID as () => number)()).toBe(2);
    const renderedBatches: unknown[][] = [];
    (camMgr.render as (r: unknown, dl: unknown) => void)(
      { render: (_s: unknown, children: unknown[]) => renderedBatches.push(children) },
      { getChildren: () => [{ id: 'a', willRender: () => true }, { id: 'b', willRender: () => false }] },
    );
    expect(renderedBatches).toHaveLength(1);
    expect(renderedBatches[0]).toHaveLength(1);
    cmScaleEvents.emit('resize', {}, { width: 1600, height: 900 }, {}, 1280, 720);
    expect(((camMgr.main as MockSlimCamera)._width)).toBe(1600);
    // [Audit R99 P2 #7] Custom-viewport camera is NOT overwritten by onResize; SHUTDOWN->START rebuilds main; settings.cameras fails loudly
    const customCam = (camMgr.add as (x: number, y: number, w: number, h: number) => MockSlimCamera)(10, 0, 1600, 900);
    cmScaleEvents.emit('resize', {}, { width: 1920, height: 1080 }, {}, 1600, 900);
    expect((camMgr.main as MockSlimCamera)._width).toBe(1920);
    expect(customCam._width).toBe(1600);
    cmSceneEvents.emit('shutdown');
    expect(camMgr.main).toBeUndefined();
    cmSceneEvents.emit('start');
    expect(camMgr.main).toBeDefined();
    cmSceneEvents.emit('update', 16, 16);
    expect(((camMgr.main as MockSlimCamera).updated)).toBe(1);
    for (const prunedCmMethod of ['addExisting', 'fromJSON', 'getCamera', 'getCamerasBelowPointer', 'remove', 'resetAll']) {
      expect(() => (camMgr[prunedCmMethod] as () => void)()).toThrow(
        new RegExp(`Cameras\\.Scene2D\\.CameraManager\\.${prunedCmMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    // [Audit R99 P1 #2] Pre-boot destroy() MUST detach BOOT listener and NOT crash if BOOT fires afterward
    const preCamEvents = new TinyEmitter();
    const preCamMgr = new SlimCameraManager({
      sys: { ...cmScene.sys, events: preCamEvents },
    });
    (preCamMgr.destroy as () => void)();
    expect(preCamEvents.listeners.get('boot')?.length ?? 0).toBe(0);
    expect(() => preCamEvents.emit('boot')).not.toThrow();
    // JSON camera config triggers fail-loud fromJSON
    const jsonCamEvents = new TinyEmitter();
    new SlimCameraManager({
      sys: { ...cmScene.sys, settings: { cameras: [{ name: 'mini' }] }, events: jsonCamEvents },
    });
    expect(() => jsonCamEvents.emit('boot')).toThrow(/Cameras\.Scene2D\.CameraManager\.fromJSON/);
    cmSceneEvents.emit('destroy');
    expect(() => (camMgr.destroy as () => void)()).not.toThrow();

    // [Audit R156 1.1..1.3] CameraManager re-entrant destroy, teardown exception isolation (incl. ScaleEvents.RESIZE), and destroyed start() guard
    {
      // 1.1: Re-entrant cameras.destroy() from main camera destroy() MUST NOT crash on this.systems.events
      const r11Events = new TinyEmitter();
      const r11Scale = new TinyEmitter();
      const r11Mgr = new SlimCameraManager({
        sys: { settings: { cameras: null }, events: r11Events, scale: { width: 800, height: 600 }, game: { config: { roundPixels: false }, scale: r11Scale } },
      });
      r11Events.emit('boot');
      r11Events.emit('start');
      let r11DefaultDestroyed = 0;
      (r11Mgr.main as MockSlimCamera).destroy = () => {
        (r11Mgr.destroy as () => void)();
      };
      (r11Mgr.default as MockSlimCamera).destroy = () => { r11DefaultDestroyed += 1; };
      expect(() => (r11Mgr.destroy as () => void)()).not.toThrow();
      expect(r11DefaultDestroyed).toBe(1);
      expect([r11Mgr.scene, r11Mgr.systems, r11Mgr.default]).toEqual([null, null, null]);
      expect(r11Scale.listeners.get('resize')?.length ?? 0).toBe(0);
      expect(r11Events.listeners.get('update')?.length ?? 0).toBe(0);
      expect(r11Events.listeners.get('destroy')?.length ?? 0).toBe(0);

      // 1.2: Throwing camera[0].destroy() during shutdown() & destroy() still destroys camera[1] + default, detaches ScaleEvents.RESIZE & SceneEvents, and rethrows first error
      const r12Events = new TinyEmitter();
      const r12Scale = new TinyEmitter();
      const r12Mgr = new SlimCameraManager({
        sys: { settings: { cameras: null }, events: r12Events, scale: { width: 800, height: 600 }, game: { config: { roundPixels: false }, scale: r12Scale } },
      });
      r12Events.emit('boot');
      r12Events.emit('start');
      const secondCam = (r12Mgr.add as (x: number, y: number, w: number, h: number) => MockSlimCamera)(0, 0, 100, 100);
      let secondCamDestroyed = 0;
      let r12DefaultDestroyed = 0;
      (r12Mgr.main as MockSlimCamera).destroy = () => { throw new Error('cam0-boom'); };
      secondCam.destroy = () => { secondCamDestroyed += 1; throw new Error('cam1-secondary'); };
      (r12Mgr.default as MockSlimCamera).destroy = () => { r12DefaultDestroyed += 1; };
      expect(() => (r12Mgr.destroy as () => void)()).toThrow('cam0-boom');
      expect([secondCamDestroyed, r12DefaultDestroyed]).toEqual([1, 1]);
      expect(r12Scale.listeners.get('resize')?.length ?? 0).toBe(0);
      expect(r12Events.listeners.get('update')?.length ?? 0).toBe(0);
      expect(r12Events.listeners.get('shutdown')?.length ?? 0).toBe(0);
      expect(r12Events.listeners.get('start')?.length ?? 0).toBe(0);
      expect([r12Mgr.scene, r12Mgr.systems, r12Mgr.default]).toEqual([null, null, null]);

      // 1.3: Snapshotted SceneEvents.START listener calling destroy() ahead of CameraManager.start() must NOT crash
      const r13Events = new TinyEmitter();
      const r13Scale = new TinyEmitter();
      let r13Mgr!: Record<string, unknown>;
      r13Events.on('start', () => { (r13Mgr.destroy as () => void)(); });
      r13Mgr = new SlimCameraManager({
        sys: { settings: { cameras: null }, events: r13Events, scale: { width: 800, height: 600 }, game: { config: { roundPixels: false }, scale: r13Scale } },
      });
      expect(() => r13Events.emit('start')).not.toThrow();
      expect(r13Events.listeners.get('update')?.length ?? 0).toBe(0);
      expect(r13Events.listeners.get('shutdown')?.length ?? 0).toBe(0);
    }

    // 12. Execute Round-4G slim modules (BaseCamera, TextureManager) in VM
    // 12a. phaser-slim-base-camera.cjs
    const RealPhaserClass = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
    const RealDegToRad = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/DegToRad.js'),
      (id) => {
        if (id === './const') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/const.js'));
        throw new Error(`Unexpected DegToRad require: ${id}`);
      },
    );
    const RealAlphaSingle = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/AlphaSingle.js'),
      (id) => {
        if (id === '../../math/Clamp') return runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/Clamp.js'));
        throw new Error(`Unexpected AlphaSingle require: ${id}`);
      },
    );
    const RealVisible = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Visible.js'),
    );
    let bcMatrixDestroyed = 0;
    class MockBaseCamMatrix {
      matrix = [1, 0, 0, 1, 0, 0];
      destroy() { bcMatrixDestroyed += 1; }
    }
    const SlimBaseCamera = runCjsStub(PHASER_SLIM_BASE_CAMERA, (id) => {
      if (id === 'phaser/src/utils/Class.js') return RealPhaserClass;
      if (id === './phaser-slim-components-index.cjs') return { AlphaSingle: RealAlphaSingle, Visible: RealVisible };
      if (id === 'phaser/src/math/DegToRad.js') return RealDegToRad;
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/cameras/2d/events/index.js') return { DESTROY: 'cameradestroy' };
      if (id === './phaser-slim-geom-rectangle.cjs') return MockRect;
      if (id === 'phaser/src/gameobjects/components/TransformMatrix.js') return MockBaseCamMatrix;
      if (id === './phaser-slim-value-to-color.cjs') {
        return (v: unknown) => ({ alpha: v === 'rgba(0,0,0,0)' ? 0 : 255, rgba: String(v) });
      }
      if (id === './phaser-slim-vector2.cjs') return MockVec2;
      throw new Error(`Unexpected BaseCamera require: ${id}`);
    }) as new (x?: number, y?: number, w?: number, h?: number) => Record<string, unknown>;

    const baseCam = new SlimBaseCamera(0, 0, 800, 600);
    expect([baseCam.x, baseCam.y, baseCam.width, baseCam.height]).toEqual([0, 0, 800, 600]);
    expect([baseCam.centerX, baseCam.centerY, baseCam.displayWidth, baseCam.displayHeight]).toEqual([400, 300, 800, 600]);
    expect([baseCam.transparent, baseCam.visible, baseCam.alpha, baseCam.isSceneCamera]).toEqual([true, true, 1, true]);
    expect((baseCam.setAlpha as (a: number) => unknown)(0.5)).toBe(baseCam);
    expect(baseCam.alpha).toBe(0.5);
    expect((baseCam.setVisible as (v: boolean) => unknown)(false)).toBe(baseCam);
    expect(baseCam.visible).toBe(false);
    (baseCam.addToRenderList as (c: unknown) => void)({ tag: 'go1' });
    expect(baseCam.renderList).toHaveLength(1);
    (baseCam.setOrigin as (x?: number, y?: number) => unknown)();
    expect([baseCam.originX, baseCam.originY]).toEqual([0.5, 0.5]);
    (baseCam.setOrigin as (x: number, y?: number) => unknown)(0.25);
    expect([baseCam.originX, baseCam.originY]).toEqual([0.25, 0.25]);
    (baseCam.setAngle as (d: number) => unknown)(90);
    expect(baseCam.rotation as number).toBeCloseTo(Math.PI / 2, 6);
    (baseCam.setRotation as (r?: number) => unknown)(0);
    expect(baseCam.rotation).toBe(0);
    (baseCam.setBackgroundColor as (c?: string) => unknown)('#112233');
    expect(baseCam.transparent).toBe(false);
    (baseCam.setBackgroundColor as (c?: string) => unknown)();
    expect(baseCam.transparent).toBe(true);
    (baseCam.setName as (n: string) => unknown)('main');
    (baseCam.setRoundPixels as (v: boolean) => unknown)(true);
    (baseCam.setScroll as (x: number, y?: number) => unknown)(100, 50);
    (baseCam.setZoom as (x?: number, y?: number) => unknown)(2, 4);
    expect([baseCam.name, baseCam.roundPixels, baseCam.scrollX, baseCam.scrollY, baseCam.zoom, baseCam.displayWidth, baseCam.displayHeight]).toEqual([
      'main', true, 100, 50, 3, 400, 150,
    ]);
    // Zero zoom clamps to 0.001 matching stock Phaser
    (baseCam.setZoom as (x: number, y: number) => unknown)(0, 0);
    expect([baseCam.zoomX, baseCam.zoomY]).toEqual([0.001, 0.001]);
    // getWorldPoint invertible transform + singular determinant fallback
    (baseCam.setZoom as (x: number) => unknown)(2);
    (baseCam.setScroll as (x: number, y: number) => unknown)(10, 20);
    (baseCam.matrix as MockBaseCamMatrix).matrix = [2, 0, 0, 2, 100, 200];
    const wp = (baseCam.getWorldPoint as (x: number, y: number) => MockVec2)(140, 260);
    // sx = 140 + 10*2 = 160 -> (160 - 100) / 2 = 30; sy = 260 + 20*2 = 300 -> (300 - 200) / 2 = 50
    expect([wp.x, wp.y]).toEqual([30, 50]);
    // [Audit R99 P2 #7] Rotated (90 deg) + scrolled + non-uniform zoom getWorldPoint math
    (baseCam.setRotation as (r: number) => unknown)(Math.PI / 2);
    (baseCam.setZoom as (x: number, y: number) => unknown)(2, 4);
    (baseCam.setScroll as (x: number, y: number) => unknown)(10, 20);
    (baseCam.matrix as MockBaseCamMatrix).matrix = [0, 2, -4, 0, 100, 200];
    const wpRot = (baseCam.getWorldPoint as (x: number, y: number) => MockVec2)(100, 200);
    // cos=0, sin=1 -> sx = 100 + (-20)*2 = 60, sy = 200 + 10*4 = 240; inv([0,2,-4,0])*(sx-100, sy-200) = (40/2, -(-40)/4) = (20, 10)
    expect(wpRot.x).toBeCloseTo(20, 5);
    expect(wpRot.y).toBeCloseTo(10, 5);
    (baseCam.setRotation as (r: number) => unknown)(0);
    (baseCam.matrix as MockBaseCamMatrix).matrix = [0, 0, 0, 0, 100, 200];
    const singularOut = new MockVec2();
    expect((baseCam.getWorldPoint as (x: number, y: number, o: MockVec2) => MockVec2)(77, 88, singularOut)).toBe(singularOut);
    expect([singularOut.x, singularOut.y]).toEqual([77, 88]);
    // setScene + updateSystem customViewports ref-counting (including scene re-binding)
    const sceneMgrA = { customViewports: 0 };
    const sceneMgrB = { customViewports: 0 };
    const sceneA = { sys: { game: { scene: sceneMgrA }, scale: { width: 800, height: 600 }, cameras: {} } };
    const sceneB = { sys: { game: { scene: sceneMgrB }, scale: { width: 800, height: 600 }, cameras: {} } };
    (baseCam.setScene as (s: unknown) => unknown)(sceneA);
    expect([sceneMgrA.customViewports, baseCam._customViewport]).toEqual([0, false]);
    (baseCam.setPosition as (x: number, y: number) => unknown)(10, 0);
    expect([sceneMgrA.customViewports, baseCam._customViewport]).toEqual([1, true]);
    // Re-binding custom-viewport camera to sceneB MUST decrement sceneMgrA AND increment sceneMgrB cleanly
    (baseCam.setScene as (s: unknown) => unknown)(sceneB);
    expect([sceneMgrA.customViewports, sceneMgrB.customViewports, baseCam._customViewport]).toEqual([0, 1, true]);
    (baseCam.setViewport as (x: number, y: number, w: number, h: number) => unknown)(0, 0, 800, 600);
    expect([sceneMgrB.customViewports, baseCam._customViewport]).toEqual([0, false]);
    // [Audit R99 P3 #4] setSize() / setViewport() MUST call updateSystem() once (zero intermediate customViewports bounce)
    let updateSysCalls = 0;
    const origUpdateSys = baseCam.updateSystem as () => void;
    baseCam.updateSystem = function (this: Record<string, unknown>) {
      updateSysCalls += 1;
      origUpdateSys.call(this);
    };
    (baseCam.setSize as (w: number, h: number) => unknown)(400, 300);
    expect(updateSysCalls).toBe(1);
    (baseCam.setViewport as (x: number, y: number, w: number, h: number) => unknown)(0, 0, 400, 300);
    expect(updateSysCalls).toBe(2);
    baseCam.updateSystem = origUpdateSys;
    expect([sceneMgrB.customViewports, baseCam._customViewport]).toEqual([1, true]);
    expect((baseCam.setIsSceneCamera as (v: boolean) => unknown)(false)).toBe(baseCam);
    (baseCam.setIsSceneCamera as (v: boolean) => unknown)(true);
    for (const prunedBcMethod of [
      'getScroll', 'centerOnX', 'centerOnY', 'centerOn', 'centerToBounds', 'centerToSize',
      'cull', 'ignore', 'clampX', 'clampY', 'removeBounds', 'setBounds', 'getBounds',
      'setMask', 'clearMask', 'toJSON',
    ]) {
      expect(() => (baseCam[prunedBcMethod] as () => void)()).toThrow(
        new RegExp(`Cameras\\.Scene2D\\.BaseCamera\\.${prunedBcMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    let bcDestroyEvents = 0;
    (baseCam.on as (e: string, fn: () => void) => void)('cameradestroy', () => { bcDestroyEvents += 1; });
    (baseCam.destroy as () => void)();
    expect(() => (baseCam.destroy as () => void)()).not.toThrow();
    expect([bcDestroyEvents, bcMatrixDestroyed, sceneMgrB.customViewports]).toEqual([1, 1, 0]);

    // [Audit R156 2.1] Throwing CameraEvents.DESTROY listener MUST still decrement sceneManager.customViewports, destroy matrix, removeAllListeners, and null refs
    {
      const r21SceneMgr = { customViewports: 0 };
      const r21Scene = { sys: { game: { scene: r21SceneMgr }, scale: { width: 800, height: 600 }, cameras: {} } };
      const r21Cam = new SlimBaseCamera(10, 0, 400, 300);
      (r21Cam.setScene as (s: unknown) => unknown)(r21Scene);
      (r21Cam.addToRenderList as (c: unknown) => void)({ id: 'obj' });
      expect(r21SceneMgr.customViewports).toBe(1);
      const matrixBefore = bcMatrixDestroyed;
      let r21ListenerCalls = 0;
      (r21Cam.on as (e: string, fn: () => void) => void)('cameradestroy', () => {
        r21ListenerCalls += 1;
        throw new Error('basecam-destroy-listener-boom');
      });
      expect(() => (r21Cam.destroy as () => void)()).toThrow('basecam-destroy-listener-boom');
      expect(r21ListenerCalls).toBe(1);
      expect(r21SceneMgr.customViewports).toBe(0);
      expect(bcMatrixDestroyed).toBe(matrixBefore + 1);
      expect((r21Cam.listeners as Map<string, unknown[]>).get('cameradestroy')?.length ?? 0).toBe(0);
      expect([r21Cam.renderList, r21Cam.culledObjects]).toEqual([[], []]);
      expect([r21Cam.scene, r21Cam.scaleManager, r21Cam.sceneManager, r21Cam.cameraManager, r21Cam._bounds]).toEqual([
        null, null, null, null, null,
      ]);
      // Repeat destroy() must NOT double-decrement customViewports
      expect(() => (r21Cam.destroy as () => void)()).not.toThrow();
      expect(r21SceneMgr.customViewports).toBe(0);
    }

    // [Audit R149-2] BaseCamera.updateSystem() MUST guard missing sceneManager without throwing
    {
      const noSmCam = new SlimBaseCamera(10, 0, 400, 300);
      noSmCam.scaleManager = { width: 800, height: 600 };
      noSmCam.sceneManager = null;
      noSmCam.isSceneCamera = true;
      expect(() => (noSmCam.updateSystem as () => void)()).not.toThrow();
      expect(() => (noSmCam.setViewport as (x: number, y: number, w: number, h: number) => unknown)(10, 20, 300, 200)).not.toThrow();
      expect(noSmCam._customViewport).toBe(false);
    }

    // 12b. phaser-slim-texture-manager.cjs
    let tmCreate2DCalls = 0;
    let tmPoolCreateCalls = 0;
    const spawnedImages: Array<{ src: string; width: number; height: number; onload?: () => void; onerror?: () => void }> = [];
    class MockFrame {
      texture: unknown; name: string;
      constructor(tex: unknown, name: string) { this.texture = tex; this.name = name; }
      clone() { return new MockFrame(this.texture, `${this.name}:clone`); }
    }
    class MockTexture {
      manager: unknown; key: string; source: Array<{ width: number; height: number }>;
      frames: Record<string, MockFrame> = {}; dataSource: unknown = null; destroyed = false;
      constructor(mgr: unknown, key: string, src: unknown, w?: number, h?: number) {
        this.manager = mgr;
        this.key = key;
        const srcObj = (src && typeof src === 'object' ? src : {}) as { width?: number; height?: number };
        this.source = [{ width: w ?? srcObj.width ?? 16, height: h ?? srcObj.height ?? 16 }];
      }
      add(name: string) { const f = new MockFrame(this, name); this.frames[name] = f; return f; }
      get(name?: string) { return this.frames[name ?? '__BASE'] ?? new MockFrame(this, String(name ?? '__BASE')); }
      setDataSource(ds: unknown) { this.dataSource = ds; }
      destroy() {
        this.destroyed = true;
        (this.manager as { removeKey: (k: string) => void }).removeKey(this.key);
      }
    }
    class MockCanvasTexture extends MockTexture {}
    const tmMod: { exports: unknown } = { exports: {} };
    const tmSandbox = createContext({
      module: tmMod,
      exports: tmMod.exports,
      Uint8Array,
      console,
      Image: function MockImage(this: { src: string; width: number; height: number }) {
        this.src = '';
        this.width = 32;
        this.height = 32;
        spawnedImages.push(this);
      },
      require: (id: string) => {
        if (id === 'phaser/src/display/canvas/CanvasPool.js') {
          return {
            create2D: () => { tmCreate2DCalls += 1; return { width: 1, height: 1, getContext: () => ({}) }; },
            create: (_p: unknown, w: number, h: number) => { tmPoolCreateCalls += 1; return { width: w, height: h }; },
          };
        }
        if (id === 'phaser/src/textures/CanvasTexture.js') return MockCanvasTexture;
        if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
        if (id === 'phaser/src/const.js') return { CANVAS: 1 };
        if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
        if (id === 'phaser/src/textures/events/index.js') {
          return { ADD: 'addtexture', ADD_KEY: 'addtexture-', ERROR: 'onerror', LOAD: 'onload', READY: 'ready', REMOVE: 'removetexture', REMOVE_KEY: 'removetexture-' };
        }
        if (id === 'phaser/src/textures/Frame.js') return MockFrame;
        if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', DESTROY: 'destroy' };
        if (id === 'phaser/src/textures/Texture.js') return MockTexture;
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(tmSandbox);
        throw new Error(`Unexpected TextureManager require: ${id}`);
      },
    });
    runInContext(readFileSync(PHASER_SLIM_TEXTURE_MANAGER, 'utf8'), tmSandbox);
    const SlimTextureManager = tmMod.exports as new (game: unknown) => Record<string, unknown>;

    const tmGameEvents = new TinyEmitter();
    const tmGame = {
      events: tmGameEvents,
      renderer: { gl: { ok: true } },
      config: { defaultImage: 'data:def', missingImage: 'data:miss', whiteImage: 'data:white' },
    };
    const texMgr = new SlimTextureManager(tmGame);
    texMgr.silentWarnings = true;
    // Cold-boot win: zero _tempCanvas Canvas2D allocation and zero idle stamp allocation
    expect([tmCreate2DCalls, texMgr._tempCanvas, texMgr._tempContext, texMgr.stamp, texMgr.stampCrop]).toEqual([
      0, null, null, null, null,
    ]);
    let tmReadyCount = 0;
    let tmExternalLoadCount = 0;
    (texMgr.on as (e: string, fn: () => void) => void)('ready', () => { tmReadyCount += 1; });
    (texMgr.on as (e: string, fn: () => void) => void)('onload', () => { tmExternalLoadCount += 1; });
    tmGameEvents.emit('boot');
    expect(spawnedImages).toHaveLength(3);
    expect((texMgr.exists as (k: string) => boolean)('__NORMAL')).toBe(true);
    expect(tmReadyCount).toBe(0);
    spawnedImages[0]!.onload!();
    spawnedImages[1]!.onload!();
    spawnedImages[2]!.onload!();
    expect(tmReadyCount).toBe(1);
    expect(tmExternalLoadCount).toBe(3);
    // Boot with all-null/undefined images emits READY immediately with zero Image allocations
    const nullImgBefore = spawnedImages.length;
    const nullTmEvents = new TinyEmitter();
    const nullTexMgr = new SlimTextureManager({
      events: nullTmEvents,
      renderer: null,
      config: { defaultImage: null, missingImage: undefined, whiteImage: null },
    });
    let nullReadyCount = 0;
    (nullTexMgr.on as (e: string, fn: () => void) => void)('ready', () => { nullReadyCount += 1; });
    nullTmEvents.emit('boot');
    expect([nullReadyCount, spawnedImages.length]).toEqual([1, nullImgBefore]);

    // addImage, createCanvas, addCanvas (cached & skipCache), addUint8Array, get/exists/cloneFrame/getFrame/getTextureKeys/setTexture/renameTexture/each/remove
    expect(() =>
      (texMgr.addImage as (k: string, s: unknown, ds?: unknown) => MockTexture)('hero', { width: 64, height: 64 }, { ds: 1 }),
    ).toThrow(/Textures\.Texture\.setDataSource[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect((texMgr.exists as (k: string) => boolean)('hero')).toBe(false);
    const addedImg = (texMgr.addImage as (k: string, s: unknown) => MockTexture)('hero', { width: 64, height: 64 });
    expect(addedImg).toBeInstanceOf(MockTexture);
    expect((texMgr.addImage as (k: string, s: unknown) => unknown)('hero', { width: 8, height: 8 })).toBeNull();
    const createdCanvas = (texMgr.createCanvas as (k: string, w?: number, h?: number) => MockCanvasTexture)('proc');
    expect([tmPoolCreateCalls, createdCanvas.source[0]!.width, createdCanvas.source[0]!.height]).toEqual([1, 256, 256]);
    const uncachedCanvas = (texMgr.addCanvas as (k: string, s: unknown, skip?: boolean) => MockCanvasTexture)('temp', { width: 12, height: 12 }, true);
    expect(uncachedCanvas).toBeInstanceOf(MockCanvasTexture);
    expect((texMgr.exists as (k: string) => boolean)('temp')).toBe(false);
    expect((texMgr.addUint8Array as (k: string, d: Uint8Array, w: number, h: number) => unknown)('bad', new Uint8Array(3), 1, 1)).toBeNull();
    expect((texMgr.addUint8Array as (k: string, d: Uint8Array, w: number, h: number) => MockTexture)('px', new Uint8Array(16), 2, 2)).toBeInstanceOf(MockTexture);
    expect((texMgr.get as (k?: unknown) => MockTexture)()).toBe((texMgr.list as Record<string, MockTexture>)['__DEFAULT']);
    expect((texMgr.get as (k: unknown) => MockTexture)('missing-key')).toBe((texMgr.list as Record<string, MockTexture>)['__MISSING']);
    expect((texMgr.get as (k: unknown) => MockTexture)(addedImg)).toBe(addedImg);
    expect((texMgr.get as (k: unknown) => MockTexture)(addedImg.get('__BASE'))).toBe(addedImg);
    expect((texMgr.getFrame as (k: string, f?: string) => MockFrame)('hero', '__BASE').name).toBe('__BASE');
    expect((texMgr.cloneFrame as (k: string, f?: string) => MockFrame)('hero', '__BASE').name).toBe('__BASE:clone');
    expect((texMgr.getTextureKeys as () => string[])().sort()).toEqual(['hero', 'proc', 'px']);
    const goTarget: Record<string, unknown> = {};
    (texMgr.setTexture as (g: unknown, k: string, f?: string) => unknown)(goTarget, 'hero', '__BASE');
    expect(goTarget.texture).toBe(addedImg);
    expect((texMgr.renameTexture as (a: string, b: string) => boolean)('px', 'px2')).toBe(true);
    expect((texMgr.renameTexture as (a: string, b: string) => boolean)('nope', 'x')).toBe(false);
    expect((texMgr.exists as (k: string) => boolean)('px2')).toBe(true);
    // [Audit R99 P2 #6] renameTexture MUST reject existing target key, empty/null, and '__proto__'; addCanvas/addUint8Array MUST handle null safely
    expect((texMgr.renameTexture as (a: string, b: string) => boolean)('px2', 'hero')).toBe(false);
    expect((texMgr.get as (k: string) => MockTexture)('hero')).toBe(addedImg);
    expect((texMgr.exists as (k: string) => boolean)('px2')).toBe(true);
    expect((texMgr.renameTexture as (a: string, b: unknown) => boolean)('px2', '')).toBe(false);
    expect((texMgr.renameTexture as (a: string, b: unknown) => boolean)('px2', null)).toBe(false);
    const listProtoBefore = Object.getPrototypeOf(texMgr.list);
    expect(listProtoBefore).toBeNull();
    expect((texMgr.renameTexture as (a: string, b: string) => boolean)('px2', '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(texMgr.list)).toBeNull();
    // [Audit R104 P1 #2] checkKey & creation APIs MUST reject '__proto__' and keep list null-prototype safe
    expect((texMgr.checkKey as (k: string) => boolean)('__proto__')).toBe(false);
    expect((texMgr.createCanvas as (k: string, w: number, h: number) => unknown)('__proto__', 8, 8)).toBeNull();
    expect((texMgr.addCanvas as (k: string, s: unknown) => unknown)('__proto__', { width: 8, height: 8 })).toBeNull();
    expect((texMgr.addImage as (k: string, s: unknown) => unknown)('__proto__', { width: 8, height: 8 })).toBeNull();
    expect((texMgr.addUint8Array as (k: string, d: unknown, w: number, h: number) => unknown)('__proto__', new Uint8Array(4), 1, 1)).toBeNull();
    expect((texMgr.create as (k: string, s: unknown, w: number, h: number) => unknown)('__proto__', { width: 8, height: 8 }, 8, 8)).toBeNull();
    expect(Object.getPrototypeOf(texMgr.list)).toBeNull();
    expect((texMgr.addCanvas as (k: string, s: unknown) => unknown)('nullCanvas', null)).toBeNull();
    expect((texMgr.addUint8Array as (k: string, d: unknown, w: number, h: number) => unknown)('nullU8', null, 1, 1)).toBeNull();
    const eachVisited: Array<[string, unknown]> = [];
    (texMgr.each as (cb: (t: MockTexture, sc: unknown, tag: string) => void, sc: unknown, tag: string) => void)(
      (t, _sc, tag) => eachVisited.push([t.key, tag]),
      { scope: true },
      'extra',
    );
    expect(eachVisited.some(([k, tag]) => k === 'hero' && tag === 'extra')).toBe(true);
    expect((texMgr.remove as (k: unknown) => unknown)(null)).toBe(texMgr);
    (texMgr.remove as (k: string) => unknown)('px2');
    expect((texMgr.exists as (k: string) => boolean)('px2')).toBe(false);
    for (const prunedTmMethod of [
      'getBase64', 'addGLTexture', 'addCompressedTexture', 'addRenderTexture', 'generate',
      'addDynamicTexture', 'addAtlas', 'addAtlasJSONArray', 'addAtlasJSONHash', 'addAtlasXML',
      'addUnityAtlas', 'addSpriteSheet', 'addSpriteSheetFromAtlas', 'parseFrame',
      'getPixel', 'getPixelAlpha', 'resetStamp',
    ]) {
      expect(() => (texMgr[prunedTmMethod] as () => void)()).toThrow(
        new RegExp(`Textures\\.TextureManager\\.${prunedTmMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    // Post-destroy async addBase64 callback guard + idempotent destroy
    (texMgr.addBase64 as (k: string, d: string) => unknown)('late', 'data:late');
    const lateImg = spawnedImages[spawnedImages.length - 1]!;
    tmGameEvents.emit('destroy');
    expect(() => (texMgr.destroy as () => void)()).not.toThrow();
    expect(() => lateImg.onload!()).not.toThrow();
    expect(() => lateImg.onerror!()).not.toThrow();
    // [Audit R99 P2 #6] Post-destroy addBase64 MUST NOT spawn new Image elements
    const imgsBeforePostDestroyAdd = spawnedImages.length;
    (texMgr.addBase64 as (k: string, d: string) => unknown)('afterDestroy', 'data:after');
    expect(spawnedImages.length).toBe(imgsBeforePostDestroyAdd);
    expect(Object.getPrototypeOf(texMgr.list)).toBeNull();
    expect(texMgr.list).toEqual({});
    expect(texMgr.game).toBeNull();

    // [Audit R156 3.1..3.2] TextureManager re-entrant destroy() during boot() (__NORMAL ADD) and destroy() exception isolation
    {
      // 3.1: Re-entrant destroy() inside ADD('__NORMAL') during boot() must NOT crash on this.game.events or emit READY
      const r31Events = new TinyEmitter();
      const r31Mgr = new SlimTextureManager({
        events: r31Events,
        renderer: { gl: { ok: true } },
        config: { defaultImage: null, missingImage: null, whiteImage: null },
      });
      let r31ReadyCount = 0;
      let r31DestroyTriggered = false;
      (r31Mgr.on as (e: string, fn: (k: string) => void) => void)('addtexture', (key: string) => {
        if (key === '__NORMAL') {
          r31DestroyTriggered = true;
          (r31Mgr.destroy as () => void)();
        }
      });
      (r31Mgr.on as (e: string, fn: () => void) => void)('ready', () => { r31ReadyCount += 1; });
      expect(() => r31Events.emit('boot')).not.toThrow();
      expect([r31DestroyTriggered, r31ReadyCount]).toEqual([true, 0]);
      expect(r31Events.listeners.get('destroy')?.length ?? 0).toBe(0);
      expect(r31Mgr.game).toBeNull();

      // 3.2: Throwing texture[0].destroy() during TextureManager.destroy() must still destroy texture[1], detach game.events & listeners, null game, and rethrow first error
      const r32Events = new TinyEmitter();
      const r32Mgr = new SlimTextureManager({
        events: r32Events,
        renderer: { gl: null },
        config: { defaultImage: null, missingImage: null, whiteImage: null },
      });
      r32Events.emit('boot');
      let t2Destroyed = 0;
      let r32ReadyAfterDestroy = 0;
      (r32Mgr.on as (e: string, fn: () => void) => void)('ready', () => { r32ReadyAfterDestroy += 1; });
      (r32Mgr.list as Record<string, unknown>)['t1'] = { destroy: () => { throw new Error('tex1-boom'); } };
      (r32Mgr.list as Record<string, unknown>)['t2'] = { destroy: () => { t2Destroyed += 1; throw new Error('tex2-secondary'); } };
      expect(() => (r32Mgr.destroy as () => void)()).toThrow('tex1-boom');
      expect(t2Destroyed).toBe(1);
      expect(r32Mgr.list).toEqual({});
      expect(r32Events.listeners.get('boot')?.length ?? 0).toBe(0);
      expect(r32Events.listeners.get('destroy')?.length ?? 0).toBe(0);
      (r32Mgr.emit as (e: string) => void)('ready');
      expect(r32ReadyAfterDestroy).toBe(0);
      expect(r32Mgr.game).toBeNull();
    }

    // 13. Execute Round-4H slim modules (CanvasTexture, InputManager, Pointer) in VM
    // 13a. phaser-slim-canvas-texture.cjs
    let ctGetContextArgs: unknown[] = [];
    let ctGetImageDataCalls = 0;
    let ctClearRectArgs: unknown[] = [];
    let ctSourceUpdates = 0;
    let ctFrameSetSizeArgs: unknown[] = [];
    let ctBaseDestroyCalls = 0;
    interface MockBaseTextureInst {
      manager: unknown;
      key: string;
      frames: Record<string, Record<string, unknown>>;
      add(): void;
      destroy(): void;
    }
    const MockBaseTextureForCanvas = function (
      this: MockBaseTextureInst,
      mgr: unknown,
      key: string,
      src: unknown,
      w: number,
      h: number,
    ) {
      this.manager = mgr;
      this.key = key;
      this.frames = {
        __BASE: {
          source: { image: src, width: w, height: h, isPowerOf2: false, update: () => { ctSourceUpdates += 1; } },
          setSize: (...args: unknown[]) => { ctFrameSetSizeArgs = args; },
        },
      };
    } as unknown as new (mgr: unknown, key: string, src: unknown, w: number, h: number) => MockBaseTextureInst;
    MockBaseTextureForCanvas.prototype.add = function () {};
    MockBaseTextureForCanvas.prototype.destroy = function () { ctBaseDestroyCalls += 1; };
    const SlimCanvasTexture = runCjsStub(PHASER_SLIM_CANVAS_TEXTURE, (id) => {
      if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
      if (id === 'phaser/src/const.js') return { WEBGL: 2, CANVAS: 1 };
      if (id === 'phaser/src/math/pow2/IsSizePowerOfTwo.js') {
        return (w: number, h: number) => w > 0 && h > 0 && (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
      }
      if (id === 'phaser/src/textures/Texture.js') return MockBaseTextureForCanvas;
      throw new Error(`Unexpected CanvasTexture require: ${id}`);
    }) as new (m: unknown, k: string, s: unknown, w: number, h: number) => Record<string, unknown>;

    const ctMockCtx = {
      getImageData: () => { ctGetImageDataCalls += 1; return { data: new Uint8ClampedArray(4) }; },
      clearRect: (...a: unknown[]) => { ctClearRectArgs = a; },
    };
    const ctMockCanvas = {
      width: 64,
      height: 32,
      getContext: (...args: unknown[]) => { ctGetContextArgs = args; return ctMockCtx; },
    };
    const ctMockMgr = { game: { config: { renderType: 2 } } };
    const canvasTex = new SlimCanvasTexture(ctMockMgr, 'badge', ctMockCanvas, 64, 32);
    // Cold-boot / runtime win: zero getImageData stall, no { willReadFrequently: true }, null pixel buffers
    expect(ctGetContextArgs).toEqual(['2d']);
    expect(ctGetImageDataCalls).toBe(0);
    expect([canvasTex.imageData, canvasTex.data, canvasTex.pixels, canvasTex.buffer]).toEqual([null, null, null, null]);
    expect((canvasTex.getCanvas as () => unknown)()).toBe(ctMockCanvas);
    expect((canvasTex.getContext as () => unknown)()).toBe(ctMockCtx);
    (canvasTex.clear as () => unknown)();
    expect(ctClearRectArgs).toEqual([0, 0, 64, 32]);
    expect(ctSourceUpdates).toBe(1);
    (canvasTex.clear as (x: number, y: number, w: number, h: number, u: boolean) => unknown)(1, 2, 10, 12, false);
    expect(ctClearRectArgs).toEqual([1, 2, 10, 12]);
    expect(ctSourceUpdates).toBe(1);
    (canvasTex.setSize as (w: number, h?: number) => unknown)(128, 128);
    expect([canvasTex.width, canvasTex.height, ctMockCanvas.width, ctMockCanvas.height]).toEqual([128, 128, 128, 128]);
    expect(((canvasTex._source as Record<string, unknown>).isPowerOf2)).toBe(true);
    expect(ctFrameSetSizeArgs).toEqual([128, 128, 0, 0]);
    expect(ctSourceUpdates).toBe(2);
    // Same-size setSize is a no-op
    (canvasTex.setSize as (w: number, h: number) => unknown)(128, 128);
    expect(ctSourceUpdates).toBe(2);
    // [Audit R99 P2 #7 & P3 #6] 1-arg setSize(w), non-finite/non-positive setSize guard, Canvas2D clear() skips refresh, null source ctor safety
    (canvasTex.setSize as (w: number) => unknown)(64);
    expect([canvasTex.width, canvasTex.height, ctSourceUpdates]).toEqual([64, 64, 3]);
    (canvasTex.setSize as (w: number, h: number) => unknown)(Number.NaN, Number.NaN);
    (canvasTex.setSize as (w: number, h: number) => unknown)(0, 32);
    expect([canvasTex.width, canvasTex.height, ctSourceUpdates]).toEqual([64, 64, 3]);
    const ctCanvas2DTex = new SlimCanvasTexture({ game: { config: { renderType: 1 } } }, 'c2d', ctMockCanvas, 64, 64);
    (ctCanvas2DTex.clear as () => unknown)();
    expect(ctSourceUpdates).toBe(3);
    const ctNullSrcTex = new SlimCanvasTexture(ctMockMgr, 'nullsrc', null, 16, 16);
    expect(ctNullSrcTex.context).toBeNull();
    for (const prunedCtMethod of ['update', 'draw', 'drawFrame', 'setPixel', 'putData', 'getData', 'getPixel', 'getPixels', 'getIndex']) {
      expect(() => (canvasTex[prunedCtMethod] as () => void)()).toThrow(
        new RegExp(`Textures\\.CanvasTexture\\.${prunedCtMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    (canvasTex.destroy as () => void)();
    expect(() => (canvasTex.destroy as () => void)()).not.toThrow();
    expect(() => (canvasTex.setSize as (w: number, h: number) => unknown)(16, 16)).not.toThrow();
    expect(ctBaseDestroyCalls).toBe(1);

    // 13b. phaser-slim-pointer.cjs
    const mockOsState = { macOS: false };
    const SlimPointer = runCjsStub(PHASER_SLIM_POINTER, (id) => {
      if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
      if (id === 'phaser/src/device/OS.js') return mockOsState;
      if (id === './phaser-slim-vector2.cjs') return MockVec2;
      throw new Error(`Unexpected Pointer require: ${id}`);
    }) as new (m: unknown, id: number) => Record<string, unknown>;

    const mockPtrMgr = {
      transformPointer: (p: Record<string, unknown>, px: number, py: number) => {
        const pos = p.position as MockVec2;
        const prev = p.prevPosition as MockVec2;
        prev.x = pos.x; prev.y = pos.y;
        pos.x = px; pos.y = py;
      },
    };
    const mousePtr = new SlimPointer(mockPtrMgr, 0);
    const touchPtr = new SlimPointer(mockPtrMgr, 1);
    expect([mousePtr.active, touchPtr.active, mousePtr.time]).toEqual([true, false, 0]);
    expect((mousePtr.noButtonDown as () => boolean)()).toBe(true);
    (mousePtr.down as (e: unknown) => void)({ button: 0, buttons: 1, pageX: 100, pageY: 200, timeStamp: 50, target: 'cv' });
    expect([mousePtr.x, mousePtr.y, mousePtr.isDown, mousePtr.primaryDown, mousePtr.time]).toEqual([100, 200, true, true, 50]);
    expect((mousePtr.leftButtonDown as () => boolean)()).toBe(true);
    expect((mousePtr.rightButtonDown as () => boolean)()).toBe(false);
    // macOS ctrl+click override
    mockOsState.macOS = true;
    (mousePtr.down as (e: unknown) => void)({ button: 0, buttons: 1, ctrlKey: true, pageX: 110, pageY: 210, timeStamp: 60, target: 'cv' });
    expect([mousePtr.buttons, mousePtr.primaryDown]).toEqual([2, false]);
    expect((mousePtr.rightButtonDown as () => boolean)()).toBe(true);
    mockOsState.macOS = false;
    mousePtr.locked = true;
    (mousePtr.move as (e: unknown) => void)({ buttons: 1, pageX: 120, pageY: 220, movementX: 5, movementY: -3, timeStamp: 70 });
    expect([mousePtr.movementX, mousePtr.movementY, mousePtr.moveTime]).toEqual([5, -3, 70]);
    (mousePtr.wheel as (e: unknown) => void)({ buttons: 0, pageX: 120, pageY: 220, deltaX: 1, deltaY: -120, deltaZ: 0 });
    expect([mousePtr.deltaX, mousePtr.deltaY, mousePtr.deltaZ]).toEqual([1, -120, 0]);
    (mousePtr.up as (e: unknown) => void)({ button: 0, buttons: 0, pageX: 130, pageY: 230, timeStamp: 80, target: 'cv' });
    expect([mousePtr.isDown, mousePtr.primaryDown, (mousePtr.leftButtonReleased as () => boolean)()]).toEqual([false, false, true]);
    // Multi-touch lifecycle
    (touchPtr.touchstart as (t: unknown, e: unknown) => void)({ identifier: 7, pointerId: 9, pageX: 50, pageY: 60, target: 'cv' }, { timeStamp: 90 });
    expect([touchPtr.active, touchPtr.isDown, touchPtr.wasTouch, touchPtr.identifier, touchPtr.pointerId]).toEqual([true, true, true, 7, 9]);
    (touchPtr.touchmove as (t: unknown, e: unknown) => void)({ pageX: 70, pageY: 80 }, { timeStamp: 95 });
    expect([touchPtr.x, touchPtr.y]).toEqual([70, 80]);
    (touchPtr.touchcancel as (t: unknown, e: unknown) => void)({ pageX: 75, pageY: 85, target: 'cv' }, { timeStamp: 100 });
    expect([touchPtr.active, touchPtr.isDown, touchPtr.wasCanceled]).toEqual([false, false, true]);
    (touchPtr.touchstart as (t: unknown, e: unknown) => void)({ identifier: 8, pageX: 10, pageY: 20, target: 'cv' }, { timeStamp: 105 });
    (touchPtr.touchend as (t: unknown, e: unknown) => void)({ pageX: 15, pageY: 25, target: 'cv' }, { timeStamp: 110 });
    expect([touchPtr.active, touchPtr.wasCanceled]).toEqual([false, false]);
    const wpOutArgs: unknown[] = [];
    const wpCam = {
      getWorldPoint: (x: number, y: number, o?: MockVec2) => {
        wpOutArgs.push(o);
        const v = o ?? new MockVec2();
        v.x = x * 2;
        v.y = y * 2;
        return v;
      },
    };
    (mousePtr.updateWorldPoint as (c: unknown) => unknown)(wpCam);
    (mousePtr.updateWorldPoint as (c: unknown) => unknown)(wpCam);
    expect([mousePtr.worldX, mousePtr.worldY]).toEqual([260, 460]);
    // [Audit R99 P3 #1 / R100 P3] updateWorldPoint MUST reuse the exact same scratch output object across calls
    expect(wpOutArgs[0]).toBeDefined();
    expect(wpOutArgs[1]).toBe(wpOutArgs[0]);
    const camPt = (mousePtr.positionToCamera as (c: unknown) => MockVec2)(wpCam);
    expect([camPt.x, camPt.y]).toEqual([260, 460]);
    expect(() => (mousePtr.updateMotion as () => void)()).not.toThrow();
    for (const prunedPtrMethod of ['getDistance', 'getDistanceX', 'getDistanceY', 'getDuration', 'getAngle', 'getInterpolatedPosition']) {
      expect(() => (mousePtr[prunedPtrMethod] as () => void)()).toThrow(
        new RegExp(`Input\\.Pointer\\.${prunedPtrMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    (touchPtr.reset as () => void)();
    // [Audit R99 P3 #2] reset() clears target; destroy() clears downElement/upElement/target
    expect(touchPtr.target).toBeNull();
    (mousePtr.reset as () => void)();
    expect([mousePtr.x, mousePtr.y, mousePtr.active]).toEqual([0, 0, true]);
    mousePtr.downElement = 'el';
    mousePtr.upElement = 'el';
    mousePtr.target = 'el';
    (mousePtr.destroy as () => void)();
    expect([mousePtr.downElement, mousePtr.upElement, mousePtr.target]).toEqual([null, null, null]);
    expect(() => (mousePtr.destroy as () => void)()).not.toThrow();

    // 13c. phaser-slim-input-manager.cjs
    let imSubDestroyed = 0;
    const imMod: { exports: unknown } = { exports: {} };
    let imElementAtPoint: unknown = null;
    const imSandbox = createContext({
      module: imMod,
      exports: imMod.exports,
      document: { elementFromPoint: () => imElementAtPoint },
      require: (id: string) => {
        if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
        if (id === 'phaser/src/input/const.js') {
          return { MOUSE_DOWN: 0, MOUSE_MOVE: 1, MOUSE_UP: 2, TOUCH_START: 3, TOUCH_MOVE: 4, TOUCH_END: 5, TOUCH_CANCEL: 7, MOUSE_WHEEL: 9 };
        }
        if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
        if (id === 'phaser/src/input/events/index.js') {
          return { MANAGER_BOOT: 'boot', MANAGER_UPDATE: 'update', GAME_OVER: 'gameover', GAME_OUT: 'gameout', POINTERLOCK_CHANGE: 'pointerlockchange' };
        }
        if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', PRE_RENDER: 'prerender', DESTROY: 'destroy' };
        if (id === 'phaser/src/input/keyboard/KeyboardManager.js') {
          return class {
            manager: Record<string, unknown>;
            target: unknown = {};
            enabled = true;
            constructor(manager: Record<string, unknown>) {
              this.manager = manager;
            }
            destroy() {
              // Mirrors stock Phaser 3.90 KeyboardManager.js:429:
              // `this.manager.game.events.off(GameEvents.POST_RENDER, this.postUpdate, this);`
              (this.manager.game as { events: InstanceType<typeof TinyEmitter> }).events.off('postrender', this.destroy, this);
              this.target = null;
              this.enabled = false;
              this.manager = null as unknown as Record<string, unknown>;
              imSubDestroyed += 1;
            }
          };
        }
        if (id === 'phaser/src/input/mouse/MouseManager.js') return class { locked = true; destroy() { imSubDestroyed += 1; } };
        if (id === 'phaser/src/input/touch/TouchManager.js') return class { destroy() { imSubDestroyed += 1; } };
        if (id === 'phaser/src/input/Pointer.js') return SlimPointer;
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(imSandbox);
        throw new Error(`Unexpected InputManager require: ${id}`);
      },
    });
    runInContext(readFileSync(PHASER_SLIM_INPUT_MANAGER, 'utf8'), imSandbox);
    const SlimInputManager = imMod.exports as new (g: unknown, c: unknown) => Record<string, unknown>;

    const imGameEvents = new TinyEmitter();
    const imCanvas = { style: { cursor: '' } };
    imElementAtPoint = imCanvas;
    const imPluginCalls: Array<[number, number]> = [];
    let imPollCalls = 0;
    const imFakeScene = {
      sys: {
        input: {
          update: (type: number, ptrs: unknown[]) => { imPluginCalls.push([type, ptrs.length]); return false; },
          updatePoll: () => { imPollCalls += 1; return false; },
        },
      },
    };
    const imGame = {
      events: imGameEvents,
      canvas: imCanvas,
      scale: { transformX: (x: number) => x * 2, transformY: (y: number) => y * 2 },
      loop: { now: 1000, delta: 16 },
      scene: { getScenes: () => [imFakeScene] },
    };
    let externalPreRenderCalls = 0;
    imGameEvents.on('prerender', () => { externalPreRenderCalls += 1; });
    const inputMgr = new SlimInputManager(imGame, {
      inputKeyboard: true, inputMouse: true, inputTouch: true, inputActivePointers: 2, inputSmoothFactor: 0,
    });
    expect((inputMgr.pointers as unknown[]).length).toBe(3);
    imGameEvents.emit('boot');
    imGameEvents.emit('prerender');
    expect([imPollCalls, inputMgr.time]).toEqual([1, 1000]);
    (inputMgr.setDefaultCursor as (c: string) => void)('crosshair');
    expect(imCanvas.style.cursor).toBe('crosshair');
    imCanvas.style.cursor = 'pointer';
    (inputMgr.resetCursor as (o: unknown, f: boolean) => void)(null, true);
    expect(imCanvas.style.cursor).toBe('crosshair');
    // addPointer clamps cleanly at 10 total pointers
    expect((inputMgr.addPointer as (n: number) => unknown[])(20)).toHaveLength(8);
    expect(inputMgr.pointersTotal).toBe(10);
    // Mouse & multi-touch & pointer lock dispatch
    (inputMgr.onMouseDown as (e: unknown) => void)({ button: 0, buttons: 1, pageX: 10, pageY: 20, timeStamp: 1, target: imCanvas });
    expect([(inputMgr.mousePointer as Record<string, unknown>).x, (inputMgr.mousePointer as Record<string, unknown>).y]).toEqual([20, 40]);
    (inputMgr.onMouseMove as (e: unknown) => void)({ buttons: 1, pageX: 15, pageY: 25, timeStamp: 2 });
    (inputMgr.onMouseUp as (e: unknown) => void)({ button: 0, buttons: 0, pageX: 15, pageY: 25, timeStamp: 3, target: imCanvas });
    (inputMgr.onMouseWheel as (e: unknown) => void)({ buttons: 0, pageX: 15, pageY: 25, deltaX: 0, deltaY: 10, deltaZ: 0 });
    (inputMgr.onTouchStart as (e: unknown) => void)({ changedTouches: [{ identifier: 1, pageX: 5, pageY: 6, target: imCanvas }], timeStamp: 4 });
    (inputMgr.onTouchMove as (e: unknown) => void)({ changedTouches: [{ identifier: 1, clientX: 5, clientY: 6, pageX: 7, pageY: 8 }], timeStamp: 5 });
    imElementAtPoint = null;
    (inputMgr.onTouchMove as (e: unknown) => void)({ changedTouches: [{ identifier: 1, clientX: 999, clientY: 999, pageX: 9, pageY: 10 }], timeStamp: 6 });
    expect(inputMgr.isOver).toBe(false);
    // [Audit R99 P2 #7] Touch re-entering canvas emits GAME_OVER; onTouchCancel dispatches TOUCH_CANCEL; smoothing & globalTopOnly/_tempSkip
    let imGameOverCount = 0;
    (inputMgr.events as InstanceType<typeof TinyEmitter>).on('gameover', () => { imGameOverCount += 1; });
    imElementAtPoint = imCanvas;
    (inputMgr.onTouchMove as (e: unknown) => void)({ changedTouches: [{ identifier: 1, clientX: 5, clientY: 6, pageX: 9, pageY: 10 }], timeStamp: 6.5 });
    expect([inputMgr.isOver, imGameOverCount]).toEqual([true, 1]);
    (inputMgr.onTouchEnd as (e: unknown) => void)({ changedTouches: [{ identifier: 1, pageX: 9, pageY: 10, target: imCanvas }], timeStamp: 7 });
    (inputMgr.onTouchStart as (e: unknown) => void)({ changedTouches: [{ identifier: 2, pageX: 3, pageY: 4, target: imCanvas }], timeStamp: 8 });
    (inputMgr.onTouchCancel as (e: unknown) => void)({ changedTouches: [{ identifier: 2, pageX: 3, pageY: 4, target: imCanvas }], timeStamp: 9 });
    expect(imPluginCalls.map(([t]) => t)).toEqual([0, 1, 2, 9, 3, 4, 4, 4, 5, 3, 7]);
    // Smoothing when smoothFactor > 0 applies on move only
    const smoothPtr = (inputMgr.pointers as Array<Record<string, unknown>>)[0]!;
    smoothPtr.smoothFactor = 0.5;
    (inputMgr.transformPointer as (p: unknown, x: number, y: number, m: boolean) => void)(smoothPtr, 10, 20, false);
    expect([smoothPtr.x, smoothPtr.y]).toEqual([20, 40]);
    (inputMgr.transformPointer as (p: unknown, x: number, y: number, m: boolean) => void)(smoothPtr, 30, 40, true);
    expect([smoothPtr.x, smoothPtr.y]).toEqual([40, 60]);
    smoothPtr.smoothFactor = 0;
    // Multi-scene globalTopOnly / _tempSkip short-circuiting & inputMouse: false safety (P3 #5)
    let secondSceneCalled = 0;
    const topCaptureScene = { sys: { input: { update: () => true, updatePoll: () => true } } };
    const lowerScene = { sys: { input: { update: () => { secondSceneCalled += 1; return false; }, updatePoll: () => { secondSceneCalled += 1; return false; } } } };
    const noMouseEvents = new TinyEmitter();
    const noMouseMgr = new SlimInputManager(
      { ...imGame, events: noMouseEvents, scene: { getScenes: () => [topCaptureScene, lowerScene] } },
      { inputKeyboard: false, inputMouse: false, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0 },
    );
    noMouseEvents.emit('boot');
    expect(noMouseMgr.mousePointer).toBeNull();
    expect(() => (noMouseMgr.onMouseDown as (e: unknown) => void)({})).not.toThrow();
    expect(() => (noMouseMgr.onMouseMove as (e: unknown) => void)({})).not.toThrow();
    expect(() => (noMouseMgr.onMouseUp as (e: unknown) => void)({})).not.toThrow();
    expect(() => (noMouseMgr.onMouseWheel as (e: unknown) => void)({})).not.toThrow();
    (noMouseMgr.updateInputPlugins as (t: number, p: unknown[]) => void)(0, []);
    expect(secondSceneCalled).toBe(0);
    noMouseEvents.emit('destroy');
    let lockEventSeen: unknown = null;
    (inputMgr.events as InstanceType<typeof TinyEmitter>).on('pointerlockchange', (_e: unknown, locked: unknown) => { lockEventSeen = locked; });
    (inputMgr.onPointerLockChange as (e: unknown) => void)({});
    expect([lockEventSeen, (inputMgr.mousePointer as Record<string, unknown>).locked]).toEqual([true, true]);
    for (const prunedImMethod of ['setCursor', 'inputCandidate', 'hitTest', 'pointWithinHitArea', 'pointWithinInteractiveObject']) {
      expect(() => (inputMgr[prunedImMethod] as () => void)()).toThrow(
        new RegExp(`Input\\.InputManager\\.${prunedImMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    imGameEvents.emit('destroy');
    expect(() => (inputMgr.destroy as () => void)()).not.toThrow();
    // [Audit R99 P3 #5] Post-destroy updateInputPlugins & transformPointer are safe no-ops
    expect(() => (inputMgr.updateInputPlugins as (t: number, p: unknown[]) => void)(0, [])).not.toThrow();
    expect(() => (inputMgr.transformPointer as (p: unknown, x: number, y: number, m: boolean) => void)(smoothPtr, 1, 2, false)).not.toThrow();
    expect(imSubDestroyed).toBe(3);
    // Targeted off() preserves external PRE_RENDER listeners!
    imGameEvents.emit('prerender');
    expect([externalPreRenderCalls, imPollCalls]).toEqual([2, 1]);

    // [Audit R154 B1] Destroying InputManager during MANAGER_BOOT or MANAGER_UPDATE must NOT leak PRE_RENDER/DESTROY listeners or crash/poll
    {
      const b1Events = new TinyEmitter();
      let b1PollCalls = 0;
      const b1Game = {
        ...imGame,
        events: b1Events,
        scene: {
          getScenes: () => [
            { sys: { input: { updatePoll: () => { b1PollCalls += 1; return false; } } } },
          ],
        },
      };
      const b1Mgr = new SlimInputManager(b1Game, {
        inputKeyboard: false,
        inputMouse: false,
        inputTouch: false,
        inputActivePointers: 1,
        inputSmoothFactor: 0,
      });
      let b1BootDestroyed = false;
      (b1Mgr.events as InstanceType<typeof TinyEmitter>).once('boot', () => {
        b1BootDestroyed = true;
        (b1Mgr.destroy as () => void)();
      });
      b1Events.emit('boot');
      expect(b1BootDestroyed).toBe(true);
      expect(b1Events.listeners.get('prerender')?.length ?? 0).toBe(0);
      expect(b1Events.listeners.get('destroy')?.length ?? 0).toBe(0);
      expect(() => (b1Mgr.preRender as () => void)()).not.toThrow();
      expect(b1PollCalls).toBe(0);

      // Destroy during MANAGER_UPDATE ('update') skips scene updatePoll cleanly
      const b1uEvents = new TinyEmitter();
      const b1uMgr = new SlimInputManager(
        { ...b1Game, events: b1uEvents },
        { inputKeyboard: false, inputMouse: false, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0 },
      );
      b1uEvents.emit('boot');
      let b1UpdateDestroyed = false;
      (b1uMgr.events as InstanceType<typeof TinyEmitter>).once('update', () => {
        b1UpdateDestroyed = true;
        (b1uMgr.destroy as () => void)();
      });
      expect(() => b1uEvents.emit('prerender')).not.toThrow();
      expect(b1UpdateDestroyed).toBe(true);
      expect(b1uMgr.game).toBeNull();
      expect(b1PollCalls).toBe(0);

      // Destroy inside scene[0].updatePoll() must skip scene[1].updatePoll() cleanly
      const b1sEvents = new TinyEmitter();
      let scene0PollCalls = 0;
      let scene1PollCalls = 0;
      let b1sMgr!: Record<string, unknown>;
      b1sMgr = new SlimInputManager(
        {
          ...imGame,
          events: b1sEvents,
          scene: {
            getScenes: () => [
              {
                sys: {
                  input: {
                    updatePoll: () => {
                      scene0PollCalls += 1;
                      (b1sMgr.destroy as () => void)();
                      return false;
                    },
                  },
                },
              },
              {
                sys: {
                  input: {
                    updatePoll: () => {
                      scene1PollCalls += 1;
                      return false;
                    },
                  },
                },
              },
            ],
          },
        },
        { inputKeyboard: false, inputMouse: false, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0 },
      );
      b1sEvents.emit('boot');
      expect(() => b1sEvents.emit('prerender')).not.toThrow();
      expect([scene0PollCalls, scene1PollCalls]).toEqual([1, 0]);
      expect(b1sMgr.game).toBeNull();
    }

    // [Audit R154 B2] If keyboard.destroy() (and even mouse.destroy()) throws during InputManager.destroy(),
    // mouse/touch/pointer teardown, events listener removal, and ref clearing MUST still complete while preserving first error
    {
      const b2Events = new TinyEmitter();
      const b2Mgr = new SlimInputManager(
        { ...imGame, events: b2Events },
        { inputKeyboard: true, inputMouse: true, inputTouch: true, inputActivePointers: 1, inputSmoothFactor: 0 },
      );
      b2Events.emit('boot');
      let b2MgrEvtCalls = 0;
      (b2Mgr.events as InstanceType<typeof TinyEmitter>).on('gameover', () => {
        b2MgrEvtCalls += 1;
      });
      let mouseDestroyed = 0;
      let touchDestroyed = 0;
      let ptrsDestroyed = 0;
      b2Mgr.keyboard = { destroy: () => { throw new Error('kb-destroy-boom'); } };
      b2Mgr.mouse = {
        destroy: () => {
          mouseDestroyed += 1;
          throw new Error('mouse-destroy-secondary-boom');
        },
      };
      b2Mgr.touch = { destroy: () => { touchDestroyed += 1; } };
      for (const ptr of b2Mgr.pointers as Array<Record<string, unknown>>) {
        ptr.destroy = () => { ptrsDestroyed += 1; };
      }
      const expectedPtrCount = (b2Mgr.pointers as unknown[]).length;
      expect(expectedPtrCount).toBeGreaterThan(0);
      expect(() => (b2Mgr.destroy as () => void)()).toThrow('kb-destroy-boom');
      expect(mouseDestroyed).toBe(1);
      expect(touchDestroyed).toBe(1);
      expect(ptrsDestroyed).toBe(expectedPtrCount);
      (b2Mgr.events as InstanceType<typeof TinyEmitter>).emit('gameover');
      expect(b2MgrEvtCalls).toBe(0);
      expect(b2Events.listeners.get('prerender')?.length ?? 0).toBe(0);
      expect(b2Events.listeners.get('destroy')?.length ?? 0).toBe(0);
      expect(b2Mgr.game).toBeNull();
      expect(b2Mgr.canvas).toBeNull();
      expect(b2Mgr.scaleManager).toBeNull();
      expect(b2Mgr.keyboard).toBeNull();
      expect(b2Mgr.mouse).toBeNull();
      expect(b2Mgr.touch).toBeNull();
      expect(b2Mgr.mousePointer).toBeNull();
      expect(b2Mgr.activePointer).toBeNull();
      expect(b2Mgr.pointers).toEqual([]);
      expect(b2Mgr.mousePointerContainer).toEqual([]);
      // Subsequent destroy() call remains idempotent no-op
      expect(() => (b2Mgr.destroy as () => void)()).not.toThrow();
    }

    // [Audit R159 B-1 P0] InputManager.destroy() MUST keep this.game / this.canvas / this.scaleManager intact
    // until AFTER stock KeyboardManager/MouseManager/TouchManager/Pointer destroy() finishes (stock KeyboardManager.js:429
    // reads `this.manager.game.events.off(POST_RENDER, ...)`); null refs in finally even if a sub-manager throws
    {
      const b1Events = new TinyEmitter();
      let postRenderCalls = 0;
      const b1Game = { ...imGame, events: b1Events };
      const b1Mgr = new SlimInputManager(b1Game, {
        inputKeyboard: true, inputMouse: true, inputTouch: true, inputActivePointers: 1, inputSmoothFactor: 0,
      });
      b1Events.emit('boot');
      const postUpdateFn = () => { postRenderCalls += 1; };
      let sawGameCanvasScale = false;
      let reentrantDestroyRan = false;
      const fakeKb: {
        manager: Record<string, unknown> | null;
        target: unknown;
        enabled: boolean;
        destroy(): void;
      } = {
        manager: b1Mgr,
        target: {},
        enabled: true,
        destroy() {
          const mgr = this.manager!;
          sawGameCanvasScale = mgr.game === b1Game && mgr.canvas === imCanvas && mgr.scaleManager === imGame.scale;
          (mgr.game as { events: InstanceType<typeof TinyEmitter> }).events.off('postrender', postUpdateFn, this);
          // Re-entrant destroy() inside keyboard.destroy() MUST be a safe no-op
          reentrantDestroyRan = true;
          (mgr.destroy as () => void)();
          this.target = null;
          this.enabled = false;
          this.manager = null;
        },
      };
      b1Events.on('postrender', postUpdateFn, fakeKb);
      b1Mgr.keyboard = fakeKb;
      let downstreamDestroyRan = false;
      b1Events.once('destroy', () => { downstreamDestroyRan = true; });
      expect(() => b1Events.emit('destroy')).not.toThrow();
      expect([sawGameCanvasScale, reentrantDestroyRan, downstreamDestroyRan]).toEqual([true, true, true]);
      b1Events.emit('postrender');
      expect(postRenderCalls).toBe(0);
      expect([b1Mgr.game, b1Mgr.canvas, b1Mgr.scaleManager, b1Mgr.keyboard]).toEqual([null, null, null, null]);

      // Real stock Phaser 3.90 KeyboardManager.js + Game.runDestroy() integration test (closes @tide-core R148-1 P0)
      const addedWinEvents: string[] = [];
      const removedWinEvents: string[] = [];
      const fakeWin = {
        addEventListener: (ev: string) => { addedWinEvents.push(ev); },
        removeEventListener: (ev: string) => { removedWinEvents.push(ev); },
      };
      const realKbMod = { exports: {} as unknown };
      const realKbSandbox = createContext({
        module: realKbMod,
        exports: realKbMod.exports,
        window: fakeWin,
        require: (id: string) => {
          if (id === '../../utils/array/Remove') return (arr: unknown[], item: unknown) => { const idx = arr.indexOf(item); if (idx > -1) arr.splice(idx, 1); return item; };
          if (id === '../../utils/Class') return makeExtendingClass;
          if (id === '../../core/events') return { POST_STEP: 'poststep', POST_RENDER: 'postrender', BOOT: 'boot', DESTROY: 'destroy' };
          if (id === '../events') return { MANAGER_BOOT: 'boot', MANAGER_UPDATE: 'update' };
          if (id === '../../input/keyboard/keys/KeyCodes') return { SPACE: 32 };
          if (id === '../../utils/NOOP') return () => {};
          throw new Error(`Unexpected real KeyboardManager.js require: ${id}`);
        },
      });
      runInContext(
        readFileSync(resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/keyboard/KeyboardManager.js'), 'utf8'),
        realKbSandbox,
      );
      const RealKeyboardManager = realKbMod.exports as new (m: unknown) => Record<string, unknown>;
      const rkEvents = new TinyEmitter();
      const rkGame = { ...imGame, events: rkEvents };
      const rkMgr = new SlimInputManager(rkGame, {
        inputKeyboard: true, inputKeyboardCapture: [32], inputMouse: false, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0,
      });
      const realKb = new RealKeyboardManager(rkMgr);
      rkMgr.keyboard = realKb;
      rkEvents.emit('boot');
      expect(addedWinEvents).toEqual(['keydown', 'keyup']);
      let downstreamRendererDestroyed = 0;
      rkEvents.once('destroy', () => { downstreamRendererDestroyed += 1; });
      expect(() => rkEvents.emit('destroy')).not.toThrow();
      expect(downstreamRendererDestroyed).toBe(1);
      expect(removedWinEvents).toEqual(['keydown', 'keyup']);
      expect([realKb.target, realKb.enabled, realKb.manager]).toEqual([null, false, null]);
      expect([rkMgr.game, rkMgr.canvas, rkMgr.scaleManager, rkMgr.keyboard]).toEqual([null, null, null, null]);
    }

    // 14. Round-4I: Consolidated Phaser event barrels (10 namespaces / 153 string constants replacing 163 CJS files)
    expect(Object.isFrozen(PHASER_SLIM_EVENT_BARRELS)).toBe(true);
    const barrelEntries = Object.entries(PHASER_SLIM_EVENT_BARRELS);
    expect(barrelEntries.length).toBe(10);
    const loadHook = typeof plugin.load === 'function' ? plugin.load : plugin.load?.handler;
    expect(typeof loadHook).toBe('function');
    let totalConsolidatedEventConstants = 0;
    for (const [subpath, consolidated] of barrelEntries) {
      expect(Object.isFrozen(consolidated)).toBe(true);
      const stockBarrelPath = resolve(PROJECT_ROOT, 'node_modules/phaser/src', subpath);
      const stockBarrelDir = dirname(stockBarrelPath);
      const stockBarrel = runCjsStub(stockBarrelPath, (reqId) =>
        runCjsStub(resolve(stockBarrelDir, reqId.endsWith('.js') ? reqId : `${reqId}.js`)),
      ) as Record<string, unknown>;
      expect(consolidated, `stock parity mismatch for ${subpath}`).toEqual(stockBarrel);
      const keys = Object.keys(consolidated);
      expect(keys.length).toBe(Object.keys(stockBarrel).length);
      for (const k of keys) {
        expect(typeof consolidated[k]).toBe('string');
      }
      totalConsolidatedEventConstants += keys.length;

      // Verify bare phaser/src/<subpath> and virtual load() output execute to exact stock parity
      const virtualId = `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}${subpath}`;
      const bareResolved = await resolveHook!.call({} as never, `phaser/src/${subpath}`, undefined, {} as never);
      expect(bareResolved).toBe(virtualId);
      const dirSubpath = subpath.replace(/\/index\.js$/, '');
      const bareDirResolved = await resolveHook!.call({} as never, `phaser/src/${dirSubpath}`, undefined, {} as never);
      expect(bareDirResolved).toBe(virtualId);
      const loadedCode = await loadHook!.call({} as never, virtualId);
      expect(typeof loadedCode).toBe('string');
      const vmMod = { exports: {} as Record<string, unknown> };
      (
        runInContext(
          `(function (module, exports) {\n${loadedCode as string}\n})`,
          createContext({}),
        ) as (m: unknown, e: unknown) => void
      )(vmMod, vmMod.exports);
      expect(vmMod.exports).toEqual(stockBarrel);
    }
    expect(totalConsolidatedEventConstants).toBe(153);
    // Relative importer routing & strict negative scoping
    expect(
      await resolveHook!.call(
        {} as never,
        './events',
        'D:/repo/node_modules/phaser/src/input/InputManager.js',
        {} as never,
      ),
    ).toBe(`${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}input/events/index.js`);
    expect(
      await resolveHook!.call(
        {} as never,
        '../events',
        'D:/repo/node_modules/phaser/src/input/keyboard/KeyboardPlugin.js',
        {} as never,
      ),
    ).toBe(`${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}input/events/index.js`);
    expect(
      await resolveHook!.call(
        {} as never,
        '../core/events',
        'D:/repo/node_modules/phaser/src/scene/SceneManager.js',
        {} as never,
      ),
    ).toBe(`${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}core/events/index.js`);
    expect(
      await resolveHook!.call(
        {} as never,
        '../../core/events',
        'D:/repo/node_modules/phaser/src/scene/SceneManager.js',
        {} as never,
      ),
    ).toBeNull();
    expect(
      await resolveHook!.call(
        {} as never,
        './events',
        'D:/repo/node_modules/phaser/src/sound/index.js',
        {} as never,
      ),
    ).toBeNull();
    // [Audit R104 P1 #4] Re-resolving our own virtual event ID returns itself; unrelated \0 virtual IDs & Vite asset queries return null
    expect(
      await resolveHook!.call(
        {} as never,
        `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}input/events/index.js`,
        undefined,
        {} as never,
      ),
    ).toBe(`${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}input/events/index.js`);
    expect(
      await resolveHook!.call({} as never, '\0unrelated-virtual:foo', undefined, {} as never),
    ).toBeNull();
    expect(
      await resolveHook!.call(
        {} as never,
        `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}unknown/events/index.js`,
        undefined,
        {} as never,
      ),
    ).toBeNull();
    expect(
      await resolveHook!.call(
        {} as never,
        `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}input/events/index.js?raw`,
        undefined,
        {} as never,
      ),
    ).toBeNull();
    for (const assetQuery of [
      'phaser/src/scale/ScaleManager.js?raw',
      'phaser/src/input/events/index.js?url',
      'phaser/src/input/Pointer.js?inline',
      'phaser/src/core/events/index.js?worker',
      'phaser/src/core/events/index.js?sharedworker',
    ]) {
      expect(
        await resolveHook!.call({} as never, assetQuery, undefined, {} as never),
        `expected asset query ${assetQuery} to bypass slim interception`,
      ).toBeNull();
    }
    // load() MUST reject non-prefixed IDs, unknown subpaths, and Object.prototype keys
    for (const invalidVirtualId of [
      'input/events/index.js',
      `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}sound/events/index.js`,
      `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}toString`,
      `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}__proto__`,
      `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}constructor`,
    ]) {
      expect(await loadHook!.call({} as never, invalidVirtualId)).toBeNull();
    }

    // 15. Round-4J-1: Execute phaser-slim-config.cjs & phaser-slim-keyboard-plugin.cjs in VM
    // 15a. phaser-slim-config.cjs
    expect(
      await resolveHook!.call(
        {} as never,
        './Config',
        'D:/repo/node_modules/phaser/src/core/Game.js',
        {} as never,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-config.cjs').replace(/\\/g, '/'));
    expect(
      await resolveHook!.call(
        {} as never,
        './KeyboardPlugin',
        'D:/repo/node_modules/phaser/src/input/keyboard/index.js',
        {} as never,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-keyboard-plugin.cjs').replace(/\\/g, '/'));
    const cfgWin: Record<string, unknown> = {};
    const loadSlimConfig = (winObj: Record<string, unknown> | undefined) => {
      const mod: { exports: unknown } = { exports: {} };
      const ctx = createContext({
        module: mod,
        exports: mod.exports,
        ...(winObj !== undefined ? { window: winObj } : {}),
        require: (id: string) => {
          if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
          if (id === 'phaser/src/const.js') return { AUTO: 0, CANVAS: 1, WEBGL: 2 };
          if (id === 'phaser/src/plugins/DefaultPlugins.js') return { DefaultScene: ['InputPlugin', 'Clock'] };
          if (id === 'phaser/src/device/index.js') return { input: { touch: true } };
          if (id === 'phaser/src/utils/NOOP.js') return smNoop;
          if (id === 'phaser/src/renderer/webgl/pipelines/const.js') return { MULTI_PIPELINE: 'MultiPipeline' };
          if (id === 'phaser/src/display/color/ValueToColor.js') {
            return (v: unknown) => ({ value: v, alpha: 255 });
          }
          throw new Error(`Unexpected Config require: ${id}`);
        },
      });
      runInContext(readFileSync(PHASER_SLIM_CONFIG, 'utf8'), ctx);
      return mod.exports as new (cfg?: unknown) => Record<string, unknown>;
    };
    const SlimConfig = loadSlimConfig(cfgWin);
    const defaultCfg = new SlimConfig();
    const nullCfg = new SlimConfig(null);
    expect([defaultCfg.width, defaultCfg.height, defaultCfg.zoom, defaultCfg.scaleMode]).toEqual([1024, 768, 1, 0]);
    expect([defaultCfg.antialias, defaultCfg.antialiasGL, defaultCfg.roundPixels, defaultCfg.pixelArt]).toEqual([true, true, false, false]);
    expect([defaultCfg.clearBeforeRender, defaultCfg.premultipliedAlpha, defaultCfg.batchSize, defaultCfg.maxTextures]).toEqual([true, true, 4096, -1]);
    expect([defaultCfg.inputKeyboard, defaultCfg.inputMouse, defaultCfg.inputTouch, defaultCfg.inputActivePointers]).toEqual([true, true, true, 1]);
    expect([defaultCfg.inputMousePreventDefaultWheel, defaultCfg.inputTouchCapture, defaultCfg.inputWindowEvents]).toEqual([true, true, true]);
    expect([defaultCfg.defaultPipeline, defaultCfg.autoMobilePipeline, defaultCfg.defaultPhysicsSystem]).toEqual(['MultiPipeline', true, false]);
    expect(defaultCfg.preBoot).toBe(smNoop);
    expect(defaultCfg.postBoot).toBe(smNoop);
    expect(defaultCfg.inputKeyboardEventTarget).toBe(cfgWin);
    expect(nullCfg.width).toBe(1024);
    // Exact byte-for-byte base64 PNG parity with stock Phaser 3.90 core/Config.js
    const stockCfgSource = readFileSync(resolve(PROJECT_ROOT, 'node_modules/phaser/src/core/Config.js'), 'utf8');
    const stockPngPrefix = /var pngPrefix = '([^']+)';/.exec(stockCfgSource)![1]!;
    const stockDefaultImg = stockPngPrefix + /'images\.default', pngPrefix \+ '([^']+)'/.exec(stockCfgSource)![1]!;
    const stockMissingImg = stockPngPrefix + /'images\.missing', pngPrefix \+ '([^']+)'/.exec(stockCfgSource)![1]!;
    const stockWhiteImg = /'images\.white', '([^']+)'/.exec(stockCfgSource)![1]!;
    expect(defaultCfg.defaultImage).toBe(stockDefaultImg);
    expect(defaultCfg.missingImage).toBe(stockMissingImg);
    expect(defaultCfg.whiteImage).toBe(stockWhiteImg);
    // 2-level scale/render override precedence, pixelArt/transparent coupling, input sub-objects, plugins & FORCE_WEBGL/CANVAS
    const customCfg = new SlimConfig({
      type: 1,
      width: 800,
      height: 600,
      antialias: true,
      backgroundColor: '#112233',
      scale: {
        width: 1280,
        height: 720,
        mode: 3,
        autoCenter: 1,
        autoRound: true,
        min: { width: 320, height: 180 },
        max: { width: 1920, height: 1080 },
        snap: { width: 4, height: 4 },
      },
      render: { pixelArt: true, transparent: true, powerPreference: 'high-performance' },
      input: {
        activePointers: 3,
        keyboard: { capture: [32] },
        mouse: { preventDefaultWheel: false },
        touch: { capture: false },
      },
      plugins: { global: [{ key: 'G' }], scene: [{ key: 'S' }], defaultMerge: ['Extra'] },
    });
    expect([customCfg.width, customCfg.height, customCfg.scaleMode, customCfg.autoCenter, customCfg.autoRound]).toEqual([1280, 720, 3, 1, true]);
    expect([customCfg.minWidth, customCfg.maxHeight, customCfg.snapWidth]).toEqual([320, 1080, 4]);
    expect([customCfg.antialias, customCfg.antialiasGL, customCfg.roundPixels, customCfg.pixelArt]).toEqual([false, false, true, true]);
    expect(customCfg.backgroundColor).toEqual({ value: 0x000000, alpha: 0 });
    expect(Boolean(customCfg.inputMouse)).toBe(true);
    expect(customCfg.inputMousePreventDefaultWheel).toBe(false);
    expect(customCfg.inputTouchCapture).toBe(false);
    expect(customCfg.inputKeyboardCapture).toEqual([32]);
    expect(customCfg.inputActivePointers).toBe(3);
    expect(customCfg.defaultPlugins).toEqual(['InputPlugin', 'Clock', 'Extra']);
    const disabledInCfg = new SlimConfig({
      input: { keyboard: false, mouse: false, touch: false },
      plugins: ['OnlyOne'],
    });
    expect([disabledInCfg.inputKeyboard, disabledInCfg.inputMouse, disabledInCfg.inputTouch]).toEqual([false, false, false]);
    expect(disabledInCfg.defaultPlugins).toEqual(['OnlyOne']);
    // [Audit R107 P2-1 & P2-3] Partial/null 2-level scale.min/max/snap fallback, zoom->pixelArt coupling, top-level scaleMode & plugins edge cases
    const partialScaleCfg = new SlimConfig({
      scaleMode: 3,
      antialias: true,
      min: { width: 320, height: 180 },
      max: { width: 1920, height: 1080 },
      snap: { width: 8, height: 4 },
      scale: { min: { width: 640 }, max: null, snap: { height: 16 } },
      render: { antialias: false },
      plugins: { default: ['CustomOnly'] },
    });
    expect([partialScaleCfg.minWidth, partialScaleCfg.minHeight]).toEqual([640, 180]);
    expect([partialScaleCfg.maxWidth, partialScaleCfg.maxHeight]).toEqual([1920, 1080]);
    expect([partialScaleCfg.snapWidth, partialScaleCfg.snapHeight]).toEqual([8, 16]);
    // Stock Config.js:76 looks up key 'mode' (not 'scaleMode') whenever config.scale is present -> 0;
    // top-level scaleMode applies only when config.scale is absent -> 3.
    expect(partialScaleCfg.scaleMode).toBe(0);
    expect(new SlimConfig({ scaleMode: 3 }).scaleMode).toBe(3);
    expect([partialScaleCfg.antialias, partialScaleCfg.pixelArt]).toEqual([false, false]);
    expect(partialScaleCfg.defaultPlugins).toEqual(['CustomOnly']);
    const zoomPixelArtCfg = new SlimConfig({ zoom: 2 });
    expect([zoomPixelArtCfg.pixelArt, zoomPixelArtCfg.antialias, zoomPixelArtCfg.roundPixels]).toEqual([true, false, true]);
    const zoomNoPixelArtCfg = new SlimConfig({ zoom: 2, render: { pixelArt: false }, plugins: new Date() });
    expect([zoomNoPixelArtCfg.pixelArt, zoomNoPixelArtCfg.antialias]).toEqual([false, true]);
    expect(zoomNoPixelArtCfg.defaultPlugins).toEqual(['InputPlugin', 'Clock']);
    cfgWin.FORCE_WEBGL = true;
    expect(new SlimConfig({ type: 1 }).renderType).toBe(2);
    delete cfgWin.FORCE_WEBGL;
    cfgWin.FORCE_CANVAS = true;
    expect(new SlimConfig({ type: 2 }).renderType).toBe(1);
    delete cfgWin.FORCE_CANVAS;
    // SSR safe when window is undefined
    const SsrConfig = loadSlimConfig(undefined);
    expect(new SsrConfig().inputKeyboardEventTarget).toBeNull();

    // 15b. phaser-slim-keyboard-plugin.cjs
    const kbRegistered: Array<[string, unknown, string, string, string]> = [];
    const kbKeyEvents: Array<string> = [];
    class MockKbKey {
      plugin: unknown;
      keyCode: number;
      isDown = false;
      emitOnRepeat = false;
      destroyed = false;
      resetCount = 0;
      constructor(plugin: unknown, code: number) {
        this.plugin = plugin;
        this.keyCode = code;
      }
      setEmitOnRepeat(v: boolean) { this.emitOnRepeat = v; return this; }
      onDown(ev: { keyCode: number }) { this.isDown = true; kbKeyEvents.push(`down:${ev.keyCode}`); }
      onUp(ev: { keyCode: number }) { this.isDown = false; kbKeyEvents.push(`up:${ev.keyCode}`); }
      reset() { this.isDown = false; this.resetCount += 1; }
      destroy() { this.destroyed = true; }
    }
    const SlimKeyboardPlugin = runCjsStub(PHASER_SLIM_KEYBOARD_PLUGIN, (id) => {
      if (id === 'phaser/src/utils/Class.js') return makeExtendingClass;
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/input/keyboard/events/index.js') return { ANY_KEY_DOWN: 'keydown', ANY_KEY_UP: 'keyup' };
      if (id === 'phaser/src/core/events/index.js') return { BLUR: 'blur' };
      if (id === 'phaser/src/input/events/index.js') {
        return { BOOT: 'boot', START: 'start', SHUTDOWN: 'shutdown', DESTROY: 'destroy', MANAGER_PROCESS: 'process' };
      }
      if (id === 'phaser/src/input/InputPluginCache.js') {
        return { register: (a: string, b: unknown, c: string, d: string, e: string) => kbRegistered.push([a, b, c, d, e]) };
      }
      if (id === 'phaser/src/input/keyboard/keys/Key.js') return MockKbKey;
      if (id === 'phaser/src/scene/events/index.js') return { PAUSE: 'pause', SLEEP: 'sleep' };
      throw new Error(`Unexpected KeyboardPlugin require: ${id}`);
    }) as new (sceneInputPlugin: unknown) => Record<string, unknown>;
    expect(kbRegistered).toHaveLength(1);
    expect([kbRegistered[0]![0], kbRegistered[0]![2], kbRegistered[0]![3], kbRegistered[0]![4]]).toEqual([
      'KeyboardPlugin', 'keyboard', 'keyboard', 'inputKeyboard',
    ]);
    const kbPluginEvents = new TinyEmitter();
    const kbManagerEvents = new TinyEmitter();
    const kbGameEvents = new TinyEmitter();
    const kbSceneEvents = new TinyEmitter();
    let externalBlurCalls = 0;
    kbGameEvents.on('blur', () => { externalBlurCalls += 1; });
    const kbCapturesAdded: unknown[] = [];
    const kbCapturesRemoved: unknown[] = [];
    const kbQueue: Array<Record<string, unknown>> = [];
    const kbManager = {
      queue: kbQueue,
      addCapture: (c: unknown) => kbCapturesAdded.push(c),
      removeCapture: (c: unknown) => kbCapturesRemoved.push(c),
    };
    const kbHost = {
      systems: { game: { events: kbGameEvents } },
      scene: { sys: { settings: { input: { keyboard: { capture: [32] } } }, events: kbSceneEvents, canInput: () => true } },
      manager: { keyboard: kbManager, events: kbManagerEvents },
      pluginEvents: kbPluginEvents,
    };
    const kbPlugin = new SlimKeyboardPlugin(kbHost);
    kbPluginEvents.emit('boot');
    expect(kbCapturesAdded).toEqual([[32]]);
    kbPluginEvents.emit('start');
    expect((kbPlugin.isActive as () => boolean)()).toBe(true);
    const spaceKey = (kbPlugin.addKey as (k: number, cap?: boolean) => MockKbKey)(32, true);
    const wKey = (kbPlugin.addKey as (k: number, cap?: boolean) => MockKbKey)(87, false);
    expect(spaceKey.keyCode).toBe(32);
    expect(wKey.keyCode).toBe(87);
    expect((kbPlugin.addKey as (k: unknown) => unknown)(32.5)).toBeNull();
    expect((kbPlugin.addKey as (k: unknown) => unknown)(-1)).toBeNull();
    expect(() => (kbPlugin.addKey as (k: unknown) => unknown)('SPACE')).toThrow(/KeyboardPlugin\.addKey\(string\)/);
    expect(() => (kbPlugin.removeKey as (k: unknown) => unknown)('SPACE')).toThrow(/KeyboardPlugin\.removeKey\(string\)/);
    const anyEvents: string[] = [];
    (kbPlugin.on as (e: string, fn: (ev: { keyCode: number }) => void) => void)('keydown', (ev) => anyEvents.push(`anyDown:${ev.keyCode}`));
    (kbPlugin.on as (e: string, fn: (ev: { keyCode: number }) => void) => void)('keyup', (ev) => anyEvents.push(`anyUp:${ev.keyCode}`));
    kbQueue.push(
      { keyCode: 32, type: 'keydown', timeStamp: 10 },
      { keyCode: 32, type: 'keydown', timeStamp: 10 }, // duplicate event -> bailed out
      { keyCode: 32, type: 'keydown', timeStamp: 20 }, // repeat -> key.onDown runs, ANY_KEY_DOWN suppressed
      { keyCode: 32, type: 'keyup', timeStamp: 30 },
    );
    kbManagerEvents.emit('process');
    expect(kbKeyEvents).toEqual(['down:32', 'down:32', 'up:32']);
    expect(anyEvents).toEqual(['anyDown:32', 'anyUp:32']);
    kbQueue.length = 0;
    kbGameEvents.emit('blur');
    kbSceneEvents.emit('pause');
    expect(spaceKey.resetCount).toBe(2);
    // Ashtide's exact removeKey(KeyInstance, destroy=true, removeCapture=true) teardown path + numeric removeKey & addKey(KeyInstance)
    (kbPlugin.removeKey as (k: unknown, d: boolean, rc: boolean) => unknown)(spaceKey, true, true);
    expect(spaceKey.plugin).toBeNull();
    expect(spaceKey.destroyed).toBe(true);
    expect(kbCapturesRemoved).toEqual([32]);
    const reAddedKey = new MockKbKey(kbPlugin, 65);
    expect((kbPlugin.addKey as (k: unknown, cap?: boolean) => unknown)(reAddedKey, false)).toBe(reAddedKey);
    (kbPlugin.removeKey as (k: number, d: boolean, rc: boolean) => unknown)(65, true, false);
    expect(reAddedKey.destroyed).toBe(true);
    // [Audit R107 P2-2] Per-key 'keydown-*'/'keyup-*' listeners MUST fail fast instead of silently never firing
    for (const evName of ['keydown-SPACE', 'keyup-ESC']) {
      expect(() => (kbPlugin.on as (e: string, fn: () => void) => unknown)(evName, () => {})).toThrow(
        /Input\.Keyboard\.KeyboardPlugin\.on\([\s\S]*ASHTIDE_PHASER_MODE=full/,
      );
      expect(() => (kbPlugin.once as (e: string, fn: () => void) => unknown)(evName, () => {})).toThrow(
        /Input\.Keyboard\.KeyboardPlugin\.once\([\s\S]*ASHTIDE_PHASER_MODE=full/,
      );
      expect(() => (kbPlugin.addListener as (e: string, fn: () => void) => unknown)(evName, () => {})).toThrow(
        /Input\.Keyboard\.KeyboardPlugin\.addListener\([\s\S]*ASHTIDE_PHASER_MODE=full/,
      );
    }
    // [Audit R107 P1-1] Multi-scene stopPropagation() on ev0 MUST stop ev0 (NOT mutate ev1.cancelled via shared var event!)
    const sceneBEvents = new TinyEmitter();
    const sceneBPluginEvents = new TinyEmitter();
    const kbPluginB = new SlimKeyboardPlugin({
      systems: { game: { events: kbGameEvents } },
      scene: { sys: { settings: { input: {} }, events: sceneBEvents, canInput: () => true } },
      manager: { keyboard: kbManager, events: kbManagerEvents },
      pluginEvents: sceneBPluginEvents,
    });
    sceneBPluginEvents.emit('boot');
    sceneBPluginEvents.emit('start');
    const bKeyW = (kbPluginB.addKey as (k: number, cap?: boolean) => MockKbKey)(87, false);
    const bKeyE = (kbPluginB.addKey as (k: number, cap?: boolean) => MockKbKey)(69, false);
    const bAnyLog: number[] = [];
    let bStopTriggerArmed = true;
    const origBOnDown = bKeyW.onDown.bind(bKeyW);
    bKeyW.onDown = (ev: { keyCode: number; stopPropagation?: () => void }) => {
      origBOnDown(ev);
      if (bStopTriggerArmed && ev.stopPropagation) {
        bStopTriggerArmed = false;
        ev.stopPropagation();
      }
    };
    (kbPluginB.on as (e: string, fn: (ev: { keyCode: number }) => void) => void)('keydown', (ev) => bAnyLog.push(ev.keyCode));
    kbQueue.push(
      { keyCode: 87, type: 'keydown', timeStamp: 100 },
      { keyCode: 69, type: 'keydown', timeStamp: 101 },
    );
    kbManagerEvents.emit('process');
    // Scene B stopped ev0 (87) -> ev0 MUST NOT emit ANY_KEY_DOWN on B, and ev1 (69) MUST still reach B (not corrupted by ev0!)
    expect(bAnyLog).toEqual([69]);
    expect(bKeyE.isDown).toBe(true);
    kbQueue.length = 0;
    // [Audit R107 P1-2] Re-entrant queue clear & disable inside update() MUST NOT crash or dispatch remaining events
    const bKeyR = (kbPluginB.addKey as (k: number, cap?: boolean) => MockKbKey)(82, false);
    const bKeyT = (kbPluginB.addKey as (k: number, cap?: boolean) => MockKbKey)(84, false);
    let rClearedQueue = false;
    bKeyR.onDown = () => {
      rClearedQueue = true;
      kbQueue.length = 0;
      kbPluginB.enabled = false;
    };
    bAnyLog.length = 0;
    kbQueue.push(
      { keyCode: 82, type: 'keydown', timeStamp: 200 },
      { keyCode: 84, type: 'keydown', timeStamp: 201 },
    );
    expect(() => (kbPluginB.update as () => void)()).not.toThrow();
    expect(rClearedQueue).toBe(true);
    expect(bKeyT.isDown).toBe(false);
    expect(bAnyLog).toEqual([]);
    kbPluginB.enabled = true;
    // SceneEvents.SLEEP resets keys & boot({ keyboard: false }) disables plugin
    sceneBEvents.emit('sleep');
    expect(bKeyE.resetCount).toBe(1);
    const disabledKbEvents = new TinyEmitter();
    const disabledKb = new SlimKeyboardPlugin({
      ...kbHost,
      scene: { sys: { settings: { input: { keyboard: false } }, events: new TinyEmitter(), canInput: () => true } },
      pluginEvents: disabledKbEvents,
    });
    disabledKbEvents.emit('boot');
    expect(disabledKb.enabled).toBe(false);
    (disabledKb.destroy as () => void)();
    for (const prunedKbMethod of [
      'getCaptures', 'enableGlobalCapture', 'disableGlobalCapture', 'clearCaptures',
      'createCursorKeys', 'addKeys', 'createCombo', 'checkDown',
    ]) {
      expect(() => (kbPlugin[prunedKbMethod] as () => void)()).toThrow(
        new RegExp(`Input\\.Keyboard\\.KeyboardPlugin\\.${prunedKbMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    // [Audit R107 P2-3] shutdown() on plugin #1 MUST NOT strip plugin #2's shared resetKeys listener on game.events BLUR!
    const bResetBeforeA = bKeyE.resetCount;
    kbPluginEvents.emit('shutdown');
    expect(wKey.destroyed).toBe(true);
    expect(kbCapturesRemoved).toEqual([32]);
    kbGameEvents.emit('blur');
    expect(externalBlurCalls).toBe(2);
    expect(bKeyE.resetCount).toBe(bResetBeforeA + 1);
    expect(kbManagerEvents.listeners.get('process')?.length ?? 0).toBe(1);
    sceneBPluginEvents.emit('destroy');
    expect(kbManagerEvents.listeners.get('process')?.length ?? 0).toBe(0);
    // Pre-boot destroy() detaches BOOT/START listeners cleanly and is idempotent
    const preKbPluginEvents = new TinyEmitter();
    const preKbPlugin = new SlimKeyboardPlugin({ ...kbHost, pluginEvents: preKbPluginEvents });
    (preKbPlugin.destroy as () => void)();
    expect(preKbPluginEvents.listeners.get('boot')?.length ?? 0).toBe(0);
    expect(preKbPluginEvents.listeners.get('start')?.length ?? 0).toBe(0);
    expect(() => (preKbPlugin.destroy as () => void)()).not.toThrow();
    kbPluginEvents.emit('destroy');
    expect(kbPlugin.manager).toBeNull();

    // [Audit R158 4.1..4.4] KeyboardPlugin pre-boot/BOOT destroy safety, Array.prototype keyCode guard, queue snapshot, and teardown exception isolation
    {
      // 4.1a: Pre-boot InputPlugin.destroy() destroys KeyboardPlugin immediately (no orphan leak)
      const r41aPlugEv = new TinyEmitter();
      const r41aHost = { ...kbHost, pluginEvents: r41aPlugEv, _destroyed: false };
      const r41aKb = new SlimKeyboardPlugin(r41aHost);
      const r41aKey = (r41aKb.addKey as (k: number, c: boolean) => MockKbKey)(65, false);
      r41aHost._destroyed = true;
      r41aPlugEv.emit('destroy');
      expect(r41aKey.destroyed).toBe(true);
      expect(r41aKb.sceneInputPlugin).toBeNull();
      expect(r41aKb.manager).toBeNull();
      expect(r41aPlugEv.listeners.get('boot')?.length ?? 0).toBe(0);

      // 4.1b: Re-entrant InputPlugin destroy ahead of kb.boot() prevents addCapture & listener leak
      const r41bPlugEv = new TinyEmitter();
      const r41bCaptures: unknown[] = [];
      const r41bHost = {
        ...kbHost,
        manager: { keyboard: { queue: [], addCapture: (c: unknown) => r41bCaptures.push(c), removeCapture: () => {} }, events: new TinyEmitter() },
        pluginEvents: r41bPlugEv,
        _destroyed: false,
      };
      r41bPlugEv.once('boot', () => {
        r41bHost._destroyed = true;
        r41bPlugEv.emit('destroy');
      });
      const r41bKb = new SlimKeyboardPlugin(r41bHost);
      r41bPlugEv.emit('boot');
      expect(r41bCaptures).toEqual([]);
      expect(r41bPlugEv.listeners.get('destroy')?.length ?? 0).toBe(0);
      expect(r41bKb.sceneInputPlugin).toBeNull();

      // 4.2 & 4.4: Array.prototype keyCode ('push'/'toString'/'constructor'/'length') MUST NOT throw; re-entrant queue.push during update() terminates at initial len
      const r42Queue: Array<Record<string, unknown>> = [];
      const r42PlugEv = new TinyEmitter();
      const r42MgrEv = new TinyEmitter();
      const r42GameEv = new TinyEmitter();
      const r42SceneEv = new TinyEmitter();
      const r42Kb = new SlimKeyboardPlugin({
        systems: { game: { events: r42GameEv } },
        scene: { sys: { settings: { input: {} }, events: r42SceneEv, canInput: () => true } },
        manager: { keyboard: { queue: r42Queue, addCapture: () => {}, removeCapture: () => {} }, events: r42MgrEv },
        pluginEvents: r42PlugEv,
      });
      r42PlugEv.emit('boot');
      r42PlugEv.emit('start');
      const r42KeyA = (r42Kb.addKey as (k: number, c: boolean) => MockKbKey)(65, false);
      let anyDownCount = 0;
      (r42Kb.on as (e: string, fn: () => void) => void)('keydown', () => {
        anyDownCount += 1;
        // Re-entrant push during update() MUST NOT cause infinite loop (stock Phaser snapshots len)
        if (anyDownCount <= 20) {
          r42Queue.push({ keyCode: 66, type: 'keydown', timeStamp: 900 + anyDownCount });
        }
      });
      r42Queue.push(
        { keyCode: 'push', type: 'keydown', timeStamp: 1 },
        { keyCode: 'toString', type: 'keyup', timeStamp: 2 },
        { keyCode: 'constructor', type: 'keydown', timeStamp: 3 },
        { keyCode: 'length', type: 'keydown', timeStamp: 4 },
        { keyCode: 65, type: 'keydown', timeStamp: 5 },
      );
      expect(() => (r42Kb.update as () => void)()).not.toThrow();
      expect(r42KeyA.isDown).toBe(true);
      expect(anyDownCount).toBe(4); // 'push', 'constructor', 'length', 65 — NOT the re-entrantly pushed 66s!

      // 4.3: Throwing key[65].destroy() during destroy() still destroys key[66], detaches ALL listeners (incl. MANAGER_PROCESS even if sceneInputPlugin.manager was nulled), nulls all refs, and rethrows first error
      const r42KeyB = (r42Kb.addKey as (k: number, c: boolean) => MockKbKey)(66, false);
      let keyBDestroyed = 0;
      r42KeyA.destroy = () => { throw new Error('kb-keyA-boom'); };
      r42KeyB.destroy = () => { keyBDestroyed += 1; throw new Error('kb-keyB-secondary'); };
      (r42Kb.sceneInputPlugin as Record<string, unknown>).manager = null;
      expect(() => (r42Kb.destroy as () => void)()).toThrow('kb-keyA-boom');
      expect(keyBDestroyed).toBe(1);
      expect(r42MgrEv.listeners.get('process')?.length ?? 0).toBe(0);
      expect(r42GameEv.listeners.get('blur')?.length ?? 0).toBe(0);
      expect(r42SceneEv.listeners.get('pause')?.length ?? 0).toBe(0);
      expect(r42SceneEv.listeners.get('sleep')?.length ?? 0).toBe(0);
      expect(r42PlugEv.listeners.get('boot')?.length ?? 0).toBe(0);
      expect(r42PlugEv.listeners.get('start')?.length ?? 0).toBe(0);
      expect(r42PlugEv.listeners.get('shutdown')?.length ?? 0).toBe(0);
      expect(r42PlugEv.listeners.get('destroy')?.length ?? 0).toBe(0);
      expect([r42Kb.game, r42Kb.scene, r42Kb.settings, r42Kb.sceneInputPlugin, r42Kb.manager]).toEqual([
        null, null, null, null, null,
      ]);
      expect(r42Kb.keys).toEqual([]);
    }

    // [R162 B-8 P2] KeyboardPlugin.destroy() guards re-entrancy via _destroying/_destroyed during pluginEvents.off AND key.destroy()
    {
      // Case 1: Re-entrant destroy() inside pluginEvents.off while all refs are still non-null MUST NOT recurse or double-run shutdown()
      const b8OffPlugEv = new TinyEmitter();
      const b8OffMgrEv = new TinyEmitter();
      const b8OffGameEv = new TinyEmitter();
      const b8OffSceneEv = new TinyEmitter();
      const b8OffKb = new SlimKeyboardPlugin({
        systems: { game: { events: b8OffGameEv } },
        scene: { sys: { settings: { input: {} }, events: b8OffSceneEv, canInput: () => true } },
        manager: { keyboard: { queue: [], addCapture: () => {}, removeCapture: () => {} }, events: b8OffMgrEv },
        pluginEvents: b8OffPlugEv,
      });
      b8OffPlugEv.emit('boot');
      b8OffPlugEv.emit('start');
      let b8ShutdownCount = 0;
      const origB8Shutdown = b8OffKb.shutdown as () => void;
      b8OffKb.shutdown = function (this: Record<string, unknown>) {
        b8ShutdownCount += 1;
        return origB8Shutdown.call(this);
      };
      const origB8Off = b8OffPlugEv.off.bind(b8OffPlugEv);
      let b8Reentered = 0;
      b8OffPlugEv.off = (ev: string, fn: (...args: unknown[]) => void, ctx?: unknown) => {
        origB8Off(ev, fn, ctx);
        if (b8Reentered < 5) {
          b8Reentered += 1;
          (b8OffKb.destroy as () => void)();
        }
        return b8OffPlugEv;
      };
      expect(() => (b8OffKb.destroy as () => void)()).not.toThrow();
      expect(b8ShutdownCount).toBe(1);
      expect(b8OffKb._destroyed).toBe(true);
      expect(b8OffKb._destroying).toBe(false);
      expect(b8OffKb.sceneInputPlugin).toBeNull();
      expect(() => (b8OffKb.destroy as () => void)()).not.toThrow();
      expect(() => (b8OffKb.boot as () => void)()).not.toThrow();
      expect(() => (b8OffKb.start as () => void)()).not.toThrow();

      // Case 2: Re-entrant destroy() inside keyA.destroy() during shutdown() MUST NOT recurse, still destroys keyB, nulls refs, and rethrows first error
      const b8KeyPlugEv = new TinyEmitter();
      const b8KeyKb = new SlimKeyboardPlugin({
        systems: { game: { events: new TinyEmitter() } },
        scene: { sys: { settings: { input: {} }, events: new TinyEmitter(), canInput: () => true } },
        manager: { keyboard: { queue: [], addCapture: () => {}, removeCapture: () => {} }, events: new TinyEmitter() },
        pluginEvents: b8KeyPlugEv,
      });
      b8KeyPlugEv.emit('boot');
      b8KeyPlugEv.emit('start');
      const b8KeyA = (b8KeyKb.addKey as (k: number, c: boolean) => MockKbKey)(65, false);
      const b8KeyB = (b8KeyKb.addKey as (k: number, c: boolean) => MockKbKey)(66, false);
      let b8KeyACalls = 0;
      let b8KeyBCalls = 0;
      let b8KeyShutdownCalls = 0;
      const origB8KeyShutdown = b8KeyKb.shutdown as () => void;
      b8KeyKb.shutdown = function (this: Record<string, unknown>) {
        b8KeyShutdownCalls += 1;
        return origB8KeyShutdown.call(this);
      };
      b8KeyA.destroy = () => {
        b8KeyACalls += 1;
        (b8KeyKb.destroy as () => void)();
        throw new Error('b8-keyA-reentrant-boom');
      };
      b8KeyB.destroy = () => {
        b8KeyBCalls += 1;
      };
      expect(() => (b8KeyKb.destroy as () => void)()).toThrow('b8-keyA-reentrant-boom');
      expect(b8KeyACalls).toBe(1);
      expect(b8KeyBCalls).toBe(1);
      expect(b8KeyShutdownCalls).toBe(1);
      expect(b8KeyKb._destroyed).toBe(true);
      expect(b8KeyKb._destroying).toBe(false);
      expect(b8KeyKb.manager).toBeNull();
      expect(() => (b8KeyKb.destroy as () => void)()).not.toThrow();
    }

    // 16. Round-4K-1: Execute phaser-slim-text-style.cjs & phaser-slim-text.cjs in VM
    const textSlimResolve = (
      createPhaserSlimInternalsPlugin(customRoot).resolveId as (
        source: string,
        importer?: string,
      ) => Promise<string | null>
    );
    expect(await textSlimResolve('phaser/src/gameobjects/text/Text.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-text.cjs').replace(/\\/g, '/'),
    );
    expect(await textSlimResolve('phaser/src/gameobjects/text/TextStyle.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-text-style.cjs').replace(/\\/g, '/'),
    );
    expect(
      await textSlimResolve(
        './TextStyle',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/gameobjects/text/Text.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-text-style.cjs').replace(/\\/g, '/'));

    const realPhaserClass = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'), () => ({}));
    const realPhaserGetValue = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/GetValue.js'),
      () => ({}),
    );
    const realGetTextSize = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/text/GetTextSize.js'),
      () => ({}),
    );

    // 16a. phaser-slim-text-style.cjs
    let measureTextCalls = 0;
    const observedMeasuredFonts: string[] = [];
    const mockMeasureText = (styleObj: Record<string, unknown>) => {
      measureTextCalls += 1;
      // [Audit R109 P2] Verify _font, testString, baselineX, and baselineY are synced BEFORE MeasureText(this) runs
      const expectedFont = [styleObj.fontStyle, styleObj.fontSize, styleObj.fontFamily].join(' ').trim();
      expect(styleObj._font).toBe(expectedFont);
      expect(typeof styleObj.testString).toBe('string');
      expect(styleObj.baselineX).toBe(1.2);
      expect(styleObj.baselineY).toBe(1.4);
      observedMeasuredFonts.push(String(styleObj._font));
      const fs = Number.parseFloat(String(styleObj.fontSize ?? '16px')) || 16;
      return { ascent: Math.round(fs * 0.8), descent: Math.round(fs * 0.2), fontSize: fs };
    };
    // [Audit R109 P1 #1] Load SlimTextStyle with an Object.create counter inside its VM realm to prove 0 heap-map allocations on setStyle() hot path
    let textStyleObjectCreateCalls = 0;
    const textStyleVmCtx = createContext({});
    runInContext(
      `var __origObjectCreate = Object.create; Object.create = function () { __onObjectCreate(); return __origObjectCreate.apply(Object, arguments); };`,
      Object.assign(textStyleVmCtx, {
        __onObjectCreate: () => {
          textStyleObjectCreateCalls += 1;
        },
      }),
    );
    const textStyleMod: { exports: unknown } = { exports: {} };
    (
      runInContext(
        `(function(require, module, exports) {\n${readFileSync(PHASER_SLIM_TEXT_STYLE, 'utf8')}\n})`,
        textStyleVmCtx,
      ) as (req: (id: string) => unknown, m: unknown, e: unknown) => void
    )(
      (id) => {
        if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
        if (id === 'phaser/src/utils/object/GetValue.js') return realPhaserGetValue;
        if (id === 'phaser/src/gameobjects/text/MeasureText.js') return mockMeasureText;
        if (id === './phaser-slim-unsupported.cjs') return loadSlimUnsupportedInContext(textStyleVmCtx);
        throw new Error(`Unexpected TextStyle require: ${id}`);
      },
      textStyleMod,
      textStyleMod.exports,
    );
    const SlimTextStyle = textStyleMod.exports as new (text: unknown, style?: unknown) => Record<string, unknown>;
    const realGetAdvancedValue = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/GetAdvancedValue.js'),
      (id) => {
        if (id === './GetValue') return realPhaserGetValue;
        if (id === '../../math') return {};
        throw new Error(`Unexpected GetAdvancedValue require: ${id}`);
      },
    );
    const StockTextStyle = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/text/TextStyle.js'),
      (id) => {
        if (id === '../../utils/Class') return realPhaserClass;
        if (id === '../../utils/object/GetAdvancedValue') return realGetAdvancedValue;
        if (id === '../../utils/object/GetValue') return realPhaserGetValue;
        if (id === './MeasureText') return mockMeasureText;
        throw new Error(`Unexpected stock TextStyle require: ${id}`);
      },
    ) as new (text: unknown, style?: unknown) => Record<string, unknown>;

    let parentUpdateTextCalls = 0;
    const fakeTextParent = {
      updateText: () => {
        parentUpdateTextCalls += 1;
        return fakeTextParent;
      },
    };
    const defaultStyle = new SlimTextStyle(fakeTextParent);
    expect(measureTextCalls).toBe(1);
    expect(parentUpdateTextCalls).toBe(0);
    // Exact 26 stock defaults including stock TextStyle.js:34 & AshtideScene.ts:11047 testString codepoints
    expect(defaultStyle.fontFamily).toBe('Courier');
    expect(defaultStyle.fontSize).toBe('16px');
    expect(defaultStyle.fontStyle).toBe('');
    expect(defaultStyle.backgroundColor).toBeNull();
    expect(defaultStyle.color).toBe('#fff');
    expect(defaultStyle.stroke).toBe('#fff');
    expect(defaultStyle.strokeThickness).toBe(0);
    expect(defaultStyle.shadowOffsetX).toBe(0);
    expect(defaultStyle.shadowOffsetY).toBe(0);
    expect(defaultStyle.shadowColor).toBe('#000');
    expect(defaultStyle.shadowBlur).toBe(0);
    expect(defaultStyle.shadowStroke).toBe(false);
    expect(defaultStyle.shadowFill).toBe(false);
    expect(defaultStyle.align).toBe('left');
    expect(defaultStyle.maxLines).toBe(0);
    expect(defaultStyle.fixedWidth).toBe(0);
    expect(defaultStyle.fixedHeight).toBe(0);
    expect(defaultStyle.resolution).toBe(0);
    expect(defaultStyle.rtl).toBe(false);
    expect(defaultStyle.testString).toBe('|M\u00c3\u2030qgy');
    expect(defaultStyle.baselineX).toBe(1.2);
    expect(defaultStyle.baselineY).toBe(1.4);
    expect(defaultStyle.wordWrapWidth).toBeNull();
    expect(defaultStyle.wordWrapCallback).toBeNull();
    expect(defaultStyle.wordWrapCallbackScope).toBeNull();
    expect(defaultStyle.wordWrapUseAdvanced).toBe(false);
    expect(defaultStyle._font).toBe('16px Courier');

    // Stock parity: numeric fontSize, nested frozen shadow toggling (incl. falsy 0/false), fill alias, metrics bypass,
    // GetAdvancedValue null fallback vs wordWrapCallback null clearing, and CanvasGradient-like fill object
    const critShadow = Object.freeze({
      offsetX: 0,
      offsetY: 2.5,
      color: '#111',
      blur: 0,
      stroke: true,
      fill: true,
    });
    const resetShadow = Object.freeze({
      offsetX: 0,
      offsetY: 0,
      color: '#000',
      blur: 0,
      stroke: false,
      fill: false,
    });
    const wrapCb = (t: string) => t;
    const wrapScope = { tag: 'scope' };
    const preMetrics = { ascent: 20, descent: 6, fontSize: 26 };
    measureTextCalls = 0;
    parentUpdateTextCalls = 0;
    expect(
      (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
        {
          fontFamily: 'Bahnschrift',
          fontSize: 26,
          fontStyle: '900',
          fill: '#fbbf24',
          backgroundColor: '#12141a',
          stroke: '#000',
          strokeThickness: 6,
          resolution: 2,
          align: 'center',
          shadow: critShadow,
          wordWrap: { width: 428, callback: wrapCb, callbackScope: wrapScope },
          metrics: preMetrics,
        },
        false,
        false,
      ),
    ).toBe(fakeTextParent);
    expect(measureTextCalls).toBe(0);
    expect(parentUpdateTextCalls).toBe(0);
    expect(defaultStyle.fontSize).toBe('26px');
    expect(defaultStyle._font).toBe('900 26px Bahnschrift');
    expect(defaultStyle.color).toBe('#fbbf24');
    expect(defaultStyle.shadowOffsetY).toBe(2.5);
    expect(defaultStyle.shadowStroke).toBe(true);
    expect(defaultStyle.shadowFill).toBe(true);
    expect(defaultStyle.wordWrapWidth).toBe(428);
    expect(defaultStyle.wordWrapCallback).toBe(wrapCb);
    expect(defaultStyle.wordWrapCallbackScope).toBe(wrapScope);
    const copiedMetrics = (defaultStyle.getTextMetrics as () => Record<string, number>)();
    expect(copiedMetrics).toEqual(preMetrics);
    expect(copiedMetrics).not.toBe(defaultStyle.metrics);

    // Toggle shadow back to falsy defaults + phaserDamageNumbers null-metrics forced MeasureText with updateText=false
    defaultStyle.metrics = null;
    (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
      {
        shadow: resetShadow,
        color: null,
        backgroundColor: null,
        wordWrap: { width: 0, callback: null, callbackScope: null },
        metrics: undefined,
      },
      false,
      false,
    );
    expect(measureTextCalls).toBe(1);
    expect(parentUpdateTextCalls).toBe(0);
    expect(defaultStyle.shadowOffsetY).toBe(0);
    expect(defaultStyle.shadowStroke).toBe(false);
    expect(defaultStyle.shadowFill).toBe(false);
    // GetAdvancedValue null fallback preserves prior color & backgroundColor when setDefaults=false,
    // while GetValue for wordWrapCallback/Scope accepts explicit null to clear them
    expect(defaultStyle.color).toBe('#fbbf24');
    expect(defaultStyle.backgroundColor).toBe('#12141a');
    expect(defaultStyle.wordWrapCallback).toBeNull();
    expect(defaultStyle.wordWrapCallbackScope).toBeNull();

    // CanvasGradient-like plain object (without randInt/randFloat) passes through cleanly
    const fakeGradient = { addColorStop: () => undefined };
    (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
      { color: fakeGradient, metrics: preMetrics },
      false,
      false,
    );
    expect(defaultStyle.color).toBe(fakeGradient);

    // Live style mutators & Canvas2D sync helpers
    (defaultStyle.setFontSize as (sz: number | string) => unknown)(26);
    expect(measureTextCalls).toBe(1); // unchanged '26px' -> no-op
    expect(parentUpdateTextCalls).toBe(0);
    (defaultStyle.setFontSize as (sz: number | string) => unknown)(18);
    expect(defaultStyle.fontSize).toBe('18px');
    expect(defaultStyle._font).toBe('900 18px Bahnschrift');
    expect(measureTextCalls).toBe(2);
    expect(parentUpdateTextCalls).toBe(1);
    (defaultStyle.setBackgroundColor as (c: string | null) => unknown)(null);
    expect(defaultStyle.backgroundColor).toBeNull();
    (defaultStyle.setColor as (c: string) => unknown)('#e2e8f0');
    expect(defaultStyle.color).toBe('#e2e8f0');
    (defaultStyle.setResolution as (r: number) => unknown)(3);
    expect(defaultStyle.resolution).toBe(3);
    expect(parentUpdateTextCalls).toBe(4);

    const styleCtx: Record<string, unknown> = {};
    (defaultStyle.syncFont as (c: unknown, ctx: Record<string, unknown>) => void)(null, styleCtx);
    expect(styleCtx.font).toBe('900 18px Bahnschrift');
    (defaultStyle.syncStyle as (c: unknown, ctx: Record<string, unknown>) => void)(null, styleCtx);
    expect(styleCtx.textBaseline).toBe('alphabetic');
    expect(styleCtx.fillStyle).toBe('#e2e8f0');
    expect(styleCtx.strokeStyle).toBe('#000');
    expect(styleCtx.lineWidth).toBe(6);
    expect(styleCtx.lineCap).toBe('round');
    expect(styleCtx.lineJoin).toBe('round');
    defaultStyle.shadowOffsetX = 1;
    defaultStyle.shadowOffsetY = 2;
    defaultStyle.shadowColor = '#222';
    defaultStyle.shadowBlur = 4;
    (defaultStyle.syncShadow as (ctx: Record<string, unknown>, on: boolean) => void)(styleCtx, true);
    expect([styleCtx.shadowOffsetX, styleCtx.shadowOffsetY, styleCtx.shadowColor, styleCtx.shadowBlur]).toEqual([
      1, 2, '#222', 4,
    ]);
    (defaultStyle.syncShadow as (ctx: Record<string, unknown>, on: boolean) => void)(styleCtx, false);
    expect([styleCtx.shadowOffsetX, styleCtx.shadowOffsetY, styleCtx.shadowColor, styleCtx.shadowBlur]).toEqual([
      0, 0, 0, 0,
    ]);

    // [Audit R109 P1 #1] Hot-path setStyle() MUST allocate 0 Object.create() maps (phaserDamageNumbers reuse loop)
    const objCreateBeforeHotPath = textStyleObjectCreateCalls;
    for (let i = 0; i < 16; i += 1) {
      (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
        {
          fontSize: i % 2 === 0 ? '26px' : '32px',
          color: i % 2 === 0 ? '#fde047' : '#e2e8f0',
          shadow: i % 2 === 0 ? critShadow : resetShadow,
          metrics: preMetrics,
        },
        false,
        false,
      );
    }
    expect(textStyleObjectCreateCalls - objCreateBeforeHotPath).toBe(0);
    // Restore expected state after hot-path check
    (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
      { fontSize: '18px', color: '#e2e8f0', align: 'center', shadow: resetShadow, metrics: preMetrics },
      false,
      false,
    );

    // [Audit R109 P3 #5] Explicit { font: undefined } must NOT throw (matches stock TextStyle.js)
    expect(() =>
      (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
        { font: undefined, color: '#cbd5e1', metrics: preMetrics },
        false,
        false,
      ),
    ).not.toThrow();
    expect(defaultStyle.color).toBe('#cbd5e1');
    (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
      { color: '#e2e8f0', metrics: preMetrics },
      false,
      false,
    );

    // [Audit R109 P1 #1] Re-entrant setStyle() invoked from a style property getter must not corrupt outer staging
    const reentrantStyle: Record<string, unknown> = { color: '#38bdf8', metrics: preMetrics };
    let reentrantTriggered = false;
    Object.defineProperty(reentrantStyle, 'strokeThickness', {
      enumerable: true,
      get() {
        if (!reentrantTriggered) {
          reentrantTriggered = true;
          (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
            { color: '#ff0000', strokeThickness: 9, metrics: preMetrics },
            false,
            false,
          );
        }
        return 4;
      },
    });
    (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(reentrantStyle, false, false);
    expect(reentrantTriggered).toBe(true);
    expect(defaultStyle.color).toBe('#38bdf8');
    expect(defaultStyle.strokeThickness).toBe(4);
    (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(
      { color: '#e2e8f0', strokeThickness: 6, metrics: preMetrics },
      false,
      false,
    );

    // [Audit R109 P2 #4] Differential parity vs stock Phaser 3.90 TextStyle.js across live config & mutator sequence
    const stockParent = { updateText: () => stockParent };
    const slimParityParent = { updateText: () => slimParityParent };
    const parityInit = {
      fontFamily: 'Bahnschrift',
      fontSize: 22,
      fontStyle: 'bold',
      fill: '#fde047',
      backgroundColor: '#111827',
      stroke: '#000',
      strokeThickness: 5,
      align: 'right',
      resolution: 2,
      shadow: critShadow,
      wordWrap: { width: 320, callback: wrapCb, callbackScope: wrapScope },
    };
    const stockStyleInst = new StockTextStyle(stockParent, parityInit);
    const slimStyleInst = new SlimTextStyle(slimParityParent, parityInit);
    const parityKeys = [
      'fontFamily',
      'fontSize',
      'fontStyle',
      'backgroundColor',
      'color',
      'stroke',
      'strokeThickness',
      'shadowOffsetX',
      'shadowOffsetY',
      'shadowColor',
      'shadowBlur',
      'shadowStroke',
      'shadowFill',
      'align',
      'maxLines',
      'fixedWidth',
      'fixedHeight',
      'resolution',
      'rtl',
      'testString',
      'baselineX',
      'baselineY',
      'wordWrapWidth',
      'wordWrapCallback',
      'wordWrapCallbackScope',
      'wordWrapUseAdvanced',
      '_font',
      'metrics',
    ] as const;
    for (const k of parityKeys) {
      expect(slimStyleInst[k], `initial stock TextStyle parity mismatch for "${k}"`).toEqual(stockStyleInst[k]);
    }
    const parityPatch = {
      fontSize: '15px',
      color: null,
      backgroundColor: null,
      shadow: resetShadow,
      metrics: preMetrics,
    };
    (stockStyleInst.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(parityPatch, false, false);
    (slimStyleInst.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(parityPatch, false, false);
    for (const k of parityKeys) {
      expect(slimStyleInst[k], `patched stock TextStyle parity mismatch for "${k}"`).toEqual(stockStyleInst[k]);
    }

    // [Audit R109 P1 #3] Fail-loud unsupported style options (incl. wordWrapWidth without callback & letterSpacing) must NOT mutate existing TextStyle fields
    for (const [badStyle, expectedPattern] of [
      [{ color: '#00ff00', rtl: true }, /GameObjects\.TextStyle\.rtl[\s\S]*ASHTIDE_PHASER_MODE=full/],
      [{ color: '#00ff00', align: 'justify' }, /GameObjects\.TextStyle\.align:justify[\s\S]*ASHTIDE_PHASER_MODE=full/],
      [{ color: '#00ff00', font: 'bold 20px Arial' }, /GameObjects\.TextStyle\.setFont[\s\S]*ASHTIDE_PHASER_MODE=full/],
      [{ color: '#00ff00', wordWrap: { width: 120 } }, /GameObjects\.TextStyle\.basicWordWrap[\s\S]*ASHTIDE_PHASER_MODE=full/],
      [
        { color: '#00ff00', wordWrap: { width: 120, useAdvancedWrap: true } },
        /GameObjects\.TextStyle\.advancedWordWrap[\s\S]*ASHTIDE_PHASER_MODE=full/,
      ],
      [{ color: '#00ff00', letterSpacing: 2 }, /GameObjects\.TextStyle\.letterSpacing[\s\S]*ASHTIDE_PHASER_MODE=full/],
      [{ color: ['#f00', '#0f0'] }, /GameObjects\.TextStyle\.GetAdvancedValue\(color\)/],
      [{ fontSize: () => '12px' }, /GameObjects\.TextStyle\.GetAdvancedValue\(fontSize\)/],
      [{ strokeThickness: { randInt: [1, 4] } }, /GameObjects\.TextStyle\.GetAdvancedValue\(strokeThickness\)/],
      [{ strokeThickness: { randFloat: [1, 4] } }, /GameObjects\.TextStyle\.GetAdvancedValue\(strokeThickness\)/],
    ] as const) {
      expect(() =>
        (defaultStyle.setStyle as (s: unknown, u?: boolean, d?: boolean) => unknown)(badStyle, false, false),
      ).toThrow(expectedPattern);
      expect(defaultStyle.color).toBe('#e2e8f0');
      expect(defaultStyle.rtl).toBe(false);
      expect(defaultStyle.align).toBe('center');
      expect(defaultStyle.wordWrapWidth).toBe(0);
    }

    // All 18 pruned TextStyle methods fail loud
    for (const prunedStyleMethod of [
      'setFont',
      'setFontFamily',
      'setFontStyle',
      'setTestString',
      'setFixedSize',
      'setFill',
      'setStroke',
      'setShadow',
      'setShadowOffset',
      'setShadowColor',
      'setShadowBlur',
      'setShadowStroke',
      'setShadowFill',
      'setWordWrapWidth',
      'setWordWrapCallback',
      'setAlign',
      'setMaxLines',
      'toJSON',
    ]) {
      expect(() => (defaultStyle[prunedStyleMethod] as () => void)()).toThrow(
        new RegExp(`GameObjects\\.TextStyle\\.${prunedStyleMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // Post-destroy safety
    (defaultStyle.destroy as () => void)();
    expect(defaultStyle.parent).toBeUndefined();
    expect(() => (defaultStyle.update as (recalc: boolean) => unknown)(false)).not.toThrow();

    // 16b. phaser-slim-text.cjs
    const poolCreated: Array<Record<string, unknown>> = [];
    const poolRemoved: Array<Record<string, unknown>> = [];
    let nextTextUuid = 1;
    const makeFakeCanvas = () => {
      const drawOps: Array<Record<string, unknown>> = [];
      const ctx: Record<string, unknown> = {
        font: '',
        direction: '',
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 0,
        lineCap: '',
        lineJoin: '',
        textBaseline: '',
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        shadowColor: 0,
        shadowBlur: 0,
        measureText: (s: string) => ({ width: s.length * 10 }),
        clearRect: (...args: unknown[]) => drawOps.push({ op: 'clearRect', args }),
        save: () => drawOps.push({ op: 'save' }),
        restore: () => drawOps.push({ op: 'restore' }),
        scale: (sx: number, sy: number) => drawOps.push({ op: 'scale', sx, sy }),
        translate: (tx: number, ty: number) => drawOps.push({ op: 'translate', tx, ty }),
        fillRect: (...args: unknown[]) => drawOps.push({ op: 'fillRect', fillStyle: ctx.fillStyle, args }),
        strokeText: (str: string, x: number, y: number) =>
          drawOps.push({
            op: 'strokeText',
            str,
            x,
            y,
            shadowOffsetY: ctx.shadowOffsetY,
            strokeStyle: ctx.strokeStyle,
            lineWidth: ctx.lineWidth,
          }),
        fillText: (str: string, x: number, y: number) =>
          drawOps.push({
            op: 'fillText',
            str,
            x,
            y,
            shadowOffsetY: ctx.shadowOffsetY,
            fillStyle: ctx.fillStyle,
          }),
      };
      return { width: 1, height: 1, dir: '', _ctx: ctx, _ops: drawOps };
    };
    const fakeCanvasPool = {
      create: () => {
        const c = makeFakeCanvas();
        poolCreated.push(c);
        return c;
      },
      remove: (c: Record<string, unknown>) => {
        poolRemoved.push(c);
      },
    };
    const noopMixin = {};
    const FakeGameObject = function (this: Record<string, unknown>, scene: unknown, type: string) {
      this.scene = scene;
      this.type = type;
      this.originX = 0;
      this.originY = 0;
      this.displayOriginX = 0;
      this.displayOriginY = 0;
      this.setPosition = (x: number, y: number) => {
        this.x = x;
        this.y = y;
        return this;
      };
      this.setOrigin = (ox: number, oy: number) => {
        this.originX = ox;
        this.originY = oy;
        return this;
      };
      this.updateDisplayOrigin = () => {
        this.displayOriginX = (this.originX as number) * (this.width as number);
        this.displayOriginY = (this.originY as number) * (this.height as number);
        return this;
      };
      this.initPipeline = () => true;
      this.initPostPipeline = () => undefined;
      this.resetCropObject = () => ({ u0: 0, v0: 0, u1: 1, v1: 1 });
    };
    const SlimText = runCjsStub(PHASER_SLIM_TEXT, (id) => {
      if (id === 'phaser/src/display/canvas/CanvasPool.js') return fakeCanvasPool;
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/gameobjects/components/index.js') {
        return {
          Alpha: noopMixin,
          BlendMode: noopMixin,
          ComputedSize: noopMixin,
          Crop: noopMixin,
          Depth: noopMixin,
          Flip: noopMixin,
          GetBounds: noopMixin,
          Mask: noopMixin,
          Origin: noopMixin,
          Pipeline: noopMixin,
          PostPipeline: noopMixin,
          ScrollFactor: noopMixin,
          Tint: noopMixin,
          Transform: noopMixin,
          Visible: noopMixin,
        };
      }
      if (id === 'phaser/src/gameobjects/GameObject.js') return FakeGameObject;
      if (id === 'phaser/src/gameobjects/text/GetTextSize.js') return realGetTextSize;
      if (id === 'phaser/src/utils/object/GetValue.js') return realPhaserGetValue;
      if (id === 'phaser/src/gameobjects/text/TextRender.js') return noopMixin;
      if (id === 'phaser/src/gameobjects/text/TextStyle.js') return SlimTextStyle;
      if (id === 'phaser/src/utils/string/UUID.js') return () => `uuid-${nextTextUuid++}`;
      throw new Error(`Unexpected Text require: ${id}`);
    }) as new (scene: unknown, x?: number, y?: number, text?: unknown, style?: unknown) => Record<
      string,
      unknown
    >;

    const makeTextScene = (webgl: boolean) => {
      const deletedTextures: unknown[] = [];
      const uploads: Array<{ canvas: unknown; prevTex: unknown; noFlip: boolean }> = [];
      const createdTextures: Array<Record<string, unknown>> = [];
      let nextGlId = 1;
      const renderer = webgl
        ? {
            gl: { webgl: true },
            deleteTexture: (t: unknown) => deletedTextures.push(t),
            canvasToTexture: (canvas: unknown, prevTex: unknown, noFlip: boolean) => {
              uploads.push({ canvas, prevTex, noFlip });
              return prevTex ?? { id: `gl-${nextGlId++}` };
            },
          }
        : {};
      const scene = {
        sys: {
          renderer,
          textures: {
            addCanvas: (key: string, canvas: Record<string, unknown>) => {
              const initGl = webgl ? { id: `init-gl-${nextGlId++}` } : null;
              const frame = {
                width: 1,
                height: 1,
                source: { resolution: 1, glTexture: initGl as unknown },
                setSize: function (w: number, h: number) {
                  this.width = w;
                  this.height = h;
                },
              };
              const tex = {
                key,
                context: canvas._ctx,
                destroyedCount: 0,
                get: () => frame,
                destroy: function () {
                  this.destroyedCount += 1;
                  frame.source = null as unknown as typeof frame.source;
                },
              };
              createdTextures.push(tex);
              return tex;
            },
          },
        },
      };
      return { scene, deletedTextures, uploads, createdTextures };
    };

    // Fail-fast unsupported ctor options MUST NOT leak CanvasPool canvases or TextureManager CanvasTextures
    const leakCheckEnv = makeTextScene(true);
    const createdBeforeFail = poolCreated.length;
    for (const [badCtorStyle, expectedErr] of [
      [{ rtl: true }, /GameObjects\.TextStyle\.rtl/],
      [{ align: 'justify' }, /GameObjects\.TextStyle\.align:justify/],
      [{ letterSpacing: 2 }, /GameObjects\.Text(?:Style)?\.(?:setLetterSpacing|letterSpacing)/],
      [{ wordWrap: { width: 120 } }, /GameObjects\.Text(?:Style)?\.basicWordWrap/],
      [{ wordWrap: { width: 120, useAdvancedWrap: true } }, /GameObjects\.Text(?:Style)?\.advancedWordWrap/],
    ] as const) {
      expect(() => new SlimText(leakCheckEnv.scene, 0, 0, 'fail', badCtorStyle)).toThrow(expectedErr);
    }
    expect(poolCreated.length).toBe(createdBeforeFail);
    expect(leakCheckEnv.createdTextures).toHaveLength(0);

    // [Audit R109 P1 #2] Post-allocation throws inside Text ctor (wordWrapCallback throw/null, throwing toString, throwing padding getter)
    // MUST roll back via preDestroy() with zero leaked CanvasPool entries or TextureManager CanvasTextures
    const postAllocEnv = makeTextScene(true);
    const createdBeforePostAlloc = poolCreated.length;
    const removedBeforePostAlloc = poolRemoved.length;
    expect(
      () =>
        new SlimText(postAllocEnv.scene, 0, 0, 'boom', {
          wordWrap: {
            width: 100,
            callback: () => {
              throw new Error('wrap-cb-boom');
            },
          },
        }),
    ).toThrow('wrap-cb-boom');
    expect(
      () =>
        new SlimText(postAllocEnv.scene, 0, 0, 'boom', {
          wordWrap: { width: 100, callback: () => null },
        }),
    ).toThrow(/Cannot read properties of null|split/);
    expect(
      () =>
        new SlimText(postAllocEnv.scene, 0, 0, {
          toString: () => {
            throw new Error('tostring-boom');
          },
        }),
    ).toThrow('tostring-boom');
    const throwingPaddingStyle: Record<string, unknown> = { fontSize: 16 };
    Object.defineProperty(throwingPaddingStyle, 'padding', {
      enumerable: true,
      get() {
        throw new Error('padding-getter-boom');
      },
    });
    expect(() => new SlimText(postAllocEnv.scene, 0, 0, 'ok-before-padding', throwingPaddingStyle)).toThrow(
      'padding-getter-boom',
    );
    expect(poolCreated.length - createdBeforePostAlloc).toBe(4);
    expect(poolRemoved.length - removedBeforePostAlloc).toBe(4);
    expect(postAllocEnv.createdTextures).toHaveLength(4);
    for (const leakedTex of postAllocEnv.createdTextures) {
      expect(leakedTex.destroyedCount).toBe(1);
    }

    // WebGL Text lifecycle: deletes initial 1x1 glTexture, uploads via canvasToTexture, supports stroke+shadow+padding+lineSpacing+wordWrap callback
    const glEnv = makeTextScene(true);
    let wrapScopeObserved: unknown = null;
    const glText = new SlimText(glEnv.scene, 12, 34, ['AB', 'CDEF'], {
      fontFamily: 'Bahnschrift',
      fontSize: 20,
      color: '#fde047',
      backgroundColor: '#0f172a',
      stroke: '#000',
      strokeThickness: 4,
      align: 'center',
      resolution: 2,
      shadow: critShadow,
      padding: { left: 4, right: 6, top: 2, bottom: 3 },
      lineSpacing: 5,
      wordWrap: {
        width: 200,
        callbackScope: wrapScope,
        callback: function (this: unknown, raw: string) {
          wrapScopeObserved = this;
          return raw.split('\n');
        },
      },
    });
    expect(glText.x).toBe(12);
    expect(glText.y).toBe(34);
    expect(wrapScopeObserved).toBe(wrapScope);
    expect(glEnv.deletedTextures).toHaveLength(1);
    expect(glEnv.uploads.length).toBe(1); // [Audit R118 #9] padding & lineSpacing applied before single setText() upload!
    expect(glEnv.uploads[0]?.prevTex).toBeNull();
    expect(glEnv.uploads[0]?.noFlip).toBe(true);
    expect((glText.frame as { source: { resolution: number; glTexture: unknown } }).source.resolution).toBe(2);
    expect((glText.frame as { source: { glTexture: { id: string } } }).source.glTexture.id).toBe('gl-2');
    expect((glText.canvas as { dir: string }).dir).toBe('ltr');
    expect((glText.context as { direction: string }).direction).toBe('ltr');
    expect(glText.padding).toEqual({ left: 4, right: 6, top: 2, bottom: 3 });
    expect(glText.lineSpacing).toBe(5);
    const glOps = (glText.canvas as { _ops: Array<Record<string, unknown>> })._ops;
    expect(glOps.some((o) => o.op === 'fillRect' && o.fillStyle === '#0f172a')).toBe(true);
    // Centered line 0 ('AB', width 24) vs line 1 ('CDEF', width 44): line 0 X offset = 2 + (44 - 24)/2 = 12
    const lastStrokeAB = [...glOps].reverse().find((o) => o.op === 'strokeText' && o.str === 'AB');
    const lastFillAB = [...glOps].reverse().find((o) => o.op === 'fillText' && o.str === 'AB');
    expect(lastStrokeAB?.x).toBe(12);
    expect(lastStrokeAB?.shadowOffsetY).toBe(2.5);
    expect(lastFillAB?.x).toBe(12);
    expect(lastFillAB?.shadowOffsetY).toBe(2.5);

    // setText edge cases (0 -> '0', null -> '', unchanged string no-op) + text getter/setter + hitArea sync
    const hitArea = { width: 0, height: 0 };
    glText.input = { customHitArea: false, hitArea };
    const uploadsBeforeSet = glEnv.uploads.length;
    (glText.setText as (v: unknown) => unknown)(0);
    expect(glText.text).toBe('0');
    expect(glEnv.uploads.length).toBe(uploadsBeforeSet + 1);
    expect(hitArea.width).toBe(glText.width);
    expect(hitArea.height).toBe(glText.height);
    (glText.setText as (v: unknown) => unknown)('0');
    expect(glEnv.uploads.length).toBe(uploadsBeforeSet + 1); // unchanged -> skipped
    glText.text = null;
    expect(glText.text).toBe('');
    // customHitArea=true leaves hitArea untouched
    const prevHitW = hitArea.width;
    glText.input = { customHitArea: true, hitArea };
    glText.text = 'WIDE TEXT';
    expect(hitArea.width).toBe(prevHitW);

    // setPadding overloads (x/y, numeric 1/2/4-arg, undefined, null) + right align + fixedWidth/fixedHeight
    (glText.setPadding as (...a: unknown[]) => unknown)({ x: 8, y: 5 });
    expect(glText.padding).toEqual({ left: 8, right: 8, top: 5, bottom: 5 });
    (glText.setPadding as (...a: unknown[]) => unknown)(3);
    expect(glText.padding).toEqual({ left: 3, right: 3, top: 3, bottom: 3 });
    (glText.setPadding as (...a: unknown[]) => unknown)(2, 4);
    expect(glText.padding).toEqual({ left: 2, right: 2, top: 4, bottom: 4 });
    (glText.setPadding as (...a: unknown[]) => unknown)(1, 2, 3, 4);
    expect(glText.padding).toEqual({ left: 1, top: 2, right: 3, bottom: 4 });
    (glText.setPadding as (...a: unknown[]) => unknown)(null);
    expect(glText.padding).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    (glText.setStyle as (s: unknown) => unknown)({ align: 'right', fixedWidth: 200, fixedHeight: 80 });
    expect(glText.width).toBe(200);
    expect(glText.height).toBe(80);
    expect((glText.getTextMetrics as () => Record<string, number>)().fontSize).toBe(20);

    // [Audit R109 P1 #3] Clearing wordWrapCallback while wordWrapWidth is set via setStyle() MUST fail atomically without poisoning Text
    const prevColorBeforeBadWrap = (glText.style as Record<string, unknown>).color;
    const prevWrapCbBeforeBadWrap = (glText.style as Record<string, unknown>).wordWrapCallback;
    expect(() =>
      (glText.setStyle as (s: unknown) => unknown)({ color: '#00ff00', wordWrap: { callback: null } }),
    ).toThrow(/GameObjects\.TextStyle\.basicWordWrap/);
    expect((glText.style as Record<string, unknown>).color).toBe(prevColorBeforeBadWrap);
    expect((glText.style as Record<string, unknown>).wordWrapCallback).toBe(prevWrapCbBeforeBadWrap);
    expect(() => (glText.setText as (v: unknown) => unknown)('STILL ALIVE')).not.toThrow();
    expect(glText.text).toBe('STILL ALIVE');

    // Direct post-construction mutations to pruned features fail loud in updateText() / runWordWrap()
    (glText.style as Record<string, unknown>).rtl = true;
    expect(() => (glText.updateText as () => unknown)()).toThrow(/GameObjects\.Text\.rtl/);
    (glText.style as Record<string, unknown>).rtl = false;
    (glText.style as Record<string, unknown>).align = 'justify';
    expect(() => (glText.updateText as () => unknown)()).toThrow(/GameObjects\.Text\.align:justify/);
    (glText.style as Record<string, unknown>).align = 'left';
    glText.letterSpacing = 2;
    expect(() => (glText.updateText as () => unknown)()).toThrow(/GameObjects\.Text\.letterSpacing/);
    glText.letterSpacing = 0;
    (glText.style as Record<string, unknown>).wordWrapCallback = null;
    expect(() => (glText.updateText as () => unknown)()).toThrow(/GameObjects\.Text\.basicWordWrap/);
    (glText.style as Record<string, unknown>).wordWrapUseAdvanced = true;
    expect(() => (glText.updateText as () => unknown)()).toThrow(/GameObjects\.Text\.advancedWordWrap/);
    (glText.style as Record<string, unknown>).wordWrapWidth = null;
    (glText.style as Record<string, unknown>).wordWrapUseAdvanced = false;

    // All 24 pruned Text methods fail loud
    for (const prunedTextMethod of [
      'initRTL',
      'advancedWordWrap',
      'basicWordWrap',
      'getWrappedText',
      'appendText',
      'setFont',
      'setFontFamily',
      'setFontStyle',
      'setFixedSize',
      'setFill',
      'setStroke',
      'setShadow',
      'setShadowOffset',
      'setShadowColor',
      'setShadowBlur',
      'setShadowStroke',
      'setShadowFill',
      'setWordWrapWidth',
      'setWordWrapCallback',
      'setAlign',
      'setLetterSpacing',
      'setMaxLines',
      'setRTL',
      'toJSON',
    ]) {
      expect(() => (glText[prunedTextMethod] as () => void)()).toThrow(
        new RegExp(`GameObjects\\.Text\\.${prunedTextMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // Canvas2D Text (no renderer.gl) forces default resolution 0->1 and never touches WebGL texture APIs
    const c2dEnv = makeTextScene(false);
    const c2dText = new SlimText(c2dEnv.scene, 0, 0, 'Canvas2D');
    expect((c2dText.style as Record<string, unknown>).resolution).toBe(1);
    expect((c2dText.frame as { source: { resolution: number } }).source.resolution).toBe(1);
    expect(c2dEnv.deletedTextures).toHaveLength(0);
    expect(c2dEnv.uploads).toHaveLength(0);

    // [Audit R109 P2 #4] Real src/render/cachedWebGLText.ts integration against SlimText + SlimTextStyle
    const cacheEnv = makeTextScene(true);
    let nextCacheHandleId = 1;
    (cacheEnv.scene.sys.renderer as Record<string, unknown>).canvasToTexture = (
      canvas: unknown,
      prevTex: Record<string, unknown> | null,
      noFlip: boolean,
    ) => {
      cacheEnv.uploads.push({ canvas, prevTex, noFlip });
      if (prevTex && prevTex.webGLTexture != null) {
        return prevTex;
      }
      return { id: `cache-gl-${nextCacheHandleId}`, webGLTexture: { handle: nextCacheHandleId++ } };
    };
    const cacheText = new SlimText(cacheEnv.scene, 0, 0, '10%', {
      fontFamily: 'Bahnschrift',
      fontSize: 16,
      color: '#e2e8f0',
      resolution: 2,
    });
    const cacheInternal = cacheText as unknown as PhaserTextInternal;
    expect(isDestroyedText(cacheInternal)).toBe(false);
    expect(isEligibleWebGLText(cacheInternal)).toBe(true);
    const glCache = new WebGLTextTextureCache(4);
    const uploadsBeforeCache = cacheEnv.uploads.length;
    expect(glCache.apply(cacheText as never, '25%', '#fde047')).toBe(false); // miss 1
    expect(glCache.apply(cacheText as never, '50%', '#ef4444')).toBe(false); // miss 2
    expect(cacheEnv.uploads.length).toBe(uploadsBeforeCache + 2);
    expect(glCache.apply(cacheText as never, '25%', '#fde047')).toBe(true); // LRU hit -> 0 uploads
    expect(cacheEnv.uploads.length).toBe(uploadsBeforeCache + 2);
    expect(cacheText.text).toBe('25%');
    // External fontSize mutation invalidates cache via hasExternalStyleMutation()
    (cacheText.setFontSize as (sz: number) => unknown)(22);
    expect(glCache.apply(cacheText as never, '25%', '#fde047')).toBe(false);
    // Atomic single-upload helper works on SlimText
    const uploadsBeforeAtomic = cacheEnv.uploads.length;
    setTextAndColorAtomic(cacheText as never, '99%', '#22c55e');
    expect(cacheEnv.uploads.length).toBe(uploadsBeforeAtomic + 1);
    expect(cacheText.text).toBe('99%');
    expect((cacheText.style as Record<string, unknown>).color).toBe('#22c55e');
    glCache.clear(true);
    (cacheText.preDestroy as () => void)();
    expect(isDestroyedText(cacheInternal)).toBe(true);

    // [Audit R109 P3 #5] preDestroy() must null this.texture before texture.destroy() and still destroy style if texture.destroy() throws
    const throwDestroyEnv = makeTextScene(true);
    const throwDestroyText = new SlimText(throwDestroyEnv.scene, 0, 0, 'throw-destroy');
    const throwingTex = throwDestroyEnv.createdTextures[0]!;
    throwingTex.destroy = function () {
      (this.destroyedCount as number) += 1;
      throw new Error('tex-destroy-boom');
    };
    expect(() => (throwDestroyText.preDestroy as () => void)()).toThrow('tex-destroy-boom');
    expect(throwDestroyText.texture).toBeNull();
    expect((throwDestroyText.style as Record<string, unknown>).parent).toBeUndefined();
    expect(() => (throwDestroyText.preDestroy as () => void)()).not.toThrow();
    expect(throwingTex.destroyedCount).toBe(1);

    // preDestroy() is idempotent, removes canvas once, destroys texture once, destroys style, and makes updateText() a safe no-op
    const removedBeforeDestroy = poolRemoved.length;
    const glTexRecord = glEnv.createdTextures[0]!;
    (glText.preDestroy as () => void)();
    (glText.preDestroy as () => void)();
    expect(poolRemoved.length).toBe(removedBeforeDestroy + 1);
    expect(glTexRecord.destroyedCount).toBe(1);
    expect((glText.style as Record<string, unknown>).parent).toBeUndefined();
    expect((glText.updateText as () => unknown)()).toBe(glText);

    // 16e. [Audit R115 RED->GREEN] Findings #3, #5, #7a (TextStyle explicit null clearing & fill GetAdvancedValue guard; Text setResolution sync, fractional DPR clearRect, & 0/NaN guards)
    const r115TextEnv = makeTextScene(false);
    const r115Text = new SlimText(r115TextEnv.scene, 0, 0, 'hello', {
      backgroundColor: '#112233',
      wordWrap: { width: 200, callback: (s: string) => s },
    });
    // Finding #3 (P2): disabling custom wordWrap via explicit null must succeed without throwing basicWordWrap,
    // while standard GetAdvancedValue fields (backgroundColor) preserve stock null fallback and clear via setBackgroundColor(null)
    expect(() =>
      (r115Text.setStyle as (s: Record<string, unknown>) => unknown)({
        wordWrap: { width: null, callback: null },
        backgroundColor: null,
      }),
    ).not.toThrow();
    expect((r115Text.style as Record<string, unknown>).wordWrapWidth).toBeNull();
    expect((r115Text.style as Record<string, unknown>).wordWrapCallback).toBeNull();
    expect((r115Text.style as Record<string, unknown>).backgroundColor).toBe('#112233');
    ((r115Text.style as { setBackgroundColor: (c: string | null) => unknown }).setBackgroundColor)(null);
    expect((r115Text.style as Record<string, unknown>).backgroundColor).toBeNull();
    // Finding #7a (P3): style.fill must enforce the same atomic GetAdvancedValue guard as style.color without mutating this
    const colorBeforeFillErr = (r115Text.style as Record<string, unknown>).color;
    expect(() =>
      (r115Text.setStyle as (s: Record<string, unknown>) => unknown)({
        fontSize: '42px',
        fill: ['#ff0', '#0ff'],
      }),
    ).toThrow(/GetAdvancedValue\(fill\)/);
    expect((r115Text.style as Record<string, unknown>).color).toBe(colorBeforeFillErr);
    expect((r115Text.style as Record<string, unknown>).fontSize).not.toBe('42px');
    expect(() =>
      (r115Text.setStyle as (s: Record<string, unknown>) => unknown)({
        fill: () => '#ff0',
      }),
    ).toThrow(/GetAdvancedValue\(fill\)/);
    // Finding #5 (P2): setResolution() must sync frame.source.resolution, round fractional DPR so clearRect fast-path hits, and clamp 0/NaN & setPadding(NaN)
    const r115Frame = r115Text.frame as { source: { resolution: number }; width: number; height: number };
    const baseFrameW = r115Frame.width;
    expect(baseFrameW).toBeGreaterThan(0);
    (r115Text.setResolution as (v: number) => unknown)(2);
    expect(r115Frame.source.resolution).toBe(2);
    expect(r115Frame.width).toBe(baseFrameW * 2);
    (r115Text.setStyle as (s: Record<string, unknown>) => unknown)({ resolution: 1.5 });
    expect(r115Frame.source.resolution).toBe(1.5);
    const fracCanvas = r115Text.canvas as { width: number; height: number };
    expect(Number.isInteger(fracCanvas.width)).toBe(true);
    expect(Number.isInteger(r115Frame.width)).toBe(true);
    expect(r115Frame.width).toBe(fracCanvas.width);
    let clearRectCalls = 0;
    const origClearRect = (r115Text.context as { clearRect: (...a: number[]) => void }).clearRect;
    (r115Text.context as { clearRect: (...a: number[]) => void }).clearRect = (...a: number[]) => {
      clearRectCalls += 1;
      origClearRect.apply(r115Text.context, a);
    };
    (r115Text.setText as (s: string) => unknown)('world'); // same length -> same integer dims -> MUST hit clearRect fast-path!
    expect(clearRectCalls).toBe(1);
    (r115Text.setResolution as (v: number) => unknown)(0);
    expect((r115Text.style as Record<string, unknown>).resolution).toBe(1);
    expect(r115Frame.source.resolution).toBe(1);
    (r115Text.setResolution as (v: number) => unknown)(Number.NaN);
    expect((r115Text.style as Record<string, unknown>).resolution).toBe(1);
    expect(fracCanvas.width).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(r115Frame.width)).toBe(true);
    (r115Text.setPadding as (l: number) => unknown)(Number.NaN);
    expect(fracCanvas.width).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(r115Frame.width)).toBe(true);
    (r115Text.preDestroy as () => void)();

    // 17. Round-4K-2: Execute phaser-slim-canvas-renderer.cjs in VM with stock GetBlendModes & TransformMatrix parity
    const canvasSlimResolve = (
      createPhaserSlimInternalsPlugin(customRoot).resolveId as (
        source: string,
        importer?: string,
      ) => Promise<string | null>
    );
    expect(await canvasSlimResolve('phaser/src/renderer/canvas/CanvasRenderer.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-canvas-renderer.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        '../renderer/canvas/CanvasRenderer',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/core/CreateRenderer.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-canvas-renderer.cjs').replace(/\\/g, '/'));

    const realBlendModes = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/BlendModes.js'),
      () => ({}),
    ) as Record<string, number>;
    const realScaleModes = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/ScaleModes.js'),
      () => ({}),
    ) as Record<string, number>;
    const realConst = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/const.js'), (id) => {
      if (id === './renderer/BlendModes') return realBlendModes;
      if (id === './renderer/ScaleModes') return realScaleModes;
      throw new Error(`Unexpected const.js require: ${id}`);
    }) as Record<string, unknown>;
    const stockGetBlendModes = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/canvas/utils/GetBlendModes.js'),
      (id) => {
        if (id === '../../BlendModes') return realBlendModes;
        if (id === '../../../device/CanvasFeatures') return { supportNewBlendModes: true };
        throw new Error(`Unexpected GetBlendModes require: ${id}`);
      },
    ) as () => string[];
    const realMathConst = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/const.js'), () => ({}));
    const realTransformMatrix = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/TransformMatrix.js'),
      (id) => {
        if (id === '../../utils/Class') return realPhaserClass;
        if (id === '../../math/const') return realMathConst;
        if (id === '../../math/Vector2') return runCjsStub(PHASER_SLIM_VECTOR2, (vid) => {
          if (vid === 'phaser/src/utils/Class.js') return realPhaserClass;
          throw new Error(`Unexpected Vector2 require: ${vid}`);
        });
        throw new Error(`Unexpected TransformMatrix require: ${id}`);
      },
    ) as new () => Record<string, unknown>;
    const realGetCalcMatrix = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/GetCalcMatrix.js'),
      (id) => {
        if (id === './components/TransformMatrix') return realTransformMatrix;
        throw new Error(`Unexpected GetCalcMatrix require: ${id}`);
      },
    );
    const stockSetTransform = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/canvas/utils/SetTransform.js'),
      (id) => {
        if (id === '../../../gameobjects/GetCalcMatrix') return realGetCalcMatrix;
        throw new Error(`Unexpected SetTransform require: ${id}`);
      },
    ) as (r: unknown, ctx: unknown, src: unknown, cam: unknown, pm?: unknown) => boolean;
    const StockCanvasRenderer = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/canvas/CanvasRenderer.js'),
      (id) => {
        if (id === '../../cameras/2d/events') return PHASER_SLIM_EVENT_BARRELS['cameras/2d/events/index.js'];
        if (id === '../snapshot/CanvasSnapshot') return () => undefined;
        if (id === '../../utils/Class') return realPhaserClass;
        if (id === '../../const') return realConst;
        if (id === 'eventemitter3') return TinyEmitter;
        if (id === '../events') return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
        if (id === './utils/GetBlendModes') return stockGetBlendModes;
        if (id === '../../scale/events') return PHASER_SLIM_EVENT_BARRELS['scale/events/index.js'];
        if (id === '../../textures/events') return PHASER_SLIM_EVENT_BARRELS['textures/events/index.js'];
        if (id === '../../core/events') return PHASER_SLIM_EVENT_BARRELS['core/events/index.js'];
        if (id === '../../gameobjects/components/TransformMatrix') return realTransformMatrix;
        throw new Error(`Unexpected stock CanvasRenderer require: ${id}`);
      },
    ) as new (game: unknown) => Record<string, unknown>;
    const SlimCanvasRenderer = runCjsStub(PHASER_SLIM_CANVAS_RENDERER, (id) => {
      if (id === 'phaser/src/cameras/2d/events/index.js') return PHASER_SLIM_EVENT_BARRELS['cameras/2d/events/index.js'];
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/const.js') return realConst;
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/renderer/events/index.js') return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
      if (id === 'phaser/src/core/events/index.js') return PHASER_SLIM_EVENT_BARRELS['core/events/index.js'];
      if (id === 'phaser/src/scale/events/index.js') return PHASER_SLIM_EVENT_BARRELS['scale/events/index.js'];
      if (id === 'phaser/src/textures/events/index.js') return PHASER_SLIM_EVENT_BARRELS['textures/events/index.js'];
      if (id === 'phaser/src/gameobjects/components/TransformMatrix.js') return realTransformMatrix;
      throw new Error(`Unexpected CanvasRenderer require: ${id}`);
    }) as new (game: unknown) => Record<string, unknown>;

    const makeMock2dCtx = () => {
      let saveDepth = 0;
      const ops: Array<Record<string, unknown>> = [];
      const ctx: Record<string, unknown> = {
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '',
        imageSmoothingEnabled: true,
        _ops: ops,
        _getSaveDepth: () => saveDepth,
        setTransform: (...args: unknown[]) => ops.push({ op: 'setTransform', args }),
        transform: (...args: unknown[]) => ops.push({ op: 'transform', args }),
        clearRect: (...args: unknown[]) => ops.push({ op: 'clearRect', args }),
        fillRect: (...args: unknown[]) => ops.push({ op: 'fillRect', fillStyle: ctx.fillStyle, args }),
        save: () => {
          saveDepth += 1;
          ops.push({ op: 'save' });
        },
        restore: () => {
          saveDepth -= 1;
          ops.push({ op: 'restore' });
        },
        beginPath: () => ops.push({ op: 'beginPath' }),
        rect: (...args: unknown[]) => ops.push({ op: 'rect', args }),
        clip: () => ops.push({ op: 'clip' }),
        drawImage: (...args: unknown[]) =>
          ops.push({
            op: 'drawImage',
            args,
            alpha: ctx.globalAlpha,
            blend: ctx.globalCompositeOperation,
            smooth: ctx.imageSmoothingEnabled,
          }),
      };
      return ctx;
    };

    const makeCanvasGame = (opts: {
      transparent?: boolean;
      antialias?: boolean;
      customCtx?: Record<string, unknown> | null;
      returnNullCtx?: boolean;
      customViewports?: boolean;
    } = {}) => {
      const ctx = opts.returnNullCtx ? null : (opts.customCtx ?? makeMock2dCtx());
      const events = new TinyEmitter();
      const textures = new TinyEmitter();
      const scale = Object.assign(new TinyEmitter(), { baseSize: { width: 540, height: 960 } });
      let getContextOpts: unknown = null;
      let getContextCalls = 0;
      const gameCanvas = {
        width: 540,
        height: 960,
        getContext: (_kind: string, options: unknown) => {
          getContextCalls += 1;
          getContextOpts = options;
          return ctx;
        },
      };
      const game = {
        canvas: gameCanvas,
        config: {
          clearBeforeRender: true,
          backgroundColor: { rgba: 'rgba(18,20,26,1)' },
          antialias: opts.antialias ?? true,
          roundPixels: false,
          transparent: Boolean(opts.transparent),
          desynchronized: false,
          context: opts.customCtx ?? null,
        },
        events,
        textures,
        scale,
        scene: { customViewports: Boolean(opts.customViewports) },
      };
      return {
        game,
        ctx,
        events,
        textures,
        scale,
        getContextOpts: () => getContextOpts,
        getContextCalls: () => getContextCalls,
      };
    };

    // 17a. Exact 28-entry BLEND_MODES parity with stock Phaser GetBlendModes(supportNewBlendModes=true), instance isolation & gameConfig.context bypass
    const env1 = makeCanvasGame();
    const cr = new SlimCanvasRenderer(env1.game);
    const cr2 = new SlimCanvasRenderer(makeCanvasGame().game);
    expect(cr.type).toBe(realConst.CANVAS);
    expect(cr.antialias).toBe(true);
    expect(cr.blendModes).toEqual(stockGetBlendModes());
    expect(cr.blendModes).not.toBe(cr2.blendModes);
    expect(env1.getContextOpts()).toEqual({ alpha: false, desynchronized: false, willReadFrequently: false });
    // [Audit R111 P3 #3] Explicit gameConfig.context must bypass gameCanvas.getContext() and antialias=false must propagate to stock SetTransform.js
    const providedCtx = makeMock2dCtx();
    const customCtxEnv = makeCanvasGame({ customCtx: providedCtx, antialias: false });
    const customCtxCr = new SlimCanvasRenderer(customCtxEnv.game);
    expect(customCtxEnv.getContextCalls()).toBe(0);
    expect(customCtxCr.gameContext).toBe(providedCtx);
    expect(customCtxCr.currentContext).toBe(providedCtx);
    expect(customCtxCr.antialias).toBe(false);
    const stCamMatrix = new realTransformMatrix();
    (stCamMatrix.applyITRS as (...a: number[]) => unknown)(12, -8, 0.25, 1.2, 0.85);
    const stParentMatrix = new realTransformMatrix();
    (stParentMatrix.applyITRS as (...a: number[]) => unknown)(40, 15, -0.15, 0.9, 1.1);
    const stOk = stockSetTransform(
      customCtxCr,
      providedCtx,
      {
        x: 50,
        y: 60,
        rotation: 0.4,
        scaleX: 1.5,
        scaleY: 0.75,
        scrollFactorX: 1,
        scrollFactorY: 1,
        alpha: 0.5,
        blendMode: realBlendModes.ADD,
        frame: null,
      },
      { alpha: 0.8, scrollX: 10, scrollY: 20, matrix: stCamMatrix, roundPixels: false, renderRoundPixels: false },
      stParentMatrix,
    );
    expect(stOk).toBe(true);
    expect(providedCtx.globalCompositeOperation).toBe('lighter');
    expect(providedCtx.globalAlpha).toBeCloseTo(0.4, 5);
    expect(providedCtx.imageSmoothingEnabled).toBe(false);
    (customCtxCr.destroy as () => void)();

    // 17b. Boot + opaque initial fill + resize dedupe + context helpers
    const resizeEvents: Array<[number, number]> = [];
    (cr.on as (ev: string, fn: (w: number, h: number) => void) => void)('resize', (w, h) => resizeEvents.push([w, h]));
    env1.events.emit('boot');
    expect((env1.ctx!._ops as Array<Record<string, unknown>>).some((o) => o.op === 'fillRect' && o.fillStyle === 'rgba(18,20,26,1)')).toBe(true);
    env1.textures.emit('ready');
    expect(cr.isBooted).toBe(true);
    expect(cr.width).toBe(540);
    expect(cr.height).toBe(960);
    expect(resizeEvents).toEqual([[540, 960]]);
    // Duplicate boot() call must not attach a second RESIZE listener
    (cr.boot as () => void)();
    expect(env1.scale.listeners.get('resize')?.length ?? 0).toBe(1);
    env1.scale.emit('resize', null, { width: 540, height: 960 }); // unchanged -> no event
    expect(resizeEvents).toHaveLength(1);
    env1.scale.emit('resize', null, { width: 800, height: 600 });
    expect(resizeEvents).toEqual([[540, 960], [800, 600]]);
    env1.scale.emit('resize', null, null); // null baseSize safe

    const altCtx = makeMock2dCtx();
    expect((cr.setContext as (c?: unknown) => unknown)(altCtx)).toBe(cr);
    expect(cr.currentContext).toBe(altCtx);
    (cr.setBlendMode as (m: string) => unknown)('lighter');
    (cr.setAlpha as (a: number) => unknown)(0.5);
    (cr.resetTransform as () => void)();
    expect(altCtx.globalCompositeOperation).toBe('lighter');
    expect(altCtx.globalAlpha).toBe(0.5);
    expect((altCtx._ops as Array<Record<string, unknown>>).some((o) => o.op === 'setTransform')).toBe(true);
    (cr.setContext as (c?: unknown) => unknown)();
    expect(cr.currentContext).toBe(env1.ctx);

    // 17c. preRender -> render -> batchSprite (normal, cropped+flipped, parentTransformMatrix, roundPixels, alpha=0) -> postRender
    const rendererEvents = PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js']!;
    const frameEvents: string[] = [];
    for (const ev of [
      rendererEvents.PRE_RENDER_CLEAR!,
      rendererEvents.PRE_RENDER!,
      rendererEvents.RENDER!,
      rendererEvents.POST_RENDER!,
    ]) {
      (cr.on as (e: string, fn: () => void) => void)(ev, () => frameEvents.push(ev));
    }
    (cr.preRender as () => void)();
    expect((env1.ctx!._getSaveDepth as () => number)()).toBe(1);

    const camMatrix = new realTransformMatrix();
    const camEvents: string[] = [];
    let flashPostCalls = 0;
    let fadePostCalls = 0;
    const canvasMockCamera = Object.assign(new TinyEmitter(), {
      x: 10,
      y: 20,
      width: 500,
      height: 900,
      alpha: 0.8,
      transparent: false,
      backgroundColor: { rgba: 'rgba(10,12,16,1)' },
      matrix: camMatrix,
      scrollX: 5,
      scrollY: 10,
      roundPixels: true,
      renderRoundPixels: true,
      dirty: true,
      mask: null as unknown,
      renderToTexture: false,
      flashEffect: { postRenderCanvas: () => { flashPostCalls += 1; } },
      fadeEffect: { postRenderCanvas: () => { fadePostCalls += 1; } },
    });
    canvasMockCamera.on(PHASER_SLIM_EVENT_BARRELS['cameras/2d/events/index.js']!.PRE_RENDER!, () => camEvents.push('pre'));
    canvasMockCamera.on(PHASER_SLIM_EVENT_BARRELS['cameras/2d/events/index.js']!.POST_RENDER!, () => camEvents.push('post'));

    const fakeImg = { tag: 'img' };
    let cropUpdates = 0;
    const makeFrame = () => ({
      canvasData: { x: 2, y: 4 },
      cutWidth: 40,
      cutHeight: 20,
      realWidth: 40,
      realHeight: 20,
      x: 0,
      y: 0,
      customPivot: false,
      source: { resolution: 2, scaleMode: 0, image: fakeImg },
      updateCropUVs: (crop: Record<string, unknown>, fx: boolean, fy: boolean) => {
        cropUpdates += 1;
        crop.flipX = fx;
        crop.flipY = fy;
      },
    });
    const fakeFrame = makeFrame();
    const normalSprite = {
      x: 100.7,
      y: 200.9,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      scrollFactorX: 1,
      scrollFactorY: 1,
      displayOriginX: 10,
      displayOriginY: 5,
      alpha: 0.5,
      blendMode: realBlendModes.ADD,
      isCropped: false,
      mask: null,
      renderCanvas: (r: Record<string, unknown>, s: unknown, c: unknown) => {
        (r.batchSprite as (sp: unknown, fr: unknown, cam: unknown, pm?: unknown) => void)(s, fakeFrame, c);
      },
    };
    const croppedFlippedSprite = {
      ...normalSprite,
      flipX: true,
      flipY: true,
      isCropped: true,
      _crop: { flipX: false, flipY: false, cw: 16, ch: 8, cx: 4, cy: 6, x: 2, y: 3 },
      renderCanvas: (r: Record<string, unknown>, s: unknown, c: unknown) => {
        const pm = new realTransformMatrix();
        (r.batchSprite as (sp: unknown, fr: unknown, cam: unknown, pm?: unknown) => void)(s, fakeFrame, c, pm);
      },
    };
    const invisibleSprite = {
      ...normalSprite,
      alpha: 0,
      renderCanvas: (r: Record<string, unknown>, s: unknown, c: unknown) => {
        (r.batchSprite as (sp: unknown, fr: unknown, cam: unknown) => void)(s, fakeFrame, c);
      },
    };
    env1.game.scene.customViewports = true;
    const mockScene = { sys: { context: env1.ctx } };
    (cr.render as (sc: unknown, ch: unknown[], cam: unknown) => void)(
      mockScene,
      [normalSprite, croppedFlippedSprite, invisibleSprite],
      canvasMockCamera,
    );
    expect(cr.drawCount).toBe(3);
    expect(canvasMockCamera.dirty).toBe(false);
    expect(flashPostCalls).toBe(1);
    expect(fadePostCalls).toBe(1);
    expect(camEvents).toEqual(['pre', 'post']);
    expect(cropUpdates).toBe(1);
    const drawCalls = (env1.ctx!._ops as Array<Record<string, unknown>>).filter((o) => o.op === 'drawImage');
    expect(drawCalls).toHaveLength(2); // alpha=0 sprite skipped
    expect(drawCalls[0]?.blend).toBe('lighter');
    expect(drawCalls[0]?.alpha).toBeCloseTo(0.4, 5);
    expect(drawCalls[0]?.smooth).toBe(true);
    expect((env1.ctx!._ops as Array<Record<string, unknown>>).some((o) => o.op === 'clip')).toBe(true);
    expect((env1.ctx!._getSaveDepth as () => number)()).toBe(1); // still only preRender's save
    (cr.postRender as () => void)();
    expect((env1.ctx!._getSaveDepth as () => number)()).toBe(0);
    expect(frameEvents).toEqual([
      rendererEvents.PRE_RENDER_CLEAR!,
      rendererEvents.PRE_RENDER!,
      rendererEvents.RENDER!,
      rendererEvents.POST_RENDER!,
    ]);

    // [Audit R111 P2 #1] Differential batchSprite parity vs REAL stock Phaser 3.90 CanvasRenderer.js across non-identity camera & parent matrices,
    // roundPixels/renderRoundPixels, crop+flip (both x<0/y<0 and x>=0/y>=0), customPivot, scaleMode=1, cutWidth=0, and alpha=0
    const diffSlimEnv = makeCanvasGame();
    const diffStockEnv = makeCanvasGame();
    const diffSlimCr = new SlimCanvasRenderer(diffSlimEnv.game);
    const diffStockCr = new StockCanvasRenderer(diffStockEnv.game);
    const diffCamMatrix = new realTransformMatrix();
    (diffCamMatrix.applyITRS as (...a: number[]) => unknown)(17.3, -11.6, 0.22, 1.3, 0.85);
    const diffParentMatrix = new realTransformMatrix();
    (diffParentMatrix.applyITRS as (...a: number[]) => unknown)(-24.4, 31.8, -0.35, 1.45, 0.72);
    const diffCases = [
      {
        label: 'normal + roundPixels + renderRoundPixels',
        cam: { alpha: 0.75, scrollX: 13.4, scrollY: -7.2, matrix: diffCamMatrix, roundPixels: true, renderRoundPixels: true },
        sprite: {
          x: 101.7, y: 202.8, rotation: 0.3, scaleX: 1.25, scaleY: 0.8, flipX: false, flipY: false,
          scrollFactorX: 0.5, scrollFactorY: 1, displayOriginX: 12, displayOriginY: 6, alpha: 0.6,
          blendMode: realBlendModes.ADD, isCropped: false, mask: null,
        },
        frame: makeFrame(),
        parent: undefined,
      },
      {
        label: 'cropped+flipped x<0/y<0 + non-identity parentTransformMatrix',
        cam: { alpha: 1, scrollX: 19, scrollY: 23, matrix: diffCamMatrix, roundPixels: false, renderRoundPixels: false },
        sprite: {
          x: 45.5, y: -18.25, rotation: -0.4, scaleX: 0.9, scaleY: 1.4, flipX: true, flipY: true,
          scrollFactorX: 1, scrollFactorY: 0.75, displayOriginX: 10, displayOriginY: 8, alpha: 0.9,
          blendMode: realBlendModes.MULTIPLY, isCropped: true,
          _crop: { flipX: false, flipY: false, cw: 16, ch: 8, cx: 4, cy: 6, x: 2, y: 3 }, mask: null,
        },
        frame: makeFrame(),
        parent: diffParentMatrix,
      },
      {
        label: 'cropped+flipped x>=0/y>=0',
        cam: { alpha: 0.9, scrollX: -5, scrollY: 9, matrix: diffCamMatrix, roundPixels: true, renderRoundPixels: false },
        sprite: {
          x: 80.4, y: 90.6, rotation: 0.15, scaleX: 1.1, scaleY: 1.1, flipX: true, flipY: true,
          scrollFactorX: 1, scrollFactorY: 1, displayOriginX: 2, displayOriginY: 1, alpha: 1,
          blendMode: realBlendModes.SCREEN, isCropped: true,
          _crop: { flipX: false, flipY: false, cw: 14, ch: 10, cx: 3, cy: 5, x: 14, y: 12 }, mask: null,
        },
        frame: makeFrame(),
        parent: undefined,
      },
      {
        label: 'customPivot=true + flipX/Y + scaleMode=1 (nearest)',
        cam: { alpha: 1, scrollX: 0, scrollY: 0, matrix: diffCamMatrix, roundPixels: false, renderRoundPixels: true },
        sprite: {
          x: 33.3, y: 66.6, rotation: 0.5, scaleX: 2, scaleY: 0.5, flipX: true, flipY: true,
          scrollFactorX: 1, scrollFactorY: 1, displayOriginX: 15, displayOriginY: 9, alpha: 0.5,
          blendMode: realBlendModes.NORMAL, isCropped: false, mask: null,
        },
        frame: { ...makeFrame(), customPivot: true, source: { resolution: 1, scaleMode: 1, image: fakeImg } },
        parent: diffParentMatrix,
      },
      {
        label: 'zero-width frame skips drawImage',
        cam: { alpha: 1, scrollX: 0, scrollY: 0, matrix: diffCamMatrix, roundPixels: false, renderRoundPixels: false },
        sprite: {
          x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1, flipX: false, flipY: false,
          scrollFactorX: 1, scrollFactorY: 1, displayOriginX: 0, displayOriginY: 0, alpha: 1,
          blendMode: realBlendModes.NORMAL, isCropped: false, mask: null,
        },
        frame: { ...makeFrame(), cutWidth: 0 },
        parent: undefined,
      },
      {
        label: 'alpha=0 early abort',
        cam: { alpha: 1, scrollX: 0, scrollY: 0, matrix: diffCamMatrix, roundPixels: false, renderRoundPixels: false },
        sprite: {
          x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1, flipX: false, flipY: false,
          scrollFactorX: 1, scrollFactorY: 1, displayOriginX: 0, displayOriginY: 0, alpha: 0,
          blendMode: realBlendModes.NORMAL, isCropped: false, mask: null,
        },
        frame: makeFrame(),
        parent: undefined,
      },
    ];
    for (const tc of diffCases) {
      const slimOps = diffSlimEnv.ctx!._ops as Array<Record<string, unknown>>;
      const stockOps = diffStockEnv.ctx!._ops as Array<Record<string, unknown>>;
      slimOps.length = 0;
      stockOps.length = 0;
      const slimSprite = tc.sprite.isCropped ? { ...tc.sprite, _crop: { ...tc.sprite._crop } } : { ...tc.sprite };
      const stockSprite = tc.sprite.isCropped ? { ...tc.sprite, _crop: { ...tc.sprite._crop } } : { ...tc.sprite };
      (diffSlimCr.batchSprite as (sp: unknown, fr: unknown, cam: unknown, pm?: unknown) => void)(
        slimSprite,
        tc.frame,
        tc.cam,
        tc.parent,
      );
      (diffStockCr.batchSprite as (sp: unknown, fr: unknown, cam: unknown, pm?: unknown) => void)(
        stockSprite,
        tc.frame,
        tc.cam,
        tc.parent,
      );
      expect(slimOps, `batchSprite stock parity mismatch for "${tc.label}"`).toEqual(stockOps);
    }
    // Verify scaleMode=1 specifically turned off smoothing and cutWidth=0 emitted no drawImage
    const nearestSlimOps = diffSlimEnv.ctx!._ops as Array<Record<string, unknown>>;
    nearestSlimOps.length = 0;
    (diffSlimCr.batchSprite as (sp: unknown, fr: unknown, cam: unknown, pm?: unknown) => void)(
      diffCases[3]!.sprite,
      diffCases[3]!.frame,
      diffCases[3]!.cam,
      diffCases[3]!.parent,
    );
    expect(nearestSlimOps.find((o) => o.op === 'drawImage')?.smooth).toBe(false);
    // [Audit R111 P3 #3] Throwing ctx.drawImage inside batchSprite MUST still restore ctx.save() depth
    const throwingDrawCtx = makeMock2dCtx();
    throwingDrawCtx.drawImage = () => {
      throw new Error('drawImage-boom');
    };
    (diffSlimCr.setContext as (c: unknown) => unknown)(throwingDrawCtx);
    expect(() =>
      (diffSlimCr.batchSprite as (sp: unknown, fr: unknown, cam: unknown) => void)(
        diffCases[0]!.sprite,
        diffCases[0]!.frame,
        diffCases[0]!.cam,
      ),
    ).toThrow('drawImage-boom');
    expect((throwingDrawCtx._getSaveDepth as () => number)()).toBe(0);
    (diffSlimCr.destroy as () => void)();
    (diffStockCr.destroy as () => void)();

    // 17d. Fail-loud pruned snapshot* / renderToTexture / mask & balanced ctx.save()/restore() on throw
    for (const prunedMethod of ['snapshot', 'snapshotArea', 'snapshotPixel', 'snapshotCanvas']) {
      expect(() => (cr[prunedMethod] as () => void)()).toThrow(
        new RegExp(`Renderer\\.Canvas\\.CanvasRenderer\\.${prunedMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    canvasMockCamera.renderToTexture = true;
    expect(() => (cr.render as (sc: unknown, ch: unknown[], cam: unknown) => void)(mockScene, [], canvasMockCamera)).toThrow(
      /Renderer\.Canvas\.CanvasRenderer\.renderToTexture/,
    );
    canvasMockCamera.renderToTexture = false;
    canvasMockCamera.mask = { active: true };
    expect(() => (cr.render as (sc: unknown, ch: unknown[], cam: unknown) => void)(mockScene, [], canvasMockCamera)).toThrow(
      /Renderer\.Canvas\.CanvasRenderer\.mask/,
    );
    canvasMockCamera.mask = null;
    expect((env1.ctx!._getSaveDepth as () => number)()).toBe(0);
    // Child throwing mask error inside render() still restores ctx.save() cleanly!
    expect(() =>
      (cr.render as (sc: unknown, ch: unknown[], cam: unknown) => void)(mockScene, [{ mask: { active: true } }], canvasMockCamera),
    ).toThrow(/Renderer\.Canvas\.CanvasRenderer\.mask/);
    expect((env1.ctx!._getSaveDepth as () => number)()).toBe(0);
    expect(() =>
      (cr.batchSprite as (sp: unknown, fr: unknown, cam: unknown) => void)({ mask: { active: true }, alpha: 0 }, fakeFrame, canvasMockCamera),
    ).toThrow(/Renderer\.Canvas\.CanvasRenderer\.mask/);

    // 17e. Pre-boot & post-boot destroy() detach BOOT / READY / RESIZE cleanly, are idempotent, and make preRender/postRender safe
    const preBootEnv = makeCanvasGame();
    const preBootCr = new SlimCanvasRenderer(preBootEnv.game);
    expect(preBootEnv.events.listeners.get('boot')?.length ?? 0).toBe(1);
    expect(preBootEnv.textures.listeners.get('ready')?.length ?? 0).toBe(1);
    (preBootCr.destroy as () => void)();
    expect(preBootEnv.events.listeners.get('boot')?.length ?? 0).toBe(0);
    expect(preBootEnv.textures.listeners.get('ready')?.length ?? 0).toBe(0);
    expect(() => preBootEnv.events.emit('boot')).not.toThrow();
    expect(() => preBootEnv.textures.emit('ready')).not.toThrow();
    expect(() => (preBootCr.destroy as () => void)()).not.toThrow();
    expect(() => (preBootCr.preRender as () => void)()).not.toThrow();
    expect(() => (preBootCr.postRender as () => void)()).not.toThrow();

    // [Audit R111 P3 #2] Null gameContext (context exhaustion or post-destroy) must symmetrically suppress PRE_RENDER_CLEAR, PRE_RENDER, AND POST_RENDER
    const nullCtxEnv = makeCanvasGame({ returnNullCtx: true });
    const nullCtxCr = new SlimCanvasRenderer(nullCtxEnv.game);
    const nullCtxEvents: string[] = [];
    for (const ev of [
      rendererEvents.PRE_RENDER_CLEAR!,
      rendererEvents.PRE_RENDER!,
      rendererEvents.POST_RENDER!,
    ]) {
      (nullCtxCr.on as (e: string, fn: () => void) => void)(ev, () => nullCtxEvents.push(ev));
    }
    (nullCtxCr.preRender as () => void)();
    (nullCtxCr.postRender as () => void)();
    expect(nullCtxEvents).toEqual([]);
    (nullCtxCr.destroy as () => void)();

    (cr.destroy as () => void)();
    expect(env1.scale.listeners.get('resize')?.length ?? 0).toBe(0);
    expect(cr.isBooted).toBe(false);
    expect(cr.currentContext).toBeNull();
    expect(() => (cr.destroy as () => void)()).not.toThrow();

    // 18. Round-4K-3: Execute phaser-slim-webgl-renderer.cjs & phaser-slim-webgl-pipeline.cjs in VM
    //     (0 boot FBOs, 0 compressed-texture extension probes, context-loss/restore fixes, & REAL fastGraphicsBatch.ts fast-path)
    expect(await canvasSlimResolve('phaser/src/renderer/webgl/WebGLRenderer.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-webgl-renderer.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        '../renderer/webgl/WebGLRenderer',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/core/CreateRenderer.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-webgl-renderer.cjs').replace(/\\/g, '/'));
    expect(await canvasSlimResolve('phaser/src/renderer/webgl/WebGLPipeline.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-webgl-pipeline.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        '../WebGLPipeline',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-webgl-pipeline.cjs').replace(/\\/g, '/'));

    const realSpliceOne = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/array/SpliceOne.js'), () => ({}));
    const realArrayRemove = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/array/Remove.js'), (id) => {
      if (id === './SpliceOne') return realSpliceOne;
      throw new Error(`Unexpected Remove.js require: ${id}`);
    });
    const realArrayEach = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/array/Each.js'), () => ({}));
    const realGetFastValue = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/GetFastValue.js'),
      () => ({}),
    );
    const realIsSizePOT = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/pow2/IsSizePowerOfTwo.js'),
      () => ({}),
    );
    const realNoop = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/NOOP.js'), () => ({}));
    const realWebGLConst = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/const.js'),
      () => ({}),
    ) as Record<string, { enum: number; size: number }>;
    const realWebGLUtils = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/Utils.js'),
      () => ({}),
    ) as Record<string, (...args: unknown[]) => unknown>;
    const realSlimMatrix4 = runCjsStub(PHASER_SLIM_MATRIX4, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      throw new Error(`Unexpected Matrix4 require: ${id}`);
    }) as new () => Record<string, unknown>;
    const realWebGLShader = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/WebGLShader.js'),
      (id) => {
        if (id === '../../utils/Class') return realPhaserClass;
        if (id === '../../utils/array/Each') return realArrayEach;
        if (id === '../../utils/object/GetFastValue') return realGetFastValue;
        if (id === './const') return realWebGLConst;
        throw new Error(`Unexpected WebGLShader require: ${id}`);
      },
    ) as new (...args: unknown[]) => Record<string, unknown>;

    const makeMockWebGLContext = () => {
      let lost = false;
      let nextId = 1;
      let boundTex2d: unknown = null;
      let boundArrayBuf: unknown = null;
      const calls = {
        createFramebuffer: 0,
        getExtension: [] as string[],
        useProgram: [] as unknown[],
        viewport: [] as number[][],
        scissor: [] as number[][],
        blendEquation: [] as number[],
        blendFunc: [] as number[][],
        blendFuncSeparate: [] as number[][],
        enable: [] as number[],
        disable: [] as number[],
        clear: [] as number[],
        bufferData: 0,
        bufferSubData: 0,
        drawArrays: [] as Array<[number, number, number]>,
        bindTexture: [] as unknown[],
        activeTexture: [] as number[],
        texParameteri: [] as Array<[number, number, number]>,
        deleteTexture: 0,
        deleteBuffer: 0,
        deleteProgram: 0,
      };
      const vaoExt = { bindVertexArrayOESCalls: 0, bindVertexArrayOES: () => { vaoExt.bindVertexArrayOESCalls += 1; } };
      const uniformDefs = [
        { name: 'uProjectionMatrix', loc: { u: 'uProjectionMatrix' } },
        { name: 'uResolution', loc: { u: 'uResolution' } },
        { name: 'uMainSampler[0]', loc: { u: 'uMainSampler' } },
      ];
      const attribMap: Record<string, number> = {
        inPosition: 0,
        inTexCoord: 1,
        inTexId: 2,
        inTintEffect: 3,
        inTint: 4,
      };
      const gl: Record<string, unknown> = {
        TRIANGLES: 4,
        FLOAT: 5126,
        UNSIGNED_BYTE: 5121,
        ONE: 1,
        ZERO: 0,
        ONE_MINUS_SRC_ALPHA: 771,
        DST_ALPHA: 772,
        DST_COLOR: 774,
        ONE_MINUS_SRC_COLOR: 769,
        FUNC_ADD: 32774,
        FUNC_REVERSE_SUBTRACT: 32779,
        DEPTH_TEST: 2929,
        CULL_FACE: 2884,
        BLEND: 3042,
        SCISSOR_TEST: 3089,
        STENCIL_TEST: 2960,
        COLOR_BUFFER_BIT: 16384,
        DEPTH_BUFFER_BIT: 256,
        STENCIL_BUFFER_BIT: 1024,
        FRAMEBUFFER: 36160,
        TEXTURE0: 33984,
        TEXTURE_2D: 3553,
        TEXTURE_BINDING_2D: 32873,
        TEXTURE_MIN_FILTER: 10241,
        TEXTURE_MAG_FILTER: 10240,
        TEXTURE_WRAP_S: 10242,
        TEXTURE_WRAP_T: 10243,
        NEAREST: 9728,
        LINEAR: 9729,
        LINEAR_MIPMAP_LINEAR: 9987,
        CLAMP_TO_EDGE: 33071,
        REPEAT: 10497,
        RGBA: 6408,
        ARRAY_BUFFER: 34962,
        ARRAY_BUFFER_BINDING: 34964,
        DYNAMIC_DRAW: 35048,
        STATIC_DRAW: 35044,
        MAX_TEXTURE_IMAGE_UNITS: 34930,
        MAX_TEXTURE_SIZE: 3379,
        ACTIVE_UNIFORMS: 35718,
        VERTEX_SHADER: 35633,
        FRAGMENT_SHADER: 35632,
        COMPILE_STATUS: 35713,
        LINK_STATUS: 35714,
        drawingBufferHeight: 960,
        drawingBufferWidth: 540,
        isContextLost: () => lost,
        _setLost: (v: boolean) => { lost = v; },
        _calls: calls,
        _vaoExt: vaoExt,
        getSupportedExtensions: () => ['OES_vertex_array_object', 'WEBGL_compressed_texture_s3tc'],
        getExtension: (name: string) => {
          calls.getExtension.push(name);
          return name === 'OES_vertex_array_object' ? vaoExt : null;
        },
        getParameter: (pname: number) => {
          if (pname === 34930) return 4;
          if (pname === 3379) return 4096;
          if (pname === 32873) return boundTex2d;
          if (pname === 34964) return boundArrayBuf;
          return 0;
        },
        createFramebuffer: () => {
          calls.createFramebuffer += 1;
          return { fbo: nextId++ };
        },
        bindFramebuffer: () => undefined,
        createTexture: () => ({ tex: nextId++ }),
        deleteTexture: () => { calls.deleteTexture += 1; },
        activeTexture: (unit: number) => { calls.activeTexture.push(unit); },
        bindTexture: (_target: number, tex: unknown) => {
          boundTex2d = tex;
          calls.bindTexture.push(tex);
        },
        texImage2D: () => undefined,
        texParameteri: (t: number, p: number, v: number) => { calls.texParameteri.push([t, p, v]); },
        createBuffer: () => ({ buf: nextId++ }),
        deleteBuffer: () => { calls.deleteBuffer += 1; },
        bindBuffer: (_t: number, buf: unknown) => { boundArrayBuf = buf; },
        bufferData: () => { calls.bufferData += 1; },
        bufferSubData: () => { calls.bufferSubData += 1; },
        createProgram: () => ({ prog: nextId++ }),
        deleteProgram: () => { calls.deleteProgram += 1; },
        createShader: () => ({ shader: nextId++ }),
        shaderSource: () => undefined,
        compileShader: () => undefined,
        getShaderParameter: () => true,
        attachShader: () => undefined,
        linkProgram: () => undefined,
        getProgramParameter: (_p: unknown, pname: number) => (pname === 35718 ? uniformDefs.length : true),
        getActiveUniform: (_p: unknown, idx: number) => uniformDefs[idx],
        getUniformLocation: (_p: unknown, name: string) => {
          const hit = uniformDefs.find((u) => u.name === name || u.name.startsWith(`${name}[`));
          return hit ? hit.loc : null;
        },
        getAttribLocation: (_p: unknown, name: string) => (name in attribMap ? attribMap[name] : -1),
        enableVertexAttribArray: () => undefined,
        disableVertexAttribArray: () => undefined,
        vertexAttribPointer: () => undefined,
        useProgram: (p: unknown) => { calls.useProgram.push(p); },
        uniform1i: () => undefined,
        uniform1iv: () => undefined,
        uniform2f: () => undefined,
        uniformMatrix4fv: () => undefined,
        drawArrays: (mode: number, first: number, count: number) => { calls.drawArrays.push([mode, first, count]); },
        enable: (cap: number) => { calls.enable.push(cap); },
        disable: (cap: number) => { calls.disable.push(cap); },
        clearColor: () => undefined,
        clear: (mask: number) => { calls.clear.push(mask); },
        viewport: (x: number, y: number, w: number, h: number) => { calls.viewport.push([x, y, w, h]); },
        scissor: (x: number, y: number, w: number, h: number) => { calls.scissor.push([x, y, w, h]); },
        blendEquation: (eq: number) => { calls.blendEquation.push(eq); },
        blendFunc: (a: number, b: number) => { calls.blendFunc.push([a, b]); },
        blendFuncSeparate: (a: number, b: number, c: number, d: number) => { calls.blendFuncSeparate.push([a, b, c, d]); },
      };
      return { gl, calls, vaoExt };
    };

    const makeMockWrapperClass = (propName: string) =>
      class MockWrapper {
        gl: Record<string, unknown>;
        args: unknown[];
        recreated = 0;
        destroyed = 0;
        updates: unknown[][] = [];
        format = 6408;
        minFilter = 9729;
        magFilter = 9729;
        [key: string]: unknown;
        constructor(gl: Record<string, unknown>, ...args: unknown[]) {
          this.gl = gl;
          this.args = args;
          this[propName] = { handle: propName, args };
        }
        createResource(): void {
          this.recreated += 1;
        }
        update(...uargs: unknown[]): void {
          this.updates.push(uargs);
        }
        destroy(): void {
          this.destroyed += 1;
          this[propName] = null;
        }
      };

    const MockTexWrapper = makeMockWrapperClass('webGLTexture');
    const MockBufWrapper = makeMockWrapperClass('webGLBuffer');
    const MockProgWrapper = makeMockWrapperClass('webGLProgram');
    const MockAttribWrapper = class {
      webGLAttribLocation: number;
      recreated = 0;
      destroyed = 0;
      constructor(gl: Record<string, unknown>, program: { webGLProgram: unknown }, name: string) {
        this.webGLAttribLocation = (gl.getAttribLocation as (p: unknown, n: string) => number)(
          program.webGLProgram,
          name,
        );
      }
      createResource(): void { this.recreated += 1; }
      destroy(): void { this.destroyed += 1; }
    };
    const MockUniformWrapper = class {
      webGLUniformLocation: unknown;
      recreated = 0;
      destroyed = 0;
      constructor(gl: Record<string, unknown>, program: { webGLProgram: unknown }, name: string) {
        this.webGLUniformLocation = (gl.getUniformLocation as (p: unknown, n: string) => unknown)(
          program.webGLProgram,
          name,
        );
      }
      createResource(): void { this.recreated += 1; }
      destroy(): void { this.destroyed += 1; }
    };

    let mockPipelineManagerEvents: string[] = [];
    const mockMultiDrawRects: unknown[][] = [];
    class MockPipelineManager {
      renderer: Record<string, unknown>;
      booted = false;
      destroyed = false;
      flushCount = 0;
      restoreVaoAtCall: unknown = undefined;
      constructor(renderer: Record<string, unknown>) {
        this.renderer = renderer;
      }
      boot(): void {
        this.booted = true;
        mockPipelineManagerEvents.push('boot');
      }
      flush(): void {
        this.flushCount += 1;
      }
      restoreContext(): void {
        this.restoreVaoAtCall = this.renderer.vaoExtension;
        mockPipelineManagerEvents.push('restoreContext');
      }
      preBatchCamera(): void { mockPipelineManagerEvents.push('preBatchCamera'); }
      postBatchCamera(): void { mockPipelineManagerEvents.push('postBatchCamera'); }
      setMulti(): Record<string, unknown> {
        return {
          drawFillRect: (...args: unknown[]) => {
            mockMultiDrawRects.push(args);
          },
        };
      }
      destroy(): void {
        this.destroyed = true;
        mockPipelineManagerEvents.push('destroy');
      }
    }

    const SlimWebGLRenderer = runCjsStub(PHASER_SLIM_WEBGL_RENDERER, (id) => {
      if (id === 'phaser/src/utils/array/Remove.js') return realArrayRemove;
      if (id === 'phaser/src/cameras/2d/events/index.js') return PHASER_SLIM_EVENT_BARRELS['cameras/2d/events/index.js'];
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/const.js') return realConst;
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/renderer/events/index.js') return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
      if (id === 'phaser/src/math/pow2/IsSizePowerOfTwo.js') return realIsSizePOT;
      if (id === 'phaser/src/math/Matrix4.js') return realSlimMatrix4;
      if (id === 'phaser/src/utils/NOOP.js') return realNoop;
      if (id === 'phaser/src/renderer/webgl/PipelineManager.js') return MockPipelineManager;
      if (id === 'phaser/src/scale/events/index.js') return PHASER_SLIM_EVENT_BARRELS['scale/events/index.js'];
      if (id === 'phaser/src/textures/events/index.js') return PHASER_SLIM_EVENT_BARRELS['textures/events/index.js'];
      if (id === 'phaser/src/renderer/webgl/Utils.js') return realWebGLUtils;
      if (id === 'phaser/src/renderer/webgl/wrappers/WebGLBufferWrapper.js') return MockBufWrapper;
      if (id === 'phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js') return MockProgWrapper;
      if (id === 'phaser/src/renderer/webgl/wrappers/WebGLTextureWrapper.js') return MockTexWrapper;
      if (id === 'phaser/src/renderer/webgl/wrappers/WebGLAttribLocationWrapper.js') return MockAttribWrapper;
      if (id === 'phaser/src/renderer/webgl/wrappers/WebGLUniformLocationWrapper.js') return MockUniformWrapper;
      throw new Error(`Unexpected SlimWebGLRenderer require: ${id}`);
    }) as new (game: unknown) => Record<string, unknown>;

    const makeWebGLGame = (opts: { customContext?: unknown; mipmapFilter?: string } = {}) => {
      const { gl, calls, vaoExt } = makeMockWebGLContext();
      const canvasListeners = new Map<string, Array<(...args: unknown[]) => void>>();
      const canvas = {
        width: 540,
        height: 960,
        getContext: (kind: string) => (kind === 'webgl' ? gl : null),
        addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          const list = canvasListeners.get(ev) ?? [];
          list.push(fn);
          canvasListeners.set(ev, list);
        },
        removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          const list = canvasListeners.get(ev) ?? [];
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        },
      };
      const scale = Object.assign(new TinyEmitter(), { baseSize: { width: 540, height: 960 } });
      const defaultTex = new MockTexWrapper(gl);
      const normalTex = new MockTexWrapper(gl);
      const whiteTex = new MockTexWrapper(gl);
      const textures = Object.assign(new TinyEmitter(), {
        getFrame: (key: string) => ({
          glTexture: key === '__DEFAULT' ? defaultTex : key === '__NORMAL' ? normalTex : whiteTex,
        }),
      });
      const game = {
        canvas,
        context: null as unknown,
        scale,
        textures,
        scene: { customViewports: false },
        config: {
          transparent: false,
          desynchronized: false,
          antialiasGL: true,
          premultipliedAlpha: true,
          failIfMajorPerformanceCaveat: false,
          powerPreference: 'default',
          preserveDrawingBuffer: false,
          clearBeforeRender: true,
          antialias: true,
          backgroundColor: { redGL: 0.1, greenGL: 0.2, blueGL: 0.3, alphaGL: 1 },
          roundPixels: false,
          maxTextures: -1,
          maxTextureSize: 0,
          batchSize: 64,
          maxLights: 10,
          mipmapFilter: opts.mipmapFilter ?? 'LINEAR_MIPMAP_LINEAR',
          context: opts.customContext ?? null,
          pipeline: {},
          defaultPipeline: 'MultiPipeline',
          autoMobilePipeline: true,
        },
      };
      return { game, gl, calls, vaoExt, canvasListeners, scale, textures, defaultTex, whiteTex };
    };

    // 18b. WebGLRenderer init/boot: 0 offscreen FBOs, 0 compressed-texture probes, blend modes, context loss/restore fixes
    mockPipelineManagerEvents = [];
    mockMultiDrawRects.length = 0;
    const webglEnv = makeWebGLGame();
    const glr = new SlimWebGLRenderer(webglEnv.game);
    expect(glr.type).toBe(realConst.WEBGL);
    expect(glr.maxTextures).toBe(4);
    expect(glr.textureIndexes).toEqual([0, 1, 2, 3]);
    expect(glr.getMaxTextureSize).toBeTypeOf('function');
    expect((glr.getMaxTextureSize as () => number)()).toBe(4096);
    expect(glr.mipmapFilter).toBe(9987); // LINEAR_MIPMAP_LINEAR
    expect(glr.blendModes).toHaveLength(28);
    expect((glr.blendModes as Array<{ equation: number }>)[17]!.equation).toBe(32779); // ERASE = FUNC_REVERSE_SUBTRACT
    expect(glr.hasActiveStencilMask).toBeTypeOf('function');
    expect((glr.hasActiveStencilMask as () => boolean)()).toBe(false);
    // CRITICAL REAL-PLAYER WIN #1: 0 compressed-texture gl.getExtension probes (ONLY OES_vertex_array_object)
    expect(webglEnv.calls.getExtension).toEqual(['OES_vertex_array_object']);
    expect(glr.vaoExtension).toBe(webglEnv.vaoExt);
    expect(glr.compression).toEqual({ IMG: true });

    // Boot via textures.ready -> CRITICAL REAL-PLAYER WIN #2: 0 offscreen RenderTarget FBOs allocated!
    webglEnv.textures.emit('ready');
    expect(glr.isBooted).toBe(true);
    expect(webglEnv.calls.createFramebuffer).toBe(0);
    expect(glr.renderTarget).toBeNull();
    expect(glr.maskTarget).toBeNull();
    expect(glr.maskSource).toBeNull();
    expect(glr.blankTexture).toBe(webglEnv.defaultTex);
    expect(glr.whiteTexture).toBe(webglEnv.whiteTex);
    expect(glr.width).toBe(540);
    expect(glr.height).toBe(960);
    // Duplicate boot() is a no-op (only 1 RESIZE listener)
    (glr.boot as () => void)();
    expect(webglEnv.scale.listeners.get('resize')?.length ?? 0).toBe(1);

    // setContextHandlers MUST remove previousContextRestoredHandler from 'webglcontextrestored' (fixing stock Phaser bug)
    expect(webglEnv.canvasListeners.get('webglcontextlost')?.length).toBe(1);
    expect(webglEnv.canvasListeners.get('webglcontextrestored')?.length).toBe(1);
    (glr.setContextHandlers as (l?: unknown, r?: unknown) => void)(
      function (this: Record<string, unknown>, e: unknown) { (this.dispatchContextLost as (ev: unknown) => void)(e); },
      function (this: Record<string, unknown>, e: unknown) { (this.dispatchContextRestored as (ev: unknown) => void)(e); },
    );
    expect(webglEnv.canvasListeners.get('webglcontextlost')?.length).toBe(1);
    expect(webglEnv.canvasListeners.get('webglcontextrestored')?.length).toBe(1);

    // Track wrapper creation, canvasToTexture, createTextureFromSource, setTextureFilter, setProgram
    const createdTex = (glr.createTextureFromSource as (...a: unknown[]) => Record<string, unknown>)(
      { width: 64, height: 64 },
      64,
      64,
      0,
      false,
    );
    expect((glr.glTextureWrappers as unknown[]).includes(createdTex)).toBe(true);
    expect(() =>
      (glr.createTextureFromSource as (...a: unknown[]) => unknown)({ compressed: true, width: 64, height: 64 }, 64, 64, 0),
    ).toThrow(/Renderer\.WebGL\.WebGLRenderer\.createTextureFromSource\(compressed\)/);
    const webglCanvasTex = (glr.createCanvasTexture as (...a: unknown[]) => Record<string, unknown>)(
      { width: 32, height: 16 },
      true,
      false,
    );
    expect((glr.updateCanvasTexture as (...a: unknown[]) => unknown)({ width: 32, height: 16 }, webglCanvasTex, true, true)).toBe(
      webglCanvasTex,
    );
    expect((webglCanvasTex.updates as unknown[][]).length).toBe(1);
    (glr.setTextureFilter as (t: unknown, f: number) => unknown)(webglCanvasTex, 1);
    expect(webglCanvasTex.minFilter).toBe(9728); // NEAREST
    expect(webglCanvasTex.magFilter).toBe(9728);

    const uint8PotTex = (glr.createUint8ArrayTexture as (...a: unknown[]) => Record<string, unknown>)(
      new Uint8Array([127, 127, 255, 255]),
      1,
      1,
    );
    expect((glr.glTextureWrappers as unknown[]).includes(uint8PotTex)).toBe(true);
    expect((uint8PotTex.args as unknown[])[3]).toBe(10497); // gl.REPEAT for 1x1 POT
    const uint8NpotTex = (glr.createUint8ArrayTexture as (...a: unknown[]) => Record<string, unknown>)(
      new Uint8Array(12),
      3,
      1,
    );
    expect((uint8NpotTex.args as unknown[])[3]).toBe(33071); // gl.CLAMP_TO_EDGE for 3x1 NPOT

    const prog = (glr.createProgram as (v: string, f: string) => Record<string, unknown>)('vs', 'fs');
    expect((glr.setProgram as (p: unknown) => boolean)(prog)).toBe(true);
    expect((glr.setProgram as (p: unknown) => boolean)(prog)).toBe(false);

    // Context lost & restored lifecycle (verifies textureIndexes does NOT double and vaoExtension is refreshed before restoreContext)
    const contextEvents: string[] = [];
    (glr.on as (ev: string, fn: () => void) => void)('losewebgl', () => contextEvents.push('lose'));
    (glr.on as (ev: string, fn: () => void) => void)('restorewebgl', () => contextEvents.push('restore'));
    let preventCount = 0;
    const ctxEv = { preventDefault: () => { preventCount += 1; } };
    (webglEnv.gl._setLost as (v: boolean) => void)(true);
    (webglEnv.canvasListeners.get('webglcontextlost')![0] as (e: unknown) => void)(ctxEv);
    expect(glr.contextLost).toBe(true);
    expect(contextEvents).toEqual(['lose']);
    expect(preventCount).toBe(1);
    // While contextLost=true, preRender/render/postRender are no-ops
    const clearBeforeLost = webglEnv.calls.clear.length;
    (glr.preRender as () => void)();
    (glr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, [], {});
    (glr.postRender as () => void)();
    expect(webglEnv.calls.clear.length).toBe(clearBeforeLost);
    // Context restored: wrappers recreated, textureIndexes stays length 4 (fixed stock bug!), RESTORE_WEBGL emitted
    (webglEnv.gl._setLost as (v: boolean) => void)(false);
    (webglEnv.canvasListeners.get('webglcontextrestored')![0] as (e: unknown) => void)(ctxEv);
    expect(glr.contextLost).toBe(false);
    expect(contextEvents).toEqual(['lose', 'restore']);
    expect(preventCount).toBe(2);
    expect(glr.textureIndexes).toEqual([0, 1, 2, 3]);
    expect(createdTex.recreated).toBe(1);
    expect(prog.recreated).toBe(1);
    expect((glr.pipelines as MockPipelineManager).restoreVaoAtCall).toBe(webglEnv.vaoExt);
    // CULL_FACE must remain disabled on restore (not re-enabled like stock Phaser bug)
    expect(webglEnv.calls.disable.includes(2884)).toBe(true);
    expect(webglEnv.calls.enable.includes(2884)).toBe(false);

    // preRender -> render (blend mode switching + type look-ahead + camera bg + flash/fade) -> postRender
    const glCamEvents: string[] = [];
    let glFlashCalls = 0;
    let glFadeCalls = 0;
    const glCam = Object.assign(new TinyEmitter(), {
      x: 0,
      y: 0,
      width: 540,
      height: 960,
      dirty: true,
      mask: null as unknown,
      backgroundColor: { redGL: 0.2, greenGL: 0.3, blueGL: 0.4, alphaGL: 0.5 },
      flashEffect: { isRunning: true, postRenderWebGL: () => { glFlashCalls += 1; } },
      fadeEffect: { isRunning: false, isComplete: true, postRenderWebGL: () => { glFadeCalls += 1; } },
    });
    glCam.on('prerender', () => glCamEvents.push('pre'));
    glCam.on('postrender', () => glCamEvents.push('post'));
    const renderedTypes: Array<{ type: string; newType: boolean; nextTypeMatch: boolean; finalType: boolean }> = [];
    const glChildren = [
      {
        type: 'Graphics',
        blendMode: 0,
        renderWebGL: () => renderedTypes.push({ type: 'Graphics', newType: Boolean(glr.newType), nextTypeMatch: Boolean(glr.nextTypeMatch), finalType: Boolean(glr.finalType) }),
      },
      {
        type: 'Graphics',
        blendMode: 1,
        renderWebGL: () => renderedTypes.push({ type: 'Graphics2', newType: Boolean(glr.newType), nextTypeMatch: Boolean(glr.nextTypeMatch), finalType: Boolean(glr.finalType) }),
      },
      {
        type: 'Text',
        blendMode: 0,
        renderWebGL: () => renderedTypes.push({ type: 'Text', newType: Boolean(glr.newType), nextTypeMatch: Boolean(glr.nextTypeMatch), finalType: Boolean(glr.finalType) }),
      },
    ];
    (glr.preRender as () => void)();
    (glr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, glChildren, glCam);
    (glr.postRender as () => void)();
    expect(glCamEvents).toEqual(['pre', 'post']);
    expect(glCam.dirty).toBe(false);
    expect(glFlashCalls).toBe(1);
    expect(glFadeCalls).toBe(1);
    expect(mockMultiDrawRects.length).toBe(1);
    expect(renderedTypes).toEqual([
      { type: 'Graphics', newType: true, nextTypeMatch: true, finalType: false },
      { type: 'Graphics2', newType: false, nextTypeMatch: false, finalType: false },
      { type: 'Text', newType: true, nextTypeMatch: false, finalType: true },
    ]);

    // [Audit R134 #1 / Mobile WebGL P1] When MobilePipeline is pipelines.default (autoMobilePipeline on mobile), camera bg + flashEffect + fadeEffect MUST reuse pipelines.default instead of calling setMulti() (preventing mid-combat MultiPipeline shader compile & ~62ms LongTask stutter!)
    const mobileDrawRects: unknown[][] = [];
    const mobileDefaultPipe = {
      name: 'MobilePipeline',
      drawFillRect: (...args: unknown[]) => {
        mobileDrawRects.push(args);
      },
    };
    const origPipelines = glr.pipelines;
    let mobileSetMultiCalls = 0;
    const mobileSetCalls: unknown[] = [];
    let mobileFlashPipe: unknown = null;
    let mobileFadePipe: unknown = null;
    glr.pipelines = {
      default: mobileDefaultPipe,
      _mobilePipeline: mobileDefaultPipe,
      _multiPipeline: null,
      flush: () => undefined,
      preBatchCamera: () => undefined,
      postBatchCamera: () => undefined,
      set: (p: unknown) => {
        mobileSetCalls.push(p);
        return p;
      },
      setMulti: () => {
        mobileSetMultiCalls += 1;
        return { drawFillRect: () => undefined };
      },
    };
    const mobileCam = Object.assign(new TinyEmitter(), {
      x: 0,
      y: 0,
      width: 390,
      height: 844,
      dirty: true,
      mask: null,
      backgroundColor: { redGL: 0.1, greenGL: 0.1, blueGL: 0.1, alphaGL: 1 },
      flashEffect: {
        isRunning: true,
        postRenderWebGL: (p: unknown) => {
          mobileFlashPipe = p;
        },
      },
      fadeEffect: {
        isRunning: true,
        isComplete: false,
        postRenderWebGL: (p: unknown) => {
          mobileFadePipe = p;
        },
      },
    });
    (glr.preRenderCamera as (c: unknown) => void)(mobileCam);
    (glr.postRenderCamera as (c: unknown) => void)(mobileCam);
    expect(mobileSetMultiCalls).toBe(0);
    expect(mobileSetCalls).toEqual([mobileDefaultPipe, mobileDefaultPipe]);
    expect(mobileDrawRects).toHaveLength(1);
    expect(mobileFlashPipe).toBe(mobileDefaultPipe);
    expect(mobileFadePipe).toBe(mobileDefaultPipe);
    // Integrated check with REAL SlimPipelineManager in mobile mode (autoMobilePipeline=true, desktop=false): MultiPipeline MUST stay unbooted!
    deviceState.os.desktop = false;
    const realMobilePm = new SlimPipelineManager(mockRenderer);
    (realMobilePm.boot as (cfg: unknown, def: string, autoMobile: boolean) => void)(undefined, 'MultiPipeline', true);
    const realMobileDrawRects: unknown[][] = [];
    (realMobilePm.MOBILE_PIPELINE as Record<string, unknown>).drawFillRect = (...args: unknown[]) => {
      realMobileDrawRects.push(args);
    };
    glr.pipelines = realMobilePm;
    (glr.preRenderCamera as (c: unknown) => void)(mobileCam);
    (glr.postRenderCamera as (c: unknown) => void)(mobileCam);
    expect((realMobilePm.pipelines as { has: (k: string) => boolean }).has('MultiPipeline')).toBe(false);
    expect(realMobilePm._multiPipeline).toBeNull();
    expect(realMobileDrawRects).toHaveLength(1);
    expect(mobileFlashPipe).toBe(realMobilePm.MOBILE_PIPELINE);
    expect(mobileFadePipe).toBe(realMobilePm.MOBILE_PIPELINE);
    (realMobilePm.destroy as () => void)();
    deviceState.os.desktop = true;
    // [Audit R137 #4] Custom defaultPipeline subclassing MultiPipeline (with drawFillRect) MUST NOT intercept camera bg/flash/fade — only built-in _mobilePipeline/_multiPipeline qualify for fast-path!
    let customDefaultFillCalls = 0;
    let fallbackMultiFillCalls = 0;
    const customShaderDefault = {
      name: 'CustomCRTDefault',
      drawFillRect: () => {
        customDefaultFillCalls += 1;
      },
    };
    const fallbackMultiPipe = {
      name: 'MultiPipeline',
      drawFillRect: () => {
        fallbackMultiFillCalls += 1;
      },
    };
    let customDefaultSetMultiCalls = 0;
    glr.pipelines = {
      default: customShaderDefault,
      _mobilePipeline: null,
      _multiPipeline: fallbackMultiPipe,
      flush: () => undefined,
      preBatchCamera: () => undefined,
      postBatchCamera: () => undefined,
      set: (p: unknown) => p,
      setMulti: () => {
        customDefaultSetMultiCalls += 1;
        return fallbackMultiPipe;
      },
    };
    (glr.preRenderCamera as (c: unknown) => void)(mobileCam);
    (glr.postRenderCamera as (c: unknown) => void)(mobileCam);
    expect(customDefaultFillCalls).toBe(0);
    expect(customDefaultSetMultiCalls).toBe(2);
    expect(fallbackMultiFillCalls).toBe(1);
    expect(mobileFlashPipe).toBe(fallbackMultiPipe);
    expect(mobileFadePipe).toBe(fallbackMultiPipe);

    // [Audit R137 #4] If a render/drawFillRect callback nulls renderer.gl and throws, unwindCameraOnError must NOT mask the original error with a secondary gl TypeError and must pop scissorStack!
    const origGl = glr.gl;
    const scissorDepthBeforeGlNull = (glr.scissorStack as unknown[]).length;
    glr.pipelines = {
      default: null,
      _mobilePipeline: null,
      _multiPipeline: null,
      flush: () => undefined,
      preBatchCamera: () => undefined,
      postBatchCamera: () => undefined,
      set: (p: unknown) => p,
      setMulti: () => ({
        drawFillRect: () => {
          glr.gl = null;
          throw new Error('original-drawfill-after-destroy');
        },
      }),
    };
    expect(() => (glr.preRenderCamera as (c: unknown) => void)(mobileCam)).toThrow('original-drawfill-after-destroy');
    expect((glr.scissorStack as unknown[]).length).toBe(scissorDepthBeforeGlNull);
    glr.gl = origGl;

    // [Audit R143 #5] WebGLRenderer.boot() MUST NOT mark isBooted=true before pipelineManager.boot() succeeds (so failed boot does not block retry or leave inconsistent isBooted state)
    const origIsBooted = glr.isBooted;
    const origBlankTex = glr.blankTexture;
    let retryBootCount = 0;
    glr.isBooted = false;
    glr.blankTexture = null;
    glr.pipelines = {
      boot: () => {
        retryBootCount += 1;
        if (retryBootCount === 1) {
          throw new Error('pipeline-boot-fail-r143');
        }
      },
      resize: () => undefined,
    };
    expect(() => (glr.boot as () => void)()).toThrow('pipeline-boot-fail-r143');
    expect(glr.isBooted).toBe(false);
    expect(glr.blankTexture).toBeNull();
    // Retry now runs instead of short-circuiting on a stale isBooted=true
    expect(() => (glr.boot as () => void)()).not.toThrow();
    expect(retryBootCount).toBe(2);
    expect(glr.isBooted).toBe(true);
    glr.isBooted = origIsBooted;
    glr.blankTexture = origBlankTex;
    glr.pipelines = origPipelines;

    // [Audit R150 #1] setContextHandlers MUST only record context*Handler / previousContext*Handler AFTER each canvas.addEventListener succeeds (leaving unattached slots at NOOP)
    const origCanvas = glr.canvas;
    const origLostH = glr.contextLostHandler;
    const origRestoredH = glr.contextRestoredHandler;
    const origPrevLostH = glr.previousContextLostHandler;
    const origPrevRestoredH = glr.previousContextRestoredHandler;
    const removedEvents: string[] = [];
    glr.canvas = {
      removeEventListener: (ev: string) => {
        removedEvents.push(ev);
      },
      addEventListener: (ev: string) => {
        if (ev === 'webglcontextrestored') {
          throw new Error('restored-listener-boom');
        }
      },
    };
    expect(() => (glr.setContextHandlers as () => void)()).toThrow('restored-listener-boom');
    // 'webglcontextlost' succeeded -> recorded; 'webglcontextrestored' threw -> stayed NOOP (distinct from attached handler!)
    expect(glr.contextLostHandler).toBe(glr.previousContextLostHandler);
    expect(glr.contextRestoredHandler).toBe(glr.previousContextRestoredHandler);
    expect(glr.contextLostHandler).not.toBe(glr.contextRestoredHandler);
    removedEvents.length = 0;
    glr.canvas = {
      removeEventListener: (ev: string) => {
        removedEvents.push(ev);
      },
      addEventListener: () => {
        throw new Error('lost-listener-boom');
      },
    };
    expect(() => (glr.setContextHandlers as () => void)()).toThrow('lost-listener-boom');
    // Only the previously attached 'webglcontextlost' listener was removed (NOT the unattached 'webglcontextrestored'!), and now both slots are reset to NOOP!
    expect(removedEvents).toEqual(['webglcontextlost']);
    expect(glr.contextLostHandler).toBe(glr.contextRestoredHandler);
    glr.canvas = origCanvas;
    glr.contextLostHandler = origLostH;
    glr.contextRestoredHandler = origRestoredH;
    glr.previousContextLostHandler = origPrevLostH;
    glr.previousContextRestoredHandler = origPrevRestoredH;

    // Boundary safety: if pipelines.default lacks drawFillRect AND setMulti() returns undefined (removed MultiPipeline), camera pre/postRender must NOT throw TypeError
    glr.pipelines = {
      default: { name: 'CustomNoDrawFillRect' },
      flush: () => undefined,
      preBatchCamera: () => undefined,
      postBatchCamera: () => undefined,
      set: (p: unknown) => p,
      setMulti: () => {
        mobileSetMultiCalls += 1;
        return undefined;
      },
    };
    expect(() => (glr.preRenderCamera as (c: unknown) => void)(mobileCam)).not.toThrow();
    expect(() => (glr.postRenderCamera as (c: unknown) => void)(mobileCam)).not.toThrow();
    expect(mobileSetMultiCalls).toBe(2);
    glr.pipelines = origPipelines;

    // Pruned WebGLRenderer methods + mask guards fail loud
    for (const pruned of [
      'beginCapture',
      'endCapture',
      'createFramebuffer',
      'deleteFramebuffer',
      'pushFramebuffer',
      'setFramebuffer',
      'popFramebuffer',
      'restoreFramebuffer',
      'beginBitmapMask',
      'drawBitmapMask',
      'clearStencilMask',
      'restoreStencilMask',
      'getCurrentStencilMask',
      'snapshot',
      'snapshotArea',
      'snapshotPixel',
      'snapshotFramebuffer',
      'videoToTexture',
      'createVideoTexture',
      'updateVideoTexture',
      'getCompressedTextures',
      'getCompressedTextureName',
      'supportsCompressedTexture',
      'addBlendMode',
      'updateBlendMode',
      'removeBlendMode',
      'hasExtension',
      'getExtension',
      'resetProgram',
      'getAspectRatio',
      'createIndexBuffer',
      'captureFrame',
      'captureNextFrame',
      'getFps',
      'log',
      'startCapture',
      'stopCapture',
      'onCapture',
    ]) {
      expect(() => (glr[pruned] as () => void)(), `expected WebGLRenderer.${pruned} to fail loud`).toThrow(
        new RegExp(`Renderer\\.WebGL\\.WebGLRenderer\\.${pruned}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    glCam.mask = { active: true };
    expect(() => (glr.preRenderCamera as (c: unknown) => void)(glCam)).toThrow(
      /Renderer\.WebGL\.WebGLRenderer\.preRenderCamera\(mask\)/,
    );
    glCam.mask = null;
    expect(() => (glr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, [{ mask: { active: true } }], glCam)).toThrow(
      /Renderer\.WebGL\.WebGLRenderer\.render\(mask\)/,
    );

    // Pre-boot & post-boot destroy() detach READY/RESIZE/canvas context listeners cleanly & idempotently
    const preGlEnv = makeWebGLGame();
    const preGlr = new SlimWebGLRenderer(preGlEnv.game);
    expect(preGlEnv.textures.listeners.get('ready')?.length).toBe(1);
    (preGlr.destroy as () => void)();
    expect(preGlEnv.textures.listeners.get('ready')?.length ?? 0).toBe(0);
    expect(preGlEnv.canvasListeners.get('webglcontextlost')?.length ?? 0).toBe(0);
    expect(preGlEnv.canvasListeners.get('webglcontextrestored')?.length ?? 0).toBe(0);
    expect(() => (preGlr.destroy as () => void)()).not.toThrow();

    (glr.destroy as () => void)();
    expect(webglEnv.scale.listeners.get('resize')?.length ?? 0).toBe(0);
    expect(webglEnv.canvasListeners.get('webglcontextlost')?.length ?? 0).toBe(0);
    expect(webglEnv.canvasListeners.get('webglcontextrestored')?.length ?? 0).toBe(0);
    expect(createdTex.destroyed).toBe(1);

    // [Audit R152 #1] WebGLRenderer.destroy() MUST still destroy all remaining GPU wrappers, remove EventEmitter listeners,
    // null renderer refs, and reset isBooted=false when pipelines.destroy() or an individual GPU wrapper .destroy() throws
    {
      const env1 = makeWebGLGame();
      const r1 = new SlimWebGLRenderer(env1.game);
      (r1.boot as () => void)();
      let listenerCalls = 0;
      (r1.on as (ev: string, fn: () => void) => void)('resize', () => {
        listenerCalls += 1;
      });
      let w1Destroyed = 0;
      let w2Destroyed = 0;
      (r1.glTextureWrappers as unknown[]).push({ destroy: () => { w1Destroyed += 1; } });
      (r1.glBufferWrappers as unknown[]).push({ destroy: () => { w2Destroyed += 1; } });
      r1.pipelines = {
        destroy: () => {
          throw new Error('pipeline-teardown-boom');
        },
      };
      expect(() => (r1.destroy as () => void)()).toThrow('pipeline-teardown-boom');
      expect(w1Destroyed).toBe(1);
      expect(w2Destroyed).toBe(1);
      expect((r1.glTextureWrappers as unknown[]).length).toBe(0);
      expect((r1.glBufferWrappers as unknown[]).length).toBe(0);
      (r1.emit as (ev: string) => void)('resize');
      expect(listenerCalls).toBe(0);
      expect(r1.gl).toBeNull();
      expect(r1.game).toBeNull();
      expect(r1.canvas).toBeNull();
      expect(r1.pipelines).toBeNull();
      expect(r1.projectionMatrix).toBeNull();
      expect(r1.isBooted).toBe(false);

      const env2 = makeWebGLGame();
      const r2 = new SlimWebGLRenderer(env2.game);
      (r2.boot as () => void)();
      let survivingWrapperDestroyed = 0;
      (r2.glUniformLocationWrappers as unknown[]).push({
        destroy: () => {
          throw new Error('wrapper-boom');
        },
      });
      (r2.glTextureWrappers as unknown[]).push({
        destroy: () => {
          survivingWrapperDestroyed += 1;
        },
      });
      expect(() => (r2.destroy as () => void)()).toThrow('wrapper-boom');
      expect(survivingWrapperDestroyed).toBe(1);
      expect((r2.glUniformLocationWrappers as unknown[]).length).toBe(0);
      expect((r2.glTextureWrappers as unknown[]).length).toBe(0);
      expect(r2.gl).toBeNull();
      expect(r2.isBooted).toBe(false);
    }
    expect(prog.destroyed).toBe(1);
    expect(glr.isBooted).toBe(false);
    expect(glr.contextLost).toBe(true);
    expect(() => (glr.destroy as () => void)()).not.toThrow();

    // [R162 B-5c P2] WebGLRenderer.deleteProgram() clears currentProgram when deleting the active program (including if program.destroy throws)
    {
      const b5rEnv = makeWebGLGame();
      const b5Glr = new SlimWebGLRenderer(b5rEnv.game);
      b5rEnv.textures.emit('ready');
      const p1 = (b5Glr.createProgram as (v: string, f: string) => Record<string, unknown>)('vs1', 'fs1');
      const p2 = (b5Glr.createProgram as (v: string, f: string) => Record<string, unknown>)('vs2', 'fs2');
      (b5Glr.setProgram as (p: unknown) => boolean)(p1);
      expect(b5Glr.currentProgram).toBe(p1);
      // Deleting an inactive program MUST preserve currentProgram
      (b5Glr.deleteProgram as (p: unknown) => unknown)(p2);
      expect(b5Glr.currentProgram).toBe(p1);
      // Deleting the active program MUST clear currentProgram to null
      (b5Glr.deleteProgram as (p: unknown) => unknown)(p1);
      expect(b5Glr.currentProgram).toBeNull();
      // Even if program.destroy() throws, currentProgram MUST already be cleared
      const p3 = (b5Glr.createProgram as (v: string, f: string) => Record<string, unknown>)('vs3', 'fs3');
      p3.destroy = () => {
        throw new Error('b5c-prog-destroy-boom');
      };
      (b5Glr.setProgram as (p: unknown) => boolean)(p3);
      expect(() => (b5Glr.deleteProgram as (p: unknown) => unknown)(p3)).toThrow('b5c-prog-destroy-boom');
      expect(b5Glr.currentProgram).toBeNull();
      (b5Glr.destroy as () => void)();
    }

    // 18c. WebGLPipeline VM + real WebGLShader + REAL src/render/fastGraphicsBatch.ts fast-path verification
    const SlimWebGLPipeline = runCjsStub(PHASER_SLIM_WEBGL_PIPELINE, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/renderer/webgl/pipelines/events/index.js') {
        return PHASER_SLIM_EVENT_BARRELS['renderer/webgl/pipelines/events/index.js'];
      }
      if (id === 'phaser/src/utils/object/GetFastValue.js') return realGetFastValue;
      if (id === 'phaser/src/math/Matrix4.js') return realSlimMatrix4;
      if (id === 'phaser/src/renderer/events/index.js') return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
      if (id === 'phaser/src/renderer/webgl/Utils.js') return realWebGLUtils;
      if (id === 'phaser/src/renderer/webgl/WebGLShader.js') return realWebGLShader;
      throw new Error(`Unexpected SlimWebGLPipeline require: ${id}`);
    }) as new (config: Record<string, unknown>) => Record<string, unknown>;

    const pipeEnv = makeWebGLGame();
    const pipeRenderer = new SlimWebGLRenderer(pipeEnv.game);
    pipeEnv.textures.emit('ready');
    const multiAttribs = [
      { name: 'inPosition', size: 2 },
      { name: 'inTexCoord', size: 2 },
      { name: 'inTexId' },
      { name: 'inTintEffect' },
      { name: 'inTint', size: 4, type: realWebGLConst.UNSIGNED_BYTE, normalized: true },
    ];
    const pipe = new SlimWebGLPipeline({
      game: Object.assign({}, pipeEnv.game, { renderer: pipeRenderer }),
      name: 'MultiPipeline',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: multiAttribs,
      batchSize: 16,
      resizeUniform: 'uResolution',
    });
    // Fail loud when config.renderTarget is truthy
    const badRtPipe = new SlimWebGLPipeline({
      game: Object.assign({}, pipeEnv.game, { renderer: pipeRenderer }),
      name: 'BadRT',
      renderTarget: true,
    });
    expect(() => (badRtPipe.boot as () => void)()).toThrow(
      /Renderer\.WebGL\.WebGLPipeline\.renderTarget[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );
    (badRtPipe.destroy as () => void)();

    (pipe.boot as () => void)();
    expect(pipe.hasBooted).toBe(true);
    expect(pipe.vertexCapacity).toBe(96); // 16 * 6
    expect((pipe.currentShader as Record<string, unknown>).vertexSize).toBe(28);
    expect((pipe.currentShader as Record<string, unknown>).vertexComponentCount).toBe(7);
    expect(pipe.vertexViewF32).toBeInstanceOf(Float32Array);
    expect(pipe.vertexViewU32).toBeInstanceOf(Uint32Array);
    // Duplicate boot() is a no-op
    const resizeListenersBefore = (pipeRenderer.listeners as Map<string, unknown[]>).get('resize')?.length ?? 0;
    (pipe.boot as () => void)();
    expect((pipeRenderer.listeners as Map<string, unknown[]>).get('resize')?.length ?? 0).toBe(resizeListenersBefore);

    // Uniform setters (live 4) + resize + pushBatch + batchQuad + batchTri + drawFillRect + flush + restoreContext
    expect((pipe.set1i as (...a: unknown[]) => unknown)('uMainSampler', 0)).toBe(pipe);
    expect((pipe.set1iv as (...a: unknown[]) => unknown)('uMainSampler', [0, 1, 2, 3])).toBe(pipe);
    expect((pipe.set2f as (...a: unknown[]) => unknown)('uResolution', 540, 960)).toBe(pipe);
    expect((pipe.setMatrix4fv as (...a: unknown[]) => unknown)('uProjectionMatrix', false, new Float32Array(16))).toBe(pipe);
    (pipe.resize as (w: number, h: number) => unknown)(640, 480);
    expect(pipe.width).toBe(640);
    expect(pipe.height).toBe(480);

    const tA = new MockTexWrapper(pipeEnv.gl);
    const tB = new MockTexWrapper(pipeEnv.gl);
    expect((pipe.pushBatch as (t: unknown) => number)(tA)).toBe(0);
    expect((pipe.pushBatch as (t: unknown) => number)(tA)).toBe(0);
    expect((pipe.pushBatch as (t: unknown) => number)(tB)).toBe(1);
    expect((pipe.pushBatch as (t: unknown) => number)(tA)).toBe(0);
    (pipe.drawFillRect as (...a: unknown[]) => void)(10.4, 20.8, 30, 40, 0xff00ff, 1, tA);
    expect(pipe.vertexCount).toBe(6);
    const drawCallsBefore = pipeEnv.calls.drawArrays.length;
    (pipe.flush as () => unknown)();
    expect(pipe.vertexCount).toBe(0);
    expect(pipeEnv.calls.drawArrays.length).toBe(drawCallsBefore + 1);
    expect(pipeEnv.calls.drawArrays[drawCallsBefore]).toEqual([4, 0, 6]);
    (pipe.unbind as () => void)();
    (pipe.restoreContext as () => void)();

    // REAL src/render/fastGraphicsBatch.ts integration: SlimWebGLPipeline MUST hit zero-overhead fast path (0 fallback calls)!
    let fallbackRenderCalls = 0;
    const mockFastGfx: Record<string, unknown> = {
      type: 'Graphics',
      x: 10,
      y: 20,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      alpha: 1,
      scrollFactorX: 1,
      scrollFactorY: 1,
      pipeline: pipe,
      commandBuffer: [] as number[],
      clear() { (this.commandBuffer as number[]).length = 0; return this; },
      fillStyle() { return this; },
      lineStyle() { return this; },
      fillRect() { return this; },
      fillCircle() { return this; },
      fillEllipse() { return this; },
      fillTriangle() { return this; },
      fillRoundedRect() { return this; },
      fillPoints() { return this; },
      strokeRect() { return this; },
      strokeCircle() { return this; },
      strokeEllipse() { return this; },
      strokeTriangle() { return this; },
      strokeRoundedRect() { return this; },
      strokePoints() { return this; },
      lineBetween() { return this; },
      beginPath() { return this; },
      closePath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      arc() { return this; },
      fillPath() { return this; },
      strokePath() { return this; },
      save() { return this; },
      restore() { return this; },
      translateCanvas() { return this; },
      scaleCanvas() { return this; },
      rotateCanvas() { return this; },
      setDefaultStyles() { return this; },
      renderWebGL() { fallbackRenderCalls += 1; },
      destroy() { return undefined; },
    };
    expect(installFastWebGLGraphicsBatch(mockFastGfx)).toBe(true);
    (mockFastGfx.fillStyle as (c: number, a: number) => void)(0xff8800, 0.75);
    (mockFastGfx.fillTriangle as (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => void)(
      0,
      0,
      20,
      0,
      0,
      20,
    );
    expect(getFastWebGLGraphicsBatchStats(mockFastGfx)?.triCount).toBe(1);
    const fastCam = {
      alpha: 1,
      scrollX: 0,
      scrollY: 0,
      matrix: { matrix: [1, 0, 0, 1, 0, 0] },
      addToRenderList: () => undefined,
    };
    const fastRendererShim = {
      pipelines: {
        set: () => pipe,
        preBatch: () => undefined,
        postBatch: () => undefined,
      },
    };
    (mockFastGfx.renderWebGL as (r: unknown, s: unknown, c: unknown) => void)(fastRendererShim, mockFastGfx, fastCam);
    expect(fallbackRenderCalls).toBe(0);
    expect(pipe.vertexCount).toBe(3);
    expect((pipe.vertexViewF32 as Float32Array)[0]).toBe(10); // 0 + gfx.x(10)
    expect((pipe.vertexViewF32 as Float32Array)[1]).toBe(20); // 0 + gfx.y(20)
    expect((pipe.vertexViewF32 as Float32Array)[7]).toBe(30); // 20 + gfx.x(10)
    expect((pipe.vertexViewF32 as Float32Array)[8]).toBe(20);
    (pipe.flush as () => unknown)();
    expect(pipe.vertexCount).toBe(0);

    // Pruned WebGLPipeline methods fail loud
    for (const pruned of [
      'addTextureToBatch',
      'flipProjectionMatrix',
      'bindRenderTarget',
      'setTime',
      'setBoolean',
      'set1f',
      'set3f',
      'set4f',
      'set1fv',
      'set2fv',
      'set3fv',
      'set4fv',
      'set2iv',
      'set3iv',
      'set4iv',
      'set2i',
      'set3i',
      'set4i',
      'setMatrix2fv',
      'setMatrix3fv',
    ]) {
      expect(() => (pipe[pruned] as () => void)(), `expected WebGLPipeline.${pruned} to fail loud`).toThrow(
        new RegExp(`Renderer\\.WebGL\\.WebGLPipeline\\.${pruned}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // Pipeline destroy() detaches all 4 renderer listeners cleanly & is idempotent
    (pipe.destroy as () => unknown)();
    expect(pipe.hasBooted).toBe(false);
    expect((pipeRenderer.listeners as Map<string, unknown[]>).get('resize')?.length ?? 0).toBe(0);
    expect((pipeRenderer.listeners as Map<string, unknown[]>).get('prerender')?.length ?? 0).toBe(0);
    expect((pipeRenderer.listeners as Map<string, unknown[]>).get('render')?.length ?? 0).toBe(0);
    expect((pipeRenderer.listeners as Map<string, unknown[]>).get('postrender')?.length ?? 0).toBe(0);
    expect(() => (pipe.destroy as () => unknown)()).not.toThrow();
    (pipeRenderer.destroy as () => void)();

    // [R162 B-2 P1] WebGLPipeline.destroy() guards re-entrancy, isolates DESTROY emit / shaders / deleteBuffer / renderer.off / removeAllListeners, clears all fields in finally, and rethrows first error
    {
      const b2Env = makeWebGLGame();
      const b2Glr = new SlimWebGLRenderer(b2Env.game);
      b2Env.textures.emit('ready');
      const b2Pipe = new SlimWebGLPipeline({
        game: Object.assign({}, b2Env.game, { renderer: b2Glr }),
        name: 'B2Pipe',
        vertShader: 'void main() {}',
        attributes: multiAttribs,
        shaders: [
          { name: 's0', fragShader: 'void main() {}' },
          { name: 's1', fragShader: 'void main() {}' },
        ],
        batchSize: 4,
      });
      (b2Pipe.boot as () => void)();
      let destroyEmitCalls = 0;
      let customEvtCalls = 0;
      (b2Pipe.on as (ev: string, fn: () => void) => void)('custom', () => {
        customEvtCalls += 1;
      });
      (b2Pipe.on as (ev: string, fn: () => void) => void)('pipelinedestroy', () => {
        destroyEmitCalls += 1;
        // Re-entrant destroy() MUST return immediately without recursing
        (b2Pipe.destroy as () => unknown)();
        throw new Error('b2-destroy-event-boom');
      });
      const b2Shaders = b2Pipe.shaders as Array<Record<string, unknown>>;
      let s0DestroyCalls = 0;
      let s1DestroyCalls = 0;
      const origS0Destroy = b2Shaders[0]!.destroy as () => void;
      b2Shaders[0]!.destroy = function () {
        s0DestroyCalls += 1;
        origS0Destroy.call(this);
        throw new Error('b2-shader0-secondary');
      };
      const origS1Destroy = b2Shaders[1]!.destroy as () => void;
      b2Shaders[1]!.destroy = function () {
        s1DestroyCalls += 1;
        origS1Destroy.call(this);
      };
      const b2VertexBuf = b2Pipe.vertexBuffer;
      const b2DeletedBufs: unknown[] = [];
      const origDelBuf = b2Glr.deleteBuffer as (b: unknown) => unknown;
      b2Glr.deleteBuffer = function (b: unknown) {
        b2DeletedBufs.push(b);
        origDelBuf.call(this, b);
        throw new Error('b2-buf-secondary');
      };
      expect(() => (b2Pipe.destroy as () => unknown)()).toThrow('b2-destroy-event-boom');
      expect(destroyEmitCalls).toBe(1);
      expect(s0DestroyCalls).toBe(1);
      expect(s1DestroyCalls).toBe(1);
      expect(b2DeletedBufs).toEqual([b2VertexBuf]);
      expect((b2Glr.listeners as Map<string, unknown[]>).get('resize')?.length ?? 0).toBe(0);
      expect((b2Glr.listeners as Map<string, unknown[]>).get('prerender')?.length ?? 0).toBe(0);
      expect((b2Glr.listeners as Map<string, unknown[]>).get('render')?.length ?? 0).toBe(0);
      expect((b2Glr.listeners as Map<string, unknown[]>).get('postrender')?.length ?? 0).toBe(0);
      (b2Pipe.emit as (ev: string) => void)('custom');
      expect(customEvtCalls).toBe(0);
      expect(b2Pipe.hasBooted).toBe(false);
      expect(b2Pipe._destroyed).toBe(true);
      expect(b2Pipe._destroying).toBe(false);
      expect([b2Pipe.renderer, b2Pipe.game, b2Pipe.gl, b2Pipe.shaders, b2Pipe.vertexBuffer, b2Pipe.currentShader]).toEqual([
        null, null, null, null, null, null,
      ]);
      expect(() => (b2Pipe.destroy as () => unknown)()).not.toThrow();
      (b2Glr.destroy as () => void)();
    }

    // [R162 B-3 P1] WebGLPipeline.boot() accepts empty renderTarget: [] / 0 (stock parity) while rejecting true / >0 / non-empty array; setShadersFromConfig() clears old shaders and destroys partial newShaders on throw
    {
      const b3Env = makeWebGLGame();
      const b3Glr = new SlimWebGLRenderer(b3Env.game);
      b3Env.textures.emit('ready');

      const emptyArrRtPipe = new SlimWebGLPipeline({
        game: Object.assign({}, b3Env.game, { renderer: b3Glr }),
        name: 'EmptyArrRT',
        renderTarget: [],
        vertShader: 'void main() {}',
        fragShader: 'void main() {}',
        attributes: multiAttribs,
        batchSize: 4,
      });
      expect(() => (emptyArrRtPipe.boot as () => void)()).not.toThrow();
      expect(emptyArrRtPipe.hasBooted).toBe(true);
      expect(emptyArrRtPipe.renderTargets).toEqual([]);
      (emptyArrRtPipe.destroy as () => unknown)();

      const zeroRtPipe = new SlimWebGLPipeline({
        game: Object.assign({}, b3Env.game, { renderer: b3Glr }),
        name: 'ZeroRT',
        renderTarget: 0,
        vertShader: 'void main() {}',
        fragShader: 'void main() {}',
        attributes: multiAttribs,
        batchSize: 4,
      });
      expect(() => (zeroRtPipe.boot as () => void)()).not.toThrow();
      expect(zeroRtPipe.renderTargets).toEqual([]);
      (zeroRtPipe.destroy as () => unknown)();

      for (const badTarget of [true, 1, [{}]]) {
        const badPipe = new SlimWebGLPipeline({
          game: Object.assign({}, b3Env.game, { renderer: b3Glr }),
          name: 'BadRT',
          renderTarget: badTarget,
        });
        expect(() => (badPipe.boot as () => void)()).toThrow(
          /Renderer\.WebGL\.WebGLPipeline\.renderTarget[\s\S]*ASHTIDE_PHASER_MODE=full/,
        );
        (badPipe.destroy as () => unknown)();
      }

      // setShadersFromConfig() partial-loop throw MUST clear old shaders & currentShader AND destroy already-created newShaders[j]
      const b3Pipe = new SlimWebGLPipeline({
        game: Object.assign({}, b3Env.game, { renderer: b3Glr }),
        name: 'B3RollbackPipe',
        vertShader: 'void main() {}',
        fragShader: 'void main() {}',
        attributes: multiAttribs,
        batchSize: 4,
      });
      (b3Pipe.boot as () => void)();
      const oldShader = b3Pipe.currentShader as Record<string, unknown>;
      const oldProg = oldShader.program as { destroyed: number };
      const createdProgs: Array<{ destroyed: number }> = [];
      const origCreateProgram = b3Glr.createProgram as (v: string, f: string) => { destroyed: number };
      b3Glr.createProgram = function (v: string, f: string) {
        if (f.includes('BOOM')) {
          throw new Error('b3-shader2-compile-boom');
        }
        const p = origCreateProgram.call(this, v, f);
        createdProgs.push(p);
        return p;
      };
      expect(() =>
        (b3Pipe.setShadersFromConfig as (c: Record<string, unknown>) => unknown)({
          vertShader: 'void main() {}',
          attributes: multiAttribs,
          shaders: [
            { name: 'ok1', fragShader: 'void main() { /* ok */ }' },
            { name: 'boom2', fragShader: 'void main() { /* BOOM */ }' },
          ],
        }),
      ).toThrow('b3-shader2-compile-boom');
      b3Glr.createProgram = origCreateProgram;
      expect(oldProg.destroyed).toBe(1);
      expect(b3Pipe.shaders).toEqual([]);
      expect(b3Pipe.currentShader).toBeUndefined();
      expect(createdProgs).toHaveLength(1);
      expect(createdProgs[0]!.destroyed).toBe(1);
      // [R165-1 P2] setShadersFromConfig() MUST isolate throwing old shader[0].destroy() so old shader[1].destroy() still runs before clearing shaders=[]
      let s0OldDestroyed = 0;
      let s1OldDestroyed = 0;
      b3Pipe.shaders = [
        { destroy: () => { s0OldDestroyed += 1; throw new Error('b3-old-s0-boom'); } },
        { destroy: () => { s1OldDestroyed += 1; } },
      ];
      b3Pipe.currentShader = (b3Pipe.shaders as unknown[])[0];
      expect(() =>
        (b3Pipe.setShadersFromConfig as (c: Record<string, unknown>) => unknown)({
          vertShader: 'void main() {}',
          fragShader: 'void main() {}',
          attributes: multiAttribs,
        }),
      ).toThrow('b3-old-s0-boom');
      expect([s0OldDestroyed, s1OldDestroyed]).toEqual([1, 1]);
      expect(b3Pipe.shaders).toEqual([]);
      expect(b3Pipe.currentShader).toBeUndefined();
      (b3Pipe.destroy as () => unknown)();
      expect(oldProg.destroyed).toBe(1);
      expect(createdProgs[0]!.destroyed).toBe(1);
      (b3Glr.destroy as () => void)();
    }

    // 18d. [Audit R113 RED->GREEN] Findings #1–#8 repros & edge-case coverage
    // Finding #1 (P1): Mid-frame context loss + restore with queued vertices MUST NOT flush stale GL handles before restore,
    // AND WebGLPipeline.restoreContext() MUST reset vertexCount = 0.
    const midFrameEnv = makeWebGLGame();
    const midGlr = new SlimWebGLRenderer(midFrameEnv.game);
    midFrameEnv.textures.emit('ready');
    const midPipe = new SlimWebGLPipeline({
      game: Object.assign({}, midFrameEnv.game, { renderer: midGlr }),
      name: 'MidFramePipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: multiAttribs,
      batchSize: 4,
      resizeUniform: 'uResolution',
    });
    (midPipe.boot as () => void)();
    let midPipeFlushEvents = 0;
    (midPipe.on as (ev: string, fn: () => void) => void)('pipelinebeforeflush', () => {
      midPipeFlushEvents += 1;
    });
    let midPipeDestroyCalled = false;
    midGlr.pipelines = {
      flush: () => (midPipe.flush as () => void)(),
      restoreContext: () => {
        (midGlr.setBlendMode as (id: number, force?: boolean) => boolean)(0, true);
        (midPipe.restoreContext as () => void)();
      },
      preBatchCamera: () => undefined,
      postBatchCamera: () => undefined,
      setMulti: () => midPipe,
      destroy: () => {
        midPipeDestroyCalled = true;
        (midPipe.destroy as () => void)();
      },
    };
    const midTex = new MockTexWrapper(midFrameEnv.gl);
    (midPipe.drawFillRect as (...a: unknown[]) => void)(0, 0, 10, 10, 0xffffff, 1, midTex);
    expect(midPipe.vertexCount).toBe(6);
    const midDrawBeforeLoss = midFrameEnv.calls.drawArrays.length;
    (midFrameEnv.gl._setLost as (v: boolean) => void)(true);
    (midFrameEnv.canvasListeners.get('webglcontextlost')![0] as (e: unknown) => void)({ preventDefault: () => undefined });
    (midGlr.postRender as () => void)();
    // Restore while STILL lost must bail out cleanly without restoring or emitting RESTORE_WEBGL
    (midFrameEnv.canvasListeners.get('webglcontextrestored')![0] as (e: unknown) => void)({ preventDefault: () => undefined });
    expect(midGlr.contextLost).toBe(true);
    // Now actually restore context: MUST NOT draw stale vertices or emit BEFORE_FLUSH during restore, and vertexCount MUST reset to 0!
    (midFrameEnv.gl._setLost as (v: boolean) => void)(false);
    (midFrameEnv.canvasListeners.get('webglcontextrestored')![0] as (e: unknown) => void)({ preventDefault: () => undefined });
    expect(midGlr.contextLost).toBe(false);
    expect(midPipeFlushEvents).toBe(0);
    expect(midFrameEnv.calls.drawArrays.length).toBe(midDrawBeforeLoss);
    expect(midPipe.vertexCount).toBe(0);
    // Direct pipe.restoreContext() with queued vertices must also reset vertexCount = 0 so next batch starts at 0
    (midPipe.drawFillRect as (...a: unknown[]) => void)(0, 0, 10, 10, 0xffffff, 1, midTex);
    expect(midPipe.vertexCount).toBe(6);
    (midPipe.restoreContext as () => void)();
    expect(midPipe.vertexCount).toBe(0);
    (midPipe.drawFillRect as (...a: unknown[]) => void)(0, 0, 10, 10, 0xffffff, 1, midTex);
    expect((midPipe.currentBatch as { start: number; count: number }).start).toBe(0);
    expect((midPipe.currentBatch as { start: number; count: number }).count).toBe(6);

    // Finding #2 (P2): setBlendMode() guards invalid blendModeId & SKIP_CHECK with force=true without flushing or throwing;
    // also exercises blendFuncSeparate (4-element func) & SKIP_CHECK no-op
    const flushesBeforeInvalidBlend = midPipeFlushEvents;
    expect((midGlr.setBlendMode as (id: unknown, force?: boolean) => boolean)(realBlendModes.SKIP_CHECK, false)).toBe(false);
    expect((midGlr.setBlendMode as (id: unknown, force?: boolean) => boolean)(realBlendModes.SKIP_CHECK, true)).toBe(false);
    expect((midGlr.setBlendMode as (id: unknown, force?: boolean) => boolean)(999, true)).toBe(false);
    expect((midGlr.setBlendMode as (id: unknown, force?: boolean) => boolean)(undefined, false)).toBe(false);
    expect(midPipeFlushEvents).toBe(flushesBeforeInvalidBlend);
    (midGlr.blendModes as Array<{ func: number[]; equation: number }>)[4] = { func: [1, 771, 1, 1], equation: 32774 };
    expect((midGlr.setBlendMode as (id: number) => boolean)(4)).toBe(true);
    expect(midFrameEnv.calls.blendFuncSeparate).toContainEqual([1, 771, 1, 1]);

    // Finding #3 (P2): setProgram(null) / setProgram(undefined) safely unbinds program without crashing
    const tempProg = (midGlr.createProgram as (v: string, f: string) => Record<string, unknown>)('vs', 'fs');
    expect((midGlr.setProgram as (p: unknown) => boolean)(tempProg)).toBe(true);
    expect((midGlr.setProgram as (p: unknown) => boolean)(null)).toBe(true);
    expect(midGlr.currentProgram).toBeNull();
    expect(midFrameEnv.calls.useProgram[midFrameEnv.calls.useProgram.length - 1]).toBeNull();
    expect((midGlr.setProgram as (p: unknown) => boolean)(null)).toBe(false);

    // Finding #5 & #6 (P2/P3): init() WebGL unsupported throw, onResize(null) safety, scissor stack, resetViewport,
    // render() 0 children, postRenderCamera(mask), NPOT/forceClamp/null source texture params
    const unsupportedEnv = makeWebGLGame();
    unsupportedEnv.game.canvas.getContext = () => null;
    expect(() => new SlimWebGLRenderer(unsupportedEnv.game)).toThrow('WebGL unsupported');
    expect(() => (midGlr.onResize as (g: unknown, b: unknown) => void)(null, undefined)).not.toThrow();
    expect(() => (midGlr.onResize as (g: unknown, b: unknown) => void)(null, { width: 700, height: 500 })).not.toThrow();
    expect(midGlr.width).toBe(700);
    expect(midGlr.height).toBe(500);
    const vpBefore = midFrameEnv.calls.viewport.length;
    (midGlr.resetViewport as () => void)();
    expect(midFrameEnv.calls.viewport[vpBefore]).toEqual([0, 0, 700, 500]);
    const scBefore = midFrameEnv.calls.scissor.length;
    (midGlr.pushScissor as (x: number, y: number, w: number, h: number) => number[])(10, 20, 100, 200);
    (midGlr.resetScissor as () => void)();
    (midGlr.popScissor as () => void)();
    expect(midFrameEnv.calls.scissor.length).toBeGreaterThanOrEqual(scBefore + 2);
    const emptyCam = Object.assign(new TinyEmitter(), {
      x: 0, y: 0, width: 100, height: 100, dirty: true, mask: null as unknown,
      backgroundColor: { redGL: 0, greenGL: 0, blueGL: 0, alphaGL: 0 },
      flashEffect: { isRunning: false, postRenderWebGL: () => undefined },
      fadeEffect: { isRunning: false, isComplete: false, postRenderWebGL: () => undefined },
    });
    (midGlr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, [], emptyCam);
    expect(emptyCam.dirty).toBe(false);
    emptyCam.mask = { active: true };
    expect(() => (midGlr.postRenderCamera as (c: unknown) => void)(emptyCam)).toThrow(
      /Renderer\.WebGL\.WebGLRenderer\.postRenderCamera\(mask\)/,
    );
    emptyCam.mask = null;
    const npotTex = (midGlr.createTextureFromSource as (...a: unknown[]) => Record<string, unknown>)(
      { width: 30, height: 20 }, 30, 20, 0, false,
    );
    expect((npotTex.args as unknown[])[1]).toBe(9729); // LINEAR (not mipmap on NPOT)
    expect((npotTex.args as unknown[])[3]).toBe(33071); // CLAMP_TO_EDGE on NPOT
    const clampedPotTex = (midGlr.createTextureFromSource as (...a: unknown[]) => Record<string, unknown>)(
      { width: 32, height: 32 }, 32, 32, 0, true,
    );
    expect((clampedPotTex.args as unknown[])[3]).toBe(33071); // CLAMP_TO_EDGE when forceClamp=true
    const emptyNullTex = (midGlr.createTextureFromSource as (...a: unknown[]) => Record<string, unknown>)(
      null, 16, 16, 1, false,
    );
    expect((emptyNullTex.args as unknown[])[1]).toBe(9728); // NEAREST when scaleMode=1

    // Finding #7 (P3): WebGLPipeline.bind() skips redundant gl.bindBuffer / setAttribPointers when vertexBuffer.webGLBuffer & currentShader are already bound
    const origBindBuffer = midFrameEnv.gl.bindBuffer as (t: number, b: unknown) => void;
    let bindBufCalls = 0;
    midFrameEnv.gl.bindBuffer = (t: number, b: unknown) => {
      bindBufCalls += 1;
      origBindBuffer(t, b);
    };
    (midPipe.bind as () => unknown)();
    const bindBufAfterFirst = bindBufCalls;
    (midPipe.bind as () => unknown)();
    expect(bindBufCalls).toBe(bindBufAfterFirst);
    midFrameEnv.gl.bindBuffer = origBindBuffer;

    // Finding #8 (P3): WebGLRenderer.destroy() tears down pipelines BEFORE remaining wrappers so pipeline-owned vertexBuffer/program are NOT double-destroyed
    const midPipeBuf = midPipe.vertexBuffer as { destroyed: number };
    const midPipeProg = (midPipe.currentShader as { program: { destroyed: number } }).program;
    (midGlr.destroy as () => void)();
    expect(midPipeDestroyCalled).toBe(true);
    expect(midPipeBuf.destroyed).toBe(1);
    expect(midPipeProg.destroyed).toBe(1);

    // Finding #4 & #5 (P2): Shaderless pipeline boot (+ config.vertices), invalid setShadersFromConfig clearing currentShader,
    // multi-shader #define SHADER_NAME + setShader, forceZero flush, pushBatch overflow, full-capacity bufferData, batchVert/batchTri, updateProjectionMatrix
    const edgeEnv = makeWebGLGame();
    const edgeGlr = new SlimWebGLRenderer(edgeEnv.game);
    edgeEnv.textures.emit('ready');
    const shaderlessPipe = new SlimWebGLPipeline({
      game: Object.assign({}, edgeEnv.game, { renderer: edgeGlr }),
      name: 'Shaderless',
      resizeUniform: 'uResolution',
      vertices: new Float32Array([0, 0, 1, 1]),
    });
    expect(() => (shaderlessPipe.boot as () => void)()).not.toThrow();
    expect(() => (shaderlessPipe.resize as (w: number, h: number) => unknown)(320, 240)).not.toThrow();
    expect(() => (shaderlessPipe.bind as () => unknown)()).not.toThrow();
    expect(() => (shaderlessPipe.setShader as (s: unknown) => unknown)(undefined)).not.toThrow();
    expect(() => (shaderlessPipe.set2f as (...a: unknown[]) => unknown)('uResolution', 1, 2)).not.toThrow();
    (shaderlessPipe.destroy as () => unknown)();

    const multiShaderPipe = new SlimWebGLPipeline({
      game: Object.assign({}, edgeEnv.game, { renderer: edgeGlr }),
      name: 'MultiShader',
      vertShader: 'void main() {}',
      attributes: multiAttribs,
      shaders: [
        '#define SHADER_NAME CUSTOM_ALPHA\nvoid main() {}',
        { name: 'alt', fragShader: 'void main() {}' },
      ],
      batchSize: 1, // vertexCapacity = 6 -> tests full-capacity gl.bufferData!
      forceZero: true,
    });
    (multiShaderPipe.boot as () => void)();
    expect((multiShaderPipe.getShaderByName as (n: string) => Record<string, unknown> | undefined)('CUSTOM_ALPHA')).toBeDefined();
    const altShader = (multiShaderPipe.getShaderByName as (n: string) => Record<string, unknown> | undefined)('alt');
    expect(altShader).toBeDefined();
    (multiShaderPipe.setShader as (s: unknown) => unknown)(altShader);
    expect(multiShaderPipe.currentShader).toBe(altShader);
    // forceZero: switching texture creates a new batch at unit 0
    const fzA = new MockTexWrapper(edgeEnv.gl);
    const fzB = new MockTexWrapper(edgeEnv.gl);
    expect((multiShaderPipe.pushBatch as (t: unknown) => number)(fzA)).toBe(0);
    expect((multiShaderPipe.pushBatch as (t: unknown) => number)(fzB)).toBe(0);
    expect((multiShaderPipe.batch as unknown[]).length).toBe(2);
    // batchTri + batchVert + full-capacity bufferData
    (multiShaderPipe.batch as unknown[]).length = 0;
    multiShaderPipe.currentBatch = null;
    multiShaderPipe.currentTexture = null;
    const bufDataBefore = edgeEnv.calls.bufferData;
    (multiShaderPipe.batchTri as (...a: unknown[]) => boolean)(null, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 1, 1, 1, 2, fzA);
    (multiShaderPipe.batchVert as (...a: unknown[]) => void)(2, 2, 0, 0, 0, 2, 1);
    (multiShaderPipe.batchVert as (...a: unknown[]) => void)(3, 2, 0, 0, 0, 2, 1);
    (multiShaderPipe.batchVert as (...a: unknown[]) => void)(2, 3, 0, 0, 0, 2, 1);
    expect(multiShaderPipe.vertexCount).toBe(6); // == vertexCapacity
    (multiShaderPipe.flush as () => unknown)();
    expect(edgeEnv.calls.bufferData).toBe(bufDataBefore + 1);
    // updateProjectionMatrix syncs from renderer.projectionWidth/Height
    (edgeGlr.setProjectionMatrix as (w: number, h: number) => unknown)(800, 600);
    (multiShaderPipe.updateProjectionMatrix as () => void)();
    expect(multiShaderPipe.projectionWidth).toBe(800);
    expect(multiShaderPipe.projectionHeight).toBe(600);
    // Invalid setShadersFromConfig({}) must clear dangling destroyed currentShader
    (multiShaderPipe.setShadersFromConfig as (c: Record<string, unknown>) => unknown)({});
    expect(multiShaderPipe.currentShader).toBeUndefined();
    (multiShaderPipe.destroy as () => unknown)();

    // [R162 B-7 P2] WebGLPipeline.bind() MUST still call setAttribPointers() when ARRAY_BUFFER_BINDING === vertexBuffer.webGLBuffer after setShader(shader, false), custom-buffer draw, or unbind()
    {
      const b7Env = makeWebGLGame();
      const b7Glr = new SlimWebGLRenderer(b7Env.game);
      b7Env.textures.emit('ready');
      const b7Pipe = new SlimWebGLPipeline({
        game: Object.assign({}, b7Env.game, { renderer: b7Glr }),
        name: 'B7BindPipe',
        vertShader: 'void main() {}',
        attributes: multiAttribs,
        shaders: [
          { name: 'shA', fragShader: 'void main() {}' },
          { name: 'shB', fragShader: 'void main() {}' },
        ],
        batchSize: 4,
      });
      (b7Pipe.boot as () => void)();
      const shB = (b7Pipe.getShaderByName as (n: string) => Record<string, unknown>)('shB');
      expect((b7Env.gl.getParameter as (p: unknown) => unknown)(b7Env.gl.ARRAY_BUFFER_BINDING)).toBe(
        (b7Pipe.vertexBuffer as Record<string, unknown>).webGLBuffer,
      );
      let shBAttribPointerCalls = 0;
      const origShBSetAttribs = shB.setAttribPointers as (reset?: boolean) => unknown;
      shB.setAttribPointers = function (reset?: boolean) {
        shBAttribPointerCalls += 1;
        return origShBSetAttribs.call(this, reset);
      };
      // Switch to shB with setAttributes=false while ARRAY_BUFFER_BINDING stays vertexBuffer.webGLBuffer
      (b7Pipe.setShader as (s: unknown, sa?: boolean) => unknown)(shB, false);
      expect(b7Pipe.currentShader).toBe(shB);
      expect(shBAttribPointerCalls).toBe(0);
      // bind() MUST invoke shB.setAttribPointers() even though ARRAY_BUFFER_BINDING already equals vertexBuffer.webGLBuffer
      (b7Pipe.bind as () => unknown)();
      expect(shBAttribPointerCalls).toBeGreaterThanOrEqual(1);
      expect(b7Pipe.activeBuffer).toBe(b7Pipe.vertexBuffer);

      // Custom-buffer draw followed by external rebind of vertexBuffer.webGLBuffer -> bind() MUST restore activeBuffer & call setAttribPointers()
      const customBuf = new MockBufWrapper(b7Env.gl);
      (b7Pipe.setVertexBuffer as (b: unknown) => boolean)(customBuf);
      expect(b7Pipe.activeBuffer).toBe(customBuf);
      (b7Env.gl.bindBuffer as (t: unknown, b: unknown) => void)(
        b7Env.gl.ARRAY_BUFFER,
        (b7Pipe.vertexBuffer as Record<string, unknown>).webGLBuffer,
      );
      const callsBeforeCustomRebind = shBAttribPointerCalls;
      (b7Pipe.bind as () => unknown)();
      expect(shBAttribPointerCalls).toBeGreaterThan(callsBeforeCustomRebind);
      expect(b7Pipe.activeBuffer).toBe(b7Pipe.vertexBuffer);

      // unbind() resets activeBuffer to null so subsequent bind() restores activeBuffer & sets attrib pointers
      (b7Pipe.unbind as () => void)();
      expect(b7Pipe.activeBuffer).toBeNull();
      const callsBeforeUnbindRebind = shBAttribPointerCalls;
      (b7Pipe.bind as () => unknown)();
      expect(shBAttribPointerCalls).toBeGreaterThan(callsBeforeUnbindRebind);
      expect(b7Pipe.activeBuffer).toBe(b7Pipe.vertexBuffer);
      (b7Pipe.destroy as () => unknown)();
      (b7Glr.destroy as () => void)();
    }

    // Multi-texture pushBatch overflow (> maxTextures = 4) starts a new batch
    const overflowPipe = new SlimWebGLPipeline({
      game: Object.assign({}, edgeEnv.game, { renderer: edgeGlr }),
      name: 'OverflowPipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: multiAttribs,
      batchSize: 4,
    });
    (overflowPipe.boot as () => void)();
    for (let u = 0; u < 4; u++) {
      expect((overflowPipe.pushBatch as (t: unknown) => number)(new MockTexWrapper(edgeEnv.gl))).toBe(u);
    }
    expect((overflowPipe.pushBatch as (t: unknown) => number)(new MockTexWrapper(edgeEnv.gl))).toBe(0);
    expect((overflowPipe.batch as unknown[]).length).toBe(2);
    (overflowPipe.destroy as () => unknown)();
    (edgeGlr.destroy as () => void)();

    // 18e. [Audit R115 RED->GREEN] Findings #1, #2, #4, #6, #7b (WebGLRenderer throw-safe scissor/blend & restore BLEND; WebGLPipeline null/pre-boot setVertexBuffer, bindTexture activeTextures sync, & boot vertices/negative batchSize)
    // Finding #1 (P2): Throw inside WebGLRenderer.render() on sub-viewport camera MUST restore scissorStack, GL scissor, blendMode, & postBatchCamera so subsequent frames are NOT permanently clipped!
    const r115GlEnv = makeWebGLGame();
    r115GlEnv.gl.drawingBufferHeight = 600;
    r115GlEnv.game.scale.baseSize = { width: 800, height: 600 };
    const r115Glr = new SlimWebGLRenderer(r115GlEnv.game);
    r115GlEnv.textures.emit('ready');
    let r115PostBatchCamCount = 0;
    let r115PreBatchCamCount = 0;
    (r115Glr.pipelines as Record<string, unknown>).preBatchCamera = () => { r115PreBatchCamCount += 1; };
    (r115Glr.pipelines as Record<string, unknown>).postBatchCamera = () => { r115PostBatchCamCount += 1; };
    const subCam = Object.assign(new TinyEmitter(), {
      x: 100, y: 50, width: 200, height: 150, dirty: true, mask: null as unknown,
      backgroundColor: { redGL: 0, greenGL: 0, blueGL: 0, alphaGL: 0 },
      flashEffect: { isRunning: false, postRenderWebGL: () => undefined },
      fadeEffect: { isRunning: false, isComplete: false, postRenderWebGL: () => undefined },
    });
    const fullCam = Object.assign(new TinyEmitter(), {
      x: 0, y: 0, width: 800, height: 600, dirty: true, mask: null as unknown,
      backgroundColor: { redGL: 0, greenGL: 0, blueGL: 0, alphaGL: 0 },
      flashEffect: { isRunning: false, postRenderWebGL: () => undefined },
      fadeEffect: { isRunning: false, isComplete: false, postRenderWebGL: () => undefined },
    });
    (r115Glr.preRender as () => void)();
    let observedBlendBeforeThrow = -1;
    expect(() =>
      (r115Glr.render as (s: unknown, c: unknown[], cam: unknown) => void)(
        {},
        [
          {
            type: 'Image',
            blendMode: 1,
            mask: null,
            renderWebGL: () => {
              observedBlendBeforeThrow = r115Glr.currentBlendMode as number;
            },
          },
          { type: 'Image', blendMode: 1, mask: { active: true } },
        ],
        subCam,
      ),
    ).toThrow(/Renderer\.WebGL\.WebGLRenderer\.render\(mask\)/);
    expect(observedBlendBeforeThrow).toBe(1); // Non-vacuous proof: blendMode actually changed to ADD (1) before the throw
    expect((r115Glr.scissorStack as unknown[]).length).toBe(1);
    expect(r115Glr.currentScissor).toEqual([0, 0, 800, 600]);
    expect(r115GlEnv.calls.scissor[r115GlEnv.calls.scissor.length - 1]).toEqual([0, 0, 800, 600]);
    expect(r115Glr.currentBlendMode).toBe(0);
    expect(r115PostBatchCamCount).toBe(r115PreBatchCamCount);
    // [R116 Defect A] preRenderCamera throw on backgroundColor.alphaGL > 0 must unwind scissor & postBatchCamera
    const origSetMulti = (r115Glr.pipelines as Record<string, unknown>).setMulti;
    (r115Glr.pipelines as Record<string, unknown>).setMulti = () => {
      throw new Error('bg-fill-boom');
    };
    const bgSubCam = Object.assign({}, subCam, {
      emit: () => undefined,
      backgroundColor: { redGL: 1, greenGL: 0, blueGL: 0, alphaGL: 1 },
    });
    expect(() => (r115Glr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, [], bgSubCam)).toThrow(
      'bg-fill-boom',
    );
    (r115Glr.pipelines as Record<string, unknown>).setMulti = origSetMulti;
    expect((r115Glr.scissorStack as unknown[]).length).toBe(1);
    expect(r115Glr.currentScissor).toEqual([0, 0, 800, 600]);
    expect(r115GlEnv.calls.scissor[r115GlEnv.calls.scissor.length - 1]).toEqual([0, 0, 800, 600]);
    expect(r115PostBatchCamCount).toBe(r115PreBatchCamCount);
    // [R116 Defect B] postRenderCamera throw (flashEffect.postRenderWebGL) must still unwind scissor & postBatchCamera
    const fxBoomCam = Object.assign({}, subCam, {
      emit: () => undefined,
      flashEffect: {
        isRunning: true,
        postRenderWebGL: () => {
          throw new Error('fx-boom');
        },
      },
    });
    expect(() => (r115Glr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, [], fxBoomCam)).toThrow(
      'fx-boom',
    );
    expect((r115Glr.scissorStack as unknown[]).length).toBe(1);
    expect(r115Glr.currentScissor).toEqual([0, 0, 800, 600]);
    expect(r115GlEnv.calls.scissor[r115GlEnv.calls.scissor.length - 1]).toEqual([0, 0, 800, 600]);
    expect(r115PostBatchCamCount).toBe(r115PreBatchCamCount);
    // [R116 Defect B] render() catch when flush() throws during unwind must NOT mask the original child error or leak blend/scissor
    const origPipeFlush = (r115Glr.pipelines as Record<string, unknown>).flush;
    let throwOnFlush = false;
    (r115Glr.pipelines as Record<string, unknown>).flush = () => {
      if (throwOnFlush) {
        throw new Error('flush-boom');
      }
    };
    expect(() =>
      (r115Glr.render as (s: unknown, c: unknown[], cam: unknown) => void)(
        {},
        [
          {
            type: 'Image',
            blendMode: 1,
            mask: null,
            renderWebGL: () => {
              throwOnFlush = true;
              throw new Error('child-boom');
            },
          },
        ],
        subCam,
      ),
    ).toThrow('child-boom');
    throwOnFlush = false;
    (r115Glr.pipelines as Record<string, unknown>).flush = origPipeFlush;
    expect(r115Glr.currentBlendMode).toBe(0);
    expect((r115Glr.scissorStack as unknown[]).length).toBe(1);
    expect(r115Glr.currentScissor).toEqual([0, 0, 800, 600]);
    expect(r115GlEnv.calls.scissor[r115GlEnv.calls.scissor.length - 1]).toEqual([0, 0, 800, 600]);
    expect(r115PostBatchCamCount).toBe(r115PreBatchCamCount);
    // [Audit R118 #6A] Empty-children render() when setBlendMode(NORMAL) throws in flush() must unwind scissor & blendMode
    (r115Glr.setBlendMode as (id: number) => boolean)(1);
    expect(r115Glr.currentBlendMode).toBe(1);
    throwOnFlush = true;
    (r115Glr.pipelines as Record<string, unknown>).flush = () => {
      if (throwOnFlush) {
        throw new Error('empty-flush-boom');
      }
    };
    expect(() => (r115Glr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, [], subCam)).toThrow(
      'empty-flush-boom',
    );
    throwOnFlush = false;
    (r115Glr.pipelines as Record<string, unknown>).flush = origPipeFlush;
    expect(r115Glr.currentBlendMode).toBe(0);
    expect((r115Glr.scissorStack as unknown[]).length).toBe(1);
    expect(r115Glr.currentScissor).toEqual([0, 0, 800, 600]);
    expect(r115GlEnv.calls.scissor[r115GlEnv.calls.scissor.length - 1]).toEqual([0, 0, 800, 600]);
    expect(r115PostBatchCamCount).toBe(r115PreBatchCamCount);
    // Next frame full-screen render MUST NOT be clipped to subCam
    (r115Glr.preRender as () => void)();
    (r115Glr.render as (s: unknown, c: unknown[], cam: unknown) => void)({}, [], fullCam);
    expect(r115GlEnv.calls.scissor[r115GlEnv.calls.scissor.length - 1]).toEqual([0, 0, 800, 600]);

    // Finding #2 (P2): dispatchContextRestored() MUST restore gl.BLEND + currentBlendMode = NORMAL even when this.pipelines exists with null current/previous!
    r115GlEnv.calls.enable.length = 0;
    (r115GlEnv.gl._setLost as (v: boolean) => void)(true);
    (r115GlEnv.canvasListeners.get('webglcontextlost')![0] as (e: unknown) => void)({ preventDefault: () => undefined });
    (r115GlEnv.gl._setLost as (v: boolean) => void)(false);
    (r115GlEnv.canvasListeners.get('webglcontextrestored')![0] as (e: unknown) => void)({ preventDefault: () => undefined });
    expect(r115Glr.currentBlendMode).toBe(0);
    expect(r115GlEnv.calls.enable).toContain(3042); // gl.BLEND re-enabled unconditionally before RESTORE_WEBGL!

    // Finding #4 (P2): Pre-boot rebind() / setVertexBuffer(null) / setShader(..., null) MUST NOT crash
    const r115PreBootPipe = new SlimWebGLPipeline({
      game: Object.assign({}, r115GlEnv.game, { renderer: r115Glr }),
      name: 'PreBootPipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: multiAttribs,
      batchSize: 4,
    });
    expect(() => (r115PreBootPipe.rebind as () => unknown)()).not.toThrow();
    expect(() => (r115PreBootPipe.setVertexBuffer as (b?: unknown) => boolean)(null)).not.toThrow();
    (r115PreBootPipe.boot as () => void)();
    expect(() => (r115PreBootPipe.setVertexBuffer as (b?: unknown) => boolean)(null)).not.toThrow();
    // Clear renderer.currentProgram so setShader(..., null) does NOT short-circuit before setVertexBuffer(null)
    r115Glr.currentProgram = null;
    expect(() => (r115PreBootPipe.setShader as (...a: unknown[]) => unknown)(r115PreBootPipe.currentShader, false, null)).not.toThrow();
    (r115PreBootPipe.destroy as () => unknown)();

    // Finding #6 (P3): bindTexture() MUST keep activeTextures synced & forceZero flush() MUST reactivate TEXTURE0 even when activeTextures[0] was already populated
    const r115FzPipe = new SlimWebGLPipeline({
      game: Object.assign({}, r115GlEnv.game, { renderer: r115Glr }),
      name: 'FzSyncPipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: multiAttribs,
      batchSize: 4,
      forceZero: true,
    });
    (r115FzPipe.boot as () => void)();
    const r115TexA = new MockTexWrapper(r115GlEnv.gl);
    const r115TexB = new MockTexWrapper(r115GlEnv.gl);
    const r115TexOther = new MockTexWrapper(r115GlEnv.gl);
    (r115FzPipe.drawFillRect as (...a: unknown[]) => void)(0, 0, 10, 10, 0xffffff, 1, r115TexA);
    (r115FzPipe.flush as () => unknown)();
    // Now bindTexture on unit 1 (leaves GL activeTexture at TEXTURE1)
    (r115FzPipe.bindTexture as (t: unknown, u?: number) => unknown)(r115TexOther, 1);
    expect((r115FzPipe.activeTextures as unknown[])[1]).toBe(r115TexOther);
    const activeTexLenBefore = r115GlEnv.calls.activeTexture.length;
    (r115FzPipe.drawFillRect as (...a: unknown[]) => void)(0, 0, 10, 10, 0xffffff, 1, r115TexB);
    (r115FzPipe.flush as () => unknown)();
    // forceZero flush MUST have switched back to gl.TEXTURE0 (33984) before binding texB!
    expect(r115GlEnv.calls.activeTexture.slice(activeTexLenBefore)).toContain(33984);
    // Also bindTexture(texOther, 0) must update activeTextures[0] so flushing texB again rebinds texB onto TEXTURE0
    (r115FzPipe.bindTexture as (t: unknown, u?: number) => unknown)(r115TexOther, 0);
    expect((r115FzPipe.activeTextures as unknown[])[0]).toBe(r115TexOther);
    const bindTexLenBefore = r115GlEnv.calls.bindTexture.length;
    (r115FzPipe.drawFillRect as (...a: unknown[]) => void)(0, 0, 10, 10, 0xffffff, 1, r115TexB);
    (r115FzPipe.flush as () => unknown)();
    expect(r115GlEnv.calls.bindTexture.slice(bindTexLenBefore)).toContain(r115TexB.webGLTexture);
    (r115FzPipe.destroy as () => unknown)();

    // Finding #7b (P3): WebGLPipeline.boot() with negative batchSize MUST throw BEFORE creating shader wrappers (0 leak);
    // and config.vertices larger than batchSize*6*vertexSize MUST NOT silently upload an all-zero VBO!
    const progsBeforeNegBatch = (r115Glr.glProgramWrappers as unknown[]).length;
    const negBatchPipe = new SlimWebGLPipeline({
      game: Object.assign({}, r115GlEnv.game, { renderer: r115Glr }),
      name: 'NegBatchPipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: multiAttribs,
      batchSize: -1,
    });
    let negBatchErr: unknown = null;
    try {
      (negBatchPipe.boot as () => void)();
    } catch (err) {
      negBatchErr = err;
    }
    expect(negBatchErr).toBeTruthy();
    expect((negBatchErr as Error).name).toBe('RangeError');
    expect((negBatchErr as Error).message).toMatch(/Invalid WebGLPipeline batchSize: -1/);
    expect((r115Glr.glProgramWrappers as unknown[]).length).toBe(progsBeforeNegBatch);
    (negBatchPipe.destroy as () => unknown)();

    const staticVertPipe = new SlimWebGLPipeline({
      game: Object.assign({}, r115GlEnv.game, { renderer: r115Glr }),
      name: 'StaticVertPipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: [{ name: 'inPosition', size: 2 }], // vertexSize = 8
      batchSize: 1, // vertexCapacity = 6 -> 48 B; 20 floats = 80 B exceeds batchSize*6*vertexSize
      vertices: new Float32Array(20).fill(7),
    });
    (staticVertPipe.boot as () => void)();
    expect((staticVertPipe.vertexViewF32 as Float32Array)[0]).toBe(7);
    expect((staticVertPipe.vertexViewF32 as Float32Array)[19]).toBe(7);
    (staticVertPipe.destroy as () => unknown)();
    // [R116 Defect C] Non-32-bit TypedArrays (e.g. Uint8Array(5) / Uint8Array(8) with batchSize: 0) must size vertexData to length*4 bytes!
    const u8OddPipe = new SlimWebGLPipeline({
      game: Object.assign({}, r115GlEnv.game, { renderer: r115Glr }),
      name: 'U8OddPipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: [{ name: 'inPosition', size: 2 }],
      batchSize: 0,
      vertices: new Uint8Array([3, 4, 5, 6, 7]),
    });
    expect(() => (u8OddPipe.boot as () => void)()).not.toThrow();
    expect(Array.from((u8OddPipe.vertexViewF32 as Float32Array).slice(0, 5))).toEqual([3, 4, 5, 6, 7]);
    (u8OddPipe.destroy as () => unknown)();
    const u8EvenPipe = new SlimWebGLPipeline({
      game: Object.assign({}, r115GlEnv.game, { renderer: r115Glr }),
      name: 'U8EvenPipe',
      vertShader: 'void main() {}',
      fragShader: 'void main() {}',
      attributes: [{ name: 'inPosition', size: 2 }],
      batchSize: 0,
      vertices: new Uint8Array(8).fill(7),
    });
    (u8EvenPipe.boot as () => void)();
    expect((u8EvenPipe.vertexViewF32 as Float32Array)[0]).toBe(7);
    expect((u8EvenPipe.vertexViewF32 as Float32Array)[7]).toBe(7);
    (u8EvenPipe.destroy as () => unknown)();
    // [Audit R118 #4] Multi-shader WebGLPipeline.rebind(shader1) MUST leave shader1 bound on GL & renderer.currentProgram (not overwritten by shader0)
    const r118MultiPipe = new SlimWebGLPipeline({
      game: Object.assign({}, r115GlEnv.game, { renderer: r115Glr }),
      name: 'R118MultiRebindPipe',
      shaders: [
        { name: 'S0', vertShader: 'v0', fragShader: 'f0', attributes: multiAttribs },
        { name: 'S1', vertShader: 'v1', fragShader: 'f1', attributes: multiAttribs },
      ],
      batchSize: 2,
    });
    (r118MultiPipe.boot as () => void)();
    const r118Shaders = r118MultiPipe.shaders as Array<{ name: string; program: unknown }>;
    (r118MultiPipe.rebind as (s?: unknown) => unknown)(r118Shaders[1]);
    expect(r118MultiPipe.currentShader).toBe(r118Shaders[1]);
    expect(r115Glr.currentProgram).toBe(r118Shaders[1]!.program);
    (r118MultiPipe.destroy as () => unknown)();
    // [Audit R121 #2] updateCanvasTexture/canvasToTexture must short-circuit zero/negative canvas dimensions without calling dstTexture.update
    let zeroCanvasUpdates = 0;
    const mockDstTex = {
      format: 6408,
      update: () => {
        zeroCanvasUpdates += 1;
      },
    };
    expect(
      (r115Glr.updateCanvasTexture as (c: unknown, t: unknown) => unknown)({ width: 0, height: 16 }, mockDstTex),
    ).toBe(mockDstTex);
    expect(
      (r115Glr.canvasToTexture as (c: unknown, t: unknown) => unknown)({ width: 16, height: -4 }, mockDstTex),
    ).toBe(mockDstTex);
    expect(zeroCanvasUpdates).toBe(0);
    (r115Glr.destroy as () => void)();

    // 19. Round-4K-4A: WebGLShader + Device.OS + Device.Browser slim intercepts & VM runtime contracts
    expect(await canvasSlimResolve('phaser/src/renderer/webgl/WebGLShader.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-webgl-shader.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        './WebGLShader',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/renderer/webgl/WebGLPipeline.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-webgl-shader.cjs').replace(/\\/g, '/'));
    expect(await canvasSlimResolve('phaser/src/device/OS.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-device-os.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve('./OS', `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/device/index.js`),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-device-os.cjs').replace(/\\/g, '/'));
    expect(await canvasSlimResolve('phaser/src/device/Browser.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-device-browser.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve('./Browser', `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/device/index.js`),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-device-browser.cjs').replace(/\\/g, '/'));

    // 19a. phaser-slim-webgl-shader.cjs VM tests (attribute layout, array uniform aliasing, exact-arity syncUniforms, wrapper leak fixes, 18 pruned fail-loud methods)
    const shaderWebGLConst = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/const.js'), () => {
      throw new Error('Unexpected webgl/const.js require');
    }) as Record<string, { enum: number; size: number }>;
    const SlimWebGLShader = runCjsStub(PHASER_SLIM_WEBGL_SHADER, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/utils/object/GetFastValue.js') return realGetFastValue;
      if (id === 'phaser/src/renderer/webgl/const.js') return shaderWebGLConst;
      throw new Error(`Unexpected SlimWebGLShader require: ${id}`);
    }) as new (
      pipeline: unknown,
      name: string,
      vert: string,
      frag: string,
      attrs: unknown[],
    ) => Record<string, unknown>;

    const uniformArgLengths: Array<{ fn: string; argc: number; args: unknown[] }> = [];
    const createdUniformWrappers: Array<{ name: string; webGLUniformLocation: symbol }> = [];
    const deletedUniformWrappers: Array<{ name: string; webGLUniformLocation: symbol }> = [];
    const createdAttribWrappers: Array<{ name: string; webGLAttribLocation: number }> = [];
    const deletedAttribWrappers: Array<{ name: string; webGLAttribLocation: number }> = [];
    const deletedPrograms: unknown[] = [];
    const enabledAttribs: number[] = [];
    const shaderGl = {
      ACTIVE_UNIFORMS: 0x8b86,
      getProgramParameter: (_p: unknown, pname: number) => (pname === 0x8b86 ? 5 : 0),
      getActiveUniform: (_p: unknown, idx: number) => {
        if (idx === 0) return { name: 'uProjectionMatrix' };
        if (idx === 1) return { name: 'uResolution' };
        if (idx === 2) return { name: 'uMainSampler[0]' };
        if (idx === 3) return null; // null guard
        return { name: 'uSingleInt' };
      },
      enableVertexAttribArray: (loc: number) => enabledAttribs.push(loc),
      disableVertexAttribArray: () => undefined,
      vertexAttribPointer: () => undefined,
      uniform1i: function (...args: unknown[]) {
        uniformArgLengths.push({ fn: 'uniform1i', argc: args.length, args });
      },
      uniform1iv: function (...args: unknown[]) {
        uniformArgLengths.push({ fn: 'uniform1iv', argc: args.length, args });
      },
      uniform2f: function (...args: unknown[]) {
        uniformArgLengths.push({ fn: 'uniform2f', argc: args.length, args });
      },
      uniformMatrix4fv: function (...args: unknown[]) {
        uniformArgLengths.push({ fn: 'uniformMatrix4fv', argc: args.length, args });
      },
    };
    let nextProgId = 1;
    const shaderRenderer = {
      gl: shaderGl,
      currentProgram: null as unknown,
      setProgram: function (prog: unknown) {
        this.currentProgram = prog;
      },
      createProgram: (v: string, f: string) => ({ id: nextProgId++, v, f, webGLProgram: Symbol('prog') }),
      deleteProgram: (p: unknown) => deletedPrograms.push(p),
      createUniformLocation: (_p: unknown, name: string) => {
        const w = { name, webGLUniformLocation: Symbol(`u:${name}`) };
        createdUniformWrappers.push(w);
        return w;
      },
      deleteUniformLocation: (w: { name: string; webGLUniformLocation: symbol }) => deletedUniformWrappers.push(w),
      createAttribLocation: (_p: unknown, name: string) => {
        const loc = name === 'inUnused' ? -1 : createdAttribWrappers.length;
        const w = { name, webGLAttribLocation: loc };
        createdAttribWrappers.push(w);
        return w;
      },
      deleteAttribLocation: (w: { name: string; webGLAttribLocation: number }) => deletedAttribWrappers.push(w),
    };
    let shaderFlushCalls = 0;
    const shaderPipe = {
      renderer: shaderRenderer,
      currentShader: null as unknown,
      flush: () => {
        shaderFlushCalls += 1;
      },
    };
    const slimShader = new SlimWebGLShader(shaderPipe, 'MultiShader', 'v1', 'f1', [
      { name: 'inPosition', size: 2, type: shaderWebGLConst.FLOAT },
      { name: 'inTexCoord', size: 2, type: shaderWebGLConst.FLOAT },
      { name: 'inTexId', size: 1, type: shaderWebGLConst.FLOAT },
      { name: 'inTintEffect', size: 1, type: shaderWebGLConst.FLOAT },
      { name: 'inTint', size: 4, type: shaderWebGLConst.UNSIGNED_BYTE, normalized: true },
      { name: 'inUnused', size: 1, type: shaderWebGLConst.FLOAT },
    ]);
    // Attribute layout parity with fastGraphicsBatch (5 core attrs = 28 B / 7 components + 4 B inUnused = 32 B / 8 components)
    expect(slimShader.vertexSize).toBe(32);
    expect(slimShader.vertexComponentCount).toBe(8);
    expect((slimShader.attributes as Array<{ offset: number }>).slice(0, 5).map((a) => a.offset)).toEqual([
      0, 8, 16, 20, 24,
    ]);
    // Uniform discovery + uMainSampler[0] -> uMainSampler alias + prototype safety
    expect((slimShader.hasUniform as (k: string) => boolean)('uProjectionMatrix')).toBe(true);
    expect((slimShader.hasUniform as (k: string) => boolean)('uMainSampler[0]')).toBe(true);
    expect((slimShader.hasUniform as (k: string) => boolean)('uMainSampler')).toBe(true);
    expect((slimShader.hasUniform as (k: string) => boolean)('toString')).toBe(false);
    expect((slimShader.hasUniform as (k: string) => boolean)('constructor')).toBe(false);
    // Live setters + caching + resetUniform + prototype key safety
    const mat4 = new Float32Array(16);
    (slimShader.set1i as (k: string, v: number) => unknown)('uSingleInt', 2);
    (slimShader.set1i as (k: string, v: number) => unknown)('uSingleInt', 2); // cached no-op
    (slimShader.set1i as (k: string, v: number) => unknown)('constructor', 1); // prototype safe no-op
    (slimShader.set1iv as (k: string, v: number[]) => unknown)('uMainSampler', [0, 1, 2, 3]);
    (slimShader.set2f as (k: string, x: number, y: number) => unknown)('uResolution', 1280, 720);
    (slimShader.set2f as (k: string, x: number, y: number) => unknown)('uResolution', 1280, 720); // cached no-op
    (slimShader.setMatrix4fv as (k: string, t: boolean, m: Float32Array) => unknown)('uProjectionMatrix', false, mat4);
    expect(uniformArgLengths.length).toBe(4);
    (slimShader.resetUniform as (k: string) => unknown)('uSingleInt');
    (slimShader.set1i as (k: string, v: number) => unknown)('uSingleInt', 2); // re-applied after reset
    expect(uniformArgLengths.length).toBe(5);
    // [Audit R118 #8a] resetUniform followed by syncUniforms MUST NOT upload null values to WebGL setters!
    uniformArgLengths.length = 0;
    (slimShader.resetUniform as (k: string) => unknown)('uProjectionMatrix');
    (slimShader.syncUniforms as () => void)();
    expect(uniformArgLengths.map((c) => `${c.fn}:${c.argc}`)).toEqual(['uniform2f:3', 'uniform1iv:2', 'uniform1i:2']);
    // Re-apply uProjectionMatrix & test [Audit R118 #8b] changing setter type on same uniform (set1i -> set1iv) updates uniform.setter
    (slimShader.setMatrix4fv as (k: string, t: boolean, m: Float32Array) => unknown)('uProjectionMatrix', false, mat4);
    (slimShader.set1iv as (k: string, v: number[]) => unknown)('uSingleInt', [9]);
    uniformArgLengths.length = 0;
    (slimShader.syncUniforms as () => void)();
    expect(uniformArgLengths.map((c) => `${c.fn}:${c.argc}`)).toEqual([
      'uniformMatrix4fv:3',
      'uniform2f:3',
      'uniform1iv:2',
      'uniform1iv:2',
    ]);
    // rebind() & bind(true, true): active attrs enabled, inactive (-1) attrib wrapper immediately deleted (0 leak!)
    (slimShader.rebind as () => unknown)();
    expect(enabledAttribs.length).toBe(5);
    expect(deletedAttribWrappers.map((w) => w.name)).toEqual(['inUnused']);
    // [Audit R118 #8c] setAttribPointers(false) disable branch must delete attrib wrapper before setting location = -1
    const attrsRef = slimShader.attributes as Array<{ enabled: boolean; location: unknown }>;
    attrsRef[0]!.enabled = false;
    const deletedBeforeDisable = deletedAttribWrappers.length;
    (slimShader.setAttribPointers as (reset?: boolean) => unknown)(false);
    expect(attrsRef[0]!.location).toBe(-1);
    expect(deletedAttribWrappers.length).toBe(deletedBeforeDisable + 1);
    (slimShader.bind as (a: boolean, f: boolean) => unknown)(true, true);
    expect(shaderFlushCalls).toBe(1);
    // [Audit R118 #8d] Failed createProgram() must be atomic: old program & uniforms stay intact, no dangling double-delete!
    const progBeforeFail = slimShader.program;
    const deletedProgsBeforeFail = deletedPrograms.length;
    const deletedUniformsBeforeFail = deletedUniformWrappers.length;
    const origCreateProg = shaderRenderer.createProgram;
    shaderRenderer.createProgram = () => {
      throw new Error('shader-compile-boom');
    };
    expect(() => (slimShader.createProgram as (v: string, f: string) => unknown)('bad-v', 'bad-f')).toThrow(
      'shader-compile-boom',
    );
    shaderRenderer.createProgram = origCreateProg;
    expect(slimShader.program).toBe(progBeforeFail);
    expect(deletedPrograms.length).toBe(deletedProgsBeforeFail);
    expect(deletedUniformWrappers.length).toBe(deletedUniformsBeforeFail);
    expect((slimShader.hasUniform as (k: string) => boolean)('uResolution')).toBe(true);
    // [Audit R124 #9] createProgram() returning null (e.g. context lost) MUST NOT destroy prior program/uniforms or crash in createUniforms()!
    shaderRenderer.createProgram = () => null as unknown as ReturnType<typeof origCreateProg>;
    expect(() => (slimShader.createProgram as (v: string, f: string) => unknown)('lost-v', 'lost-f')).not.toThrow();
    shaderRenderer.createProgram = origCreateProg;
    expect(slimShader.program).toBe(progBeforeFail);
    expect(deletedPrograms.length).toBe(deletedProgsBeforeFail);
    expect(deletedUniformWrappers.length).toBe(deletedUniformsBeforeFail);
    expect((slimShader.hasUniform as (k: string) => boolean)('uResolution')).toBe(true);
    // createProgram() deletes previous uniform wrappers & previous program only after new program compiles
    const prevUniformCount = createdUniformWrappers.length;
    (slimShader.createProgram as (v: string, f: string) => unknown)('v2', 'f2');
    expect(deletedUniformWrappers.length).toBe(prevUniformCount);
    expect(deletedPrograms.length).toBe(1);
    // All 18 pruned WebGLShader uniform setters fail loud
    for (const prunedMethod of [
      'setUniform3',
      'setUniform4',
      'setBoolean',
      'set1f',
      'set3f',
      'set4f',
      'set1fv',
      'set2fv',
      'set3fv',
      'set4fv',
      'set2iv',
      'set3iv',
      'set4iv',
      'set2i',
      'set3i',
      'set4i',
      'setMatrix2fv',
      'setMatrix3fv',
    ]) {
      expect(() => (slimShader[prunedMethod] as () => void)()).toThrow(
        new RegExp(`Renderer\\.WebGL\\.WebGLShader\\.${prunedMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    // destroy() deletes EVERY uniform wrapper (fixing stock Phaser ArrayEach-on-object leak!), attrib wrappers, & program, and is safely idempotent
    (slimShader.destroy as () => void)();
    expect(deletedUniformWrappers.length).toBe(createdUniformWrappers.length);
    expect(deletedAttribWrappers.length).toBe(createdAttribWrappers.length);
    expect(deletedPrograms.length).toBe(2);
    expect(() => (slimShader.destroy as () => void)()).not.toThrow();
    expect((slimShader.hasUniform as (k: string) => boolean)('uResolution')).toBe(false);
    expect(() => (slimShader.resetUniform as (k: string) => unknown)('uResolution')).not.toThrow();
    expect(() => (slimShader.set1i as (k: string, v: number) => unknown)('uSingleInt', 1)).not.toThrow();
    expect(() => (slimShader.set1iv as (k: string, v: number[]) => unknown)('uMainSampler', [0])).not.toThrow();
    expect(() => (slimShader.set2f as (k: string, x: number, y: number) => unknown)('uResolution', 1, 1)).not.toThrow();
    expect(() =>
      (slimShader.setMatrix4fv as (k: string, t: boolean, m: Float32Array) => unknown)('uProjectionMatrix', false, mat4),
    ).not.toThrow();

    // [R162 B-5a & B-5b P2] WebGLShader.createUniforms() deletes overwritten uniform wrappers (zero leaks / zero double-delete) AND WebGLShader.destroy() isolates throws & re-entrancy
    {
      // B-5b: Repeated createUniforms() + same-call array/base alias overwrite deletes previous location wrappers cleanly
      const b5uCreated: Array<{ name: string; webGLUniformLocation: symbol }> = [];
      const b5uDeleted: Array<{ name: string; webGLUniformLocation: symbol }> = [];
      const b5uGl = {
        ...shaderGl,
        getProgramParameter: (_p: unknown, pname: number) => (pname === 0x8b86 ? 3 : 0),
        getActiveUniform: (_p: unknown, idx: number) => {
          if (idx === 0) return { name: 'uProjectionMatrix' };
          if (idx === 1) return { name: 'uMainSampler[0]' };
          return { name: 'uMainSampler' };
        },
      };
      const b5uRenderer = {
        ...shaderRenderer,
        gl: b5uGl,
        createUniformLocation: (_p: unknown, name: string) => {
          const w = { name, webGLUniformLocation: Symbol(`b5u:${name}`) };
          b5uCreated.push(w);
          return w;
        },
        deleteUniformLocation: (w: { name: string; webGLUniformLocation: symbol }) => {
          b5uDeleted.push(w);
        },
        createAttribLocation: (_p: unknown, name: string) => ({ name, webGLAttribLocation: 0 }),
        deleteAttribLocation: () => undefined,
        deleteProgram: () => undefined,
      };
      const b5uShader = new SlimWebGLShader({ renderer: b5uRenderer, currentShader: null, flush: () => undefined }, 'B5U', 'v', 'f', [
        { name: 'inPosition', size: 2, type: shaderWebGLConst.FLOAT },
      ]);
      // In call 1, uMainSampler[0] created uMainSampler alias, then index 2 'uMainSampler' overwrote it -> 1 wrapper MUST already be deleted
      expect(b5uDeleted.length).toBe(1);
      // Calling createUniforms() a 2nd time overwrites all 3 active entries -> all prior overwritten wrappers MUST be deleted
      (b5uShader.createUniforms as () => unknown)();
      (b5uShader.destroy as () => void)();
      expect(b5uDeleted.length).toBe(b5uCreated.length);
      expect(new Set(b5uDeleted).size).toBe(b5uDeleted.length);

      // [R165-2 P2] If deleteUniformLocation(prevLoc) throws inside setUniformEntry(), the freshly allocated wrapper MUST already be stored in uniforms[key] so shader.destroy() cleans up EVERY wrapper (zero leak!)
      {
        const leakCreated: Array<{ name: string; id: number }> = [];
        const leakDeleted: Array<{ name: string; id: number }> = [];
        let nextId = 0;
        let shouldThrowOnDelete = false;
        const leakRenderer = {
          ...b5uRenderer,
          gl: {
            ...shaderGl,
            getProgramParameter: () => 1,
            getActiveUniform: () => ({ name: 'uMat' }),
          },
          createUniformLocation: (_p: unknown, name: string) => {
            const w = { name, id: ++nextId };
            leakCreated.push(w);
            return w;
          },
          deleteUniformLocation: (w: { name: string; id: number }) => {
            leakDeleted.push(w);
            if (shouldThrowOnDelete) {
              shouldThrowOnDelete = false;
              throw new Error('r165-prevloc-del-boom');
            }
          },
        };
        const leakShader = new SlimWebGLShader({ renderer: leakRenderer, currentShader: null, flush: () => undefined }, 'B5Leak', 'v', 'f', [
          { name: 'inPosition', size: 2, type: shaderWebGLConst.FLOAT },
        ]);
        expect(leakCreated).toHaveLength(1);
        shouldThrowOnDelete = true;
        expect(() => (leakShader.createUniforms as () => unknown)()).toThrow('r165-prevloc-del-boom');
        expect(leakCreated).toHaveLength(2);
        (leakShader.destroy as () => void)();
        expect(leakDeleted.length).toBe(leakCreated.length);
        expect(new Set(leakDeleted).size).toBe(leakCreated.length);
      }

      // Shared wrapper returned by createUniformLocation MUST NOT be double-deleted when overwriting itself
      const sharedLoc = { name: 'uShared', webGLUniformLocation: Symbol('shared') };
      let sharedDelCount = 0;
      const b5sRenderer = {
        ...b5uRenderer,
        gl: {
          ...shaderGl,
          getProgramParameter: () => 1,
          getActiveUniform: () => ({ name: 'uShared' }),
        },
        createUniformLocation: () => sharedLoc,
        deleteUniformLocation: () => {
          sharedDelCount += 1;
        },
      };
      const b5sShader = new SlimWebGLShader({ renderer: b5sRenderer, currentShader: null, flush: () => undefined }, 'B5S', 'v', 'f', []);
      (b5sShader.createUniforms as () => unknown)();
      expect(sharedDelCount).toBe(0);
      (b5sShader.destroy as () => void)();
      expect(sharedDelCount).toBe(1);

      // B-5a: WebGLShader.destroy() isolates uniform/attrib/program deletion throws, guards re-entrancy, nulls all refs in finally, and rethrows first error
      const b5dDelUniforms: unknown[] = [];
      const b5dDelAttribs: unknown[] = [];
      const b5dDelProgs: unknown[] = [];
      let b5dAttribCounter = 0;
      const b5dRenderer = {
        gl: shaderGl,
        currentProgram: null as unknown,
        setProgram: function (prog: unknown) {
          this.currentProgram = prog;
        },
        createProgram: () => ({ id: 99, webGLProgram: Symbol('b5dProg') }),
        deleteProgram: (p: unknown) => {
          b5dDelProgs.push(p);
        },
        createUniformLocation: (_p: unknown, name: string) => ({ name, webGLUniformLocation: Symbol(`b5d:${name}`) }),
        deleteUniformLocation: (w: unknown) => {
          b5dDelUniforms.push(w);
          if (b5dDelUniforms.length === 1) {
            // Re-entrant destroy() MUST NOT recurse or double-delete
            (b5dShader.destroy as () => void)();
            throw new Error('b5a-uniform0-boom');
          }
        },
        createAttribLocation: (_p: unknown, name: string) => ({ name, webGLAttribLocation: b5dAttribCounter++ }),
        deleteAttribLocation: (w: unknown) => {
          b5dDelAttribs.push(w);
          if (b5dDelAttribs.length === 1) {
            throw new Error('b5a-attrib0-secondary');
          }
        },
      };
      const b5dShader = new SlimWebGLShader(
        { renderer: b5dRenderer, currentShader: null, flush: () => undefined },
        'B5D',
        'v',
        'f',
        [
          { name: 'inPosition', size: 2, type: shaderWebGLConst.FLOAT },
          { name: 'inTexCoord', size: 2, type: shaderWebGLConst.FLOAT },
        ],
      );
      (b5dShader.rebind as () => unknown)();
      expect(() => (b5dShader.destroy as () => void)()).toThrow('b5a-uniform0-boom');
      expect(b5dDelUniforms.length).toBe(5);
      expect(b5dDelAttribs.length).toBe(2);
      expect(b5dDelProgs.length).toBe(1);
      expect([
        b5dShader.uniforms,
        b5dShader.attributes,
        b5dShader.pipeline,
        b5dShader.renderer,
        b5dShader.gl,
        b5dShader.program,
      ]).toEqual([null, null, null, null, null, null]);
      expect(() => (b5dShader.destroy as () => void)()).not.toThrow();
    }

    // 19b. phaser-slim-device-os.cjs VM matrix + exact 20-key shape parity with stock Phaser OS.js
    const runDeviceOsInEnv = (filePath: string, globals: Record<string, unknown>): Record<string, unknown> => {
      const code = readFileSync(filePath, 'utf8');
      const mod = { exports: {} as Record<string, unknown> };
      (
        runInContext(
          `(function(require, module, exports) { ${code}\n })`,
          createContext({ ...globals }),
        ) as (req: (id: string) => unknown, m: unknown, e: unknown) => void
      )(
        (id: string) => {
          throw new Error(`Unexpected OS require: ${id}`);
        },
        mod,
        mod.exports,
      );
      return mod.exports;
    };
    const stockOsKeys = Object.keys(
      runDeviceOsInEnv(resolve(CONFIG_ROOT, 'node_modules/phaser/src/device/OS.js'), {
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', appVersion: '' },
        window: { devicePixelRatio: 1 },
      }),
    ).sort();
    const slimWinOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0', appVersion: '' },
      window: { devicePixelRatio: 1.5 },
    });
    expect(Object.keys(slimWinOs).sort()).toEqual(stockOsKeys);
    expect(slimWinOs.windows).toBe(true);
    expect(slimWinOs.desktop).toBe(true);
    expect(slimWinOs.pixelRatio).toBe(1.5);
    const slimMacOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)', maxTouchPoints: 0 },
      window: { devicePixelRatio: 2 },
    });
    expect(slimMacOs.macOS).toBe(true);
    expect(slimMacOs.desktop).toBe(true);
    expect(slimMacOs.iOS).toBe(false);
    const slimIpadOs13 = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      navigator: {
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
        appVersion: '5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.4 Safari/605.1.15',
        maxTouchPoints: 5,
        standalone: true,
      },
      window: { devicePixelRatio: 2, cordova: {} },
    });
    expect(slimIpadOs13.iOS).toBe(true);
    expect(slimIpadOs13.iPad).toBe(true);
    expect(slimIpadOs13.iOSVersion).toBe(17);
    expect(slimIpadOs13.desktop).toBe(false);
    expect(slimIpadOs13.webApp).toBe(true);
    expect(slimIpadOs13.cordova).toBe(true);
    const slimIphoneOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      navigator: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15',
        appVersion: '5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X)',
      },
      window: { devicePixelRatio: 3 },
    });
    expect(slimIphoneOs.iOS).toBe(true);
    expect(slimIphoneOs.iPhone).toBe(true);
    expect(slimIphoneOs.iPad).toBe(false);
    expect(slimIphoneOs.iOSVersion).toBe(16);
    expect(slimIphoneOs.desktop).toBe(false);
    const slimAndroidOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile' },
      window: { devicePixelRatio: 2.625 },
    });
    expect(slimAndroidOs.android).toBe(true);
    expect(slimAndroidOs.linux).toBe(false);
    expect(slimAndroidOs.desktop).toBe(false);
    const slimLinuxOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/132.0' },
      window: { devicePixelRatio: 1 },
    });
    expect(slimLinuxOs.linux).toBe(true);
    expect(slimLinuxOs.desktop).toBe(true);
    const slimCrosOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      navigator: { userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/130.0.0.0' },
      window: { devicePixelRatio: 1 },
    });
    expect(slimCrosOs.chromeOS).toBe(true);
    expect(slimCrosOs.desktop).toBe(true);
    const slimWorkerOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, { importScripts: () => undefined });
    expect(slimWorkerOs.desktop).toBe(false);
    expect(slimWorkerOs.pixelRatio).toBe(1);
    // [Audit R124 #8] Headless Node/Electron environment without `navigator` MUST still detect OS.node & OS.electron
    const slimHeadlessNodeOs = runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, {
      process: { versions: { node: '20.11.0', electron: '29.0.0' } },
    });
    expect(slimHeadlessNodeOs.node).toBe(true);
    expect(slimHeadlessNodeOs.electron).toBe(true);
    // [Audit R118 #7] Differential value-parity vs stock Phaser OS.js across modern platforms (incl. Node.js/Electron)
    const stockOsPath = resolve(CONFIG_ROOT, 'node_modules/phaser/src/device/OS.js');
    for (const env of [
      { navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0', appVersion: '' }, window: { devicePixelRatio: 1.5 } },
      { navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)', appVersion: '', maxTouchPoints: 0 }, window: { devicePixelRatio: 2 } },
      {
        navigator: {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
          appVersion: '5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.4 Safari/605.1.15',
          maxTouchPoints: 5,
        },
        window: { devicePixelRatio: 2 },
      },
      {
        navigator: {
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15',
          appVersion: '5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X)',
        },
        window: { devicePixelRatio: 3 },
      },
      { navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0.0.0 Mobile', appVersion: '' }, window: { devicePixelRatio: 2 } },
      { navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/132.0', appVersion: '' }, window: { devicePixelRatio: 1 } },
      { navigator: { userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/130.0.0.0', appVersion: '' }, window: { devicePixelRatio: 1 } },
      {
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/31.0', appVersion: '' },
        window: { devicePixelRatio: 1 },
        process: { versions: { node: '22.0.0', electron: '31.0.0' } },
      },
    ]) {
      expect(runDeviceOsInEnv(PHASER_SLIM_DEVICE_OS, env)).toEqual(runDeviceOsInEnv(stockOsPath, env));
    }

    // 19c. phaser-slim-device-browser.cjs VM matrix + exact 15-key shape parity with stock Phaser Browser.js
    const runDeviceBrowserInEnv = (
      filePath: string,
      osObj: Record<string, unknown>,
      globals: Record<string, unknown>,
    ): Record<string, unknown> => {
      const code = readFileSync(filePath, 'utf8');
      const mod = { exports: {} as Record<string, unknown> };
      (
        runInContext(
          `(function(require, module, exports) { ${code}\n })`,
          createContext({ ...globals }),
        ) as (req: (id: string) => unknown, m: unknown, e: unknown) => void
      )(
        (id: string) => {
          if (id === './OS' || id === 'phaser/src/device/OS.js') return osObj;
          throw new Error(`Unexpected Browser require: ${id}`);
        },
        mod,
        mod.exports,
      );
      return mod.exports;
    };
    const stockBrowserKeys = Object.keys(
      runDeviceBrowserInEnv(
        resolve(CONFIG_ROOT, 'node_modules/phaser/src/device/Browser.js'),
        { iOS: false, windowsPhone: false },
        { navigator: { userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' } },
      ),
    ).sort();
    const slimChromeBr = runDeviceBrowserInEnv(
      PHASER_SLIM_DEVICE_BROWSER,
      { iOS: false },
      { navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } },
    );
    expect(Object.keys(slimChromeBr).sort()).toEqual(stockBrowserKeys);
    expect(slimChromeBr.chrome).toBe(true);
    expect(slimChromeBr.chromeVersion).toBe(131);
    expect(slimChromeBr.es2019).toBe(true);
    expect(slimChromeBr.ie).toBe(false);
    const slimEdgeBr = runDeviceBrowserInEnv(
      PHASER_SLIM_DEVICE_BROWSER,
      { iOS: false },
      { navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0' } },
    );
    expect(slimEdgeBr.edge).toBe(true);
    expect(slimEdgeBr.chrome).toBe(false);
    const slimOperaBr = runDeviceBrowserInEnv(
      PHASER_SLIM_DEVICE_BROWSER,
      { iOS: false },
      { navigator: { userAgent: 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36 OPR/114.0.0.0' } },
    );
    expect(slimOperaBr.opera).toBe(true);
    expect(slimOperaBr.chrome).toBe(false);
    const slimFirefoxBr = runDeviceBrowserInEnv(
      PHASER_SLIM_DEVICE_BROWSER,
      { iOS: false },
      { navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0' } },
    );
    expect(slimFirefoxBr.firefox).toBe(true);
    expect(slimFirefoxBr.firefoxVersion).toBe(132); // ensures Features.js `firefoxVersion < 21` stays false!
    const slimMobileSafariBr = runDeviceBrowserInEnv(
      PHASER_SLIM_DEVICE_BROWSER,
      { iOS: true },
      { navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' } },
    );
    expect(slimMobileSafariBr.mobileSafari).toBe(true);
    expect(slimMobileSafariBr.safari).toBe(false);
    // iOS Chrome (CriOS) must NOT false-positive as desktop Safari!
    const slimIosChromeBr = runDeviceBrowserInEnv(
      PHASER_SLIM_DEVICE_BROWSER,
      { iOS: true },
      { navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1' } },
    );
    expect(slimIosChromeBr.mobileSafari).toBe(false);
    expect(slimIosChromeBr.safari).toBe(false);
    const slimSafariBr = runDeviceBrowserInEnv(
      PHASER_SLIM_DEVICE_BROWSER,
      { iOS: false },
      { navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15' } },
    );
    expect(slimSafariBr.safari).toBe(true);
    expect(slimSafariBr.safariVersion).toBe(17);
    const slimNoNavBr = runDeviceBrowserInEnv(PHASER_SLIM_DEVICE_BROWSER, { iOS: false }, {});
    expect(slimNoNavBr.chrome).toBe(false);
    expect(slimNoNavBr.es2019).toBe(true);
    // [Audit R118 #7] Differential value-parity vs stock Phaser Browser.js across all modern browsers (Edge, Opera, Chrome, Firefox, MobileSafari, iOS CriOS, macOS Safari)
    const stockBrowserPath = resolve(CONFIG_ROOT, 'node_modules/phaser/src/device/Browser.js');
    for (const [osObj, ua] of [
      [{ iOS: false, windowsPhone: false }, 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'],
      [{ iOS: false, windowsPhone: false }, 'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0'],
      [{ iOS: false, windowsPhone: false }, 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36 OPR/114.0.0.0'],
      [{ iOS: false, windowsPhone: false }, 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0'],
      [{ iOS: true, windowsPhone: false }, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'],
      [{ iOS: false, windowsPhone: false }, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15'],
    ] as const) {
      expect(
        runDeviceBrowserInEnv(PHASER_SLIM_DEVICE_BROWSER, osObj, { navigator: { userAgent: ua } }),
      ).toEqual(
        runDeviceBrowserInEnv(stockBrowserPath, osObj, { navigator: { userAgent: ua } }),
      );
    }

    // 20. Round-4K-4B: Earcut + Frame + Texture slim intercepts & VM runtime contracts
    expect(await canvasSlimResolve('phaser/src/geom/polygon/Earcut.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-earcut.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        '../../../geom/polygon/Earcut',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-earcut.cjs').replace(/\\/g, '/'));
    expect(await canvasSlimResolve('phaser/src/textures/Frame.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-frame.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve('./Frame', `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/textures/Texture.js`),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-frame.cjs').replace(/\\/g, '/'));
    expect(await canvasSlimResolve('phaser/src/textures/Texture.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-texture.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        './Texture',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/textures/TextureManager.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-texture.cjs').replace(/\\/g, '/'));

    // 20a. phaser-slim-earcut.cjs differential tests vs stock Mapbox Earcut.js (concave starburst, L/U shapes, CW/CCW, collinear, degenerate/NaN, fail-loud holes/dim/helpers)
    const StockEarcut = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/geom/polygon/Earcut.js'), () => {
      throw new Error('Unexpected stock Earcut require');
    }) as ((data: number[], holes?: number[], dim?: number) => number[]) & {
      deviation: (...args: unknown[]) => number;
      flatten: (...args: unknown[]) => unknown;
    };
    const SlimEarcut = runCjsStub(PHASER_SLIM_EARCUT, () => {
      throw new Error('Unexpected slim Earcut require');
    }) as ((data: number[], holes?: number[], dim?: number) => number[]) & {
      deviation: () => void;
      flatten: () => void;
    };
    const computeTriangulatedArea = (pts: number[], indices: number[]): number => {
      let total = 0;
      for (let idx = 0; idx < indices.length; idx += 3) {
        const i0 = indices[idx]! * 2;
        const i1 = indices[idx + 1]! * 2;
        const i2 = indices[idx + 2]! * 2;
        total +=
          Math.abs(
            (pts[i1]! - pts[i0]!) * (pts[i2 + 1]! - pts[i0 + 1]!) -
              (pts[i2]! - pts[i0]!) * (pts[i1 + 1]! - pts[i0 + 1]!),
          ) * 0.5;
      }
      return total;
    };
    // Exact AshtideScene.ts 8-vertex concave 4-point starburst (outerR=7, innerR=2.3)
    const starburst: number[] = [];
    for (let k = 0; k < 8; k += 1) {
      const ang = (k * Math.PI) / 4;
      const r = k % 2 === 0 ? 7 : 2.3;
      starburst.push(Math.cos(ang) * r, Math.sin(ang) * r);
    }
    const starburstClosed = [...starburst, starburst[0]!, starburst[1]!];
    const starburstRev: number[] = [];
    for (let i = starburst.length - 2; i >= 0; i -= 2) {
      starburstRev.push(starburst[i]!, starburst[i + 1]!);
    }
    const lShape = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10];
    const uShape = [0, 0, 10, 0, 10, 10, 7, 10, 7, 3, 3, 3, 3, 10, 0, 10];
    const collinearSquare = [0, 0, 5, 0, 10, 0, 10, 5, 10, 10, 0, 10, 0, 0];
    for (const [label, poly] of [
      ['starburst', starburst],
      ['starburstClosed', starburstClosed],
      ['starburstRev', starburstRev],
      ['lShape', lShape],
      ['uShape', uShape],
      ['collinearSquare', collinearSquare],
    ] as const) {
      const stockIdx = StockEarcut([...poly]);
      const slimIdx = SlimEarcut([...poly]);
      expect(slimIdx.length % 3, `${label}: triangle index count multiple of 3`).toBe(0);
      expect(slimIdx.length, `${label}: non-empty triangulation`).toBeGreaterThan(0);
      for (let ti = 0; ti < slimIdx.length; ti += 3) {
        const v0 = slimIdx[ti]!;
        const v1 = slimIdx[ti + 1]!;
        const v2 = slimIdx[ti + 2]!;
        expect(v0).toBeGreaterThanOrEqual(0);
        expect(v0).toBeLessThan(poly.length / 2);
        expect(v1).toBeGreaterThanOrEqual(0);
        expect(v1).toBeLessThan(poly.length / 2);
        expect(v2).toBeGreaterThanOrEqual(0);
        expect(v2).toBeLessThan(poly.length / 2);
        // Signed triangle winding parity: Earcut emits consistent non-positive signed area (q.y-p.y)*(r.x-q.x)-(q.x-p.x)*(r.y-q.y) <= 0
        const signed =
          (poly[v1 * 2 + 1]! - poly[v0 * 2 + 1]!) * (poly[v2 * 2]! - poly[v1 * 2]!) -
          (poly[v1 * 2]! - poly[v0 * 2]!) * (poly[v2 * 2 + 1]! - poly[v1 * 2 + 1]!);
        expect(signed, `${label}: consistent triangle winding`).toBeLessThanOrEqual(0);
      }
      const stockArea = computeTriangulatedArea([...poly], stockIdx);
      const slimArea = computeTriangulatedArea([...poly], slimIdx);
      expect(Math.abs(slimArea - stockArea), `${label}: exact area parity vs stock Earcut`).toBeLessThan(1e-9);
    }
    // [Audit R120 #1 & R121 #1] Bit-exact parity vs stock Mapbox Earcut on bowtie, collinear-spike (f1), local-crossing (f2),
    // true cureLocalIntersections firing fixture (emits cured triangle (0,4,6) via lines 276-281), and splitEarcut/splitPolygon (f3)
    for (const [label, poly] of [
      ['bowtie', [0, 0, 10, 10, 10, 0, 0, 10]],
      ['collinearSpike', [0, 0, 10, 0, 10, 10, 5, 5, 8, 2, 2, 8, 0, 10]],
      ['localCrossing', [0, 0, 4, 0, 4, 4, 0, 4, 0, -4, -8, -4]],
      ['cureLocalIntersectionRing', [7, 7, 6, 2, 9, 8, 5, 7, 3, 7, 6, 8, 4, 2, 5, 7, 5, 9]],
      ['splitPolygonRing', [0, 0, 10, 0, 10, 10, 0, 10, 0, 0, 2, 2, 8, 2, 8, 8, 2, 8, 2, 2]],
    ] as const) {
      const stockRes = StockEarcut([...poly]);
      const slimRes = SlimEarcut([...poly]);
      expect(slimRes.length, `${label}: non-empty`).toBeGreaterThan(0);
      expect(slimRes, `${label}: exact index parity vs stock Earcut`).toEqual(stockRes);
    }
    // Odd-length input truncates the trailing unpaired scalar safely without reading undefined/NaN
    expect(SlimEarcut([0, 0, 10, 0, 10, 10, 99])).toEqual(SlimEarcut([0, 0, 10, 0, 10, 10]));
    // [Audit R120 #2] dim === null / dim === 0 default to 2 (stock `dim || 2` parity), while dim=3 / dim=1 fail loud
    expect(SlimEarcut([0, 0, 10, 0, 10, 10], undefined, null as unknown as number)).toEqual(
      StockEarcut([0, 0, 10, 0, 10, 10], undefined, null as unknown as number),
    );
    expect(SlimEarcut([0, 0, 10, 0, 10, 10], undefined, 0)).toEqual(StockEarcut([0, 0, 10, 0, 10, 10], undefined, 0));
    // Degenerate / NaN / Infinity inputs return empty array safely
    expect(SlimEarcut([])).toEqual([]);
    expect(SlimEarcut([0, 0, 5, 0])).toEqual([]);
    expect(SlimEarcut([0, 0, 5, 0, 10, 0])).toEqual([]);
    expect(SlimEarcut([0, 0, Number.NaN, 1, 2, 2])).toEqual([]);
    expect(SlimEarcut([0, 0, Number.POSITIVE_INFINITY, 1, 2, 2])).toEqual([]);
    // Pruned features fail loud
    expect(() => SlimEarcut(lShape, [4])).toThrow(/Geom\.Polygon\.Earcut\.holeIndices[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => SlimEarcut(lShape, undefined, 3)).toThrow(/Geom\.Polygon\.Earcut\.dim!=2[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => SlimEarcut(lShape, undefined, 1)).toThrow(/Geom\.Polygon\.Earcut\.dim!=2[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => SlimEarcut.deviation()).toThrow(/Geom\.Polygon\.Earcut\.deviation[\s\S]*ASHTIDE_PHASER_MODE=full/);
    expect(() => SlimEarcut.flatten()).toThrow(/Geom\.Polygon\.Earcut\.flatten[\s\S]*ASHTIDE_PHASER_MODE=full/);

    // 20b. phaser-slim-frame.cjs VM + differential setCropUVs parity vs stock Frame.js
    const realClamp = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/Clamp.js'), () => {
      throw new Error('Unexpected Clamp require');
    });
    const realIsPlainObject = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/IsPlainObject.js'), () => {
      throw new Error('Unexpected IsPlainObject require');
    });
    const realExtend = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/Extend.js'), (id) => {
      if (id === './IsPlainObject') return realIsPlainObject;
      throw new Error(`Unexpected Extend require: ${id}`);
    });
    const StockFrame = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/textures/Frame.js'), (id) => {
      if (id === '../math/Clamp') return realClamp;
      if (id === '../utils/Class') return realPhaserClass;
      if (id === '../utils/object/Extend') return realExtend;
      throw new Error(`Unexpected stock Frame require: ${id}`);
    }) as new (...args: unknown[]) => Record<string, unknown>;
    const SlimFrame = runCjsStub(PHASER_SLIM_FRAME, (id) => {
      if (id === 'phaser/src/math/Clamp.js') return realClamp;
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      throw new Error(`Unexpected slim Frame require: ${id}`);
    }) as new (...args: unknown[]) => Record<string, unknown>;

    const glTexA = { id: 'tex-A' };
    const glTexB = { id: 'tex-B' };
    const fakeFrameTex = { source: [{ width: 256, height: 128, glTexture: glTexA, image: { tag: 'img0' } }] };
    const slimFrame = new SlimFrame(fakeFrameTex, '__BASE', 0, 16, 8, 120, 60);
    const stockFrame = new StockFrame(fakeFrameTex, '__BASE', 0, 16, 8, 120, 60);
    expect(slimFrame.x).toBe(0);
    expect(slimFrame.y).toBe(0);
    expect(slimFrame.cutWidth).toBe(120);
    expect(slimFrame.cutHeight).toBe(60);
    expect(slimFrame.realWidth).toBe(120);
    expect(slimFrame.realHeight).toBe(60);
    expect(slimFrame.customPivot).toBe(false);
    expect(slimFrame.u0).toBeCloseTo(16 / 256, 10);
    expect(slimFrame.v0).toBeCloseTo(8 / 128, 10);
    expect(slimFrame.u1).toBeCloseTo(136 / 256, 10);
    expect(slimFrame.v1).toBeCloseTo(68 / 128, 10);
    expect(slimFrame.canvasData).toEqual({ x: 16, y: 8, width: 120, height: 60 });
    // Live glTexture getter reflects dynamic source.glTexture swap (cachedWebGLText / phaserDamageNumbers invariant!)
    expect(slimFrame.glTexture).toBe(glTexA);
    fakeFrameTex.source[0]!.glTexture = glTexB;
    expect(slimFrame.glTexture).toBe(glTexB);
    // setSize() invokes updateUVs() ONCE (vs 3x in stock) and defaults x/y to 0
    let uvUpdates = 0;
    const origUpdateUvs = slimFrame.updateUVs as () => unknown;
    slimFrame.updateUVs = function (this: Record<string, unknown>) {
      uvUpdates += 1;
      return origUpdateUvs.call(this);
    };
    (slimFrame.setSize as (w: number, h: number) => unknown)(64, 32);
    expect(uvUpdates).toBe(1);
    expect(slimFrame.cutX).toBe(0);
    expect(slimFrame.cutY).toBe(0);
    expect(slimFrame.width).toBe(64);
    expect(slimFrame.height).toBe(32);
    slimFrame.updateUVs = origUpdateUvs;
    (slimFrame.setSize as (w: number, h: number, x: number, y: number) => unknown)(120, 60, 16, 8);
    // Differential setCropUVs & updateCropUVs parity vs stock Frame.js across all flip combinations & out-of-bounds clamping
    for (const [cx, cy, cw, ch, fx, fy] of [
      [10, 5, 50, 30, false, false],
      [10, 5, 50, 30, true, false],
      [10, 5, 50, 30, false, true],
      [10, 5, 50, 30, true, true],
      [-20, -10, 999, 999, false, false],
    ] as const) {
      const slimCrop: Record<string, unknown> = {};
      const stockCrop: Record<string, unknown> = {};
      (slimFrame.setCropUVs as (...a: unknown[]) => unknown)(slimCrop, cx, cy, cw, ch, fx, fy);
      (stockFrame.setCropUVs as (...a: unknown[]) => unknown)(stockCrop, cx, cy, cw, ch, fx, fy);
      expect(slimCrop).toEqual(stockCrop);
      (slimFrame.updateCropUVs as (...a: unknown[]) => unknown)(slimCrop, !fx, !fy);
      (stockFrame.updateCropUVs as (...a: unknown[]) => unknown)(stockCrop, !fx, !fy);
      expect(slimCrop).toEqual(stockCrop);
    }
    // Zero-dimension source safety (no NaN UVs)
    const zeroSrcFrame = new SlimFrame({ source: [{ width: 0, height: 0, glTexture: null }] }, '__BASE', 0, 0, 0, 10, 10);
    expect(zeroSrcFrame.u0).toBe(0);
    expect(zeroSrcFrame.u1).toBe(0);
    expect(zeroSrcFrame.v0).toBe(0);
    expect(zeroSrcFrame.v1).toBe(0);
    // [Audit R124 #7 & R126 #4] Frame retains halfWidth/halfHeight/centerX/centerY, clamps setCropUVs u0/v0/u1/v1 to [0,1] on horizontal/vertical overflow & underflow + updateCropUVs flip toggles, and clone() copies customPivot
    expect(slimFrame.halfWidth).toBe(60);
    expect(slimFrame.halfHeight).toBe(30);
    expect(slimFrame.centerX).toBe(60);
    expect(slimFrame.centerY).toBe(30);
    const overFrameH = new SlimFrame({ source: [{ width: 100, height: 100, glTexture: null }] }, 'overH', 0, 0, 0, 200, 100);
    const overCropH: Record<string, number | boolean> = {};
    (overFrameH.setCropUVs as (...a: unknown[]) => unknown)(overCropH, 0, 0, 50, 50, true, false);
    expect(overCropH.u0).toBe(1);
    expect(overCropH.u1).toBe(1);
    expect(overCropH.v0).toBe(0);
    expect(overCropH.v1).toBe(0.5);
    (overFrameH.updateCropUVs as (...a: unknown[]) => unknown)(overCropH, false, false);
    expect(overCropH.u0).toBe(0);
    expect(overCropH.u1).toBe(0.5);
    expect(overCropH.v0).toBe(0);
    expect(overCropH.v1).toBe(0.5);
    const overFrameV = new SlimFrame({ source: [{ width: 100, height: 100, glTexture: null }] }, 'overV', 0, 0, 0, 100, 200);
    const overCropV: Record<string, number | boolean> = {};
    (overFrameV.setCropUVs as (...a: unknown[]) => unknown)(overCropV, 0, 0, 50, 50, false, true);
    expect(overCropV.u0).toBe(0);
    expect(overCropV.u1).toBe(0.5);
    expect(overCropV.v0).toBe(1);
    expect(overCropV.v1).toBe(1);
    (overFrameV.updateCropUVs as (...a: unknown[]) => unknown)(overCropV, false, false);
    expect(overCropV.v0).toBe(0);
    expect(overCropV.v1).toBe(0.5);
    const underFrame = new SlimFrame({ source: [{ width: 100, height: 100, glTexture: null }] }, 'under', 0, -120, -120, 50, 50);
    const underCrop: Record<string, number | boolean> = {};
    (underFrame.setCropUVs as (...a: unknown[]) => unknown)(underCrop, 0, 0, 50, 50, false, false);
    expect(underCrop.u0).toBe(0);
    expect(underCrop.u1).toBe(0);
    expect(underCrop.v0).toBe(0);
    expect(underCrop.v1).toBe(0);
    // clone() preserves mutated x/y/width/height/halfWidth/halfHeight/centerX/centerY/realWidth/realHeight/customPivot ([Audit R120 #3, R124 #7, R163-5]), destroy() nulls source (cachedWebGLText isDestroyedText invariant), post-destroy safety & 6 pruned methods
    slimFrame.x = 4;
    slimFrame.y = 6;
    slimFrame.width = 110;
    slimFrame.height = 55;
    slimFrame.halfWidth = 53;
    slimFrame.halfHeight = 27;
    slimFrame.centerX = 52;
    slimFrame.centerY = 26;
    slimFrame.realWidth = 114;
    slimFrame.realHeight = 58;
    slimFrame.customPivot = true;
    stockFrame.x = 4;
    stockFrame.y = 6;
    stockFrame.width = 110;
    stockFrame.height = 55;
    stockFrame.halfWidth = 53;
    stockFrame.halfHeight = 27;
    stockFrame.centerX = 52;
    stockFrame.centerY = 26;
    (stockFrame.data as { sourceSize: { w: number; h: number } }).sourceSize.w = 114;
    (stockFrame.data as { sourceSize: { w: number; h: number } }).sourceSize.h = 58;
    const clonedFrame = (slimFrame.clone as () => Record<string, unknown>)();
    const clonedStockFrame = (stockFrame.clone as () => Record<string, unknown>)();
    expect(clonedFrame).toBeInstanceOf(SlimFrame);
    expect(clonedFrame.cutWidth).toBe(120);
    expect(clonedFrame.x).toBe(4);
    expect(clonedFrame.y).toBe(6);
    expect(clonedFrame.width).toBe(110);
    expect(clonedFrame.height).toBe(55);
    expect(clonedFrame.halfWidth).toBe(53);
    expect(clonedFrame.halfHeight).toBe(27);
    expect(clonedFrame.centerX).toBe(52);
    expect(clonedFrame.centerY).toBe(26);
    expect(clonedFrame.realWidth).toBe(114);
    expect(clonedFrame.realHeight).toBe(58);
    expect([
      clonedFrame.halfWidth, clonedFrame.halfHeight,
      clonedFrame.centerX, clonedFrame.centerY,
      clonedFrame.realWidth, clonedFrame.realHeight,
    ]).toEqual([
      clonedStockFrame.halfWidth, clonedStockFrame.halfHeight,
      clonedStockFrame.centerX, clonedStockFrame.centerY,
      clonedStockFrame.realWidth, clonedStockFrame.realHeight,
    ]);
    expect(clonedFrame.customPivot).toBe(true);
    (slimFrame.destroy as () => void)();
    expect(slimFrame.source).toBeNull();
    expect(slimFrame.texture).toBeNull();
    expect(slimFrame.glTexture).toBeNull();
    expect(() => (slimFrame.updateUVs as () => unknown)()).not.toThrow();
    expect(() => (slimFrame.destroy as () => void)()).not.toThrow();
    for (const prunedFrameMethod of [
      'setCutPosition',
      'setCutSize',
      'setTrim',
      'setScale9',
      'setUVs',
      'updateUVsInverted',
    ]) {
      expect(() => (clonedFrame[prunedFrameMethod] as () => void)()).toThrow(
        new RegExp(`Textures\\.Frame\\.${prunedFrameMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // 20c. phaser-slim-texture.cjs VM + CanvasTexture Phaser Class inheritance & destroy lifecycle
    const destroyedSources: unknown[] = [];
    const FakeTextureSource = function (
      this: Record<string, unknown>,
      texture: unknown,
      image: unknown,
      width: number,
      height: number,
    ) {
      this.texture = texture;
      this.image = image;
      this.width = width || (image as { width?: number })?.width || 0;
      this.height = height || (image as { height?: number })?.height || 0;
      this.glTexture = { id: 'src-gl' };
      this.destroy = () => {
        destroyedSources.push(this);
        this.glTexture = null;
      };
    };
    const SlimTexture = runCjsStub(PHASER_SLIM_TEXTURE, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/textures/Frame.js') return SlimFrame;
      if (id === 'phaser/src/textures/TextureSource.js') return FakeTextureSource;
      throw new Error(`Unexpected slim Texture require: ${id}`);
    }) as new (...args: unknown[]) => Record<string, unknown>;
    const removedTextureKeys: string[] = [];
    const mockTexMgr = {
      removeKey: (k: string) => removedTextureKeys.push(k),
      game: { renderer: null },
    };
    const imgObj = { width: 64, height: 32 };
    const slimTex = new SlimTexture(mockTexMgr, 'hud-tex', imgObj, 64, 32);
    const baseFr = (slimTex.add as (...a: unknown[]) => Record<string, unknown>)('__BASE', 0, 0, 0, 64, 32);
    expect(baseFr).toBeInstanceOf(SlimFrame);
    expect((slimTex.add as (...a: unknown[]) => unknown)('__BASE', 0, 0, 0, 64, 32)).toBeNull();
    expect((slimTex.has as (k: string) => boolean)('__BASE')).toBe(true);
    expect((slimTex.has as (k: string) => boolean)('toString')).toBe(false);
    expect((slimTex.get as (k?: unknown) => unknown)()).toBe(baseFr);
    expect((slimTex.get as (k?: unknown) => unknown)('missing')).toBe(baseFr);
    const zeroFr = (slimTex.add as (...a: unknown[]) => Record<string, unknown>)(0, 0, 0, 0, 16, 16);
    expect(slimTex.firstFrame).toBe(0);
    expect((slimTex.get as (k?: unknown) => unknown)(0)).toBe(zeroFr);
    expect((slimTex.getSourceImage as (k?: unknown) => unknown)()).toBe(imgObj);
    // CanvasTexture extends SlimTexture via Phaser Class (Texture.call & Texture.prototype.destroy.call)
    const SlimCanvasTexWithRealTex = runCjsStub(PHASER_SLIM_CANVAS_TEXTURE, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/const.js') return { WEBGL: 2, CANVAS: 1 };
      if (id === 'phaser/src/math/pow2/IsSizePowerOfTwo.js') return (w: number, h: number) => (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
      if (id === 'phaser/src/textures/Texture.js') return SlimTexture;
      throw new Error(`Unexpected CanvasTexture require: ${id}`);
    }) as new (...args: unknown[]) => Record<string, unknown>;
    const fakeCanvasEl = { width: 32, height: 16, getContext: () => ({ clearRect: () => undefined }) };
    const ctInst = new SlimCanvasTexWithRealTex(mockTexMgr, 'ct-key', fakeCanvasEl, 32, 16);
    expect(ctInst).toBeInstanceOf(SlimTexture);
    expect((ctInst.get as () => unknown)()).toBeInstanceOf(SlimFrame);
    const ctFrame = (ctInst.get as () => Record<string, unknown>)();
    (ctInst.destroy as () => void)();
    expect(ctFrame.source).toBeNull();
    expect(() => (ctInst.destroy as () => void)()).not.toThrow();
    // Texture.destroy() destroys sources & frames, calls manager.removeKey once, and is idempotent
    (slimTex.destroy as () => void)();
    expect(baseFr.source).toBeNull();
    expect(zeroFr.source).toBeNull();
    expect(destroyedSources.length).toBe(2); // ctInst source + slimTex source
    expect(removedTextureKeys).toEqual(['ct-key', 'hud-tex']);
    expect(() => (slimTex.destroy as () => void)()).not.toThrow();
    expect(removedTextureKeys).toEqual(['ct-key', 'hud-tex']);
    // [Audit R120 #4] Texture.get() fallback must remain prototype-safe even if firstFrame was 'toString' and texture is destroyed
    const protoTex = new SlimTexture(mockTexMgr, 'proto-tex', imgObj, 16, 16);
    (protoTex.add as (...a: unknown[]) => unknown)('toString', 0, 0, 0, 16, 16);
    (protoTex.destroy as () => void)();
    expect((protoTex.get as () => unknown)()).toBeUndefined();
    // [Audit R124 #6] Texture.frames is null-prototype so '__proto__' works as a normal own frame key; partial source.destroy() throw still destroys frames & removes key from manager!
    const dunderTex = new SlimTexture(mockTexMgr, 'dunder-tex', imgObj, 16, 16);
    const dunderFr = (dunderTex.add as (...a: unknown[]) => Record<string, unknown>)('__proto__', 0, 0, 0, 16, 16);
    expect(dunderFr).toBeInstanceOf(SlimFrame);
    expect((dunderTex.has as (k: string) => boolean)('__proto__')).toBe(true);
    expect((dunderTex.get as (k: string) => unknown)('__proto__')).toBe(dunderFr);
    expect((dunderTex.add as (...a: unknown[]) => unknown)('__proto__', 0, 0, 0, 16, 16)).toBeNull();
    (dunderTex.destroy as () => void)();
    expect(dunderFr.source).toBeNull();

    const partialTex = new SlimTexture(mockTexMgr, 'partial-destroy-tex', [imgObj, imgObj], 16, 16);
    const partialFr = (partialTex.add as (...a: unknown[]) => Record<string, unknown>)('__BASE', 0, 0, 0, 16, 16);
    let secondSourceDestroyed = false;
    (partialTex.source as Array<{ destroy: () => void }>)[0]!.destroy = () => {
      throw new Error('src0-destroy-boom');
    };
    (partialTex.source as Array<{ destroy: () => void }>)[1]!.destroy = () => {
      secondSourceDestroyed = true;
    };
    expect(() => (partialTex.destroy as () => void)()).toThrow('src0-destroy-boom');
    expect(secondSourceDestroyed).toBe(true);
    expect(partialFr.source).toBeNull();
    expect(removedTextureKeys).toContain('partial-destroy-tex');
    for (const prunedTexMethod of [
      'remove',
      'setDataSource',
      'getTextureSourceIndex',
      'getFramesFromTextureSource',
      'getFrameBounds',
      'getFrameNames',
      'getDataSourceImage',
      'setFilter',
    ]) {
      expect(() => (slimTex[prunedTexMethod] as () => void)()).toThrow(
        new RegExp(`Textures\\.Texture\\.${prunedTexMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // 21. Round-4K-4C: Graphics + GraphicsWebGLRenderer + GraphicsCanvasRenderer slim intercepts & VM contracts
    expect(await canvasSlimResolve('phaser/src/gameobjects/graphics/Graphics.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-graphics.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        './Graphics',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/gameobjects/graphics/GraphicsFactory.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-graphics.cjs').replace(/\\/g, '/'));
    expect(await canvasSlimResolve('phaser/src/gameobjects/graphics/GraphicsWebGLRenderer.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-graphics-webgl-renderer.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        './GraphicsWebGLRenderer',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/gameobjects/graphics/GraphicsRender.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-graphics-webgl-renderer.cjs').replace(/\\/g, '/'));
    expect(await canvasSlimResolve('phaser/src/gameobjects/graphics/GraphicsCanvasRenderer.js')).toBe(
      resolve(customRoot, 'tools/release/phaser-slim-graphics-canvas-renderer.cjs').replace(/\\/g, '/'),
    );
    expect(
      await canvasSlimResolve(
        './GraphicsCanvasRenderer',
        `${customRoot.replace(/\\/g, '/')}/node_modules/phaser/src/gameobjects/graphics/GraphicsRender.js`,
      ),
    ).toBe(resolve(customRoot, 'tools/release/phaser-slim-graphics-canvas-renderer.cjs').replace(/\\/g, '/'));

    // 21a. phaser-slim-graphics.cjs differential commandBuffer parity vs stock Graphics.js + generateTexture + 33 pruned fail-loud methods
    const realGfxCommands = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/graphics/Commands.js'),
      () => {
        throw new Error('Unexpected Commands require');
      },
    ) as Record<string, number>;
    let fakeGoCtorCalls = 0;
    const FakeGfxBaseCamera = function (this: Record<string, unknown>) {
      this.scene = null;
      this.sceneManager = null;
      this.scaleManager = null;
      this.cameraManager = null;
      this.x = 0;
      this.y = 0;
      this.width = 0;
      this.height = 0;
      this.scrollX = 0;
      this.scrollY = 0;
      this.setScene = (s: { sys?: { scale?: unknown } } | null) => {
        this.scene = s;
        this.sceneManager = s ? { owner: 'sceneManager' } : null;
        this.scaleManager = s?.sys?.scale ?? null;
        this.cameraManager = s ? { owner: 'cameraManager' } : null;
        return this;
      };
      this.setViewport = (x: number, y: number, w: number, h: number) => {
        this.x = x;
        this.y = y;
        this.width = w;
        this.height = h;
        return this;
      };
    };
    const FakeGfxGameObject = function (this: Record<string, unknown>, scene: unknown, type: string) {
      fakeGoCtorCalls += 1;
      this.scene = scene;
      this.type = type;
      this.x = 0;
      this.y = 0;
      this.setPosition = (x: number, y: number) => {
        this.x = x;
        this.y = y;
        return this;
      };
      this.initPipeline = () => true;
      this.initPostPipeline = () => undefined;
    };
    const fakeGfxComponents = {
      AlphaSingle: {},
      BlendMode: {},
      Depth: {},
      Mask: {},
      Pipeline: {},
      PostPipeline: {},
      Transform: {},
      Visible: {},
      ScrollFactor: {},
    };
    const renderCanvasCalls: Array<{ renderer: unknown; src: unknown; cam: unknown; ctx: unknown; clip: boolean }> = [];
    const fakeGfxRender = {
      renderWebGL: () => undefined,
      renderCanvas: (renderer: unknown, src: unknown, cam: unknown, _pm: unknown, ctx: unknown, clip: boolean) => {
        renderCanvasCalls.push({ renderer, src, cam, ctx, clip });
      },
    };
    const FakeHtmlCanvas = function (this: Record<string, unknown>, ctx: unknown) {
      this._ctx = ctx;
      this.getContext = () => this._ctx;
    };
    const SlimGraphics = runCjsStub(
      PHASER_SLIM_GRAPHICS,
      (id) => {
        if (id === 'phaser/src/cameras/2d/BaseCamera.js') return FakeGfxBaseCamera;
        if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
        if (id === 'phaser/src/gameobjects/graphics/Commands.js') return realGfxCommands;
        if (id === 'phaser/src/gameobjects/components/index.js') return fakeGfxComponents;
        if (id === 'phaser/src/gameobjects/GameObject.js') return FakeGfxGameObject;
        if (id === 'phaser/src/gameobjects/graphics/GraphicsRender.js') return fakeGfxRender;
        throw new Error(`Unexpected SlimGraphics require: ${id}`);
      },
      { HTMLCanvasElement: FakeHtmlCanvas },
    ) as (new (scene: unknown, options?: unknown) => Record<string, unknown>) & {
      TargetCamera: Record<string, unknown>;
    };
    const StockGraphics = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/graphics/Graphics.js'),
      (id) => {
        if (id === '../../cameras/2d/BaseCamera') return FakeGfxBaseCamera;
        if (id === '../../utils/Class') return realPhaserClass;
        if (id === './Commands') return realGfxCommands;
        if (id === '../components') return fakeGfxComponents;
        if (id === '../../geom/ellipse/Ellipse') return function () {};
        if (id === '../GameObject') return FakeGfxGameObject;
        if (id === '../../utils/object/GetFastValue') return realGetFastValue;
        if (id === '../../utils/object/GetValue') return realPhaserGetValue;
        if (id === '../../math/const') return { PI2: Math.PI * 2, TAU: Math.PI / 2 };
        if (id === './GraphicsRender') return fakeGfxRender;
        throw new Error(`Unexpected StockGraphics require: ${id}`);
      },
      { HTMLCanvasElement: FakeHtmlCanvas },
    ) as new (scene: unknown, options?: unknown) => Record<string, unknown>;

    // Constructor options with fillStyle/lineStyle must fail loud BEFORE calling GameObject ctor (0 leak!)
    const goCallsBeforeBadOpts = fakeGoCtorCalls;
    expect(() => new SlimGraphics({}, { fillStyle: { color: 0xff0000 } })).toThrow(
      /GameObjects\.Graphics\.setDefaultStyles[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );
    expect(() => new SlimGraphics({}, { lineStyle: { width: 2 } })).toThrow(
      /GameObjects\.Graphics\.setDefaultStyles[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );
    expect(fakeGoCtorCalls).toBe(goCallsBeforeBadOpts);

    // Live commandBuffer parity vs stock Graphics.js (incl. initial state, strokeRect with _lineWidth, clear, preDestroy)
    let createdCanvasTextures = 0;
    let refreshedTextures = 0;
    const fakeGfxCtx = { id: 'baked-ctx' };
    const existingCanvasImg = new (FakeHtmlCanvas as unknown as new (ctx: unknown) => Record<string, unknown>)({
      id: 'existing-ctx',
    });
    const fakeTexStore = new Map<string, Record<string, unknown>>();
    const mockGfxScene = {
      sys: {
        game: { renderer: { id: 'gfx-renderer' } },
        scale: { width: 540, height: 960 },
        textures: {
          exists: (k: string) => fakeTexStore.has(k),
          get: (k: string) => fakeTexStore.get(k),
          createCanvas: (k: string, _w?: number, _h?: number) => {
            createdCanvasTextures += 1;
            const tex = {
              getSourceImage: () => ({ getContext: (): { id: string } | null => fakeGfxCtx }),
              refresh: () => {
                refreshedTextures += 1;
              },
            };
            fakeTexStore.set(k, tex);
            return tex;
          },
        },
      },
    };
    const slimGfx = new SlimGraphics(mockGfxScene, { x: 12, y: 34 });
    const stockGfx = new StockGraphics(mockGfxScene, { x: 12, y: 34 });
    expect(SlimGraphics.TargetCamera).toBeTruthy();
    expect(slimGfx.x).toBe(12);
    expect(slimGfx.y).toBe(34);
    expect(slimGfx.displayOriginX).toBe(0);
    expect(slimGfx.displayOriginY).toBe(0);
    expect(slimGfx.commandBuffer).toEqual(stockGfx.commandBuffer);
    const drawAllLiveOps = (g: Record<string, unknown>) => {
      (g.lineStyle as (...a: number[]) => unknown)(3, 0x38bdf8, 0.85);
      (g.fillStyle as (...a: number[]) => unknown)(0xfbbf24, 0.9);
      (g.fillRect as (...a: number[]) => unknown)(10, 20, 80, 40);
      (g.strokeRect as (...a: number[]) => unknown)(10, 20, 80, 40);
      (g.fillTriangle as (...a: number[]) => unknown)(0, 0, 10, 0, 5, 12);
      (g.beginPath as () => unknown)();
      (g.moveTo as (...a: number[]) => unknown)(1, 2);
      (g.lineTo as (...a: number[]) => unknown)(9, 2);
      (g.lineTo as (...a: number[]) => unknown)(5, 10);
      (g.closePath as () => unknown)();
      (g.fillPath as () => unknown)();
      (g.strokePath as () => unknown)();
    };
    drawAllLiveOps(slimGfx);
    drawAllLiveOps(stockGfx);
    expect(slimGfx.commandBuffer).toEqual(stockGfx.commandBuffer);
    expect(slimGfx._lineWidth).toBe(3);

    // [Audit R124 #3 & #10] Default alpha=1, fluent chaining, omitted generateTexture dims, cross-realm canvas, TargetCamera cleanup & blank texture rollback on throw
    const defaultAlphaSlim = new SlimGraphics(mockGfxScene);
    const defaultAlphaStock = new StockGraphics(mockGfxScene);
    expect((defaultAlphaSlim.lineStyle as (w: number, c: number) => unknown)(2, 0xff0000)).toBe(defaultAlphaSlim);
    expect((defaultAlphaSlim.fillStyle as (c: number) => unknown)(0x00ff00)).toBe(defaultAlphaSlim);
    (defaultAlphaStock.lineStyle as (w: number, c: number) => unknown)(2, 0xff0000);
    (defaultAlphaStock.fillStyle as (c: number) => unknown)(0x00ff00);
    expect(defaultAlphaSlim.commandBuffer).toEqual(defaultAlphaStock.commandBuffer);

    // generateTexture: new string key (with createCanvas dim capture), existing canvas key, plain canvas-backed Texture (no refresh), null getContext() rollback ([Audit R126 #2 & #3]), direct cross-realm canvas, full TargetCamera cleanup, and rollback on render throw
    const getCtxArgs: unknown[][] = [];
    const createCanvasCalls: Array<[string, number, number]> = [];
    let nextFakeCtx: { id: string } | null = fakeGfxCtx;
    const fakeTexCanvas = {
      getContext: (...args: unknown[]): { id: string } | null => {
        getCtxArgs.push(args);
        return nextFakeCtx;
      },
    };
    let rolledBackDestroyCount = 0;
    mockGfxScene.sys.textures.createCanvas = (k: string, w?: number, h?: number) => {
      createdCanvasTextures += 1;
      createCanvasCalls.push([k, w ?? -1, h ?? -1]);
      const tex = {
        getSourceImage: () => fakeTexCanvas,
        refresh: () => {
          refreshedTextures += 1;
        },
        destroy: () => {
          rolledBackDestroyCount += 1;
          fakeTexStore.delete(k);
        },
      };
      fakeTexStore.set(k, tex);
      return tex;
    };
    (SlimGraphics.TargetCamera as Record<string, unknown>).renderList = [slimGfx];
    (slimGfx.generateTexture as (k: unknown, w?: number, h?: number) => unknown)('highway-baked', 540, 200);
    expect(createdCanvasTextures).toBe(1);
    expect(createCanvasCalls[0]).toEqual(['highway-baked', 540, 200]);
    expect(refreshedTextures).toBe(1);
    expect(getCtxArgs[0]).toEqual(['2d', { willReadFrequently: true }]);
    expect(renderCanvasCalls[0]?.ctx).toBe(fakeGfxCtx);
    expect(SlimGraphics.TargetCamera.width).toBe(540);
    expect(SlimGraphics.TargetCamera.height).toBe(200);
    expect(SlimGraphics.TargetCamera.scrollX).toBe(12);
    expect(SlimGraphics.TargetCamera.scrollY).toBe(34);
    expect((SlimGraphics.TargetCamera.renderList as unknown[]).length).toBe(0);
    expect(SlimGraphics.TargetCamera.scene).toBeNull();
    expect(SlimGraphics.TargetCamera.sceneManager).toBeNull();
    expect(SlimGraphics.TargetCamera.scaleManager).toBeNull();
    expect(SlimGraphics.TargetCamera.cameraManager).toBeNull();
    fakeTexStore.set('existing-key', {
      getSourceImage: () => existingCanvasImg,
      refresh: () => {
        refreshedTextures += 1;
      },
    });
    (slimGfx.generateTexture as (k: unknown) => unknown)('existing-key');
    expect(refreshedTextures).toBe(2);
    expect(SlimGraphics.TargetCamera.width).toBe(540);
    expect(SlimGraphics.TargetCamera.height).toBe(960);
    expect(renderCanvasCalls[1]?.ctx).toEqual({ id: 'existing-ctx' });
    // [Audit R126 #2a] Existing plain canvas-backed Texture (no refresh() method) must render without throwing TypeError!
    fakeTexStore.set('plain-canvas-tex', {
      getSourceImage: () => ({ getContext: () => ({ id: 'plain-tex-ctx' }) }),
    });
    expect(() => (slimGfx.generateTexture as (k: string, w: number, h: number) => unknown)('plain-canvas-tex', 48, 24)).not.toThrow();
    expect(renderCanvasCalls[2]?.ctx).toEqual({ id: 'plain-tex-ctx' });
    expect(refreshedTextures).toBe(2);
    // [Audit R126 #2b] Newly created CanvasTexture whose getContext('2d') returns null must roll back (destroy) without leaking blank key!
    nextFakeCtx = null;
    expect(() => (slimGfx.generateTexture as (k: string, w: number, h: number) => unknown)('null-ctx-key', 64, 32)).not.toThrow();
    nextFakeCtx = fakeGfxCtx;
    expect(createCanvasCalls[1]).toEqual(['null-ctx-key', 64, 32]);
    expect(rolledBackDestroyCount).toBe(1);
    expect(fakeTexStore.has('null-ctx-key')).toBe(false);
    expect(SlimGraphics.TargetCamera.scene).toBeNull();
    expect(SlimGraphics.TargetCamera.sceneManager).toBeNull();
    // Direct cross-realm canvas (plain duck-typed canvas with getContext, NOT instanceof HTMLCanvasElement) works & doesn't increment refreshedTextures
    const crossRealmCanvas = { getContext: () => ({ id: 'direct-ctx' }) };
    (slimGfx.generateTexture as (k: unknown, w?: number, h?: number) => unknown)(crossRealmCanvas, 64, 64);
    expect(renderCanvasCalls[3]?.ctx).toEqual({ id: 'direct-ctx' });
    expect(refreshedTextures).toBe(2);
    // Throwing inside renderCanvas rolls back newly created blank texture & clears all TargetCamera manager refs
    const origRenderCanvas = slimGfx.renderCanvas;
    slimGfx.renderCanvas = () => {
      throw new Error('bake-render-boom');
    };
    expect(() => (slimGfx.generateTexture as (k: string, w: number, h: number) => unknown)('poisoned-key', 32, 32)).toThrow(
      'bake-render-boom',
    );
    slimGfx.renderCanvas = origRenderCanvas;
    expect(rolledBackDestroyCount).toBe(2);
    expect(fakeTexStore.has('poisoned-key')).toBe(false);
    expect(SlimGraphics.TargetCamera.scene).toBeNull();
    expect(SlimGraphics.TargetCamera.sceneManager).toBeNull();
    expect(SlimGraphics.TargetCamera.scaleManager).toBeNull();
    expect(SlimGraphics.TargetCamera.cameraManager).toBeNull();

    // [Audit R149-2] Real SlimBaseCamera + Graphics.generateTexture MUST NEVER leak or underflow sceneManager.customViewports across games
    {
      const SlimGraphicsRealCam = runCjsStub(
        PHASER_SLIM_GRAPHICS,
        (id) => {
          if (id === 'phaser/src/cameras/2d/BaseCamera.js') return SlimBaseCamera;
          if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
          if (id === 'phaser/src/gameobjects/graphics/Commands.js') return realGfxCommands;
          if (id === 'phaser/src/gameobjects/components/index.js') return fakeGfxComponents;
          if (id === 'phaser/src/gameobjects/GameObject.js') return FakeGfxGameObject;
          if (id === 'phaser/src/gameobjects/graphics/GraphicsRender.js') return fakeGfxRender;
          throw new Error(`Unexpected SlimGraphicsRealCam require: ${id}`);
        },
        { HTMLCanvasElement: FakeHtmlCanvas },
      ) as (new (scene: unknown, options?: unknown) => Record<string, unknown>) & {
        TargetCamera: Record<string, unknown>;
      };
      expect(SlimGraphicsRealCam.TargetCamera.isSceneCamera).toBe(false);
      const makeRealCamScene = (sm: { customViewports: number }) => ({
        sys: {
          game: { renderer: { id: 'real-cam-renderer' }, scene: sm },
          scale: { width: 540, height: 960 },
          cameras: {},
          textures: {
            exists: () => false,
            get: () => null,
            createCanvas: () => ({
              getSourceImage: () => ({ getContext: () => ({ id: 'real-cam-ctx' }) }),
              refresh: () => undefined,
              destroy: () => undefined,
            }),
          },
        },
      });
      const sm1 = { customViewports: 0 };
      const sm2 = { customViewports: 0 };
      const gfxGame1 = new SlimGraphicsRealCam(makeRealCamScene(sm1));
      const gfxGame2 = new SlimGraphicsRealCam(makeRealCamScene(sm2));
      (gfxGame1.generateTexture as (k: string, w: number, h: number) => unknown)('g1-pill', 480, 60);
      expect(sm1.customViewports).toBe(0);
      expect(SlimGraphicsRealCam.TargetCamera._customViewport).toBe(false);
      expect(SlimGraphicsRealCam.TargetCamera.isSceneCamera).toBe(false);
      (gfxGame2.generateTexture as (k: string, w: number, h: number) => unknown)('g2-full', 540, 960);
      expect(sm2.customViewports).toBe(0);
      expect(SlimGraphicsRealCam.TargetCamera._customViewport).toBe(false);
      expect(SlimGraphicsRealCam.TargetCamera.isSceneCamera).toBe(false);
      // Even if TargetCamera flags were dirtied and renderCanvas throws, finally MUST reset _customViewport & isSceneCamera without mutating customViewports
      SlimGraphicsRealCam.TargetCamera._customViewport = true;
      SlimGraphicsRealCam.TargetCamera.isSceneCamera = true;
      gfxGame2.renderCanvas = () => {
        throw new Error('real-cam-bake-boom');
      };
      expect(() =>
        (gfxGame2.generateTexture as (k: string, w: number, h: number) => unknown)('g2-throw', 320, 64),
      ).toThrow('real-cam-bake-boom');
      expect(sm2.customViewports).toBe(0);
      expect(SlimGraphicsRealCam.TargetCamera._customViewport).toBe(false);
      expect(SlimGraphicsRealCam.TargetCamera.isSceneCamera).toBe(false);
      expect(SlimGraphicsRealCam.TargetCamera.scene).toBeNull();
    }

    // clear() & preDestroy()
    (slimGfx.clear as () => unknown)();
    (stockGfx.clear as () => unknown)();
    expect(slimGfx.commandBuffer).toEqual(stockGfx.commandBuffer);
    slimGfx.defaultFillColor = 0x112233;
    slimGfx.defaultStrokeColor = 0x445566;
    stockGfx.defaultFillColor = 0x112233;
    stockGfx.defaultStrokeColor = 0x445566;
    (slimGfx.clear as () => unknown)();
    (stockGfx.clear as () => unknown)();
    expect(slimGfx.commandBuffer).toEqual(stockGfx.commandBuffer);
    (slimGfx.preDestroy as () => void)();
    expect(slimGfx.commandBuffer).toEqual([]);
    slimGfx.scene = null;
    expect(() => (slimGfx.generateTexture as (k: string) => unknown)('post-destroy')).not.toThrow();

    // All 33 pruned Graphics methods fail loud
    for (const prunedGfxMethod of [
      'setDefaultStyles',
      'fillGradientStyle',
      'lineGradientStyle',
      'fill',
      'stroke',
      'fillPoint',
      'fillPointShape',
      'strokeTriangle',
      'strokeTriangleShape',
      'fillTriangleShape',
      'fillRectShape',
      'strokeRectShape',
      'fillRoundedRect',
      'strokeRoundedRect',
      'fillCircle',
      'strokeCircle',
      'fillCircleShape',
      'strokeCircleShape',
      'fillEllipse',
      'strokeEllipse',
      'fillEllipseShape',
      'strokeEllipseShape',
      'strokeLineShape',
      'lineBetween',
      'fillPoints',
      'strokePoints',
      'arc',
      'slice',
      'save',
      'restore',
      'translateCanvas',
      'scaleCanvas',
      'rotateCanvas',
    ]) {
      expect(() => (slimGfx[prunedGfxMethod] as () => void)(), `Graphics.${prunedGfxMethod}`).toThrow(
        new RegExp(`GameObjects\\.Graphics\\.${prunedGfxMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // 21b. [Audit R124 #3] Differential parity vs stock GraphicsWebGLRenderer.js using real Utils.js + all 10 live opcodes (incl. LINE_TO without MOVE_TO, CLOSE_PATH with null lastPath, TR/BL/BR tint, Point coords, matrices, 4 open strokeRect strokes) + all 9 pruned opcodes w/ postBatch finally!
    const realGfxWebGLUtils = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/Utils.js'), () => {
      throw new Error('Unexpected webgl/Utils require');
    });
    const FakeGfxTransformMatrix = function (this: Record<string, unknown>) {
      this.id = 'cur-mat';
      this.loadIdentity = () => this;
    };
    const fakeCalcMatrix = { id: 'calc-mat' };
    const SlimGfxWebGLRenderer = runCjsStub(PHASER_SLIM_GRAPHICS_WEBGL_RENDERER, (id) => {
      if (id === 'phaser/src/gameobjects/graphics/Commands.js') return realGfxCommands;
      if (id === 'phaser/src/gameobjects/GetCalcMatrix.js') return () => ({ calc: fakeCalcMatrix });
      if (id === 'phaser/src/gameobjects/components/TransformMatrix.js') return FakeGfxTransformMatrix;
      if (id === 'phaser/src/renderer/webgl/Utils.js') return realGfxWebGLUtils;
      throw new Error(`Unexpected GraphicsWebGLRenderer require: ${id}`);
    }) as (renderer: unknown, src: unknown, cam: unknown, parent?: unknown) => void;
    const StockGfxWebGLRenderer = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/graphics/GraphicsWebGLRenderer.js'),
      (id) => {
        if (id === './Commands') return realGfxCommands;
        if (id === '../GetCalcMatrix') return () => ({ calc: fakeCalcMatrix });
        if (id === '../components/TransformMatrix') return FakeGfxTransformMatrix;
        if (id === '../../renderer/webgl/Utils') return realGfxWebGLUtils;
        throw new Error(`Unexpected StockGraphicsWebGLRenderer require: ${id}`);
      },
    ) as (renderer: unknown, src: unknown, cam: unknown, parent?: unknown) => void;

    const runWglRendererCapture = (fn: typeof SlimGfxWebGLRenderer, srcGfx: Record<string, unknown>) => {
      const ops: unknown[] = [];
      let preBatch = 0;
      let postBatch = 0;
      let camAdds = 0;
      const pipe = {
        fillTint: { TL: 0, TR: 0, BL: 0, BR: 0 },
        strokeTint: { TL: 0, TR: 0, BL: 0, BR: 0 },
        batchFillRect: (x: number, y: number, w: number, h: number, cur: { id: string }, calc: { id: string }) =>
          ops.push(['rect', x, y, w, h, cur.id, calc.id, { ...pipe.fillTint }]),
        batchFillTriangle: (
          x0: number,
          y0: number,
          x1: number,
          y1: number,
          x2: number,
          y2: number,
          cur: { id: string },
          calc: { id: string },
        ) => ops.push(['tri', x0, y0, x1, y1, x2, y2, cur.id, calc.id, { ...pipe.fillTint }]),
        batchFillPath: (pts: Array<{ x: number; y: number; width: number }>, cur: { id: string }, calc: { id: string }) =>
          ops.push(['fillPath', pts.map((p) => [p.x, p.y, p.width]), cur.id, calc.id, { ...pipe.fillTint }]),
        batchStrokePath: (
          pts: Array<{ x: number; y: number; width: number }>,
          lw: number,
          open: boolean,
          cur: { id: string },
          calc: { id: string },
        ) => ops.push(['strokePath', pts.map((p) => [p.x, p.y, p.width]), lw, open, cur.id, calc.id, { ...pipe.strokeTint }]),
      };
      const rdr = {
        pipelines: {
          set: () => pipe,
          preBatch: () => {
            preBatch += 1;
          },
          postBatch: () => {
            postBatch += 1;
          },
        },
      };
      const cam = {
        alpha: 0.5,
        addToRenderList: () => {
          camAdds += 1;
        },
      };
      fn(rdr, Object.assign({}, srcGfx, { pipeline: pipe }), cam);
      return { ops, preBatch, postBatch, camAdds, fillTint: pipe.fillTint, strokeTint: pipe.strokeTint };
    };

    const emptyWglRes = runWglRendererCapture(SlimGfxWebGLRenderer, { commandBuffer: [], alpha: 1 });
    expect(emptyWglRes.camAdds).toBe(0);
    expect(emptyWglRes.preBatch).toBe(0);
    expect(emptyWglRes.postBatch).toBe(0);

    const liveWglGfx = new SlimGraphics(mockGfxScene);
    drawAllLiveOps(liveWglGfx);
    // Also exercise LINE_TO with lastPath===null and CLOSE_PATH with lastPath===null!
    (liveWglGfx.beginPath as () => unknown)();
    (liveWglGfx.closePath as () => unknown)();
    (liveWglGfx.beginPath as () => unknown)();
    (liveWglGfx.lineTo as (x: number, y: number) => unknown)(14, 15);
    (liveWglGfx.lineTo as (x: number, y: number) => unknown)(24, 25);
    (liveWglGfx.strokePath as () => unknown)();
    liveWglGfx.alpha = 1;

    const slimWglCapture = runWglRendererCapture(SlimGfxWebGLRenderer, liveWglGfx);
    const stockWglCapture = runWglRendererCapture(StockGfxWebGLRenderer, liveWglGfx);
    expect(slimWglCapture).toEqual(stockWglCapture);
    expect(slimWglCapture.ops.filter((o) => (o as unknown[])[0] === 'strokePath' && (o as unknown[])[3] === true).length).toBe(5); // 4 strokeRect edges + 1 open LINE_TO path
    // All 9 pruned WebGL opcodes throw fail-loud AND always call postBatch in finally!
    let wglPrunedPre = 0;
    let wglPrunedPost = 0;
    const wglPrunedRdr = {
      pipelines: {
        set: () => ({ fillTint: {}, strokeTint: {} }),
        preBatch: () => {
          wglPrunedPre += 1;
        },
        postBatch: () => {
          wglPrunedPost += 1;
        },
      },
    };
    const wglPrunedCam = { alpha: 1, addToRenderList: () => undefined };
    const all9PrunedGfxCmds = [
      realGfxCommands.ARC,
      realGfxCommands.GRADIENT_FILL_STYLE,
      realGfxCommands.GRADIENT_LINE_STYLE,
      realGfxCommands.STROKE_TRIANGLE,
      realGfxCommands.SAVE,
      realGfxCommands.RESTORE,
      realGfxCommands.TRANSLATE,
      realGfxCommands.SCALE,
      realGfxCommands.ROTATE,
    ];
    for (const prunedCmd of all9PrunedGfxCmds) {
      expect(typeof prunedCmd).toBe('number');
      expect(() =>
        SlimGfxWebGLRenderer(wglPrunedRdr, { commandBuffer: [prunedCmd], alpha: 1, pipeline: {} }, wglPrunedCam),
      ).toThrow(new RegExp(`GameObjects\\.Graphics\\.renderWebGL\\(cmd=${prunedCmd}\\)[\\s\\S]*ASHTIDE_PHASER_MODE=full`));
    }
    expect(wglPrunedPost).toBe(wglPrunedPre);

    // 21c. [Audit R124 #3/#4, R126 #3 & R127] Differential parity vs stock GraphicsCanvasRenderer.js (BOTH renderer.currentContext fallback AND WebGL explicit renderTargetCtx path) + paired ctx.save/restore depth + single-shape stock allowClip parity + multi-shape allowClip preservation + null renderer empty-buffer safety + all 9 real pruned opcodes w/ ctx.restore finally!
    let setTransformReturns = true;
    const setTransformCalls: unknown[][] = [];
    const mockSetTransform = (...args: unknown[]) => {
      setTransformCalls.push(args);
      if (setTransformReturns) {
        const ctxArg = args[1] as { save?: () => void } | undefined;
        ctxArg?.save?.();
      }
      return setTransformReturns;
    };
    const SlimGfxCanvasRenderer = runCjsStub(PHASER_SLIM_GRAPHICS_CANVAS_RENDERER, (id) => {
      if (id === 'phaser/src/gameobjects/graphics/Commands.js') return realGfxCommands;
      if (id === 'phaser/src/renderer/canvas/utils/SetTransform.js') return mockSetTransform;
      throw new Error(`Unexpected GraphicsCanvasRenderer require: ${id}`);
    }) as (
      renderer: unknown,
      src: unknown,
      cam: unknown,
      parent?: unknown,
      targetCtx?: unknown,
      allowClip?: boolean,
    ) => void;
    const StockGfxCanvasRenderer = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/graphics/GraphicsCanvasRenderer.js'),
      (id) => {
        if (id === './Commands') return realGfxCommands;
        if (id === '../../renderer/canvas/utils/SetTransform') return mockSetTransform;
        throw new Error(`Unexpected StockGraphicsCanvasRenderer require: ${id}`);
      },
    ) as typeof SlimGfxCanvasRenderer;

    const runCanvasCapture = (
      fn: typeof SlimGfxCanvasRenderer,
      srcGfx: Record<string, unknown>,
      allowClip: boolean,
      useRenderTargetCtx = false,
    ) => {
      const log: string[] = [];
      let saves = 0;
      let restores = 0;
      let camAdds = 0;
      const ctx = {
        lineWidth: 1,
        strokeStyle: '',
        fillStyle: '',
        save: () => {
          saves += 1;
        },
        beginPath: () => log.push('beginPath'),
        closePath: () => log.push('closePath'),
        moveTo: (x: number, y: number) => log.push(`moveTo:${x},${y}`),
        lineTo: (x: number, y: number) => log.push(`lineTo:${x},${y}`),
        fill: () => log.push(`fill:${ctx.fillStyle}`),
        stroke: () => log.push(`stroke:${ctx.strokeStyle}@${ctx.lineWidth}`),
        fillRect: (x: number, y: number, w: number, h: number) => log.push(`fillRect:${x},${y},${w},${h}:${ctx.fillStyle}`),
        rect: (x: number, y: number, w: number, h: number) => log.push(`rect:${x},${y},${w},${h}`),
        restore: () => {
          restores += 1;
        },
      };
      const cam = {
        addToRenderList: () => {
          camAdds += 1;
        },
      };
      if (useRenderTargetCtx) {
        // WebGL-shaped renderer (NO currentContext) + explicit 5th-arg renderTargetCtx (Ashtide's live Graphics.generateTexture path!)
        fn({ type: 2 }, srcGfx, cam, undefined, ctx, allowClip);
      } else {
        // Canvas2D path exercising renderer.currentContext fallback
        fn({ currentContext: ctx }, srcGfx, cam, undefined, undefined, allowClip);
      }
      return { log, saves, restores, camAdds };
    };

    // Empty commandBuffer with null renderer MUST NOT throw or call SetTransform
    setTransformCalls.length = 0;
    expect(() => SlimGfxCanvasRenderer(null, { commandBuffer: [] }, wglPrunedCam)).not.toThrow();
    expect(setTransformCalls.length).toBe(0);
    // SetTransform returning false skips ctx.save, addToRenderList, and ctx.restore()
    setTransformReturns = false;
    const falseTransformRes = runCanvasCapture(SlimGfxCanvasRenderer, liveWglGfx, false);
    expect(falseTransformRes.camAdds).toBe(0);
    expect(falseTransformRes.saves).toBe(0);
    expect(falseTransformRes.restores).toBe(0);
    // Full live draw parity vs stock GraphicsCanvasRenderer.js (Canvas2D fallback AND WebGL explicit renderTargetCtx!)
    setTransformReturns = true;
    const slimCanvasRes = runCanvasCapture(SlimGfxCanvasRenderer, liveWglGfx, false, false);
    const stockCanvasRes = runCanvasCapture(StockGfxCanvasRenderer, liveWglGfx, false, false);
    expect(slimCanvasRes).toEqual(stockCanvasRes);
    expect(slimCanvasRes.camAdds).toBe(1);
    expect(slimCanvasRes.saves).toBe(1);
    expect(slimCanvasRes.restores).toBe(1);
    expect(slimCanvasRes.log).toContain('moveTo:0,0');
    expect(slimCanvasRes.log).toContain('lineTo:10,0');
    expect(slimCanvasRes.log).toContain('lineTo:5,12');
    const slimWebglTargetRes = runCanvasCapture(SlimGfxCanvasRenderer, liveWglGfx, false, true);
    const stockWebglTargetRes = runCanvasCapture(StockGfxCanvasRenderer, liveWglGfx, false, true);
    expect(slimWebglTargetRes).toEqual(stockWebglTargetRes);
    expect(slimWebglTargetRes.saves).toBe(1);
    expect(slimWebglTargetRes.restores).toBe(1);
    // Single-shape allowClip=true matches stock GraphicsCanvasRenderer.js identically
    const singleClipGfx = new SlimGraphics(mockGfxScene);
    (singleClipGfx.fillRect as (...a: number[]) => unknown)(10, 20, 80, 40);
    expect(runCanvasCapture(SlimGfxCanvasRenderer, singleClipGfx, true)).toEqual(
      runCanvasCapture(StockGfxCanvasRenderer, singleClipGfx, true),
    );
    // [Audit R124 #4] Multi-shape allowClip=true accumulates shapes (fillRect + fillTriangle) with ONLY the initial beginPath (intentional fix over stock wiping rect!)
    const multiClipGfx = new SlimGraphics(mockGfxScene);
    (multiClipGfx.fillRect as (...a: number[]) => unknown)(10, 20, 80, 40);
    (multiClipGfx.fillTriangle as (...a: number[]) => unknown)(0, 0, 10, 0, 5, 12);
    const clipRes = runCanvasCapture(SlimGfxCanvasRenderer, multiClipGfx, true);
    expect(clipRes.saves).toBe(1);
    expect(clipRes.restores).toBe(1);
    expect(clipRes.log.filter((e) => e === 'beginPath')).toHaveLength(1);
    expect(clipRes.log).toContain('rect:10,20,80,40');
    expect(clipRes.log).toContain('moveTo:0,0');
    expect(clipRes.log.some((e) => e.startsWith('fill:') || e.startsWith('stroke:'))).toBe(false);
    // All 9 real pruned Canvas2D opcodes throw fail-loud AND keep ctx.save() / ctx.restore() balanced in finally!
    let prunedCanvasSaves = 0;
    let prunedCanvasRestores = 0;
    const prunedCanvasCtx = {
      save: () => {
        prunedCanvasSaves += 1;
      },
      beginPath: () => undefined,
      restore: () => {
        prunedCanvasRestores += 1;
      },
    };
    for (const prunedCmd of all9PrunedGfxCmds) {
      expect(typeof prunedCmd).toBe('number');
      expect(() =>
        SlimGfxCanvasRenderer({ currentContext: prunedCanvasCtx }, { commandBuffer: [prunedCmd] }, wglPrunedCam),
      ).toThrow(new RegExp(`GameObjects\\.Graphics\\.renderCanvas\\(cmd=${prunedCmd}\\)[\\s\\S]*ASHTIDE_PHASER_MODE=full`));
    }
    expect(prunedCanvasSaves).toBe(all9PrunedGfxCmds.length);
    expect(prunedCanvasRestores).toBe(prunedCanvasSaves);

    // 22a. Round-4K-4D: phaser-slim-game-object.cjs differential parity vs stock GameObject.js + subclassing + destroy lifecycle + 15 pruned fail-loud methods
    const goEventsBarrel = PHASER_SLIM_EVENT_BARRELS['gameobjects/events/index.js'] as {
      ADDED_TO_SCENE: string;
      REMOVED_FROM_SCENE: string;
      DESTROY: string;
    };
    const sceneEventsBarrel = PHASER_SLIM_EVENT_BARRELS['scene/events/index.js'] as {
      ADDED_TO_SCENE: string;
      REMOVED_FROM_SCENE: string;
    };
    const SlimGameObject = runCjsStub(PHASER_SLIM_GAME_OBJECT, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      if (id === 'phaser/src/events/EventEmitter.js') return TinyEmitter;
      if (id === 'phaser/src/gameobjects/events/index.js') return goEventsBarrel;
      if (id === 'phaser/src/scene/events/index.js') return sceneEventsBarrel;
      throw new Error(`Unexpected SlimGameObject require: ${id}`);
    }) as (new (scene: unknown, type: string) => Record<string, unknown>) & { RENDER_MASK: number };
    const StockGameObject = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/GameObject.js'),
      (id) => {
        if (id === '../utils/Class') return realPhaserClass;
        if (id === 'eventemitter3') return TinyEmitter;
        if (id === './events') return goEventsBarrel;
        if (id === '../scene/events') return sceneEventsBarrel;
        if (id === './components/ToJSON') return () => ({});
        if (id === '../data/DataManager') return function () {};
        throw new Error(`Unexpected StockGameObject require: ${id}`);
      },
    ) as (new (scene: unknown, type: string) => Record<string, unknown>) & { RENDER_MASK: number };

    expect(SlimGameObject.RENDER_MASK).toBe(15);
    expect(SlimGameObject.RENDER_MASK).toBe(StockGameObject.RENDER_MASK);

    const makeGoScene = () => {
      const displayItems: unknown[] = [];
      const updateRemoved: unknown[] = [];
      const sceneEventLog: string[] = [];
      let depthSorts = 0;
      let inputCleared = 0;
      const dlEvents = new TinyEmitter();
      dlEvents.on(sceneEventsBarrel.REMOVED_FROM_SCENE, () => sceneEventLog.push('scene-removed'));
      const displayList = {
        active: true,
        list: displayItems,
        events: dlEvents,
        willRender: (cam: { allowList?: boolean }) => cam.allowList !== false,
        exists: (o: unknown) => displayItems.includes(o),
        remove: (o: unknown) => {
          const idx = displayItems.indexOf(o);
          if (idx !== -1) displayItems.splice(idx, 1);
        },
        queueDepthSort: () => {
          depthSorts += 1;
        },
      };
      return {
        displayItems,
        updateRemoved,
        sceneEventLog,
        getDepthSorts: () => depthSorts,
        getInputCleared: () => inputCleared,
        scene: {
          sys: {
            displayList,
            updateList: {
              remove: (o: unknown) => updateRemoved.push(o),
            },
            input: {
              clear: (o: { input?: unknown }) => {
                if (o && o.input) {
                  inputCleared += 1;
                }
              },
            },
            queueDepthSort: () => {
              depthSorts += 1;
            },
          },
        },
      };
    };

    const slimGoEnv = makeGoScene();
    const stockGoEnv = makeGoScene();
    const slimGo = new SlimGameObject(slimGoEnv.scene, 'Graphics');
    const stockGo = new StockGameObject(stockGoEnv.scene, 'Graphics');
    for (const k of [
      'type',
      'state',
      'parentContainer',
      'name',
      'active',
      'tabIndex',
      'data',
      'renderFlags',
      'cameraFilter',
      'input',
      'body',
      'ignoreDestroy',
      'displayList',
    ]) {
      expect(slimGo[k], `GameObject.${k}`).toEqual(stockGo[k]);
    }
    expect(slimGoEnv.getDepthSorts()).toBe(1);
    expect(stockGoEnv.getDepthSorts()).toBe(1);

    // willRender & getDisplayList parity across cameraFilter, renderFlags, displayList, and parentContainer
    const cam1 = { id: 1, allowList: true };
    const cam2 = { id: 2, allowList: false };
    slimGo.displayList = slimGoEnv.scene.sys.displayList;
    stockGo.displayList = stockGoEnv.scene.sys.displayList;
    slimGoEnv.displayItems.push(slimGo);
    stockGoEnv.displayItems.push(stockGo);
    expect((slimGo.getDisplayList as () => unknown)()).toBe(slimGoEnv.displayItems);
    expect((slimGo.willRender as (c: unknown) => boolean)(cam1)).toBe((stockGo.willRender as (c: unknown) => boolean)(cam1));
    expect((slimGo.willRender as (c: unknown) => boolean)(cam2)).toBe((stockGo.willRender as (c: unknown) => boolean)(cam2));
    slimGo.cameraFilter = 1;
    stockGo.cameraFilter = 1;
    expect((slimGo.willRender as (c: unknown) => boolean)(cam1)).toBe(false);
    expect((stockGo.willRender as (c: unknown) => boolean)(cam1)).toBe(false);
    slimGo.cameraFilter = 0;
    slimGo.renderFlags = 11;
    expect((slimGo.willRender as (c: unknown) => boolean)(cam1)).toBe(false);
    const fakeContainerList = ['child'];
    slimGo.parentContainer = { list: fakeContainerList };
    expect((slimGo.getDisplayList as () => unknown)()).toBe(fakeContainerList);
    slimGo.parentContainer = null;

    // destroy() respects ignoreDestroy, runs preDestroy BEFORE DESTROY event, cleans postPipelines/lists/subsystems, and is idempotent
    const slimLifecycle: string[] = [];
    const stockLifecycle: string[] = [];
    for (const [go, log] of [
      [slimGo, slimLifecycle],
      [stockGo, stockLifecycle],
    ] as const) {
      go.preDestroy = () => log.push('preDestroy');
      go.preUpdate = () => undefined;
      go.postPipelines = [{}];
      go.resetPostPipeline = (d: boolean) => log.push(`resetPost:${d}`);
      go.input = {};
      go.data = { destroy: () => log.push('data.destroy') };
      go.body = { destroy: () => log.push('body.destroy') };
      go.preFX = { destroy: () => log.push('preFX.destroy') };
      go.postFX = { destroy: () => log.push('postFX.destroy') };
      (go.on as (e: string, cb: (o: unknown, f: boolean) => void) => void)(goEventsBarrel.DESTROY, (_o, f) =>
        log.push(`emit.destroy:${f}`),
      );
      go.ignoreDestroy = true;
      (go.destroy as (f?: boolean) => void)(true);
      expect(go.scene).toBeTruthy();
      go.ignoreDestroy = false;
      (go.destroy as (f?: boolean) => void)(true);
      // Double destroy is a no-op
      (go.destroy as (f?: boolean) => void)(false);
    }
    expect(slimLifecycle).toEqual(stockLifecycle);
    expect(slimLifecycle).toEqual([
      'preDestroy',
      'emit.destroy:true',
      'resetPost:true',
      'data.destroy',
      'body.destroy',
      'preFX.destroy',
      'postFX.destroy',
    ]);
    expect(slimGoEnv.displayItems.length).toBe(0);
    expect(slimGoEnv.updateRemoved).toEqual([slimGo]);
    expect(slimGoEnv.getInputCleared()).toBe(1);
    expect(slimGoEnv.sceneEventLog).toEqual(['scene-removed']);
    expect(slimGo.scene).toBeUndefined();
    expect(slimGo.active).toBe(false);
    expect(slimGo.visible).toBe(false);
    // Null-safe post-destroy removeFromDisplayList / removeFromUpdateList
    expect(() => (slimGo.removeFromDisplayList as () => unknown)()).not.toThrow();
    expect(() => (slimGo.removeFromUpdateList as () => unknown)()).not.toThrow();

    // [Audit R130 #4] Real Phaser Class({ Extends: GameObject }) subclass parity: addedToScene/removedFromScene hooks, standalone pre-destroy removeFromDisplayList(), and live destroy(false)
    const makeGoSubclass = (BaseCtor: unknown, hookLog: string[]) =>
      (
        realPhaserClass as unknown as (
          def: Record<string, unknown>,
        ) => new (scene: unknown, type: string) => Record<string, unknown>
      )({
        Extends: BaseCtor,
        initialize: function SubGameObject(this: Record<string, unknown>, scene: unknown, type: string) {
          (BaseCtor as { call: (ctx: unknown, s: unknown, t: string) => void }).call(this, scene, type);
        },
        addedToScene: function () {
          hookLog.push('addedToScene');
        },
        removedFromScene: function () {
          hookLog.push('removedFromScene');
        },
      });
    const slimSubLog: string[] = [];
    const stockSubLog: string[] = [];
    const slimSubEnv = makeGoScene();
    const stockSubEnv = makeGoScene();
    const SubSlimGo = makeGoSubclass(SlimGameObject, slimSubLog);
    const SubStockGo = makeGoSubclass(StockGameObject, stockSubLog);
    const slimSub = new SubSlimGo(slimSubEnv.scene, 'Image');
    const stockSub = new SubStockGo(stockSubEnv.scene, 'Image');
    expect(slimSub instanceof SlimGameObject).toBe(true);
    expect(stockSub instanceof StockGameObject).toBe(true);
    for (const [sub, env, log] of [
      [slimSub, slimSubEnv, slimSubLog],
      [stockSub, stockSubEnv, stockSubLog],
    ] as const) {
      sub.displayList = env.scene.sys.displayList;
      env.displayItems.push(sub);
      (sub.emit as (e: string, o: unknown, s: unknown) => void)(goEventsBarrel.ADDED_TO_SCENE, sub, env.scene);
      const ret = (sub.removeFromDisplayList as () => unknown)();
      expect(ret).toBe(sub);
      expect(sub.displayList).toBeNull();
      expect(env.displayItems).toHaveLength(0);
      (sub.on as (e: string, cb: (o: unknown, f: boolean) => void) => void)(goEventsBarrel.DESTROY, (_o, f) =>
        log.push(`emit.destroy:${f}`),
      );
      (sub.destroy as (f?: boolean) => void)(false);
    }
    expect(slimSubLog).toEqual(stockSubLog);
    expect(slimSubLog).toEqual(['addedToScene', 'removedFromScene', 'emit.destroy:false']);
    expect(slimSubEnv.sceneEventLog).toEqual(stockSubEnv.sceneEventLog);
    expect(slimSubEnv.getDepthSorts()).toBe(stockSubEnv.getDepthSorts());

    // [Audit R163-4] Re-entrant destroy() inside Events.DESTROY / preDestroy() MUST NOT recurse infinitely,
    // and throwing Events.DESTROY / preDestroy() MUST still finish full finally teardown (no half-destroyed object left on displayList)
    {
      // 1. Re-entrant destroy() inside Events.DESTROY
      const reGoEnv = makeGoScene();
      const reGo = new SlimGameObject(reGoEnv.scene, 'Graphics');
      reGo.displayList = reGoEnv.scene.sys.displayList;
      reGoEnv.displayItems.push(reGo);
      let rePreCalls = 0;
      let reEmitCalls = 0;
      reGo.preDestroy = () => {
        rePreCalls += 1;
      };
      (reGo.on as (e: string, cb: () => void) => void)(goEventsBarrel.DESTROY, () => {
        reEmitCalls += 1;
        (reGo.destroy as () => void)();
      });
      expect(() => (reGo.destroy as () => void)()).not.toThrow();
      expect([rePreCalls, reEmitCalls]).toEqual([1, 1]);
      expect(reGoEnv.displayItems).toHaveLength(0);
      expect(reGo.scene).toBeUndefined();
      expect(reGo.active).toBe(false);
      expect(reGo.visible).toBe(false);
      expect(reGo._destroying).toBe(false);

      // 2. Re-entrant destroy() inside preDestroy()
      const rePreEnv = makeGoScene();
      const rePreGo = new SlimGameObject(rePreEnv.scene, 'Image');
      rePreGo.displayList = rePreEnv.scene.sys.displayList;
      rePreEnv.displayItems.push(rePreGo);
      let preOnlyCalls = 0;
      let preOnlyEmits = 0;
      rePreGo.preDestroy = () => {
        preOnlyCalls += 1;
        (rePreGo.destroy as () => void)();
      };
      (rePreGo.on as (e: string, cb: () => void) => void)(goEventsBarrel.DESTROY, () => {
        preOnlyEmits += 1;
      });
      expect(() => (rePreGo.destroy as () => void)()).not.toThrow();
      expect([preOnlyCalls, preOnlyEmits]).toEqual([1, 1]);
      expect(rePreEnv.displayItems).toHaveLength(0);
      expect(rePreGo.scene).toBeUndefined();
      expect(rePreGo._destroying).toBe(false);

      // 3. Throwing DESTROY listener MUST still execute full teardown in finally
      const throwGoEnv = makeGoScene();
      const throwGo = new SlimGameObject(throwGoEnv.scene, 'Text');
      throwGo.displayList = throwGoEnv.scene.sys.displayList;
      throwGoEnv.displayItems.push(throwGo);
      const throwTeardownLog: string[] = [];
      throwGo.preUpdate = () => undefined;
      throwGo.postPipelines = [{}];
      throwGo.resetPostPipeline = (d: boolean) => throwTeardownLog.push(`resetPost:${d}`);
      throwGo.input = {};
      throwGo.data = { destroy: () => throwTeardownLog.push('data') };
      throwGo.body = { destroy: () => throwTeardownLog.push('body') };
      throwGo.preFX = { destroy: () => throwTeardownLog.push('preFX') };
      throwGo.postFX = { destroy: () => throwTeardownLog.push('postFX') };
      (throwGo.on as (e: string, cb: () => void) => void)(goEventsBarrel.DESTROY, () => {
        throw new Error('go-destroy-listener-boom');
      });
      expect(() => (throwGo.destroy as () => void)()).toThrow('go-destroy-listener-boom');
      expect(throwGoEnv.displayItems).toHaveLength(0);
      expect(throwGoEnv.updateRemoved).toEqual([throwGo]);
      expect(throwGoEnv.getInputCleared()).toBe(1);
      expect(throwTeardownLog).toEqual(['resetPost:true', 'data', 'body', 'preFX', 'postFX']);
      expect((throwGo.listeners as Map<string, unknown[]>).get(goEventsBarrel.DESTROY)?.length ?? 0).toBe(0);
      expect(throwGo.scene).toBeUndefined();
      expect(throwGo.parentContainer).toBeUndefined();
      expect(throwGo.active).toBe(false);
      expect(throwGo.visible).toBe(false);
      expect(throwGo._destroying).toBe(false);
      // Subsequent destroy() is a safe no-op
      expect(() => (throwGo.destroy as () => void)()).not.toThrow();

      // 4. [R170-E #1] Throwing inside REMOVED_FROM_SCENE & data.destroy() MUST isolate every teardown step,
      // clear updateList/input/body/preFX/postFX/active/visible/scene/_destroying, and preserve earlier DESTROY error
      const isoGoEnv = makeGoScene();
      const isoGo = new SlimGameObject(isoGoEnv.scene, 'Graphics');
      isoGo.displayList = isoGoEnv.scene.sys.displayList;
      isoGoEnv.displayItems.push(isoGo);
      const isoLog: string[] = [];
      isoGo.preUpdate = () => undefined;
      isoGo.postPipelines = [{}];
      isoGo.resetPostPipeline = (d: boolean) => isoLog.push(`resetPost:${d}`);
      isoGo.input = {};
      isoGo.data = {
        destroy: () => {
          isoLog.push('data-boom');
          throw new Error('go-data-destroy-boom');
        },
      };
      isoGo.body = { destroy: () => isoLog.push('body') };
      isoGo.preFX = { destroy: () => isoLog.push('preFX') };
      isoGo.postFX = { destroy: () => isoLog.push('postFX') };
      const origSceneEmit = isoGoEnv.scene.sys.displayList.events.emit;
      isoGoEnv.scene.sys.displayList.events.emit = (ev: string, ...args: unknown[]) => {
        if (ev === 'removedfromscene') {
          isoLog.push('removed-boom');
          throw new Error('go-removed-from-scene-boom');
        }
        return origSceneEmit(ev, ...args);
      };
      // Case 4a: standalone teardown throw (no DESTROY listener throw) -> throws first teardown error, completes ALL remaining steps
      expect(() => (isoGo.destroy as () => void)()).toThrow('go-removed-from-scene-boom');
      expect(isoGoEnv.displayItems).toHaveLength(0);
      expect(isoGoEnv.updateRemoved).toEqual([isoGo]);
      expect(isoGoEnv.getInputCleared()).toBe(1);
      expect(isoLog).toEqual(['resetPost:true', 'removed-boom', 'data-boom', 'body', 'preFX', 'postFX']);
      expect(isoGo.scene).toBeUndefined();
      expect(isoGo.parentContainer).toBeUndefined();
      expect(isoGo.active).toBe(false);
      expect(isoGo.visible).toBe(false);
      expect(isoGo._destroying).toBe(false);
      expect(isoGo.input).toBeUndefined();
      expect(isoGo.data).toBeUndefined();
      expect(isoGo.body).toBeUndefined();
      expect(isoGo.preFX).toBeUndefined();
      expect(isoGo.postFX).toBeUndefined();

      // Case 4b: DESTROY listener throws err1 AND data.destroy() throws err2 -> MUST preserve err1 (no masking!) while finishing all cleanup
      const maskGoEnv = makeGoScene();
      const maskGo = new SlimGameObject(maskGoEnv.scene, 'Image');
      maskGo.displayList = maskGoEnv.scene.sys.displayList;
      maskGoEnv.displayItems.push(maskGo);
      const maskLog: string[] = [];
      maskGo.data = {
        destroy: () => {
          maskLog.push('data-err2');
          throw new Error('go-teardown-err2');
        },
      };
      maskGo.postFX = { destroy: () => maskLog.push('postFX') };
      (maskGo.on as (e: string, cb: () => void) => void)(goEventsBarrel.DESTROY, () => {
        throw new Error('go-destroy-err1');
      });
      expect(() => (maskGo.destroy as () => void)()).toThrow('go-destroy-err1');
      expect(maskLog).toEqual(['data-err2', 'postFX']);
      expect(maskGo.scene).toBeUndefined();
      expect(maskGo.active).toBe(false);
      expect(maskGo.visible).toBe(false);
      expect(maskGo._destroying).toBe(false);

      // Case 4c: input.clear(this) throws while reading live go.input -> MUST still clear go.input = undefined and finish teardown
      const inputThrowEnv = makeGoScene();
      let sawLiveInputInClear = false;
      inputThrowEnv.scene.sys.input.clear = (o: { input?: unknown }) => {
        sawLiveInputInClear = Boolean(o && o.input);
        throw new Error('go-input-clear-boom');
      };
      const inputThrowGo = new SlimGameObject(inputThrowEnv.scene, 'Image');
      inputThrowGo.input = { enabled: true };
      let bodyDestroyedAfterInputThrow = false;
      inputThrowGo.body = { destroy: () => { bodyDestroyedAfterInputThrow = true; } };
      expect(() => (inputThrowGo.destroy as () => void)()).toThrow('go-input-clear-boom');
      expect(sawLiveInputInClear).toBe(true);
      expect(inputThrowGo.input).toBeUndefined();
      expect(bodyDestroyedAfterInputThrow).toBe(true);
      expect(inputThrowGo.scene).toBeUndefined();
      expect(inputThrowGo._destroying).toBe(false);
    }

    // All 15 pruned GameObject methods fail loudly
    for (const prunedGoMethod of [
      'setActive',
      'setName',
      'setState',
      'setDataEnabled',
      'setData',
      'incData',
      'toggleData',
      'getData',
      'setInteractive',
      'disableInteractive',
      'removeInteractive',
      'toJSON',
      'getIndexList',
      'addToDisplayList',
      'addToUpdateList',
    ]) {
      expect(() => (slimGo[prunedGoMethod] as () => void)(), `GameObject.${prunedGoMethod}`).toThrow(
        new RegExp(`GameObjects\\.GameObject\\.${prunedGoMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // 22b. Round-4K-4D: phaser-slim-size.cjs differential parity vs stock Structs.Size (using REAL stock Vector2.js!) across all 5 aspect modes, snapping, null/undefined snap hardening, min/max/parent, post-destroy safety & 7 pruned fail-loud methods
    const realSnapFloor = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/snap/SnapFloor.js'), () => {
      throw new Error('Unexpected SnapFloor require');
    });
    const realFuzzyEqual = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/fuzzy/Equal.js'), () => {
      throw new Error('Unexpected fuzzy/Equal require');
    });
    const RealStockVector2 = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/Vector2.js'), (id) => {
      if (id === '../utils/Class') return realPhaserClass;
      if (id === '../math/fuzzy/Equal') return realFuzzyEqual;
      throw new Error(`Unexpected StockVector2 require: ${id}`);
    });
    const SlimSize = runCjsStub(PHASER_SLIM_SIZE, (id) => {
      if (id === 'phaser/src/math/Clamp.js') return realClamp;
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      throw new Error(`Unexpected SlimSize require: ${id}`);
    }) as (new (w?: number, h?: number, mode?: number, parent?: unknown) => Record<string, unknown>) & {
      NONE: number;
      WIDTH_CONTROLS_HEIGHT: number;
      HEIGHT_CONTROLS_WIDTH: number;
      FIT: number;
      ENVELOP: number;
    };
    const StockSize = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/structs/Size.js'), (id) => {
      if (id === '../math/Clamp') return realClamp;
      if (id === '../utils/Class') return realPhaserClass;
      if (id === '../math/snap/SnapFloor') return realSnapFloor;
      if (id === '../math/Vector2') return RealStockVector2;
      throw new Error(`Unexpected StockSize require: ${id}`);
    }) as typeof SlimSize;

    expect([SlimSize.NONE, SlimSize.WIDTH_CONTROLS_HEIGHT, SlimSize.HEIGHT_CONTROLS_WIDTH, SlimSize.FIT, SlimSize.ENVELOP]).toEqual([
      StockSize.NONE,
      StockSize.WIDTH_CONTROLS_HEIGHT,
      StockSize.HEIGHT_CONTROLS_WIDTH,
      StockSize.FIT,
      StockSize.ENVELOP,
    ]);
    const snapshotSize = (s: Record<string, unknown>) => ({
      w: s.width,
      h: s.height,
      ar: s.aspectRatio,
      mode: s.aspectMode,
      minW: s.minWidth,
      minH: s.minHeight,
      maxW: s.maxWidth,
      maxH: s.maxHeight,
      sx: (s.snapTo as { x: number } | null)?.x ?? null,
      sy: (s.snapTo as { y: number } | null)?.y ?? null,
    });
    // Zero-height default & square default
    expect(snapshotSize(new SlimSize())).toEqual(snapshotSize(new StockSize()));
    expect(snapshotSize(new SlimSize(128))).toEqual(snapshotSize(new StockSize(128)));
    expect(snapshotSize(new SlimSize(128, 0))).toEqual(snapshotSize(new StockSize(128, 0)));
    // Exercise ALL 5 modes + parent + min/max + snap (1-arg, 2-arg, 0-arg reset) + clear parent + resize + setAspectRatio + width/height setters
    for (const mode of [SlimSize.NONE, SlimSize.WIDTH_CONTROLS_HEIGHT, SlimSize.HEIGHT_CONTROLS_WIDTH, SlimSize.FIT, SlimSize.ENVELOP]) {
      const parentBox = { width: 800, height: 600 };
      const slimSz = new SlimSize(540, 960, mode, parentBox);
      const stockSz = new StockSize(540, 960, mode, parentBox);
      expect(snapshotSize(slimSz)).toEqual(snapshotSize(stockSz));
      for (const [fn, args] of [
        ['setMin', [100, 120]],
        ['setMax', [1200, 1000]],
        ['setSnap', [16, 8]],
        ['setSize', [700, 500]],
        ['setSnap', [16]],
        ['setSize', [400, 900]],
        ['setSnap', []],
        ['setAspectRatio', [16 / 9]],
        ['setParent', [{ width: 640, height: 480 }]],
        ['resize', [543, 967]],
        ['setParent', [null]],
        ['setAspectMode', [mode]],
        ['constrain', [750, 420, mode === SlimSize.FIT]],
      ] as Array<[string, unknown[]]>) {
        (slimSz[fn] as (...a: unknown[]) => unknown)(...args);
        (stockSz[fn] as (...a: unknown[]) => unknown)(...args);
        expect(snapshotSize(slimSz), `Size mode=${mode} after ${fn}`).toEqual(snapshotSize(stockSz));
      }
      slimSz.width = 512;
      stockSz.width = 512;
      expect(snapshotSize(slimSz)).toEqual(snapshotSize(stockSz));
      slimSz.height = 384;
      stockSz.height = 384;
      expect(snapshotSize(slimSz)).toEqual(snapshotSize(stockSz));
    }
    // [Audit R130 #1] Missing/null snap args (snapTo.set(), snapTo.set(undefined, 8), setSnap(null)) MUST normalize to 0 and NEVER corrupt width/height/aspectRatio to NaN
    const snapSafeSz = new SlimSize(543, 967, SlimSize.NONE);
    const snapPair = snapSafeSz.snapTo as { x: number; y: number; set: (x?: unknown, y?: unknown) => unknown };
    snapPair.set();
    expect(snapPair.x).toBe(0);
    expect(snapPair.y).toBe(0);
    (snapSafeSz.setSize as (w: number, h: number) => unknown)(543, 967);
    expect(snapSafeSz.width).toBe(543);
    expect(snapSafeSz.height).toBe(967);
    expect(Number.isFinite(snapSafeSz.aspectRatio as number)).toBe(true);
    snapPair.set(undefined, 8);
    expect(snapPair.x).toBe(0);
    expect(snapPair.y).toBe(8);
    (snapSafeSz.setSize as (w: number, h: number) => unknown)(543, 967);
    expect(snapSafeSz.width).toBe(543);
    expect(snapSafeSz.height).toBe(960);
    (snapSafeSz.setSnap as (x: unknown, y?: unknown) => unknown)(null);
    expect(snapPair.x).toBe(0);
    expect(snapPair.y).toBe(0);
    expect(snapSafeSz.width).toBe(543);
    expect(snapSafeSz.height).toBe(960);
    expect(Number.isFinite(snapSafeSz.aspectRatio as number)).toBe(true);

    const destroySz = new SlimSize(540, 960, SlimSize.FIT, { width: 1000, height: 1000 });
    (destroySz.destroy as () => void)();
    expect(() => (destroySz.destroy as () => void)()).not.toThrow();
    expect(() => (destroySz.setSnap as (x: number, y: number) => unknown)(8, 8)).not.toThrow();
    expect(() => (destroySz.setSize as (w: number, h: number) => unknown)(400, 600)).not.toThrow();
    expect(() => (destroySz.resize as (w: number, h: number) => unknown)(320, 480)).not.toThrow();
    expect(() => (destroySz.constrain as (w: number, h: number, fit: boolean) => unknown)(500, 300, true)).not.toThrow();
    expect(Number.isFinite(destroySz.width as number)).toBe(true);
    expect(Number.isFinite(destroySz.height as number)).toBe(true);
    expect(destroySz.width).toBe(200);
    expect(destroySz.height).toBe(300);
    for (const prunedSizeMethod of ['fitTo', 'envelop', 'setWidth', 'setHeight', 'toString', 'setCSS', 'copy']) {
      expect(() => (destroySz[prunedSizeMethod] as () => void)(), `Size.${prunedSizeMethod}`).toThrow(
        new RegExp(`Structs\\.Size\\.${prunedSizeMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }

    // 22c. Round-4K-4D: phaser-slim-transform-matrix.cjs differential parity vs stock TransformMatrix.js + setters + in-place/self-alias multiply + negative rotation + exact ctxOps + idempotent destroy + 12 pruned fail-loud members
    const SlimTransformMatrix = runCjsStub(PHASER_SLIM_TRANSFORM_MATRIX, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realPhaserClass;
      throw new Error(`Unexpected SlimTransformMatrix require: ${id}`);
    }) as new (a?: number, b?: number, c?: number, d?: number, tx?: number, ty?: number) => Record<string, unknown>;
    const StockTransformMatrix = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/TransformMatrix.js'),
      (id) => {
        if (id === '../../utils/Class') return realPhaserClass;
        if (id === '../../math/const') return { TAU: Math.PI * 2 };
        if (id === '../../math/Vector2') return RealStockVector2;
        throw new Error(`Unexpected StockTransformMatrix require: ${id}`);
      },
    ) as typeof SlimTransformMatrix;

    const slimM1 = new SlimTransformMatrix();
    const stockM1 = new StockTransformMatrix();
    expect('decomposedMatrix' in slimM1).toBe(false);
    expect(Array.from(slimM1.matrix as Float32Array)).toEqual(Array.from(stockM1.matrix as Float32Array));
    const slimM2 = new SlimTransformMatrix(2, 0.25, -0.5, 1.5, 10, -20);
    const stockM2 = new StockTransformMatrix(2, 0.25, -0.5, 1.5, 10, -20);
    for (const acc of ['a', 'b', 'c', 'd', 'e', 'f', 'tx', 'ty', 'scaleX', 'scaleY', 'rotation'] as const) {
      expect(slimM2[acc], `TransformMatrix.${acc}`).toBe(stockM2[acc]);
    }
    // [Audit R130 #4] Negative rotation sign-flip branch (c > 0, a > 0 => Math.atan(-c / a) < 0) + all 8 property setters (a..f, tx, ty)
    const slimNegRot = new SlimTransformMatrix(0.8, -0.6, 0.6, 0.8, 0, 0);
    const stockNegRot = new StockTransformMatrix(0.8, -0.6, 0.6, 0.8, 0, 0);
    expect(slimNegRot.rotation as number).toBeLessThan(0);
    expect(slimNegRot.rotation).toBe(stockNegRot.rotation);
    for (const [prop, val] of [
      ['a', 1.25],
      ['b', -0.5],
      ['c', 0.75],
      ['d', 2.5],
      ['e', 11],
      ['f', -13],
      ['tx', 27],
      ['ty', -31],
    ] as const) {
      slimNegRot[prop] = val;
      stockNegRot[prop] = val;
      expect(slimNegRot[prop], `TransformMatrix.${prop}`).toBe(stockNegRot[prop]);
      expect(Array.from(slimNegRot.matrix as Float32Array), `TransformMatrix matrix after ${prop}=${val}`).toEqual(
        Array.from(stockNegRot.matrix as Float32Array),
      );
    }

    (slimM1.applyITRS as (...a: number[]) => unknown)(120.3, -45.7, 0.65, 1.4, -0.85);
    (stockM1.applyITRS as (...a: number[]) => unknown)(120.3, -45.7, 0.65, 1.4, -0.85);
    (slimM1.translate as (x: number, y: number) => unknown)(-12, 34);
    (stockM1.translate as (x: number, y: number) => unknown)(-12, 34);
    (slimM1.scale as (x: number, y: number) => unknown)(1.25, 0.75);
    (stockM1.scale as (x: number, y: number) => unknown)(1.25, 0.75);
    expect(Array.from(slimM1.matrix as Float32Array)).toEqual(Array.from(stockM1.matrix as Float32Array));
    // multiply(rhs, out) MUST return out.matrix Float32Array; in-place multiply(rhs) & self-aliasing m.multiply(m) MUST match stock verbatim
    const slimOut = new SlimTransformMatrix();
    const stockOut = new StockTransformMatrix();
    const slimMulRet = (slimM1.multiply as (r: unknown, o: unknown) => Float32Array)(slimM2, slimOut);
    const stockMulRet = (stockM1.multiply as (r: unknown, o: unknown) => Float32Array)(stockM2, stockOut);
    expect(slimMulRet).toBe(slimOut.matrix);
    expect(Array.from(slimMulRet)).toEqual(Array.from(stockMulRet));
    const slimInPlace = new SlimTransformMatrix(2, 0.25, -0.5, 1.5, 10, -20);
    const stockInPlace = new StockTransformMatrix(2, 0.25, -0.5, 1.5, 10, -20);
    expect((slimInPlace.multiply as (r: unknown) => unknown)(slimM1)).toBe(slimInPlace.matrix);
    (stockInPlace.multiply as (r: unknown) => unknown)(stockM1);
    expect(Array.from(slimInPlace.matrix as Float32Array)).toEqual(Array.from(stockInPlace.matrix as Float32Array));
    expect((slimInPlace.multiply as (r: unknown) => unknown)(slimInPlace)).toBe(slimInPlace.matrix);
    (stockInPlace.multiply as (r: unknown) => unknown)(stockInPlace);
    expect(Array.from(slimInPlace.matrix as Float32Array)).toEqual(Array.from(stockInPlace.matrix as Float32Array));
    // multiplyWithOffset, copyFrom, setTransform, getX/getY, setQuad (roundPixels=false & true & custom out), exact copyToContext/setToContext parity
    (slimOut.multiplyWithOffset as (s: unknown, ox: number, oy: number) => unknown)(slimM2, -15, 22);
    (stockOut.multiplyWithOffset as (s: unknown, ox: number, oy: number) => unknown)(stockM2, -15, 22);
    expect(Array.from(slimOut.matrix as Float32Array)).toEqual(Array.from(stockOut.matrix as Float32Array));
    expect((slimOut.getX as (x: number, y: number) => number)(17, -9)).toBe((stockOut.getX as (x: number, y: number) => number)(17, -9));
    expect((slimOut.getY as (x: number, y: number) => number)(17, -9)).toBe((stockOut.getY as (x: number, y: number) => number)(17, -9));
    expect(Array.from((slimOut.setQuad as (...a: unknown[]) => Float32Array)(-10, -20, 40, 60, false))).toEqual(
      Array.from((stockOut.setQuad as (...a: unknown[]) => Float32Array)(-10, -20, 40, 60, false)),
    );
    const customQuad = new Float32Array(8);
    expect(Array.from((slimOut.setQuad as (...a: unknown[]) => Float32Array)(-10, -20, 40, 60, true, customQuad))).toEqual(
      Array.from((stockOut.setQuad as (...a: unknown[]) => Float32Array)(-10, -20, 40, 60, true, new Float32Array(8))),
    );
    const slimCtxOps: string[] = [];
    const stockCtxOps: string[] = [];
    const makeFakeMatCtx = (log: string[]) => ({
      transform: (...a: number[]) => log.push(`t:${a.join(',')}`),
      setTransform: (...a: number[]) => log.push(`s:${a.join(',')}`),
    });
    const slimMatCtx = makeFakeMatCtx(slimCtxOps);
    const stockMatCtx = makeFakeMatCtx(stockCtxOps);
    expect((slimOut.copyToContext as (c: unknown) => unknown)(slimMatCtx)).toBe(slimMatCtx);
    expect((slimOut.setToContext as (c: unknown) => unknown)(slimMatCtx)).toBe(slimMatCtx);
    expect((stockOut.copyToContext as (c: unknown) => unknown)(stockMatCtx)).toBe(stockMatCtx);
    expect((stockOut.setToContext as (c: unknown) => unknown)(stockMatCtx)).toBe(stockMatCtx);
    expect(slimCtxOps).toEqual(stockCtxOps);
    expect(slimCtxOps).toHaveLength(2);
    (slimM1.copyFrom as (s: unknown) => unknown)(slimOut);
    expect(Array.from(slimM1.matrix as Float32Array)).toEqual(Array.from(slimOut.matrix as Float32Array));
    (slimM1.setTransform as (...a: number[]) => unknown)(1, 2, 3, 4, 5, 6);
    expect(Array.from(slimM1.matrix as Float32Array).slice(0, 6)).toEqual([1, 2, 3, 4, 5, 6]);
    (slimM1.loadIdentity as () => unknown)();
    expect(Array.from(slimM1.matrix as Float32Array).slice(0, 6)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(() => slimM1.rotationNormalized).toThrow(
      /GameObjects\.Components\.TransformMatrix\.rotationNormalized[\s\S]*ASHTIDE_PHASER_MODE=full/,
    );
    for (const prunedMatMethod of [
      'rotate',
      'transform',
      'transformPoint',
      'invert',
      'copyFromArray',
      'copyToArray',
      'decomposeMatrix',
      'applyInverse',
      'getXRound',
      'getYRound',
      'getCSSMatrix',
    ]) {
      expect(() => (slimM1[prunedMatMethod] as () => void)(), `TransformMatrix.${prunedMatMethod}`).toThrow(
        new RegExp(`GameObjects\\.Components\\.TransformMatrix\\.${prunedMatMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
    (slimM1.destroy as () => void)();
    expect(slimM1.matrix).toBeNull();
    expect(slimM1.quad).toBeNull();
    expect(() => (slimM1.destroy as () => void)()).not.toThrow();

    // 22d. Round-4K-4D: phaser-slim-transform.cjs differential mixin parity vs stock Transform.js + renderFlags bit 4 (scaleX=0 & scaleY=0) + default args + asymmetric scale + angle/rotation wrap + 12 pruned fail-loud methods
    const realTfMathConst = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/const.js'), () => {
      throw new Error('Unexpected math/const require');
    });
    const realTfWrap = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/Wrap.js'), () => {
      throw new Error('Unexpected math/Wrap require');
    });
    const realWrapAngle = runCjsStub(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/angle/Wrap.js'), (id) => {
      if (id === '../Wrap') return realTfWrap;
      throw new Error(`Unexpected angle/Wrap require: ${id}`);
    });
    const realWrapAngleDegrees = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/angle/WrapDegrees.js'),
      (id) => {
        if (id === '../Wrap') return realTfWrap;
        throw new Error(`Unexpected angle/WrapDegrees require: ${id}`);
      },
    );
    const SlimTransformMixin = runCjsStub(PHASER_SLIM_TRANSFORM, (id) => {
      if (id === 'phaser/src/math/const.js') return realTfMathConst;
      if (id === 'phaser/src/math/angle/Wrap.js') return realWrapAngle;
      if (id === 'phaser/src/math/angle/WrapDegrees.js') return realWrapAngleDegrees;
      throw new Error(`Unexpected SlimTransform require: ${id}`);
    }) as Record<string, unknown>;
    const StockTransformMixin = runCjsStub(
      resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Transform.js'),
      (id) => {
        if (id === '../../math/const') return realTfMathConst;
        if (id === './TransformMatrix') return StockTransformMatrix;
        if (id === '../../math/TransformXY') return () => ({ x: 0, y: 0 });
        if (id === '../../math/angle/Wrap') return realWrapAngle;
        if (id === '../../math/angle/WrapDegrees') return realWrapAngleDegrees;
        if (id === '../../math/Vector2') return RealStockVector2;
        throw new Error(`Unexpected StockTransform require: ${id}`);
      },
    ) as Record<string, unknown>;

    const makeTransformHost = (mixin: Record<string, unknown>) => {
      const HostCtor = (
        realPhaserClass as unknown as (def: Record<string, unknown>) => new () => Record<string, unknown>
      )({
        Mixins: [mixin],
        initialize: function (this: Record<string, unknown>) {
          this.renderFlags = 15;
        },
      });
      return new HostCtor();
    };
    const slimTf = makeTransformHost(SlimTransformMixin);
    const stockTf = makeTransformHost(StockTransformMixin);
    const snapTf = (o: Record<string, unknown>) => ({
      has: o.hasTransformComponent,
      x: o.x,
      y: o.y,
      z: o.z,
      w: o.w,
      scale: o.scale,
      scaleX: o.scaleX,
      scaleY: o.scaleY,
      rotation: o.rotation,
      angle: o.angle,
      flags: o.renderFlags,
    });
    expect(snapTf(slimTf)).toEqual(snapTf(stockTf));
    // Exercise setPosition / setScale (default-arg & 2-arg) / setRotation / symmetric scaleX=0 & scaleY=0 renderFlags bit-4 / asymmetric scale getter / angle wrap
    for (const step of [
      (o: Record<string, unknown>) => (o.setPosition as (x?: number, y?: number, z?: number, w?: number) => unknown)(12),
      (o: Record<string, unknown>) => (o.setPosition as (x?: number, y?: number, z?: number, w?: number) => unknown)(10, 20, 3, 4),
      (o: Record<string, unknown>) => (o.setPosition as () => unknown)(),
      (o: Record<string, unknown>) => (o.setScale as () => unknown)(),
      (o: Record<string, unknown>) => (o.setScale as (x?: number, y?: number) => unknown)(0, 2),
      (o: Record<string, unknown>) => {
        o.scaleY = 3; // scaleX is STILL 0, so renderFlags bit 4 MUST stay cleared!
      },
      (o: Record<string, unknown>) => {
        o.scaleX = -1.5; // now both non-zero, bit 4 MUST restore!
      },
      (o: Record<string, unknown>) => (o.setScale as (x?: number, y?: number) => unknown)(2, 0),
      (o: Record<string, unknown>) => {
        o.scaleX = 3; // scaleY is STILL 0, so renderFlags bit 4 MUST stay cleared!
      },
      (o: Record<string, unknown>) => {
        o.scaleY = 2; // now both non-zero (3, 2) -> bit 4 restores & asymmetric scale === (3 + 2) / 2 === 2.5!
      },
      (o: Record<string, unknown>) => {
        o.scale = 0;
      },
      (o: Record<string, unknown>) => {
        o.scale = 2.5;
      },
      (o: Record<string, unknown>) => (o.setRotation as (r?: number) => unknown)(Math.PI * 3.5),
      (o: Record<string, unknown>) => {
        o.angle = -270;
      },
      (o: Record<string, unknown>) => {
        o.angle = 540;
      },
      (o: Record<string, unknown>) => (o.setRotation as () => unknown)(),
    ]) {
      step(slimTf);
      step(stockTf);
      expect(snapTf(slimTf)).toEqual(snapTf(stockTf));
    }
    for (const prunedTfMethod of [
      'copyPosition',
      'setRandomPosition',
      'setAngle',
      'setX',
      'setY',
      'setZ',
      'setW',
      'getLocalTransformMatrix',
      'getWorldTransformMatrix',
      'getLocalPoint',
      'getWorldPoint',
      'getParentRotation',
    ]) {
      expect(() => (slimTf[prunedTfMethod] as () => void)(), `Transform.${prunedTfMethod}`).toThrow(
        new RegExp(`GameObjects\\.Components\\.Transform\\.${prunedTfMethod}[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
  });

  it('minifies classic inline <script> blocks in built HTML safely without corrupting comments, non-JS scripts, or HTML5 script closers', () => {
    const sampleHtml = [
      '<!doctype html><html><head>',
      '<!-- <script>const commentedOut = 1 + 2;</script> -->',
      '<!--><script type="application/json">{"keep":   "whitespace"}</script>',
      '<script type="importmap">{"imports": {"a": "./a.js"}}</script>',
      '<script type="module">const keepModuleWhitespace = 123;</script>',
      '<script src="./assets/index.js">const unusedFallback = 1;</script>',
      '<style>/* <script>const insideStyle = 1;</script> */ body{margin:0}</style>',
      '<title><script>const insideTitle = 1;</script></title>',
      '</head><body>',
      '<textarea><script>const insideTextarea = 1;</script></textarea>',
      '<script>',
      '  (function () {',
      '    var firstValue = 10;',
      '    var secondValue = 20;',
      '    window.__BOOT_SUM__ = firstValue + secondValue;',
      '  })();',
      '</script>',
      '<script type="text/javascript">',
      '  var greetingMessage = "hello";',
      '  window.__BOOT_MSG__ = greetingMessage;',
      '</script>',
      '<script type="text&#47;javascript">',
      '  var decodedTypeVal = 20 + 22;',
      '  window.__BOOT_DECODED_TYPE__ = decodedTypeVal;',
      '</script>',
      '<script type="text/javascript; template=1">{{not-js-data-block}}</script>',
      '<script type="text/javascript; charset=utf-8">{{not-js-param-block}}</script>',
      '<script type="&#160;">{{not-js-nbsp-block}}</script>',
      '<script type="&#11;text/javascript">{{not-js-vt-block}}</script>',
      '<script type=" ">{{not-js-ascii-ws-block}}</script>',
      '<script language="glsl">void main() { gl_FragColor = vec4(1.0); }</script>',
      '<script language="vbscript">Dim x : x = 1</script>',
      '<script language="text/javascript">{{not-js-lang-mime}}</script>',
      '<script language="  javascript">{{not-js-lang-leading-ws}}</script>',
      '<script language="javascript  ">',
      '  var langOkVal = 5 + 6;',
      '  window.__BOOT_LANG_OK__ = langOkVal;',
      '</script>',
      '<script type="" language="glsl">',
      '  var emptyTypeWinsVal = 7 + 8;',
      '  window.__BOOT_EMPTY_TYPE_WINS__ = emptyTypeWinsVal;',
      '</script>',
      '<script language="">',
      '  var emptyLangVal = 9 + 1;',
      '  window.__BOOT_EMPTY_LANG__ = emptyLangVal;',
      '</script>',
      '<select><svg><script>',
      '  var selectScriptVal = 1 + 2;',
      '  window.__BOOT_SELECT_SCRIPT__ = selectScriptVal;',
      '</script></svg></select>',
      '<a><svg><foreignObject><a></a></foreignObject></svg><svg><g></a><script>var keepAfterEvictedA = 1 + 2;</script></svg>',
      '</body></html>',
    ].join('\n');

    const minified = minifyInlineClassicScriptsInHtml(sampleHtml);
    expect(minified.length).toBeLessThan(sampleHtml.length);
    // Non-JS, external, module, commented, and raw-text blocks MUST remain untouched
    expect(minified).toContain('<!-- <script>const commentedOut = 1 + 2;</script> -->');
    expect(minified).toContain('<script type="application/json">{"keep":   "whitespace"}</script>');
    expect(minified).toContain('<script type="importmap">{"imports": {"a": "./a.js"}}</script>');
    expect(minified).toContain('<script type="module">const keepModuleWhitespace = 123;</script>');
    expect(minified).toContain('<script src="./assets/index.js">const unusedFallback = 1;</script>');
    expect(minified).toContain('/* <script>const insideStyle = 1;</script> */');
    expect(minified).toContain('<title><script>const insideTitle = 1;</script></title>');
    expect(minified).toContain('<textarea><script>const insideTextarea = 1;</script></textarea>');
    // [Audit R86 P2 #8] WHATWG §4.12.1.1: MIME parameters make <script type="...; ..."> a non-executable data block
    expect(minified).toContain('<script type="text/javascript; template=1">{{not-js-data-block}}</script>');
    expect(minified).toContain('<script type="text/javascript; charset=utf-8">{{not-js-param-block}}</script>');
    // [Audit R87 P2 #7] WHATWG §4.12.1.1 strips ONLY ASCII whitespace, NOT NBSP (U+00A0) or VT (U+000B)
    expect(minified).toContain('<script type="&#160;">{{not-js-nbsp-block}}</script>');
    expect(minified).toContain('<script type="&#11;text/javascript">{{not-js-vt-block}}</script>');
    // [Audit R88 P2 #7] WHATWG §4.12.1.1: non-empty whitespace-only type=" " is an inert data block
    expect(minified).toContain('<script type=" ">{{not-js-ascii-ws-block}}</script>');
    // [Audit R89 P1 #2] WHATWG §4.12.1.1: non-JS language attributes remain inert and MUST NOT crash OXC
    expect(minified).toContain('<script language="glsl">void main() { gl_FragColor = vec4(1.0); }</script>');
    expect(minified).toContain('<script language="vbscript">Dim x : x = 1</script>');
    expect(minified).toContain('<script language="text/javascript">{{not-js-lang-mime}}</script>');
    expect(minified).toContain('<script language="  javascript">{{not-js-lang-leading-ws}}</script>');
    // [Audit R89 P2 #4] Inner <a> inside <foreignObject> evicts outer <a>; </a> inside <svg><g> stays foreign
    expect(minified).toContain('<script>var keepAfterEvictedA = 1 + 2;</script></svg>');

    // Minified classic scripts (outside comments/raw-text elements) must still execute identically
    const ctx: Record<string, unknown> = {};
    ctx.window = ctx;
    const afterTextarea = minified.slice(minified.indexOf('</textarea>') + '</textarea>'.length);
    const execMatches = [
      ...afterTextarea.matchAll(
        /<script(?:\s+(?:type="(?:text(?:\/|&#47;)javascript|)"|language="(?:javascript  |)"|language="glsl"))*>([\s\S]*?)<\/script>/g,
      ),
    ].filter((m) => !m[0].includes('keepAfterEvictedA') && !m[0].includes('void main'));
    expect(execMatches).toHaveLength(7);
    for (const m of execMatches) {
      expect(m[1]!).not.toContain('\n');
      runInContext(m[1]!, createContext(ctx));
    }
    expect(ctx.__BOOT_SUM__).toBe(30);
    expect(ctx.__BOOT_MSG__).toBe('hello');
    expect(ctx.__BOOT_DECODED_TYPE__).toBe(42);
    expect(ctx.__BOOT_LANG_OK__).toBe(11);
    expect(ctx.__BOOT_EMPTY_TYPE_WINS__).toBe(15);
    expect(ctx.__BOOT_EMPTY_LANG__).toBe(10);
    expect(ctx.__BOOT_SELECT_SCRIPT__).toBe(3);

    // [Audit R55 P1 #1] HTML5 script data escaped / double-escaped states (<!-- <script> ... </script> -->)
    const doubleEscapedCommentHtml = [
      '<script>',
      '  // <!-- <script>',
      '  var firstValue = 10;',
      '  // </script> -->',
      '  var secondValue = 20;',
      '  window.__DOUBLE_ESC__ = firstValue + secondValue;',
      '</script>',
    ].join('\n');
    const minDoubleEsc = minifyInlineClassicScriptsInHtml(doubleEscapedCommentHtml);
    const doubleEscMatch = /^<script>([\s\S]*)<\/script>$/.exec(minDoubleEsc);
    expect(doubleEscMatch).not.toBeNull();
    const doubleEscCtx: Record<string, unknown> = {};
    doubleEscCtx.window = doubleEscCtx;
    runInContext(doubleEscMatch![1]!, createContext(doubleEscCtx));
    expect(doubleEscCtx.__DOUBLE_ESC__).toBe(30);

    const doubleEscapedStringHtml =
      '<script>\n  var tpl = "<!-- <script>alert(1)</script> -->";\n  window.__TPL__ = tpl;\n</script>';
    expect(() => minifyInlineClassicScriptsInHtml(doubleEscapedStringHtml)).not.toThrow();
    expect(minifyInlineClassicScriptsInHtml(doubleEscapedStringHtml)).toBe(doubleEscapedStringHtml);

    // [Audit R55 P1 #2] Non-alpha tag open (<1 ...) and punctuated tag names (<script.foo>, <style.foo>)
    const numericLtHtml = [
      '<p>Ratio <1 and note="x</p>',
      '<script>',
      '  var greetingValue = "hello";',
      '  window.__NUM_LT__ = greetingValue;',
      '</script>',
    ].join('\n');
    const minNumLt = minifyInlineClassicScriptsInHtml(numericLtHtml);
    expect(minNumLt.length).toBeLessThan(numericLtHtml.length);
    const numLtMatch = /<script>([\s\S]*)<\/script>/.exec(minNumLt);
    expect(numLtMatch).not.toBeNull();
    const numLtCtx: Record<string, unknown> = {};
    numLtCtx.window = numLtCtx;
    runInContext(numLtMatch![1]!, createContext(numLtCtx));
    expect(numLtCtx.__NUM_LT__).toBe('hello');

    const dotTagHtml =
      '<script.foo>not { js</script.foo><style.foo>x</style.foo><script>\n  var okVal = 7;\n  window.__DOT_TAG__ = okVal;\n</script>';
    const minDotTag = minifyInlineClassicScriptsInHtml(dotTagHtml);
    expect(minDotTag).toContain('<script.foo>not { js</script.foo><style.foo>x</style.foo>');
    expect(minDotTag.length).toBeLessThan(dotTagHtml.length);

    // [Audit R55 P2 #3] Additional HTML5 RAWTEXT elements (iframe/noembed/noframes/xmp/noscript)
    // and SVG/MathML foreign-content self-closing <title/>/<script/> vs HTML non-void <script/>
    const rawtextAndSvgHtml = [
      '<iframe><script>Fallback { not js</script></iframe>',
      '<noscript><script>Fallback { not js</script></noscript>',
      '<noembed><script>Fallback { not js</script></noembed>',
      '<noframes><script>Fallback { not js</script></noframes>',
      '<xmp><script>Fallback { not js</script></xmp>',
      '<svg viewBox="0 0 16 16"><title/><script href="a.js"/><![CDATA[<script>not { js</script>]]><path d="M0 0h16v16H0z"/></svg>',
      '<script/>',
      '  var afterSvg = 42;',
      '  window.__AFTER_SVG__ = afterSvg;',
      '</script>',
    ].join('\n');
    const minRawSvg = minifyInlineClassicScriptsInHtml(rawtextAndSvgHtml);
    expect(minRawSvg).toContain('<iframe><script>Fallback { not js</script></iframe>');
    expect(minRawSvg).toContain('<svg viewBox="0 0 16 16"><title/><script href="a.js"/><![CDATA[<script>not { js</script>]]><path d="M0 0h16v16H0z"/></svg>');
    expect(minRawSvg.length).toBeLessThan(rawtextAndSvgHtml.length);
    const afterSvgMatch = /<script\/>([\s\S]*)<\/script>$/.exec(minRawSvg);
    expect(afterSvgMatch).not.toBeNull();
    const afterSvgCtx: Record<string, unknown> = {};
    afterSvgCtx.window = afterSvgCtx;
    runInContext(afterSvgMatch![1]!, createContext(afterSvgCtx));
    expect(afterSvgCtx.__AFTER_SVG__).toBe(42);

    // [Audit R152 #5] WHATWG HTML5 §4.12.1.1 step 17: classic inline <script> with both `for` and `event`
    // does NOT execute unless ASCII-trimmed `for` === "window" and `event` === "onload" | "onload()" (case-insensitive)
    const inertForEventHtml =
      '<!doctype html><html><body><script for="legacyWidget" event="onclick">non-js ::: %%%</script></body></html>';
    expect(() => minifyInlineClassicScriptsInHtml(inertForEventHtml)).not.toThrow();
    expect(minifyInlineClassicScriptsInHtml(inertForEventHtml)).toBe(inertForEventHtml);
    const activeForEventHtml = [
      '<!doctype html><html><body>',
      '<script for=" WINDOW " event=" OnLoad() ">',
      '  var fromWindowOnload = 1 + 2;',
      '  window.__FOR_EVENT_OK__ = fromWindowOnload;',
      '</script>',
      '<script for="window" event="onload">',
      '  var fromWindowOnload2 = 3 + 4;',
      '  window.__FOR_EVENT_OK2__ = fromWindowOnload2;',
      '</script>',
      '</body></html>',
    ].join('\n');
    const minForEvent = minifyInlineClassicScriptsInHtml(activeForEventHtml);
    expect(minForEvent.length).toBeLessThan(activeForEventHtml.length);
    expect(minForEvent).toContain('var fromWindowOnload=3;window.__FOR_EVENT_OK__=fromWindowOnload;');
    expect(minForEvent).toContain('var fromWindowOnload2=7;window.__FOR_EVENT_OK2__=fromWindowOnload2;');

    // [Audit R57 P1-2, R58, R59] Foreign-content <svg>/<math> <script> blocks run in HTML5 data state (CDATA/entities active):
    // MUST be preserved untouched (fail-safe: never minify scripts nested under <svg>/<math>, never cross-switch
    // <svg><math> namespaces, honor <mglyph>/<malignmark>, exact non-trimmed annotation-xml encoding, nested <svg><svg>,
    // and stop unmatched </svg> unwinding at HTML integration boundaries), while top-level HTML <script> blocks after
    // closing </svg>/<math> still strictly minify and execute cleanly.
    // Mutation-killing CDATA payloads carry closing tags so reverting any namespace/mglyph/encoding guard breaks CDATA
    // skipping, prematurely unwinds the enclosing <svg>/<math> root, and crashes OXC on the trailing &lt; script.
    const foreignScriptHtml = [
      '<svg viewBox="0 0 16 16">',
      '  <title>Icon Title</title>',
      '  <style>.a { fill: red; }</style>',
      '  <script><![CDATA[ var keepCdata = "</script></svg>"; ]]></script>',
      '  <script>if (a &lt; b) { keepEntity(); }</script>',
      '  <script>if (!(a >= b)) { keepNegation(); }</script>',
      '  <svg><script>if (nestedA &lt; nestedB) { keepNestedSvg(); }</script></svg>',
      '  <math><mi><script><![CDATA[ var x = "</script></mi></math></svg>"; ]]></script></mi></math>',
      '  <script>if (crossA &lt; crossB) { keepSvgMath(); }</script>',
      '  <foreignObject><div></svg></div><script>var keepInsideFo = 3 + 4;</script></foreignObject>',
      '  <script>if (c &lt; d) { afterForeignObject(); }</script>',
      '</svg>',
      '<math>',
      '  <script>if (mathA &lt; mathB) { keepMathScript(); }</script>',
      '  <svg><title><script><![CDATA[ var y = "</script></title></svg></math>"; ]]></script></title></svg>',
      '  <script>if (mA &lt; mB) { keepMathSvg(); }</script>',
      '  <mi><mglyph><script><![CDATA[ var mg = "</script></mglyph></mi></math>"; ]]></script></mglyph></mi>',
      '  <script>if (mgA &lt; mgB) { keepMglyph(); }</script>',
      '  <annotation-xml encoding=" text/html "><script><![CDATA[ var pad = "</script></annotation-xml></math>"; ]]></script></annotation-xml>',
      '  <script>if (padA &lt; padB) { keepPaddedEnc(); }</script>',
      '  <annotation-xml encoding="text/html"><div></math></div><script>var keepAnn = 1 + 2;</script></annotation-xml>',
      '  <script>if (postAnnA &lt; postAnnB) { keepPostAnn(); }</script>',
      '</math>',
      '<script>',
      '  var postForeignScript = 9 + 10;',
      '  window.__POST_FOREIGN__ = postForeignScript;',
      '</script>',
    ].join('\n');
    const minForeignHtml = minifyInlineClassicScriptsInHtml(foreignScriptHtml);
    expect(minForeignHtml).toContain('<script><![CDATA[ var keepCdata = "</script></svg>"; ]]></script>');
    expect(minForeignHtml).toContain('<script>if (a &lt; b) { keepEntity(); }</script>');
    expect(minForeignHtml).toContain('<script>if (!(a >= b)) { keepNegation(); }</script>');
    expect(minForeignHtml).toContain('<script>if (nestedA &lt; nestedB) { keepNestedSvg(); }</script>');
    expect(minForeignHtml).toContain('<script>if (crossA &lt; crossB) { keepSvgMath(); }</script>');
    expect(minForeignHtml).toContain('<script>var keepInsideFo = 3 + 4;</script>');
    expect(minForeignHtml).toContain('<script>if (c &lt; d) { afterForeignObject(); }</script>');
    expect(minForeignHtml).toContain('<script>if (mathA &lt; mathB) { keepMathScript(); }</script>');
    expect(minForeignHtml).toContain('<script>if (mA &lt; mB) { keepMathSvg(); }</script>');
    expect(minForeignHtml).toContain('<script>if (mgA &lt; mgB) { keepMglyph(); }</script>');
    expect(minForeignHtml).toContain('<script>if (padA &lt; padB) { keepPaddedEnc(); }</script>');
    expect(minForeignHtml).toContain('<script>var keepAnn = 1 + 2;</script>');
    expect(minForeignHtml).toContain('<script>if (postAnnA &lt; postAnnB) { keepPostAnn(); }</script>');
    expect(minForeignHtml).not.toContain('a<b');
    expect(minForeignHtml).not.toContain('mA<mB');
    const trailingAfterLastMath = minForeignHtml.slice(minForeignHtml.lastIndexOf('</math>'));
    const postForeignMatch = /^<\/math>\s*<script>([\s\S]*?)<\/script>$/.exec(trailingAfterLastMath);
    expect(postForeignMatch).not.toBeNull();
    // Non-vacuous assertion: trailing top-level HTML <script> MUST actually be minified (not left raw)
    const rawPostForeignBody = '\n  var postForeignScript = 9 + 10;\n  window.__POST_FOREIGN__ = postForeignScript;\n';
    expect(postForeignMatch![1]!).not.toContain('\n');
    expect(postForeignMatch![1]!.length).toBeLessThan(rawPostForeignBody.length);
    const postForeignCtx: Record<string, unknown> = {};
    postForeignCtx.window = postForeignCtx;
    runInContext(postForeignMatch![1]!, createContext(postForeignCtx));
    expect(postForeignCtx.__POST_FOREIGN__).toBe(19);

    // Non-trimmed <annotation-xml encoding=" text/html "> stays foreign (NOT an HTML integration point),
    // so an unclosed <annotation-xml> still lets </math> close <math> and minify trailing HTML <script>
    const paddedEncUnclosedHtml = [
      '<math><annotation-xml encoding=" text/html "></math>',
      '<script>',
      '  var afterPaddedEnc = 1 + 2;',
      '  window.__PAD_ENC__ = afterPaddedEnc;',
      '</script>',
    ].join('\n');
    const minPaddedEncHtml = minifyInlineClassicScriptsInHtml(paddedEncUnclosedHtml);
    const padEncMatch = /<\/math>\s*<script>([\s\S]*?)<\/script>$/.exec(minPaddedEncHtml);
    expect(padEncMatch).not.toBeNull();
    expect(padEncMatch![1]!).not.toContain('\n');
    const padEncCtx: Record<string, unknown> = {};
    padEncCtx.window = padEncCtx;
    runInContext(padEncMatch![1]!, createContext(padEncCtx));
    expect(padEncCtx.__PAD_ENC__).toBe(3);

    // [Audit R64 P1-1] WHATWG HTML5 bogus comments (<?..., <!..., non-alpha </..., non-foreign <![CDATA[...)
    // and <plaintext> MUST NOT mutate visible text or crash OXC, while real <script> after bogus comments still minifies
    for (const verbatimHtml of [
      '<?note <script>var greeting = "a" + "b";</script> ?>',
      '<!bogus <script>hello world</script>>',
      '</1 <script>hello world</script>>',
      '<![CDATA[<script>hello world</script>]]>',
      '<plaintext><script>hello world</script>',
    ]) {
      expect(minifyInlineClassicScriptsInHtml(verbatimHtml)).toBe(verbatimHtml);
    }
    const afterBogusHtml = [
      '<?pi <script>not js</script> ?>',
      '<!bogus <script>not js</script>>',
      '</1 <script>not js</script>>',
      '</>',
      '<script>',
      '  var afterBogus = 4 + 5;',
      '  window.__AFTER_BOGUS__ = afterBogus;',
      '</script>',
    ].join('\n');
    const minAfterBogus = minifyInlineClassicScriptsInHtml(afterBogusHtml);
    expect(minAfterBogus).toContain('<?pi <script>not js</script> ?>');
    expect(minAfterBogus).toContain('<!bogus <script>not js</script>>');
    expect(minAfterBogus).toContain('</1 <script>not js</script>>');
    const afterBogusMatch = /<\/>\s*<script>([\s\S]*?)<\/script>$/.exec(minAfterBogus);
    expect(afterBogusMatch).not.toBeNull();
    expect(afterBogusMatch![1]!).not.toContain('\n');
    const afterBogusCtx: Record<string, unknown> = {};
    afterBogusCtx.window = afterBogusCtx;
    runInContext(afterBogusMatch![1]!, createContext(afterBogusCtx));
    expect(afterBogusCtx.__AFTER_BOGUS__).toBe(9);

    // [Audit R65 P1/P2] <svg><plaintext> must NOT trigger HTML PLAINTEXT state; end-tag bare quotes
    // (</div '>, </script ">) and leading '=' attribute names (<div ==">">) follow HTML5 §13.2.5.32-38;
    // unclosed tags/scripts at EOF remain intact without throwing.
    const svgPlaintextHtml = [
      '<svg><plaintext></svg>',
      '<script>',
      '  var afterSvgPlaintext = 2 + 3;',
      '  window.__AFTER_SVG_PT__ = afterSvgPlaintext;',
      '</script>',
    ].join('\n');
    const minSvgPt = minifyInlineClassicScriptsInHtml(svgPlaintextHtml);
    const svgPtMatch = /<\/svg>\s*<script>([\s\S]*?)<\/script>$/.exec(minSvgPt);
    expect(svgPtMatch).not.toBeNull();
    expect(svgPtMatch![1]!).not.toContain('\n');
    const svgPtCtx: Record<string, unknown> = {};
    svgPtCtx.window = svgPtCtx;
    runInContext(svgPtMatch![1]!, createContext(svgPtCtx));
    expect(svgPtCtx.__AFTER_SVG_PT__).toBe(5);

    const bareQuoteCloseMinifyHtml = [
      '<div></div \'><div =="><script>broken { js</script>">',
      '<script>\n  var firstBare = 1 + 2;\n  window.__BARE1__ = firstBare;\n</script ">',
      '<script>\n  var secondBare = 3 + 4;\n  window.__BARE2__ = secondBare;\n</script>',
    ].join('\n');
    const minBareQuote = minifyInlineClassicScriptsInHtml(bareQuoteCloseMinifyHtml);
    expect(minBareQuote).toContain('<div =="><script>broken { js</script>">');
    const afterEqAttr = minBareQuote.slice(minBareQuote.indexOf('</script>">') + '</script>">'.length);
    const bareBodies = [...afterEqAttr.matchAll(/<script>([\s\S]*?)<\/script(?:\s*")?>/g)].map(
      (m) => m[1]!,
    );
    expect(bareBodies).toHaveLength(2);
    expect(bareBodies[0]).not.toContain('\n');
    expect(bareBodies[1]).not.toContain('\n');
    const bareCtx: Record<string, unknown> = {};
    bareCtx.window = bareCtx;
    runInContext(`${bareBodies[0]};${bareBodies[1]}`, createContext(bareCtx));
    expect(bareCtx.__BARE1__).toBe(3);
    expect(bareCtx.__BARE2__).toBe(7);

    for (const unclosedEofHtml of [
      '<div data-a="1"',
      '</div data-a="1"',
      '<script>\n  var unclosedClose = 1 + 2;\n</script ',
      '<script>\n  var unclosedClose = 1 + 2;\n</script data-a=',
      '<script>\n  var unclosedClose = 1 + 2;\n</script data-a="1',
      '<script>\n  var unclosedClose = 1 + 2;\n</script data-a="1"',
      '<script>\n  var unclosedAtEof = 1 + 2;\n  import("/assets/unclosed-eof.js");',
    ]) {
      expect(minifyInlineClassicScriptsInHtml(unclosedEofHtml)).toBe(unclosedEofHtml);
    }

    // [Audit R73 P1-1 & P2-1] WHATWG HTML5 §13.2.6.5 breakout start tags (<div>, <font color>) exit foreign content
    // (while <font> without color/face/size stays foreign), and <math><mi><mglyph></math> unwinds back to HTML mode
    // while <svg><foreignObject><div><math></svg></div></foreignObject> preserves the outer <svg> barrier.
    const r73ForeignUnwindHtml = [
      '<svg><font><script>if (fA &lt; fB) { keepPlainFont(); }</script></font></svg>',
      '<svg><foreignObject><div><math></svg></div></foreignObject><script>if (barA &lt; barB) { keepBarrier(); }</script></svg>',
      '<math><mi><mglyph></math>',
      '<script>',
      '  var afterMglyphClose = 6 + 7;',
      '  window.__AFTER_MGLYPH__ = afterMglyphClose;',
      '</script>',
    ].join('\n');
    const minR73 = minifyInlineClassicScriptsInHtml(r73ForeignUnwindHtml);
    expect(minR73).toContain('<script>if (fA &lt; fB) { keepPlainFont(); }</script>');
    expect(minR73).toContain('<script>if (barA &lt; barB) { keepBarrier(); }</script>');
    const afterMglyphMatch = /<\/math>\s*<script>([\s\S]*?)<\/script>$/.exec(minR73);
    expect(afterMglyphMatch).not.toBeNull();
    expect(afterMglyphMatch![1]!).not.toContain('\n');
    const mglyphCtx: Record<string, unknown> = {};
    mglyphCtx.window = mglyphCtx;
    runInContext(afterMglyphMatch![1]!, createContext(mglyphCtx));
    expect(mglyphCtx.__AFTER_MGLYPH__).toBe(13);

    const svgBreakoutMinifyHtml = [
      '<svg><div><script>',
      '  var afterSvgDivBreakout = 10 + 11;',
      '  window.__SVG_BREAKOUT__ = afterSvgDivBreakout;',
      '</script></div>',
    ].join('\n');
    const minSvgBreakout = minifyInlineClassicScriptsInHtml(svgBreakoutMinifyHtml);
    const svgBreakoutMatch = /<script>([\s\S]*?)<\/script>/.exec(minSvgBreakout);
    expect(svgBreakoutMatch).not.toBeNull();
    expect(svgBreakoutMatch![1]!).not.toContain('\n');
    const svgBreakoutCtx: Record<string, unknown> = {};
    svgBreakoutCtx.window = svgBreakoutCtx;
    runInContext(svgBreakoutMatch![1]!, createContext(svgBreakoutCtx));
    expect(svgBreakoutCtx.__SVG_BREAKOUT__).toBe(21);

    // [Audit R74 P1-2, P1-3 & P2-2] Non-vacuous breakout (<font color|face|size>, </p>, </br>) and
    // integration-point unwinding (<math><mi></math>, <svg><title|desc|foreignObject></svg>,
    // <math><annotation-xml encoding="text/html"></math>, closed <div></div>, void <br>) vs barriers
    for (const [label, prefix] of [
      ['font-color', '<svg><font color="red">'],
      ['font-face', '<svg><font face="sans">'],
      ['font-size', '<svg><font size="3">'],
      ['close-p', '<svg></p>'],
      ['close-br', '<svg></br>'],
      ['math-mi-end', '<math><mi></math>'],
      ['svg-title-end', '<svg><title></svg>'],
      ['svg-desc-end', '<svg><desc></svg>'],
      ['svg-fo-end', '<svg><foreignObject></svg>'],
      ['math-ann-end', '<math><annotation-xml encoding="text/html"></math>'],
      ['fo-closed-div', '<svg><foreignObject><div></div><math></svg>'],
      ['fo-void-br', '<svg><foreignObject><br><math></svg>'],
    ] as const) {
      const htmlCase = `${prefix}<script>\n  var r74Val = 20 + 22;\n  window.__R74_OK__ = r74Val;\n</script>`;
      const outCase = minifyInlineClassicScriptsInHtml(htmlCase);
      const scriptMatch = /<script>([\s\S]*?)<\/script>$/.exec(outCase);
      expect(scriptMatch, `${label}: expected minified script`).not.toBeNull();
      expect(scriptMatch![1]!, `${label}: script was not minified at depth 0`).not.toContain('\n');
      const ctx: Record<string, unknown> = {};
      ctx.window = ctx;
      runInContext(scriptMatch![1]!, createContext(ctx));
      expect(ctx.__R74_OK__, `${label}: executed result mismatch`).toBe(42);
    }

    // Breakout inside <svg><foreignObject><svg><div> stops at foreignObject (depth 2, not depth 0),
    // non-void <div/> in HTML integration mode remains open so outer </svg> does not unwind,
    // and integration-point scope barrier (<desc>) blocks </div> delegation so </svg> stays inside <svg>.
    const innerForeignBreakoutHtml =
      '<svg><foreignObject><svg><div><script>\n  var stayAtDepth2 = 1 + 2;\n</script></div></foreignObject></svg>';
    expect(minifyInlineClassicScriptsInHtml(innerForeignBreakoutHtml)).toBe(innerForeignBreakoutHtml);
    const nonVoidSelfClosingDivBarrierHtml =
      '<svg><foreignObject><div/><math></svg><script>if (x &lt; y) { keepNonVoidBarrier(); }</script></svg>';
    expect(minifyInlineClassicScriptsInHtml(nonVoidSelfClosingDivBarrierHtml)).toBe(
      nonVoidSelfClosingDivBarrierHtml,
    );
    const descScopeBarrierMinifyHtml =
      '<svg><foreignObject><div><svg><desc></div></svg><script>\n  var stayBehindDesc = 1 + 2;\n</script></svg>';
    expect(minifyInlineClassicScriptsInHtml(descScopeBarrierMinifyHtml)).toBe(
      descScopeBarrierMinifyHtml,
    );

    // [Audit R86 P1 #1] WHATWG §13.2.6.5: </p> and </br> in foreign content stop at integration points
    // (never over-popping enclosing <svg>/<math>), while non-integration foreign nodes DO break out to depth 0.
    for (const [label, htmlCase] of [
      ['fo-bare-close-p', '<svg><foreignObject></p></foreignObject><script>if (a &lt; b) { keepFo(); }</script></svg>'],
      ['fo-inner-svg-close-p', '<svg><foreignObject><svg></p></foreignObject><script>if (a &lt; b) { keepInnerSvg(); }</script></svg>'],
      ['svg-title-close-p', '<svg><title></p></title><script>if (a &lt; b) { keepTitle(); }</script></svg>'],
      ['svg-desc-close-br', '<svg><desc></br></desc><script>if (a &lt; b) { keepDesc(); }</script></svg>'],
      ['math-mi-close-p', '<math><mi></p></mi><script>if (a &lt; b) { keepMi(); }</script></math>'],
    ] as const) {
      expect(minifyInlineClassicScriptsInHtml(htmlCase), `${label}: must stay foreign & preserve &lt;`).toBe(htmlCase);
    }
    const nonIpBreakoutHtml =
      '<svg><g></p></g><script>\n  var r86NonIpVal = 30 + 12;\n  window.__R86_NON_IP__ = r86NonIpVal;\n</script>';
    const minNonIp = minifyInlineClassicScriptsInHtml(nonIpBreakoutHtml);
    const nonIpMatch = /<script>([\s\S]*?)<\/script>$/.exec(minNonIp);
    expect(nonIpMatch).not.toBeNull();
    expect(nonIpMatch![1]!).not.toContain('\n');
    const nonIpCtx: Record<string, unknown> = {};
    nonIpCtx.window = nonIpCtx;
    runInContext(nonIpMatch![1]!, createContext(nonIpCtx));
    expect(nonIpCtx.__R86_NON_IP__).toBe(42);

    // [Audit R87 P0 #1] Top-level HTML <div><svg></div> MUST unwind <svg> back to foreignDepth 0
    const topDivUnwindSvgHtml =
      '<div><svg></div><script>\n  var p0TopDivVal = 20 + 22;\n  window.__P0_TOP_DIV__ = p0TopDivVal;\n</script>';
    const minTopDivUnwind = minifyInlineClassicScriptsInHtml(topDivUnwindSvgHtml);
    const topDivMatch = /<script>([\s\S]*?)<\/script>$/.exec(minTopDivUnwind);
    expect(topDivMatch).not.toBeNull();
    expect(topDivMatch![1]!).not.toContain('\n');
    const topDivCtx: Record<string, unknown> = {};
    topDivCtx.window = topDivCtx;
    runInContext(topDivMatch![1]!, createContext(topDivCtx));
    expect(topDivCtx.__P0_TOP_DIV__).toBe(42);

    // [Audit R88 P1 #1] </form> outside <template> removes ONLY <form> without unwinding <svg>
    const formKeepSvgHtml = '<form><svg></form><script>if (a &lt; b) { ok(); }</script></svg>';
    expect(minifyInlineClassicScriptsInHtml(formKeepSvgHtml)).toBe(formKeepSvgHtml);

    // [Audit R57 P1-1] Classic-script grammar (module: false) preserves top-level var/function globals
    const classicGlobalsHtml = [
      '<script>',
      '  var globalBootFlag = 1;',
      '  function readGlobalBootFlag() {',
      '    return globalBootFlag + 2;',
      '  }',
      '</script>',
    ].join('\n');
    const minClassicGlobals = minifyInlineClassicScriptsInHtml(classicGlobalsHtml);
    expect(minClassicGlobals.length).toBeLessThan(classicGlobalsHtml.length);
    const globalsMatch = /^<script>([\s\S]*)<\/script>$/.exec(minClassicGlobals);
    expect(globalsMatch).not.toBeNull();
    const globalsCtx: Record<string, unknown> = {};
    runInContext(globalsMatch![1]!, createContext(globalsCtx));
    expect(globalsCtx.globalBootFlag).toBe(1);
    expect((globalsCtx.readGlobalBootFlag as () => number)()).toBe(3);

    // [Audit R55 P2 #4] Parameter-only non-empty type=";..." is non-JS and MUST be left untouched
    const paramOnlyTypeHtml = '<script type=";custom">{"keep":   1}</script>';
    expect(minifyInlineClassicScriptsInHtml(paramOnlyTypeHtml)).toBe(paramOnlyTypeHtml);

    // [Audit R55 P2 #5] Separate HTML5 closing-tag and comment-open safety tests
    const unsafeCloseFoldHtml =
      '<script>\n  var closer = "</" + "script>";\n  window.__X1__ = closer;\n</script>';
    const safeCloseOut = minifyInlineClassicScriptsInHtml(unsafeCloseFoldHtml);
    expect(safeCloseOut.match(/<\/script>/gi)).toHaveLength(1);
    const safeCloseBody = /^<script>([\s\S]*)<\/script>$/.exec(safeCloseOut)?.[1];
    expect(safeCloseBody).toBeDefined();
    expect(/<\/script/i.test(safeCloseBody!)).toBe(false);
    const closeCtx: Record<string, unknown> = {};
    closeCtx.window = closeCtx;
    runInContext(safeCloseBody!, createContext(closeCtx));
    expect(closeCtx.__X1__).toBe('</script>');

    const unsafeCommentFoldHtml =
      '<script>\n  var comment = "<!" + "--";\n  window.__X2__ = comment;\n</script>';
    expect(minifyInlineClassicScriptsInHtml(unsafeCommentFoldHtml)).toBe(unsafeCommentFoldHtml);

    // Invalid JS syntax in classic inline script must fail fast at build time
    expect(() =>
      minifyInlineClassicScriptsInHtml('<script>function broken( { return 1; }</script>'),
    ).toThrow(/Failed to minify inline <script>/);

    // Deterministic output on real source index.html
    const srcIndex = readFileSync(join(CONFIG_ROOT, 'index.html'), 'utf8');
    const min1 = minifyInlineClassicScriptsInHtml(srcIndex);
    const min2 = minifyInlineClassicScriptsInHtml(srcIndex);
    expect(min1).toBe(min2);
    expect(srcIndex.length - min1.length).toBeGreaterThan(4_000);
  });

  it('executes index.html inline #boot-loader script (both source and minified) across file://, error/watchdog, background-tab, and reduced-motion lifecycles', () => {
    const rawIndexHtml = readFileSync(join(CONFIG_ROOT, 'index.html'), 'utf8');
    const variants: ReadonlyArray<readonly [string, string]> = [
      ['source', rawIndexHtml],
      ['minified', minifyInlineClassicScriptsInHtml(rawIndexHtml)],
    ];
    for (const [variantLabel, indexHtml] of variants) {
      const scriptMatches = [...indexHtml.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)].filter(
        (m) => m[1] !== undefined && m[1].trim().length > 0,
      );
      expect(scriptMatches.length, `variant=${variantLabel}`).toBeGreaterThanOrEqual(1);
      const bootScript = scriptMatches[0]![1]!;

    interface MockHarnessOptions {
      readonly protocol?: string;
      readonly reducedMotion?: boolean;
      readonly hidden?: boolean;
      readonly initialCanvas?: boolean;
    }

    const createHarness = (opts: MockHarnessOptions = {}) => {
      const classes = new Set<string>();
      const windowListeners = new Map<string, Set<(ev: unknown) => void>>();
      const docListeners = new Map<string, Set<(ev: unknown) => void>>();
      const loaderListeners = new Map<string, Set<(ev: unknown) => void>>();
      const retryListeners = new Map<string, Set<(ev: unknown) => void>>();
      let nextTimerId = 1;
      const timers = new Map<number, { fn: () => void; delay: number }>();
      let nextRafId = 1;
      const rafs = new Map<number, () => void>();
      let observerCallbacks: Array<() => void> = [];
      let observerDisconnects = 0;
      let observerCreates = 0;
      let reloadCount = 0;
      let hasCanvas = opts.initialCanvas ?? false;
      let canvasWidth = hasCanvas ? 540 : 0;
      let canvasHeight = hasCanvas ? 960 : 0;
      let rectWidth = canvasWidth;
      let rectHeight = canvasHeight;
      let docHidden = opts.hidden ?? false;
      let observedAttributeFilter: readonly string[] = [];

      const listenerKey = (type: string, optionsOrCapture?: unknown): string => {
        const capture =
          typeof optionsOrCapture === 'boolean'
            ? optionsOrCapture
            : Boolean(
                optionsOrCapture &&
                  typeof optionsOrCapture === 'object' &&
                  (optionsOrCapture as { readonly capture?: unknown }).capture,
              );
        return `${type}:${capture ? '1' : '0'}`;
      };
      const addMapListener = (
        map: Map<string, Set<(ev: unknown) => void>>,
        type: string,
        fn: (ev: unknown) => void,
        optionsOrCapture?: unknown,
      ) => {
        const key = listenerKey(type, optionsOrCapture);
        const set = map.get(key) ?? new Set();
        set.add(fn);
        map.set(key, set);
      };
      const removeMapListener = (
        map: Map<string, Set<(ev: unknown) => void>>,
        type: string,
        fn: (ev: unknown) => void,
        optionsOrCapture?: unknown,
      ) => {
        map.get(listenerKey(type, optionsOrCapture))?.delete(fn);
      };

      const statusEl = { textContent: '正在点燃炉心，加载渲染引擎…' };
      const retryBtn = {
        addEventListener: (t: string, fn: (ev: unknown) => void) => addMapListener(retryListeners, t, fn),
        removeEventListener: (t: string, fn: (ev: unknown) => void) => removeMapListener(retryListeners, t, fn),
      };
      const loader = {
        isConnected: true,
        classList: {
          add: (c: string) => classes.add(c),
          remove: (c: string) => classes.delete(c),
          contains: (c: string) => classes.has(c),
        },
        addEventListener: (t: string, fn: (ev: unknown) => void) => addMapListener(loaderListeners, t, fn),
        removeEventListener: (t: string, fn: (ev: unknown) => void) => removeMapListener(loaderListeners, t, fn),
        remove: () => {
          loader.isConnected = false;
        },
      };
      const app = {
        querySelector: (sel: string) => {
          if (sel !== 'canvas' || !hasCanvas) return null;
          return {
            isConnected: true,
            width: canvasWidth,
            height: canvasHeight,
            getBoundingClientRect: () => ({ width: rectWidth, height: rectHeight }),
          };
        },
      };

      class MockMutationObserver {
        private readonly cb: () => void;
        constructor(cb: () => void) {
          this.cb = cb;
          observerCreates += 1;
          observerCallbacks.push(cb);
        }
        observe(_target: unknown, init?: { readonly attributeFilter?: readonly string[] }): void {
          observedAttributeFilter = init?.attributeFilter ?? [];
        }
        disconnect(): void {
          observerDisconnects += 1;
          observerCallbacks = observerCallbacks.filter((c) => c !== this.cb);
        }
      }

      const documentStub = {
        get hidden() {
          return docHidden;
        },
        getElementById: (id: string) => {
          if (id === 'boot-loader') return loader;
          if (id === 'app') return app;
          if (id === 'boot-status') return statusEl;
          if (id === 'boot-retry') return retryBtn;
          return null;
        },
        addEventListener: (t: string, fn: (ev: unknown) => void) => addMapListener(docListeners, t, fn),
        removeEventListener: (t: string, fn: (ev: unknown) => void) => removeMapListener(docListeners, t, fn),
      };

      const windowStub: Record<string, unknown> = {
        location: {
          protocol: opts.protocol ?? 'http:',
          reload: () => {
            reloadCount += 1;
          },
        },
        matchMedia: (q: string) => ({
          matches: q.includes('prefers-reduced-motion') ? Boolean(opts.reducedMotion) : false,
        }),
        addEventListener: (t: string, fn: (ev: unknown) => void, opt?: unknown) =>
          addMapListener(windowListeners, t, fn, opt),
        removeEventListener: (t: string, fn: (ev: unknown) => void, opt?: unknown) =>
          removeMapListener(windowListeners, t, fn, opt),
        setTimeout: (fn: () => void, delay = 0) => {
          const id = nextTimerId++;
          timers.set(id, { fn, delay });
          return id;
        },
        clearTimeout: (id: number) => {
          timers.delete(id);
        },
        requestAnimationFrame: (fn: () => void) => {
          const id = nextRafId++;
          rafs.set(id, fn);
          return id;
        },
        cancelAnimationFrame: (id: number) => {
          rafs.delete(id);
        },
      };

      const sandbox = createContext({
        window: windowStub,
        document: documentStub,
        MutationObserver: MockMutationObserver,
        setTimeout: windowStub['setTimeout'],
        clearTimeout: windowStub['clearTimeout'],
      });
      runInContext(bootScript, sandbox);

      return {
        classes,
        loader,
        statusEl,
        timers,
        rafs,
        windowListeners,
        docListeners,
        getObserverCreates: () => observerCreates,
        getObserverDisconnects: () => observerDisconnects,
        getObservedAttributeFilter: () => observedAttributeFilter,
        getReloadCount: () => reloadCount,
        mountCanvas: (w = 540, h = 960, rW = w, rH = h) => {
          hasCanvas = true;
          canvasWidth = w;
          canvasHeight = h;
          rectWidth = rW;
          rectHeight = rH;
          for (const cb of [...observerCallbacks]) cb();
        },
        setCanvasLayoutRect: (rW: number, rH: number) => {
          rectWidth = rW;
          rectHeight = rH;
        },
        setHidden: (next: boolean) => {
          docHidden = next;
          for (const key of ['visibilitychange:0', 'visibilitychange:1']) {
            for (const fn of [...(docListeners.get(key) ?? [])]) fn({});
          }
        },
        emitWindow: (type: string, ev: unknown) => {
          // Match real DOM behavior: resource load errors on non-window targets (e.g. <script>/<img>)
          // fire only during capture phase on window and do not bubble.
          const hasElementTarget =
            type === 'error' &&
            ev !== null &&
            typeof ev === 'object' &&
            'target' in (ev as Record<string, unknown>) &&
            (ev as Record<string, unknown>)['target'] !== undefined;
          const keys = hasElementTarget ? [`${type}:1`] : [`${type}:1`, `${type}:0`];
          for (const key of keys) {
            for (const fn of [...(windowListeners.get(key) ?? [])]) fn(ev);
          }
        },
        clickRetry: () => {
          for (const key of ['click:0', 'click:1']) {
            for (const fn of [...(retryListeners.get(key) ?? [])]) fn({});
          }
        },
        flushRafs: () => {
          const batch = [...rafs.entries()];
          rafs.clear();
          for (const [, fn] of batch) fn();
        },
        flushTimersUpTo: (maxDelayMs: number) => {
          for (const [id, entry] of [...timers.entries()]) {
            if (entry.delay <= maxDelayMs) {
              timers.delete(id);
              entry.fn();
            }
          }
        },
        activeWindowListenerCount: () =>
          [...windowListeners.values()].reduce((sum, s) => sum + s.size, 0),
        activeDocListenerCount: () =>
          [...docListeners.values()].reduce((sum, s) => sum + s.size, 0),
      };
    };

    // 1. file:// protocol shows helpful message without creating MutationObserver or timers
    const fileCase = createHarness({ protocol: 'file:' });
    expect(fileCase.classes.has('is-file-protocol')).toBe(true);
    expect(fileCase.statusEl.textContent).toContain('HTTP');
    expect(fileCase.getObserverCreates()).toBe(0);
    expect(fileCase.timers.size).toBe(0);

    // 2. Runtime/module error before canvas mount MUST transition to .is-error, disconnect observer, NOT preventDefault, and wire retry button
    const errCase = createHarness();
    let prevented = false;
    errCase.emitWindow('error', {
      message: 'Failed to load chunk',
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(false);
    expect(errCase.classes.has('is-error')).toBe(true);
    expect(errCase.getObserverDisconnects()).toBe(1);
    errCase.clickRetry();
    expect(errCase.getReloadCount()).toBe(1);

    // 3. Boot watchdog timeout when canvas never mounts MUST enter .is-error and disconnect observer
    const watchdogCase = createHarness();
    watchdogCase.flushTimersUpTo(20_000);
    expect(watchdogCase.classes.has('is-error')).toBe(true);
    expect(watchdogCase.getObserverDisconnects()).toBe(1);

    // 4. Background tab (document.hidden === true) MUST NOT dismiss prematurely after 200ms before becoming visible & painting rAF frames
    const bgCase = createHarness({ hidden: true });
    bgCase.mountCanvas(540, 960);
    bgCase.flushTimersUpTo(500);
    expect(bgCase.classes.has('is-dismissed')).toBe(false);
    expect(bgCase.loader.isConnected).toBe(true);
    bgCase.setHidden(false);
    bgCase.flushRafs();
    bgCase.flushRafs();
    expect(bgCase.classes.has('is-dismissed')).toBe(true);
    expect(bgCase.activeWindowListenerCount()).toBe(0);
    expect(bgCase.activeDocListenerCount()).toBe(0);

    // 5. Foreground reduced-motion dismisses & removes #boot-loader immediately after rAFs and cleans all listeners
    const fgReduced = createHarness({ reducedMotion: true });
    expect(fgReduced.getObservedAttributeFilter()).toContain('style');
    fgReduced.mountCanvas(540, 960);
    fgReduced.flushRafs();
    fgReduced.flushRafs();
    expect(fgReduced.classes.has('is-dismissed')).toBe(true);
    expect(fgReduced.loader.isConnected).toBe(false);
    expect(fgReduced.activeWindowListenerCount()).toBe(0);
    expect(fgReduced.activeDocListenerCount()).toBe(0);

    // 6. [R2-1] Canvas initially mounts at 0x0 layout rect, then layout expands -> resize triggers dismissal cleanly
    const zeroRectResize = createHarness({ reducedMotion: true });
    zeroRectResize.mountCanvas(540, 960, 0, 0);
    expect(zeroRectResize.classes.has('is-dismissed')).toBe(false);
    zeroRectResize.setCanvasLayoutRect(540, 960);
    zeroRectResize.emitWindow('resize', {});
    zeroRectResize.flushRafs();
    zeroRectResize.flushRafs();
    expect(zeroRectResize.classes.has('is-dismissed')).toBe(true);
    expect(zeroRectResize.loader.isConnected).toBe(false);
    expect(zeroRectResize.activeWindowListenerCount()).toBe(0);

    // 7. [R2-1] Canvas mounts at 0x0 layout rect and expands silently before watchdog fires -> watchdog MUST dismiss instead of wedging forever
    const zeroRectWatchdog = createHarness({ reducedMotion: true });
    zeroRectWatchdog.mountCanvas(540, 960, 0, 0);
    zeroRectWatchdog.setCanvasLayoutRect(540, 960);
    zeroRectWatchdog.flushTimersUpTo(20_000);
    zeroRectWatchdog.flushRafs();
    zeroRectWatchdog.flushRafs();
    expect(zeroRectWatchdog.classes.has('is-error')).toBe(false);
    expect(zeroRectWatchdog.classes.has('is-dismissed')).toBe(true);
    expect(zeroRectWatchdog.loader.isConnected).toBe(false);
    expect(zeroRectWatchdog.activeWindowListenerCount()).toBe(0);

    // 8. [Audit #6] Post-canvas non-fatal error/unhandledrejection in background tab or pre-rAF foreground, plus non-<script> capture errors, MUST NOT lock .is-error over a mounted game
    const bgPostMountErr = createHarness({ hidden: true, reducedMotion: true });
    bgPostMountErr.mountCanvas(540, 960);
    bgPostMountErr.emitWindow('unhandledrejection', { reason: new Error('AudioContext resume blocked') });
    bgPostMountErr.emitWindow('error', { message: 'extension error' });
    expect(bgPostMountErr.classes.has('is-error')).toBe(false);
    bgPostMountErr.setHidden(false);
    bgPostMountErr.flushRafs();
    bgPostMountErr.flushRafs();
    expect(bgPostMountErr.classes.has('is-dismissed')).toBe(true);
    expect(bgPostMountErr.loader.isConnected).toBe(false);

    const fgPreRafErr = createHarness({ reducedMotion: true });
    fgPreRafErr.emitWindow('error', { target: { tagName: 'IMG' } });
    expect(fgPreRafErr.classes.has('is-error')).toBe(false);
    fgPreRafErr.mountCanvas(540, 960);
    fgPreRafErr.emitWindow('error', { message: 'late benign error' });
    fgPreRafErr.flushRafs();
    fgPreRafErr.flushRafs();
    expect(fgPreRafErr.classes.has('is-error')).toBe(false);
    expect(fgPreRafErr.classes.has('is-dismissed')).toBe(true);
    expect(fgPreRafErr.activeWindowListenerCount()).toBe(0);

    // 9. [P3 polish] Positive pre-mount <script> capture error MUST trigger .is-error, and background-tab watchdog (>15s while hidden) MUST defer until tab focuses
    const scriptErrCase = createHarness();
    scriptErrCase.emitWindow('error', { target: { tagName: 'SCRIPT' } });
    expect(scriptErrCase.classes.has('is-error')).toBe(true);
    expect(scriptErrCase.activeWindowListenerCount()).toBe(0);

    const bgDeferredWatchdog = createHarness({ hidden: true, reducedMotion: true });
    bgDeferredWatchdog.flushTimersUpTo(20_000);
    expect(bgDeferredWatchdog.classes.has('is-error')).toBe(false);
    // Returning to foreground before canvas mounts re-arms watchdog, then mounting canvas dismisses cleanly
    bgDeferredWatchdog.setHidden(false);
    expect(bgDeferredWatchdog.classes.has('is-error')).toBe(false);
    expect(bgDeferredWatchdog.timers.size).toBe(1);
    bgDeferredWatchdog.mountCanvas(540, 960);
    bgDeferredWatchdog.flushRafs();
    bgDeferredWatchdog.flushRafs();
    expect(bgDeferredWatchdog.classes.has('is-dismissed')).toBe(true);
    expect(bgDeferredWatchdog.activeWindowListenerCount()).toBe(0);
    expect(bgDeferredWatchdog.activeDocListenerCount()).toBe(0);

    // Negative path: if tab returns to foreground after deferral and canvas STILL never mounts,
    // the re-armed watchdog MUST expire into .is-error and disconnect observer.
    const bgDeferredTimeout = createHarness({ hidden: true });
    bgDeferredTimeout.flushTimersUpTo(20_000);
    expect(bgDeferredTimeout.classes.has('is-error')).toBe(false);
    bgDeferredTimeout.setHidden(false);
    expect(bgDeferredTimeout.classes.has('is-error')).toBe(false);
    bgDeferredTimeout.flushTimersUpTo(20_000);
    expect(bgDeferredTimeout.classes.has('is-error')).toBe(true);
    expect(bgDeferredTimeout.getObserverDisconnects()).toBe(1);
    expect(bgDeferredTimeout.activeWindowListenerCount()).toBe(0);
    expect(bgDeferredTimeout.activeDocListenerCount()).toBe(0);
    }
  });
});

describe('tools/release/version.ts deterministic metadata & isolation', () => {
  it('validates semver package versions and rejects malformed package.json files', () => {
    expect(readPackageVersion(PROJECT_ROOT)).toMatch(/^\d+\.\d+\.\d+/);

    withTempDir('ashtide-rel-pkg-', (dir) => {
      expect(() => readPackageVersion(dir)).toThrow(/Failed to read package\.json/);

      writeFileSync(join(dir, 'package.json'), '{ invalid json', 'utf8');
      expect(() => readPackageVersion(dir)).toThrow(/Failed to parse package\.json/);

      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x' }), 'utf8');
      expect(() => readPackageVersion(dir)).toThrow(/missing a "version" field/);

      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '   ' }), 'utf8');
      expect(() => readPackageVersion(dir)).toThrow(/Invalid semver version/);

      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: 'v1.0.0' }), 'utf8');
      expect(() => readPackageVersion(dir)).toThrow(/Invalid semver version/);

      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ version: '1.2.3-rc.1+build.9' }),
        'utf8',
      );
      expect(readPackageVersion(dir)).toBe('1.2.3-rc.1+build.9');
    });
  });

  it('reads clean, excluded-local, dirty, detached, and SOURCE_DATE_EPOCH git states accurately', () => {
    withTempDir('ashtide-rel-git-', (repoDir) => {
      const { sha, shortSha, commitEpochSec } = initTempGitRepo(repoDir, {
        version: '0.2.5',
        commitEpochSec: 1_740_000_000,
      });

      const cleanMeta = readGitBuildMetadata(repoDir, {});
      expect(cleanMeta).toEqual({
        available: true,
        commitSha: sha,
        shortSha,
        commitEpochSec,
        commitDateIso: new Date(commitEpochSec * 1000).toISOString(),
        branch: 'main',
        dirty: false,
        commitCount: 1,
      });

      const cleanIdentity = resolveBuildIdentity(repoDir, { env: {} });
      expect(cleanIdentity.packageVersion).toBe('0.2.5');
      expect(cleanIdentity.versionTag).toBe(`v0.2.5+${shortSha}`);
      expect(cleanIdentity.artifactSlug).toBe(`ashtide-v0.2.5-${shortSha}`);
      expect(cleanIdentity.buildEpochSec).toBe(commitEpochSec);
      expect(cleanIdentity.buildDateIso).toBe(new Date(commitEpochSec * 1000).toISOString());
      expect(cleanIdentity.sourceDateEpochUsed).toBe(false);
      expect(cleanIdentity.releaseTagUsed).toBe(false);

      // Local files listed in .git/info/exclude must NOT mark the repo dirty
      writeFileSync(join(repoDir, '.git', 'info', 'exclude'), 'local-agent-state.json\n', 'utf8');
      writeFileSync(join(repoDir, 'local-agent-state.json'), '{"ok":true}\n', 'utf8');
      expect(readGitBuildMetadata(repoDir, {}).dirty).toBe(false);

      // SOURCE_DATE_EPOCH takes deterministic priority over git commit timestamp (including 0)
      const epochZero = resolveBuildIdentity(repoDir, { env: { SOURCE_DATE_EPOCH: '0' } });
      expect(epochZero.buildEpochSec).toBe(0);
      expect(epochZero.buildDateIso).toBe('1970-01-01T00:00:00.000Z');
      expect(epochZero.sourceDateEpochUsed).toBe(true);

      const epochOverride = resolveBuildIdentity(repoDir, {
        env: { SOURCE_DATE_EPOCH: '1700000000' },
      });
      expect(epochOverride.buildEpochSec).toBe(1_700_000_000);
      expect(epochOverride.buildDateIso).toBe('2023-11-14T22:13:20.000Z');
      expect(epochOverride.sourceDateEpochUsed).toBe(true);
      // Git commit timestamp remains truthful and unclobbered by SOURCE_DATE_EPOCH
      expect(epochOverride.git.commitEpochSec).toBe(commitEpochSec);
      expect(epochOverride.git.commitDateIso).toBe(new Date(commitEpochSec * 1000).toISOString());

      // Malformed SOURCE_DATE_EPOCH falls back cleanly without crashing
      const badEpoch = resolveBuildIdentity(repoDir, { env: { SOURCE_DATE_EPOCH: '-100' } });
      expect(badEpoch.buildEpochSec).toBe(commitEpochSec);
      expect(badEpoch.sourceDateEpochUsed).toBe(false);

      // Dirty workspace appends -dirty suffix
      writeFileSync(join(repoDir, 'README.md'), '# Modified\n', 'utf8');
      const dirtyIdentity = resolveBuildIdentity(repoDir, { env: {} });
      expect(dirtyIdentity.git.dirty).toBe(true);
      expect(dirtyIdentity.versionTag).toBe(`v0.2.5+${shortSha}-dirty`);
      expect(dirtyIdentity.artifactSlug).toBe(`ashtide-v0.2.5-${shortSha}-dirty`);

      // Explicit release tags normalize and preserve cleanly
      const envTag = resolveBuildIdentity(repoDir, {
        env: { ASHTIDE_RELEASE_TAG: '  refs/tags/1.0.0-rc.2  ' },
      });
      expect(envTag.versionTag).toBe('v1.0.0-rc.2');
      expect(envTag.artifactSlug).toBe('ashtide-v1.0.0-rc.2');
      expect(envTag.releaseTagUsed).toBe(true);

      const overrideTag = resolveBuildIdentity(repoDir, {
        env: { ASHTIDE_RELEASE_TAG: 'v0.9.0' },
        releaseTagOverride: 'release/2026.12',
      });
      expect(overrideTag.versionTag).toBe('release/2026.12');
      expect(overrideTag.artifactSlug).toBe('ashtide-release-2026.12');

      // Detached HEAD reports branch='detached' while preserving commit info
      runGitIn(repoDir, ['checkout', '--detach', 'HEAD']);
      const detachedMeta = readGitBuildMetadata(repoDir, {});
      expect(detachedMeta.available).toBe(true);
      expect(detachedMeta.branch).toBe('detached');
      expect(detachedMeta.commitSha).toBe(sha);
    });
  }, 30_000);

  it('isolates git probes from ambient GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE/GIT_COMMON_DIR pollution', () => {
    withTempDir('ashtide-rel-iso-', (rootDir) => {
      const repoA = join(rootDir, 'repo-a');
      const repoB = join(rootDir, 'repo-b');
      const nonGit = join(rootDir, 'non-git');
      mkdirSync(repoA, { recursive: true });
      mkdirSync(repoB, { recursive: true });
      mkdirSync(nonGit, { recursive: true });

      const commitA = initTempGitRepo(repoA, { commitEpochSec: 1_710_000_000, message: 'commit A' });
      const commitB = initTempGitRepo(repoB, { commitEpochSec: 1_720_000_000, message: 'commit B' });
      expect(commitA.sha).not.toBe(commitB.sha);

      const pollutedEnv: Record<string, string> = {
        GIT_DIR: join(repoB, '.git'),
        GIT_WORK_TREE: repoB,
        GIT_INDEX_FILE: join(repoB, '.git', 'index'),
        GIT_COMMON_DIR: join(repoB, '.git'),
        GIT_CONFIG_PARAMETERS: `'core.worktree=${repoB.replace(/\\/g, '/')}' 'status.showUntrackedFiles=no'`,
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'status.showUntrackedFiles',
        GIT_CONFIG_VALUE_0: 'no',
      };

      // Probing repoA under repoB env pollution MUST still read repoA
      const metaA = readGitBuildMetadata(repoA, pollutedEnv);
      expect(metaA.available).toBe(true);
      expect(metaA.commitSha).toBe(commitA.sha);
      expect(metaA.shortSha).toBe(commitA.shortSha);
      expect(metaA.commitEpochSec).toBe(commitA.commitEpochSec);

      // Probing a non-git dir under repoB env pollution MUST NOT leak repoB; must fall back to nogit
      const metaNonGit = readGitBuildMetadata(nonGit, pollutedEnv);
      expect(metaNonGit).toEqual({
        available: false,
        commitSha: 'unknown',
        shortSha: 'nogit',
        commitEpochSec: 0,
        commitDateIso: '1970-01-01T00:00:00.000Z',
        branch: 'detached',
        dirty: false,
        commitCount: 0,
      });

      // Ambient process.env mutation (calling readGitBuildMetadata WITHOUT env arg) must also be isolated
      const prevGitDir = process.env['GIT_DIR'];
      const prevWorkTree = process.env['GIT_WORK_TREE'];
      process.env['GIT_DIR'] = join(repoB, '.git');
      process.env['GIT_WORK_TREE'] = repoB;
      try {
        const metaAFromAmbient = readGitBuildMetadata(repoA);
        expect(metaAFromAmbient.available).toBe(true);
        expect(metaAFromAmbient.commitSha).toBe(commitA.sha);
        expect(metaAFromAmbient.shortSha).toBe(commitA.shortSha);
      } finally {
        if (prevGitDir === undefined) {
          delete process.env['GIT_DIR'];
        } else {
          process.env['GIT_DIR'] = prevGitDir;
        }
        if (prevWorkTree === undefined) {
          delete process.env['GIT_WORK_TREE'];
        } else {
          process.env['GIT_WORK_TREE'] = prevWorkTree;
        }
      }

      // When git binary is unavailable on PATH, fallback must be deterministic without throwing
      // and must not clobber git.commitEpochSec with SOURCE_DATE_EPOCH
      const noGitPathMeta = readGitBuildMetadata(repoA, {
        PATH: '',
        SOURCE_DATE_EPOCH: '1700000000',
      });
      expect(noGitPathMeta).toEqual({
        available: false,
        commitSha: 'unknown',
        shortSha: 'nogit',
        commitEpochSec: 0,
        commitDateIso: '1970-01-01T00:00:00.000Z',
        branch: 'detached',
        dirty: false,
        commitCount: 0,
      });

      if (process.platform === 'win32') {
        const lowerSde = resolveBuildIdentity(repoA, {
          env: { source_date_epoch: '1700000000', ashtide_release_tag: 'v2.0.0' },
        });
        expect(lowerSde.buildEpochSec).toBe(1_700_000_000);
        expect(lowerSde.versionTag).toBe('v2.0.0');
      }
    });
  }, 30_000);

  it('falls back deterministically in non-git directories and unborn git repos, and sanitizes artifact slugs', () => {
    withTempDir('ashtide-rel-nogit-', (dir) => {
      const plainDir = join(dir, 'plain');
      const unbornDir = join(dir, 'unborn');
      mkdirSync(plainDir, { recursive: true });
      mkdirSync(unbornDir, { recursive: true });
      writeFileSync(join(plainDir, 'package.json'), JSON.stringify({ version: '0.1.0' }), 'utf8');
      runGitIn(unbornDir, ['init', '-b', 'main']);

      const plainMeta = readGitBuildMetadata(plainDir, {});
      expect(plainMeta).toEqual({
        available: false,
        commitSha: 'unknown',
        shortSha: 'nogit',
        commitEpochSec: 0,
        commitDateIso: '1970-01-01T00:00:00.000Z',
        branch: 'detached',
        dirty: false,
        commitCount: 0,
      });

      const plainWithEpoch = resolveBuildIdentity(plainDir, {
        env: { SOURCE_DATE_EPOCH: '1700000000' },
      });
      expect(plainWithEpoch.versionTag).toBe('v0.1.0+nogit');
      expect(plainWithEpoch.artifactSlug).toBe('ashtide-v0.1.0-nogit');
      expect(plainWithEpoch.buildEpochSec).toBe(1_700_000_000);
      expect(plainWithEpoch.buildDateIso).toBe('2023-11-14T22:13:20.000Z');

      const unbornMeta = readGitBuildMetadata(unbornDir, {});
      expect(unbornMeta.available).toBe(false);
      expect(unbornMeta.shortSha).toBe('nogit');

      const missingDirMeta = readGitBuildMetadata(join(dir, 'does-not-exist'), {});
      expect(missingDirMeta.available).toBe(false);
      expect(missingDirMeta.shortSha).toBe('nogit');
      expect(missingDirMeta.commitSha).toBe('unknown');
    });

    // Safe slug sanitization & invalid release tag rejection
    expect(toSafeArtifactSlug('v0.1.0+00d4db5')).toBe('ashtide-v0.1.0-00d4db5');
    expect(toSafeArtifactSlug('v0.1.0+00d4db5-dirty')).toBe('ashtide-v0.1.0-00d4db5-dirty');
    expect(toSafeArtifactSlug('release/2026 12+rc.1')).toBe('ashtide-release-2026-12-rc.1');
    expect(toSafeArtifactSlug('../../etc/passwd')).toBe('ashtide-etc-passwd');
    expect(toSafeArtifactSlug('v1:2*3?4<5>6|7\\8')).toBe('ashtide-v1-2-3-4-5-6-7-8');
    expect(toSafeArtifactSlug('...///...')).toBe('ashtide-unknown');
    expect(toSafeArtifactSlug('../../evil')).not.toContain('..');
    expect(toSafeArtifactSlug('../../evil')).not.toMatch(/[/\\<>:"|?*\s]/);
    // Windows reserved device basenames and excessive slug length are sanitized safely
    expect(toSafeArtifactSlug('CON', '')).toBe('rel-CON');
    expect(toSafeArtifactSlug('NUL.txt', '')).toBe('rel-NUL.txt');
    expect(toSafeArtifactSlug('com1', '')).toBe('rel-com1');
    expect(toSafeArtifactSlug('com0', '')).toBe('rel-com0');
    expect(toSafeArtifactSlug(`CON.${'a'.repeat(130)}`, '').length).toBeLessThanOrEqual(128);
    expect(toSafeArtifactSlug(`v${'1'.repeat(200)}`).length).toBeLessThanOrEqual(128);
    // [Audit R148 #5] Leading underscores must be stripped so slug always starts with [A-Za-z0-9] (SAFE_ARTIFACT_SLUG_REGEX parity)
    expect(toSafeArtifactSlug('_v1.0.0', '')).toBe('v1.0.0');
    expect(toSafeArtifactSlug('v1.0.0', '_ashtide')).toBe('ashtide-v1.0.0');
    expect(toSafeArtifactSlug('___', '')).toBe('unknown');
    expect(toSafeArtifactSlug('_CON', '')).toBe('rel-CON');
    expect(toSafeArtifactSlug('_v1.0.0', 'ashtide')).toBe('ashtide-_v1.0.0');

    expect(normalizeReleaseTag('   ')).toBeNull();
    expect(normalizeReleaseTag('0.1.0')).toBe('v0.1.0');
    expect(normalizeReleaseTag('V0.1.0')).toBe('v0.1.0');
    expect(() => normalizeReleaseTag('../escape')).toThrow(/Invalid release tag/);
    expect(() => normalizeReleaseTag('v1.0.0<script>')).toThrow(/Invalid release tag/);
    expect(() => normalizeReleaseTag('v1.0.0 with space')).toThrow(/Invalid release tag/);
  }, 30_000);
});

describe('tools/release/repro.ts inventory, HTML audit & reproducible build verification', () => {
  it('compareInventories detects exact match, additions, removals, byte drift, and SHA-256 drift', () => {
    const entryHtml: ArtifactEntry = {
      relativePath: 'index.html',
      bytes: 100,
      gzipBytes: 60,
      sha256: 'a'.repeat(64),
    };
    const entryJs: ArtifactEntry = {
      relativePath: 'assets/index.js',
      bytes: 500,
      gzipBytes: 200,
      sha256: 'b'.repeat(64),
    };
    const entryCss: ArtifactEntry = {
      relativePath: 'assets/style.css',
      bytes: 250,
      gzipBytes: 110,
      sha256: 'c'.repeat(64),
    };

    // Unsorted identical inputs still compare cleanly
    const same = compareInventories([entryHtml, entryJs], [entryJs, entryHtml]);
    expect(same).toEqual({
      identical: true,
      onlyInFirst: [],
      onlyInSecond: [],
      hashMismatches: [],
      sizeMismatches: [],
    });

    // Missing file, extra file, same-size hash drift, and size+hash drift
    const driftedJs: ArtifactEntry = { ...entryJs, sha256: 'd'.repeat(64) };
    const resizedHtml: ArtifactEntry = { ...entryHtml, bytes: 104, sha256: 'e'.repeat(64) };
    const diff = compareInventories(
      [entryHtml, entryJs, entryCss],
      [resizedHtml, driftedJs, { relativePath: 'assets/extra.js', bytes: 10, gzipBytes: 10, sha256: 'f'.repeat(64) }],
    );
    expect(diff.identical).toBe(false);
    expect(diff.onlyInFirst).toEqual(['assets/style.css']);
    expect(diff.onlyInSecond).toEqual(['assets/extra.js']);
    expect(diff.sizeMismatches).toEqual([
      { relativePath: 'index.html', firstBytes: 100, secondBytes: 104 },
    ]);
    expect(diff.hashMismatches).toEqual([
      {
        relativePath: 'assets/index.js',
        firstSha256: 'b'.repeat(64),
        secondSha256: 'd'.repeat(64),
        firstBytes: 500,
        secondBytes: 500,
      },
      {
        relativePath: 'index.html',
        firstSha256: 'a'.repeat(64),
        secondSha256: 'e'.repeat(64),
        firstBytes: 100,
        secondBytes: 104,
      },
    ]);
  });

  it('collectDirectoryInventory returns POSIX-sorted entries with exact byte length and sha256', () => {
    withTempDir('ashtide-rel-inv-', (dir) => {
      mkdirSync(join(dir, 'assets', 'nested'), { recursive: true });
      writeFileSync(join(dir, 'index.html'), '<html></html>', 'utf8');
      writeFileSync(join(dir, 'assets', 'z.js'), 'console.log(1);', 'utf8');
      writeFileSync(join(dir, 'assets', 'nested', 'a.css'), 'body{}', 'utf8');

      const inv = collectDirectoryInventory(dir);
      expect(inv.map((e) => e.relativePath)).toEqual([
        'assets/nested/a.css',
        'assets/z.js',
        'index.html',
      ]);
      expect(inv[2]?.bytes).toBe(new TextEncoder().encode('<html></html>').byteLength);
      expect(inv[2]?.sha256).toBe(createHash('sha256').update('<html></html>', 'utf8').digest('hex'));
      expect(inv[2]?.gzipBytes).toBeGreaterThan(0);

      // Broken symlinks (dangling junction works unprivileged on Windows) and cyclic directory junctions must be skipped safely without ENOENT/ELOOP crashes
      const danglingTarget = join(dir, 'ephemeral-target');
      mkdirSync(danglingTarget, { recursive: true });
      symlinkSync(
        danglingTarget,
        join(dir, 'broken-link'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      rmSync(danglingTarget, { recursive: true, force: true });
      symlinkSync(
        dir,
        join(dir, 'assets', 'nested', 'loop-link'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const invWithLinks = collectDirectoryInventory(dir);
      expect(invWithLinks.map((e) => e.relativePath)).toEqual([
        'assets/nested/a.css',
        'assets/z.js',
        'index.html',
      ]);

      // [DEF-03 & DEF-06] computeGzip: false skips gzip while preserving exact bytes/sha256, reuseGzipFrom reuses cached gzip, and onUnsupportedEntry reports both broken & cyclic links
      const seenUnsupported: string[] = [];
      const invNoGzip = collectDirectoryInventory(dir, {
        computeGzip: false,
        onUnsupportedEntry: (relPath, kind) => {
          seenUnsupported.push(`${kind}:${relPath}`);
        },
      });
      expect(invNoGzip.map((e) => ({ p: e.relativePath, b: e.bytes, s: e.sha256 }))).toEqual(
        invWithLinks.map((e) => ({ p: e.relativePath, b: e.bytes, s: e.sha256 })),
      );
      expect(invNoGzip.every((e) => e.gzipBytes === 0)).toBe(true);
      expect(seenUnsupported).toContain('symlink:broken-link');
      expect(seenUnsupported).toContain('symlink:assets/nested/loop-link');

      // Non-vacuous reuseGzipFrom test: zero-gzip entries excluded, sentinel hit honored, SHA-mismatch recomputes
      expect(buildGzipCacheFromInventory(invNoGzip).size).toBe(0);
      const indexEntry = invWithLinks.find((e) => e.relativePath === 'index.html')!;
      const sentinelCache = new Map<string, number>([
        [buildGzipCacheKey('index.html', indexEntry.sha256), 12345],
        [buildGzipCacheKey('assets/z.js', '0'.repeat(64)), 99999],
      ]);
      const invWithSentinel = collectDirectoryInventory(dir, {
        computeGzip: true,
        reuseGzipFrom: sentinelCache,
      });
      expect(invWithSentinel.find((e) => e.relativePath === 'index.html')?.gzipBytes).toBe(12345);
      expect(invWithSentinel.find((e) => e.relativePath === 'assets/z.js')?.gzipBytes).toBe(
        invWithLinks.find((e) => e.relativePath === 'assets/z.js')?.gzipBytes,
      );

      const gzipCache = buildGzipCacheFromInventory(invWithLinks);
      const invReused = collectDirectoryInventory(dir, {
        computeGzip: true,
        reuseGzipFrom: gzipCache,
      });
      expect(invReused).toEqual(invWithLinks);
    });
  });

  it('auditBuiltHtml rejects absolute paths, missing assets, traversal, and missing version meta, and accepts valid relative HTML', () => {
    withTempDir('ashtide-rel-html-', (rootDir) => {
      const distDir = join(rootDir, 'dist');
      mkdirSync(join(distDir, 'assets'), { recursive: true });
      writeFileSync(join(distDir, 'assets', 'index-abc.js'), 'export {};', 'utf8');
      writeFileSync(join(distDir, 'assets', 'style-abc.css'), 'body{}', 'utf8');
      writeFileSync(join(rootDir, 'outside.js'), 'secret();', 'utf8');

      // 1. Missing index.html
      expect(auditBuiltHtml(distDir)).toEqual([
        expect.stringContaining('Missing built HTML entrypoint'),
      ]);

      // 2. Valid subpath-portable HTML passes with zero errors
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html>',
          '<html><head>',
          '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg%3E%3C/svg%3E" />',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<link rel="stylesheet" crossorigin href="./assets/style-abc.css" />',
          '<script type="module" crossorigin src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([]);

      // 3. Rejects absolute /assets/foo.js and /src/main.ts
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script type="module" src="/assets/foo.js"></script>',
          '<script type="module" src="/src/main.ts"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const absErrors = auditBuiltHtml(distDir);
      expect(absErrors.some((e) => e.includes('/assets/foo.js'))).toBe(true);
      expect(absErrors.some((e) => e.includes('/src/main.ts'))).toBe(true);

      // 4. Rejects missing ./assets/missing.js and ./assets/missing.css
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<link rel="stylesheet" href="./assets/missing.css" />',
          '<script type="module" src="./assets/missing.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const missingErrors = auditBuiltHtml(distDir);
      expect(missingErrors.some((e) => e.includes('./assets/missing.js'))).toBe(true);
      expect(missingErrors.some((e) => e.includes('./assets/missing.css'))).toBe(true);

      // 5. Rejects path traversal escaping distDir even when target exists
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script type="module" src="../outside.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const escapeErrors = auditBuiltHtml(distDir);
      expect(escapeErrors.some((e) => e.includes('escapes dist directory'))).toBe(true);

      // 6. Rejects missing ashtide-version meta
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const noMetaErrors = auditBuiltHtml(distDir);
      expect(noMetaErrors.some((e) => e.includes('ashtide-version'))).toBe(true);

      // 7. Rejects empty ashtide-version meta content
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="   " />',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const emptyMetaErrors = auditBuiltHtml(distDir);
      expect(emptyMetaErrors.some((e) => e.includes('Empty content attribute'))).toBe(true);

      // 8. Rejects absolute /assets/ references inside inline <script> and <style>
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<style>body { background: url("/assets/bg.png"); }</style>',
          '<script type="module">import "/assets/leak.js";</script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const inlineErrors = auditBuiltHtml(distDir);
      expect(inlineErrors.some((e) => e.includes('/assets/leak.js'))).toBe(true);
      expect(inlineErrors.some((e) => e.includes('/assets/bg.png'))).toBe(true);

      // 9. Adversarial HTML scanner regression cases:
      // 9a. Spoofed <meta name="ashtide-version"> inside inline <script> must NOT satisfy real meta requirement
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          `<script>const fake = '<meta name="ashtide-version" content="spoofed">';</script>`,
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([
        expect.stringContaining('Missing required <meta name="ashtide-version"'),
      ]);

      // 9b. Literal "<!--" or apostrophes inside <script> must NOT swallow subsequent forbidden tags
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          `<script>const s = "<!-- don't swallow";</script>`,
          '<script type="module" src="/assets/hidden.js"></script>',
          '<!-- trailing comment -->',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir).some((e) => e.includes('/assets/hidden.js'))).toBe(true);

      // 9c. Legitimate HTML-like string inside inline <script> must NOT produce false positives
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          `<script>const tpl = "<a href='/help'>help</a>";</script>`,
          '<script type="module" src="./assets/index-abc.js?v=1"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([]);

      // 9d. Multiple CSS @import & url() violations, srcset, poster, empty stylesheet href, and backslashes
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<link rel="stylesheet" href="" />',
          '<style>@import "/assets/a.css"; body { background: url(/assets/b.png); } p { background: url("/assets/c.png"); }</style>',
          '<script type="module">import "/assets/s1.js"; import("/src/s2.ts");</script>',
          '<script src=".\\assets\\index-abc.js"></script>',
          '</head><body>',
          '<img srcset="/assets/hi.png 2x, ./assets/missing.png 1x" />',
          '<video poster="/assets/poster.jpg"></video>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      );
      const multiErrors = auditBuiltHtml(distDir);
      expect(multiErrors.some((e) => e.includes('Empty href attribute'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('/assets/a.css'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('/assets/b.png'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('/assets/c.png'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('/assets/s1.js'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('/src/s2.ts'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('backslash path separator'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('/assets/hi.png'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('./assets/missing.png'))).toBe(true);
      expect(multiErrors.some((e) => e.includes('/assets/poster.jpg'))).toBe(true);

      // 9e. URL-encoded relative asset filename passes when file exists in dist
      writeFileSync(join(distDir, 'assets', 'my file.js'), 'export {};', 'utf8');
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script type="module" src="./assets/my%20file.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([]);

      // 9f. Query-only script src="?v=1" must be rejected as empty asset path
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script type="module" src="?v=1"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir).some((e) => e.includes('Empty asset path'))).toBe(true);

      // 9g. Directory symlink/junction inside dist pointing outside dist must be rejected
      const outsideDir = join(rootDir, 'outside-dir');
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(join(outsideDir, 'escaped.js'), 'console.log("escaped");', 'utf8');
      symlinkSync(
        outsideDir,
        join(distDir, 'assets', 'linked-out'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script type="module" src="./assets/linked-out/escaped.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir).some((e) => e.includes('escapes dist directory via symlink'))).toBe(
        true,
      );

      // 9h. [DEF-09] Inline <script> audit must respect word boundaries (no false positives on getFrom/reimport)
      //     and remain linear-time (no O(N^2) ReDoS backtracking on long whitespace after "import")
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          `<script>const a = "getFrom '/assets/bg.png' reimport '/src/main.ts'"; const b = getFrom("/assets/bg.png"); const c = from("/assets/c.js");</script>`,
          `<script>import${' '.repeat(40_000)};</script>`,
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const t0 = performance.now();
      const inlineBoundaryErrors = auditBuiltHtml(distDir);
      const elapsedMs = performance.now() - t0;
      expect(inlineBoundaryErrors).toEqual([]);
      expect(elapsedMs).toBeLessThan(150);

      // 9h2. [Audit R57 P1-1 & R58] auditBuiltHtml must catch single-quote, double-quote, and backtick
      //      dynamic/static imports (including after OXC rewrites quotes to backticks), without false-positiving
      //      on tagged template expressions like from`/assets/safe.js`
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script>const okTag = from`/assets/tagged-template.js`;</script>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([]);

      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          `<script>import('/assets/direct-single.js'); import("/src/direct-double.ts"); import(\`/assets/direct-backtick.js\`); import(\`/src/direct-backtick.ts\`);</script>`,
          `<script type="module">import '/assets/static-single.js'; import x from '/src/static-from.ts';</script>`,
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const directImportErrors = auditBuiltHtml(distDir);
      expect(directImportErrors.some((e) => e.includes('/assets/direct-single.js'))).toBe(true);
      expect(directImportErrors.some((e) => e.includes('/src/direct-double.ts'))).toBe(true);
      expect(directImportErrors.some((e) => e.includes('/assets/direct-backtick.js'))).toBe(true);
      expect(directImportErrors.some((e) => e.includes('/src/direct-backtick.ts'))).toBe(true);
      expect(directImportErrors.some((e) => e.includes('/assets/static-single.js'))).toBe(true);
      expect(directImportErrors.some((e) => e.includes('/src/static-from.ts'))).toBe(true);

      const minifiedLeakHtml = minifyInlineClassicScriptsInHtml(
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script>',
          '  var loadLeak = function () {',
          '    return import("/assets/oxc-backtick-leak.js");',
          '  };',
          '  window.__LOAD_LEAK__ = loadLeak;',
          '</script>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
      );
      expect(minifiedLeakHtml).toContain('import(`/assets/oxc-backtick-leak.js`)');
      writeFileSync(join(distDir, 'index.html'), minifiedLeakHtml, 'utf8');
      expect(
        auditBuiltHtml(distDir).some((e) => e.includes('/assets/oxc-backtick-leak.js')),
      ).toBe(true);

      // 9i. [DEF-04] extractBuiltHtmlMetaTags & validateHtmlIdentityMeta decode entities (single-pass), ignore spoofed script/title metas, flag duplicate conflicts, and handle HTML5 abrupt/bang comment closers
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<title><meta name="ashtide-version" content="spoof-in-title" /><script src="/assets/in-title.js"></script></title>',
          '<meta name="ashtide-version" content="v0.1.0+a&amp;b&quot;c&#39;d&lt;e&gt;&amp;quot;" />',
          '<meta name="ashtide-commit" content="00d4db5" />',
          '<meta name="ashtide-build-epoch" content="2026-12-07T00:00:00.000Z" />',
          `<script>const s = '<meta name="ashtide-version" content="spoof">';</script>`,
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([]);
      expect(extractBuiltHtmlMetaTags(distDir)).toEqual({
        version: `v0.1.0+a&b"c'd<e>&quot;`,
        commit: '00d4db5',
        buildEpoch: '2026-12-07T00:00:00.000Z',
        conflicts: [],
      });
      expect(
        validateHtmlIdentityMeta(distDir, {
          versionTag: `v0.1.0+a&b"c'd<e>&quot;`,
          shortSha: '00d4db5',
          buildDateIso: '2026-12-07T00:00:00.000Z',
        }),
      ).toEqual([]);
      expect(
        validateHtmlIdentityMeta(distDir, {
          versionTag: `v0.1.0+a&b"c'd<e>&quot;`,
          shortSha: 'fffffff',
          buildDateIso: '2026-12-07T00:00:00.000Z',
        }).some((e) => e.includes('ashtide-commit')),
      ).toBe(true);

      // HTML5 abrupt/bang comment closers (<!-->, <!--->, --!>) must NOT hide subsequent scripts or conflicting metas
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<meta name="ashtide-commit" content="00d4db5" />',
          '<meta name="ashtide-build-epoch" content="2026-12-07T00:00:00.000Z" />',
          '<!--><script type="module" src="/assets/abrupt-leak.js"></script><!-- -->',
          '<!-- bang --!><meta name="ashtide-version" content="v9.9.9" /><!-- -->',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(
        auditBuiltHtml(distDir).some((e) => e.includes('/assets/abrupt-leak.js')),
      ).toBe(true);
      expect(
        validateHtmlIdentityMeta(distDir, {
          versionTag: 'v0.1.0+00d4db5',
          shortSha: '00d4db5',
          buildDateIso: '2026-12-07T00:00:00.000Z',
        }).some((e) => e.includes('Conflicting duplicate')),
      ).toBe(true);

      // Conflicting duplicate meta tags reported
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<meta name="ashtide-version" content="v9.9.9" />',
          '<meta name="ashtide-commit" content="00d4db5" />',
          '<meta name="ashtide-build-epoch" content="2026-12-07T00:00:00.000Z" />',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(
        validateHtmlIdentityMeta(distDir, {
          versionTag: 'v9.9.9',
          shortSha: '00d4db5',
          buildDateIso: '2026-12-07T00:00:00.000Z',
        }).some((e) => e.includes('Conflicting duplicate')),
      ).toBe(true);

      // 9j. [Audit R148 #2] parseSrcsetUrls follows WHATWG HTML5 §4.8.4.3.7 uniformly:
      //     in-parens descriptors cannot hide root-absolute URLs, valid comma-bearing URLs stay intact,
      //     and no-space comma pairs are NOT split (matching browsers which fetch the single URL -> 404).
      expect(
        parseSrcsetUrls('./assets/index-abc.js, ./assets/style-abc.css 2x'),
      ).toEqual(['./assets/index-abc.js', './assets/style-abc.css']);
      expect(
        parseSrcsetUrls('./assets/index-abc.js,./assets/style-abc.css'),
      ).toEqual(['./assets/index-abc.js,./assets/style-abc.css']);
      expect(
        parseSrcsetUrls('./assets/ok.png (1,data:x),/assets/evil.png 2x'),
      ).toEqual(['./assets/ok.png', '/assets/evil.png']);
      expect(
        parseSrcsetUrls('https://res.cloudinary.com/demo/image/upload/w_400,f_auto/hero.png 1x, ./assets/index-abc.js 2x'),
      ).toEqual([
        'https://res.cloudinary.com/demo/image/upload/w_400,f_auto/hero.png',
        './assets/index-abc.js',
      ]);
      expect(
        parseSrcsetUrls('data:image/png;base64,iVBORw0KGgo=, /assets/leak.png 2x'),
      ).toEqual(['data:image/png;base64,iVBORw0KGgo=', '/assets/leak.png']);
      expect(
        parseSrcsetUrls('data:image/png;base64,iVBORw0KGgo= 1x, ./assets/index-abc.js 2x'),
      ).toEqual(['data:image/png;base64,iVBORw0KGgo=', './assets/index-abc.js']);
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body><img srcset="./assets/index-abc.js, ./assets/style-abc.css 2x" /></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([]);

      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<style>body { background: url("../outside.js"); } @import "../missing-import.css";</style>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body><img srcset="data:image/png;base64,iVBORw0KGgo=, /assets/leak.png 2x" /></body></html>',
        ].join('\n'),
        'utf8',
      );
      const srcsetAndStyleErrors = auditBuiltHtml(distDir);
      expect(srcsetAndStyleErrors.some((e) => e.includes('/assets/leak.png'))).toBe(true);
      expect(srcsetAndStyleErrors.some((e) => e.includes('../outside.js'))).toBe(true);
      // 9k. Finding #3: parseOpenTag must not truncate tag names at "_" (preventing <title_bar> swallowing HTML or <meta_fake> spoofing version), and auditHtmlAttributeUrl must independently validate poster, img[src], audio[src], and srcset relative paths
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta_fake name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<title_bar>Ashtide</title_bar>',
          '<script type="module" src="/assets/swallowed-leak.js"></script>',
          '<video poster="../outside-poster.js"></video>',
          '<audio src="../outside-audio.js"></audio>',
          '<img src="../outside-img.js" srcset="../outside-srcset.js 2x, ./missing-sprite.png 1x" />',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const htmlEdgeErrors = auditBuiltHtml(distDir);
      expect(htmlEdgeErrors.some((e) => e.includes('Missing required <meta name="ashtide-version"'))).toBe(true);
      expect(htmlEdgeErrors.some((e) => e.includes('/assets/swallowed-leak.js'))).toBe(true);
      expect(htmlEdgeErrors.some((e) => e.includes('../outside-poster.js'))).toBe(true);
      expect(htmlEdgeErrors.some((e) => e.includes('../outside-audio.js'))).toBe(true);
      expect(htmlEdgeErrors.some((e) => e.includes('../outside-img.js'))).toBe(true);
      expect(htmlEdgeErrors.some((e) => e.includes('../outside-srcset.js'))).toBe(true);
      expect(htmlEdgeErrors.some((e) => e.includes('./missing-sprite.png'))).toBe(true);
      expect(extractBuiltHtmlMetaTags(distDir).version).toBeUndefined();

      // [Audit R148 #2] In-parens srcset descriptor MUST NOT hide a subsequent /assets/evil.png root-absolute bypass,
      // and a valid comma-bearing external URL must NOT produce false missing-file errors.
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0" />',
          '<img srcset="./assets/index-abc.js (1,data:x),/assets/evil.png 2x" />',
          '<img srcset="https://res.cloudinary.com/demo/image/upload/w_400,f_auto/hero.png 1x" />',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const parensSrcsetErrors = auditBuiltHtml(distDir);
      expect(parensSrcsetErrors.some((e) => e.includes('/assets/evil.png'))).toBe(true);
      expect(parensSrcsetErrors.some((e) => e.includes('f_auto'))).toBe(false);

      // [Audit R148 #3] Case-exact asset & entrypoint checks, ADS colon guard, and intermediate in-dist symlink rejection
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0" />',
          '<script type="module" src="./assets/INDEX-ABC.JS"></script>',
          '<script type="module" src="./assets/index-abc.js:$DATA"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      const caseMismatchErrors = auditBuiltHtml(distDir);
      expect(caseMismatchErrors.length).toBeGreaterThan(0);
      expect(
        caseMismatchErrors.some((e) => /case mismatch|does not exist/i.test(e) && e.includes('INDEX-ABC.JS')),
      ).toBe(true);
      expect(
        caseMismatchErrors.some((e) => /non-portable/i.test(e) && e.includes(':$DATA')),
      ).toBe(true);

      const aliasDir = join(distDir, 'alias-assets');
      symlinkSync(join(distDir, 'assets'), aliasDir, process.platform === 'win32' ? 'junction' : 'dir');
      try {
        writeFileSync(
          join(distDir, 'index.html'),
          [
            '<!doctype html><html><head>',
            '<meta name="ashtide-version" content="v0.1.0" />',
            '<script type="module" src="./alias-assets/index-abc.js"></script>',
            '</head><body></body></html>',
          ].join('\n'),
          'utf8',
        );
        const interSymlinkErrors = auditBuiltHtml(distDir);
        expect(interSymlinkErrors.some((e) => /symlink/i.test(e) && e.includes('alias-assets'))).toBe(
          true,
        );
      } finally {
        rmSync(aliasDir, { force: true });
      }

      // Uppercase INDEX.HTML entrypoint must be rejected by both auditBuiltHtml and extractBuiltHtmlMetaTags
      const upperEntryDir = mkdtempSync(join(tmpdir(), 'ashtide-upper-index-'));
      try {
        writeFileSync(
          join(upperEntryDir, 'INDEX.HTML'),
          '<!doctype html><html><head><meta name="ashtide-version" content="v0.1.0" /></head><body></body></html>',
          'utf8',
        );
        const upperErrors = auditBuiltHtml(upperEntryDir);
        expect(upperErrors.length).toBeGreaterThan(0);
        expect(extractBuiltHtmlMetaTags(upperEntryDir).version).toBeUndefined();
      } finally {
        rmSync(upperEntryDir, { recursive: true, force: true });
      }

      // [Audit R148 #1] removeFromAfe must stop at the most recent null marker (O(N), NOT O(N^2))
      const afeStartMs = performance.now();
      scanHtmlDocument(`${'<object>'.repeat(12_000)}${'<a>'.repeat(12_000)}`, {});
      const afeElapsedMs = performance.now() - afeStartMs;
      expect(afeElapsedMs).toBeLessThan(1_000);

      // [Audit R148 #4] parseReproCliArgs rejects ASCII control chars before .trim()
      expect(() => parseReproCliArgs(['--out-dir=dist\r\n'])).toThrow(/control characters/i);
      expect(() => parseReproCliArgs(['--out-dir', '\tdist'])).toThrow(/control characters/i);

      // 9l. [Audit R64 P1-2] auditBuiltHtml & extractBuiltHtmlMetaTags MUST share HTML5 script-data
      //     double-escaped states (<!-- <script></script> -->) and <svg>/<math> foreign self-closing awareness
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<meta name="ashtide-commit" content="00d4db5" />',
          '<meta name="ashtide-build-epoch" content="2026-12-07T00:00:00.000Z" />',
          '<script>',
          '  var s = "<!-- <script></script> -->";',
          '  var fakeMeta = \'<meta name="ashtide-version" content="v9.9.9-spoof">\';',
          '  import("/assets/double-escaped-leak.js");',
          '</script>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</head><body></body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(
        auditBuiltHtml(distDir).some((e) => e.includes('/assets/double-escaped-leak.js')),
      ).toBe(true);
      expect(
        validateHtmlIdentityMeta(distDir, {
          versionTag: 'v0.1.0+00d4db5',
          shortSha: '00d4db5',
          buildDateIso: '2026-12-07T00:00:00.000Z',
        }),
      ).toEqual([]);

      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<meta name="ashtide-commit" content="00d4db5" />',
          '<meta name="ashtide-build-epoch" content="2026-12-07T00:00:00.000Z" />',
          '</head><body>',
          '<svg viewBox="0 0 16 16"><title/></svg>',
          '<meta name="ashtide-version" content="v9.9.9-spoofed" />',
          '<script type="module" src="/assets/unportable-after-svg-title.js"></script>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(
        auditBuiltHtml(distDir).some((e) => e.includes('/assets/unportable-after-svg-title.js')),
      ).toBe(true);
      expect(
        validateHtmlIdentityMeta(distDir, {
          versionTag: 'v0.1.0+00d4db5',
          shortSha: '00d4db5',
          buildDateIso: '2026-12-07T00:00:00.000Z',
        }).some((e) => e.includes('Conflicting duplicate')),
      ).toBe(true);

      // 9m. [Audit R65 P1/P2 & R73] Bare quotes in end tags (</div '>, </script ">, </title '>), leading '='
      //     attribute names (<div ==">">), <svg><script/>/<math><title/>, and unclosed <script> at EOF must
      //     never blind auditBuiltHtml or extractBuiltHtmlMetaTags
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<svg><script/><style/></svg>',
          '<math><title/></math>',
          '</head><body>',
          '<div></div \'><div =="><script src=\'/assets/inside-eq-attr.js\'></script>"><div =src="/assets/not-a-src.js"></div><script type="module" src="/assets/after-bare-div.js"></script>',
          '<script>var ok = 1;</script "><script type="module" src="/assets/after-bare-script.js"></script>',
          '<title>T</title \'><script type="module" src="/assets/after-bare-title.js"></script>',
          '<script>import("/assets/unclosed-eof.js");',
        ].join('\n'),
        'utf8',
      );
      const r65AuditErrors = auditBuiltHtml(distDir);
      expect(r65AuditErrors.some((e) => e.includes('Missing required <meta name="ashtide-version"'))).toBe(
        true,
      );
      expect(r65AuditErrors.some((e) => e.includes('/assets/inside-eq-attr.js'))).toBe(false);
      expect(r65AuditErrors.some((e) => e.includes('/assets/not-a-src.js'))).toBe(false);
      expect(r65AuditErrors.some((e) => e.includes('/assets/after-bare-div.js'))).toBe(true);
      expect(r65AuditErrors.some((e) => e.includes('/assets/after-bare-script.js'))).toBe(true);
      expect(r65AuditErrors.some((e) => e.includes('/assets/after-bare-title.js'))).toBe(true);
      expect(r65AuditErrors.some((e) => e.includes('/assets/unclosed-eof.js'))).toBe(true);
      expect(extractBuiltHtmlMetaTags(distDir).version).toBeUndefined();

      // Unclosed start tag at EOF (unclosed quote, closed quote, trailing space, trailing '=') MUST NOT emit a valid <meta>
      for (const unclosedMetaHtml of [
        '<!doctype html><html><head><meta name="ashtide-version" content="v0.1.0+unclosed',
        '<!doctype html><html><head><meta name="ashtide-version" content="v0.1.0+unclosed"',
        '<!doctype html><html><head><meta name="ashtide-version" content="v0.1.0+unclosed" ',
        '<!doctype html><html><head><meta name="ashtide-version" content="v0.1.0+unclosed" data-x=',
      ]) {
        writeFileSync(join(distDir, 'index.html'), unclosedMetaHtml, 'utf8');
        expect(
          auditBuiltHtml(distDir).some((e) => e.includes('Missing required <meta name="ashtide-version"')),
        ).toBe(true);
        expect(extractBuiltHtmlMetaTags(distDir).version).toBeUndefined();
      }

      // 9n. [Audit R73 & R74 P1-1..P2-2] Foreign-content inline <script>/<style> (incl. nested/cross-nested,
      //     child/unmatched tags, bare '<', CDATA vs entities, &apos;/numeric refs) + non-vacuous breakout &
      //     integration-point unwinding tests (using HTML-vs-foreign differentiating `<script>var s="<!--";</script>`)
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '<meta name="ashtide-commit" content="00d4db5" />',
          '<meta name="ashtide-build-epoch" content="2026-12-07T00:00:00.000Z" />',
          '</head><body>',
          '<svg><meta name="ashtide-version" content="v9.9.9-svg-breakout-conflict" />',
          '<svg><style>@import "/assets/svg-inline-leak.css"; rect{background:url("/assets/svg-inline-bg.png")}</style><script>import("/assets/svg-inline-leak.js");</script><script><![CDATA[ import("/assets/svg-cdata-leak.js"); ]]></script><script>import(&quot;/assets/svg-entity-leak.js&quot;);</script></svg>',
          '<svg><script><desc>x</desc>import("/assets/r74-after-desc.js");</script></svg>',
          '<svg><script><svg></svg>import("/assets/r74-after-inner-svg.js");</script></svg>',
          '<svg><style><desc>x</desc>@import "/assets/r74-after-desc.css";</style></svg>',
          '<svg><style><script>import("/assets/r74-script-in-style.js");</script>@import "/assets/r74-outer-style.css";</style></svg>',
          '<svg><script><style>@import "/assets/r74-style-in-script.css";</style>import("/assets/r74-outer-script.js");</script></svg>',
          '<svg><script><script>var a=1;</script>import("/assets/r74-after-nested-script.js");</script></svg>',
          '<svg><script>import(<g/>"/assets/r74-child-tag-split.js");</script></svg>',
          '<svg><script>import(</g>"/assets/r74-unmatched-close-split.js");</script></svg>',
          '<svg><style>body{background:url(<g/>"/assets/r74-style-tag-split.png")}</style></svg>',
          '<svg><script>var x = 1 < 2; import("/assets/r74-bare-lt.js");</script></svg>',
          '<svg><script>import(&apos;/assets/r74-apos.js&apos;);</script></svg>',
          '<svg><script>import(&#34;/assets/r74-dec.js&#34;);</script></svg>',
          '<svg><script>import("&#47;assets/r74-slash.js");</script></svg>',
          '<svg><style>@import &#x22;/assets/r74-hex.css&#x22;;</style></svg>',
          '<svg><script><![CDATA[ import( ]]>&quot;/assets/r74-mixed-cdata.js&quot;);</script></svg>',
          '<svg><foreignObject><div><svg><script>import("/assets/r74-div-closes-inner-svg-script.js");</div></foreignObject></svg>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      );
      const r73AuditErrors = auditBuiltHtml(distDir);
      for (const expectedLeak of [
        '/assets/svg-inline-leak.css',
        '/assets/svg-inline-bg.png',
        '/assets/svg-inline-leak.js',
        '/assets/svg-cdata-leak.js',
        '/assets/svg-entity-leak.js',
        '/assets/r74-after-desc.js',
        '/assets/r74-after-inner-svg.js',
        '/assets/r74-after-desc.css',
        '/assets/r74-script-in-style.js',
        '/assets/r74-outer-style.css',
        '/assets/r74-style-in-script.css',
        '/assets/r74-outer-script.js',
        '/assets/r74-after-nested-script.js',
        '/assets/r74-child-tag-split.js',
        '/assets/r74-unmatched-close-split.js',
        '/assets/r74-style-tag-split.png',
        '/assets/r74-bare-lt.js',
        '/assets/r74-apos.js',
        '/assets/r74-dec.js',
        '/assets/r74-slash.js',
        '/assets/r74-hex.css',
        '/assets/r74-mixed-cdata.js',
        '/assets/r74-div-closes-inner-svg-script.js',
      ]) {
        expect(
          r73AuditErrors.some((e) => e.includes(expectedLeak)),
          `expected auditBuiltHtml to detect ${expectedLeak}`,
        ).toBe(true);
      }
      expect(
        validateHtmlIdentityMeta(distDir, {
          versionTag: 'v0.1.0+00d4db5',
          shortSha: '00d4db5',
          buildDateIso: '2026-12-07T00:00:00.000Z',
        }).some((e) => e.includes('Conflicting duplicate')),
      ).toBe(true);

      // Isolated HTML-vs-foreign differentiating breakout & unwinding probes:
      // In foreign mode `<script>var s = "<!--";</script>` starts an HTML comment that swallows the
      // following `<script src="/assets/...">` to EOF; only proper HTML breakout/unwinding detects it.
      for (const [probeName, bodySnippet, expectedLeak] of [
        [
          'svg-div-breakout',
          '<svg><div><script>var s = "<!--";</script><script src="/assets/r74-svg-div.js"></script>',
          '/assets/r74-svg-div.js',
        ],
        [
          'svg-font-color-breakout',
          '<svg><font color="red"><script>var s = "<!--";</script><script src="/assets/r74-svg-font-color.js"></script>',
          '/assets/r74-svg-font-color.js',
        ],
        [
          'svg-font-face-breakout',
          '<svg><font face="sans"><script>var s = "<!--";</script><script src="/assets/r74-svg-font-face.js"></script>',
          '/assets/r74-svg-font-face.js',
        ],
        [
          'svg-font-size-breakout',
          '<svg><font size="3"><script>var s = "<!--";</script><script src="/assets/r74-svg-font-size.js"></script>',
          '/assets/r74-svg-font-size.js',
        ],
        [
          'svg-close-p-breakout',
          '<svg></p><script>var s = "<!--";</script><script src="/assets/r74-svg-close-p.js"></script>',
          '/assets/r74-svg-close-p.js',
        ],
        [
          'svg-close-br-breakout',
          '<svg></br><script>var s = "<!--";</script><script src="/assets/r74-svg-close-br.js"></script>',
          '/assets/r74-svg-close-br.js',
        ],
        [
          'math-mi-mglyph-end',
          '<math><mi><mglyph></math><script>var s = "<!--";</script><script src="/assets/r74-after-mglyph.js"></script>',
          '/assets/r74-after-mglyph.js',
        ],
        [
          'math-mi-direct-end',
          '<math><mi></math><mglyph><script>var s = "<!--";</script><script src="/assets/r74-after-math-mi.js"></script>',
          '/assets/r74-after-math-mi.js',
        ],
        [
          'svg-title-direct-end',
          '<svg><title></svg></title><script>var s = "<!--";</script><script src="/assets/r74-after-svg-title.js"></script>',
          '/assets/r74-after-svg-title.js',
        ],
        [
          'svg-desc-direct-end',
          '<svg><desc></svg></desc><script>var s = "<!--";</script><script src="/assets/r74-after-svg-desc.js"></script>',
          '/assets/r74-after-svg-desc.js',
        ],
        [
          'svg-fo-direct-end',
          '<svg><foreignObject></svg></foreignObject><script>var s = "<!--";</script><script src="/assets/r74-after-svg-fo.js"></script>',
          '/assets/r74-after-svg-fo.js',
        ],
        [
          'math-ann-direct-end',
          '<math><annotation-xml encoding="text/html"></math><mglyph><script>var s = "<!--";</script><script src="/assets/r74-after-math-ann.js"></script>',
          '/assets/r74-after-math-ann.js',
        ],
        [
          'fo-closed-div-end',
          '<svg><foreignObject><div></div><math></svg><script>var s = "<!--";</script><script src="/assets/r74-after-closed-div.js"></script>',
          '/assets/r74-after-closed-div.js',
        ],
        [
          'fo-void-br-end',
          '<svg><foreignObject><br><math></svg><script>var s = "<!--";</script><script src="/assets/r74-after-void-br.js"></script>',
          '/assets/r74-after-void-br.js',
        ],
        [
          'fo-p-breakout-reprocess-end',
          '<svg><foreignObject><p><svg></p><math></svg><script>var s = "<!--";</script><script src="/assets/r74-after-fo-p-breakout.js"></script>',
          '/assets/r74-after-fo-p-breakout.js',
        ],
        // [Audit R86 P1 #1] WHATWG §13.2.6.5: </p> and </br> stop at integration points (staying foreign),
        // while non-integration foreign nodes break out to HTML mode
        [
          'r86-fo-bare-close-p-stays-foreign',
          '<svg><foreignObject></p></foreignObject><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r86-fo-close-p.js");</script></svg>',
          '/assets/r86-fo-close-p.js',
        ],
        [
          'r86-fo-inner-svg-close-p-stays-foreign',
          '<svg><foreignObject><svg></p></foreignObject><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r86-fo-inner-svg-close-p.js");</script></svg>',
          '/assets/r86-fo-inner-svg-close-p.js',
        ],
        [
          'r86-svg-title-close-p-stays-foreign',
          '<svg><title></p></title><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r86-title-close-p.js");</script></svg>',
          '/assets/r86-title-close-p.js',
        ],
        [
          'r86-svg-desc-close-br-stays-foreign',
          '<svg><desc></br></desc><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r86-desc-close-br.js");</script></svg>',
          '/assets/r86-desc-close-br.js',
        ],
        [
          'r86-non-ip-close-p-breaks-out',
          '<svg><g></p></g><script>var s = "<!--";</script><script src="/assets/r86-non-ip-close-p.js"></script>',
          '/assets/r86-non-ip-close-p.js',
        ],
        // [Audit R86 P1 #2] CDATA directly inside foreign integration points (ns !== 'html')
        [
          'r86-cdata-on-integration-point',
          '<svg><foreignObject><![CDATA[ > <plaintext> ]]></foreignObject></svg><script src="/assets/r86-cdata-fo-bypass.js"></script>',
          '/assets/r86-cdata-fo-bypass.js',
        ],
        // [Audit R86 P1 #3] Adoption Agency Algorithm preserves intervening formatting elements before furthestBlock & handles >3 limit
        [
          'r86-aaa-intervening-formatting',
          '<svg><foreignObject><b><i><div></b></div><math></svg><plaintext></math><script src="/assets/r86-aaa-bypass.js"></script>',
          '/assets/r86-aaa-bypass.js',
        ],
        [
          'r86-aaa-inner-limit-removal',
          '<svg><foreignObject><b><u><i><em><s><div></b></div></s></em></i><math></svg><script>var s = "<!--";</script><script src="/assets/r86-aaa-limit-real.js"></script>',
          '/assets/r86-aaa-limit-real.js',
        ],
        // [Audit R87 P0 #1] Top-level <div><svg></div> unwinds <svg> back to HTML mode
        [
          'r87-p0-top-div-unwinds-svg',
          '<div><svg></div><script><![CDATA[ </script><script src="/assets/p0-top-div-bypass.js"></script> ]]></script></svg>',
          '/assets/p0-top-div-bypass.js',
        ],
        // [Audit R87 P1 #2] Table-clearing helpers pop foreign nodes too until HTML table/tbody/tr
        [
          'r87-p1-table-clear-across-foreign',
          '<svg><foreignObject><table><tr><td><svg><foreignObject><tr></tr></foreignObject><script><![CDATA[ </script><script src="/assets/p1-table-clear-bypass.js"></script> ]]></script></svg>',
          '/assets/p1-table-clear-bypass.js',
        ],
        // [Audit R87 P1 #3] AFE reconstruction on character tokens & void HTML elements (<br>)
        [
          'r87-p1-afe-reconstruct-on-text',
          '<svg><foreignObject><p><b></p>x</foreignObject><script><![CDATA[ </script><script src="/assets/p1-afe-text-bypass.js"></script> ]]></script></svg>',
          '/assets/p1-afe-text-bypass.js',
        ],
        [
          'r87-p1-afe-reconstruct-on-void-br',
          '<svg><foreignObject><p><b></p><br></foreignObject><script><![CDATA[ </script><script src="/assets/p1-afe-br-bypass.js"></script> ]]></script></svg>',
          '/assets/p1-afe-br-bypass.js',
        ],
        // [Audit R87 P1 #4] Table <col> and <colgroup> auto-closing
        [
          'r87-p1-table-col-closes-cell',
          '<svg><foreignObject><table><tr><td><col><svg></td><script><![CDATA[ var s = "</script>"; ]]>import("/assets/p1-col-bypass.js");</script></svg>',
          '/assets/p1-col-bypass.js',
        ],
        [
          'r87-p1-table-colgroup-closed-by-svg',
          '<svg><foreignObject><table><colgroup><svg></colgroup><script><![CDATA[ var s = "</script>"; ]]>import("/assets/p1-colgroup-bypass.js");</script></svg>',
          '/assets/p1-colgroup-bypass.js',
        ],
        // [Audit R87 P1 #5] Nested <form> inside <template> is permitted and pushed onto open stack
        [
          'r87-p1-nested-form-inside-template',
          '<svg><foreignObject><template><form><form><svg></form><svg></form><script><![CDATA[ </script></template><script src="/assets/p1-form-template-bypass.js"></script> ]]></script></foreignObject></svg>',
          '/assets/p1-form-template-bypass.js',
        ],
        // [Audit R87 P2 #9] CSS-string-aware comment stripping in <style> and inline style="..."
        [
          'r87-p2-css-string-comment-style-tag',
          '<style>.a{content:"/*"} .b{background:url("/assets/p2-css-string-bypass.png")} .c{content:"*/"}</style>',
          '/assets/p2-css-string-bypass.png',
        ],
        [
          'r87-p2-css-string-comment-inline-attr',
          '<div style="content:\'/*\';background:url(\'/assets/p2-inline-css-string-bypass.png\');content:\'*/\'"></div>',
          '/assets/p2-inline-css-string-bypass.png',
        ],
        // [Audit R88 P1 #1] </form> outside <template> removes only <form>, preserving <div>/<svg> children
        [
          'r88-p1-close-form-preserves-div',
          '<form><div></form><svg></div><script><![CDATA[ </script><script src="/assets/r88-form-div-bypass.js"></script> ]]></script></svg>',
          '/assets/r88-form-div-bypass.js',
        ],
        [
          'r88-p1-close-form-preserves-svg',
          '<form><svg></form><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r88-form-svg-bypass.js");</script></svg>',
          '/assets/r88-form-svg-bypass.js',
        ],
        // [Audit R88 P1 #2] <keygen> and HTML <image> reconstruct AFE
        [
          'r88-p1-afe-reconstruct-keygen',
          '<svg><foreignObject><p><b></p><keygen></foreignObject><script><![CDATA[ </script><script src="/assets/r88-afe-keygen.js"></script> ]]></script></svg>',
          '/assets/r88-afe-keygen.js',
        ],
        [
          'r88-p1-afe-reconstruct-html-image',
          '<svg><foreignObject><p><b></p><image></foreignObject><script><![CDATA[ </script><script src="/assets/r88-afe-image.js"></script> ]]></script></svg>',
          '/assets/r88-afe-image.js',
        ],
        // [Audit R88 P1 #3] Ignored nested <form> outside <template> must NOT auto-close <p>
        [
          'r88-p1-ignored-nested-form-keeps-p',
          '<form><svg><foreignObject><p><form></foreignObject><script><![CDATA[ </script><script src="/assets/r88-nested-form-p.js"></script> ]]></script></svg></form>',
          '/assets/r88-nested-form-p.js',
        ],
        // [Audit R88 P1 #4] <table> is NOT an AFE marker (foster-parented <b> survives </table>)
        [
          'r88-p1-table-not-afe-marker',
          '<svg><foreignObject><table><b></table>x</foreignObject><script><![CDATA[ </script><script src="/assets/r88-table-afe.js"></script> ]]></script></svg>',
          '/assets/r88-table-afe.js',
        ],
        // [Audit R88 P1 #5] <a> and <nobr> start tags do not leak phantom AFE entries
        [
          'r88-p1-a-start-nonlive-afe',
          '<svg><foreignObject><p><a></p><a></a></foreignObject><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r88-a-afe.js");</script></svg>',
          '/assets/r88-a-afe.js',
        ],
        [
          'r88-p1-nobr-start-nonlive-afe',
          '<svg><foreignObject><p><nobr></p><nobr></nobr></foreignObject><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r88-nobr-afe.js");</script></svg>',
          '/assets/r88-nobr-afe.js',
        ],
        // [Audit R88 P2 #6] Non-empty CDATA in HTML integration point & <xmp> reconstruct AFE
        [
          'r88-p2-cdata-ip-reconstructs-afe',
          '<svg><foreignObject><p><b></p><![CDATA[x]]></foreignObject><script><![CDATA[ </script><script src="/assets/r88-cdata-afe.js"></script> ]]></script></svg>',
          '/assets/r88-cdata-afe.js',
        ],
        [
          'r88-p2-xmp-reconstructs-afe',
          '<svg><foreignObject><p><b></p><xmp></xmp></foreignObject><script><![CDATA[ </script><script src="/assets/r88-xmp-afe.js"></script> ]]></script></svg>',
          '/assets/r88-xmp-afe.js',
        ],
        // [Audit R88 P2 #8] CSS escaped CRLF in strings & /* inside unquoted url(...)
        [
          'r88-p2-css-escaped-crlf-string',
          '<style>.a { content: "x\\\r\n/*"; background: url(/assets/r88-crlf-bypass.png); }</style>',
          '/assets/r88-crlf-bypass.png',
        ],
        [
          'r88-p2-css-unquoted-url-slash-star',
          '<style>.a { background: url(https://example.com/*); background: url(/assets/r88-url-star-bypass.png); }</style>',
          '/assets/r88-url-star-bypass.png',
        ],
        // [Audit R88 Re-Audit P1 #2] Form element pointer survives ancestor </div> pop until </form>
        [
          'r88-p1-stale-form-pointer-after-div-pop',
          '<div><form></div><svg><foreignObject><p><form></form></foreignObject><script><![CDATA[ </script><script src="/assets/r88-stale-form-ptr.js"></script> ]]></script></svg>',
          '/assets/r88-stale-form-ptr.js',
        ],
        // [Audit R89 P1 #1] WHATWG §13.2.6.4.16/17 ("in select" / "in select in table"): disallowed start/end tags ignored
        [
          'r89-p1-select-ignores-style',
          '<select><style><script src="/assets/r89-select-style.js"></script></style></select>',
          '/assets/r89-select-style.js',
        ],
        [
          'r89-p1-select-ignores-plaintext',
          '<select><plaintext><script src="/assets/r89-select-plaintext.js"></script></select>',
          '/assets/r89-select-plaintext.js',
        ],
        [
          'r89-p1-select-ignores-xmp',
          '<select><xmp><script src="/assets/r89-select-xmp.js"></script></xmp></select>',
          '/assets/r89-select-xmp.js',
        ],
        [
          'r89-p1-select-ignores-div-end-tag',
          '<div><select></div><style><script src="/assets/r89-select-div-end.js"></script></style></select>',
          '/assets/r89-select-div-end.js',
        ],
        [
          'r89-p1-select-in-table-tr-breakout',
          '<table><tr><td><select><tr><td><script src="/assets/r89-select-table-breakout.js"></script></td></tr></table>',
          '/assets/r89-select-table-breakout.js',
        ],
        // [Audit R89 P1 #3] CSS Syntax Level 3 tokenizer: zero-ws @import, escaped quotes & hex escapes
        [
          'r89-p1-css-zero-ws-import-dq',
          '<style>@import"/assets/r89-zero-ws-dq.css";</style>',
          '/assets/r89-zero-ws-dq.css',
        ],
        [
          'r89-p1-css-zero-ws-import-sq',
          "<style>@import'/src/r89-zero-ws-sq.css';</style>",
          '/src/r89-zero-ws-sq.css',
        ],
        [
          'r89-p1-css-escaped-quote-url',
          '<style>body{background:url("/assets/a\\"b.png")}</style>',
          '/assets/a"b.png',
        ],
        [
          'r89-p1-css-escaped-quote-inline-style',
          `<div style="background:url('/assets/a\\'b.png')"></div>`,
          "/assets/a'b.png",
        ],
        [
          'r89-p1-css-escaped-quote-import',
          '<style>@import "/assets/a\\"b.css";</style>',
          '/assets/a"b.css',
        ],
        [
          'r89-p1-css-hex-escape-import-and-url',
          '<style>@\\69mport "/assets/r89-esc-import.css";</style>',
          '/assets/r89-esc-import.css',
        ],
        [
          'r89-p1-css-hex-escape-slash-url',
          '<style>.a{background:url("\\2f assets/r89-esc-slash.png")}</style>',
          '/assets/r89-esc-slash.png',
        ],
        [
          'r89-re-css-bad-url-escaped-rparen',
          '<style>.a{background:url(bad \\) ");}.b{background:url(/assets/r89-bad-url-bypass.png);}</style>',
          '/assets/r89-bad-url-bypass.png',
        ],
        // [Audit R89 P2 #4] Foreign integration point MUST NOT insert AFE null marker (inner <a> evicts outer <a>)
        [
          'r89-p2-fo-no-afe-marker-evicts-outer-a',
          '<a><svg><foreignObject><a></a></foreignObject></svg><svg><g></a><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r89-fo-afe-a.js");</script></svg>',
          '/assets/r89-fo-afe-a.js',
        ],
        // [Audit R89 P3 #2] Entity-decoded rel attribute on empty-href <link>
        [
          'r89-p3-link-encoded-rel-empty-href',
          '<link rel="&#115;tylesheet" href="">',
          'Empty href attribute on <link',
        ],
        // [Audit R86 P1 #4] SVG xlink:href, <object data>, and inline style="...url(...)..."
        [
          'r86-svg-script-xlink-href',
          '<svg><script xlink:href="/assets/r86-xlink.js"></script></svg>',
          '/assets/r86-xlink.js',
        ],
        [
          'r86-svg-image-xlink-href',
          '<svg><image xlink:href="/assets/r86-xlink.png"/></svg>',
          '/assets/r86-xlink.png',
        ],
        [
          'r86-inline-style-attr-url',
          '<div style="background:url(\'/assets/r86-inline-style.png\')"></div>',
          '/assets/r86-inline-style.png',
        ],
        [
          'r86-object-data-attr',
          '<object data="/assets/r86-object-data.svg"></object>',
          '/assets/r86-object-data.svg',
        ],
        // [Audit R86 P1 #5a-5d] Table caption/implicit tbody/tr/cell closing, </template> full stack, <select> auto-close on <input>/<textarea>
        [
          'r86-table-caption-closed-by-tr',
          '<svg><foreignObject><table><caption><tr><td><svg></caption><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r86-caption-bypass.js");</script></svg>',
          '/assets/r86-caption-bypass.js',
        ],
        [
          'r86-table-implicit-tbody',
          '<svg><foreignObject><table><tr><td><svg></tbody><script>var s = "<!--";</script><script src="/assets/r86-implicit-tbody.js"></script>',
          '/assets/r86-implicit-tbody.js',
        ],
        [
          'r86-table-implicit-tr',
          '<svg><foreignObject><table><td><svg></tr><script>var s = "<!--";</script><script src="/assets/r86-implicit-tr.js"></script>',
          '/assets/r86-implicit-tr.js',
        ],
        [
          'r86-table-tbody-closes-cell',
          '<svg><foreignObject><table><tr><td><tbody><svg></td><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r86-tbody-cell-bypass.js");</script></svg>',
          '/assets/r86-tbody-cell-bypass.js',
        ],
        [
          'r86-template-close-across-table',
          '<svg><foreignObject><template><table><svg></template><script>var s = "<!--";</script><script src="/assets/r86-template-bypass.js"></script>',
          '/assets/r86-template-bypass.js',
        ],
        [
          'r86-select-closed-by-input',
          '<svg><foreignObject><select><input><math></svg><script>var s = "<!--";</script><script src="/assets/r86-select-input.js"></script>',
          '/assets/r86-select-input.js',
        ],
        [
          'r86-select-closed-by-textarea',
          '<svg><foreignObject><select><textarea></textarea><math></svg><script>var s = "<!--";</script><script src="/assets/r86-select-textarea.js"></script>',
          '/assets/r86-select-textarea.js',
        ],
        // [Audit R86 P2 #6] AFE reconstruction on <svg>/<math> start tags after </p>/<hr>
        [
          'r86-afe-reconstruct-on-math',
          '<svg><foreignObject><p><b><hr><math></svg><plaintext></math><script src="/assets/r86-afe-bypass.js"></script>',
          '/assets/r86-afe-bypass.js',
        ],
        // [Audit R75 P1-2] Integration-point & HTML special/table scope barriers prevent false unwinding
        [
          'r75-desc-scope-barrier',
          '<svg><foreignObject><div><svg><desc></div></desc><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r75-desc-barrier-bypass.js");</script></svg>',
          '/assets/r75-desc-barrier-bypass.js',
        ],
        [
          'r75-special-div-barrier-for-span',
          '<svg><foreignObject><span><div><svg></span><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r75-span-barrier-bypass.js");</script></svg>',
          '/assets/r75-span-barrier-bypass.js',
        ],
        [
          'r75-table-scope-barrier-for-div',
          '<svg><foreignObject><div><table><tr><td><svg></div><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r75-table-barrier-bypass.js");</script></svg>',
          '/assets/r75-table-barrier-bypass.js',
        ],
        // [Audit R75 P1-3] MathML <annotation-xml><svg> switches namespace to SVG
        [
          'r75-math-ann-svg-script',
          '<math><annotation-xml><svg><script>import("/assets/r75-math-ann-svg-leak.js");</script></svg></annotation-xml></math>',
          '/assets/r75-math-ann-svg-leak.js',
        ],
        [
          'r75-math-ann-svg-style',
          '<math><annotation-xml><svg><style>@import "/assets/r75-math-ann-svg-leak.css";</style></svg></annotation-xml></math>',
          '/assets/r75-math-ann-svg-leak.css',
        ],
        // [Audit R75 P2-1] <p> auto-closing in button scope across inline <span> (on <div> and <xmp>)
        [
          'r75-p-span-div-autoclose',
          '<svg><foreignObject><p><span><div></div><math></svg><script>var s = "<!--";</script><script src="/assets/r75-p-span-div.js"></script>',
          '/assets/r75-p-span-div.js',
        ],
        [
          'r75-p-span-xmp-autoclose',
          '<svg><foreignObject><p><span><xmp></xmp><math></svg><script>var s = "<!--";</script><script src="/assets/r75-p-span-xmp.js"></script>',
          '/assets/r75-p-span-xmp.js',
        ],
        // [Audit R75 P2-2] Entity-decoded annotation-xml[encoding="text&#47;html"]
        [
          'r75-ann-xml-encoded-html',
          '<math><annotation-xml encoding="text&#47;html"><script>var s = "<!--";</script><script src="/assets/r75-ann-encoded.js"></script>',
          '/assets/r75-ann-encoded.js',
        ],
        // [Audit R77 P1-1] Semicolon-less numeric refs & HTML5 ASCII named entities (&sol;, &commat;, &quot, etc.)
        [
          'r77-ann-xml-nosemi-dec',
          '<math><annotation-xml encoding="text&#47html"><script>var s = "<!--";</script><script src="/assets/r77-ann-nosemi.js"></script>',
          '/assets/r77-ann-nosemi.js',
        ],
        [
          'r77-ann-xml-sol-named',
          '<math><annotation-xml encoding="text&sol;html"><script>var s = "<!--";</script><script src="/assets/r77-ann-sol.js"></script>',
          '/assets/r77-ann-sol.js',
        ],
        [
          'r77-svg-script-nosemi-slash',
          '<svg><script>import("&#47assets/r77-nosemi-slash.js");</script></svg>',
          '/assets/r77-nosemi-slash.js',
        ],
        [
          'r77-svg-script-nosemi-quotes',
          '<svg><script>import(&#34/assets/r77-nosemi-quote.js&#34);</script></svg>',
          '/assets/r77-nosemi-quote.js',
        ],
        [
          'r77-svg-script-sol-named',
          '<svg><script>import("&sol;assets/r77-sol.js");</script></svg>',
          '/assets/r77-sol.js',
        ],
        [
          'r77-svg-style-commat-named',
          '<svg><style>&commat;import "/assets/r77-commat.css";</style></svg>',
          '/assets/r77-commat.css',
        ],
        // [Audit R77 P1-2] Foreign scope barriers do NOT block table-scope end-tag delegation (</table>, </td>)
        [
          'r77-table-delegation-across-desc',
          '<svg><foreignObject><table><tr><td><svg><desc><svg></table><script>var s = "<!--";</script><script src="/assets/r77-table-desc.js"></script>',
          '/assets/r77-table-desc.js',
        ],
        [
          'r77-td-delegation-across-desc',
          '<svg><foreignObject><table><tr><td><svg><desc><svg></td><script>var s = "<!--";</script><script src="/assets/r77-td-desc.js"></script>',
          '/assets/r77-td-desc.js',
        ],
        // [Audit R77 P1-3] List-item scope barriers (ol/ul) prevent false </li> unwinding
        [
          'r77-li-ul-scope-barrier',
          '<svg><foreignObject><li><ul><svg></li><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r77-li-ul-bypass.js");</script></svg>',
          '/assets/r77-li-ul-bypass.js',
        ],
        [
          'r77-li-ol-scope-barrier',
          '<svg><foreignObject><li><ol><svg></li><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r77-li-ol-bypass.js");</script></svg>',
          '/assets/r77-li-ol-bypass.js',
        ],
        // [Audit R77 P1-4] Ignored/non-stacking HTML tags & out-of-table tags must not create phantom barriers
        [
          'r77-head-non-stacking',
          '<svg><foreignObject><head><math></svg><script>var s = "<!--";</script><script src="/assets/r77-head-fo.js"></script>',
          '/assets/r77-head-fo.js',
        ],
        [
          'r77-image-non-stacking',
          '<svg><foreignObject><image><math></svg><script>var s = "<!--";</script><script src="/assets/r77-image-fo.js"></script>',
          '/assets/r77-image-fo.js',
        ],
        [
          'r77-stray-td-non-stacking',
          '<svg><foreignObject><td><math></svg><script>var s = "<!--";</script><script src="/assets/r77-stray-td-fo.js"></script>',
          '/assets/r77-stray-td-fo.js',
        ],
        // [Audit R77 P2-1] Complete <p>-closing tags (<center>, <li>) and h1-h6 cross-closing
        [
          'r77-p-center-autoclose',
          '<svg><foreignObject><p><center></center><math></svg><script>var s = "<!--";</script><script src="/assets/r77-p-center.js"></script>',
          '/assets/r77-p-center.js',
        ],
        [
          'r77-h1-h2-cross-close',
          '<svg><foreignObject><h1><svg></h2><script>var s = "<!--";</script><script src="/assets/r77-h1-h2.js"></script>',
          '/assets/r77-h1-h2.js',
        ],
        // [Audit R77 P2-2 & R78 P1-1] WHATWG §13.2.6.4.7 Adoption Agency Algorithm:
        // <b><div></b></div> empties openHtmlStack; <b><div><svg></b> exits <svg> to <div> (HTML mode);
        // <b><span><div></b></div> removes non-formatting <span>; <b><div><span></b><svg></span> pops trailing <span>
        [
          'r77-aaa-b-div-close',
          '<svg><foreignObject><b><div></b></div><math></svg><script>var s = "<!--";</script><script src="/assets/r77-aaa-b-div.js"></script>',
          '/assets/r77-aaa-b-div.js',
        ],
        [
          'r78-aaa-b-div-svg-exits-to-html',
          '<svg><foreignObject><b><div><svg></b><script>var s = "<!--";</script><script src="/assets/r78-aaa-b-div-svg.js"></script>',
          '/assets/r78-aaa-b-div-svg.js',
        ],
        [
          'r78-aaa-removes-between-span',
          '<svg><foreignObject><b><span><div></b></div><math></svg><script>var s = "<!--";</script><script src="/assets/r78-aaa-between-span.js"></script>',
          '/assets/r78-aaa-between-span.js',
        ],
        [
          'r78-aaa-pops-trailing-span',
          '<svg><foreignObject><b><div><span></b><svg></span><script><![CDATA[ var s = "</script>"; ]]>import("/assets/r78-aaa-trailing-span.js");</script></svg>',
          '/assets/r78-aaa-trailing-span.js',
        ],
        // [Audit R78 P1-2] Table-scope end tags unwind across nested integration points with open HTML children
        [
          'r78-table-unwind-nested-fo-div',
          '<svg><foreignObject><table><tr><td><svg><foreignObject><div></table><math></svg><script>var s = "<!--";</script><script src="/assets/r78-table-nested-fo.js"></script>',
          '/assets/r78-table-nested-fo.js',
        ],
        [
          'r78-table-unwind-nested-desc-span',
          '<svg><foreignObject><table><tr><td><svg><desc><span></table><math></svg><script>var s = "<!--";</script><script src="/assets/r78-table-nested-desc.js"></script>',
          '/assets/r78-table-nested-desc.js',
        ],
        [
          'r78-table-unwind-nested-fo-div-svg',
          '<svg><foreignObject><table><tr><td><svg><foreignObject><div><svg></table><math></svg><script>var s = "<!--";</script><script src="/assets/r78-table-nested-fo-svg.js"></script>',
          '/assets/r78-table-nested-fo-svg.js',
        ],
        // [Audit R78 P1-3] HTML5 start-tag auto-closing (<li><li>, <dt><dd>, <table><table>, <button><button>, <form><form>, <select><select>)
        [
          'r78-autoclose-li-li',
          '<svg><foreignObject><li><li></li><math></svg><script>var s = "<!--";</script><script src="/assets/r78-li-li.js"></script>',
          '/assets/r78-li-li.js',
        ],
        [
          'r78-autoclose-dt-dd',
          '<svg><foreignObject><dt><dd></dd><math></svg><script>var s = "<!--";</script><script src="/assets/r78-dt-dd.js"></script>',
          '/assets/r78-dt-dd.js',
        ],
        [
          'r78-autoclose-table-table',
          '<svg><foreignObject><table><table></table><math></svg><script>var s = "<!--";</script><script src="/assets/r78-table-table.js"></script>',
          '/assets/r78-table-table.js',
        ],
        [
          'r78-autoclose-button-button',
          '<svg><foreignObject><button><button></button><math></svg><script>var s = "<!--";</script><script src="/assets/r78-btn-btn.js"></script>',
          '/assets/r78-btn-btn.js',
        ],
        [
          'r78-ignore-nested-form',
          '<svg><foreignObject><form><form></form><math></svg><script>var s = "<!--";</script><script src="/assets/r78-form-form.js"></script>',
          '/assets/r78-form-form.js',
        ],
        [
          'r78-autoclose-select-select',
          '<svg><foreignObject><select><select><math></svg><script>var s = "<!--";</script><script src="/assets/r78-select-select.js"></script>',
          '/assets/r78-select-select.js',
        ],
        // [Audit R78 P1-4] Complete WHATWG ASCII named entities (&DiacriticalGrave; = backtick)
        [
          'r78-entity-diacritical-grave',
          '<svg><script>import(&DiacriticalGrave;/assets/r78-grave-leak.js&DiacriticalGrave;);</script></svg>',
          '/assets/r78-grave-leak.js',
        ],
      ] as const) {
        writeFileSync(
          join(distDir, 'index.html'),
          [
            '<!doctype html><html><head>',
            '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
            '</head><body>',
            bodySnippet,
            '<script type="module" src="./assets/index-abc.js"></script>',
            '</body></html>',
          ].join('\n'),
          'utf8',
        );
        const probeErrors = auditBuiltHtml(distDir);
        expect(
          probeErrors.some((e) => e.includes(expectedLeak)),
          `${probeName}: expected auditBuiltHtml to detect ${expectedLeak}, got ${JSON.stringify(probeErrors)}`,
        ).toBe(true);
      }

      // [Audit R78 P1-4 & R86 P2 #9] Non-vacuous entity-decoded <meta> name & post-decode trimming tests
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide&#45;version" content="&#32;v0.1.0+00d4db5&#32;" />',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '</head><body>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      );
      const r86TrimMeta = extractBuiltHtmlMetaTags(distDir);
      expect(r86TrimMeta.version).toBe('v0.1.0+00d4db5');
      expect(r86TrimMeta.conflicts).toEqual([]);
      expect(auditBuiltHtml(distDir)).toEqual([]);

      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide&#45;version" content="&#32;&#9;" />',
          '</head><body>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(
        auditBuiltHtml(distDir).some((e) => e.includes('Empty content attribute on <meta name="ashtide-version">')),
      ).toBe(true);

      // [Audit R86 P1 #2 & P2 #7] CDATA-spoofed <meta> inside integration points & inert <template><meta> MUST NOT satisfy version metadata
      for (const [label, spoofHtml] of [
        [
          'cdata-fo-meta-spoof',
          '<!doctype html><html><head></head><body><svg><foreignObject><![CDATA[ > <meta name="ashtide-version" content="v1.0.0"> ]]></foreignObject></svg><script type="module" src="./assets/index-abc.js"></script></body></html>',
        ],
        [
          'inert-template-meta-spoof',
          '<!doctype html><html><head><template><meta name="ashtide-version" content="v0.1.0+00d4db5" /></template></head><body><script type="module" src="./assets/index-abc.js"></script></body></html>',
        ],
        [
          'select-ignored-meta-spoof',
          '<!doctype html><html><head></head><body><select><meta name="ashtide-version" content="v0.1.0+00d4db5" /></select><script type="module" src="./assets/index-abc.js"></script></body></html>',
        ],
      ] as const) {
        writeFileSync(join(distDir, 'index.html'), spoofHtml, 'utf8');
        const spoofMeta = extractBuiltHtmlMetaTags(distDir);
        expect(spoofMeta.version, `${label}: must not extract spoofed version`).toBeUndefined();
        expect(
          auditBuiltHtml(distDir).some((e) => e.includes('Missing required <meta name="ashtide-version"')),
          `${label}: auditBuiltHtml must report missing required version meta`,
        ).toBe(true);
      }

      // Verify clean self-closing <svg><script/><style/></svg>, non-decoded CDATA entities,
      // out-of-range numeric refs (no crash), and safe foreign script/style pass auditBuiltHtml with 0 errors
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          '<meta name="ashtide-version" content="v0.1.0+00d4db5" />',
          '</head><body>',
          '<svg><script/><style/><style>.ok { fill: #fff; }</style><script><![CDATA[ var safe = 1; import(&quot;/assets/r74-cdata-not-decoded.js&quot;); ]]></script><script>var huge = "&#999999999999999;&#x110000;&#0;";</script></svg>',
          // [Audit R89 P1 #3C & P2 #5] CSS string literals containing url(...) / @import must NOT false-positive,
          // and non-ASCII HTML5 named entities starting with lt/gt in foreign style/script must NOT corrupt into < / >
          '<style>.tip::after{content:"url(/assets/preview.png)";}.tip2::after{content:\'@import "/assets/x.css"\';}#url("/assets/hash-not-url.png"){color:red}.bad{background:url(bad \\) url(/assets/unused.png));}</style>',
          '<svg><style>.op::after{content:"&ltimes; &gtcir;"}</style></svg>',
          '<script type="module" src="./assets/index-abc.js"></script>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      );
      expect(auditBuiltHtml(distDir)).toEqual([]);

      // [Audit R89 P2 #5] Direct entity-decoding check: valid non-ASCII lt*/gt* WHATWG named refs MUST NOT corrupt
      expect(decodeBasicHtmlEntities('&ltimes;', false)).toBe('\u22C9');
      expect(decodeBasicHtmlEntities('&ltdot;', false)).toBe('\u22D6');
      expect(decodeBasicHtmlEntities('&ltri;', false)).toBe('\u25C3');
      expect(decodeBasicHtmlEntities('&ltrif;', false)).toBe('\u25C2');
      expect(decodeBasicHtmlEntities('&ltcir;', false)).toBe('\u2A79');
      expect(decodeBasicHtmlEntities('&gtcir;', false)).toBe('\u2A7A');
      expect(decodeBasicHtmlEntities('&gtdot;', false)).toBe('\u22D7');
      expect(decodeBasicHtmlEntities('&gtrdot;', false)).toBe('\u22D7');
      expect(decodeBasicHtmlEntities('&gtreqless;', false)).toBe('\u22DB');
      expect(decodeBasicHtmlEntities('&gtquest;', false)).toBe('\u2A7C');
      expect(decodeBasicHtmlEntities('&ltfoo;', false)).toBe('<foo;');
      expect(decodeBasicHtmlEntities('&ltfoo;', true)).toBe('&ltfoo;');
      expect(decodeBasicHtmlEntities('&ltimes', false)).toBe('<imes');
      expect(decodeBasicHtmlEntities('&ltimes', true)).toBe('&ltimes');

      // [Audit R88 Re-Audit P1 #1] Linear-time guard: removeNonTemplateFormNode stops at AFE null markers (no O(N^2))
      const quadraticFormProbeHtml = [
        '<!doctype html><html><head><meta name="ashtide-version" content="v0.1.0+00d4db5" /></head><body>',
        `${'<object>'.repeat(10_000)}<form>${'<b>'.repeat(10_000)}</form>`,
        '<script type="module" src="./assets/index-abc.js"></script>',
        '</body></html>',
      ].join('');
      writeFileSync(join(distDir, 'index.html'), quadraticFormProbeHtml, 'utf8');
      const quadStartMs = Date.now();
      expect(auditBuiltHtml(distDir)).toEqual([]);
      expect(Date.now() - quadStartMs).toBeLessThan(2_000);
    });
  });

  it('refuses unsafe outDir paths (projectRoot, ancestors, files, protected repo dirs, symlinks, verbatim prefixes) and preserves outDir when vite is missing', () => {
    expect(() => verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: '.' })).toThrow(
      /Refusing to clean outDir equal to projectRoot/,
    );
    expect(() => verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: '..' })).toThrow(
      /Refusing to clean outDir that is an ancestor of projectRoot/,
    );
    expect(() => verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: '   ' })).toThrow(
      /Build outDir must not be empty/,
    );
    expect(() => verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: 'package.json' })).toThrow(
      /Refusing to clean non-directory file as outDir/,
    );
    expect(() => verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: '.git' })).toThrow(
      /Refusing to clean protected repository path/,
    );
    expect(() => verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: 'src' })).toThrow(
      /Refusing to clean protected repository path/,
    );
    expect(() => verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: 'node_modules' })).toThrow(
      /Refusing to clean protected repository path/,
    );
    expect(() =>
      verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: `\\\\?\\${PROJECT_ROOT}` }),
    ).toThrow(/Refusing Windows device\/verbatim path as outDir/);
    expect(() =>
      verifyReproducibleBuild(PROJECT_ROOT, { runs: 1, outDir: parse(PROJECT_ROOT).root }),
    ).toThrow(/Refusing to clean/);

    // [Audit R57 P1-3] resolveOutDirSafe must block drive-relative, device/verbatim, control chars,
    // colons/NTFS ADS, and Windows reserved device names (COM0-9/LPT0-9), and resolve root-relative
    // paths against projectRoot's drive instead of ambient process.cwd()
    for (const [unsafeOut, reasonPattern] of [
      ['C:dist', /drive-relative/i],
      ['D:sub\\dist', /drive-relative/i],
      ['//?/D:/dist', /device\/verbatim/i],
      ['\\\\.\\NUL', /device\/verbatim/i],
      ['dist\0', /NUL or control characters/i],
      ['dist\r', /NUL or control characters/i],
      ['dist\n', /NUL or control characters/i],
      ['dist:ads', /colon|alternate data stream/i],
      ['NUL:', /colon|alternate data stream|reserved device/i],
      ['CON:out', /colon|alternate data stream|reserved device/i],
      ['NUL', /reserved device/i],
      ['sub/CON', /reserved device/i],
      ['CON .dist', /reserved device/i],
      ['COM0', /reserved device/i],
      ['sub/LPT0', /reserved device/i],
    ] as const) {
      expect(
        () => resolveOutDirSafe(PROJECT_ROOT, unsafeOut),
        `expected reject for ${JSON.stringify(unsafeOut)}`,
      ).toThrow(reasonPattern);
    }
    expect(() => resolveOutDirSafe(PROJECT_ROOT, 'CONTEST-dist')).not.toThrow();
    if (process.platform === 'win32') {
      const altDrive = process.cwd().toUpperCase().startsWith('Z:') ? 'Y:' : 'Z:';
      const crossDriveRoot = `${altDrive}\\ashtide-synthetic-root`;
      expect(resolveOutDirSafe(crossDriveRoot, '/dist-cross-drive-check')).toBe(
        `${altDrive}\\dist-cross-drive-check`,
      );
      expect(resolveOutDirSafe(crossDriveRoot, '\\dist-cross-drive-check')).toBe(
        `${altDrive}\\dist-cross-drive-check`,
      );
    }

    // [Audit R64 P2-1] POSIX parity with changelog.ts/bench-load.ts:
    // - 'c:/dist' on POSIX ('linux') is a literal colon path and MUST be rejected
    // - Relative, in-base, and shared-parent sibling paths under POSIX ambient workspaces containing ':' or 'aux'
    //   MUST succeed on 'linux', while targeting a reserved/colon leaf or running on 'win32' remains blocked
    expect(() => resolveOutDirSafe('/tmp/repo', 'c:/dist', 'linux')).toThrow(
      /colon|alternate data stream/i,
    );
    expect(() => resolveOutDirSafe('/builds/org:ashtide/repo', 'dist', 'linux')).not.toThrow();
    expect(() =>
      resolveOutDirSafe(
        '/builds/org:ashtide/repo',
        join(resolve('/builds/org:ashtide'), 'dist-out'),
        'linux',
      ),
    ).not.toThrow();
    expect(() =>
      resolveOutDirSafe('/tmp/aux/repo', join(resolve('/tmp/aux'), 'dist-out'), 'linux'),
    ).not.toThrow();
    expect(() =>
      resolveOutDirSafe(
        '/builds/org:ashtide/repo',
        join(resolve('/builds/org:ashtide'), 'bad:out'),
        'linux',
      ),
    ).toThrow(/colon|alternate data stream/i);
    expect(() =>
      resolveOutDirSafe('/tmp/aux/repo', join(resolve('/tmp/aux'), 'NUL'), 'linux'),
    ).toThrow(/reserved device/i);
    expect(() =>
      resolveOutDirSafe('/builds/org:ashtide/repo', resolve('/builds/org:ashtide'), 'linux'),
    ).toThrow(/colon|alternate data stream/i);
    expect(() =>
      resolveOutDirSafe('/tmp/aux/repo', resolve('/tmp/aux'), 'linux'),
    ).toThrow(/reserved device/i);
    expect(() => resolveOutDirSafe('/builds/org:ashtide/repo', 'dist', 'win32')).toThrow(
      /colon|alternate data stream/i,
    );
    expect(() => resolveOutDirSafe('/tmp/aux/repo', 'dist', 'win32')).toThrow(/reserved device/i);

    withTempDir('ashtide-rel-out-guard-', (dir) => {
      const existingOut = join(dir, 'existing-dist');
      mkdirSync(existingOut, { recursive: true });
      writeFileSync(join(existingOut, 'keep.txt'), 'must survive missing vite', 'utf8');
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '0.1.0' }), 'utf8');

      // Missing vite binary must NOT wipe existing outDir before failing
      const missingViteRes = runCleanViteBuild(dir, { outDir: existingOut });
      expect(missingViteRes.exitCode).toBe(1);
      expect(existsSync(join(existingOut, 'keep.txt'))).toBe(true);

      // Symlink/junction outDir (both existing leaf and non-existent nested leaf under symlink to protected dir) must be refused
      const linkOut = join(dir, 'link-dist');
      symlinkSync(existingOut, linkOut, process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => runCleanViteBuild(dir, { outDir: linkOut })).toThrow(
        /Refusing to clean symbolic link as outDir/,
      );
      expect(existsSync(join(existingOut, 'keep.txt'))).toBe(true);

      mkdirSync(join(dir, 'src'), { recursive: true });
      const linkToSrc = join(dir, 'tmp-src-link');
      symlinkSync(join(dir, 'src'), linkToSrc, process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => resolveOutDirSafe(dir, 'tmp-src-link/nonexistent-sub')).toThrow(
        /traversing symbolic link inside projectRoot|protected repository path/,
      );
      // External symlink outside projectRoot pointing back into dir/src with non-existent leaf exercises canonicalOutDir check
      withTempDir('ashtide-rel-ext-link-', (extDir) => {
        const extLink = join(extDir, 'ext-to-src');
        symlinkSync(join(dir, 'src'), extLink, process.platform === 'win32' ? 'junction' : 'dir');
        expect(() => resolveOutDirSafe(dir, join(extLink, 'nonexistent-sub'))).toThrow(
          /protected repository path/,
        );
      });
      // External dangling symlink/junction outside projectRoot must throw a controlled refusal error (not raw ENOENT)
      withTempDir('ashtide-rel-ext-dangling-', (extDir) => {
        const ephemeral = join(extDir, 'gone-target');
        mkdirSync(ephemeral, { recursive: true });
        const extDangling = join(extDir, 'dangling-link');
        symlinkSync(ephemeral, extDangling, process.platform === 'win32' ? 'junction' : 'dir');
        rmSync(ephemeral, { recursive: true, force: true });
        expect(() => resolveOutDirSafe(dir, join(extDangling, 'sub'))).toThrow(
          /Refusing outDir traversing broken or unreadable symbolic link/,
        );
      });
      expect(() => resolveOutDirSafe(dir, 'package.json/nonexistent-sub')).toThrow(
        /non-directory path/,
      );

      // Invalid ASHTIDE_RELEASE_TAG must fail BEFORE wiping existing outDir even when vite binary exists
      const fakeViteBin = join(dir, 'node_modules', 'vite', 'bin');
      mkdirSync(fakeViteBin, { recursive: true });
      writeFileSync(join(fakeViteBin, 'vite.js'), 'process.exit(0);', 'utf8');
      expect(() =>
        verifyReproducibleBuild(dir, {
          runs: 1,
          outDir: existingOut,
          env: { ASHTIDE_RELEASE_TAG: 'bad..tag' },
        }),
      ).toThrow(/Invalid release tag/);
      expect(existsSync(join(existingOut, 'keep.txt'))).toBe(true);

      // runReproCli --json emits structured JSON to stdout and returns 1 on unsafe --out-dir=src
      const logs: string[] = [];
      const origLog = console.log;
      console.log = (...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      };
      let reproJsonExit = 0;
      try {
        reproJsonExit = runReproCli(['--out-dir=src', '--json'], dir);
      } finally {
        console.log = origLog;
      }
      expect(reproJsonExit).toBe(1);
      const parsedReproErr = JSON.parse(logs.join('\n')) as {
        readonly ok: boolean;
        readonly errors: readonly string[];
      };
      expect(parsedReproErr.ok).toBe(false);
      expect(parsedReproErr.errors.some((e) => e.includes('protected repository path'))).toBe(true);
    });
  });

  it('parseReproCliArgs parses flags and rejects invalid combinations', () => {
    expect(parseReproCliArgs([])).toEqual({
      help: false,
      json: false,
      single: false,
      runs: 2,
    });
    expect(parseReproCliArgs(['--single', '--json', '--out-dir=dist-tmp'])).toEqual({
      help: false,
      json: true,
      single: true,
      runs: 1,
      outDir: 'dist-tmp',
    });
    expect(parseReproCliArgs(['--runs', '3', '--out-dir', 'dist-tmp/x'])).toEqual({
      help: false,
      json: false,
      single: false,
      runs: 3,
      outDir: 'dist-tmp/x',
    });
    expect(() => parseReproCliArgs(['--single', '--runs=2'])).toThrow(/Cannot combine/);
    expect(() => parseReproCliArgs(['--unknown'])).toThrow(/Unknown CLI argument/);
    expect(() => parseReproCliArgs(['--out-dir', '-h'])).toThrow(/Missing value for flag --out-dir/);
    expect(() => parseReproCliArgs(['--out-dir', '  --json  '])).toThrow(
      /Missing value for flag --out-dir/,
    );
  });

  it('verifyReproducibleBuild detects real build drift between runs and exits non-zero in text and --json CLI modes', () => {
    withTempDir('ashtide-rel-drift-', (fixtureRoot) => {
      writeFileSync(
        join(fixtureRoot, 'package.json'),
        JSON.stringify({ name: 'ashtide-drift-fixture', version: '0.1.0', type: 'module' }),
        'utf8',
      );
      const fakeViteDir = join(fixtureRoot, 'node_modules', 'vite', 'bin');
      mkdirSync(fakeViteDir, { recursive: true });
      writeFileSync(
        join(fakeViteDir, 'vite.js'),
        [
          "import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
          "import { join, resolve } from 'node:path';",
          "const args = process.argv.slice(2);",
          "const outIdx = args.indexOf('--outDir');",
          "const outDir = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]) : resolve(process.cwd(), 'dist');",
          "const counterPath = join(process.cwd(), '.run-counter');",
          "const runNum = (existsSync(counterPath) ? Number(readFileSync(counterPath, 'utf8').trim()) : 0) + 1;",
          "writeFileSync(counterPath, String(runNum), 'utf8');",
          "mkdirSync(join(outDir, 'assets'), { recursive: true });",
          "writeFileSync(join(outDir, 'assets', 'app.js'), 'console.log(\"run-' + runNum + '\");\\n', 'utf8');",
          "if (runNum >= 2) { writeFileSync(join(outDir, 'assets', 'extra.js'), 'export const extra = 1;\\n', 'utf8'); }",
          "writeFileSync(join(outDir, 'index.html'), '<!doctype html><html><head><meta name=\"ashtide-version\" content=\"v0.1.0+nogit\" /><script type=\"module\" src=\"./assets/app.js\"></script></head><body></body></html>', 'utf8');",
        ].join('\n'),
        'utf8',
      );

      const report = verifyReproducibleBuild(fixtureRoot, { runs: 2 });
      expect(report.ok).toBe(false);
      expect(report.builds).toHaveLength(2);
      expect(report.builds[0]?.exitCode).toBe(0);
      expect(report.builds[1]?.exitCode).toBe(0);
      expect(report.diffs).toHaveLength(1);
      expect(report.diffs[0]?.identical).toBe(false);
      expect(report.diffs[0]?.onlyInSecond).toEqual(['assets/extra.js']);
      expect(report.diffs[0]?.hashMismatches.map((h) => h.relativePath)).toEqual(['assets/app.js']);
      expect(report.errors.some((e) => e.includes('SHA-256 drift on assets/app.js'))).toBe(true);
      expect(report.errors.some((e) => e.includes('unexpected extra file'))).toBe(true);

      const textReport = formatReproReport(report);
      expect(textReport).toContain('FAIL');
      expect(textReport).toContain('DRIFT DETECTED');
      expect(textReport).toContain('assets/app.js');

      // Reset counter and verify CLI exits non-zero in --json mode with accurate structured diff
      rmSync(join(fixtureRoot, '.run-counter'), { force: true });
      const cliDrift = spawnSync(
        process.execPath,
        [resolve(PROJECT_ROOT, 'tools/release/repro.ts'), '--json'],
        {
          cwd: fixtureRoot,
          encoding: 'utf8',
          stdio: 'pipe',
          windowsHide: true,
          timeout: 30_000,
        },
      );
      expect(cliDrift.error).toBeUndefined();
      expect(cliDrift.status).toBe(1);
      const parsedDrift = JSON.parse(String(cliDrift.stdout ?? '')) as ReproVerificationReport;
      expect(parsedDrift.ok).toBe(false);
      expect(parsedDrift.diffs[0]?.identical).toBe(false);
      expect(parsedDrift.diffs[0]?.hashMismatches.map((h) => h.relativePath)).toEqual([
        'assets/app.js',
      ]);
    });
  }, 30_000);

  it('verifyReproducibleBuild honors explicit undefined env overrides without resurrecting ambient process.env vars', () => {
    withTempDir('ashtide-rel-env-unset-', (tmpDir) => {
      const outDir = join(tmpDir, 'dist-unset');
      const prevBase = process.env['ASHTIDE_BASE'];
      const prevSde = process.env['SOURCE_DATE_EPOCH'];
      process.env['ASHTIDE_BASE'] = '/polluted-ambient/';
      process.env['SOURCE_DATE_EPOCH'] = '12345';
      try {
        const report = verifyReproducibleBuild(PROJECT_ROOT, {
          runs: 1,
          outDir,
          env: { ASHTIDE_BASE: undefined, SOURCE_DATE_EPOCH: undefined },
        });
        expect(report.ok, formatReproReport(report)).toBe(true);
        expect(report.identity.sourceDateEpochUsed).toBe(false);
        const builtHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
        expect(builtHtml).toContain(
          `name="ashtide-build-epoch" content="${report.identity.buildDateIso}"`,
        );
        expect(builtHtml).not.toContain('/polluted-ambient/');
      } finally {
        if (prevBase === undefined) {
          delete process.env['ASHTIDE_BASE'];
        } else {
          process.env['ASHTIDE_BASE'] = prevBase;
        }
        if (prevSde === undefined) {
          delete process.env['SOURCE_DATE_EPOCH'];
        } else {
          process.env['SOURCE_DATE_EPOCH'] = prevSde;
        }
      }
    });
  }, 60_000);

  it('end-to-end verifyReproducibleBuild executes two clean Vite builds with 100% identical SHA-256 and subpath-portable HTML', async () => {
    withTempDir('ashtide-rel-e2e-', (tmpDir) => {
      const outDir = join(tmpDir, 'dist-repro');
      // Seed stale file to confirm clean wipe before each build
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'stale.txt'), 'should-be-removed', 'utf8');

      const report = verifyReproducibleBuild(PROJECT_ROOT, {
        runs: 2,
        outDir,
        env: { SOURCE_DATE_EPOCH: '1700000000' },
      });

      expect(report.ok, formatReproReport(report)).toBe(true);
      expect(report.errors).toEqual([]);
      expect(report.builds).toHaveLength(2);
      expect(report.diffs).toHaveLength(1);
      expect(report.diffs[0]?.identical).toBe(true);

      const [run1, run2] = report.builds;
      expect(run1?.exitCode).toBe(0);
      expect(run2?.exitCode).toBe(0);
      expect(run1?.htmlAuditErrors).toEqual([]);
      expect(run2?.htmlAuditErrors).toEqual([]);
      expect(run1?.inventory.length).toBeGreaterThanOrEqual(8);
      expect(run1?.manifestSha256).toBe(run2?.manifestSha256);
      expect(run1?.inventory).toEqual(run2?.inventory);
      expect(existsSync(join(outDir, 'stale.txt'))).toBe(false);

      // Verify 7-chunk zero-cycle architectural split & <1024 KiB per-chunk regression ceiling
      const invPaths = (run1?.inventory ?? []).map((e) => e.relativePath);
      expect(invPaths).toContain('index.html');
      const phaserChunk = run1?.inventory.find((e) => /^assets\/phaser-engine-[^/]+\.js$/.test(e.relativePath));
      const audioChunk = run1?.inventory.find((e) => /^assets\/game-audio-[^/]+\.js$/.test(e.relativePath));
      const dataChunk = run1?.inventory.find((e) => /^assets\/game-data-[^/]+\.js$/.test(e.relativePath));
      const simChunk = run1?.inventory.find((e) => /^assets\/game-sim-[^/]+\.js$/.test(e.relativePath));
      const renderChunk = run1?.inventory.find((e) => /^assets\/game-render-[^/]+\.js$/.test(e.relativePath));
      const uiChunk = run1?.inventory.find((e) => /^assets\/game-ui-[^/]+\.js$/.test(e.relativePath));
      const indexChunk = run1?.inventory.find((e) => /^assets\/index-[^/]+\.js$/.test(e.relativePath));
      expect(phaserChunk, `missing phaser-engine chunk in ${invPaths.join(', ')}`).toBeDefined();
      expect(audioChunk, `missing game-audio chunk in ${invPaths.join(', ')}`).toBeDefined();
      expect(dataChunk, `missing game-data chunk in ${invPaths.join(', ')}`).toBeDefined();
      expect(simChunk, `missing game-sim chunk in ${invPaths.join(', ')}`).toBeDefined();
      expect(renderChunk, `missing game-render chunk in ${invPaths.join(', ')}`).toBeDefined();
      expect(uiChunk, `missing game-ui chunk in ${invPaths.join(', ')}`).toBeDefined();
      expect(indexChunk, `missing index chunk in ${invPaths.join(', ')}`).toBeDefined();
      for (const chunk of [
        phaserChunk!,
        audioChunk!,
        dataChunk!,
        simChunk!,
        renderChunk!,
        uiChunk!,
        indexChunk!,
      ]) {
        expect(chunk.bytes, `chunk ${chunk.relativePath} exceeded 1024 KiB ceiling`).toBeLessThan(1024 * 1024);
      }
      // Phaser Slim Round-4K-5 keeps phaser-engine < 247 KiB (matching DEFAULT_BUNDLE_BUDGET_LIMITS)
      expect(phaserChunk!.bytes, `phaser-engine ${phaserChunk!.relativePath} exceeded Round-4K-5 247 KiB ceiling`).toBeLessThan(
        247 * 1024,
      );
      const builtPhaserCode = readFileSync(join(outDir, phaserChunk!.relativePath), 'utf8');
      expect(builtPhaserCode).toContain('ASHTIDE_PHASER_MODE=slim');
      expect(builtPhaserCode).toContain('ASHTIDE_PHASER_MODE=full');
      expect(builtPhaserCode).toContain('PipelineManager');
      expect(builtPhaserCode).toContain('FX.enable');
      expect(builtPhaserCode).toContain('Textures.Parsers');
      expect(builtPhaserCode).toContain('Textures.DynamicTexture');
      expect(builtPhaserCode).toContain('AnimationManager');
      expect(builtPhaserCode).toContain('Cameras.Scene2D.Effects.');
      expect(builtPhaserCode).toContain('Math.Matrix4');
      expect(builtPhaserCode).toContain('GameObjects.Components.Mask');
      expect(builtPhaserCode).toContain('Data.DataManager');
      expect(builtPhaserCode).toContain('Cache.CacheManager');
      expect(builtPhaserCode).toContain('Input.Keyboard.KeyboardPlugin');
      expect(builtPhaserCode).not.toContain('Renderer.Snapshot');
      expect(builtPhaserCode).toContain('Geom.Rectangle');
      expect(builtPhaserCode).toContain('Display.Color');
      expect(builtPhaserCode).not.toContain('Math.RandomDataGenerator');
      expect(builtPhaserCode).toContain('GameObjects.Text');
      expect(builtPhaserCode).toContain('GameObjects.TextStyle');
      expect(builtPhaserCode).toContain('Renderer.Canvas.CanvasRenderer');
      expect(builtPhaserCode).toContain('Renderer.WebGL.WebGLRenderer');
      expect(builtPhaserCode).toContain('Renderer.WebGL.WebGLPipeline');
      expect(builtPhaserCode).toContain('Renderer.WebGL.WebGLShader');
      expect(builtPhaserCode).toContain('Geom.Polygon.Earcut');
      expect(builtPhaserCode).toContain('Textures.Frame');
      expect(builtPhaserCode).toContain('Textures.Texture');
      expect(builtPhaserCode).toContain('GameObjects.Graphics');
      expect(builtPhaserCode).toContain('GameObjects.GameObject');
      expect(builtPhaserCode).toContain('Structs.Size');
      expect(builtPhaserCode).toContain('GameObjects.Components.TransformMatrix');
      expect(builtPhaserCode).toContain('GameObjects.Components.Transform');
      expect(builtPhaserCode).toContain('GameObjects.Components.PostPipeline');
      expect(builtPhaserCode).toContain('Structs.List');
      expect(builtPhaserCode).toContain('Scenes.GetPhysicsPlugins');
      expect(builtPhaserCode).toContain('DOM.CreateDOMContainer');
      expect(builtPhaserCode).toContain('GameObjects.Components.GetBounds');
      expect(builtPhaserCode).toContain('Math.Vector2');
      expect(builtPhaserCode).toContain('GameObjects.UpdateList.add');
      expect(builtPhaserCode).toContain('Scenes.ScenePlugin');
      expect(builtPhaserCode).toContain('Cameras.Scene2D.Camera');
      expect(builtPhaserCode).toContain('Input.InputPlugin');
      expect(builtPhaserCode).toContain('Plugins.PluginManager');
      expect(builtPhaserCode).toContain('GameObjects.Components.ToJSON');
      expect(builtPhaserCode).toContain('Scenes.SceneManager');
      expect(builtPhaserCode).toContain('Scale.ScaleManager');
      expect(builtPhaserCode).toContain('Cameras.Scene2D.CameraManager');
      expect(builtPhaserCode).toContain('Cameras.Scene2D.BaseCamera');
      expect(builtPhaserCode).toContain('Textures.TextureManager');
      expect(builtPhaserCode).toContain('Textures.CanvasTexture');
      expect(builtPhaserCode).toContain('Input.InputManager');
      expect(builtPhaserCode).toContain('Input.Pointer');
      expect(builtPhaserCode).not.toContain('SHADER_NAME BLOOM_FS');
      expect(builtPhaserCode).not.toContain('SHADER_NAME GLOW_FS');
      expect(builtPhaserCode).not.toContain('uMainSampler2');
      // Phaser Slim Round-3A/3B & Round-4A Batch 1+2 pruned markers
      expect(builtPhaserCode).not.toContain('Invalid Texture Atlas XML');
      expect(builtPhaserCode).not.toContain('batchDrawFrame');
      expect(builtPhaserCode).not.toContain('#9D9D9D');
      expect(builtPhaserCode).not.toContain('animationcomplete');
      expect(builtPhaserCode).not.toContain('calculateW');
      expect(builtPhaserCode).not.toContain('Expo.easeInOut');
      expect(builtPhaserCode).not.toContain('effectComplete');
      expect(builtPhaserCode).not.toContain('lookAtRH');
      expect(builtPhaserCode).not.toContain('makeRotationAxis');
      expect(builtPhaserCode).not.toContain('video/mp4');
      expect(builtPhaserCode).not.toContain('audio/mp4; codecs="ec-3"');
      expect(builtPhaserCode).not.toContain('requestVideoFrameCallback');
      expect(builtPhaserCode).not.toContain('rotateToPath');
      expect(builtPhaserCode).not.toContain('setBitmap');
      expect(builtPhaserCode).not.toContain('setShape');
      expect(builtPhaserCode).not.toContain('HTML5 Audio');
      expect(builtPhaserCode).not.toContain('rotateLeft');
      expect(builtPhaserCode).not.toContain('rotateRight');
      expect(builtPhaserCode).not.toContain('CHANGE_DATA_KEY');
      expect(builtPhaserCode).not.toContain('resetOnWrongKey');
      expect(builtPhaserCode).not.toContain('maxKeyDelay');
      expect(builtPhaserCode).not.toContain('.readPixels(');
      expect(builtPhaserCode).not.toContain('diameter');
      expect(builtPhaserCode).not.toContain('getMajorRadius');
      expect(builtPhaserCode).not.toContain('getMinorRadius');
      // Phaser Slim Round-4B/4C/4D pruned markers (verified present in full Phaser below)
      expect(builtPhaserCode).not.toContain('getPointA');
      expect(builtPhaserCode).not.toContain('getPointB');
      expect(builtPhaserCode).not.toContain('console.group');
      expect(builtPhaserCode).not.toContain('HSVToRGB');
      expect(builtPhaserCode).not.toContain('RGBToHSV');
      expect(builtPhaserCode).not.toContain('getBoundsTransformMatrix');
      expect(builtPhaserCode).not.toContain('iVBORw0KGgoAAAANSUhEUgAAAAQAAAABAQMAAADD8p2O');
      expect(builtPhaserCode).not.toContain('AAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==');
      expect(builtPhaserCode).not.toContain('msExit');
      expect(builtPhaserCode).not.toContain('mozCancel');
      expect(builtPhaserCode).not.toContain('checkValidTransition');
      expect(builtPhaserCode).not.toContain('sortDropZoneHandler');
      expect(builtPhaserCode).not.toContain('Missing `plugin` for key:');
      expect(builtPhaserCode).not.toContain('oGetUserMedia');
      expect(builtPhaserCode).not.toContain('payloadComplete');
      expect(builtPhaserCode).not.toContain('mozLockOrientation');
      expect(builtPhaserCode).not.toContain('centerToBounds()');
      expect(builtPhaserCode).not.toContain('Cannot getBase64 from WebGL Texture');
      expect(builtPhaserCode).not.toContain('putImageData(');
      expect(builtPhaserCode).not.toContain('getPixel(');
      expect(builtPhaserCode).not.toContain('hitAreaCallback(');
      expect(builtPhaserCode).not.toContain('.pointWithinHitArea(');
      expect(builtPhaserCode).not.toContain('.setBounds(');
      expect(builtPhaserCode).not.toContain('this.manager.time');
      expect(builtPhaserCode).not.toContain('capacitor://');
      expect(builtPhaserCode).not.toContain('addCaptures(');
      expect(builtPhaserCode).not.toContain('wordWrapWidth < a single character');
      expect(builtPhaserCode).not.toContain('renderToGame');
      expect(builtPhaserCode).not.toContain('WEBGL_compressed_texture_');
      expect(builtPhaserCode).not.toContain('addDepthStencilBuffer');
      expect(builtPhaserCode).not.toContain('this.glFuncMap');
      expect(builtPhaserCode).not.toContain('uniformMatrix3fv');
      expect(builtPhaserCode).not.toContain('Windows Phone');
      expect(builtPhaserCode).not.toContain('Crosswalk');
      expect(builtPhaserCode).not.toContain('Trident\\/');
      expect(builtPhaserCode).not.toContain('holes:[],dimensions:');
      expect(builtPhaserCode).not.toContain('scale9Borders');
      expect(builtPhaserCode).not.toContain('Texture "%s" has no frame "%s"');
      expect(builtPhaserCode).not.toContain('Geom.Ellipse.');
      expect(builtPhaserCode).not.toContain('LINE_FX_TO');
      expect(builtPhaserCode).not.toContain('.batchStrokeTriangle(');
      expect(builtPhaserCode).not.toContain('copyFromArray(');
      expect(builtPhaserCode).not.toContain('fillRoundedRect:function');
      // Verify minified WebGLPipeline.shouldFlush & onBatch preserve fastGraphicsBatch.ts fast-path detection
      expect(builtPhaserCode).toMatch(
        /shouldFlush:function\(([A-Za-z_$][A-Za-z0-9_$]*)\)\{return \1===void 0&&\(\1=0\),this\.vertexCount\+\1>this\.vertexCapacity\}/,
      );
      expect(builtPhaserCode).toContain('onBatch:function(){}');

      // Verify ASHTIDE_PHASER_MODE=full escape hatch builds cleanly with larger stock Phaser engine chunk
      const fullOutDir = join(tmpDir, 'dist-full-fallback');
      const fullRun = runCleanViteBuild(PROJECT_ROOT, {
        outDir: fullOutDir,
        env: { SOURCE_DATE_EPOCH: '1700000000', ASHTIDE_PHASER_MODE: 'full' },
      });
      expect(fullRun.exitCode).toBe(0);
      expect(fullRun.htmlAuditErrors).toEqual([]);
      const fullPhaserChunk = fullRun.inventory.find((e) =>
        /^assets\/phaser-engine-[^/]+\.js$/.test(e.relativePath),
      );
      expect(fullPhaserChunk).toBeDefined();
      expect(fullPhaserChunk!.bytes).toBeGreaterThan(1_000_000);
      expect(fullPhaserChunk!.bytes).toBeGreaterThan(phaserChunk!.bytes * 1.8);
      // [Audit R47 P3-1 & R82 P1] Verify full mode truly bundles stock Phaser PipelineManager/FX & Round-3/4A modules without slim leakage
      const builtFullPhaserCode = readFileSync(join(fullOutDir, fullPhaserChunk!.relativePath), 'utf8');
      expect(builtFullPhaserCode).not.toContain('ASHTIDE_PHASER_MODE=slim');
      expect(builtFullPhaserCode).toContain('SHADER_NAME BLOOM_FS');
      expect(builtFullPhaserCode).toContain('SHADER_NAME GLOW_FS');
      expect(builtFullPhaserCode).toContain('uMainSampler2');
      expect(builtFullPhaserCode).toContain('Invalid Texture Atlas XML');
      expect(builtFullPhaserCode).toContain('batchDrawFrame');
      expect(builtFullPhaserCode).toContain('#9D9D9D');
      expect(builtFullPhaserCode).toContain('animationcomplete');
      expect(builtFullPhaserCode).toContain('calculateW');
      expect(builtFullPhaserCode).toContain('Expo.easeInOut');
      expect(builtFullPhaserCode).toContain('effectComplete');
      expect(builtFullPhaserCode).toContain('lookAtRH');
      expect(builtFullPhaserCode).toContain('makeRotationAxis');
      expect(builtFullPhaserCode).toContain('video/mp4');
      expect(builtFullPhaserCode).toContain('audio/mp4; codecs="ec-3"');
      expect(builtFullPhaserCode).toContain('requestVideoFrameCallback');
      expect(builtFullPhaserCode).toContain('rotateToPath');
      expect(builtFullPhaserCode).toContain('setBitmap');
      expect(builtFullPhaserCode).toContain('setShape');
      expect(builtFullPhaserCode).toContain('HTML5 Audio');
      expect(builtFullPhaserCode).toContain('rotateLeft');
      expect(builtFullPhaserCode).toContain('rotateRight');
      expect(builtFullPhaserCode).toContain('CHANGE_DATA_KEY');
      expect(builtFullPhaserCode).toContain('resetOnWrongKey');
      expect(builtFullPhaserCode).toContain('maxKeyDelay');
      expect(builtFullPhaserCode).toContain('.readPixels(');
      expect(builtFullPhaserCode).toContain('diameter');
      expect(builtFullPhaserCode).toContain('getMajorRadius');
      expect(builtFullPhaserCode).toContain('getMinorRadius');
      expect(builtFullPhaserCode).toContain('getPointA');
      expect(builtFullPhaserCode).toContain('getPointB');
      expect(builtFullPhaserCode).toContain('console.group');
      expect(builtFullPhaserCode).toContain('HSVToRGB');
      expect(builtFullPhaserCode).toContain('RGBToHSV');
      expect(builtFullPhaserCode).toContain('getBoundsTransformMatrix');
      expect(builtFullPhaserCode).toContain('iVBORw0KGgoAAAANSUhEUgAAAAQAAAABAQMAAADD8p2O');
      expect(builtFullPhaserCode).toContain('AAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==');
      expect(builtFullPhaserCode).toContain('msExit');
      expect(builtFullPhaserCode).toContain('mozCancel');
      expect(builtFullPhaserCode).toContain('checkValidTransition');
      expect(builtFullPhaserCode).toContain('sortDropZoneHandler');
      expect(builtFullPhaserCode).toContain('Missing `plugin` for key:');
      expect(builtFullPhaserCode).toContain('oGetUserMedia');
      expect(builtFullPhaserCode).toContain('payloadComplete');
      expect(builtFullPhaserCode).toContain('mozLockOrientation');
      expect(builtFullPhaserCode).toContain('centerToBounds()');
      expect(builtFullPhaserCode).toContain('Cannot getBase64 from WebGL Texture');
      expect(builtFullPhaserCode).toContain('putImageData(');
      expect(builtFullPhaserCode).toContain('getPixel(');
      expect(builtFullPhaserCode).toContain('hitAreaCallback(');
      expect(builtFullPhaserCode).toContain('.pointWithinHitArea(');
      expect(builtFullPhaserCode).toContain('.setBounds(');
      expect(builtFullPhaserCode).toContain('this.manager.time');
      expect(builtFullPhaserCode).toContain('capacitor://');
      expect(builtFullPhaserCode).toContain('addCaptures(');
      expect(builtFullPhaserCode).toContain('wordWrapWidth < a single character');
      expect(builtFullPhaserCode).toContain('renderToGame');
      expect(builtFullPhaserCode).toContain('WEBGL_compressed_texture_');
      expect(builtFullPhaserCode).toContain('addDepthStencilBuffer');
      expect(builtFullPhaserCode).toContain('this.glFuncMap');
      expect(builtFullPhaserCode).toContain('uniformMatrix3fv');
      expect(builtFullPhaserCode).toContain('Windows Phone');
      expect(builtFullPhaserCode).toContain('Crosswalk');
      expect(builtFullPhaserCode).toContain('Trident\\/');
      expect(builtFullPhaserCode).toContain('holes:[],dimensions:');
      expect(builtFullPhaserCode).toContain('scale9Borders');
      expect(builtFullPhaserCode).toContain('Texture "%s" has no frame "%s"');
      expect(builtFullPhaserCode).toContain('LINE_FX_TO');
      expect(builtFullPhaserCode).toContain('.batchStrokeTriangle(');
      expect(builtFullPhaserCode).toContain('copyFromArray(');
      expect(builtFullPhaserCode).toContain('fillRoundedRect:function');

      // Verify actual built HTML contains deterministic meta tags, minified inline boot script, & only relative asset URLs
      const builtHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
      expect(new TextEncoder().encode(builtHtml).byteLength).toBeLessThan(9_000);
      expect(builtHtml).toContain(`name="ashtide-version" content="${report.identity.versionTag}"`);
      expect(builtHtml).toContain(`name="ashtide-commit" content="${report.identity.git.shortSha}"`);
      expect(builtHtml).toContain('name="ashtide-build-epoch" content="2023-11-14T22:13:20.000Z"');
      // [Audit R55 P2 #5] Verify pre-order inline minifier does NOT rewrite createBuildRuntimeScriptTag's safe JSON payload
      expect(builtHtml).toContain(`"dirty":${String(report.identity.git.dirty)}`);
      expect(builtHtml).toMatch(/src="\.\/assets\/[^"]+\.js"/);
      expect(builtHtml).not.toMatch(/(?:src|href)=["']\/(?:assets|src)\//);
      // Verify the minified #boot-loader script in built index.html executes file:// detection cleanly in VM
      const builtInlineScripts = [
        ...builtHtml.matchAll(/<script>([\s\S]*?)<\/script>/gi),
      ].map((m) => m[1] ?? '');
      const builtBootScript = builtInlineScripts.find((s) => s.includes('boot-loader'));
      expect(builtBootScript).toBeDefined();
      expect(builtBootScript!.length).toBeLessThan(3_500);
      const addedClasses: string[] = [];
      const statusNode = { textContent: '' };
      const fakeDoc = {
        getElementById: (id: string) => {
          if (id === 'boot-loader') return { classList: { add: (c: string) => addedClasses.push(c) } };
          if (id === 'app') return {};
          if (id === 'boot-status') return statusNode;
          return null;
        },
      };
      const vmWin = { location: { protocol: 'file:' }, document: fakeDoc };
      runInContext(builtBootScript!, createContext({ window: vmWin, document: fakeDoc }));
      expect(addedClasses).toContain('is-file-protocol');
      expect(statusNode.textContent).toContain('HTTP');

      // [Audit R84 P2 #6] Also execute the HTTP MutationObserver -> canvas mount -> dismiss & error paths on the built minified script
      const httpClasses = new Set<string>();
      const httpStatus = { textContent: '' };
      let canvasMountedNow = false;
      let observerCb: (() => void) | null = null;
      let observerDisconnected = false;
      const winListeners = new Map<string, Set<(...args: unknown[]) => void>>();
      const docListeners = new Map<string, Set<(...args: unknown[]) => void>>();
      const queuedTimers = new Map<number, () => void>();
      let nextTimerId = 0;
      const queuedRafs: Array<() => void> = [];
      let loaderRemoved = false;
      const httpLoaderEl = {
        isConnected: true,
        classList: {
          add: (c: string) => httpClasses.add(c),
          remove: (c: string) => httpClasses.delete(c),
          contains: (c: string) => httpClasses.has(c),
        },
        addEventListener: () => {},
        removeEventListener: () => {},
        remove: () => {
          loaderRemoved = true;
          httpLoaderEl.isConnected = false;
        },
        parentNode: { removeChild: () => { loaderRemoved = true; httpLoaderEl.isConnected = false; } },
      };
      const httpAppEl = {
        querySelector: (sel: string) =>
          sel === 'canvas' && canvasMountedNow
            ? { isConnected: true, width: 540, height: 960, getBoundingClientRect: () => ({ width: 405, height: 720 }) }
            : null,
      };
      const httpDoc = {
        hidden: false,
        getElementById: (id: string) => {
          if (id === 'boot-loader') return httpLoaderEl;
          if (id === 'app') return httpAppEl;
          if (id === 'boot-status') return httpStatus;
          return null;
        },
        addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          const s = docListeners.get(ev) ?? new Set();
          s.add(fn);
          docListeners.set(ev, s);
        },
        removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          docListeners.get(ev)?.delete(fn);
        },
      };
      class FakeMutationObserver {
        constructor(cb: () => void) {
          observerCb = cb;
        }
        observe() {}
        disconnect() {
          observerDisconnected = true;
        }
      }
      const httpWin = {
        location: { protocol: 'http:', reload: () => {} },
        document: httpDoc,
        matchMedia: () => ({ matches: false }),
        requestAnimationFrame: (cb: () => void) => {
          queuedRafs.push(cb);
          return queuedRafs.length;
        },
        cancelAnimationFrame: () => {},
        setTimeout: (cb: () => void) => {
          nextTimerId += 1;
          queuedTimers.set(nextTimerId, cb);
          return nextTimerId;
        },
        clearTimeout: (id: number) => {
          queuedTimers.delete(id);
        },
        addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          const s = winListeners.get(ev) ?? new Set();
          s.add(fn);
          winListeners.set(ev, s);
        },
        removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          winListeners.get(ev)?.delete(fn);
        },
      };
      runInContext(
        builtBootScript!,
        createContext({
          window: httpWin,
          document: httpDoc,
          MutationObserver: FakeMutationObserver,
          setTimeout: httpWin.setTimeout,
          clearTimeout: httpWin.clearTimeout,
          requestAnimationFrame: httpWin.requestAnimationFrame,
          cancelAnimationFrame: httpWin.cancelAnimationFrame,
        }),
      );
      expect(observerCb).not.toBeNull();
      expect(httpClasses.has('is-dismissed')).toBe(false);
      canvasMountedNow = true;
      observerCb!();
      while (queuedRafs.length > 0) {
        queuedRafs.shift()!();
      }
      expect(httpClasses.has('is-dismissed')).toBe(true);
      expect(observerDisconnected).toBe(true);
      // Watchdog was cleared; only removeTimer remains pending -> draining removes loader cleanly
      expect(queuedTimers.size).toBe(1);
      for (const cb of [...queuedTimers.values()]) {
        cb();
      }
      expect(loaderRemoved).toBe(true);
      expect(winListeners.get('error')?.size ?? 0).toBe(0);

      // Watchdog timeout error path on the built minified script (no canvas ever mounts -> is-error + retry button)
      const errClasses = new Set<string>();
      const errStatus = { textContent: '' };
      let retryClickHandler: (() => void) | null = null;
      let reloaded = false;
      const errTimers = new Map<number, () => void>();
      let nextErrTimer = 0;
      const errDoc = {
        hidden: false,
        getElementById: (id: string) => {
          if (id === 'boot-loader') return { isConnected: true, classList: { add: (c: string) => errClasses.add(c) } };
          if (id === 'app') return { querySelector: () => null };
          if (id === 'boot-status') return errStatus;
          if (id === 'boot-retry') {
            return {
              addEventListener: (ev: string, fn: () => void) => {
                if (ev === 'click') retryClickHandler = fn;
              },
            };
          }
          return null;
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const errWin = {
        location: { protocol: 'http:', reload: () => { reloaded = true; } },
        document: errDoc,
        matchMedia: () => ({ matches: false }),
        setTimeout: (cb: () => void) => {
          nextErrTimer += 1;
          errTimers.set(nextErrTimer, cb);
          return nextErrTimer;
        },
        clearTimeout: (id: number) => {
          errTimers.delete(id);
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      runInContext(
        builtBootScript!,
        createContext({
          window: errWin,
          document: errDoc,
          setTimeout: errWin.setTimeout,
          clearTimeout: errWin.clearTimeout,
        }),
      );
      expect(errTimers.size).toBe(1);
      for (const cb of [...errTimers.values()]) {
        cb();
      }
      expect(errClasses.has('is-error')).toBe(true);
      expect(errStatus.textContent).toContain('超时');
      expect(retryClickHandler).not.toBeNull();
      retryClickHandler!();
      expect(reloaded).toBe(true);
    });

    // [Audit R84 P1 #4 & R92 P3] Verify production Rolldown moduleIds directly prove all 84 intercepted/pruned Phaser modules
    // (including Round-4A/4B/4C/4D/4E/4F/4G/4H pruned modules) are excluded while non-intercepted geom/rectangle/Contains.js
    // & core/Game.js stay bundled.
    const cfgForGraph = createAshtideViteConfig({ env: { SOURCE_DATE_EPOCH: '1700000000' } });
    const buildRes = await viteBuild({
      ...cfgForGraph,
      configFile: false,
      logLevel: 'silent',
      build: {
        ...cfgForGraph.build,
        write: false,
      },
    });
    const buildOutputs = (Array.isArray(buildRes) ? buildRes : [buildRes]).flatMap((r) =>
      'output' in r ? r.output : [],
    );
    const phaserGraphChunk = buildOutputs.find(
      (o) => o.type === 'chunk' && /^assets\/phaser-engine-[^/]+\.js$/.test(o.fileName),
    );
    expect(phaserGraphChunk?.type).toBe('chunk');
    const normalizedModuleIds =
      phaserGraphChunk && phaserGraphChunk.type === 'chunk'
        ? phaserGraphChunk.moduleIds.map((id) => id.replace(/\\/g, '/').split('?', 1)[0] ?? '')
        : [];
    // Ensure POSIX-normalized resolveId prevents duplicate module inclusion (e.g. D:/... vs D:\... on Windows)
    const canonicalCounts = new Map<string, number>();
    for (const id of normalizedModuleIds) {
      const canonical = id.toLowerCase();
      canonicalCounts.set(canonical, (canonicalCounts.get(canonical) ?? 0) + 1);
    }
    const duplicateModuleIds = [...canonicalCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([canonical, count]) => `${canonical} (${count}x)`);
    expect(duplicateModuleIds, 'expected zero duplicate normalized moduleIds in phaser-engine').toEqual([]);
    expect(normalizedModuleIds.some((id) => id.endsWith('/node_modules/phaser/src/core/Game.js'))).toBe(true);
    expect(
      normalizedModuleIds.some((id) => id.endsWith('/node_modules/phaser/src/geom/rectangle/Contains.js')),
    ).toBe(true);
    // Round-4I: ALL 10 virtual event barrels MUST live inside phaser-engine (zero chunk bleed, zero stock event subfiles across ALL chunks)
    const allChunkModuleIds = buildOutputs.flatMap((o) =>
      o.type === 'chunk'
        ? o.moduleIds.map((id) => id.replace(/\\/g, '/').split('?', 1)[0] ?? '')
        : [],
    );
    const remainingStockEventModules = allChunkModuleIds.filter(
      (id) =>
        id.includes('/node_modules/phaser/src/') &&
        id.includes('/events/') &&
        !id.endsWith('/node_modules/phaser/src/events/EventEmitter.js'),
    );
    expect(remainingStockEventModules, 'expected zero stock Phaser event-constant files across all chunks').toEqual([]);
    for (const barrelSubpath of Object.keys(PHASER_SLIM_EVENT_BARRELS)) {
      const expectedVirtualId = `${PHASER_SLIM_EVENT_VIRTUAL_PREFIX}${barrelSubpath}`;
      expect(
        normalizedModuleIds.includes(expectedVirtualId),
        `expected phaser-engine to contain ${expectedVirtualId}`,
      ).toBe(true);
    }
    const leakedVirtualEventChunks = buildOutputs
      .filter((o) => o.type === 'chunk' && !/^assets\/phaser-engine-[^/]+\.js$/.test(o.fileName))
      .filter((o) =>
        o.type === 'chunk' &&
        o.moduleIds.some((id) => id.startsWith(PHASER_SLIM_EVENT_VIRTUAL_PREFIX)),
      )
      .map((o) => o.fileName);
    expect(leakedVirtualEventChunks, 'expected zero virtual event barrels outside phaser-engine').toEqual([]);
    for (const excludedSubpath of [
      '/node_modules/phaser/src/renderer/webgl/PipelineManager.js',
      '/node_modules/phaser/src/gameobjects/components/FX.js',
      '/node_modules/phaser/src/textures/parsers/index.js',
      '/node_modules/phaser/src/textures/DynamicTexture.js',
      '/node_modules/phaser/src/create/GenerateTexture.js',
      '/node_modules/phaser/src/animations/AnimationManager.js',
      '/node_modules/phaser/src/math/index.js',
      '/node_modules/phaser/src/cameras/2d/effects/index.js',
      '/node_modules/phaser/src/math/Matrix4.js',
      '/node_modules/phaser/src/device/Video.js',
      '/node_modules/phaser/src/device/Audio.js',
      '/node_modules/phaser/src/core/DebugHeader.js',
      '/node_modules/phaser/src/gameobjects/components/index.js',
      '/node_modules/phaser/src/gameobjects/components/Mask.js',
      '/node_modules/phaser/src/utils/array/index.js',
      '/node_modules/phaser/src/data/DataManager.js',
      '/node_modules/phaser/src/cache/CacheManager.js',
      '/node_modules/phaser/src/cache/BaseCache.js',
      '/node_modules/phaser/src/input/keyboard/combo/KeyCombo.js',
      '/node_modules/phaser/src/renderer/snapshot/WebGLSnapshot.js',
      '/node_modules/phaser/src/renderer/snapshot/CanvasSnapshot.js',
      '/node_modules/phaser/src/geom/circle/Circle.js',
      '/node_modules/phaser/src/geom/circle/Contains.js',
      '/node_modules/phaser/src/geom/ellipse/Ellipse.js',
      '/node_modules/phaser/src/geom/ellipse/Contains.js',
      '/node_modules/phaser/src/geom/triangle/Triangle.js',
      '/node_modules/phaser/src/geom/triangle/Contains.js',
      '/node_modules/phaser/src/geom/rectangle/Rectangle.js',
      '/node_modules/phaser/src/geom/rectangle/GetPoint.js',
      '/node_modules/phaser/src/geom/rectangle/GetPoints.js',
      '/node_modules/phaser/src/geom/rectangle/Perimeter.js',
      '/node_modules/phaser/src/geom/rectangle/Random.js',
      '/node_modules/phaser/src/geom/line/Line.js',
      '/node_modules/phaser/src/geom/line/GetPoint.js',
      '/node_modules/phaser/src/geom/line/GetPoints.js',
      '/node_modules/phaser/src/geom/line/Length.js',
      '/node_modules/phaser/src/geom/line/Random.js',
      '/node_modules/phaser/src/display/color/Color.js',
      '/node_modules/phaser/src/display/color/ValueToColor.js',
      '/node_modules/phaser/src/display/color/HexStringToColor.js',
      '/node_modules/phaser/src/display/color/RGBStringToColor.js',
      '/node_modules/phaser/src/display/color/IntegerToColor.js',
      '/node_modules/phaser/src/display/color/IntegerToRGB.js',
      '/node_modules/phaser/src/display/color/ObjectToColor.js',
      '/node_modules/phaser/src/display/color/GetColor.js',
      '/node_modules/phaser/src/display/color/GetColor32.js',
      '/node_modules/phaser/src/display/color/HSVToRGB.js',
      '/node_modules/phaser/src/display/color/RGBToHSV.js',
      '/node_modules/phaser/src/math/random-data-generator/RandomDataGenerator.js',
      '/node_modules/phaser/src/gameobjects/components/PostPipeline.js',
      '/node_modules/phaser/src/structs/Map.js',
      '/node_modules/phaser/src/device/CanvasFeatures.js',
      '/node_modules/phaser/src/utils/array/StableSort.js',
      '/node_modules/phaser/src/structs/List.js',
      '/node_modules/phaser/src/gameobjects/components/GetBounds.js',
      '/node_modules/phaser/src/math/RotateAround.js',
      '/node_modules/phaser/src/loader/events/index.js',
      '/node_modules/phaser/src/scene/GetPhysicsPlugins.js',
      '/node_modules/phaser/src/dom/CreateDOMContainer.js',
      '/node_modules/phaser/src/math/Vector2.js',
      '/node_modules/phaser/src/gameobjects/UpdateList.js',
      '/node_modules/phaser/src/device/Fullscreen.js',
      '/node_modules/phaser/src/scene/ScenePlugin.js',
      '/node_modules/phaser/src/cameras/2d/Camera.js',
      '/node_modules/phaser/src/geom/rectangle/CenterOn.js',
      '/node_modules/phaser/src/input/InputPlugin.js',
      '/node_modules/phaser/src/input/CreateInteractiveObject.js',
      '/node_modules/phaser/src/input/CreatePixelPerfectHandler.js',
      '/node_modules/phaser/src/plugins/PluginManager.js',
      '/node_modules/phaser/src/loader/FileTypesManager.js',
      '/node_modules/phaser/src/device/Features.js',
      '/node_modules/phaser/src/gameobjects/components/ToJSON.js',
      '/node_modules/phaser/src/scene/SceneManager.js',
      '/node_modules/phaser/src/scale/ScaleManager.js',
      '/node_modules/phaser/src/cameras/2d/CameraManager.js',
      '/node_modules/phaser/src/cameras/2d/BaseCamera.js',
      '/node_modules/phaser/src/textures/TextureManager.js',
      '/node_modules/phaser/src/textures/CanvasTexture.js',
      '/node_modules/phaser/src/input/InputManager.js',
      '/node_modules/phaser/src/input/Pointer.js',
      '/node_modules/phaser/src/math/angle/Between.js',
      '/node_modules/phaser/src/math/distance/DistanceBetween.js',
      '/node_modules/phaser/src/math/fuzzy/Equal.js',
      '/node_modules/phaser/src/math/interpolation/SmoothStepInterpolation.js',
      '/node_modules/phaser/src/core/Config.js',
      '/node_modules/phaser/src/input/keyboard/KeyboardPlugin.js',
      '/node_modules/phaser/src/input/keyboard/keys/KeyMap.js',
      '/node_modules/phaser/src/gameobjects/text/Text.js',
      '/node_modules/phaser/src/gameobjects/text/TextStyle.js',
      '/node_modules/phaser/src/utils/object/GetAdvancedValue.js',
      '/node_modules/phaser/src/dom/RemoveFromDOM.js',
      '/tools/release/phaser-slim-math.cjs',
      '/node_modules/phaser/src/renderer/canvas/CanvasRenderer.js',
      '/node_modules/phaser/src/renderer/canvas/utils/GetBlendModes.js',
    ]) {
      expect(
        normalizedModuleIds.some((id) => id.endsWith(excludedSubpath)),
        `expected slim phaser-engine moduleIds to exclude ${excludedSubpath}`,
      ).toBe(false);
    }
  }, 60_000);

  it('end-to-end repro CLI succeeds in --single --json mode and fails non-zero on root-absolute ASHTIDE_BASE', () => {
    withTempDir('ashtide-rel-cli-e2e-', (tmpDir) => {
      // Verify native Node 26 CLI execution with --single --json --out-dir
      const cliOutDir = join(tmpDir, 'dist-cli');
      const cliRes = spawnSync(
        process.execPath,
        [resolve(PROJECT_ROOT, 'tools/release/repro.ts'), '--single', '--json', `--out-dir=${cliOutDir}`],
        {
          cwd: PROJECT_ROOT,
          encoding: 'utf8',
          stdio: 'pipe',
          windowsHide: true,
          timeout: 120_000,
        },
      );
      expect(cliRes.error).toBeUndefined();
      expect(cliRes.status, `CLI stderr: ${String(cliRes.stderr ?? '')}`).toBe(0);
      const parsedCliReport = JSON.parse(String(cliRes.stdout ?? '')) as ReproVerificationReport;
      expect(parsedCliReport.ok).toBe(true);
      expect(parsedCliReport.runs).toBe(1);
      expect(parsedCliReport.builds).toHaveLength(1);
      expect(parsedCliReport.builds[0]?.htmlAuditErrors).toEqual([]);

      // Negative E2E CLI check: root-absolute ASHTIDE_BASE must fail HTML portability audit with non-zero exit
      const badBaseOutDir = join(tmpDir, 'dist-bad-base');
      const badCliRes = spawnSync(
        process.execPath,
        [resolve(PROJECT_ROOT, 'tools/release/repro.ts'), '--single', `--out-dir=${badBaseOutDir}`],
        {
          cwd: PROJECT_ROOT,
          env: { ...process.env, ASHTIDE_BASE: '/abs-subpath/' },
          encoding: 'utf8',
          stdio: 'pipe',
          windowsHide: true,
          timeout: 120_000,
        },
      );
      expect(badCliRes.error).toBeUndefined();
      expect(badCliRes.status).toBe(1);
      expect(String(badCliRes.stderr ?? '')).toContain('FAIL');
      expect(String(badCliRes.stderr ?? '')).toContain('/abs-subpath/assets/');
    });
  }, 60_000);

  it('[Audit R47 P0] Vite dev server optimizeDeps applies PHASER_SLIM_DEFINES and slim PipelineManager/FX without phaser3spectorjs or BloomFX', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'ashtide-dev-opt-test-'));
    let server: Awaited<ReturnType<typeof createServer>> | null = null;
    try {
      server = await createServer({
        root: PROJECT_ROOT,
        cacheDir,
        logLevel: 'silent',
        server: { port: 0, strictPort: false },
      });
      await server.listen();
      const addr = server.httpServer?.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      expect(port).toBeGreaterThan(0);

      const slimRes = await fetch(`http://127.0.0.1:${port}/tools/release/phaser-slim.js`);
      expect(slimRes.status).toBe(200);
      const slimCode = await slimRes.text();
      // Every direct `phaser/src/...` import in `phaser-slim.js` (including Round-4D UpdateList/ScenePlugin/Camera)
      // MUST route through Vite `optimizeDeps` browser-ESM chunks and NEVER leak raw `.cjs` URLs to Chrome.
      expect(slimCode).not.toContain('.cjs');
      const gameImportMatch = /from\s+"([^"]*phaser_src_core_Game[^"]*)"/.exec(slimCode);
      expect(gameImportMatch?.[1]).toBeTruthy();
      const updateListImportMatch = /from\s+"([^"]*phaser_src_gameobjects_UpdateList[^"]*)"/.exec(slimCode);
      expect(updateListImportMatch?.[1]).toBeTruthy();
      const scenePluginImportMatch = /from\s+"([^"]*phaser_src_scene_ScenePlugin[^"]*)"/.exec(slimCode);
      expect(scenePluginImportMatch?.[1]).toBeTruthy();
      const cameraImportMatch = /from\s+"([^"]*phaser_src_cameras_2d_Camera__js[^"]*)"/.exec(slimCode);
      expect(cameraImportMatch?.[1]).toBeTruthy();
      const inputPluginImportMatch = /from\s+"([^"]*phaser_src_input_InputPlugin__js[^"]*)"/.exec(slimCode);
      expect(inputPluginImportMatch?.[1]).toBeTruthy();
      const cameraManagerImportMatch = /from\s+"([^"]*phaser_src_cameras_2d_CameraManager__js[^"]*)"/.exec(slimCode);
      expect(cameraManagerImportMatch?.[1]).toBeTruthy();
      const baseCameraImportMatch = /from\s+"([^"]*phaser_src_cameras_2d_BaseCamera__js[^"]*)"/.exec(slimCode);
      expect(baseCameraImportMatch?.[1]).toBeTruthy();
      const inputManagerImportMatch = /from\s+"([^"]*phaser_src_input_InputManager__js[^"]*)"/.exec(slimCode);
      expect(inputManagerImportMatch?.[1]).toBeTruthy();
      const pointerImportMatch = /from\s+"([^"]*phaser_src_input_Pointer__js[^"]*)"/.exec(slimCode);
      expect(pointerImportMatch?.[1]).toBeTruthy();
      const keyboardPluginImportMatch = /from\s+"([^"]*phaser_src_input_keyboard_KeyboardPlugin__js[^"]*)"/.exec(slimCode);
      expect(keyboardPluginImportMatch?.[1]).toBeTruthy();
      const textImportMatch = /from\s+"([^"]*phaser_src_gameobjects_text_Text__js[^"]*)"/.exec(slimCode);
      expect(textImportMatch?.[1]).toBeTruthy();
      // [Audit R104 P1 #4] Verify all 4 direct Round-4I event-barrel imports in phaser-slim.js resolve to browser-ESM chunks with real event payloads
      const directEventBarrelChecks: ReadonlyArray<[RegExp, string, string]> = [
        [/from\s+"([^"]*phaser_src_core_events[^"]*)"/, 'core/events', 'systemready'],
        [/from\s+"([^"]*phaser_src_scene_events[^"]*)"/, 'scene/events', 'shutdown'],
        [/from\s+"([^"]*phaser_src_cameras_2d_events[^"]*)"/, 'cameras/2d/events', 'camerashakestart'],
        [/from\s+"([^"]*phaser_src_input_events[^"]*)"/, 'input/events', 'pointerdown'],
      ];
      const directEventDepUrls: Array<[string, string, string]> = [];
      for (const [re, label, expectedLiteral] of directEventBarrelChecks) {
        const m = re.exec(slimCode);
        expect(m?.[1], `expected phaser-slim.js to import optimizeDeps chunk for ${label}`).toBeTruthy();
        directEventDepUrls.push([m![1]!, label, expectedLiteral]);
      }

      for (const depUrl of [
        gameImportMatch![1]!,
        updateListImportMatch![1]!,
        scenePluginImportMatch![1]!,
        cameraImportMatch![1]!,
        inputPluginImportMatch![1]!,
        cameraManagerImportMatch![1]!,
        baseCameraImportMatch![1]!,
        inputManagerImportMatch![1]!,
        pointerImportMatch![1]!,
        keyboardPluginImportMatch![1]!,
        textImportMatch![1]!,
      ]) {
        const depRes = await fetch(`http://127.0.0.1:${port}${depUrl}`);
        expect(depRes.status, `expected 200 for ${depUrl}`).toBe(200);
        const depBody = await depRes.text();
        expect(depBody, `expected browser ESM default export in ${depUrl}`).toContain('export default');
        expect(depBody, `expected no top-level raw CJS module.exports in ${depUrl}`).not.toMatch(/^module\.exports\s*=/m);
      }
      for (const [depUrl, label, expectedLiteral] of directEventDepUrls) {
        const depRes = await fetch(`http://127.0.0.1:${port}${depUrl}`);
        expect(depRes.status, `expected 200 for ${label} (${depUrl})`).toBe(200);
        const depBody = await depRes.text();
        expect(depBody, `expected browser ESM default export in ${label}`).toContain('export default');
        expect(depBody, `expected no top-level raw CJS module.exports in ${label}`).not.toMatch(/^module\.exports\s*=/m);
        expect(depBody, `expected event literal "${expectedLiteral}" in ${label} chunk`).toContain(expectedLiteral);
      }

      // [Audit R71 P1] Read ALL pre-bundled optimizeDeps chunks in cacheDir/deps (Rolldown hoists shared
      // TextureManager/FX chunks out of phaser_src_core_Game*) so negative & positive per-stub checks are non-vacuous
      const depsDir = join(cacheDir, 'deps');
      const depJsFiles = readdirSync(depsDir).filter((f) => f.endsWith('.js'));
      expect(depJsFiles.length).toBeGreaterThan(0);
      const allDepsBody = depJsFiles.map((f) => readFileSync(join(depsDir, f), 'utf8')).join('\n');
      expect(allDepsBody).not.toContain('phaser3spectorjs');
      expect(allDepsBody).not.toContain('SHADER_NAME BLOOM_FS');
      expect(allDepsBody).not.toContain('SHADER_NAME GLOW_FS');
      expect(allDepsBody).not.toContain('uMainSampler2');
      expect(allDepsBody).not.toContain('Invalid Texture Atlas XML');
      expect(allDepsBody).not.toContain('batchDrawFrame');
      expect(allDepsBody).not.toContain('#9D9D9D');
      expect(allDepsBody).not.toContain('animationcomplete');
      expect(allDepsBody).not.toContain('calculateW');
      expect(allDepsBody).not.toContain('Expo.easeInOut');
      expect(allDepsBody).not.toContain('effectComplete');
      expect(allDepsBody).not.toContain('lookAtRH');
      expect(allDepsBody).not.toContain('makeRotationAxis');
      expect(allDepsBody).not.toContain('video/mp4');
      expect(allDepsBody).not.toContain('audio/mp4; codecs="ec-3"');
      expect(allDepsBody).not.toContain('requestVideoFrameCallback');
      expect(allDepsBody).not.toContain('rotateToPath');
      expect(allDepsBody).not.toContain('setBitmap');
      expect(allDepsBody).not.toContain('setShape');
      expect(allDepsBody).not.toContain('HTML5 Audio');
      expect(allDepsBody).not.toContain('rotateLeft');
      expect(allDepsBody).not.toContain('rotateRight');
      expect(allDepsBody).not.toContain('CHANGE_DATA_KEY');
      expect(allDepsBody).not.toContain('resetOnWrongKey');
      expect(allDepsBody).not.toContain('maxKeyDelay');
      expect(allDepsBody).not.toContain('.readPixels(');
      expect(allDepsBody).not.toContain('diameter');
      expect(allDepsBody).not.toContain('getMajorRadius');
      expect(allDepsBody).not.toContain('getMinorRadius');
      expect(allDepsBody).not.toContain('getPointA');
      expect(allDepsBody).not.toContain('getPointB');
      expect(allDepsBody).not.toContain('console.group');
      expect(allDepsBody).not.toContain('HSVToRGB');
      expect(allDepsBody).not.toContain('RGBToHSV');
      expect(allDepsBody).not.toContain('getBoundsTransformMatrix');
      expect(allDepsBody).not.toContain('iVBORw0KGgoAAAANSUhEUgAAAAQAAAABAQMAAADD8p2O');
      expect(allDepsBody).not.toContain('AAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==');
      expect(allDepsBody).not.toContain('msExit');
      expect(allDepsBody).not.toContain('mozCancel');
      expect(allDepsBody).not.toContain('checkValidTransition');
      expect(allDepsBody).not.toContain('sortDropZoneHandler');
      expect(allDepsBody).not.toContain('Missing `plugin` for key:');
      expect(allDepsBody).not.toContain('oGetUserMedia');
      expect(allDepsBody).not.toContain('payloadComplete');
      expect(allDepsBody).not.toContain('mozLockOrientation');
      expect(allDepsBody).not.toContain('centerToBounds()');
      expect(allDepsBody).not.toContain('Cannot getBase64 from WebGL Texture');
      expect(allDepsBody).not.toContain('putImageData(');
      expect(allDepsBody).not.toContain('getPixel(');
      expect(allDepsBody).not.toContain('hitAreaCallback(');
      expect(allDepsBody).not.toContain('.pointWithinHitArea(');
      expect(allDepsBody).not.toContain('.setBounds(');
      expect(allDepsBody).not.toContain('this.manager.time');
      expect(allDepsBody).not.toContain('capacitor://');
      expect(allDepsBody).not.toContain('addCaptures(');
      expect(allDepsBody).not.toContain('wordWrapWidth < a single character');
      expect(allDepsBody).not.toContain('renderToGame');
      expect(allDepsBody).not.toContain('WEBGL_compressed_texture_');
      expect(allDepsBody).not.toContain('addDepthStencilBuffer');
      expect(allDepsBody).not.toContain('this.glFuncMap');
      expect(allDepsBody).toContain('ASHTIDE_PHASER_MODE=slim');
      expect(allDepsBody).toContain('ASHTIDE_PHASER_MODE=full');
      expect(allDepsBody).toContain('PipelineManager');
      expect(allDepsBody).toContain('FX.enable');
      expect(allDepsBody).toContain('Textures.Parsers');
      expect(allDepsBody).toContain('Textures.DynamicTexture');
      expect(allDepsBody).toContain('AnimationManager');
      expect(allDepsBody).toContain('Cameras.Scene2D.Effects.');
      expect(allDepsBody).toContain('Math.Matrix4');
      expect(allDepsBody).toContain('GameObjects.Components.Mask');
      expect(allDepsBody).toContain('Data.DataManager');
      expect(allDepsBody).toContain('Cache.CacheManager');
      expect(allDepsBody).toContain('Input.Keyboard.KeyboardPlugin');
      expect(allDepsBody).not.toContain('Renderer.Snapshot');
      expect(allDepsBody).toContain('Geom.Rectangle');
      expect(allDepsBody).toContain('Display.Color');
      expect(allDepsBody).not.toContain('Math.RandomDataGenerator.');
      expect(allDepsBody).not.toContain('// tools/release/phaser-slim-math.cjs');
      expect(allDepsBody).toContain('GameObjects.Text');
      expect(allDepsBody).toContain('GameObjects.TextStyle');
      expect(allDepsBody).toContain('Renderer.Canvas.CanvasRenderer');
      expect(allDepsBody).toContain('Renderer.WebGL.WebGLRenderer');
      expect(allDepsBody).toContain('Renderer.WebGL.WebGLPipeline');
      expect(allDepsBody).toContain('Renderer.WebGL.WebGLShader');
      expect(allDepsBody).toContain('Geom.Polygon.Earcut');
      expect(allDepsBody).toContain('Textures.Frame');
      expect(allDepsBody).toContain('Textures.Texture');
      expect(allDepsBody).toContain('GameObjects.Graphics');
      expect(allDepsBody).toContain('GameObjects.GameObject');
      expect(allDepsBody).toContain('Structs.Size');
      expect(allDepsBody).toContain('GameObjects.Components.TransformMatrix');
      expect(allDepsBody).toContain('GameObjects.Components.Transform');
      expect(allDepsBody).toContain('GameObjects.Components.PostPipeline');
      expect(allDepsBody).toContain('Structs.List');
      expect(allDepsBody).toContain('Scenes.GetPhysicsPlugins');
      expect(allDepsBody).toContain('DOM.CreateDOMContainer');
      expect(allDepsBody).toContain('GameObjects.Components.GetBounds');
      expect(allDepsBody).toContain('Math.Vector2');
      expect(allDepsBody).toContain('GameObjects.UpdateList.add');
      expect(allDepsBody).toContain('Scenes.ScenePlugin');
      expect(allDepsBody).toContain('Cameras.Scene2D.Camera');
      expect(allDepsBody).toContain('Input.InputPlugin');
      expect(allDepsBody).toContain('Plugins.PluginManager');
      expect(allDepsBody).toContain('GameObjects.Components.ToJSON');
      expect(allDepsBody).toContain('Scenes.SceneManager');
      expect(allDepsBody).toContain('Scale.ScaleManager');
      expect(allDepsBody).toContain('Cameras.Scene2D.CameraManager');
      expect(allDepsBody).toContain('Cameras.Scene2D.BaseCamera');
      expect(allDepsBody).toContain('Textures.TextureManager');
      expect(allDepsBody).toContain('Textures.CanvasTexture');
      expect(allDepsBody).toContain('Input.InputManager');
      expect(allDepsBody).toContain('Input.Pointer');
      expect(allDepsBody).toContain('// tools/release/phaser-slim-unsupported.cjs');
      // [Audit R84 P1 #4 & R93 P2-2] Exact Rolldown source-header checks in dev optimizeDeps prove individual files
      // (including Round-4A/4B/4C/4D/4E/4F/4G/4H pruned modules) are excluded while core/Game.js & rectangle/Contains.js stay
      expect(allDepsBody).toContain('// node_modules/phaser/src/core/Game.js');
      expect(allDepsBody).toContain('// node_modules/phaser/src/geom/rectangle/Contains.js');
      // Verify each slim CJS module header appears at most once across dev optimizeDeps chunks (no Windows path duplication)
      const devSlimHeaders = [...allDepsBody.matchAll(/^\/\/ (tools\/release\/phaser-slim-[^.\r\n]+\.cjs)$/gm)].map(
        (m) => m[1]!,
      );
      expect(devSlimHeaders.length).toBeGreaterThan(0);
      const devSlimCounts = new Map<string, number>();
      for (const h of devSlimHeaders) {
        devSlimCounts.set(h, (devSlimCounts.get(h) ?? 0) + 1);
      }
      const duplicateDevSlimHeaders = [...devSlimCounts.entries()]
        .filter(([, count]) => count > 1)
        .map(([h, count]) => `${h} (${count}x)`);
      expect(duplicateDevSlimHeaders).toEqual([]);
      for (const excludedDevModule of [
        '// node_modules/phaser/src/cache/CacheManager.js',
        '// node_modules/phaser/src/cache/BaseCache.js',
        '// node_modules/phaser/src/renderer/snapshot/WebGLSnapshot.js',
        '// node_modules/phaser/src/renderer/snapshot/CanvasSnapshot.js',
        '// node_modules/phaser/src/geom/circle/Circle.js',
        '// node_modules/phaser/src/geom/circle/Contains.js',
        '// node_modules/phaser/src/geom/ellipse/Ellipse.js',
        '// node_modules/phaser/src/geom/ellipse/Contains.js',
        '// node_modules/phaser/src/geom/triangle/Triangle.js',
        '// node_modules/phaser/src/geom/triangle/Contains.js',
        '// node_modules/phaser/src/geom/rectangle/Rectangle.js',
        '// node_modules/phaser/src/geom/rectangle/GetPoint.js',
        '// node_modules/phaser/src/geom/rectangle/GetPoints.js',
        '// node_modules/phaser/src/geom/rectangle/Perimeter.js',
        '// node_modules/phaser/src/geom/rectangle/Random.js',
        '// node_modules/phaser/src/geom/line/Line.js',
        '// node_modules/phaser/src/display/color/Color.js',
        '// node_modules/phaser/src/display/color/ValueToColor.js',
        '// node_modules/phaser/src/display/color/HSVToRGB.js',
        '// node_modules/phaser/src/display/color/RGBToHSV.js',
        '// node_modules/phaser/src/math/random-data-generator/RandomDataGenerator.js',
        '// node_modules/phaser/src/gameobjects/components/PostPipeline.js',
        '// node_modules/phaser/src/structs/Map.js',
        '// node_modules/phaser/src/device/CanvasFeatures.js',
        '// node_modules/phaser/src/utils/array/StableSort.js',
        '// node_modules/phaser/src/structs/List.js',
        '// node_modules/phaser/src/gameobjects/components/GetBounds.js',
        '// node_modules/phaser/src/math/RotateAround.js',
        '// node_modules/phaser/src/loader/events/index.js',
        '// node_modules/phaser/src/scene/GetPhysicsPlugins.js',
        '// node_modules/phaser/src/dom/CreateDOMContainer.js',
        '// node_modules/phaser/src/math/Vector2.js',
        '// node_modules/phaser/src/gameobjects/UpdateList.js',
        '// node_modules/phaser/src/device/Fullscreen.js',
        '// node_modules/phaser/src/scene/ScenePlugin.js',
        '// node_modules/phaser/src/cameras/2d/Camera.js',
        '// node_modules/phaser/src/geom/rectangle/CenterOn.js',
        '// node_modules/phaser/src/input/InputPlugin.js',
        '// node_modules/phaser/src/input/CreateInteractiveObject.js',
        '// node_modules/phaser/src/input/CreatePixelPerfectHandler.js',
        '// node_modules/phaser/src/plugins/PluginManager.js',
        '// node_modules/phaser/src/loader/FileTypesManager.js',
        '// node_modules/phaser/src/device/Features.js',
        '// node_modules/phaser/src/gameobjects/components/ToJSON.js',
        '// node_modules/phaser/src/scene/SceneManager.js',
        '// node_modules/phaser/src/scale/ScaleManager.js',
        '// node_modules/phaser/src/cameras/2d/CameraManager.js',
        '// node_modules/phaser/src/cameras/2d/BaseCamera.js',
        '// node_modules/phaser/src/textures/TextureManager.js',
        '// node_modules/phaser/src/textures/CanvasTexture.js',
        '// node_modules/phaser/src/input/InputManager.js',
        '// node_modules/phaser/src/input/Pointer.js',
        '// node_modules/phaser/src/math/angle/Between.js',
        '// node_modules/phaser/src/math/distance/DistanceBetween.js',
        '// node_modules/phaser/src/math/fuzzy/Equal.js',
        '// node_modules/phaser/src/math/interpolation/SmoothStepInterpolation.js',
        '// node_modules/phaser/src/input/events/index.js',
        '// node_modules/phaser/src/input/events/POINTER_DOWN_EVENT.js',
        '// node_modules/phaser/src/scene/events/index.js',
        '// node_modules/phaser/src/scene/events/CREATE_EVENT.js',
        '// node_modules/phaser/src/core/events/index.js',
        '// node_modules/phaser/src/core/events/BOOT_EVENT.js',
        '// node_modules/phaser/src/cameras/2d/events/index.js',
        '// node_modules/phaser/src/gameobjects/events/index.js',
        '// node_modules/phaser/src/scale/events/index.js',
        '// node_modules/phaser/src/textures/events/index.js',
        '// node_modules/phaser/src/renderer/events/index.js',
        '// node_modules/phaser/src/renderer/webgl/pipelines/events/index.js',
        '// node_modules/phaser/src/input/keyboard/events/index.js',
        '// node_modules/phaser/src/core/Config.js',
        '// node_modules/phaser/src/input/keyboard/KeyboardPlugin.js',
        '// node_modules/phaser/src/input/keyboard/keys/KeyMap.js',
        '// node_modules/phaser/src/gameobjects/text/Text.js',
        '// node_modules/phaser/src/gameobjects/text/TextStyle.js',
        '// node_modules/phaser/src/utils/object/GetAdvancedValue.js',
        '// node_modules/phaser/src/dom/RemoveFromDOM.js',
        '// tools/release/phaser-slim-math.cjs',
        '// node_modules/phaser/src/renderer/canvas/CanvasRenderer.js',
        '// node_modules/phaser/src/renderer/canvas/utils/GetBlendModes.js',
        '// node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
        '// node_modules/phaser/src/renderer/webgl/WebGLPipeline.js',
        '// node_modules/phaser/src/renderer/webgl/WebGLShader.js',
        '// node_modules/phaser/src/renderer/webgl/pipelines/SinglePipeline.js',
        '// node_modules/phaser/src/device/OS.js',
        '// node_modules/phaser/src/device/Browser.js',
        '// node_modules/phaser/src/geom/polygon/Earcut.js',
        '// node_modules/phaser/src/textures/Frame.js',
        '// node_modules/phaser/src/textures/Texture.js',
        '// node_modules/phaser/src/gameobjects/graphics/Graphics.js',
        '// node_modules/phaser/src/gameobjects/graphics/GraphicsWebGLRenderer.js',
        '// node_modules/phaser/src/gameobjects/graphics/GraphicsCanvasRenderer.js',
        '// tools/release/phaser-slim-geom-ellipse.cjs',
        '// node_modules/phaser/src/renderer/webgl/RenderTarget.js',
        '// node_modules/phaser/src/renderer/webgl/wrappers/WebGLFramebufferWrapper.js',
        '// tools/release/phaser-slim-snapshot-stub.cjs',
      ]) {
        expect(allDepsBody, `expected dev optimizeDeps to exclude ${excludedDevModule}`).not.toContain(
          excludedDevModule,
        );
      }
      // Round-4I: Zero stock Phaser event-constant files (ONLY EventEmitter.js) may remain in dev optimizeDeps,
      // and all 10 consolidated virtual event barrels MUST positively appear in dev optimizeDeps with zero duplicates.
      const matchedDevStockEvents = [
        ...allDepsBody.matchAll(/^\/\/ (node_modules\/phaser\/src\/(?:[^\r\n]*\/)?events\/[^\r\n]+)$/gm),
      ].map((m) => m[1]!);
      expect(
        matchedDevStockEvents,
        'expected ONLY EventEmitter.js among stock Phaser /events/ headers in dev optimizeDeps',
      ).toEqual(['node_modules/phaser/src/events/EventEmitter.js']);
      for (const barrelSubpath of Object.keys(PHASER_SLIM_EVENT_BARRELS)) {
        const expectedMarker = `ashtide-phaser-slim-events:${barrelSubpath}`;
        const hits = allDepsBody.split(expectedMarker).length - 1;
        expect(hits, `expected dev optimizeDeps to contain virtual barrel ${expectedMarker} exactly once`).toBe(1);
      }
      for (const uniqueEventLiteral of [
        'camerafadeincomplete',
        'contextlost',
        'textureready',
        'pointerlockchange',
        'keycombomatch',
        'losewebgl',
        'pipelineafterflush',
        'enterfullscreen',
        'transitioncomplete',
        'addtexture-',
      ]) {
        expect(
          allDepsBody,
          `expected dev optimizeDeps to include consolidated event literal "${uniqueEventLiteral}"`,
        ).toContain(uniqueEventLiteral);
      }
    } finally {
      await server?.close();
      rmSync(cacheDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }, 60_000);
});

describe('R168-C phaser-slim Config / WebGLPipeline / WebGLRenderer differential parity', () => {
  it('matches stock Phaser 3.90 core/Config.js across all 68 live properties and edge cases', () => {
    const loadModule = (absPath: string, extraWindow: Record<string, unknown>, reqMap: Record<string, unknown>) => {
      const mod: { exports: unknown } = { exports: {} };
      const ctx = createContext({
        module: mod,
        exports: mod.exports,
        window: extraWindow,
        require: (id: string) => {
          if (id in reqMap) return reqMap[id];
          throw new Error(`Unexpected require(${id}) in ${absPath}`);
        },
      });
      runInContext(readFileSync(absPath, 'utf8'), ctx);
      return mod.exports as new (cfg?: unknown) => Record<string, unknown>;
    };

    const realClass = loadModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/Class.js'), {}, {});
    const realGetFast = loadModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/object/GetFastValue.js'), {}, {});
    const realGetValue = loadModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/object/GetValue.js'), {}, {});
    const realIsPlain = loadModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/object/IsPlainObject.js'), {}, {});
    const noopFn = () => undefined;
    const sharedWin: Record<string, unknown> = {};
    const sharedDevice = { input: { touch: true }, os: { android: false }, browser: { es2019: true }, features: { stableSort: 1 } };
    const sharedConst = { AUTO: 0, CANVAS: 1, WEBGL: 2, LOG_VERSION: '3.90.0' };
    const sharedDefaultPlugins = { DefaultScene: ['InputPlugin', 'Clock'] };
    const sharedPipelineConst = { MULTI_PIPELINE: 'MultiPipeline' };
    const sharedValueToColor = (v: unknown) => ({ value: v, alpha: 255 });

    const SlimConfig = loadModule(PHASER_SLIM_CONFIG, sharedWin, {
      'phaser/src/utils/Class.js': realClass,
      'phaser/src/const.js': sharedConst,
      'phaser/src/plugins/DefaultPlugins.js': sharedDefaultPlugins,
      'phaser/src/device/index.js': sharedDevice,
      'phaser/src/utils/NOOP.js': noopFn,
      'phaser/src/renderer/webgl/pipelines/const.js': sharedPipelineConst,
      'phaser/src/display/color/ValueToColor.js': sharedValueToColor,
    });
    const StockConfig = loadModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/core/Config.js'), sharedWin, {
      '../utils/Class': realClass,
      '../const': sharedConst,
      '../plugins/DefaultPlugins': sharedDefaultPlugins,
      '../device': sharedDevice,
      '../utils/object/GetFastValue': realGetFast,
      '../utils/object/GetValue': realGetValue,
      '../utils/object/IsPlainObject': realIsPlain,
      '../utils/NOOP': noopFn,
      '../math/': { RandomDataGenerator: function () {} },
      '../renderer/webgl/pipelines/const': sharedPipelineConst,
      '../display/color/ValueToColor': sharedValueToColor,
    });

    const LIVE_PROPS = [
      'width', 'height', 'zoom', 'parent', 'scaleMode', 'expandParent', 'autoRound', 'autoCenter',
      'resizeInterval', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'snapWidth', 'snapHeight',
      'renderType', 'canvas', 'context', 'canvasStyle', 'customEnvironment', 'sceneConfig', 'autoFocus',
      'disableContextMenu', 'fps', 'domCreateContainer', 'inputKeyboard', 'inputKeyboardEventTarget',
      'inputKeyboardCapture', 'inputMouse', 'inputMouseEventTarget', 'inputMousePreventDefaultDown',
      'inputMousePreventDefaultUp', 'inputMousePreventDefaultMove', 'inputMousePreventDefaultWheel',
      'inputTouch', 'inputTouchEventTarget', 'inputTouchCapture', 'inputActivePointers',
      'inputSmoothFactor', 'inputWindowEvents', 'pipeline', 'autoMobilePipeline', 'defaultPipeline',
      'antialias', 'antialiasGL', 'mipmapFilter', 'desynchronized', 'roundPixels', 'pixelArt',
      'transparent', 'clearBeforeRender', 'preserveDrawingBuffer', 'premultipliedAlpha',
      'failIfMajorPerformanceCaveat', 'powerPreference', 'batchSize', 'maxTextures', 'maxLights',
      'backgroundColor', 'preBoot', 'postBoot', 'defaultPhysicsSystem', 'installGlobalPlugins',
      'installScenePlugins', 'defaultPlugins', 'defaultImage', 'missingImage', 'whiteImage',
    ] as const;

    const customPre = () => 'pre';
    const customPost = () => 'post';
    const customTarget = { id: 'custom-el' };
    const nullProtoPlugins = Object.assign(Object.create(null), {
      global: [{ key: 'NullProtoG' }],
      scene: [{ key: 'NullProtoS' }],
      defaultMerge: ['Merged'],
    });

    const cases: Array<Record<string, unknown> | undefined> = [
      undefined,
      {},
      {
        type: 2,
        width: 800,
        height: 600,
        zoom: 2,
        scaleMode: 3,
        dom: { createContainer: true },
        input: {
          activePointers: 4,
          smoothFactor: 0.25,
          windowEvents: false,
          keyboard: { target: customTarget, capture: [32, 38] },
          mouse: {
            target: customTarget,
            preventDefaultDown: false,
            preventDefaultUp: false,
            preventDefaultMove: false,
            preventDefaultWheel: false,
          },
          touch: { target: customTarget, capture: false },
        },
        render: {
          antialias: false,
          antialiasGL: false,
          mipmapFilter: 'LINEAR_MIPMAP_LINEAR',
          desynchronized: true,
          roundPixels: true,
          transparent: true,
          clearBeforeRender: false,
          preserveDrawingBuffer: true,
          premultipliedAlpha: false,
          failIfMajorPerformanceCaveat: true,
          powerPreference: 'high-performance',
          batchSize: 2048,
          maxTextures: 8,
          maxLights: 5,
        },
        backgroundColor: '#123456',
        callbacks: { preBoot: customPre, postBoot: customPost },
        physics: { default: 'arcade' },
        plugins: { global: [{ key: 'G' }], scene: [{ key: 'S' }], default: ['OnlyA'] },
        images: { default: 'd', missing: 'm', white: 'w' },
      },
      {
        mode: 2,
        scale: { width: 640, height: 360, mode: 0, min: { width: 320 }, max: { height: 720 }, snap: { width: 4 } },
        min: { width: 100, height: 200 },
        max: { width: 1920, height: 1080 },
        snap: { width: 8, height: 16 },
        input: { keyboard: false, mouse: false, touch: false },
        plugins: { global: [{ key: 'MergeG' }], scene: [{ key: 'MergeS' }], defaultMerge: ['Merged'] },
      },
      {
        zoom: 2,
        render: { pixelArt: false },
        plugins: new Date(),
      },
      // Stock Config.js:76 conditional secondary fallback: top-level `mode` applies ONLY when `scale` is present and lacks `mode`,
      // and top-level `scaleMode` is ignored when `scale` is present (key becomes 'mode', default 0)
      { mode: 2 },
      { scale: { width: 640 }, mode: 2 },
      { scale: { width: 640 }, scaleMode: 3 },
    ];

    for (const cfg of cases) {
      const slim = new SlimConfig(cfg);
      const stock = new StockConfig(cfg);
      for (const prop of LIVE_PROPS) {
        expect(slim[prop], `Config.${prop} mismatch`).toEqual(stock[prop]);
      }
    }

    // SlimConfig also safely handles null-prototype plugins objects via Object.hasOwn
    const nullProtoCfg = new SlimConfig({ plugins: nullProtoPlugins });
    expect(nullProtoCfg.installGlobalPlugins).toEqual([{ key: 'NullProtoG' }]);
    expect(nullProtoCfg.installScenePlugins).toEqual([{ key: 'NullProtoS' }]);
    expect(nullProtoCfg.defaultPlugins).toEqual(['InputPlugin', 'Clock', 'Merged']);
  });

  it('preserves WebGLPipeline uniform helper semantics (explicit null/custom shader + this chaining) and WebGLRenderer mipmapFilter validation', () => {
    const loadCjs = (absPath: string, reqFn: (id: string) => unknown) => {
      const mod: { exports: unknown } = { exports: {} };
      const ctx = createContext({
        module: mod,
        exports: mod.exports,
        console,
        require: (id: string) => {
          if (id === './phaser-slim-unsupported.cjs') {
            return loadCjs(resolve(PROJECT_ROOT, 'tools/release/phaser-slim-unsupported.cjs'), () => {
              throw new Error('unexpected nested require');
            });
          }
          return reqFn(id);
        },
      });
      runInContext(readFileSync(absPath, 'utf8'), ctx);
      return mod.exports as new (cfg: Record<string, unknown>) => Record<string, unknown>;
    };

    const realClass = loadCjs(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/Class.js'), () => {
      throw new Error('unexpected');
    });
    const realGetFast = loadCjs(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/object/GetFastValue.js'), () => {
      throw new Error('unexpected');
    });
    function MiniEmitter(this: unknown) {
      return undefined;
    }
    MiniEmitter.prototype.on = function () { return this; };
    MiniEmitter.prototype.once = function () { return this; };
    MiniEmitter.prototype.off = function () { return this; };
    MiniEmitter.prototype.emit = function () { return true; };
    MiniEmitter.prototype.removeAllListeners = function () { return this; };

    const SlimPipeline = loadCjs(PHASER_SLIM_WEBGL_PIPELINE, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realClass;
      if (id === 'phaser/src/events/EventEmitter.js') return MiniEmitter;
      if (id === 'phaser/src/renderer/webgl/pipelines/events/index.js') {
        return PHASER_SLIM_EVENT_BARRELS['renderer/webgl/pipelines/events/index.js'];
      }
      if (id === 'phaser/src/utils/object/GetFastValue.js') return realGetFast;
      if (id === 'phaser/src/math/Matrix4.js') return function () { return { identity: () => ({}) }; };
      if (id === 'phaser/src/renderer/events/index.js') return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
      if (id === 'phaser/src/renderer/webgl/Utils.js') return {};
      if (id === 'phaser/src/renderer/webgl/WebGLShader.js') return function () {};
      throw new Error(`Unexpected require: ${id}`);
    });

    const pipe = new SlimPipeline({
      game: { canvas: {}, renderer: { gl: { TRIANGLES: 4 } } },
    });
    const curCalls: unknown[][] = [];
    const altCalls: unknown[][] = [];
    const makeMockShader = (sink: unknown[][]) => ({
      set1i: (...a: unknown[]) => sink.push(['set1i', ...a]),
      set1iv: (...a: unknown[]) => sink.push(['set1iv', ...a]),
      set2f: (...a: unknown[]) => sink.push(['set2f', ...a]),
      setMatrix4fv: (...a: unknown[]) => sink.push(['setMatrix4fv', ...a]),
    });
    pipe.currentShader = makeMockShader(curCalls);
    const altShader = makeMockShader(altCalls);

    // Explicit null shader MUST NOT fall back to currentShader and MUST return pipe
    expect((pipe.set1i as (...a: unknown[]) => unknown)('uA', 1, null)).toBe(pipe);
    expect((pipe.set1iv as (...a: unknown[]) => unknown)('uB', [0], null)).toBe(pipe);
    expect((pipe.set2f as (...a: unknown[]) => unknown)('uC', 2, 3, null)).toBe(pipe);
    expect((pipe.setMatrix4fv as (...a: unknown[]) => unknown)('uM', false, [1], null)).toBe(pipe);
    expect(curCalls).toEqual([]);

    // Explicit custom shader routes strictly to custom shader
    expect((pipe.set1i as (...a: unknown[]) => unknown)('uA', 1, altShader)).toBe(pipe);
    expect((pipe.set1iv as (...a: unknown[]) => unknown)('uB', [0, 1], altShader)).toBe(pipe);
    expect((pipe.set2f as (...a: unknown[]) => unknown)('uC', 4, 5, altShader)).toBe(pipe);
    expect((pipe.setMatrix4fv as (...a: unknown[]) => unknown)('uM', true, [2], altShader)).toBe(pipe);
    expect(curCalls).toEqual([]);
    expect(altCalls).toEqual([
      ['set1i', 'uA', 1],
      ['set1iv', 'uB', [0, 1]],
      ['set2f', 'uC', 4, 5],
      ['setMatrix4fv', 'uM', true, [2]],
    ]);

    // Omitted (undefined) shader MUST fall back to this.currentShader and return pipe
    expect((pipe.set1i as (...a: unknown[]) => unknown)('uA', 1)).toBe(pipe);
    expect((pipe.set1iv as (...a: unknown[]) => unknown)('uB', [0, 1])).toBe(pipe);
    expect((pipe.set2f as (...a: unknown[]) => unknown)('uC', 4, 5)).toBe(pipe);
    expect((pipe.setMatrix4fv as (...a: unknown[]) => unknown)('uM', false, [2])).toBe(pipe);
    expect(curCalls).toEqual([
      ['set1i', 'uA', 1],
      ['set1iv', 'uB', [0, 1]],
      ['set2f', 'uC', 4, 5],
      ['setMatrix4fv', 'uM', false, [2]],
    ]);

    // All 14 lifecycle hooks remain callable functions returning undefined
    for (const hook of [
      'onBoot', 'onResize', 'onDraw', 'onActive', 'onBind', 'onRebind', 'onBatch',
      'onPreBatch', 'onPostBatch', 'onPreRender', 'onRender', 'onPostRender', 'onBeforeFlush', 'onAfterFlush',
    ]) {
      expect(typeof pipe[hook]).toBe('function');
      expect((pipe[hook] as () => unknown)()).toBeUndefined();
    }

    // WebGLRenderer mipmapFilter strict validation (all 6 valid constants accepted; non-strings & invalid strings rejected)
    const SlimRenderer = loadCjs(PHASER_SLIM_WEBGL_RENDERER, (id) => {
      if (id === 'phaser/src/utils/array/Remove.js') return () => undefined;
      if (id === 'phaser/src/cameras/2d/events/index.js') return PHASER_SLIM_EVENT_BARRELS['cameras/2d/events/index.js'];
      if (id === 'phaser/src/utils/Class.js') return realClass;
      if (id === 'phaser/src/const.js') return { WEBGL: 2, BlendModes: { NORMAL: 0, SKIP_CHECK: -1 }, ScaleModes: { LINEAR: 0 } };
      if (id === 'phaser/src/events/EventEmitter.js') return MiniEmitter;
      if (id === 'phaser/src/renderer/events/index.js') return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
      if (id === 'phaser/src/math/pow2/IsSizePowerOfTwo.js') return () => true;
      if (id === 'phaser/src/math/Matrix4.js') return function () { return { identity: () => ({ ortho: () => undefined }) }; };
      if (id === 'phaser/src/utils/NOOP.js') return () => undefined;
      if (id === 'phaser/src/renderer/webgl/PipelineManager.js') return function () { return { flush: () => undefined, destroy: () => undefined }; };
      if (id === 'phaser/src/scale/events/index.js') return PHASER_SLIM_EVENT_BARRELS['scale/events/index.js'];
      if (id === 'phaser/src/textures/events/index.js') return PHASER_SLIM_EVENT_BARRELS['textures/events/index.js'];
      if (id === 'phaser/src/renderer/webgl/Utils.js') return { checkShaderMax: (_gl: unknown, m: number) => m };
      if (id.startsWith('phaser/src/renderer/webgl/wrappers/')) return function () { return { destroy: () => undefined }; };
      throw new Error(`Unexpected Renderer require: ${id}`);
    });

    const mkGl = () => ({
      ONE: 1, ZERO: 0, ONE_MINUS_SRC_ALPHA: 771, DST_ALPHA: 772, DST_COLOR: 774, ONE_MINUS_SRC_COLOR: 769,
      FUNC_ADD: 32774, FUNC_REVERSE_SUBTRACT: 32779, DEPTH_TEST: 2929, CULL_FACE: 2884, BLEND: 3042,
      COLOR_BUFFER_BIT: 16384, MAX_TEXTURE_IMAGE_UNITS: 34930, MAX_TEXTURE_SIZE: 3379,
      TEXTURE0: 33984, TEXTURE_2D: 3553, RGBA: 6408, UNSIGNED_BYTE: 5121,
      NEAREST: 9728, LINEAR: 9729, NEAREST_MIPMAP_NEAREST: 9984, LINEAR_MIPMAP_NEAREST: 9985,
      NEAREST_MIPMAP_LINEAR: 9986, LINEAR_MIPMAP_LINEAR: 9987,
      isContextLost: () => false,
      getSupportedExtensions: () => [],
      getParameter: () => 4,
      disable: () => undefined,
      enable: () => undefined,
      clearColor: () => undefined,
      clear: () => undefined,
      createTexture: () => ({}),
      activeTexture: () => undefined,
      bindTexture: () => undefined,
      texImage2D: () => undefined,
      blendEquation: () => undefined,
      blendFunc: () => undefined,
    });
    const MiniEmitterCtor = MiniEmitter as unknown as new () => Record<string, unknown>;
    const probeMipmap = (mipmapFilter: unknown) => {
      const gl = mkGl();
      const r = new SlimRenderer({
        canvas: { addEventListener: () => undefined, removeEventListener: () => undefined },
        textures: new MiniEmitterCtor(),
        config: {
          context: gl,
          backgroundColor: { redGL: 0, greenGL: 0, blueGL: 0, alphaGL: 1 },
          maxTextures: 2,
          maxTextureSize: 1024,
          mipmapFilter,
        },
      });
      const out = r.mipmapFilter;
      (r.destroy as () => void)();
      return out;
    };

    expect(probeMipmap('NEAREST')).toBe(9728);
    expect(probeMipmap('LINEAR')).toBe(9729);
    expect(probeMipmap('NEAREST_MIPMAP_NEAREST')).toBe(9984);
    expect(probeMipmap('LINEAR_MIPMAP_NEAREST')).toBe(9985);
    expect(probeMipmap('NEAREST_MIPMAP_LINEAR')).toBe(9986);
    expect(probeMipmap('LINEAR_MIPMAP_LINEAR')).toBe(9987);
    expect(probeMipmap('')).toBeNull();
    expect(probeMipmap('LINEAR_MIPMAP')).toBeNull();
    expect(probeMipmap({ toString: () => 'LINEAR' })).toBeNull();
  });
});

describe('R150-3 & R169-B slim WebGLRenderer/AnimationManager/TextureManager teardown & leak fixes', () => {
  function loadVmModule(absPath: string, reqMap: (id: string) => unknown): unknown {
    const mod: { exports: unknown } = { exports: {} };
    const ctx = createContext({
      module: mod,
      exports: mod.exports,
      console,
      Uint8Array,
      require: (id: string) => {
        if (id === './phaser-slim-unsupported.cjs') {
          return loadVmModule(resolve(PROJECT_ROOT, 'tools/release/phaser-slim-unsupported.cjs'), () => {
            throw new Error('unexpected nested require in phaser-slim-unsupported.cjs');
          });
        }
        return reqMap(id);
      },
    });
    runInContext(readFileSync(absPath, 'utf8'), ctx);
    return mod.exports;
  }

  function loadCommonDeps() {
    const RealClass = loadVmModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/Class.js'), () => {
      throw new Error('unexpected require in Class.js');
    });
    const RealEE = loadVmModule(resolve(PROJECT_ROOT, 'node_modules/eventemitter3/index.js'), () => {
      throw new Error('unexpected require in eventemitter3');
    }) as new () => {
      on: (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => unknown;
      once: (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => unknown;
      off: (ev: string, fn?: (...a: unknown[]) => void, ctx?: unknown) => unknown;
      emit: (ev: string, ...a: unknown[]) => boolean;
      listenerCount: (ev: string) => number;
      removeAllListeners: (ev?: string) => unknown;
    };
    const RealNoop = loadVmModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/NOOP.js'), () => {
      throw new Error('unexpected require in NOOP.js');
    });
    const RealArrayRemove = (arr: unknown[], item: unknown) => {
      const idx = arr.indexOf(item);
      if (idx >= 0) arr.splice(idx, 1);
      return item;
    };
    const RealIsSizePOT = loadVmModule(resolve(PROJECT_ROOT, 'node_modules/phaser/src/math/pow2/IsSizePowerOfTwo.js'), () => {
      throw new Error('unexpected require in IsSizePowerOfTwo.js');
    });
    return { RealClass, RealEE, RealNoop, RealArrayRemove, RealIsSizePOT };
  }

  interface MockGlTracker {
    gl: Record<string, unknown>;
    liveTextures: Set<object>;
    created: object[];
    deleted: object[];
    deleteCalls: number;
    setLost: (lost: boolean) => void;
    throwOnDelete: (tex: object, err: Error) => void;
    clearDeleteThrows: () => void;
  }

  function createTrackingGl(): MockGlTracker {
    const liveTextures = new Set<object>();
    const created: object[] = [];
    const deleted: object[] = [];
    const throwMap = new Map<object, Error>();
    let lost = false;
    let seq = 0;

    const tracker: MockGlTracker = {
      liveTextures,
      created,
      deleted,
      deleteCalls: 0,
      setLost: (v: boolean) => {
        lost = v;
      },
      throwOnDelete: (tex: object, err: Error) => {
        throwMap.set(tex, err);
      },
      clearDeleteThrows: () => {
        throwMap.clear();
      },
      gl: {
        ONE: 1,
        ZERO: 0,
        ONE_MINUS_SRC_ALPHA: 771,
        DST_ALPHA: 772,
        DST_COLOR: 774,
        ONE_MINUS_SRC_COLOR: 769,
        FUNC_ADD: 32774,
        FUNC_REVERSE_SUBTRACT: 32779,
        DEPTH_TEST: 2929,
        CULL_FACE: 2884,
        BLEND: 3042,
        SCISSOR_TEST: 3089,
        COLOR_BUFFER_BIT: 16384,
        FRAMEBUFFER: 36160,
        MAX_TEXTURE_IMAGE_UNITS: 34930,
        MAX_TEXTURE_SIZE: 3379,
        TEXTURE0: 33984,
        TEXTURE_2D: 3553,
        RGBA: 6408,
        UNSIGNED_BYTE: 5121,
        NEAREST: 9728,
        LINEAR: 9729,
        REPEAT: 10497,
        CLAMP_TO_EDGE: 33071,
        drawingBufferHeight: 600,
        isContextLost: () => lost,
        getSupportedExtensions: () => [],
        getParameter: (p: number) => (p === 34930 ? 16 : 4096),
        disable: () => undefined,
        enable: () => undefined,
        clearColor: () => undefined,
        clear: () => undefined,
        bindFramebuffer: () => undefined,
        viewport: () => undefined,
        scissor: () => undefined,
        blendEquation: () => undefined,
        blendFunc: () => undefined,
        activeTexture: () => undefined,
        bindTexture: () => undefined,
        texImage2D: () => undefined,
        useProgram: () => undefined,
        createTexture: () => {
          seq += 1;
          const tex = { id: `tex-${seq}` };
          liveTextures.add(tex);
          created.push(tex);
          return tex;
        },
        deleteTexture: (tex: object) => {
          tracker.deleteCalls += 1;
          const err = throwMap.get(tex);
          if (err) {
            throw err;
          }
          liveTextures.delete(tex);
          deleted.push(tex);
        },
      },
    };
    return tracker;
  }

  function loadSlimWebGLRenderer(
    deps: ReturnType<typeof loadCommonDeps>,
    PipelineManagerCtor: new (renderer: unknown) => Record<string, unknown>,
  ) {
    return loadVmModule(PHASER_SLIM_WEBGL_RENDERER, (id) => {
      if (id === 'phaser/src/utils/array/Remove.js') return deps.RealArrayRemove;
      if (id === 'phaser/src/cameras/2d/events/index.js') return PHASER_SLIM_EVENT_BARRELS['cameras/2d/events/index.js'];
      if (id === 'phaser/src/utils/Class.js') return deps.RealClass;
      if (id === 'phaser/src/const.js') return { WEBGL: 2, BlendModes: { NORMAL: 0, SKIP_CHECK: -1 }, ScaleModes: { LINEAR: 0 } };
      if (id === 'phaser/src/events/EventEmitter.js') return deps.RealEE;
      if (id === 'phaser/src/renderer/events/index.js') return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
      if (id === 'phaser/src/math/pow2/IsSizePowerOfTwo.js') return deps.RealIsSizePOT;
      if (id === 'phaser/src/math/Matrix4.js') return function () { return { identity: () => ({ ortho: () => undefined }) }; };
      if (id === 'phaser/src/utils/NOOP.js') return deps.RealNoop;
      if (id === 'phaser/src/renderer/webgl/PipelineManager.js') return PipelineManagerCtor;
      if (id === 'phaser/src/scale/events/index.js') return PHASER_SLIM_EVENT_BARRELS['scale/events/index.js'];
      if (id === 'phaser/src/textures/events/index.js') return PHASER_SLIM_EVENT_BARRELS['textures/events/index.js'];
      if (id === 'phaser/src/renderer/webgl/Utils.js') return { checkShaderMax: (_gl: unknown, m: number) => m };
      if (id.startsWith('phaser/src/renderer/webgl/wrappers/')) {
        return function MockWrapper(this: Record<string, unknown>) {
          this.destroyed = 0;
          this.recreated = 0;
          this.createResource = () => {
            this.recreated = (this.recreated as number) + 1;
          };
          this.destroy = () => {
            this.destroyed = (this.destroyed as number) + 1;
          };
        };
      }
      throw new Error(`Unexpected WebGLRenderer require: ${id}`);
    }) as new (game: Record<string, unknown>) => Record<string, unknown>;
  }

  function makeRendererGame(
    deps: ReturnType<typeof loadCommonDeps>,
    gl: Record<string, unknown>,
    maxTextures: number,
    removeEventListenerImpl?: (ev: string, fn: unknown, opt?: unknown) => void,
  ) {
    const canvasListeners = new Map<string, unknown[]>();
    const canvas = {
      addEventListener: (ev: string, fn: unknown) => {
        const list = canvasListeners.get(ev) ?? [];
        list.push(fn);
        canvasListeners.set(ev, list);
      },
      removeEventListener: (ev: string, fn: unknown, opt?: unknown) => {
        if (removeEventListenerImpl) {
          removeEventListenerImpl(ev, fn, opt);
        }
        const list = canvasListeners.get(ev);
        if (list) {
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        }
      },
    };
    const textures = Object.assign(new deps.RealEE(), {
      getFrame: () => ({ glTexture: { id: 'frame-tex' } }),
    });
    const scale = Object.assign(new deps.RealEE(), {
      baseSize: { width: 800, height: 600 },
    });
    const game = {
      canvas,
      context: null as unknown,
      textures,
      scale,
      scene: { customViewports: false },
      config: {
        context: gl,
        backgroundColor: { redGL: 0, greenGL: 0, blueGL: 0, alphaGL: 1 },
        maxTextures,
        maxTextureSize: 4096,
        antialias: true,
        clearBeforeRender: true,
        pipeline: {},
        defaultPipeline: 'MultiPipeline',
        autoMobilePipeline: false,
      },
    };
    return { game, canvas, canvasListeners, textures, scale };
  }

  it('R150-3a: tracks temporary textures (16 -> 16 on context restore -> 0 on destroy), skips deleteTexture when context lost, and isolates throwing deleteTexture', () => {
    const deps = loadCommonDeps();
    class StubPipelineManager {
      restoreContext() { return undefined; }
      boot() { return undefined; }
      flush() { return undefined; }
      destroy() { return undefined; }
    }
    const SlimRenderer = loadSlimWebGLRenderer(deps, StubPipelineManager as unknown as new (r: unknown) => Record<string, unknown>);

    // 1. Normal lifecycle: 16 on init -> 16 on context restore -> 16 on direct rebuild -> 0 on destroy
    const gl1 = createTrackingGl();
    const env1 = makeRendererGame(deps, gl1.gl, 16);
    const r1 = new SlimRenderer(env1.game);
    expect(gl1.liveTextures.size).toBe(16);
    expect(gl1.created).toHaveLength(16);
    expect(gl1.deleteCalls).toBe(0);
    expect(Array.isArray(r1.tempTextures)).toBe(true);
    expect((r1.tempTextures as object[]).length).toBe(16);
    const initial16 = [...(r1.tempTextures as object[])];

    // Context lost -> restored must delete prior 16 handles and recreate 16 (liveTex stays 16, NOT 32!)
    gl1.setLost(true);
    (r1.dispatchContextLost as () => void)();
    gl1.setLost(false);
    (r1.dispatchContextRestored as () => void)();
    expect(gl1.liveTextures.size).toBe(16);
    expect(gl1.created).toHaveLength(32);
    expect(gl1.deleteCalls).toBe(16);
    expect(gl1.deleted).toEqual(initial16);
    expect((r1.tempTextures as object[]).length).toBe(16);
    expect((r1.textureIndexes as number[]).length).toBe(16);

    // Direct repeated createTemporaryTextures() also deletes prior 16 before creating 16
    (r1.createTemporaryTextures as () => void)();
    expect(gl1.liveTextures.size).toBe(16);
    expect(gl1.created).toHaveLength(48);
    expect(gl1.deleteCalls).toBe(32);

    // destroy() deletes all 16 live tempTextures (liveTex -> 0) even though this.contextLost becomes true early
    (r1.destroy as () => void)();
    expect(gl1.liveTextures.size).toBe(0);
    expect(gl1.deleteCalls).toBe(48);
    expect((r1.tempTextures as object[]).length).toBe(0);
    expect(r1.gl).toBeNull();

    // Idempotent second destroy does not call deleteTexture again
    (r1.destroy as () => void)();
    expect(gl1.deleteCalls).toBe(48);

    // 2. Context-lost destroy() skips gl.deleteTexture while still clearing tempTextures
    const gl2 = createTrackingGl();
    const env2 = makeRendererGame(deps, gl2.gl, 16);
    const r2 = new SlimRenderer(env2.game);
    expect(gl2.liveTextures.size).toBe(16);
    gl2.setLost(true);
    (r2.destroy as () => void)();
    expect(gl2.deleteCalls).toBe(0);
    expect((r2.tempTextures as object[]).length).toBe(0);
    expect(r2.gl).toBeNull();

    // 3. Throwing gl.deleteTexture isolation on rebuild (best-effort) AND on destroy (continues all remaining + finally + rethrows first error)
    const gl3 = createTrackingGl();
    const env3 = makeRendererGame(deps, gl3.gl, 4);
    const r3 = new SlimRenderer(env3.game);
    const batch1 = [...(r3.tempTextures as object[])];
    gl3.throwOnDelete(batch1[1]!, new Error('temp-tex-rebuild-boom'));
    expect(() => (r3.createTemporaryTextures as () => void)()).not.toThrow();
    expect(gl3.deleteCalls).toBe(4);
    // 3 non-throwing from batch1 deleted + 4 fresh from batch2 live = 1 stuck + 4 fresh = 5 in set, 4 tracked
    expect(gl3.deleted).toEqual([batch1[0], batch1[2], batch1[3]]);
    const batch2 = [...(r3.tempTextures as object[])];
    expect(batch2).toHaveLength(4);

    gl3.clearDeleteThrows();
    gl3.throwOnDelete(batch2[0]!, new Error('temp-tex-destroy-boom'));
    let listenerCalls = 0;
    (r3.on as (ev: string, fn: () => void) => void)('resize', () => { listenerCalls += 1; });
    expect(() => (r3.destroy as () => void)()).toThrow('temp-tex-destroy-boom');
    expect(gl3.deleteCalls).toBe(8);
    expect(gl3.deleted.slice(3)).toEqual([batch2[1], batch2[2], batch2[3]]);
    expect((r3.tempTextures as object[]).length).toBe(0);
    expect(r3.gl).toBeNull();
    expect(r3.game).toBeNull();
    expect(r3.canvas).toBeNull();
    expect(r3._destroyed).toBe(true);
    expect(r3._destroying).toBe(false);
    (r3.emit as (ev: string) => void)('resize');
    expect(listenerCalls).toBe(0);
  });

  it('R169-B #1: guards re-entrant WebGLRenderer.destroy() from PipelineEvents.DESTROY and isolates throwing canvas.removeEventListener inside try/finally', () => {
    const deps = loadCommonDeps();
    const pipelineDestroyEvent = PHASER_SLIM_EVENT_BARRELS['renderer/webgl/pipelines/events/index.js']?.DESTROY;
    expect(pipelineDestroyEvent).toBe('pipelinedestroy');
    const destroyEvt = pipelineDestroyEvent!;

    // 1. Re-entrant renderer.destroy() invoked from PipelineEvents.DESTROY must NOT destroy wrappers or null gl/pipelines/game/canvas under outer PipelineManager.destroy()
    const observations: Record<string, unknown> = {};
    let wrapperDestroyCount = 0;
    let pipeBDestroyCount = 0;
    let reentrantCalled = false;

    class ReentrantPipelineManager {
      renderer: Record<string, unknown>;
      pipeA: InstanceType<typeof deps.RealEE>;
      pipeB: InstanceType<typeof deps.RealEE>;
      constructor(renderer: Record<string, unknown>) {
        this.renderer = renderer;
        this.pipeA = new deps.RealEE();
        this.pipeB = new deps.RealEE();
      }
      boot() { return undefined; }
      flush() { return undefined; }
      destroy() {
        const r = this.renderer;
        this.pipeA.on(destroyEvt, () => {
          reentrantCalled = true;
          observations.duringCallbackDestroying = r._destroying;
          observations.duringCallbackDestroyed = r._destroyed;
          (r.destroy as () => void)();
          observations.afterInnerGlNonNull = r.gl !== null;
          observations.afterInnerPipelinesNonNull = r.pipelines !== null;
          observations.afterInnerGameNonNull = r.game !== null;
          observations.afterInnerCanvasNonNull = r.canvas !== null;
          observations.afterInnerWrapperDestroyCount = wrapperDestroyCount;
        });
        this.pipeA.emit(destroyEvt, this.pipeA);
        // Simulate PipelineManager continuing to destroy second pipeline
        pipeBDestroyCount += 1;
        observations.pipeBGlNonNull = r.gl !== null;
        observations.pipeBPipelinesNonNull = r.pipelines !== null;
        observations.pipeBGameNonNull = r.game !== null;
        observations.pipeBCanvasNonNull = r.canvas !== null;
        observations.pipeBWrapperDestroyCount = wrapperDestroyCount;
      }
    }

    const SlimRenderer1 = loadSlimWebGLRenderer(
      deps,
      ReentrantPipelineManager as unknown as new (r: unknown) => Record<string, unknown>,
    );
    const gl1 = createTrackingGl();
    const env1 = makeRendererGame(deps, gl1.gl, 4);
    const r1 = new SlimRenderer1(env1.game);
    (r1.boot as () => void)();
    (r1.glBufferWrappers as unknown[]).push({
      destroy: () => {
        wrapperDestroyCount += 1;
      },
    });
    expect(r1._destroying).toBe(false);
    expect(r1._destroyed).toBe(false);

    (r1.destroy as () => void)();

    expect(reentrantCalled).toBe(true);
    expect(pipeBDestroyCount).toBe(1);
    expect(observations).toEqual({
      duringCallbackDestroying: true,
      duringCallbackDestroyed: false,
      afterInnerGlNonNull: true,
      afterInnerPipelinesNonNull: true,
      afterInnerGameNonNull: true,
      afterInnerCanvasNonNull: true,
      afterInnerWrapperDestroyCount: 0,
      pipeBGlNonNull: true,
      pipeBPipelinesNonNull: true,
      pipeBGameNonNull: true,
      pipeBCanvasNonNull: true,
      pipeBWrapperDestroyCount: 0,
    });
    expect(wrapperDestroyCount).toBe(1);
    expect(gl1.liveTextures.size).toBe(0);
    expect(r1._destroyed).toBe(true);
    expect(r1._destroying).toBe(false);
    expect(r1.gl).toBeNull();
    expect(r1.pipelines).toBeNull();
    expect(r1.game).toBeNull();
    expect(r1.canvas).toBeNull();
    expect(r1.isBooted).toBe(false);

    // 2. Throwing canvas.removeEventListener('webglcontextlost') MUST still detach 'webglcontextrestored',
    //    run pipelines.destroy(), destroy wrappers, delete tempTextures, run finally, and rethrow the error
    let pipelinesDestroyed = 0;
    class CountingPipelineManager {
      boot() { return undefined; }
      flush() { return undefined; }
      destroy() {
        pipelinesDestroyed += 1;
      }
    }
    const SlimRenderer2 = loadSlimWebGLRenderer(
      deps,
      CountingPipelineManager as unknown as new (r: unknown) => Record<string, unknown>,
    );
    const gl2 = createTrackingGl();
    const removedEvents: string[] = [];
    const env2 = makeRendererGame(deps, gl2.gl, 4, (ev: string) => {
      removedEvents.push(ev);
      if (ev === 'webglcontextlost') {
        throw new Error('remove-context-lost-boom');
      }
    });
    const r2 = new SlimRenderer2(env2.game);
    (r2.boot as () => void)();
    let r2WrapperDestroyed = 0;
    (r2.glTextureWrappers as unknown[]).push({
      destroy: () => {
        r2WrapperDestroyed += 1;
      },
    });
    let r2ResizeCalls = 0;
    (r2.on as (ev: string, fn: () => void) => void)('resize', () => { r2ResizeCalls += 1; });
    expect(env2.scale.listenerCount('resize')).toBe(1);

    expect(() => (r2.destroy as () => void)()).toThrow('remove-context-lost-boom');
    expect(removedEvents).toEqual(['webglcontextlost', 'webglcontextrestored']);
    expect(env2.scale.listenerCount('resize')).toBe(0);
    expect(env2.textures.listenerCount('ready')).toBe(0);
    expect(pipelinesDestroyed).toBe(1);
    expect(r2WrapperDestroyed).toBe(1);
    expect(gl2.liveTextures.size).toBe(0);
    expect(r2.gl).toBeNull();
    expect(r2.pipelines).toBeNull();
    expect(r2.game).toBeNull();
    expect(r2.canvas).toBeNull();
    expect(r2.isBooted).toBe(false);
    expect(r2._destroyed).toBe(true);
    expect(r2._destroying).toBe(false);
    (r2.emit as (ev: string) => void)('resize');
    expect(r2ResizeCalls).toBe(0);
    // Repeat destroy after failed destroy is an idempotent no-op
    expect(() => (r2.destroy as () => void)()).not.toThrow();
    expect(pipelinesDestroyed).toBe(1);

    // 3. [R151-2] Throwing game.textures.off AND throwing renderer.removeAllListeners MUST STILL detach scale/canvas listeners,
    //    run pipelines.destroy(), wrappers.destroy(), deleteTemporaryTextures(), and all finally nullings
    let r3PipelinesDestroyed = 0;
    class R3PipelineManager {
      boot() { return undefined; }
      flush() { return undefined; }
      destroy() { r3PipelinesDestroyed += 1; }
    }
    const SlimRenderer3 = loadSlimWebGLRenderer(
      deps,
      R3PipelineManager as unknown as new (r: unknown) => Record<string, unknown>,
    );
    const gl3 = createTrackingGl();
    const env3 = makeRendererGame(deps, gl3.gl, 4);
    const r3 = new SlimRenderer3(env3.game);
    (r3.boot as () => void)();
    let r3WrapperDestroyed = 0;
    (r3.glTextureWrappers as unknown[]).push({
      destroy: () => { r3WrapperDestroyed += 1; },
    });
    let r3RemoveAllCalls = 0;
    (env3.textures as unknown as Record<string, unknown>).off = () => {
      throw new Error('textures-off-boom');
    };
    r3.removeAllListeners = () => {
      r3RemoveAllCalls += 1;
      throw new Error('remove-all-listeners-boom');
    };
    expect(env3.scale.listenerCount('resize')).toBe(1);
    expect(env3.canvasListeners.get('webglcontextlost')?.length).toBe(1);
    expect(env3.canvasListeners.get('webglcontextrestored')?.length).toBe(1);

    expect(() => (r3.destroy as () => void)()).toThrow('textures-off-boom');
    expect(env3.scale.listenerCount('resize')).toBe(0);
    expect(env3.canvasListeners.get('webglcontextlost')?.length ?? 0).toBe(0);
    expect(env3.canvasListeners.get('webglcontextrestored')?.length ?? 0).toBe(0);
    expect(r3PipelinesDestroyed).toBe(1);
    expect(r3WrapperDestroyed).toBe(1);
    expect(gl3.liveTextures.size).toBe(0);
    expect(r3RemoveAllCalls).toBe(1);
    expect(r3.gl).toBeNull();
    expect(r3.pipelines).toBeNull();
    expect(r3.game).toBeNull();
    expect(r3.canvas).toBeNull();
    expect((r3.tempTextures as unknown[]).length).toBe(0);
    expect(r3.isBooted).toBe(false);
    expect(r3._destroyed).toBe(true);
    expect(r3._destroying).toBe(false);

    // 4. [R151-2] Standalone throwing renderer.removeAllListeners MUST STILL complete finally nullings and rethrow
    const gl4 = createTrackingGl();
    const env4 = makeRendererGame(deps, gl4.gl, 4);
    const r4 = new SlimRenderer3(env4.game);
    (r4.boot as () => void)();
    r4.removeAllListeners = () => {
      throw new Error('standalone-remove-all-boom');
    };
    expect(() => (r4.destroy as () => void)()).toThrow('standalone-remove-all-boom');
    expect(gl4.liveTextures.size).toBe(0);
    expect(r4.gl).toBeNull();
    expect(r4.pipelines).toBeNull();
    expect(r4.game).toBeNull();
    expect(r4.canvas).toBeNull();
    expect(r4.isBooted).toBe(false);
    expect(r4._destroyed).toBe(true);
    expect(r4._destroying).toBe(false);
  });

  it('R150-3b: AnimationManager pre-boot & post-boot destroy() detach game.events listeners, guard double boot(), and isolate re-entrant/throwing destroy()', () => {
    const deps = loadCommonDeps();
    const SlimMap = loadVmModule(PHASER_SLIM_MAP, (id) => {
      if (id === 'phaser/src/utils/Class.js') return deps.RealClass;
      throw new Error(`Unexpected Map require: ${id}`);
    });
    const SlimAnimationManager = loadVmModule(PHASER_SLIM_ANIMATION_MANAGER, (id) => {
      if (id === 'phaser/src/utils/Class.js') return deps.RealClass;
      if (id === './phaser-slim-map.cjs') return SlimMap;
      if (id === 'phaser/src/events/EventEmitter.js') return deps.RealEE;
      if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', DESTROY: 'destroy' };
      throw new Error(`Unexpected AnimationManager require: ${id}`);
    }) as new (game: Record<string, unknown>) => Record<string, unknown>;

    // 1. Pre-boot destroy() MUST detach GameEvents.BOOT (boot=0) and prevent subsequent boot()
    const ge1 = new deps.RealEE();
    const tex1 = { id: 'tm-1' };
    const am1 = new SlimAnimationManager({ events: ge1, textures: tex1 });
    expect(am1._booted).toBe(false);
    expect(am1._destroyed).toBe(false);
    expect(ge1.listenerCount('boot')).toBe(1);
    expect(ge1.listenerCount('destroy')).toBe(0);

    (am1.destroy as () => void)();
    expect(ge1.listenerCount('boot')).toBe(0);
    expect(ge1.listenerCount('destroy')).toBe(0);
    expect(am1._destroyed).toBe(true);
    expect(am1.game).toBeNull();
    expect(am1.textureManager).toBeNull();

    ge1.emit('boot');
    (am1.boot as () => void)();
    expect(am1._booted).toBe(false);
    expect(am1.textureManager).toBeNull();
    expect(ge1.listenerCount('destroy')).toBe(0);

    // 2. Post-boot destroy() MUST detach GameEvents.DESTROY (destroy=0)
    const ge2 = new deps.RealEE();
    const tex2 = { id: 'tm-2' };
    const am2 = new SlimAnimationManager({ events: ge2, textures: tex2 });
    ge2.emit('boot');
    expect(am2._booted).toBe(true);
    expect(am2.textureManager).toBe(tex2);
    expect(ge2.listenerCount('boot')).toBe(0);
    expect(ge2.listenerCount('destroy')).toBe(1);

    let customCalls = 0;
    (am2.on as (ev: string, fn: () => void) => void)('custom', () => { customCalls += 1; });
    (am2.destroy as () => void)();
    expect(ge2.listenerCount('destroy')).toBe(0);
    expect(ge2.listenerCount('boot')).toBe(0);
    expect(am2._destroyed).toBe(true);
    expect(am2.game).toBeNull();
    expect(am2.textureManager).toBeNull();
    (am2.emit as (ev: string) => void)('custom');
    expect(customCalls).toBe(0);

    // 3. Double boot() MUST NOT register duplicate DESTROY listeners
    const ge3 = new deps.RealEE();
    const tex3 = { id: 'tm-3' };
    const am3 = new SlimAnimationManager({ events: ge3, textures: tex3 });
    (am3.boot as () => void)();
    (am3.boot as () => void)();
    ge3.emit('boot');
    expect(ge3.listenerCount('destroy')).toBe(1);
    (am3.destroy as () => void)();
    expect(ge3.listenerCount('destroy')).toBe(0);
    expect(ge3.listenerCount('boot')).toBe(0);

    // 4. Re-entrant & throwing destroy() isolates throws, runs mixes.clear & removeAllListeners & finally, and rethrows
    const ge4 = new deps.RealEE();
    const am4 = new SlimAnimationManager({ events: ge4, textures: { id: 'tm-4' } });
    ge4.emit('boot');
    let animsClearCalls = 0;
    let mixesClearCalls = 0;
    let am4EventCalls = 0;
    (am4.on as (ev: string, fn: () => void) => void)('ev', () => { am4EventCalls += 1; });
    (am4.anims as Record<string, unknown>).clear = () => {
      animsClearCalls += 1;
      (am4.destroy as () => void)(); // re-entrant call must be a no-op
      throw new Error('anims-clear-boom');
    };
    const origMixClear = (am4.mixes as { clear: () => void }).clear.bind(am4.mixes);
    (am4.mixes as Record<string, unknown>).clear = () => {
      mixesClearCalls += 1;
      origMixClear();
    };
    expect(() => (am4.destroy as () => void)()).toThrow('anims-clear-boom');
    expect(animsClearCalls).toBe(1);
    expect(mixesClearCalls).toBe(1);
    expect(ge4.listenerCount('destroy')).toBe(0);
    expect(am4.game).toBeNull();
    expect(am4.textureManager).toBeNull();
    expect(am4._destroyed).toBe(true);
    (am4.emit as (ev: string) => void)('ev');
    expect(am4EventCalls).toBe(0);
    // Subsequent destroy() is an idempotent no-op
    expect(() => (am4.destroy as () => void)()).not.toThrow();
    expect(animsClearCalls).toBe(1);
  });

  it('R169-B #2: TextureManager.addImage(key, img, dataSource) fails loud before create() with 0 list/GPU leak, allows retry without dataSource, and returns null for duplicate keys even with dataSource', () => {
    const deps = loadCommonDeps();
    const SlimFrame = loadVmModule(PHASER_SLIM_FRAME, (id) => {
      if (id === 'phaser/src/utils/Class.js') return deps.RealClass;
      if (id === 'phaser/src/math/Clamp.js') {
        return (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
      }
      throw new Error(`Unexpected Frame require: ${id}`);
    });

    let gpuTextureCreates = 0;
    let liveGpuTextures = 0;

    class TrackingTextureSource {
      texture: unknown;
      image: unknown;
      width: number;
      height: number;
      glTexture: { id: number } | null = null;
      constructor(texture: { manager: { game: { renderer?: { createTextureFromSource?: () => { id: number } } } } }, source: { width?: number; height?: number }, width?: number, height?: number) {
        this.texture = texture;
        this.image = source;
        this.width = width ?? source?.width ?? 16;
        this.height = height ?? source?.height ?? 16;
        const renderer = texture.manager.game.renderer;
        if (renderer && typeof renderer.createTextureFromSource === 'function') {
          this.glTexture = renderer.createTextureFromSource();
        }
      }
      destroy() {
        if (this.glTexture) {
          liveGpuTextures -= 1;
          this.glTexture = null;
        }
      }
    }

    const SlimTexture = loadVmModule(PHASER_SLIM_TEXTURE, (id) => {
      if (id === 'phaser/src/utils/Class.js') return deps.RealClass;
      if (id === 'phaser/src/textures/Frame.js') return SlimFrame;
      if (id === 'phaser/src/textures/TextureSource.js') return TrackingTextureSource;
      throw new Error(`Unexpected Texture require: ${id}`);
    });

    const SlimTextureManager = loadVmModule(PHASER_SLIM_TEXTURE_MANAGER, (id) => {
      if (id === 'phaser/src/display/canvas/CanvasPool.js') return { create: () => ({ width: 1, height: 1 }) };
      if (id === 'phaser/src/textures/CanvasTexture.js') return SlimTexture;
      if (id === 'phaser/src/utils/Class.js') return deps.RealClass;
      if (id === 'phaser/src/const.js') return { CANVAS: 1 };
      if (id === 'phaser/src/events/EventEmitter.js') return deps.RealEE;
      if (id === 'phaser/src/textures/events/index.js') return PHASER_SLIM_EVENT_BARRELS['textures/events/index.js'];
      if (id === 'phaser/src/textures/Frame.js') return SlimFrame;
      if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', DESTROY: 'destroy' };
      if (id === 'phaser/src/textures/Texture.js') return SlimTexture;
      throw new Error(`Unexpected TextureManager require: ${id}`);
    }) as new (game: Record<string, unknown>) => Record<string, unknown>;

    const gameEvents = new deps.RealEE();
    const tm = new SlimTextureManager({
      events: gameEvents,
      renderer: {
        createTextureFromSource: () => {
          gpuTextureCreates += 1;
          liveGpuTextures += 1;
          return { id: gpuTextureCreates };
        },
      },
      config: { defaultImage: null, missingImage: null, whiteImage: null },
    });
    tm.silentWarnings = true;

    const addEvents: string[] = [];
    const addKeyEvents: string[] = [];
    (tm.on as (ev: string, fn: (k: string) => void) => void)('addtexture', (k: string) => addEvents.push(k));
    (tm.on as (ev: string, fn: () => void) => void)('addtexture-hero', () => addKeyEvents.push('hero'));

    // 1. Fresh key with truthy dataSource MUST throw BEFORE create(): 0 list[key] entry, 0 GPU textures, 0 events
    expect(() =>
      (tm.addImage as (k: string, s: unknown, ds?: unknown) => unknown)(
        'hero',
        { width: 64, height: 64 },
        { width: 64, height: 64 },
      ),
    ).toThrow(/\[Ashtide Phaser Slim\] Textures\.Texture\.setDataSource is pruned in ASHTIDE_PHASER_MODE=slim[\s\S]*ASHTIDE_PHASER_MODE=full/);

    expect((tm.exists as (k: string) => boolean)('hero')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(tm.list, 'hero')).toBe(false);
    expect(gpuTextureCreates).toBe(0);
    expect(liveGpuTextures).toBe(0);
    expect(addEvents).toEqual([]);
    expect(addKeyEvents).toEqual([]);

    // 2. Subsequent addImage('hero', img) without dataSource succeeds cleanly
    const heroTex = (tm.addImage as (k: string, s: unknown) => Record<string, unknown>)(
      'hero',
      { width: 64, height: 64 },
    );
    expect(heroTex).toBeTruthy();
    expect((tm.exists as (k: string) => boolean)('hero')).toBe(true);
    expect(gpuTextureCreates).toBe(1);
    expect(liveGpuTextures).toBe(1);
    expect(addEvents).toEqual(['hero']);
    expect(addKeyEvents).toEqual(['hero']);

    // 3. Duplicate key with truthy dataSource returns null WITHOUT throwing (matches stock Phaser 3.90 checkKey order)
    const dupResult = (tm.addImage as (k: string, s: unknown, ds?: unknown) => unknown)(
      'hero',
      { width: 32, height: 32 },
      { width: 32, height: 32 },
    );
    expect(dupResult).toBeNull();
    expect(gpuTextureCreates).toBe(1);
    expect(liveGpuTextures).toBe(1);
    expect((tm.get as (k: string) => unknown)('hero')).toBe(heroTex);

    // Invalid keys with dataSource also return null without throwing
    expect((tm.addImage as (k: string, s: unknown, ds?: unknown) => unknown)('', { width: 8, height: 8 }, { width: 8, height: 8 })).toBeNull();
    expect((tm.addImage as (k: string, s: unknown, ds?: unknown) => unknown)('__proto__', { width: 8, height: 8 }, { width: 8, height: 8 })).toBeNull();
    expect(gpuTextureCreates).toBe(1);

    // Falsy dataSource (null/undefined) succeeds normally
    const otherTex = (tm.addImage as (k: string, s: unknown, ds?: unknown) => unknown)('other', { width: 16, height: 16 }, null);
    expect(otherTex).toBeTruthy();
    expect(gpuTextureCreates).toBe(2);

    (tm.destroy as () => void)();
    expect(liveGpuTextures).toBe(0);
  });

  it('R171-D #1: WebGLRenderer.boot() blocks re-entry via _booting, guards mid-boot destroy() in pipelines.boot()/RESIZE, and preserves failed-boot retry', () => {
    const deps = loadCommonDeps();
    const makeCanvas = () => ({
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    const makeGame = (gl: Record<string, unknown>) => {
      const textures = new deps.RealEE() as unknown as Record<string, unknown>;
      textures.getFrame = (key: string) => ({ glTexture: { key } });
      const scale = new deps.RealEE() as unknown as Record<string, unknown>;
      scale.baseSize = { width: 800, height: 600 };
      return {
        canvas: makeCanvas(),
        config: {
          context: gl,
          backgroundColor: { redGL: 0, greenGL: 0, blueGL: 0, alphaGL: 1 },
          maxTextures: 16,
          maxTextureSize: 4096,
          batchSize: 4096,
          maxLights: 10,
        },
        textures,
        scale,
      };
    };

    // Case 1: Events.RESIZE listener observes isBooted === true (stock parity), calling boot() re-entrantly is a no-op,
    // and calling destroy() inside Events.RESIZE MUST NOT be overwritten back to isBooted = true
    {
      let pipelineBootCalls = 0;
      const SlimRenderer = loadSlimWebGLRenderer(deps, function MockPM(this: Record<string, unknown>) {
        this.flush = () => undefined;
        this.boot = () => {
          pipelineBootCalls += 1;
        };
        this.destroy = () => undefined;
      } as unknown as new (r: unknown) => Record<string, unknown>);
      const glT = createTrackingGl();
      const game = makeGame(glT.gl);
      const r = new SlimRenderer(game);
      let sawIsBootedInResize = false;
      (r.on as (ev: string, fn: () => void) => void)('resize', () => {
        sawIsBootedInResize = Boolean(r.isBooted);
        (r.boot as () => void)(); // re-entrant boot must be ignored
        (r.destroy as () => void)();
      });
      expect(() => (r.boot as () => void)()).not.toThrow();
      expect(sawIsBootedInResize).toBe(true);
      expect(pipelineBootCalls).toBe(1);
      expect(r._destroyed).toBe(true);
      expect(r.isBooted).toBe(false);
      expect(r._booting).toBe(false);
      expect(glT.liveTextures.size).toBe(0);
    }

    // Case 2: Re-entrant boot() inside pipelines.boot() MUST NOT recurse or double-register ScaleEvents.RESIZE
    {
      let pipelineBootCalls = 0;
      let rendererRef: Record<string, unknown> | null = null;
      const SlimRenderer = loadSlimWebGLRenderer(deps, function MockPM(this: Record<string, unknown>) {
        this.flush = () => undefined;
        this.boot = () => {
          pipelineBootCalls += 1;
          if (pipelineBootCalls === 1 && rendererRef) {
            (rendererRef.boot as () => void)();
          }
        };
        this.destroy = () => undefined;
      } as unknown as new (r: unknown) => Record<string, unknown>);
      const glT = createTrackingGl();
      const game = makeGame(glT.gl);
      const r = new SlimRenderer(game);
      rendererRef = r;
      expect(() => (r.boot as () => void)()).not.toThrow();
      expect(pipelineBootCalls).toBe(1);
      expect((game.scale.listenerCount as (ev: string) => number)('resize')).toBe(1);
      expect(r.isBooted).toBe(true);
      expect(r._booting).toBe(false);
      (r.destroy as () => void)();
    }

    // Case 3: Mid-boot destroy() inside pipelines.boot() MUST NOT crash on null gl.bindFramebuffer or repopulate textures
    {
      let rendererRef: Record<string, unknown> | null = null;
      const SlimRenderer = loadSlimWebGLRenderer(deps, function MockPM(this: Record<string, unknown>) {
        this.flush = () => undefined;
        this.boot = () => {
          if (rendererRef) {
            (rendererRef.destroy as () => void)();
          }
        };
        this.destroy = () => undefined;
      } as unknown as new (r: unknown) => Record<string, unknown>);
      const glT = createTrackingGl();
      const game = makeGame(glT.gl);
      const r = new SlimRenderer(game);
      rendererRef = r;
      expect(() => (r.boot as () => void)()).not.toThrow();
      expect(r._destroyed).toBe(true);
      expect(r.isBooted).toBe(false);
      expect(r._booting).toBe(false);
      expect(r.gl).toBeNull();
      expect(r.blankTexture).toBeNull();
      expect(r.whiteTexture).toBeNull();
      expect((game.scale.listenerCount as (ev: string) => number)('resize')).toBe(0);
    }

    // Case 4: Failed pipelines.boot() throw MUST reset _booting = false and keep isBooted = false so retry boot() succeeds (R143 #5 parity)
    {
      let attempts = 0;
      const SlimRenderer = loadSlimWebGLRenderer(deps, function MockPM(this: Record<string, unknown>) {
        this.flush = () => undefined;
        this.boot = () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('pm-boot-transient-boom');
          }
        };
        this.destroy = () => undefined;
      } as unknown as new (r: unknown) => Record<string, unknown>);
      const glT = createTrackingGl();
      const game = makeGame(glT.gl);
      const r = new SlimRenderer(game);
      expect(() => (r.boot as () => void)()).toThrow('pm-boot-transient-boom');
      expect(r._booting).toBe(false);
      expect(r.isBooted).toBe(false);
      expect(() => (r.boot as () => void)()).not.toThrow();
      expect(attempts).toBe(2);
      expect(r.isBooted).toBe(true);
      expect(r._booting).toBe(false);
      (r.destroy as () => void)();
    }
  });
});



describe('R166 QA-2/3/4 slim teardown & input active-state regressions', () => {
  interface MiniEmitterInstance {
    listeners: Map<string, Array<{ fn: (...args: unknown[]) => void; ctx: unknown; once: boolean }>>;
    on(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): MiniEmitterInstance;
    once(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): MiniEmitterInstance;
    off(ev: string, fn?: (...args: unknown[]) => void, ctx?: unknown): MiniEmitterInstance;
    emit(ev: string, ...args: unknown[]): boolean;
    removeAllListeners(): MiniEmitterInstance;
  }
  const MiniEmitter = function (this: MiniEmitterInstance) {
    this.listeners = new Map();
  } as unknown as new () => MiniEmitterInstance;
  MiniEmitter.prototype.on = function (
    this: MiniEmitterInstance,
    ev: string,
    fn: (...args: unknown[]) => void,
    ctx?: unknown,
  ) {
    const list = this.listeners.get(ev) ?? [];
    list.push({ fn, ctx, once: false });
    this.listeners.set(ev, list);
    return this;
  };
  MiniEmitter.prototype.once = function (
    this: MiniEmitterInstance,
    ev: string,
    fn: (...args: unknown[]) => void,
    ctx?: unknown,
  ) {
    const list = this.listeners.get(ev) ?? [];
    list.push({ fn, ctx, once: true });
    this.listeners.set(ev, list);
    return this;
  };
  MiniEmitter.prototype.off = function (
    this: MiniEmitterInstance,
    ev: string,
    fn?: (...args: unknown[]) => void,
    ctx?: unknown,
  ) {
    if (!fn) {
      this.listeners.delete(ev);
      return this;
    }
    const list = this.listeners.get(ev);
    if (!list) return this;
    this.listeners.set(
      ev,
      list.filter((entry) => !(entry.fn === fn && (ctx === undefined || entry.ctx === ctx))),
    );
    return this;
  };
  MiniEmitter.prototype.emit = function (this: MiniEmitterInstance, ev: string, ...args: unknown[]) {
    const list = this.listeners.get(ev);
    if (!list || list.length === 0) return false;
    const snap = list.slice();
    for (const entry of snap) {
      if (entry.once) {
        this.off(ev, entry.fn, entry.ctx);
      }
      entry.fn.apply(entry.ctx, args);
    }
    return true;
  };
  MiniEmitter.prototype.removeAllListeners = function (this: MiniEmitterInstance) {
    this.listeners.clear();
    return this;
  };

  const PHASER_SLIM_UNSUPPORTED_PATH = resolve(CONFIG_ROOT, 'tools/release/phaser-slim-unsupported.cjs');
  const REAL_PHASER_CLASS_PATH = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js');

  function loadCjsModule(
    filePath: string,
    resolver: (id: string, vmCtx: ReturnType<typeof createContext>) => unknown = (id) => {
      throw new Error(`Unexpected require in ${filePath}: ${id}`);
    },
    extraGlobals: Record<string, unknown> = {},
  ): unknown {
    const mod: { exports: unknown } = { exports: {} };
    const vmCtx = createContext({ Error, Object, Array, Boolean, ...extraGlobals });
    let cachedUnsupported: unknown = null;
    const unsupportedSrc = readFileSync(PHASER_SLIM_UNSUPPORTED_PATH, 'utf8');
    const wrappedRequire = (id: string): unknown => {
      if (id === './phaser-slim-unsupported.cjs') {
        if (cachedUnsupported === null) {
          const uMod: { exports: unknown } = { exports: {} };
          (
            runInContext(`(function(require, module, exports) {\n${unsupportedSrc}\n})`, vmCtx) as (
              req: (dep: string) => unknown,
              m: unknown,
              e: unknown,
            ) => void
          )(
            (dep) => {
              throw new Error(`Unexpected require in phaser-slim-unsupported.cjs: ${dep}`);
            },
            uMod,
            uMod.exports,
          );
          cachedUnsupported = uMod.exports;
        }
        return cachedUnsupported;
      }
      if (id === 'phaser/src/utils/Class.js') {
        const cMod: { exports: unknown } = { exports: {} };
        const classSrc = readFileSync(REAL_PHASER_CLASS_PATH, 'utf8');
        (
          runInContext(`(function(require, module, exports) {\n${classSrc}\n})`, vmCtx) as (
            req: (dep: string) => unknown,
            m: unknown,
            e: unknown,
          ) => void
        )(
          (dep) => {
            throw new Error(`Unexpected require in Class.js: ${dep}`);
          },
          cMod,
          cMod.exports,
        );
        return cMod.exports;
      }
      return resolver(id, vmCtx);
    };
    const source = readFileSync(filePath, 'utf8');
    (
      runInContext(`(function(require, module, exports) {\n${source}\n})`, vmCtx) as (
        req: (id: string) => unknown,
        m: unknown,
        e: unknown,
      ) => void
    )(wrappedRequire, mod, mod.exports);
    return mod.exports;
  }

  it('[R166 QA-2 P1] SceneManager.destroy() keeps game/scenes/keys/systemScene/isBooted intact during sys.destroy(), guards re-entrancy & mid-teardown mutations, isolates throws, and clears unconditionally in finally', () => {
    const SCENE_CONST = {
      PENDING: 0, INIT: 1, START: 2, LOADING: 3, CREATING: 4, RUNNING: 5, PAUSED: 6, SLEEPING: 7, SHUTDOWN: 8, DESTROYED: 9,
    };
    const noop = () => {};
    class FakeScene {
      sys: Record<string, unknown>;
      constructor(cfg?: { key?: string; active?: boolean }) {
        const events = new MiniEmitter();
        const settings: Record<string, unknown> = {
          key: cfg?.key ?? '',
          active: cfg?.active ?? false,
          visible: true,
          status: SCENE_CONST.PENDING,
          data: {},
        };
        this.sys = {
          settings,
          events,
          sceneUpdate: noop,
          init: () => {},
          start: (data: unknown) => {
            if (data) settings.data = data;
            settings.status = SCENE_CONST.START;
          },
          shutdown: () => {
            settings.status = SCENE_CONST.SHUTDOWN;
          },
          step: () => {},
          render: () => {},
          isActive: () => settings.status === SCENE_CONST.RUNNING,
          isPaused: () => settings.status === SCENE_CONST.PAUSED,
          isVisible: () => Boolean(settings.visible),
          isSleeping: () => settings.status === SCENE_CONST.SLEEPING,
          destroy: () => {
            settings.status = SCENE_CONST.DESTROYED;
          },
        };
      }
    }

    const SlimSceneManager = loadCjsModule(PHASER_SLIM_SCENE_MANAGER, (id) => {
      if (id === 'phaser/src/scene/const.js') return SCENE_CONST;
      if (id === 'phaser/src/scene/events/index.js') return { CREATE: 'create' };
      if (id === 'phaser/src/core/events/index.js') return { READY: 'ready', SYSTEM_READY: 'systemready' };
      if (id === 'phaser/src/utils/object/GetValue.js') {
        return (obj: Record<string, unknown>, k: string, def: unknown) => (obj && k in obj ? obj[k] : def);
      }
      if (id === 'phaser/src/utils/NOOP.js') return noop;
      if (id === 'phaser/src/scene/Scene.js') return FakeScene;
      if (id === 'phaser/src/scene/Systems.js') return function FakeSystems() { return new FakeScene().sys; };
      throw new Error(`Unexpected SceneManager require: ${id}`);
    }) as new (game: unknown, sceneConfig: unknown) => Record<string, unknown>;

    // Case 1: Mid-teardown access to game/scenes/keys/getScene/systemScene/isBooted, snapshot iteration, re-entrancy, and blocked mid-teardown add/start
    const gameEvents = new MiniEmitter();
    const game = { events: gameEvents, tag: 'qa2-game' };
    const sm = new SlimSceneManager(game, [
      { key: 'S0', active: true, create() {} },
      { key: 'S1', active: true, create() {} },
    ]);
    gameEvents.emit('ready');

    const s0 = (sm.getScene as (k: string) => FakeScene)('S0');
    const s1 = (sm.getScene as (k: string) => FakeScene)('S1');
    const sysScene = sm.systemScene as FakeScene;

    let s0DestroyCount = 0;
    let s1DestroyCount = 0;
    let sysDestroyCount = 0;
    let zombieCreated = false;
    let s1RestartedMidDestroy = false;
    let midStateInS0: Record<string, unknown> | null = null;
    let midStateInSys: Record<string, unknown> | null = null;

    s1.sys.shutdown = () => {
      s1RestartedMidDestroy = true;
    };
    s0.sys.destroy = () => {
      s0DestroyCount += 1;
      midStateInS0 = {
        gameSame: sm.game === game,
        isBooted: sm.isBooted,
        systemSceneSame: sm.systemScene === sysScene,
        scenesLen: (sm.scenes as unknown[]).length,
        hasKeyS0: (sm.keys as Record<string, unknown>)['S0'] === s0,
        getSceneS1: (sm.getScene as (k: string) => unknown)('S1') === s1,
      };
      // Mutating live scenes array during destroy must NOT prevent snapshotted S1 from being destroyed
      (sm.scenes as unknown[]).pop();
      // Re-entrant destroy() MUST be a safe no-op
      (sm.destroy as () => void)();
      // Mid-teardown add()/start() MUST NOT create or restart zombie scenes
      const zombie = (sm.add as (k: string, c: unknown, a: boolean) => unknown)(
        'Zombie',
        { create() { zombieCreated = true; } },
        true,
      );
      expect(zombie).toBeNull();
      (sm.start as (k: string) => unknown)('S1');
    };
    s1.sys.destroy = () => {
      s1DestroyCount += 1;
    };
    sysScene.sys.destroy = () => {
      sysDestroyCount += 1;
      midStateInSys = {
        gameSame: sm.game === game,
        systemSceneSame: sm.systemScene === sysScene,
        isBooted: sm.isBooted,
      };
    };

    expect(() => (sm.destroy as () => void)()).not.toThrow();
    expect(midStateInS0).toEqual({
      gameSame: true,
      isBooted: true,
      systemSceneSame: true,
      scenesLen: 2,
      hasKeyS0: true,
      getSceneS1: true,
    });
    expect(midStateInSys).toEqual({
      gameSame: true,
      systemSceneSame: true,
      isBooted: true,
    });
    expect([s0DestroyCount, s1DestroyCount, sysDestroyCount]).toEqual([1, 1, 1]);
    expect([zombieCreated, s1RestartedMidDestroy]).toEqual([false, false]);
    expect([sm.game, sm.systemScene, sm.isBooted, sm.isProcessing, sm.customViewports]).toEqual([
      null, null, false, false, 0,
    ]);
    expect(sm.scenes).toEqual([]);
    expect(Object.keys(sm.keys as object)).toEqual([]);
    expect(Object.getPrototypeOf(sm.keys)).toBeNull();
    expect(sm._pending).toEqual([]);
    expect(sm._start).toEqual([]);
    expect(sm._queue).toEqual([]);
    expect(Object.keys(sm._data as object)).toEqual([]);
    expect(gameEvents.listeners.get('ready')?.length ?? 0).toBe(0);
    // Idempotent second destroy()
    expect(() => (sm.destroy as () => void)()).not.toThrow();
    expect([s0DestroyCount, s1DestroyCount, sysDestroyCount]).toEqual([1, 1, 1]);

    // Case 2: Throw isolation preserves intact state for remaining scenes, still cleans up unconditionally in finally, and rethrows first error
    const errEvents = new MiniEmitter();
    const errGame = { events: errEvents };
    const errSm = new SlimSceneManager(errGame, [
      { key: 'E0', active: true, create() {} },
      { key: 'E1', active: true, create() {} },
    ]);
    errEvents.emit('ready');
    errSm.customViewports = 2;

    const e0 = (errSm.getScene as (k: string) => FakeScene)('E0');
    const e1 = (errSm.getScene as (k: string) => FakeScene)('E1');
    const eSys = errSm.systemScene as FakeScene;
    let e0SawIntact = false;
    let e1SawIntact = false;
    let e1Destroyed = 0;
    let eSysDestroyed = 0;

    e0.sys.destroy = () => {
      e0SawIntact = errSm.game === errGame && (errSm.getScene as (k: string) => unknown)('E1') === e1;
      errSm.customViewports = Number(errSm.customViewports) - 1;
      (errSm.destroy as () => void)();
      throw new Error('qa2-e0-boom');
    };
    e1.sys.destroy = () => {
      e1Destroyed += 1;
      e1SawIntact = errSm.game === errGame && errSm.systemScene === eSys;
      throw new Error('qa2-e1-secondary');
    };
    eSys.sys.destroy = () => {
      eSysDestroyed += 1;
    };

    expect(() => (errSm.destroy as () => void)()).toThrow('qa2-e0-boom');
    expect([e0SawIntact, e1SawIntact, e1Destroyed, eSysDestroyed]).toEqual([true, true, 1, 1]);
    expect([errSm.game, errSm.systemScene, errSm.isBooted, errSm.isProcessing, errSm.customViewports]).toEqual([
      null, null, false, false, 0,
    ]);
    expect(errSm.scenes).toEqual([]);
    expect(Object.keys(errSm.keys as object)).toEqual([]);
    expect(() => (errSm.destroy as () => void)()).not.toThrow();
  });

  it('[R166 QA-3 P1] CameraManager.shutdown() guards missing/partial systems.events via g.off and destroy() keeps scene/systems/default intact during try with re-entrancy guard & unconditional finally cleanup', () => {
    class MockCam {
      _x: number; _y: number; _width: number; _height: number;
      id = 0; name = ''; visible = true; alpha = 1; destroyed = 0;
      constructor(x: number, y: number, w: number, h: number) {
        this._x = x; this._y = y; this._width = w; this._height = h;
      }
      setName(n: string) { this.name = n; return this; }
      setScene() { return this; }
      setRoundPixels() { return this; }
      setSize(w: number, h: number) { this._width = w; this._height = h; return this; }
      preRender() {}
      update() {}
      destroy() { this.destroyed += 1; }
    }

    const SlimCameraManager = loadCjsModule(PHASER_SLIM_CAMERA_MANAGER, (id) => {
      if (id === './phaser-slim-camera.cjs') return MockCam;
      if (id === 'phaser/src/plugins/PluginCache.js') return { register: () => {} };
      if (id === 'phaser/src/scale/events/index.js') return { RESIZE: 'resize' };
      if (id === 'phaser/src/scene/events/index.js') {
        return { BOOT: 'boot', START: 'start', UPDATE: 'update', SHUTDOWN: 'shutdown', DESTROY: 'destroy' };
      }
      throw new Error(`Unexpected CameraManager require: ${id}`);
    }) as new (scene: unknown) => Record<string, unknown>;

    const makeScene = () => {
      const events = new MiniEmitter();
      const scaleEvents = new MiniEmitter();
      const scene = {
        tag: 'qa3-scene',
        sys: {
          settings: { cameras: null },
          events,
          scale: { width: 1280, height: 720 },
          game: { config: { roundPixels: false }, scale: scaleEvents },
        },
      };
      return { scene, events, scaleEvents };
    };

    // Case 1: shutdown() with missing systems, partial systems.events (no .off), throwing events.off, and re-entrant shutdown()
    {
      const { scene, events } = makeScene();
      const mgr = new SlimCameraManager(scene);
      events.emit('boot');
      events.emit('start');
      const mainCam = mgr.main as MockCam;
      // Partial systems.events without .off MUST NOT throw (guarded via g.off)
      mgr.systems = { events: {} };
      expect(() => (mgr.shutdown as () => void)()).not.toThrow();
      expect([mainCam.destroyed, mgr.main]).toEqual([1, undefined]);
      expect(mgr.cameras).toEqual([]);

      // Null systems MUST NOT throw
      const c2 = new MockCam(0, 0, 100, 100);
      mgr.cameras = [c2];
      mgr.systems = null;
      expect(() => (mgr.shutdown as () => void)()).not.toThrow();
      expect([c2.destroyed, mgr.cameras]).toEqual([1, []]);

      // [R151-4a / R172-B #1] Throwing systems.events.off('update') MUST still detach 'shutdown', destroy cameras, reset _shuttingDown, and preserve primary cam.destroy error
      const c3 = new MockCam(0, 0, 100, 100);
      mgr.cameras = [c3];
      mgr.main = c3;
      const offCalls1: string[] = [];
      mgr.systems = {
        events: {
          off: (ev: string) => {
            offCalls1.push(ev);
            if (ev === 'update') {
              throw new Error('qa3-off-update-boom');
            }
          },
        },
      };
      expect(() => (mgr.shutdown as () => void)()).toThrow('qa3-off-update-boom');
      expect(offCalls1).toEqual(['update', 'shutdown']);
      expect([c3.destroyed, mgr.main, mgr.cameras, mgr._shuttingDown]).toEqual([1, undefined, [], false]);

      // Primary camera-destroy error E1 MUST NOT be masked by secondary events.off('update') error E2, and 'shutdown' MUST still detach
      const c4 = new MockCam(0, 0, 100, 100);
      c4.destroy = () => {
        c4.destroyed += 1;
        throw new Error('qa3-primary-cam-err');
      };
      mgr.cameras = [c4];
      mgr.main = c4;
      const offCalls2: string[] = [];
      mgr.systems = {
        events: {
          off: (ev: string) => {
            offCalls2.push(ev);
            if (ev === 'update') {
              throw new Error('qa3-secondary-off-err');
            }
          },
        },
      };
      expect(() => (mgr.shutdown as () => void)()).toThrow('qa3-primary-cam-err');
      expect(offCalls2).toEqual(['update', 'shutdown']);
      expect([c4.destroyed, mgr.main, mgr.cameras, mgr._shuttingDown]).toEqual([1, undefined, [], false]);

      // Re-entrant shutdown() from cam0.destroy() MUST NOT double-destroy or recurse
      const { scene: sRe, events: eRe } = makeScene();
      const reMgr = new SlimCameraManager(sRe);
      eRe.emit('boot');
      eRe.emit('start');
      const reCam0 = reMgr.main as MockCam;
      const reCam1 = (reMgr.add as (x: number, y: number, w: number, h: number) => MockCam)(0, 0, 100, 100);
      reCam0.destroy = () => {
        reCam0.destroyed += 1;
        (reMgr.shutdown as () => void)();
      };
      expect(() => (reMgr.shutdown as () => void)()).not.toThrow();
      expect([reCam0.destroyed, reCam1.destroyed]).toEqual([1, 1]);
      expect(reMgr.cameras).toEqual([]);
      expect(reMgr.main).toBeUndefined();
    }

    // Case 2: destroy() keeps scene/systems/default intact during shutdown() & default.destroy(), blocks re-entrancy & mid-teardown start(), and clears in finally
    {
      const { scene, events, scaleEvents } = makeScene();
      const mgr = new SlimCameraManager(scene);
      events.emit('boot');
      events.emit('start');
      const mainCam = mgr.main as MockCam;
      const extraCam = (mgr.add as (x: number, y: number, w: number, h: number) => MockCam)(0, 0, 320, 180);
      const defaultCam = mgr.default as MockCam;

      let midMainState: Record<string, unknown> | null = null;
      let midDefaultState: Record<string, unknown> | null = null;

      mainCam.destroy = () => {
        mainCam.destroyed += 1;
        midMainState = {
          sceneSame: mgr.scene === scene,
          systemsSame: mgr.systems === scene.sys,
          defaultSame: mgr.default === defaultCam,
        };
        // Re-entrant destroy() and mid-teardown START MUST both be safe no-ops
        (mgr.destroy as () => void)();
        events.emit('start');
      };
      defaultCam.destroy = () => {
        defaultCam.destroyed += 1;
        midDefaultState = {
          sceneSame: mgr.scene === scene,
          systemsSame: mgr.systems === scene.sys,
          defaultSame: mgr.default === defaultCam,
        };
        (mgr.destroy as () => void)();
      };

      expect(() => (mgr.destroy as () => void)()).not.toThrow();
      expect(midMainState).toEqual({ sceneSame: true, systemsSame: true, defaultSame: true });
      expect(midDefaultState).toEqual({ sceneSame: true, systemsSame: true, defaultSame: true });
      expect([mainCam.destroyed, extraCam.destroyed, defaultCam.destroyed]).toEqual([1, 1, 1]);
      expect([mgr.scene, mgr.systems, mgr.default, mgr.main]).toEqual([null, null, null, undefined]);
      expect(mgr.cameras).toEqual([]);
      for (const ev of ['boot', 'start', 'update', 'shutdown', 'destroy']) {
        expect(events.listeners.get(ev)?.length ?? 0, `expected 0 ${ev} listeners`).toBe(0);
      }
      expect(scaleEvents.listeners.get('resize')?.length ?? 0).toBe(0);
      // Idempotent repeat destroy()
      expect(() => (mgr.destroy as () => void)()).not.toThrow();
      expect([mainCam.destroyed, extraCam.destroyed, defaultCam.destroyed]).toEqual([1, 1, 1]);
    }

    // Case 3: Throwing main/extra/default camera destroy() keeps refs intact during try, isolates throws, cleans up unconditionally in finally, and rethrows first error
    {
      const { scene, events, scaleEvents } = makeScene();
      const mgr = new SlimCameraManager(scene);
      events.emit('boot');
      events.emit('start');
      const mainCam = mgr.main as MockCam;
      const extraCam = (mgr.add as (x: number, y: number, w: number, h: number) => MockCam)(0, 0, 200, 100);
      const defaultCam = mgr.default as MockCam;

      let extraSawIntact = false;
      let defaultSawIntact = false;

      mainCam.destroy = () => {
        mainCam.destroyed += 1;
        throw new Error('qa3-cam0-boom');
      };
      extraCam.destroy = () => {
        extraCam.destroyed += 1;
        extraSawIntact = mgr.scene === scene && mgr.systems === scene.sys && mgr.default === defaultCam;
        throw new Error('qa3-cam1-secondary');
      };
      defaultCam.destroy = () => {
        defaultCam.destroyed += 1;
        defaultSawIntact = mgr.scene === scene && mgr.systems === scene.sys && mgr.default === defaultCam;
        throw new Error('qa3-default-secondary');
      };

      expect(() => (mgr.destroy as () => void)()).toThrow('qa3-cam0-boom');
      expect([mainCam.destroyed, extraCam.destroyed, defaultCam.destroyed, extraSawIntact, defaultSawIntact]).toEqual([
        1, 1, 1, true, true,
      ]);
      expect([mgr.scene, mgr.systems, mgr.default, mgr.main]).toEqual([null, null, null, undefined]);
      expect(mgr.cameras).toEqual([]);
      for (const ev of ['boot', 'start', 'update', 'shutdown', 'destroy']) {
        expect(events.listeners.get(ev)?.length ?? 0, `expected 0 ${ev} listeners after throw`).toBe(0);
      }
      expect(scaleEvents.listeners.get('resize')?.length ?? 0).toBe(0);
      expect(() => (mgr.destroy as () => void)()).not.toThrow();

      // Case 3b: Throwing systems.events.off during CameraManager.destroy() MUST still detach ScaleEvents.RESIZE and null all refs
      const { scene: sOff, events: eOff, scaleEvents: scOff } = makeScene();
      const mgrOff = new SlimCameraManager(sOff);
      eOff.emit('boot');
      eOff.emit('start');
      const offEvsInDestroy: string[] = [];
      const origOff = eOff.off.bind(eOff);
      eOff.off = (ev: string, fn?: (...a: unknown[]) => void) => {
        offEvsInDestroy.push(ev);
        const res = origOff(ev, fn);
        if (ev === 'boot') {
          throw new Error('qa3-destroy-off-boot-boom');
        }
        return res;
      };
      expect(() => (mgrOff.destroy as () => void)()).toThrow('qa3-destroy-off-boot-boom');
      expect(offEvsInDestroy).toEqual(expect.arrayContaining(['boot', 'start', 'update', 'shutdown', 'destroy']));
      expect(scOff.listeners.get('resize')?.length ?? 0).toBe(0);
      expect([mgrOff.scene, mgrOff.systems, mgrOff.default, mgrOff.main, mgrOff._destroyed, mgrOff._destroying]).toEqual([
        null, null, null, undefined, true, false,
      ]);
    }
  });

  it('[R166 QA-4 P2] InputManager sets enabled=false in destroy() finally, stops updateInputPlugins() on mid-loop destroy, and InputPlugin.isActive() returns false mid-/post-InputManager teardown', () => {
    const INPUT_CONST = {
      MOUSE_DOWN: 0, MOUSE_MOVE: 1, MOUSE_UP: 2, TOUCH_START: 3, TOUCH_MOVE: 4, TOUCH_END: 5, TOUCH_CANCEL: 7, MOUSE_WHEEL: 9,
    };
    const INPUT_EVENTS = {
      BOOT: 'boot', START: 'start', PRE_UPDATE: 'preupdate', UPDATE: 'update', SHUTDOWN: 'shutdown', DESTROY: 'destroy',
      MANAGER_BOOT: 'boot', MANAGER_UPDATE: 'update', GAME_OVER: 'gameover', GAME_OUT: 'gameout',
      POINTERLOCK_CHANGE: 'pointerlockchange',
      POINTER_DOWN: 'pointerdown', POINTER_DOWN_OUTSIDE: 'pointerdownoutside',
      POINTER_MOVE: 'pointermove', POINTER_UP: 'pointerup', POINTER_UP_OUTSIDE: 'pointerupoutside',
      POINTER_WHEEL: 'pointerwheel',
    };
    const GAME_EVENTS = { BOOT: 'boot', PRE_RENDER: 'prerender', DESTROY: 'destroy' };
    const SCENE_EVENTS = { BOOT: 'boot', START: 'start', PRE_UPDATE: 'preupdate', SHUTDOWN: 'shutdown', DESTROY: 'destroy' };

    class MockPointer {
      manager: unknown;
      id: number;
      smoothFactor = 0;
      active = false;
      downElement: unknown = null;
      upElement: unknown = null;
      deltaX = 0; deltaY = 0; deltaZ = 0;
      constructor(manager: unknown, id: number) {
        this.manager = manager;
        this.id = id;
      }
      down(e: { target?: unknown }) { this.downElement = e.target ?? null; }
      move() {}
      up(e: { target?: unknown }) { this.upElement = e.target ?? null; }
      wheel() {}
      updateMotion() {}
      reset() {}
      destroy() { this.manager = null; }
    }

    const SlimInputManager = loadCjsModule(PHASER_SLIM_INPUT_MANAGER, (id) => {
      if (id === 'phaser/src/input/const.js') return INPUT_CONST;
      if (id === 'phaser/src/events/EventEmitter.js') return MiniEmitter;
      if (id === 'phaser/src/input/events/index.js') return INPUT_EVENTS;
      if (id === 'phaser/src/core/events/index.js') return GAME_EVENTS;
      if (id === 'phaser/src/input/keyboard/KeyboardManager.js') return class { destroy() {} };
      if (id === 'phaser/src/input/mouse/MouseManager.js') return class { locked = false; destroy() {} };
      if (id === 'phaser/src/input/touch/TouchManager.js') return class { destroy() {} };
      if (id === 'phaser/src/input/Pointer.js') return MockPointer;
      throw new Error(`Unexpected InputManager require: ${id}`);
    }) as new (game: unknown, config: unknown) => Record<string, unknown>;

    const SlimInputPlugin = loadCjsModule(PHASER_SLIM_INPUT_PLUGIN, (id) => {
      if (id === 'phaser/src/input/const.js') return INPUT_CONST;
      if (id === 'phaser/src/input/events/index.js') return INPUT_EVENTS;
      if (id === 'phaser/src/events/EventEmitter.js') return MiniEmitter;
      if (id === 'phaser/src/input/InputPluginCache.js') return { install: () => {} };
      if (id === 'phaser/src/plugins/PluginCache.js') return { register: () => {} };
      if (id === 'phaser/src/scene/events/index.js') return SCENE_EVENTS;
      throw new Error(`Unexpected InputPlugin require: ${id}`);
    }) as new (scene: unknown) => Record<string, unknown>;

    // Case 1: InputManager.destroy() sets enabled = false in finally (both normal & throwing teardown)
    {
      const ev1 = new MiniEmitter();
      const canvas = { style: { cursor: '' } };
      const g1 = { events: ev1, canvas, scale: { transformX: (x: number) => x, transformY: (y: number) => y }, loop: { now: 0, delta: 16 }, scene: { getScenes: () => [] } };
      const im1 = new SlimInputManager(g1, { inputKeyboard: true, inputMouse: true, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0 });
      ev1.emit('boot');
      expect(im1.enabled).toBe(true);
      (im1.destroy as () => void)();
      expect(im1.enabled).toBe(false);
      expect(im1.game).toBeNull();

      const ev2 = new MiniEmitter();
      const g2 = { ...g1, events: ev2 };
      const im2 = new SlimInputManager(g2, { inputKeyboard: true, inputMouse: true, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0 });
      ev2.emit('boot');
      im2.keyboard = { destroy: () => { throw new Error('qa4-kb-boom'); } };
      expect(() => (im2.destroy as () => void)()).toThrow('qa4-kb-boom');
      expect(im2.enabled).toBe(false);
      expect(im2.game).toBeNull();
    }

    // Case 2: updateInputPlugins() aborts remaining scenes when a pointer handler destroys the game/InputManager mid-loop
    {
      const ev = new MiniEmitter();
      const canvas = { style: { cursor: '' } };
      const scenesList: Array<{ sys: Record<string, unknown> }> = [];
      const game: Record<string, unknown> = {
        events: ev,
        canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        loop: { now: 0, delta: 16 },
        scene: { getScenes: () => scenesList },
      };
      const im = new SlimInputManager(game, {
        inputKeyboard: false, inputMouse: true, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0,
      });
      game.input = im;
      ev.emit('boot');

      const makeInputScene = (key: string) => {
        const sEvents = new MiniEmitter();
        const s = {
          sys: {
            settings: { key },
            game,
            events: sEvents,
            cameras: {},
            displayList: {},
            canInput: () => true,
            input: null as unknown,
          },
        };
        const plugin = new SlimInputPlugin(s);
        s.sys.input = plugin;
        sEvents.emit('boot');
        sEvents.emit('start');
        return { scene: s, plugin };
      };

      const top = makeInputScene('TopScene');
      const bottom = makeInputScene('BottomScene');
      scenesList.push(top.scene, bottom.scene);

      let topDownCalls = 0;
      let bottomUpdateCalls = 0;
      let bottomDownCalls = 0;
      const origBottomUpdate = bottom.plugin.update as (t: number, p: unknown[]) => boolean;
      bottom.plugin.update = (t: number, p: unknown[]) => {
        bottomUpdateCalls += 1;
        return origBottomUpdate.call(bottom.plugin, t, p);
      };
      (top.plugin.on as (e: string, fn: () => void) => void)('pointerdown', () => {
        topDownCalls += 1;
        // Simulate game.destroy(true) destroying InputManager mid-dispatch
        (im.destroy as () => void)();
      });
      (bottom.plugin.on as (e: string, fn: () => void) => void)('pointerdown', () => {
        bottomDownCalls += 1;
      });

      expect(() => (im.onMouseDown as (e: unknown) => void)({ target: canvas })).not.toThrow();
      expect([topDownCalls, bottomUpdateCalls, bottomDownCalls]).toEqual([1, 0, 0]);
      expect(im.enabled).toBe(false);
      expect(im.game).toBeNull();
      // Direct post-destroy updateInputPlugins() stays a safe no-op
      expect(() => (im.updateInputPlugins as (t: number, p: unknown[]) => void)(0, [])).not.toThrow();
      expect(bottomUpdateCalls).toBe(0);

      // Edge case: getScenes() itself destroys InputManager before loop iteration 0
      const evPre = new MiniEmitter();
      let preSceneUpdateCalls = 0;
      let preIm!: Record<string, unknown>;
      const preGame: Record<string, unknown> = {
        events: evPre,
        canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        loop: { now: 0, delta: 16 },
        scene: {
          getScenes: () => {
            (preIm.destroy as () => void)();
            return [{ sys: { input: { update: () => { preSceneUpdateCalls += 1; return false; } } } }];
          },
        },
      };
      preIm = new SlimInputManager(preGame, {
        inputKeyboard: false, inputMouse: true, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0,
      });
      evPre.emit('boot');
      expect(() => (preIm.updateInputPlugins as (t: number, p: unknown[]) => void)(0, [])).not.toThrow();
      expect(preSceneUpdateCalls).toBe(0);
    }

    // Case 3: InputPlugin.isActive() returns false mid-teardown and post-teardown of InputManager, and when manager/game is null
    {
      const ev = new MiniEmitter();
      const canvas = { style: { cursor: '' } };
      const game: Record<string, unknown> = {
        events: ev,
        canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        loop: { now: 0, delta: 16 },
        scene: { getScenes: () => [] },
      };
      const im = new SlimInputManager(game, {
        inputKeyboard: true, inputMouse: true, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0,
      });
      game.input = im;
      ev.emit('boot');

      const sEvents = new MiniEmitter();
      const plugin = new SlimInputPlugin({
        sys: { settings: { key: 'ActiveCheck' }, game, events: sEvents, cameras: {}, displayList: {}, canInput: () => true },
      });
      sEvents.emit('boot');
      sEvents.emit('start');

      expect((plugin.isActive as () => boolean)()).toBe(true);

      // Mid-InputManager teardown (inside keyboard.destroy(), before finally clears game/enabled):
      // im._destroyed is already true while im.game & im.enabled are still truthy!
      let activeDuringImDestroy: boolean | null = null;
      let imStillHadGameAndEnabled = false;
      im.keyboard = {
        destroy: () => {
          imStillHadGameAndEnabled = Boolean(im.game) && im.enabled === true;
          activeDuringImDestroy = (plugin.isActive as () => boolean)();
        },
      };

      (im.destroy as () => void)();
      expect(imStillHadGameAndEnabled).toBe(true);
      expect(activeDuringImDestroy).toBe(false);
      // Post-teardown: even though plugin itself hasn't been destroyed yet, isActive() MUST be false
      expect((plugin.isActive as () => boolean)()).toBe(false);

      // Edge cases on synthetic managers: game=null or _destroyed=true even if enabled=true; and manager=null
      plugin.manager = { enabled: true, _destroyed: false, game: null };
      expect((plugin.isActive as () => boolean)()).toBe(false);
      plugin.manager = { enabled: true, _destroyed: true, game: { canvas } };
      expect((plugin.isActive as () => boolean)()).toBe(false);
      plugin.manager = null;
      expect((plugin.isActive as () => boolean)()).toBe(false);

      // [R172-B #2] Direct InputPlugin.destroy() on an active Scene MUST report isActive() === false during SHUTDOWN & DESTROY listeners (while manager/scene/enabled are still live)
      const ev2 = new MiniEmitter();
      const game2: Record<string, unknown> = {
        events: ev2,
        canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        loop: { now: 0, delta: 16 },
        scene: { getScenes: () => [] },
      };
      const im2 = new SlimInputManager(game2, {
        inputKeyboard: false, inputMouse: true, inputTouch: false, inputActivePointers: 1, inputSmoothFactor: 0,
      });
      game2.input = im2;
      ev2.emit('boot');
      const sEv2 = new MiniEmitter();
      const plugin2 = new SlimInputPlugin({
        sys: { settings: { key: 'SelfDestroy' }, game: game2, events: sEv2, cameras: {}, displayList: {}, canInput: () => true },
      });
      sEv2.emit('boot');
      sEv2.emit('start');
      expect((plugin2.isActive as () => boolean)()).toBe(true);

      let activeInShutdown: boolean | null = null;
      let activeInDestroy: boolean | null = null;
      let updateEmitInDestroy = 0;
      const pEvents = plugin2.pluginEvents as InstanceType<typeof MiniEmitter>;
      pEvents.on(INPUT_EVENTS.UPDATE, () => {
        updateEmitInDestroy += 1;
      });
      pEvents.on(INPUT_EVENTS.SHUTDOWN, () => {
        activeInShutdown = (plugin2.isActive as () => boolean)();
      });
      pEvents.on(INPUT_EVENTS.DESTROY, () => {
        activeInDestroy = (plugin2.isActive as () => boolean)();
        (plugin2.updatePoll as (t: number, d: number) => void)(100, 16);
      });
      (plugin2.destroy as () => void)();
      expect(activeInShutdown).toBe(false);
      expect(activeInDestroy).toBe(false);
      expect(updateEmitInDestroy).toBe(0);
      expect((plugin2.isActive as () => boolean)()).toBe(false);
      (im2.destroy as () => void)();
    }
  });
});


describe('R151-3 & R151-4b slim WebGLShader & WebGLPipeline GPU leak fixes', () => {
  const loadCjsInVm = (absPath: string, reqFn: (id: string) => unknown) => {
    const mod: { exports: unknown } = { exports: {} };
    const ctx = createContext({
      module: mod,
      exports: mod.exports,
      console,
      ArrayBuffer,
      Uint8Array,
      Float32Array,
      Uint32Array,
      require: (id: string) => {
        if (id === './phaser-slim-unsupported.cjs') {
          return loadCjsInVm(resolve(PROJECT_ROOT, 'tools/release/phaser-slim-unsupported.cjs'), () => {
            throw new Error('Unexpected nested require in phaser-slim-unsupported.cjs');
          });
        }
        return reqFn(id);
      },
    });
    runInContext(readFileSync(absPath, 'utf8'), ctx);
    return mod.exports;
  };

  const loadSlimWebGLModules = () => {
    const realClass = loadCjsInVm(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/Class.js'), () => {
      throw new Error('Unexpected Class require');
    });
    const realGetFast = loadCjsInVm(resolve(PROJECT_ROOT, 'node_modules/phaser/src/utils/object/GetFastValue.js'), () => {
      throw new Error('Unexpected GetFastValue require');
    });
    const realWebGLConst = loadCjsInVm(resolve(PROJECT_ROOT, 'node_modules/phaser/src/renderer/webgl/const.js'), () => {
      throw new Error('Unexpected WEBGL_CONST require');
    }) as Record<string, unknown>;
    const realMatrix4 = loadCjsInVm(PHASER_SLIM_MATRIX4, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realClass;
      throw new Error(`Unexpected Matrix4 require: ${id}`);
    });
    const realEventEmitter = loadCjsInVm(resolve(PROJECT_ROOT, 'node_modules/eventemitter3/index.js'), () => {
      throw new Error('Unexpected eventemitter3 require');
    }) as new () => Record<string, unknown>;

    const SlimWebGLShader = loadCjsInVm(PHASER_SLIM_WEBGL_SHADER, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realClass;
      if (id === 'phaser/src/utils/object/GetFastValue.js') return realGetFast;
      if (id === 'phaser/src/renderer/webgl/const.js') return realWebGLConst;
      throw new Error(`Unexpected SlimWebGLShader require: ${id}`);
    }) as new (
      pipeline: Record<string, unknown>,
      name: string,
      vert: string,
      frag: string,
      attribs: unknown,
    ) => Record<string, unknown>;

    const SlimWebGLPipeline = loadCjsInVm(PHASER_SLIM_WEBGL_PIPELINE, (id) => {
      if (id === 'phaser/src/utils/Class.js') return realClass;
      if (id === 'phaser/src/events/EventEmitter.js') return realEventEmitter;
      if (id === 'phaser/src/renderer/webgl/pipelines/events/index.js') {
        return PHASER_SLIM_EVENT_BARRELS['renderer/webgl/pipelines/events/index.js'];
      }
      if (id === 'phaser/src/utils/object/GetFastValue.js') return realGetFast;
      if (id === 'phaser/src/math/Matrix4.js') return realMatrix4;
      if (id === 'phaser/src/renderer/events/index.js') {
        return PHASER_SLIM_EVENT_BARRELS['renderer/events/index.js'];
      }
      if (id === 'phaser/src/renderer/webgl/Utils.js') {
        return { parseFragmentShaderMaxTextures: (s: string) => s };
      }
      if (id === 'phaser/src/renderer/webgl/WebGLShader.js') return SlimWebGLShader;
      throw new Error(`Unexpected SlimWebGLPipeline require: ${id}`);
    }) as new (cfg: Record<string, unknown>) => Record<string, unknown>;

    return { SlimWebGLShader, SlimWebGLPipeline, realWebGLConst, realEventEmitter };
  };

  const makeTrackedGpuEnv = (
    EventEmitterCtor: new () => Record<string, unknown>,
    opts: {
      getActiveUniformNames?: (prog: { id: number }) => string[];
      onGetActiveUniform?: (prog: { id: number }, idx: number) => void;
      onCreateUniformLocation?: (prog: { id: number }, name: string) => void;
      onDeleteUniformLocation?: (w: { id: number; name: string }, deleteCount: number) => void;
      onDeleteProgram?: (p: { id: number }) => void;
      onCreateProgram?: (vert: string, frag: string) => void;
      onEnableVertexAttribArray?: (loc: number) => void;
    } = {},
  ) => {
    let nextId = 0;
    const createdPrograms: Array<{ id: number; webGLProgram: symbol }> = [];
    const deletedPrograms: Array<{ id: number; webGLProgram: symbol }> = [];
    const createdUniforms: Array<{ id: number; name: string; webGLUniformLocation: symbol }> = [];
    const deletedUniforms: Array<{ id: number; name: string; webGLUniformLocation: symbol }> = [];
    const createdAttribs: Array<{ id: number; name: string; webGLAttribLocation: number }> = [];
    const deletedAttribs: Array<{ id: number; name: string; webGLAttribLocation: number }> = [];
    const createdBuffers: Array<{ id: number; webGLBuffer: symbol }> = [];
    const deletedBuffers: Array<{ id: number; webGLBuffer: symbol }> = [];
    const livePrograms = new Set<unknown>();
    const liveUniforms = new Set<unknown>();
    const liveAttribs = new Set<unknown>();
    const liveBuffers = new Set<unknown>();
    const progByHandle = new Map<symbol, { id: number; webGLProgram: symbol }>();

    const ACTIVE_UNIFORMS = 0x8b86;
    const gl = {
      ACTIVE_UNIFORMS,
      TRIANGLES: 4,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      DYNAMIC_DRAW: 0x88e8,
      FLOAT: 0x1406,
      getProgramParameter: (handle: symbol, pname: number) => {
        if (pname !== ACTIVE_UNIFORMS) return 0;
        const prog = progByHandle.get(handle)!;
        const names = opts.getActiveUniformNames ? opts.getActiveUniformNames(prog) : ['uA', 'uB'];
        return names.length;
      },
      getActiveUniform: (handle: symbol, idx: number) => {
        const prog = progByHandle.get(handle)!;
        opts.onGetActiveUniform?.(prog, idx);
        const names = opts.getActiveUniformNames ? opts.getActiveUniformNames(prog) : ['uA', 'uB'];
        return names[idx] !== undefined ? { name: names[idx] } : null;
      },
      bindBuffer: () => undefined,
      enableVertexAttribArray: (loc: number) => {
        opts.onEnableVertexAttribArray?.(loc);
      },
      disableVertexAttribArray: () => undefined,
      vertexAttribPointer: () => undefined,
    };

    const renderer = new EventEmitterCtor();
    Object.assign(renderer, {
      gl,
      maxTextures: 1,
      config: { batchSize: 4 },
      currentProgram: null as unknown,
      setProgram: function (prog: unknown) {
        this.currentProgram = prog;
      },
      createProgram: (vert: string, frag: string) => {
        opts.onCreateProgram?.(vert, frag);
        const id = ++nextId;
        const p = { id, webGLProgram: Symbol(`prog:${id}`) };
        progByHandle.set(p.webGLProgram, p);
        createdPrograms.push(p);
        livePrograms.add(p);
        return p;
      },
      deleteProgram: (p: { id: number; webGLProgram: symbol }) => {
        deletedPrograms.push(p);
        livePrograms.delete(p);
        opts.onDeleteProgram?.(p);
      },
      createUniformLocation: (prog: { id: number }, name: string) => {
        opts.onCreateUniformLocation?.(prog, name);
        const id = ++nextId;
        const w = { id, name, webGLUniformLocation: Symbol(`uni:${name}:${id}`) };
        createdUniforms.push(w);
        liveUniforms.add(w);
        return w;
      },
      deleteUniformLocation: (w: { id: number; name: string; webGLUniformLocation: symbol }) => {
        deletedUniforms.push(w);
        liveUniforms.delete(w);
        opts.onDeleteUniformLocation?.(w, deletedUniforms.length);
      },
      createAttribLocation: (_prog: unknown, name: string) => {
        const id = ++nextId;
        const w = { id, name, webGLAttribLocation: createdAttribs.length };
        createdAttribs.push(w);
        liveAttribs.add(w);
        return w;
      },
      deleteAttribLocation: (w: { id: number; name: string; webGLAttribLocation: number }) => {
        deletedAttribs.push(w);
        liveAttribs.delete(w);
      },
      createVertexBuffer: () => {
        const id = ++nextId;
        const b = { id, webGLBuffer: Symbol(`vbo:${id}`) };
        createdBuffers.push(b);
        liveBuffers.add(b);
        return b;
      },
      deleteBuffer: (b: { id: number; webGLBuffer: symbol }) => {
        deletedBuffers.push(b);
        liveBuffers.delete(b);
      },
    });

    return {
      gl,
      renderer,
      createdPrograms,
      deletedPrograms,
      createdUniforms,
      deletedUniforms,
      createdAttribs,
      deletedAttribs,
      createdBuffers,
      deletedBuffers,
      livePrograms,
      liveUniforms,
      liveAttribs,
      liveBuffers,
    };
  };

  it('[R151-3a] WebGLShader constructor rolls back program & partial uniforms when createAttributes() or createUniforms() throws', () => {
    const { SlimWebGLShader, SlimWebGLPipeline, realWebGLConst, realEventEmitter } = loadSlimWebGLModules();

    // (1) createAttributes() throws -> program MUST be deleted (0 live programs)
    {
      const env = makeTrackedGpuEnv(realEventEmitter);
      expect(() => {
        new SlimWebGLShader(
          { renderer: env.renderer, currentShader: null, flush: () => undefined },
          'BadAttribs',
          'v',
          'f',
          [{ name: 'inBad', size: 2, type: null }],
        );
      }).toThrow();
      expect(env.createdPrograms).toHaveLength(1);
      expect(env.deletedPrograms).toEqual(env.createdPrograms);
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
    }

    // (2) createUniforms() throws on 2nd uniform -> 1st uniform AND program MUST both be deleted (0 leaks, 0 double-deletes)
    {
      let throwCleanup = false;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['uFirst', 'uSecond'],
        onCreateUniformLocation: (_prog, name) => {
          if (name === 'uSecond') {
            throw new Error('r151-3a-uniform1-boom');
          }
        },
        onDeleteProgram: () => {
          if (throwCleanup) {
            throw new Error('r151-3a-cleanup-secondary');
          }
        },
      });
      throwCleanup = true;
      expect(() => {
        new SlimWebGLShader(
          { renderer: env.renderer, currentShader: null, flush: () => undefined },
          'PartialUniforms',
          'v',
          'f',
          [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
        );
      }).toThrow('r151-3a-uniform1-boom');
      expect(env.createdPrograms).toHaveLength(1);
      expect(env.deletedPrograms).toEqual(env.createdPrograms);
      expect(env.createdUniforms).toHaveLength(1);
      expect(env.deletedUniforms).toEqual(env.createdUniforms);
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
    }

    // (3) WebGLPipeline.setShadersFromConfig() with shader[1] throwing inside createUniforms() -> BOTH shader[0] and shader[1] GPU resources cleaned up
    {
      let progSeen = 0;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['u0', 'u1'],
        onCreateProgram: () => {
          progSeen += 1;
        },
        onCreateUniformLocation: (_prog, name) => {
          if (progSeen === 2 && name === 'u1') {
            throw new Error('r151-3a-pipe-shader2-uniform-boom');
          }
        },
      });
      const pipe = new SlimWebGLPipeline({
        game: { canvas: {}, renderer: env.renderer },
        name: 'R151_3a_Pipe',
        vertShader: 'void main() {}',
        attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
        shaders: [
          { name: 'ok0', fragShader: 'void main() { /* 0 */ }' },
          { name: 'fail1', fragShader: 'void main() { /* 1 */ }' },
        ],
      });
      expect(() => (pipe.setShadersFromConfig as (cfg: unknown) => unknown)(pipe.config)).toThrow(
        'r151-3a-pipe-shader2-uniform-boom',
      );
      expect(env.createdPrograms).toHaveLength(2);
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
      expect(env.deletedPrograms.length).toBe(env.createdPrograms.length);
      expect(new Set(env.deletedPrograms).size).toBe(env.createdPrograms.length);
      expect(env.deletedUniforms.length).toBe(env.createdUniforms.length);
      expect(new Set(env.deletedUniforms).size).toBe(env.createdUniforms.length);
    }
  });

  it('[R151-3b] WebGLShader.createProgram() isolates old uniform/program deletion throws and preserves zero-leak destroy()', () => {
    const { SlimWebGLShader, realWebGLConst, realEventEmitter } = loadSlimWebGLModules();

    // (1) First old uniform deletion throws -> remaining old uniforms AND oldProgram STILL deleted, first error rethrown, subsequent destroy() cleans up all new resources
    {
      let activeNames = ['uOld0', 'uOld1', 'uOld2'];
      let throwOnFirstOldUniform = false;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => activeNames,
        onDeleteUniformLocation: (_w, count) => {
          if (throwOnFirstOldUniform && count === 1) {
            throw new Error('r151-3b-old-u0-boom');
          }
        },
      });
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, currentShader: null, flush: () => undefined },
        'RebuildIsolate',
        'v1',
        'f1',
        [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
      );
      (shader.rebind as () => unknown)();
      const oldProgram = shader.program;
      expect(env.createdUniforms).toHaveLength(3);

      activeNames = ['uNew0', 'uNew1'];
      throwOnFirstOldUniform = true;
      expect(() => (shader.createProgram as (v: string, f: string) => unknown)('v2', 'f2')).toThrow(
        'r151-3b-old-u0-boom',
      );
      throwOnFirstOldUniform = false;

      // All 3 old uniforms AND oldProgram MUST already be deleted
      expect(env.deletedUniforms.map((u) => u.name)).toEqual(['uOld0', 'uOld1', 'uOld2']);
      expect(env.deletedPrograms).toEqual([oldProgram]);
      expect(shader.program).not.toBe(oldProgram);

      // Subsequent destroy() cleans up all new resources with 0 leaks & 0 double-deletes
      (shader.destroy as () => void)();
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
      expect(env.liveAttribs.size).toBe(0);
      expect(env.deletedPrograms.length).toBe(env.createdPrograms.length);
      expect(new Set(env.deletedPrograms).size).toBe(env.createdPrograms.length);
      expect(env.deletedUniforms.length).toBe(env.createdUniforms.length);
      expect(new Set(env.deletedUniforms).size).toBe(env.createdUniforms.length);
      expect(env.deletedAttribs.length).toBe(env.createdAttribs.length);
      expect(new Set(env.deletedAttribs).size).toBe(env.createdAttribs.length);
    }

    // (2) createProgram() throwing inside renderer.createProgram leaves oldProgram & oldUniforms intact for destroy()
    {
      let failCompile = false;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['uKeep'],
        onCreateProgram: () => {
          if (failCompile) {
            throw new Error('r151-3b-compile-boom');
          }
        },
      });
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, currentShader: null, flush: () => undefined },
        'CompileFail',
        'v1',
        'f1',
        [],
      );
      const oldProgram = shader.program;
      failCompile = true;
      expect(() => (shader.createProgram as (v: string, f: string) => unknown)('v2', 'f2')).toThrow(
        'r151-3b-compile-boom',
      );
      expect(shader.program).toBe(oldProgram);
      expect(env.deletedPrograms).toHaveLength(0);
      expect(env.deletedUniforms).toHaveLength(0);

      (shader.destroy as () => void)();
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
    }

    // (3) createProgram() where new program's createUniforms() throws mid-way -> old resources deleted, partial new uniform cleaned on destroy()
    {
      let activeNames = ['uOld0', 'uOld1'];
      let failNewUniform1 = false;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => activeNames,
        onCreateUniformLocation: (_p, name) => {
          if (failNewUniform1 && name === 'uNew1') {
            throw new Error('r151-3b-new-u1-boom');
          }
        },
      });
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, currentShader: null, flush: () => undefined },
        'NewUniformFail',
        'v1',
        'f1',
        [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
      );
      const oldProgram = shader.program;
      activeNames = ['uNew0', 'uNew1'];
      failNewUniform1 = true;
      expect(() => (shader.createProgram as (v: string, f: string) => unknown)('v2', 'f2')).toThrow(
        'r151-3b-new-u1-boom',
      );
      expect(env.deletedPrograms).toEqual([oldProgram]);
      expect(env.deletedUniforms.map((u) => u.name)).toEqual(['uOld0', 'uOld1']);

      (shader.destroy as () => void)();
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
      expect(env.liveAttribs.size).toBe(0);
      expect(env.deletedUniforms.length).toBe(env.createdUniforms.length);
      expect(new Set(env.deletedUniforms).size).toBe(env.createdUniforms.length);
    }
  });

  it('[R151-3c] WebGLShader.createUniforms() deletes & removes stale keys and isolates deletion throws with zero leaks', () => {
    const { SlimWebGLShader, realEventEmitter } = loadSlimWebGLModules();

    // (1) Stale keys disappear on re-invocation -> removed from shader.uniforms and deleted via deleteUniformLocation
    {
      let activeNames = ['uKeep', 'uStaleA', 'uStaleB'];
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => activeNames,
      });
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, currentShader: null, flush: () => undefined },
        'StaleCleanup',
        'v',
        'f',
        [],
      );
      expect((shader.hasUniform as (k: string) => boolean)('uStaleA')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uStaleB')).toBe(true);

      activeNames = ['uKeep', 'uAdded'];
      (shader.createUniforms as () => unknown)();
      expect((shader.hasUniform as (k: string) => boolean)('uKeep')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uAdded')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uStaleA')).toBe(false);
      expect((shader.hasUniform as (k: string) => boolean)('uStaleB')).toBe(false);
      expect(env.deletedUniforms.map((u) => u.name).sort()).toEqual(['uKeep', 'uStaleA', 'uStaleB']);
      expect(env.liveUniforms.size).toBe(2);

      // Re-invoking with 0 active uniforms clears all remaining uniforms
      activeNames = [];
      (shader.createUniforms as () => unknown)();
      expect((shader.hasUniform as (k: string) => boolean)('uKeep')).toBe(false);
      expect((shader.hasUniform as (k: string) => boolean)('uAdded')).toBe(false);
      expect(env.liveUniforms.size).toBe(0);

      (shader.destroy as () => void)();
      expect(env.liveUniforms.size).toBe(0);
      expect(env.livePrograms.size).toBe(0);
      expect(env.deletedUniforms.length).toBe(env.createdUniforms.length);
      expect(new Set(env.deletedUniforms).size).toBe(env.createdUniforms.length);
    }

    // (2) Deletion throw on first old uniform still deletes all remaining stale/old wrappers and preserves all new wrappers in shader.uniforms
    {
      let activeNames = ['uKeep', 'uStale1', 'uStale2'];
      let throwFirstDel = false;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => activeNames,
        onDeleteUniformLocation: (_w, count) => {
          if (throwFirstDel && count === 1) {
            throw new Error('r151-3c-del-first-boom');
          }
        },
      });
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, currentShader: null, flush: () => undefined },
        'StaleThrowIsolate',
        'v',
        'f',
        [],
      );
      activeNames = ['uKeep', 'uFresh'];
      throwFirstDel = true;
      expect(() => (shader.createUniforms as () => unknown)()).toThrow('r151-3c-del-first-boom');
      throwFirstDel = false;

      // All 3 prior wrappers deleted, stale keys removed, both new wrappers retained in shader.uniforms
      expect(env.deletedUniforms.map((u) => u.name).sort()).toEqual(['uKeep', 'uStale1', 'uStale2']);
      expect((shader.hasUniform as (k: string) => boolean)('uStale1')).toBe(false);
      expect((shader.hasUniform as (k: string) => boolean)('uStale2')).toBe(false);
      expect((shader.hasUniform as (k: string) => boolean)('uKeep')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uFresh')).toBe(true);
      expect(env.liveUniforms.size).toBe(2);

      (shader.destroy as () => void)();
      expect(env.liveUniforms.size).toBe(0);
      expect(env.deletedUniforms.length).toBe(env.createdUniforms.length);
      expect(new Set(env.deletedUniforms).size).toBe(env.createdUniforms.length);
    }

    // (3) Mid-loop createUniformLocation throw still deletes all prior uniforms and retains already-created new uniform for destroy()
    {
      let activeNames = ['uOldA', 'uOldB'];
      let failOnNewB = false;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => activeNames,
        onCreateUniformLocation: (_p, name) => {
          if (failOnNewB && name === 'uNewB') {
            throw new Error('r151-3c-midloop-boom');
          }
        },
      });
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, currentShader: null, flush: () => undefined },
        'MidLoopFail',
        'v',
        'f',
        [],
      );
      activeNames = ['uNewA', 'uNewB'];
      failOnNewB = true;
      expect(() => (shader.createUniforms as () => unknown)()).toThrow('r151-3c-midloop-boom');
      expect(env.deletedUniforms.map((u) => u.name).sort()).toEqual(['uOldA', 'uOldB']);
      expect((shader.hasUniform as (k: string) => boolean)('uNewA')).toBe(true);
      expect(env.liveUniforms.size).toBe(1);

      (shader.destroy as () => void)();
      expect(env.liveUniforms.size).toBe(0);
      expect(env.deletedUniforms.length).toBe(env.createdUniforms.length);
      expect(new Set(env.deletedUniforms).size).toBe(env.createdUniforms.length);
    }
  });

  it('[R151-4b] WebGLPipeline.boot() throwing inside rebind() or listener registration retries with 0 leaked VBOs and 0 duplicate renderer listeners', () => {
    const { SlimWebGLPipeline, SlimWebGLShader, realWebGLConst, realEventEmitter } = loadSlimWebGLModules();
    const rendererEvtNames = ['resize', 'prerender', 'render', 'postrender'];

    // (1) First boot() throws inside shader.rebind() (via gl.enableVertexAttribArray), then retry boot() succeeds
    {
      let shouldFailRebind = true;
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['uProjectionMatrix'],
        onEnableVertexAttribArray: () => {
          if (shouldFailRebind) {
            shouldFailRebind = false;
            throw new Error('r151-4b-rebind-boom');
          }
        },
      });
      const pipe = new SlimWebGLPipeline({
        game: { canvas: {}, renderer: env.renderer },
        name: 'RetryRebindPipe',
        vertShader: 'void main() {}',
        fragShader: 'void main() {}',
        attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
        batchSize: 4,
      });

      expect(() => (pipe.boot as () => void)()).toThrow('r151-4b-rebind-boom');
      expect(pipe.hasBooted).toBe(false);
      // Old VBO MUST NOT leak even before retry, and zero renderer listeners should be attached
      expect(env.createdBuffers).toHaveLength(1);
      expect(env.liveBuffers.size).toBe(0);
      expect(env.deletedBuffers).toEqual(env.createdBuffers);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName)).toBe(0);
      }

      // Retry boot() succeeds cleanly with liveBuffers === 1 and exactly 1 listener per renderer event
      expect(() => (pipe.boot as () => void)()).not.toThrow();
      expect(pipe.hasBooted).toBe(true);
      expect(env.createdBuffers).toHaveLength(2);
      expect(env.liveBuffers.size).toBe(1);
      expect(env.deletedBuffers).toHaveLength(1);
      expect(env.livePrograms.size).toBe(1);
      expect(env.liveUniforms.size).toBe(1);
      expect(env.liveAttribs.size).toBe(1);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName)).toBe(1);
      }

      // Destroy cleans up the surviving VBO, shader resources, and all renderer listeners with 0 double-deletes
      (pipe.destroy as () => unknown)();
      expect(env.liveBuffers.size).toBe(0);
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
      expect(env.liveAttribs.size).toBe(0);
      expect(env.deletedBuffers.length).toBe(env.createdBuffers.length);
      expect(new Set(env.deletedBuffers).size).toBe(env.createdBuffers.length);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName)).toBe(0);
      }
    }

    // (2) If renderer.on throws mid-registration after vertexBuffer creation, retry boot() replaces VBO without leak and deduplicates renderer listeners
    {
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['uProjectionMatrix'],
      });
      const origOn = env.renderer.on as (ev: string, fn: unknown, ctx: unknown) => unknown;
      let failOnPreRender = true;
      env.renderer.on = function (ev: string, fn: unknown, ctx: unknown) {
        if (failOnPreRender && ev === 'prerender') {
          failOnPreRender = false;
          throw new Error('r151-4b-renderer-on-boom');
        }
        return origOn.call(this, ev, fn, ctx);
      };
      const pipe = new SlimWebGLPipeline({
        game: { canvas: {}, renderer: env.renderer },
        name: 'RetryListenerPipe',
        vertShader: 'void main() {}',
        fragShader: 'void main() {}',
        attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
        batchSize: 4,
      });

      expect(() => (pipe.boot as () => void)()).toThrow('r151-4b-renderer-on-boom');
      expect(pipe.hasBooted).toBe(false);
      // [R173-F #3] Verify rollback BEFORE retry: VBO and partially registered 'resize' listener MUST already be detached
      expect(env.liveBuffers.size).toBe(0);
      expect(env.deletedBuffers).toHaveLength(1);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName), `leaked listener before retry for ${evName}`).toBe(0);
      }

      expect(() => (pipe.boot as () => void)()).not.toThrow();
      expect(pipe.hasBooted).toBe(true);
      expect(env.liveBuffers.size).toBe(1);
      expect(env.deletedBuffers).toHaveLength(1);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName), `duplicate listener for ${evName}`).toBe(1);
      }

      (pipe.destroy as () => unknown)();
      expect(env.liveBuffers.size).toBe(0);
      expect(env.deletedBuffers.length).toBe(env.createdBuffers.length);
      expect(new Set(env.deletedBuffers).size).toBe(env.createdBuffers.length);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName)).toBe(0);
      }
    }

    // (3) [R173-F #1 Path A] Mid-boot pipe.destroy() inside shaders[i].rebind() -> renderer.setProgram() (BEFORE_FLUSH)
    // MUST NOT register 4 permanent renderer listeners, resurrect hasBooted=true, call onBoot(), or throw TypeError on 2-shader pipelines
    for (const shaderCount of [1, 2] as const) {
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['uProjectionMatrix'],
      });
      let pipeRef: Record<string, unknown> | null = null;
      let triggered = false;
      const origSetProgram = env.renderer.setProgram as (p: unknown) => boolean;
      env.renderer.setProgram = (p: unknown) => {
        const res = origSetProgram.call(env.renderer, p);
        if (!triggered && pipeRef && pipeRef.vertexBuffer) {
          triggered = true;
          (pipeRef.destroy as () => unknown)();
        }
        return res;
      };
      const shaderConfigs =
        shaderCount === 1
          ? [{ name: 's0', vertShader: 'void main() {}', fragShader: 'void main() {}', attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }] }]
          : [
              { name: 's0', vertShader: 'void main() {}', fragShader: 'void main() {}', attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }] },
              { name: 's1', vertShader: 'void main() {}', fragShader: 'void main() {}', attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }] },
            ];
      const pipe = new SlimWebGLPipeline({
        game: { canvas: {}, renderer: env.renderer },
        name: `MidBootDestroy${shaderCount}`,
        shaders: shaderConfigs,
        batchSize: 4,
      });
      pipeRef = pipe;
      let bootEmits = 0;
      let onBootCalls = 0;
      (pipe.on as (e: string, fn: () => void) => void)('pipelineboot', () => {
        bootEmits += 1;
      });
      pipe.onBoot = () => {
        onBootCalls += 1;
      };

      expect(() => (pipe.boot as () => void)()).not.toThrow();
      expect(triggered).toBe(true);
      expect(pipe._destroyed).toBe(true);
      expect(pipe._booting).toBe(false);
      expect(pipe.hasBooted).toBe(false);
      expect(bootEmits).toBe(0);
      expect(onBootCalls).toBe(0);
      expect(env.liveBuffers.size).toBe(0);
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName), `leaked ${evName} after mid-boot destroy`).toBe(0);
      }
    }

    // (4) [R173-F #1 Path B] Re-entrant pipe.boot() inside shaders[i].rebind() -> renderer.setProgram() MUST be blocked by _booting
    for (const shaderCount of [1, 2] as const) {
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['uProjectionMatrix'],
      });
      let pipeRef: Record<string, unknown> | null = null;
      let reentered = false;
      const origSetProgram = env.renderer.setProgram as (p: unknown) => boolean;
      env.renderer.setProgram = (p: unknown) => {
        const res = origSetProgram.call(env.renderer, p);
        if (!reentered && pipeRef && pipeRef.vertexBuffer) {
          reentered = true;
          (pipeRef.boot as () => void)();
        }
        return res;
      };
      const shaderConfigs =
        shaderCount === 1
          ? [{ name: 's0', vertShader: 'void main() {}', fragShader: 'void main() {}', attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }] }]
          : [
              { name: 's0', vertShader: 'void main() {}', fragShader: 'void main() {}', attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }] },
              { name: 's1', vertShader: 'void main() {}', fragShader: 'void main() {}', attributes: [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }] },
            ];
      const pipe = new SlimWebGLPipeline({
        game: { canvas: {}, renderer: env.renderer },
        name: `ReentrantBoot${shaderCount}`,
        shaders: shaderConfigs,
        batchSize: 4,
      });
      pipeRef = pipe;
      let bootEmits = 0;
      let onBootCalls = 0;
      (pipe.on as (e: string, fn: () => void) => void)('pipelineboot', () => {
        bootEmits += 1;
      });
      pipe.onBoot = () => {
        onBootCalls += 1;
      };

      expect(() => (pipe.boot as () => void)()).not.toThrow();
      expect(reentered).toBe(true);
      expect(pipe.hasBooted).toBe(true);
      expect(pipe._booting).toBe(false);
      expect(bootEmits).toBe(1);
      expect(onBootCalls).toBe(1);
      expect(env.liveBuffers.size).toBe(1);
      expect(env.livePrograms.size).toBe(shaderCount);
      for (const evName of rendererEvtNames) {
        expect((env.renderer.listenerCount as (e: string) => number)(evName)).toBe(1);
      }
      (pipe.destroy as () => unknown)();
      expect(env.liveBuffers.size).toBe(0);
      expect(env.livePrograms.size).toBe(0);
    }

    // (5) [R173-F #2] WebGLShader.createProgram() where createUniforms() triggers shader.destroy() MUST NOT throw TypeError in rebind(),
    // and direct rebind() on a destroyed shader is a safe no-op returning this
    {
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => ['uA'],
      });
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, gl: env.gl },
        'DestroyDuringCreateUniforms',
        'void main() {}',
        'void main() {}',
        [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
      );
      const origCreateUniforms = shader.createUniforms as () => unknown;
      let destroyOnRebuild = true;
      shader.createUniforms = function () {
        const res = origCreateUniforms.call(this);
        if (destroyOnRebuild) {
          destroyOnRebuild = false;
          (this.destroy as () => void)();
        }
        return res;
      };
      expect(() => (shader.createProgram as (v?: string, f?: string) => unknown)('void main() {}', 'void main() {}')).not.toThrow();
      expect(shader.renderer).toBeNull();
      expect(shader.program).toBeNull();
      expect(env.livePrograms.size).toBe(0);
      expect(env.liveUniforms.size).toBe(0);
      // Direct rebind() on destroyed shader returns shader cleanly without TypeError
      expect((shader.rebind as () => unknown)()).toBe(shader);
    }

    // (6) [R173-F #3 note] WebGLShader.createUniforms() uMainSampler[0] base-alias + intra-call overwrite (stale) + shared wrapper retention (skip)
    {
      let activeNames = ['uMainSampler[0]', 'uMainSampler', 'uDead'];
      const env = makeTrackedGpuEnv(realEventEmitter, {
        getActiveUniformNames: () => activeNames,
      });
      const sharedLoc = { id: 9999, name: 'uShared', webGLUniformLocation: Symbol('uni:uShared:9999') };
      const origCreateUni = env.renderer.createUniformLocation as (p: { id: number }, n: string) => unknown;
      env.renderer.createUniformLocation = (p: { id: number }, n: string) => {
        if (n === 'uShared') {
          if (!env.createdUniforms.includes(sharedLoc)) {
            env.createdUniforms.push(sharedLoc);
          }
          env.liveUniforms.add(sharedLoc);
          return sharedLoc;
        }
        return origCreateUni(p, n);
      };
      activeNames = ['uMainSampler[0]', 'uMainSampler', 'uShared', 'uDead'];
      const shader = new SlimWebGLShader(
        { renderer: env.renderer, gl: env.gl },
        'SamplerAliasShader',
        'void main() {}',
        'void main() {}',
        [{ name: 'inPosition', size: 2, type: realWebGLConst.FLOAT }],
      );
      // Pass 1: uMainSampler[0] creates [0] + base alias 'uMainSampler'; explicit 'uMainSampler' overwrites base alias -> 1 stale deleted immediately; 4 live survive
      expect(env.deletedUniforms).toHaveLength(1);
      expect(env.liveUniforms.size).toBe(4);
      expect((shader.hasUniform as (k: string) => boolean)('uMainSampler[0]')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uMainSampler')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uShared')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uDead')).toBe(true);

      // Pass 2: shrink to uMainSampler[0] + uShared -> uDead and old uMainSampler[0]/uMainSampler deleted, sharedLoc retained via skip Set (NOT deleted!)
      activeNames = ['uMainSampler[0]', 'uShared'];
      (shader.createUniforms as () => unknown)();
      expect(env.liveUniforms.has(sharedLoc)).toBe(true);
      expect(env.deletedUniforms.includes(sharedLoc)).toBe(false);
      expect(env.liveUniforms.size).toBe(3); // new uMainSampler[0], new uMainSampler alias, retained uShared
      expect((shader.hasUniform as (k: string) => boolean)('uDead')).toBe(false);
      expect((shader.hasUniform as (k: string) => boolean)('uMainSampler[0]')).toBe(true);
      expect((shader.hasUniform as (k: string) => boolean)('uMainSampler')).toBe(true);

      (shader.destroy as () => void)();
      expect(env.liveUniforms.size).toBe(0);
      expect(env.deletedUniforms.length).toBe(env.createdUniforms.length);
      expect(new Set(env.deletedUniforms).size).toBe(env.createdUniforms.length);
    }
  });
});

