import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  EXPANSION_UPGRADE_CARDS,
  getCardVisualMeta,
} from '../src/data/cardsExpansion.ts';
import {
  ASHLING_DEBUT_BACKDROP_HEX,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_PLATE_HEIGHT,
  AshlingDebutBannerController,
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  drawAshlingDebutBannerPlate,
  type AccessibilitySettings,
  type AshlingDebutGraphicsLike,
} from '../src/render/index.ts';
import { TURRET_X, WORLD_HEIGHT, WORLD_WIDTH, type Asher, type SimState } from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser Scene Mock with Real CJK Wrapping Metrics
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockRecordingGraphics } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
    public removeAllListeners(): this {
      this.map.clear();
      return this;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class MockRecordingGraphics implements AshlingDebutGraphicsLike {
    public depth = 0;
    public visible = true;
    public readonly rects: RecordedRect[] = [];
    public strokePathCalls = 0;
    public nonFiniteArgs = 0;
    private fillColor = 0xffffff;
    private fillAlpha = 1;

    public clear(): this {
      this.rects.length = 0;
      this.strokePathCalls = 0;
      this.nonFiniteArgs = 0;
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
        this.nonFiniteArgs += 1;
      }
      this.fillColor = color >>> 0;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
        this.nonFiniteArgs += 1;
      }
      this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 80;
    public height = 18;
    public fontSizePx = 14;
    public lineSpacing = 0;
    public cjkWidthScale = 1;
    public cjkLineHeightRatio = 1.32;
    public setTextCalls = 0;
    public measureTextCalls = 0;
    public updateTextCalls = 0;
    public lastWrappedText = '';
    public readonly context: {
      measureText: (s: string) => { width: number };
    };
    public readonly style: {
      color: string;
      wordWrap?: {
        readonly width?: number;
        readonly callback?: (text: string, textObj: unknown) => string;
      };
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style?: {
        color?: string;
        fontSize?: string;
        lineSpacing?: number;
        wordWrap?: {
          readonly width?: number;
          readonly callback?: (text: string, textObj: unknown) => string;
        };
      },
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = {
        color: style?.color ?? '#ffffff',
        wordWrap: style?.wordWrap,
      };
      if (style?.fontSize) {
        const parsed = Number.parseFloat(style.fontSize);
        if (Number.isFinite(parsed)) {
          this.fontSizePx = parsed;
        }
      }
      if (typeof style?.lineSpacing === 'number') {
        this.lineSpacing = style.lineSpacing;
      }
      this.context = {
        measureText: (s: string) => {
          this.measureTextCalls += 1;
          let w = 0;
          for (const ch of s) {
            const code = ch.codePointAt(0) ?? 0;
            w +=
              code > 0xff
                ? this.fontSizePx * this.cjkWidthScale
                : code === 32
                  ? this.fontSizePx * 0.34
                  : this.fontSizePx * 0.6;
          }
          return { width: w };
        },
      };
      this.recomputeMetrics();
    }

    private recomputeMetrics(): void {
      this.updateTextCalls += 1;
      if (this.text.length === 0) {
        this.lastWrappedText = '';
        this.height = 0;
        return;
      }
      const wrapped = this.style.wordWrap?.callback
        ? this.style.wordWrap.callback(this.text, this)
        : this.text;
      this.lastWrappedText = wrapped;
      const lines = wrapped.split('\n');
      const lineCount = Math.max(1, lines.length);
      this.height =
        lineCount * (this.fontSizePx * this.cjkLineHeightRatio) +
        Math.max(0, lineCount - 1) * this.lineSpacing;
    }

    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setText(t: string): this {
      this.setTextCalls += 1;
      this.text = t;
      this.recomputeMetrics();
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(size: number | string): this {
      const parsed = typeof size === 'number' ? size : Number.parseFloat(size);
      if (Number.isFinite(parsed)) {
        this.fontSizePx = parsed;
        this.recomputeMetrics();
      }
      return this;
    }
    public setLineSpacing(v: number): this {
      this.lineSpacing = v;
      this.recomputeMetrics();
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(st: Record<string, unknown>): this {
      Object.assign(this.style, st);
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setAlign(): this {
      return this;
    }
    public setInteractive(): this {
      return this;
    }
    public disableInteractive(): this {
      return this;
    }
    public on(): this {
      return this;
    }
    public off(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubSimpleObj {
    public visible = true;
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setSize(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public setInteractive(): this {
      return this;
    }
    public disableInteractive(): this {
      return this;
    }
    public on(): this {
      return this;
    }
    public off(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on() {},
      off() {},
      refresh() {},
    };
    public readonly cameras = {
      main: {
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        scrollX: 0,
        scrollY: 0,
        setViewport() {},
        setOrigin() {},
        setScroll() {},
        setBackgroundColor() {},
        setZoom() {},
        setRotation() {},
      },
    };
    public readonly time = { now: 0 };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove() {} };
    public readonly game = {
      renderer: null,
      loop: { actualFps: 60 },
      events: new Emitter(),
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
      },
    };
    public readonly input = Object.assign(new Emitter(), {
      keyboard: Object.assign(new Emitter(), {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
        createCursorKeys: () => ({}),
      }),
      activePointer: {
        x: TURRET_X,
        y: 360,
        worldX: TURRET_X,
        worldY: 360,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
        pointerType: 'mouse',
      },
      mouse: { disableContextMenu() {} },
      setDefaultCursor() {},
      addPointer() {},
    });
    public readonly add = {
      graphics: () => new MockRecordingGraphics(),
      text: (
        x: number,
        y: number,
        text: string,
        style?: {
          color?: string;
          fontSize?: string;
          lineSpacing?: number;
          wordWrap?: {
            readonly width?: number;
            readonly callback?: (text: string, textObj: unknown) => string;
          };
        },
      ) => new StubText(x, y, text, style),
      image: () => new StubSimpleObj(),
      zone: () => new StubSimpleObj(),
    };
    public readonly make = {
      graphics: () => new MockRecordingGraphics(),
    };
  }

  return { MockSceneBase, MockRecordingGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { PAUSE: 'pause', SLEEP: 'sleep', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden', PAUSE: 'pause', RESUME: 'resume', VISIBLE: 'visible' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          SPACE: 32,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
          P: 80,
        },
      },
    },
  },
}));

import * as ashtideSceneModule from '../src/game/AshtideScene.ts';
import { AshtideScene } from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Shared Helpers & All 60 Canonical Cards
// ---------------------------------------------------------------------------

const ALL_60_CARDS = [
  ...UPGRADE_CARDS,
  ...EXPANSION_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
] as const;

const UPGRADE_DETAIL_WRAP_W = 444 - 28; // 416
const UPGRADE_SUMMARY_WRAP_W = 444 - 34; // 410
const PROHIBITED_LINE_START_RE = /^[，。、；：！？）》】」%°…]/;

function countVisibleCodePoints(str: string): number {
  let count = 0;
  for (const ch of str) {
    if (ch !== ' ' && ch !== '\t') {
      count += 1;
    }
  }
  return count;
}

function hasLoneSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function makeMetricMeasurer(
  fontSizePx: number,
  cjkWidthScale = 1,
  asciiScale = 0.6,
  middotScale: number | null = null,
): (segment: string) => number {
  return (segment: string) => {
    let w = 0;
    for (const ch of segment) {
      const code = ch.codePointAt(0) ?? 0;
      if (code === 0x00b7 && middotScale !== null) {
        w += fontSizePx * middotScale;
      } else if (code > 0xff) {
        w += fontSizePx * cjkWidthScale;
      } else if (code === 32) {
        w += fontSizePx * 0.34;
      } else {
        w += fontSizePx * asciiScale;
      }
    }
    return w;
  };
}

/** Reference greedy-only CJK wrap (to prove orphan rebalancing NEVER increases line count). */
function greedyWrapLineCount(text: string, maxWidth: number, measure: (s: string) => number): number {
  const noStart = /^[，。、；：！？）》】」%°]$/;
  const noEnd = /^[（《【「]$/;
  const tokenRe = /[A-Za-z0-9+\-.%°]+| |./gu;
  const paragraphs = text.split(/\r\n|\r|\n/);
  let totalLines = 0;
  for (const rawP of paragraphs) {
    const p = rawP.replace(/ +/g, ' ').trim();
    if (p.length === 0) {
      totalLines += 1;
      continue;
    }
    const rawTokens = p.match(tokenRe) ?? [p];
    const tokens: string[] = [];
    for (let i = 0; i < rawTokens.length; i += 1) {
      const tok = rawTokens[i]!;
      if (noStart.test(tok) && tokens.length > 0 && tokens[tokens.length - 1] !== ' ') {
        tokens[tokens.length - 1] += tok;
      } else if (noEnd.test(tok) && i + 1 < rawTokens.length) {
        let glued = tok;
        while (i + 1 < rawTokens.length && noEnd.test(rawTokens[i + 1]!)) {
          i += 1;
          glued += rawTokens[i]!;
        }
        if (i + 1 < rawTokens.length) {
          i += 1;
          glued += rawTokens[i]!;
        }
        tokens.push(glued);
      } else {
        tokens.push(tok);
      }
    }
    let lines = 0;
    let cur = '';
    for (const tok of tokens) {
      if (cur.length === 0 && tok === ' ') {
        continue;
      }
      const cand = cur + tok;
      const w = cur.length === 0 ? 0 : measure(cand);
      if (cur.length === 0 || (Number.isFinite(w) && w <= maxWidth)) {
        cur = cand;
      } else {
        lines += 1;
        cur = tok === ' ' ? '' : tok;
      }
    }
    if (cur.trimEnd().length > 0) {
      lines += 1;
    }
    totalLines += Math.max(1, lines);
  }
  return totalLines;
}

interface DetailBodyStub {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  height: number;
  fontSizePx: number;
  lineSpacing: number;
  cjkWidthScale: number;
  cjkLineHeightRatio: number;
  setTextCalls: number;
  measureTextCalls: number;
  updateTextCalls: number;
  lastWrappedText: string;
  style: {
    color: string;
    wordWrap?: {
      readonly width?: number;
      readonly callback?: (text: string, textObj: unknown) => string;
    };
  };
}

interface SceneProbe {
  create(): void;
  update(time: number, delta: number): void;
  events: { emit(event: string): void };
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  bannerTimerMs: number;
  pointerDownRight: boolean;
  upgradeInputLockMs: number;
  upgradeDetailAppliedText: string;
  upgradeDetailTitle: { text: string; visible: boolean; y: number };
  upgradeDetailBody: DetailBodyStub;
  aimX: number;
  aimY: number;
  hudGfx: InstanceType<typeof MockRecordingGraphics>;
  damageNumberPool: DamageNumberPool;
  ashlingDebutBanner: AshlingDebutBannerController;
  ashlingDebutTitleLabel: { width: number; text: string; visible: boolean; alpha: number };
  ashlingDebutCueLabel: { width: number; text: string; visible: boolean; alpha: number };
  debutBannerBackdropDuck: number;
  renderInterp: { snap(sim: SimState): void };
  getUpgradeCardLayout(choiceCount: number): {
    readonly compact: boolean;
    readonly cardH: number;
    readonly startY: number;
    readonly gap: number;
  };
  renderOverlays(): void;
  syncDamageNumberNonBossFlippedBars(renderAlpha?: number): void;
  syncDamageNumberNonBossBodyAvoidance(renderAlpha: number): void;
  updateAshlingDebutBackdropDuck(rawDtMs: number, renderAlpha: number): void;
  drawAshlingDebutBanner(g: InstanceType<typeof MockRecordingGraphics>): void;
}

const mountedScenes: SceneProbe[] = [];

function mountScene(): SceneProbe {
  const scene = new AshtideScene();
  scene.getMetaStore().resetForTesting({
    onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
  });
  scene.create();
  const s = scene as unknown as SceneProbe;
  s.bannerTimerMs = 0;
  s.armoryOpen = false;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  mountedScenes.push(s);
  return s;
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    mountedScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Suite 1: Pure CJK Orphan-Aware Wrapper & Exact 09:16 Live Repro
// ---------------------------------------------------------------------------

describe('[R129 · Commit #87] Upgrade Detail Panel CJK Orphan-Wrap Prevention across all 60 cards', () => {
  it('1. exports wrapCjkTextPreventingOrphans, eliminates live 09:16 远界惯性 single-char orphan 坞, and handles edge cases fail-closed', () => {
    type OrphanWrapFn = (
      text: string,
      maxWidth: number,
      measureWidth: (segment: string) => number,
    ) => string;
    const mod = ashtideSceneModule as { readonly wrapCjkTextPreventingOrphans?: OrphanWrapFn };
    expect(mod.wrapCjkTextPreventingOrphans, 'wrapCjkTextPreventingOrphans must be exported').toBeTypeOf(
      'function',
    );
    const wrap = mod.wrapCjkTextPreventingOrphans!;

    const measure125 = makeMetricMeasurer(12.5, 1, 0.6);

    // 1A. Live 09:16 16783 repro — canonical ballistics-sniper-horizon (远界惯性) detailSummary
    const sniperMeta = getCardVisualMeta('ballistics-sniper-horizon');
    expect(sniperMeta).toBeDefined();
    const sniperWrapped = wrap(sniperMeta!.detailSummary, UPGRADE_DETAIL_WRAP_W, measure125);
    const sniperLines = sniperWrapped.split('\n');
    expect(sniperLines).toHaveLength(2);
    expect(sniperLines[1]).toBe('互斥焊修机蜂坞');
    expect(countVisibleCodePoints(sniperLines[1]!)).toBeGreaterThanOrEqual(3);
    expect(sniperLines[1]).not.toBe('坞');
    for (const line of sniperLines) {
      expect(measure125(line)).toBeLessThanOrEqual(UPGRADE_DETAIL_WRAP_W + 1e-6);
    }
    expect(sniperWrapped.replace(/[\n\s]+/g, '')).toBe(sniperMeta!.detailSummary.replace(/\s+/g, ''));

    // 1B. Comma-delimited live repro variant: stripping \n returns the exact original string!
    const commaRepro = '远距命中：伤 116%、暴击 +14%，近身命中：伤降至 76%，互斥焊修机蜂坞';
    const commaWrapped = wrap(commaRepro, UPGRADE_DETAIL_WRAP_W, measure125);
    const commaLines = commaWrapped.split('\n');
    expect(commaLines).toEqual([
      '远距命中：伤 116%、暴击 +14%，近身命中：伤降至 76%，',
      '互斥焊修机蜂坞',
    ]);
    expect(commaWrapped.replace(/\n/g, '')).toBe(commaRepro);

    // 1C. Unbroken 34-char CJK string with ZERO punctuation (greedy would be 33+1):
    //     mechanical fallback pulls cleanly to 31+3, exact lossless, same line count!
    const unbroken34 = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥末字';
    const unbrokenWrapped = wrap(unbroken34, UPGRADE_DETAIL_WRAP_W, measure125);
    const unbrokenLines = unbrokenWrapped.split('\n');
    expect(unbrokenLines).toHaveLength(2);
    expect(countVisibleCodePoints(unbrokenLines[1]!)).toBeGreaterThanOrEqual(3);
    expect(unbrokenWrapped.replace(/\n/g, '')).toBe(unbroken34);
    for (const line of unbrokenLines) {
      expect(measure125(line)).toBeLessThanOrEqual(UPGRADE_DETAIL_WRAP_W + 1e-6);
    }

    // 1D. Single trailing punctuation / bracket / ellipsis is never stranded alone on the final line
    const punctCases = [
      '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥末。',
      '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌（末）',
      '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥末…',
    ];
    for (const sample of punctCases) {
      const wrapped = wrap(sample, UPGRADE_DETAIL_WRAP_W, measure125);
      const lines = wrapped.split('\n');
      expect(lines.length).toBeGreaterThanOrEqual(2);
      const last = lines[lines.length - 1]!;
      expect(countVisibleCodePoints(last), `sample=${sample} last=${last}`).toBeGreaterThanOrEqual(3);
      expect(PROHIBITED_LINE_START_RE.test(last)).toBe(false);
      expect(wrapped.replace(/\n/g, '')).toBe(sample);
    }

    // 1E. Narrow ASCII orphan (< 24px, e.g. '+5%') pulls preceding clause/word cleanly
    const narrowAscii = '远距命中触发双倍增伤并附带额外击退效果且降低产热同时附加暴击 +5%';
    const narrowWrapped = wrap(narrowAscii, 380, measure125);
    const narrowLines = narrowWrapped.split('\n');
    expect(narrowLines).toHaveLength(2);
    expect(measure125(narrowLines[1]!)).toBeGreaterThanOrEqual(24);
    expect(measure125(narrowLines[0]!)).toBeLessThanOrEqual(380 + 1e-6);
    expect(measure125(narrowLines[1]!)).toBeLessThanOrEqual(380 + 1e-6);
    expect(narrowWrapped.replace(/[\n\s]+/g, '')).toBe(narrowAscii.replace(/\s+/g, ''));

    // 1F. Surrogate pairs / emoji near orphan break stay 100% intact
    const emojiOrphan = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌🔥末';
    const emojiWrapped = wrap(emojiOrphan, UPGRADE_DETAIL_WRAP_W, measure125);
    for (const line of emojiWrapped.split('\n')) {
      expect(hasLoneSurrogate(line)).toBe(false);
      expect(measure125(line)).toBeLessThanOrEqual(UPGRADE_DETAIL_WRAP_W + 1e-6);
    }
    expect(emojiWrapped.replace(/\n/g, '')).toBe(emojiOrphan);

    // 1G. Narrow-box invariants: preserves Commit A2 '甲乙🔥，丙'@27px, balances 3+1->2+2@30px, refuses 2+1->1+2@20px
    const m9 = makeMetricMeasurer(9, 1, 0.6);
    expect(wrap('甲乙🔥，丙', 27, m9).split('\n')).toEqual(['甲乙', '🔥，丙']);
    const m10 = makeMetricMeasurer(10, 1, 0.6);
    expect(wrap('甲乙丙丁', 30, m10).split('\n')).toEqual(['甲乙', '丙丁']);
    expect(wrap('甲乙丙', 20, m10).split('\n')).toEqual(['甲乙', '丙']);

    // 1H. Empty / whitespace / short / multi-paragraph / non-string / invalid maxWidth fail closed cleanly
    expect(wrap('', UPGRADE_DETAIL_WRAP_W, measure125)).toBe('');
    expect(wrap('   ', UPGRADE_DETAIL_WRAP_W, measure125)).toBe('');
    expect(wrap('坞', UPGRADE_DETAIL_WRAP_W, measure125)).toBe('坞');
    expect(wrap('短句测试', UPGRADE_DETAIL_WRAP_W, measure125)).toBe('短句测试');
    expect(wrap('第一段\r\n\r\n第二段', UPGRADE_DETAIL_WRAP_W, measure125)).toBe('第一段\n\n第二段');
    expect(wrap(null as unknown as string, UPGRADE_DETAIL_WRAP_W, measure125)).toBe('');
    expect(wrap(undefined as unknown as string, UPGRADE_DETAIL_WRAP_W, measure125)).toBe('');
    expect(wrap(42 as unknown as string, UPGRADE_DETAIL_WRAP_W, measure125)).toBe('');
    expect(wrap('远界惯性', 0, measure125)).toBe('远界惯性');
    expect(wrap('远界惯性', Number.NaN, measure125)).toBe('远界惯性');
    expect(wrap('远界惯性', -100, measure125)).toBe('远界惯性');
    expect(wrap('远界惯性', UPGRADE_DETAIL_WRAP_W, () => Number.NaN)).toBe('远界惯性');

    // 1I. R2 Regression: Space-preceded CJK_NO_LINE_START punctuation is NEVER pushed to start of final line
    const mMono10 = (seg: string): number => seg.length * 10;
    const spacePunctList = ['，', '。', '、', '；', '：', '！', '？', '）', '》', '】', '」', '%', '°', '…'] as const;
    for (const p of spacePunctList) {
      const sample = `甲乙丙丁戊己庚辛 ${p}壬癸`;
      const wrapped = wrap(sample, 110, mMono10);
      const lines = wrapped.split('\n');
      expect(lines.length, `p=${p} wrapped=${wrapped}`).toBe(2);
      expect(PROHIBITED_LINE_START_RE.test(lines[1]!), `p=${p} last=${lines[1]}`).toBe(false);
    }

    // 1J. R2 Regression: Non-monotonic measureWidth NEVER overflows maxWidth on the penultimate line across all 3 passes
    const nonMonoCases: ReadonlyArray<{
      readonly label: string;
      readonly sample: string;
      readonly measure: (seg: string) => number;
    }> = [
      {
        label: 'Pass 1 semantic boundary',
        sample: 'OVERFLOWINGWORD，丙丁',
        measure: (seg) => {
          if (seg === 'OVERFLOWINGWORD，丙丁') return 60;
          if (seg === 'OVERFLOWINGWORD，') return 55;
          if (seg === 'OVERFLOWINGWORD，丙') return 38;
          return seg.length * 10;
        },
      },
      {
        label: 'Pass 2 whitespace boundary',
        sample: 'OVERFLOWINGWORD 丙丁戊',
        measure: (seg) => {
          if (seg === 'OVERFLOWINGWORD 丙丁戊') return 60;
          if (seg === 'OVERFLOWINGWORD') return 55;
          if (seg === 'OVERFLOWINGWORD ') return 38;
          if (seg === 'OVERFLOWINGWORD 丙') return 38;
          if (seg === 'OVERFLOWINGWORD 丙丁') return 39;
          return seg.length * 10;
        },
      },
      {
        label: 'Pass 3 mechanical pull',
        sample: 'OVERFLOWINGWORD甲乙',
        measure: (seg) => {
          if (seg === 'OVERFLOWINGWORD甲乙') return 60;
          if (seg === 'OVERFLOWINGWORD') return 50;
          if (seg === 'OVERFLOWINGWORD甲') return 38;
          return seg.length * 10;
        },
      },
    ];
    for (const tc of nonMonoCases) {
      const wrapped = wrap(tc.sample, 40, tc.measure);
      const lines = wrapped.split('\n');
      expect(lines.length).toBe(2);
      expect(tc.measure(lines[0]!), `${tc.label} line0=${lines[0]}`).toBeLessThanOrEqual(40);
      expect(tc.measure(lines[1]!), `${tc.label} line1=${lines[1]}`).toBeLessThanOrEqual(40);
    }

    // 1K. R2 Regression: Huge strings & repeated forbidden-start tokens stay strictly linear-time (< 100ms)
    const hugeWide = '甲'.repeat(100_000);
    const tWideStart = performance.now();
    const hugeWideOut = wrap(hugeWide, 1e9, (seg) => seg.length * 10);
    const tWideMs = performance.now() - tWideStart;
    expect(hugeWideOut.length).toBe(100_000);
    expect(tWideMs).toBeLessThan(100);

    const manySlashes = `${'/'.repeat(5_000)}甲`;
    const tSlashStart = performance.now();
    const manySlashesOut = wrap(manySlashes, 5_000, (seg) => seg.length);
    const tSlashMs = performance.now() - tSlashStart;
    expect(manySlashesOut.split('\n')).toHaveLength(2);
    expect(tSlashMs).toBeLessThan(100);
  });

  it('2. proves 0 CJK orphans, 0 right-edge overflows, 0 line-count inflation, and 100% lossless text across ALL 60 canonical cards and metric profiles', () => {
    const uniqueCardIds = [...new Set(ALL_60_CARDS.map((c) => c.id))];
    expect(uniqueCardIds).toHaveLength(60);

    type OrphanWrapFn = (
      text: string,
      maxWidth: number,
      measureWidth: (segment: string) => number,
    ) => string;
    const wrap = (ashtideSceneModule as { readonly wrapCjkTextPreventingOrphans?: OrphanWrapFn })
      .wrapCjkTextPreventingOrphans!;
    expect(wrap).toBeTypeOf('function');

    const metricProfiles: ReadonlyArray<{
      readonly label: string;
      readonly fs: number;
      readonly cjkScale: number;
      readonly asciiScale: number;
      readonly middotScale: number | null;
    }> = [
      { label: '12.5px std (1.00)', fs: 12.5, cjkScale: 1.0, asciiScale: 0.6, middotScale: null },
      { label: '12.5px YaHei (0.55/0.35·)', fs: 12.5, cjkScale: 1.0, asciiScale: 0.55, middotScale: 0.35 },
      { label: '12.5px YaHei2 (0.58/0.50·)', fs: 12.5, cjkScale: 1.0, asciiScale: 0.58, middotScale: 0.5 },
      { label: '12.5px tight (0.90)', fs: 12.5, cjkScale: 0.9, asciiScale: 0.6, middotScale: null },
      { label: '12.5px slight (0.98)', fs: 12.5, cjkScale: 0.98, asciiScale: 0.6, middotScale: null },
      { label: '12.5px wide (1.08)', fs: 12.5, cjkScale: 1.08, asciiScale: 0.6, middotScale: null },
      { label: '12.5px wide (1.12)', fs: 12.5, cjkScale: 1.12, asciiScale: 0.6, middotScale: null },
      { label: '12.5px wide (1.15)', fs: 12.5, cjkScale: 1.15, asciiScale: 0.6, middotScale: null },
      { label: '12.5px wide (1.16)', fs: 12.5, cjkScale: 1.16, asciiScale: 0.6, middotScale: null },
      { label: '11px compact (1.00)', fs: 11, cjkScale: 1.0, asciiScale: 0.6, middotScale: null },
      { label: '11px compact tight (0.92)', fs: 11, cjkScale: 0.92, asciiScale: 0.6, middotScale: null },
      { label: '11px compact wide (1.15)', fs: 11, cjkScale: 1.15, asciiScale: 0.6, middotScale: null },
      { label: '10px floor (1.00)', fs: 10, cjkScale: 1.0, asciiScale: 0.6, middotScale: null },
      { label: '9px floor (1.00)', fs: 9, cjkScale: 1.0, asciiScale: 0.6, middotScale: null },
    ];

    for (const profile of metricProfiles) {
      const measure = makeMetricMeasurer(
        profile.fs,
        profile.cjkScale,
        profile.asciiScale,
        profile.middotScale,
      );
      for (const cardId of uniqueCardIds) {
        const meta = getCardVisualMeta(cardId);
        expect(meta, `${cardId} visual meta exists`).toBeDefined();
        const detail = meta!.detailSummary;
        expect(detail.length, `${cardId} detailSummary non-empty`).toBeGreaterThan(8);

        const wrapped = wrap(detail, UPGRADE_DETAIL_WRAP_W, measure);
        const lines = wrapped.split('\n');
        const greedyLines = greedyWrapLineCount(detail, UPGRADE_DETAIL_WRAP_W, measure);

        // Never inflate total line count above greedy baseline (protects bottom-border fit!)
        expect(
          lines.length,
          `${profile.label} ${cardId}: line count ${lines.length} <= greedy ${greedyLines}`,
        ).toBeLessThanOrEqual(greedyLines);

        // 100% lossless non-whitespace preservation & zero surrogate tearing
        expect(
          wrapped.replace(/[\n\s]+/g, ''),
          `${profile.label} ${cardId}: 100% lossless text`,
        ).toBe(detail.replace(/\s+/g, ''));

        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i]!;
          expect(hasLoneSurrogate(line), `${profile.label} ${cardId} line ${i}: no lone surrogate`).toBe(
            false,
          );
          expect(
            measure(line),
            `${profile.label} ${cardId} line ${i} "${line}" <= ${UPGRADE_DETAIL_WRAP_W}px`,
          ).toBeLessThanOrEqual(UPGRADE_DETAIL_WRAP_W + 1e-6);
        }

        // Multi-line detail panels must NEVER strand a <= 2-char orphan on the final line!
        if (lines.length >= 2) {
          const lastLine = lines[lines.length - 1]!;
          expect(
            countVisibleCodePoints(lastLine),
            `${profile.label} ${cardId}: final line "${lastLine}" must have >= 3 visible chars (0 orphans)`,
          ).toBeGreaterThanOrEqual(3);
          expect(
            PROHIBITED_LINE_START_RE.test(lastLine),
            `${profile.label} ${cardId}: final line "${lastLine}" must not start with closing/separator punct`,
          ).toBe(false);
        }
      }
    }

    // Also verify all 60 card face cardSummary strings stay <= 2 lines with 0 orphans
    for (const [fs, wrapW] of [
      [14, UPGRADE_SUMMARY_WRAP_W],
      [13, UPGRADE_SUMMARY_WRAP_W],
    ] as const) {
      const m = makeMetricMeasurer(fs, 1, 0.6);
      for (const cardId of uniqueCardIds) {
        const summary = getCardVisualMeta(cardId)!.cardSummary;
        const wrapped = wrap(summary, wrapW, m);
        const lines = wrapped.split('\n');
        expect(lines.length, `cardSummary ${cardId} @${fs}px <= 2 lines`).toBeLessThanOrEqual(2);
        for (const l of lines) {
          expect(m(l)).toBeLessThanOrEqual(wrapW + 1e-6);
        }
        if (lines.length >= 2) {
          expect(
            countVisibleCodePoints(lines[lines.length - 1]!),
            `cardSummary ${cardId} @${fs}px final line "${lines[lines.length - 1]}" >= 3 chars`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('3. AshtideScene Upgrade Picker renders ALL 60 canonical cards in 3-card & 4-card layouts with 0 CJK orphans, 0 right/bottom overflows, verbatim un-mutated detailSummary, and 0 warm-cache measureText churn', () => {
    const s = mountScene();
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.upgradeInputLockMs = 0;

    const makeChoice = (id: string, name: string, summary: string) => ({
      id,
      name,
      category: '规则改写',
      summary,
      kind: 'rule_card' as const,
    });

    for (const modeCount of [3, 4] as const) {
      const layout = s.getUpgradeCardLayout(modeCount);
      const panelY = layout.compact ? 815 : 754;
      const panelH = layout.compact ? 87 : 118;
      const bottomPad = layout.compact ? 5 : 6;
      const maxBottomY = panelY + panelH - bottomPad;

      for (let base = 0; base < ALL_60_CARDS.length; base += modeCount) {
        const batch = Array.from({ length: modeCount }, (_, idx) => {
          const c = ALL_60_CARDS[(base + idx) % ALL_60_CARDS.length]!;
          return makeChoice(c.id, c.name, c.ruleHook.ruleChangeSummary);
        });
        s.sim.upgradeChoices = batch;

        for (let slotIdx = 0; slotIdx < modeCount; slotIdx += 1) {
          const choice = batch[slotIdx]!;
          const meta = getCardVisualMeta(choice.id)!;
          const cardY = layout.startY + slotIdx * (layout.cardH + layout.gap);

          s.upgradeDetailAppliedText = '';
          s.aimX = 270;
          s.aimY = cardY + layout.cardH * 0.5;
          s.renderOverlays();

          expect(s.upgradeDetailTitle.visible, `mode=${modeCount} ${choice.id} title visible`).toBe(true);
          expect(s.upgradeDetailBody.visible, `mode=${modeCount} ${choice.id} body visible`).toBe(true);
          // Verbatim un-mutated card string on Text object (0 truncation, 0 card mutation)
          expect(s.upgradeDetailBody.text, `mode=${modeCount} ${choice.id} exact text`).toBe(
            meta.detailSummary,
          );
          // Fits strictly inside bottom panel border
          expect(
            s.upgradeDetailBody.y + s.upgradeDetailBody.height,
            `mode=${modeCount} ${choice.id} bottom fit <= ${maxBottomY}`,
          ).toBeLessThanOrEqual(maxBottomY + 1e-4);

          const wrapped = s.upgradeDetailBody.lastWrappedText;
          const lines = wrapped.split('\n');
          const m = makeMetricMeasurer(s.upgradeDetailBody.fontSizePx, s.upgradeDetailBody.cjkWidthScale, 0.6);

          // 0 right-border overflow on every line
          for (const line of lines) {
            expect(
              m(line),
              `mode=${modeCount} ${choice.id} line "${line}" <= ${UPGRADE_DETAIL_WRAP_W}`,
            ).toBeLessThanOrEqual(UPGRADE_DETAIL_WRAP_W + 1e-6);
          }

          // 0 single-char (or <= 2-char) CJK orphans on multi-line wraps
          if (lines.length >= 2) {
            const lastLine = lines[lines.length - 1]!;
            expect(
              countVisibleCodePoints(lastLine),
              `mode=${modeCount} ${choice.id} final line "${lastLine}" has >= 3 visible chars`,
            ).toBeGreaterThanOrEqual(3);
          }

          // Specific 09:16 live repro check on 远界惯性 in 3-card standard mode
          if (modeCount === 3 && choice.id === 'ballistics-sniper-horizon') {
            expect(lines).toHaveLength(2);
            expect(lines[1]).toBe('互斥焊修机蜂坞');
          }
        }
      }
    }

    // Zero 60Hz churn on steady frame & 0 measureText on warm hover cache hit
    const sniper = ALL_60_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    const second = ALL_60_CARDS[0]!;
    const third = ALL_60_CARDS[1]!;
    s.sim.upgradeChoices = [
      makeChoice(sniper.id, sniper.name, sniper.ruleHook.ruleChangeSummary),
      makeChoice(second.id, second.name, second.ruleHook.ruleChangeSummary),
      makeChoice(third.id, third.name, third.ruleHook.ruleChangeSummary),
    ];
    const stdLayout = s.getUpgradeCardLayout(3);
    s.aimX = 270;
    s.aimY = stdLayout.startY + stdLayout.cardH * 0.5;
    s.renderOverlays();

    const steadySetTextBefore = s.upgradeDetailBody.setTextCalls;
    const steadyMeasureBefore = s.upgradeDetailBody.measureTextCalls;
    s.renderOverlays();
    expect(s.upgradeDetailBody.setTextCalls).toBe(steadySetTextBefore);
    expect(s.upgradeDetailBody.measureTextCalls).toBe(steadyMeasureBefore);

    // Switch hover to slot 1 and back to slot 0 (warm cache hit -> 0 measureText!)
    s.aimY = stdLayout.startY + (stdLayout.cardH + stdLayout.gap) + stdLayout.cardH * 0.5;
    s.renderOverlays();
    const warmMeasureBefore = s.upgradeDetailBody.measureTextCalls;
    s.aimY = stdLayout.startY + stdLayout.cardH * 0.5;
    s.renderOverlays();
    expect(s.upgradeDetailBody.measureTextCalls - warmMeasureBefore).toBe(0);
    expect(s.upgradeDetailBody.lastWrappedText.split('\n')[1]).toBe('互斥焊修机蜂坞');
  });

  it('4. preserves locked Debut Banner Pass-1 smoked-glass width contract (audit-r114:485-494 & live-readability-polish:659-685) while keeping Pass-3 compact frame & darkAfterBright=0 intact', () => {
    const s = mountScene();
    s.sim.phase = 'combat';
    expect(s.ashlingDebutBanner.onEarlySpeciesEngaged(1, 'cinder-dart', false, false)).toBe(true);
    s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS);

    s.sim.ashers = [
      {
        id: 711,
        kind: 'ash-crawler',
        archetype: 'crawler',
        isBoss: false,
        x: 270,
        y: 96,
        vx: 0,
        vy: 40,
        radius: 14,
        hp: 60,
        maxHp: 60,
      } as unknown as Asher,
    ];
    s.renderInterp.snap(s.sim);
    s.updateAshlingDebutBackdropDuck(160, 1);
    expect(s.debutBannerBackdropDuck).toBeCloseTo(1, 5);

    s.ashlingDebutTitleLabel.width = 132;
    s.ashlingDebutCueLabel.width = 186;
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);

    expect(s.hudGfx.strokePathCalls).toBe(0);
    expect(s.hudGfx.nonFiniteArgs).toBe(0);

    // Pass-1 smoked glass preserves locked w=428 (required by audit-r114:489 & live-readability-polish:660,685)
    const pass1Backdrop = s.hudGfx.rects.find(
      (r) => r.color === ASHLING_DEBUT_BACKDROP_HEX && r.h === ASHLING_DEBUT_PLATE_HEIGHT,
    );
    expect(pass1Backdrop).toBeDefined();
    expect(pass1Backdrop!.w).toBe(428);

    // Pass-3 bright foreground frame stays compact (< 300px) with strict darkAfterBright === 0
    const pass3Borders = s.hudGfx.rects.filter(
      (r) => r.color !== ASHLING_DEBUT_BACKDROP_HEX && Math.abs(r.h - 1.5) < 1e-6,
    );
    expect(pass3Borders).toHaveLength(2);
    for (const b of pass3Borders) {
      expect(b.w).toBeLessThan(300);
    }

    let sawBright = false;
    let darkAfterBright = 0;
    for (const r of s.hudGfx.rects) {
      if (r.color === ASHLING_DEBUT_BACKDROP_HEX) {
        if (sawBright) {
          darkAfterBright += 1;
        }
      } else {
        sawBright = true;
      }
    }
    expect(darkAfterBright).toBe(0);

    // Low-level renderer drawAshlingDebutBannerPlate still supports compact backing width cleanly
    const ctrl = new AshlingDebutBannerController();
    ctrl.onEarlySpeciesEngaged(1, 'cinder-dart', false, false);
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS);
    const gCompactBacking = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(
      gCompactBacking,
      ctrl.getViewState(),
      WORLD_WIDTH,
      false,
      0,
      { reducedMotion: false, backdropAlphaScale: 0.38 },
      'backing',
      240,
    );
    expect(gCompactBacking.rects).toHaveLength(1);
    expect(gCompactBacking.rects[0]!.w).toBe(240);
  });

  it('5. [R128-6 · P2] syncs non-boss flipped bars & body avoidance BEFORE damageNumberPool.update() when only a pending delayed crit exists (active=0, pending=1)', () => {
    const s = mountScene();
    s.sim.phase = 'combat';
    s.pointerDownRight = true;
    s.sim.ashers = [
      {
        id: 801,
        kind: 'ash-crawler',
        archetype: 'crawler',
        isBoss: false,
        x: 270,
        y: 260,
        vx: 0,
        vy: 30,
        radius: 14,
        hp: 80,
        maxHp: 80,
        armor: 0,
        shield: 0,
        maxShield: 0,
        hardness: 0,
        speed: 30,
        reward: 5,
      } as unknown as Asher,
    ];
    s.renderInterp.snap(s.sim);

    // Ensure pool starts completely empty (active=0, pending=0)
    s.damageNumberPool.clear();
    expect(s.damageNumberPool.getActiveCount()).toBe(0);
    expect(s.damageNumberPool.getPendingCount()).toBe(0);

    // Spawn a solo delayed crit (revealDelayMs = 35ms): active === 0, pending === 1
    s.damageNumberPool.spawn({
      targetId: '801',
      x: 270,
      y: 260,
      damage: 42,
      isCrit: true,
      armorMitigated: false,
      entityX: 270,
      entityY: 260,
      entityRadius: 14,
      revealDelayMs: 35,
    });
    expect(s.damageNumberPool.getActiveCount()).toBe(0);
    expect(s.damageNumberPool.getPendingCount()).toBe(1);

    const callOrder: string[] = [];
    const origFlipped = s.syncDamageNumberNonBossFlippedBars.bind(s);
    const origAvoid = s.syncDamageNumberNonBossBodyAvoidance.bind(s);
    const origPoolUpdate = s.damageNumberPool.update.bind(s.damageNumberPool);

    vi.spyOn(s, 'syncDamageNumberNonBossFlippedBars').mockImplementation((alpha?: number) => {
      callOrder.push('syncFlipped');
      origFlipped(alpha);
    });
    vi.spyOn(s, 'syncDamageNumberNonBossBodyAvoidance').mockImplementation((alpha: number) => {
      callOrder.push('syncAvoid');
      origAvoid(alpha);
    });
    vi.spyOn(s.damageNumberPool, 'update').mockImplementation((dtMs: number) => {
      callOrder.push('poolUpdate');
      origPoolUpdate(dtMs);
    });

    // Advance 40ms so the pending 35ms crit reveals on this exact frame
    s.update(1040, 40);

    const flippedIdx = callOrder.indexOf('syncFlipped');
    const avoidIdx = callOrder.indexOf('syncAvoid');
    const updateIdx = callOrder.indexOf('poolUpdate');

    expect(flippedIdx, 'syncDamageNumberNonBossFlippedBars must run for pending crit').toBeGreaterThanOrEqual(0);
    expect(avoidIdx, 'syncDamageNumberNonBossBodyAvoidance must run for pending crit').toBeGreaterThanOrEqual(0);
    expect(updateIdx, 'damageNumberPool.update must run').toBeGreaterThanOrEqual(0);
    expect(flippedIdx, 'syncFlipped must run BEFORE poolUpdate').toBeLessThan(updateIdx);
    expect(avoidIdx, 'syncAvoid must run BEFORE poolUpdate').toBeLessThan(updateIdx);
    expect(s.damageNumberPool.getActiveCount(), 'pending crit revealed cleanly').toBe(1);
    expect(s.damageNumberPool.getPendingCount()).toBe(0);

    // When both active === 0 and pending === 0, neither sync runs (0 wasted work!)
    s.damageNumberPool.clear();
    callOrder.length = 0;
    s.update(1057, 16.67);
    expect(callOrder.includes('syncFlipped')).toBe(false);
    expect(callOrder.includes('syncAvoid')).toBe(false);
    expect(callOrder.includes('poolUpdate')).toBe(true);
  });
});
