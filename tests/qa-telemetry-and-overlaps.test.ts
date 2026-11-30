import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DamageNumberPool, countDamageNumberOverlaps } from '../src/render/damageNumbers.ts';
import type { SimState } from '../src/sim/index.ts';

const { MockSceneBase } = vi.hoisted(() => {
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
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
      },
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

describe('Dense-horde damage-number overlap resolution & tide-qa telemetry/seed contract', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves saturated-row wide aggregated popups under raised top-bound setBounds with 0 overlaps', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0 },
      0x5a17c3d1,
      { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    );
    pool.spawn({ x: 120, y: 120, damage: 1082, isCrit: false, armorMitigated: false, badgeSuffix: '×4', entityX: 120, entityY: 167, entityRadius: 17 });
    pool.spawn({ x: 397, y: 140, damage: 1009, isCrit: true, armorMitigated: false, badgeSuffix: '×4', entityX: 397, entityY: 195, entityRadius: 17 });
    pool.spawn({ x: 247, y: 215, damage: 863, isCrit: false, armorMitigated: false, badgeSuffix: '×4', entityX: 247, entityY: 262, entityRadius: 17 });
    expect(countDamageNumberOverlaps(pool.getActive())).toBe(0);

    pool.setBounds({ left: 50, right: 490, top: 200, bottom: 820, orientation: 'vertical' });
    expect(countDamageNumberOverlaps(pool.getActive())).toBe(0);
  });

  it('keeps overlaps strictly 0 across sustained dense <=14-popup spawnBatch + reveal + rise cycles', () => {
    const pool = new DamageNumberPool(
      { jitterX: 6, jitterY: 4 },
      0x5a17c3d1,
      { left: 50, right: 490, top: 118, bottom: 820, orientation: 'vertical' },
    );
    let maxOv = 0;
    for (let frame = 0; frame < 90; frame += 1) {
      if (pool.getActiveCount() + pool.getPendingCount() <= 11) {
        pool.spawnBatch(
          [
            {
              x: 100 + ((frame * 73) % 340),
              y: 130 + ((frame * 29) % 120),
              damage: 850 + (frame % 300),
              isCrit: frame % 3 === 0,
              armorMitigated: false,
              badgeSuffix: frame % 2 === 0 ? '×4' : '×2',
              revealDelayMs: frame % 2 === 0 ? 32 : 0,
              entityX: 100 + ((frame * 73) % 340),
              entityY: 170 + ((frame * 29) % 120),
              entityRadius: 17,
            },
            {
              x: 115 + ((frame * 41) % 320),
              y: 135 + ((frame * 37) % 110),
              damage: 1020 + (frame % 200),
              isCrit: frame % 4 === 0,
              armorMitigated: false,
              badgeSuffix: '×3',
              revealDelayMs: 48,
              entityX: 115 + ((frame * 41) % 320),
              entityY: 175 + ((frame * 37) % 110),
              entityRadius: 17,
            },
          ],
          true,
        );
      }
      pool.advancePendingReveals(16.67);
      pool.update(16.67);
      const ov = countDamageNumberOverlaps(pool.getActive());
      if (ov > maxOv) maxOv = ov;
    }
    expect(maxOv).toBe(0);
  });

  it('supports opt-in ?seed=<uint32> query parameter and exposes seed, hp, maxHp, upgradeChoices in __ashtideTelemetry()', () => {
    ((globalThis as Record<string, unknown>).window as { location: { search: string } }).location.search =
      '?seed=424242';
    const scene = new AshtideScene();
    scene.create();
    const telFn = ((globalThis as Record<string, unknown>).window as {
      __ashtideTelemetry?: () => {
        seed: number;
        hp: number;
        maxHp: number;
        phase: string;
        upgradeChoices: readonly { id: string; name: string; kind: string }[];
      };
    }).__ashtideTelemetry;
    expect(typeof telFn).toBe('function');

    const combatTel = telFn!();
    expect(combatTel.seed).toBe(424242);
    expect(combatTel.hp).toBeGreaterThan(0);
    expect(combatTel.maxHp).toBeGreaterThanOrEqual(combatTel.hp);
    expect(combatTel.upgradeChoices).toEqual([]);

    const s = scene as unknown as {
      sim: SimState;
      events: { emit: (ev: string) => void };
    };
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '热能过载', category: '炮体改造', summary: 'test', kind: 'rule_card' },
      { id: 'c2', name: '弹射折刃', category: '弹道附加', summary: 'test', kind: 'rule_card' },
    ];
    const upgradeTel = telFn!();
    expect(upgradeTel.upgradeChoices).toEqual([
      { id: 'c1', name: '热能过载', kind: 'rule_card' },
      { id: 'c2', name: '弹射折刃', kind: 'rule_card' },
    ]);

    s.events.emit('shutdown');
  });
});
