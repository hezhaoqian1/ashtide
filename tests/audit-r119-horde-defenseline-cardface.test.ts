import { describe, expect, it } from 'vitest';
import {
  drawArcChainBolt,
  drawClusterCinderletMine,
  drawFuelAirDetonation,
  drawFurnaceOverpressureBlast,
  drawKilnDraftWindOverlay,
  drawRailCorridorTracks,
  drawResonanceCraterFx,
  drawShatterBreachCone,
  drawSlagBleedHeatBand,
  drawTrenchBaffleSpikePulse,
  drawVolatileAshfallBlast,
  drawVolatileAshfallShellCue,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import {
  collectDefenseLineThreats,
  createDefenseLineCueToneScratch,
  createDefenseLineThreatScratch,
  fillDefenseLineCueTone,
} from '../src/render/defenseLineVisuals.ts';
import {
  classifyHordeEntityLod,
  computeHorizonHordeState,
  createHorizonHordeScratch,
  getEliteVisualMarker,
  resolveSwarmLodHullOutline,
  shouldDrawEntityHealthBar,
  type HordeEntitySnapshot,
} from '../src/render/hordeVisuals.ts';

// ---------------------------------------------------------------------------
// Recording Graphics Spy & Color Math
// ---------------------------------------------------------------------------

interface RecordedStyleDraw {
  readonly color: number;
  readonly alpha: number;
}

class CardSpyGraphics implements ProceduralGraphicsLike {
  readonly draws: RecordedStyleDraw[] = [];
  private color = 0;
  private alpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.color = color >>> 0;
    this.alpha = alpha;
    return this;
  }

  fillRect(): this {
    this.draws.push({ color: this.color, alpha: this.alpha });
    return this;
  }

  fillRoundedRect(): this {
    this.draws.push({ color: this.color, alpha: this.alpha });
    return this;
  }

  fillTriangle(): this {
    this.draws.push({ color: this.color, alpha: this.alpha });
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
    this.draws.push({ color: this.color, alpha: this.alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  strokePath(): this {
    return this;
  }
}

function unpack(hex: number): [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function s2l(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function lum(rgb: readonly [number, number, number]): number {
  return 0.2126 * s2l(rgb[0]) + 0.7152 * s2l(rgb[1]) + 0.0722 * s2l(rgb[2]);
}

function blendF(fg: readonly [number, number, number], a: number, bg: readonly [number, number, number]): [number, number, number] {
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
}

function blend8(fg: readonly [number, number, number], a: number, bg: readonly [number, number, number]): [number, number, number] {
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(rgbA: readonly [number, number, number], rgbB: readonly [number, number, number]): number {
  const la = lum(rgbA);
  const lb = lum(rgbB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

const WASH_SURFACES: readonly number[] = [0x0d1015, 0x25282f, 0x333845, 0x685434, 0xbc8025];

function assertWashMonotonic101(
  label: string,
  sample: (pct: number) => { readonly color: number; readonly alpha: number },
): void {
  for (const bgHex of WASH_SURFACES) {
    const bg = unpack(bgHex);
    let prevF = -1;
    let prev8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const { color, alpha } = sample(pct);
      const fg = unpack(color);
      const lF = lum(blendF(fg, alpha, bg));
      const l8 = lum(blend8(fg, alpha, bg));
      if (pct > 0) {
        expect(lF, `${label} float mono over #${bgHex.toString(16)} @${pct - 1}->${pct}%`).toBeGreaterThanOrEqual(
          prevF - 1e-12,
        );
        expect(l8, `${label} 8-bit mono over #${bgHex.toString(16)} @${pct - 1}->${pct}%`).toBeGreaterThanOrEqual(
          prev8 - 1e-12,
        );
      }
      prevF = lF;
      prev8 = l8;
    }
  }
}

// ---------------------------------------------------------------------------
// 1. R119-1 [P1]: Strict boolean flashEnabled & isBoss across 3 files
// ---------------------------------------------------------------------------

describe('[R119-1 · P1] Strict boolean flashEnabled & isBoss guards fail closed across cardFaceVisuals, hordeVisuals, and defenseLineVisuals', () => {
  it('cardFaceVisuals resolveEffectiveFlash rejects non-boolean truthy flashEnabled ("false", 1, {})', () => {
    const refG = new CardSpyGraphics();
    drawArcChainBolt(refG, 150, 300, 350, 450, {
      viaPylon: false,
      alpha: 0.9,
      flashEnabled: false,
      flashIntensity: 0,
      seed: 7,
    });
    expect(refG.draws.length).toBeGreaterThan(0);

    for (const bad of ['false', 1, {}] as unknown as boolean[]) {
      const g = new CardSpyGraphics();
      drawArcChainBolt(g, 150, 300, 350, 450, {
        viaPylon: false,
        alpha: 0.9,
        flashEnabled: bad,
        flashIntensity: 1,
        seed: 7,
      });
      expect(g.draws, `cardFaceVisuals flashEnabled=${String(bad)} matches Flash-OFF`).toEqual(refG.draws);
    }
  });

  it('hordeVisuals rejects non-boolean truthy flashEnabled and isBoss across horizon, LOD, marker, and HP bar', () => {
    const offState = computeHorizonHordeState(
      {
        remainingReserve: 80,
        farFieldActiveCount: 30,
        visualTimeMs: 500,
        roadLeft: 50,
        roadRight: 490,
        horizonY: 66,
        flashEnabled: false,
        flashIntensity: 0,
      },
      createHorizonHordeScratch(),
    );
    const badState = computeHorizonHordeState(
      {
        remainingReserve: 80,
        farFieldActiveCount: 30,
        visualTimeMs: 500,
        roadLeft: 50,
        roadRight: 490,
        horizonY: 66,
        flashEnabled: 'false' as unknown as boolean,
        flashIntensity: 1,
      },
      createHorizonHordeScratch(),
    );
    expect(badState.silhouettes[0]!.eyeGlowAlpha, 'horizon eyeGlowAlpha stays muted on flashEnabled="false"').toBeCloseTo(
      offState.silhouettes[0]!.eyeGlowAlpha,
      6,
    );

    const fakeBossEntity = {
      archetype: 'crawler',
      isBoss: 'false' as unknown as boolean,
      y: 200,
      radius: 14,
      hp: 50,
      maxHp: 50,
      shield: 0,
      maxShield: 0,
      armor: 0,
    } as unknown as HordeEntitySnapshot;

    expect(classifyHordeEntityLod(fakeBossEntity, 50)).toBe('swarm_lod');
    expect(getEliteVisualMarker('crawler', 'false' as unknown as boolean, 200)).toBeNull();
    expect(shouldDrawEntityHealthBar(fakeBossEntity, 'swarm_lod', 50)).toBe(false);
    expect(resolveSwarmLodHullOutline(fakeBossEntity, 'swarm_lod', 0xa9aeb5).isDecluttered).toBe(true);
  });

  it('defenseLineVisuals fillDefenseLineCueTone enforces strict isBoss === true and never leaks string into isCritical', () => {
    const refTone = fillDefenseLineCueTone(createDefenseLineCueToneScratch(), 0.2, false, false, 0, 0);
    const badTone = fillDefenseLineCueTone(
      createDefenseLineCueToneScratch(),
      0.2,
      'false' as unknown as boolean,
      false,
      0,
      0,
    );
    expect(badTone.isCritical, 'isCritical must be strict boolean false').toBe(false);
    expect(badTone.fgColor).toBe(refTone.fgColor);
    expect(badTone.fgAlpha).toBeCloseTo(refTone.fgAlpha, 6);
  });
});

// ---------------------------------------------------------------------------
// 2. R119-3 [P1]: hordeVisuals null/Infinity/1e308 & defenseLineVisuals radius=1e308
// ---------------------------------------------------------------------------

describe('[R119-3 · P1] hordeVisuals null/saturating/visualTimeMs=1e308 & defenseLineVisuals radius=1e308 guards', () => {
  it('resolveSwarmLodHullOutline handles null fields safely, saturates +Infinity shield/armor, and caps 1e308 radius', () => {
    expect(() =>
      resolveSwarmLodHullOutline(
        null as unknown as HordeEntitySnapshot,
        'swarm_lod',
        0xa9aeb5,
      ),
    ).not.toThrow();

    const withNulls = {
      archetype: 'crawler',
      isBoss: false,
      y: 200,
      radius: 14,
      hp: 50,
      maxHp: 50,
      shield: 0,
      maxShield: 0,
      armor: 0,
      bulwarkAura: null,
      enrage: null,
      splitIntoId: null,
      eliteAffix: null,
    } as unknown as HordeEntitySnapshot;
    expect(() => resolveSwarmLodHullOutline(withNulls, 'swarm_lod', 0xa9aeb5)).not.toThrow();
    expect(
      classifyHordeEntityLod(withNulls, 50),
      'enrage: null does not misclassify routine crawler as elite',
    ).toBe('swarm_lod');
    expect(
      resolveSwarmLodHullOutline(withNulls, 'swarm_lod', 0xa9aeb5).isDecluttered,
      'enrage: null routine crawler stays decluttered in swarm_lod',
    ).toBe(true);

    const infShield = {
      archetype: 'crawler',
      isBoss: false,
      y: 200,
      radius: 14,
      maxShield: Number.POSITIVE_INFINITY,
    } as unknown as HordeEntitySnapshot;
    expect(
      resolveSwarmLodHullOutline(infShield, 'swarm_lod', 0xa9aeb5).isDecluttered,
      '+Infinity maxShield saturates as elite (not decluttered)',
    ).toBe(false);

    const hugeRadius = resolveSwarmLodHullOutline(
      { archetype: 'crawler', isBoss: false, y: 200, radius: 1e308 } as unknown as HordeEntitySnapshot,
      'swarm_lod',
      0xa9aeb5,
      1e308,
    );
    expect(hugeRadius.outerRadius, '1e308 radius capped <= 520').toBeLessThanOrEqual(520);
  });

  it('computeHorizonHordeState sanitizes visualTimeMs=1e308 via sanitizeVisualTimeSec without collapsing dust puffs', () => {
    const extState = computeHorizonHordeState(
      {
        remainingReserve: 80,
        farFieldActiveCount: 20,
        visualTimeMs: 1e308,
        roadLeft: 50,
        roadRight: 490,
        horizonY: 66,
        flashEnabled: false,
        flashIntensity: 0,
      },
      createHorizonHordeScratch(),
    );
    const uniqueX = new Set(
      extState.dustPuffs.slice(0, extState.dustPuffCount).map((p) => Math.round(p.x * 10)),
    );
    expect(uniqueX.size, 'visualTimeMs=1e308 preserves distinct dust puff X positions').toBeGreaterThanOrEqual(10);
  });

  it('collectDefenseLineThreats rejects absurd radius=1e308 and off-road 1e200 coordinates', () => {
    const scratch = createDefenseLineThreatScratch();
    const res = collectDefenseLineThreats(scratch, [
      { x: 270, y: 100, radius: 1e308, hp: 100, isBoss: false },
      { x: 1e200, y: 780, radius: 14, hp: 100, isBoss: false },
    ]);
    expect(res.count, '1e308 radius and 1e200 coord emit 0 phantom defense-line threats').toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. R119-4 [P1]: 9 combat ground-wash beds maintain 101-step float & 8-bit monotonicity
// ---------------------------------------------------------------------------

describe('[R119-4 · P1] cardFaceVisuals 9 ground-wash beds maintain 0 float and 0 8-bit inversions across 0..100%', () => {
  const bounds = { minX: 40, maxX: 500, minY: 60, maxY: 860 };

  const sampleFirst = (drawFn: (g: CardSpyGraphics, flashOn: boolean, fi: number) => void) => (pct: number) => {
    const g = new CardSpyGraphics();
    drawFn(g, pct > 0, pct / 100);
    expect(g.draws.length).toBeGreaterThan(0);
    return g.draws[0]!;
  };

  it('all 9 ground washes have 0 float and 0 8-bit drops across 0..100% over 5 surfaces', () => {
    assertWashMonotonic101(
      'drawVolatileAshfallBlast(breach)',
      sampleFirst((g, f, fi) =>
        drawVolatileAshfallBlast(g, {
          x: 270,
          y: 500,
          radiusPx: 72,
          progress: 0,
          hitTurret: true,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    assertWashMonotonic101(
      'drawVolatileAshfallBlast(remote)',
      sampleFirst((g, f, fi) =>
        drawVolatileAshfallBlast(g, {
          x: 270,
          y: 500,
          radiusPx: 72,
          progress: 0,
          hitTurret: false,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    for (const fuelProgress of [0.3, 1 / 21, 0.0418]) {
      assertWashMonotonic101(
        `drawFuelAirDetonation(p=${fuelProgress.toFixed(4)})`,
        sampleFirst((g, f, fi) =>
          drawFuelAirDetonation(g, 270, 500, 90, fuelProgress, {
            flashEnabled: f,
            flashIntensity: fi,
            clipBounds: bounds,
          }),
        ),
      );
    }

    assertWashMonotonic101(
      'drawFurnaceOverpressureBlast',
      sampleFirst((g, f, fi) =>
        drawFurnaceOverpressureBlast(g, {
          x: 270,
          y: 500,
          radiusPx: 85,
          progress: 0.1,
          stacks: 2,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    assertWashMonotonic101(
      'drawResonanceCraterFx',
      sampleFirst((g, f, fi) =>
        drawResonanceCraterFx(g, {
          x: 270,
          y: 500,
          radiusPx: 68,
          progress: 0.1,
          mode: 'anchor',
          stacks: 2,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    assertWashMonotonic101(
      'drawClusterCinderletMine(detonate)',
      sampleFirst((g, f, fi) =>
        drawClusterCinderletMine(g, {
          x: 270,
          y: 500,
          radiusPx: 60,
          fuseRatio: 1,
          progress: 0,
          mode: 'detonate',
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    assertWashMonotonic101(
      'drawTrenchBaffleSpikePulse',
      sampleFirst((g, f, fi) =>
        drawTrenchBaffleSpikePulse(g, {
          x: 270,
          y: 800,
          radiusPx: 70,
          progress: 0.1,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    assertWashMonotonic101(
      'drawSlagBleedHeatBand',
      sampleFirst((g, f, fi) =>
        drawSlagBleedHeatBand(g, {
          leftX: 50,
          rightX: 490,
          defenseY: 820,
          bandDepthPx: 120,
          ventProgress: 0.1,
          heatRatio: 0.6,
          timeSec: 0.2,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    assertWashMonotonic101(
      'drawKilnDraftWindOverlay',
      sampleFirst((g, f, fi) =>
        drawKilnDraftWindOverlay(g, {
          active: true,
          leftX: 50,
          rightX: 490,
          topY: 100,
          bottomY: 820,
          activeRatio: 0.9,
          timeSec: 0.2,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );

    assertWashMonotonic101(
      'drawShatterBreachCone',
      sampleFirst((g, f, fi) =>
        drawShatterBreachCone(g, {
          x: 270,
          y: 500,
          dirAngle: -Math.PI / 2,
          halfAngleRad: 0.5,
          lengthPx: 110,
          progress: 0.1,
          flashEnabled: f,
          flashIntensity: fi,
          bounds,
        }),
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// 4. R119-5 [P2]: WCAG 1.4.11 >= 3.0:1 over #bc8025 hazard stripe in Flash-OFF
// ---------------------------------------------------------------------------

describe('[R119-5 · P2] drawRailCorridorTracks, drawVolatileAshfallShellCue & drawVolatileAshfallBlast clear WCAG 3.0:1 over #bc8025 in Flash-OFF', () => {
  const hazardBg = unpack(0xbc8025);
  const bounds = { minX: 40, maxX: 500, minY: 60, maxY: 860 };

  function compositedCrOverBackedHazard(
    fgHex: number,
    fgAlpha: number,
    backAlpha: number,
  ): { crF: number; cr8: number } {
    const backF = blendF(unpack(0x0d1015), backAlpha, hazardBg);
    const back8 = blend8(unpack(0x0d1015), backAlpha, hazardBg);
    const fgF = blendF(unpack(fgHex), fgAlpha, backF);
    const fg8 = blend8(unpack(fgHex), fgAlpha, back8);
    return { crF: contrastRatio(fgF, backF), cr8: contrastRatio(fg8, back8) };
  }

  it('rail tracks (rails + ties), volatile shell rim, and volatile blast rings all clear CR >= 3.0:1 over backed #bc8025 in Flash-OFF', () => {
    // 1. drawRailCorridorTracks
    const railG = new CardSpyGraphics();
    drawRailCorridorTracks(railG, {
      leftRailX: 160,
      rightRailX: 380,
      topY: 120,
      bottomY: 800,
      flashEnabled: false,
      flashIntensity: 0,
      bounds,
    });
    const railBack = railG.draws.find((d) => d.color === 0x0d1015)!;
    const railFg = railG.draws.find((d) => d.color === 0x6e8fa8)!;
    const tieFg = railG.draws.find((d) => d.color !== 0x0d1015 && d.color !== 0x6e8fa8)!;
    expect(railBack).toBeDefined();
    expect(railFg).toBeDefined();
    expect(tieFg).toBeDefined();
    const railCr = compositedCrOverBackedHazard(railFg.color, railFg.alpha, railBack.alpha);
    const tieCr = compositedCrOverBackedHazard(tieFg.color, tieFg.alpha, railBack.alpha);
    expect(railCr.crF, 'rail CR float >= 3.0').toBeGreaterThanOrEqual(3.0);
    expect(railCr.cr8, 'rail CR 8-bit >= 3.0').toBeGreaterThanOrEqual(3.0);
    expect(tieCr.crF, 'tie CR float >= 3.0').toBeGreaterThanOrEqual(3.0);
    expect(tieCr.cr8, 'tie CR 8-bit >= 3.0').toBeGreaterThanOrEqual(3.0);

    // 2. drawVolatileAshfallShellCue
    const shellG = new CardSpyGraphics();
    drawVolatileAshfallShellCue(shellG, {
      x: 270,
      y: 400,
      radiusPx: 16,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
      bounds,
    });
    const shellBack = shellG.draws.find((d) => d.color === 0x0d1015)!;
    const shellRim = shellG.draws.find((d) => d.color === 0xd84654)!;
    const shellCr = compositedCrOverBackedHazard(shellRim.color, shellRim.alpha, shellBack.alpha);
    expect(shellCr.crF, 'volatile shell CR float >= 3.0').toBeGreaterThanOrEqual(3.0);
    expect(shellCr.cr8, 'volatile shell CR 8-bit >= 3.0').toBeGreaterThanOrEqual(3.0);

    // 3. drawVolatileAshfallBlast (breach & remote)
    for (const [label, hitTurret, ringHex] of [
      ['breach', true, 0xe03e4e],
      ['remote', false, 0xd84c44],
    ] as const) {
      const blastG = new CardSpyGraphics();
      drawVolatileAshfallBlast(blastG, {
        x: 270,
        y: 500,
        radiusPx: 72,
        progress: 0,
        hitTurret,
        flashEnabled: false,
        flashIntensity: 0,
        bounds,
      });
      const bBack = blastG.draws.find((d) => d.color === 0x0d1015)!;
      const bRing = blastG.draws.find((d) => d.color === ringHex)!;
      const bCr = compositedCrOverBackedHazard(bRing.color, bRing.alpha, bBack.alpha);
      expect(bCr.crF, `volatile blast (${label}) CR float >= 3.0`).toBeGreaterThanOrEqual(3.0);
      expect(bCr.cr8, `volatile blast (${label}) CR 8-bit >= 3.0`).toBeGreaterThanOrEqual(3.0);
    }
  });
});
