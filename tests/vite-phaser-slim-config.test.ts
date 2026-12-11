import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHASER_SLIM_ENTRY, createAshtideViteConfig } from '../vite.config.ts';

describe('Vite production Phaser-slim & GameConfig cold-boot configuration ([Audit-7f82b90 · P3])', () => {
  it('points root vite.config.ts phaser alias to main tools/release/phaser-slim.js and honors full-mode opt-out', () => {
    const projectRoot = resolve(process.cwd());
    expect(PHASER_SLIM_ENTRY).toBe(resolve(projectRoot, 'tools/release/phaser-slim.js'));

    const prodConfig = createAshtideViteConfig({ projectRoot, env: {} });
    expect(prodConfig.define?.['typeof FEATURE_SOUND']).toBe('false');
    expect(prodConfig.define?.['typeof WEBGL_RENDERER']).toBe('true');
    expect(prodConfig.define?.['typeof CANVAS_RENDERER']).toBe('true');

    const prodAliases = prodConfig.resolve?.alias;
    expect(Array.isArray(prodAliases)).toBe(true);
    const phaserAlias = (prodAliases as Array<{ find: RegExp | string; replacement: string }>).find(
      (entry) => entry.find instanceof RegExp && entry.find.source === '^phaser$',
    );
    expect(phaserAlias?.replacement).toBe(PHASER_SLIM_ENTRY);

    const fullConfig = createAshtideViteConfig({
      projectRoot,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    expect(fullConfig.resolve?.alias).toBeUndefined();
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
