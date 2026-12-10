import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import viteConfigDefault from '../vite.config.ts';
import { createViteQaConfig } from '../tools/playtest/vite-qa.config.ts';

describe('Vite QA & production Phaser-slim configuration parity ([Audit-7f82b90 · P1/P3])', () => {
  it('shares identical phaserFeatureDefines, /^phaser$/ -> src/phaser-slim.ts alias, and optimizeDeps between root vite.config.ts and tools/playtest/vite-qa.config.ts', () => {
    const projectRoot = resolve(process.cwd());
    const expectedSlimEntry = resolve(projectRoot, 'src/phaser-slim.ts');

    const prevVitest = process.env['VITEST'];
    delete process.env['VITEST'];
    let prodConfig: {
      define?: Record<string, string>;
      resolve?: { alias?: Array<{ find: RegExp | string; replacement: string }> };
      optimizeDeps?: { rolldownOptions?: { transform?: { define?: Record<string, string> } } };
    };
    try {
      const factory = viteConfigDefault as unknown as (env: {
        command: 'build' | 'serve';
        mode: string;
      }) => typeof prodConfig;
      prodConfig = factory({ command: 'build', mode: 'production' });
    } finally {
      if (prevVitest !== undefined) {
        process.env['VITEST'] = prevVitest;
      }
    }

    const qaConfig = createViteQaConfig('16810', projectRoot) as unknown as typeof prodConfig & {
      server: { port: number; headers: Record<string, string> };
    };

    expect(prodConfig.define).toBeDefined();
    expect(prodConfig.define?.['typeof FEATURE_SOUND']).toBe('false');
    expect(prodConfig.define?.['typeof WEBGL_RENDERER']).toBe('true');
    expect(prodConfig.define?.['typeof CANVAS_RENDERER']).toBe('true');

    // [Audit-7f82b90 · P1] QA Vite config must not drift from production Phaser-slim defines/alias/optimizeDeps
    expect(qaConfig.define).toEqual(prodConfig.define);
    expect(qaConfig.optimizeDeps?.rolldownOptions?.transform?.define).toEqual(prodConfig.define);

    const qaAlias = qaConfig.resolve?.alias;
    expect(Array.isArray(qaAlias)).toBe(true);
    const phaserAlias = qaAlias?.find(
      (entry) => entry.find instanceof RegExp && entry.find.source === '^phaser$',
    );
    expect(phaserAlias).toBeDefined();
    expect(phaserAlias?.replacement).toBe(expectedSlimEntry);

    // Custom worktree root resolves phaser-slim.ts under that exact worktree root
    const altRoot = resolve(projectRoot, 'alt-worktree-check');
    const altQa = createViteQaConfig('16810', altRoot) as unknown as typeof prodConfig;
    const altAlias = altQa.resolve?.alias?.find(
      (entry) => entry.find instanceof RegExp && entry.find.source === '^phaser$',
    );
    expect(altAlias?.replacement).toBe(resolve(altRoot, 'src/phaser-slim.ts'));
  });

  it('keeps Vitest mode isolated from the browser-only phaser-slim alias', () => {
    const factory = viteConfigDefault as unknown as (env: {
      command: 'build' | 'serve';
      mode: string;
    }) => { define?: Record<string, string>; resolve?: { alias?: unknown } };
    const testConfig = factory({ command: 'serve', mode: 'test' });
    expect(testConfig.define).toBeUndefined();
    expect(testConfig.resolve).toBeUndefined();
  });

  it('[Audit-7f82b90 · P3] sets both noAudio: true and disableWebAudio: true in src/main.ts so Phaser DebugHeader reports No Audio', () => {
    const mainSource = readFileSync(resolve(process.cwd(), 'src/main.ts'), 'utf8');
    const audioBlockMatch = /audio\s*:\s*\{([\s\S]*?)\}/.exec(mainSource);
    expect(audioBlockMatch).not.toBeNull();
    const audioBlock = audioBlockMatch![1]!;
    expect(audioBlock).toMatch(/\bnoAudio\s*:\s*true\b/);
    expect(audioBlock).toMatch(/\bdisableWebAudio\s*:\s*true\b/);
  });
});
