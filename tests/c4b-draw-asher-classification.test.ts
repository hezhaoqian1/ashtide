import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      CANVAS: 1,
      WEBGL: 2,
      HEADLESS: 3,
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
            Q: 81,
            E: 69,
            W: 87,
            S: 83,
            UP: 38,
            DOWN: 40,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            FOUR: 52,
            FIVE: 53,
            SIX: 54,
            H: 72,
            P: 80,
            ENTER: 13,
            ESC: 27,
          },
        },
      },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';
import { CINDER_BROOD_SPINE_HEX } from '../src/render/ashlingVisuals.ts';
import type { Asher } from '../src/sim/index.ts';

interface RecordedRect {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

class RecordingGfx {
  public curColor = 0;
  public curAlpha = 1;
  public readonly rects: RecordedRect[] = [];
  public triCount = 0;

  clear(): this {
    this.rects.length = 0;
    this.triCount = 0;
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h, color: this.curColor, alpha: this.curAlpha });
    return this;
  }
  fillTriangle(): this {
    this.triCount += 1;
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  strokeRect(): this {
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
  arc(): this {
    return this;
  }
}

interface DrawAsherSceneAccess {
  drawAsher: (
    g: unknown,
    asher: Asher,
    renderX: number,
    renderY: number,
    activeCount: number,
    lodTier: 'elite' | 'standard' | 'swarm_lod',
  ) => void;
  sim: {
    world: { defenseLineY: number };
    ashers: Asher[];
  };
}

function makeBaseAsher(overrides: Partial<Asher>): Asher {
  return {
    id: 5001,
    kind: 'ash-dragger',
    name: 'test',
    archetype: 'armored',
    x: 270,
    y: 360,
    vx: 0,
    vy: 30,
    radius: 17,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.4,
    speed: 30,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  } as Asher;
}

describe('Commit C4b [Audit cd025102 · P2-2]: AshtideScene.drawAsher unconditional species/Tidebringer classification', () => {
  it('classifies species and Tidebringer flags unconditionally even on synthetic hybrid Ashers', () => {
    const scene = new AshtideScene() as unknown as DrawAsherSceneAccess;
    scene.sim = {
      world: { defenseLineY: 820 },
      ashers: [],
    };
    const gfx = new RecordingGfx();

    // 1. Synthetic hybrid: isWarden=true (isBoss=true) + non-warden species kind='cinder-brood'
    // Must still recognize isCinderBroodKind=true and paint CINDER_BROOD_SPINE_HEX in swarm_lod!
    const wardenCinder = makeBaseAsher({
      id: 5001,
      isBoss: true,
      archetype: 'warden',
      kind: 'cinder-brood',
    });
    gfx.clear();
    scene.drawAsher(gfx, wardenCinder, 270, 360, 120, 'swarm_lod');
    expect(
      gfx.rects.some((r) => r.color === CINDER_BROOD_SPINE_HEX),
      'synthetic isWarden=true + kind=cinder-brood must still classify isCinderBroodKind=true',
    ).toBe(true);

    // 2. Synthetic hybrid: isWarden=false (isBoss=false, archetype='armored') + tidebringerId='tidebringer-veilcaster'
    // Must still classify isVeilcaster=true and skip generic elite tactical square brackets!
    const normalArmored = makeBaseAsher({
      id: 5002,
      isBoss: false,
      archetype: 'armored',
      kind: 'ash-dragger',
    });
    const hybridVeilcaster = makeBaseAsher({
      id: 5003,
      isBoss: false,
      archetype: 'armored',
      kind: 'ash-dragger',
      tidebringerId: 'tidebringer-veilcaster',
    });
    gfx.clear();
    scene.drawAsher(gfx, normalArmored, 270, 360, 1, 'elite');
    const normalTriCount = gfx.triCount;

    gfx.clear();
    scene.drawAsher(gfx, hybridVeilcaster, 270, 360, 1, 'elite');
    const hybridTriCount = gfx.triCount;

    // Generic elite tactical brackets + prow chevron emit >= 16 triangles on normalArmored;
    // hybridVeilcaster must skip that block because isVeilcaster === true!
    expect(normalTriCount - hybridTriCount).toBeGreaterThanOrEqual(16);
  });
});
