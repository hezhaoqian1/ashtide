import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = resolve(process.cwd(), 'src');
const SIM_ROOT = resolve(SRC_ROOT, 'sim');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

const FORBIDDEN_PATTERNS: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
  { label: 'phaser import/reference', regex: /\bphaser\b/i },
  { label: 'window global', regex: /\bwindow\b/ },
  { label: 'document global', regex: /\bdocument\b/ },
  { label: 'Canvas API', regex: /\b(?:HTML|Offscreen)?Canvas(?:RenderingContext2D|Element)?\b/ },
  { label: 'Math.random', regex: /\bMath\s*\.\s*random\b/ },
  { label: 'Date.now', regex: /\bDate\s*\.\s*now\b/ },
  { label: 'performance.now', regex: /\bperformance\s*\.\s*now\b/ },
];

describe('src/sim architecture isolation', () => {
  it('contains TypeScript simulation modules and forbids browser/engine/nondeterministic APIs', () => {
    const files = collectTsFiles(SIM_ROOT);
    expect(files.length).toBeGreaterThanOrEqual(5);

    const violations: string[] = [];
    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      for (const pattern of FORBIDDEN_PATTERNS) {
        if (pattern.regex.test(source)) {
          violations.push(`${filePath}: matched forbidden ${pattern.label}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('uses tide/asher naming consistently without forbidden wave or zombie terminology in src/', () => {
    const files = collectTsFiles(SRC_ROOT);
    const forbiddenStandaloneOrZombie =
      /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
    const forbiddenCamelWave =
      /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
    const violations: string[] = [];
    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      if (forbiddenStandaloneOrZombie.test(source) || forbiddenCamelWave.test(source)) {
        violations.push(`${filePath}: contains forbidden wave/zombie terminology`);
      }
    }
    expect(violations).toEqual([]);
  });
});
