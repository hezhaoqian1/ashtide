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
      build?: {
        rolldownOptions?: {
          output?: {
            codeSplitting?: {
              groups?: Array<{ name: string; test: RegExp; priority: number }>;
            };
          };
        };
      };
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
      root?: string;
      server: { port: number; headers: Record<string, string> };
    };

    expect(prodConfig.define).toBeDefined();
    expect(prodConfig.define?.['typeof FEATURE_SOUND']).toBe('false');
    expect(prodConfig.define?.['typeof WEBGL_RENDERER']).toBe('true');
    expect(prodConfig.define?.['typeof CANVAS_RENDERER']).toBe('true');

    // [Audit-7f82b90 · P1] QA Vite config must not drift from production Phaser-slim defines/alias/optimizeDeps/build
    expect(qaConfig.root).toBe(projectRoot);
    expect(qaConfig.define).toEqual(prodConfig.define);
    expect(qaConfig.optimizeDeps?.rolldownOptions?.transform?.define).toEqual(prodConfig.define);
    expect(qaConfig.build).toEqual(prodConfig.build);

    const qaAlias = qaConfig.resolve?.alias;
    expect(Array.isArray(qaAlias)).toBe(true);
    const phaserAlias = qaAlias?.find(
      (entry) => entry.find instanceof RegExp && entry.find.source === '^phaser$',
    );
    expect(phaserAlias).toBeDefined();
    expect(phaserAlias?.replacement).toBe(expectedSlimEntry);

    // [Audit-1ae443d · P2] Custom worktree root sets BOTH Vite top-level root AND phaser-slim.ts alias
    const altRoot = resolve(projectRoot, 'alt-worktree-check');
    const altQa = createViteQaConfig('16810', altRoot) as unknown as typeof prodConfig & {
      root?: string;
    };
    expect(altQa.root).toBe(altRoot);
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

  it('[Audit-7f82b90 · P3 / Audit-1ae443d · P3 / Audit-a0879b4 · P3] strips block & trailing inline comments and verifies top-level GameConfig audio & PreFX/PostFX flags in src/main.ts', () => {
    const stripJsComments = (source: string): string => {
      let out = '';
      let inStr: string | null = null;
      for (let i = 0; i < source.length; i += 1) {
        const ch = source[i]!;
        const next = source[i + 1];
        if (inStr !== null) {
          out += ch;
          if (ch === '\\' && next !== undefined) {
            out += next;
            i += 1;
          } else if (ch === inStr) {
            inStr = null;
          }
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
          inStr = ch;
          out += ch;
          continue;
        }
        if (ch === '/' && next === '/') {
          while (i < source.length && source[i] !== '\n') {
            i += 1;
          }
          if (i < source.length) {
            out += '\n';
          }
          continue;
        }
        if (ch === '/' && next === '*') {
          i += 2;
          while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
            i += 1;
          }
          i += 1;
          out += ' ';
          continue;
        }
        out += ch;
      }
      return out;
    };

    const extractTopLevelEntries = (objectBody: string): string => {
      let out = '';
      let depth = 0;
      let inStr: string | null = null;
      for (let i = 0; i < objectBody.length; i += 1) {
        const ch = objectBody[i]!;
        if (inStr !== null) {
          if (ch === '\\' && i + 1 < objectBody.length) {
            i += 1;
          } else if (ch === inStr) {
            inStr = null;
          }
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
          inStr = ch;
          if (depth === 0) out += ' ';
          continue;
        }
        if (ch === '{' || ch === '[' || ch === '(') {
          depth += 1;
          continue;
        }
        if (ch === '}' || ch === ']' || ch === ')') {
          depth = Math.max(0, depth - 1);
          continue;
        }
        if (depth === 0) {
          out += ch;
        }
      }
      return out;
    };

    const extractTopLevelObjectBlock = (objectBody: string, propName: string): string | null => {
      let depth = 0;
      let inStr: string | null = null;
      const isIdentChar = (c: string | undefined): boolean =>
        c !== undefined && /[A-Za-z0-9_$]/.test(c);
      for (let i = 0; i < objectBody.length; i += 1) {
        const ch = objectBody[i]!;
        if (inStr !== null) {
          if (ch === '\\' && i + 1 < objectBody.length) {
            i += 1;
          } else if (ch === inStr) {
            inStr = null;
          }
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
          inStr = ch;
          continue;
        }
        if (depth === 0 && objectBody.startsWith(propName, i)) {
          const prev = i > 0 ? objectBody[i - 1] : undefined;
          const afterIdx = i + propName.length;
          const next = objectBody[afterIdx];
          if (!isIdentChar(prev) && !isIdentChar(next)) {
            let j = afterIdx;
            while (j < objectBody.length && /\s/.test(objectBody[j]!)) j += 1;
            if (objectBody[j] === ':') {
              j += 1;
              while (j < objectBody.length && /\s/.test(objectBody[j]!)) j += 1;
              if (objectBody[j] === '{') {
                const bodyStart = j + 1;
                let innerDepth = 1;
                let innerStr: string | null = null;
                for (let k = bodyStart; k < objectBody.length; k += 1) {
                  const kc = objectBody[k]!;
                  if (innerStr !== null) {
                    if (kc === '\\' && k + 1 < objectBody.length) {
                      k += 1;
                    } else if (kc === innerStr) {
                      innerStr = null;
                    }
                    continue;
                  }
                  if (kc === "'" || kc === '"' || kc === '`') {
                    innerStr = kc;
                    continue;
                  }
                  if (kc === '{') innerDepth += 1;
                  else if (kc === '}') {
                    innerDepth -= 1;
                    if (innerDepth === 0) {
                      return objectBody.slice(bodyStart, k);
                    }
                  }
                }
              }
            }
          }
        }
        if (ch === '{' || ch === '[' || ch === '(') {
          depth += 1;
        } else if (ch === '}' || ch === ']' || ch === ')') {
          depth = Math.max(0, depth - 1);
        }
      }
      return null;
    };

    const rawMainSource = readFileSync(resolve(process.cwd(), 'src/main.ts'), 'utf8');
    const strippedMainSource = stripJsComments(rawMainSource);
    const configBlockMatch =
      /(?:const\s+config\s*:\s*Phaser\.Types\.Core\.GameConfig\s*=\s*\{|export\s+function\s+createPhaserGameConfig[\s\S]*?:\s*Phaser\.Types\.Core\.GameConfig\s*\{\s*return\s*\{)([\s\S]*?)\n\s*\};/.exec(
        strippedMainSource,
      );
    expect(configBlockMatch).not.toBeNull();
    const configBody = configBlockMatch![1]!;
    const audioBlock = extractTopLevelObjectBlock(configBody, 'audio');
    expect(audioBlock).not.toBeNull();
    const topLevelAudioText = extractTopLevelEntries(audioBlock!);
    expect(topLevelAudioText).toMatch(/\bnoAudio\s*:\s*true\b/);
    expect(topLevelAudioText).toMatch(/\bdisableWebAudio\s*:\s*true\b/);
    // [Commit B3a / Audit-a0879b4 · P3] Verify disablePreFX/disablePostFX sit strictly at GameConfig top level (never nested inside render:{})
    const topLevelConfigText = extractTopLevelEntries(configBody);
    expect(topLevelConfigText).toMatch(/\bdisablePreFX\s*:\s*true\b/);
    expect(topLevelConfigText).toMatch(/\bdisablePostFX\s*:\s*true\b/);
    // [Audit-ba06fec · P2-4] Self-check stripper & extractors reject comments, token-gluing, string-literal spoofing, and nested audio blocks
    expect(stripJsComments('noAudio: false, // noAudio: true\n')).not.toMatch(/\bnoAudio\s*:\s*true\b/);
    expect(stripJsComments('disable/*x*/PreFX: true')).not.toMatch(/\bdisablePreFX\s*:\s*true\b/);
    expect(extractTopLevelEntries('render: { disablePreFX: true }, type: 0')).not.toMatch(
      /\bdisablePreFX\s*:\s*true\b/,
    );
    expect(
      extractTopLevelEntries("title: 'disablePreFX: true, disablePostFX: true', type: 0"),
    ).not.toMatch(/\bdisablePreFX\s*:\s*true\b/);
    expect(
      extractTopLevelObjectBlock('render: { audio: { noAudio: true, disableWebAudio: true } }, type: 0', 'audio'),
    ).toBeNull();
  });
});
