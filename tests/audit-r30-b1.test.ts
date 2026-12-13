import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RenderInterpolationTracker,
  lerpAngleRad,
  lerpScalar,
} from '../src/game/renderInterpolation.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  DamageNumberPool,
  HitFlashController,
  type AccessibilitySettings,
  type MutableHitFlashState,
  type RenderRoadBounds,
} from '../src/render/index.ts';
import { FIXED_DT, type Asher, type Projectile, type SimState } from '../src/sim/index.ts';

const RENDER_INTERP_SRC_PATH = resolve(process.cwd(), 'src/game/renderInterpolation.ts');
const DAMAGE_NUMBERS_SRC_PATH = resolve(process.cwd(), 'src/render/damageNumbers.ts');

function makeA11y(flashEnabled: boolean, flashIntensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
  };
}

function makeMockAsher(id: number, x: number, y: number, vx = 0, vy = 60): Asher {
  return {
    id,
    kind: 'ash-dragger',
    archetype: 'crawler',
    x,
    y,
    prevX: x - vx * FIXED_DT,
    prevY: y - vy * FIXED_DT,
    vx,
    vy,
    radius: 16,
    hp: 80,
    maxHp: 100,
    armor: 0,
    shield: 0,
    maxShield: 0,
    hardness: 0.1,
    speed: 60,
    contactDamage: 8,
    reward: 5,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  } as unknown as Asher;
}

function makeMockProjectile(
  id: number,
  x: number,
  y: number,
  vx = 0,
  vy = -900,
  bouncedCount = 0,
  prevX = x - vx * FIXED_DT,
  prevY = y - vy * FIXED_DT,
): Projectile {
  return {
    id,
    weaponId: 'autocannon',
    x,
    y,
    prevX,
    prevY,
    vx,
    vy,
    radius: 4,
    damage: 24,
    baseDamage: 24,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount,
    hitIds: [],
    lifeTicks: 1,
  } as unknown as Projectile;
}

function makeMockSim(
  ashers: Asher[],
  projectiles: Projectile[],
  aimAngle = -Math.PI / 2,
  recoil = 0,
): SimState {
  return {
    ashers,
    projectiles,
    turret: {
      aimAngle,
      recoil,
    },
  } as unknown as SimState;
}

function extractMethodBody(source: string, signaturePrefix: string): string {
  const start = source.indexOf(signaturePrefix);
  expect(start, `method ${signaturePrefix} should exist`).toBeGreaterThan(-1);
  const openParen = source.indexOf('(', start);
  expect(openParen).toBeGreaterThan(start);
  let parenDepth = 0;
  let afterParams = -1;
  for (let i = openParen; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        afterParams = i + 1;
        break;
      }
    }
  }
  expect(afterParams).toBeGreaterThan(openParen);
  const openBrace = source.indexOf('{', afterParams);
  expect(openBrace).toBeGreaterThan(afterParams);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBrace, i + 1);
      }
    }
  }
  throw new Error(`Unclosed body for ${signaturePrefix}`);
}

describe('R30-B1 Pure-Module Quality & Zero-GC Audit Regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R30-F1 · P1 · Cat 2 闪白单调性/低档隐身] HitFlashController eliminates low-intensity invisibility cliff via smooth (1 - intensity) nonFlashCueAlpha crossfade while preserving 0%/100%/suppressedStrobe semantics', () => {
    const cfg = DEFAULT_FEEL_CONFIG.hitFlash;
    const flash = new HitFlashController();
    flash.trigger('target-soft', 0.1, false); // 100ms soft flash

    const intensities = [0, 0.01, 0.05, 0.25, 0.5, 1.0] as const;
    const scratch: MutableHitFlashState = {
      active: false,
      alpha: 0,
      nonFlashCueAlpha: 0,
      progress: 1,
      durationMs: 0,
      isHardHit: false,
    };

    for (const stepDt of [0, 16, 24, 20] as const) {
      if (stepDt > 0) {
        flash.update(stepDt);
      }

      const off = flash.getFlashState('target-soft', makeA11y(false, 1.0));
      const zero = flash.getFlashState('target-soft', makeA11y(true, 0));
      const full = flash.getFlashState('target-soft', makeA11y(true, 1.0));
      const expectedBaseCue = cfg.nonFlashCueAlpha * (1 - off.progress);

      // 0% / Flash-OFF exact baseline compatibility
      expect(off.active).toBe(true);
      expect(off.alpha).toBe(0);
      expect(off.nonFlashCueAlpha).toBeCloseTo(expectedBaseCue, 8);
      expect(zero.alpha).toBe(0);
      expect(zero.nonFlashCueAlpha).toBeCloseTo(expectedBaseCue, 8);

      // 100% non-suppressed exact baseline compatibility
      expect(full.nonFlashCueAlpha).toBe(0);
      expect(full.alpha).toBeGreaterThan(0);

      // Smooth monotonic blend across 0% -> 1% -> 5% -> 25% -> 50% -> 100%
      let prevAlpha = -1;
      let prevCue = Number.POSITIVE_INFINITY;
      for (const intensity of intensities) {
        const a11y = makeA11y(intensity > 0, intensity);
        const st = flash.getFlashState('target-soft', a11y);
        const outRes = flash.getFlashState('target-soft', a11y, scratch);

        expect(outRes).toBe(scratch);
        expect(outRes.alpha).toBe(st.alpha);
        expect(outRes.nonFlashCueAlpha).toBe(st.nonFlashCueAlpha);

        expect(st.alpha).toBeGreaterThanOrEqual(prevAlpha - 1e-9);
        expect(st.nonFlashCueAlpha).toBeLessThanOrEqual(prevCue + 1e-9);
        const expectedCue =
          cfg.maxAlpha * intensity <= 0.01 ? expectedBaseCue : expectedBaseCue * (1 - intensity);
        expect(st.nonFlashCueAlpha).toBeCloseTo(expectedCue, 8);

        // Zero invisibility cliff: at least one channel clears scene 0.01 draw cutoff with strong visibility
        const visibleAlpha = Math.max(
          st.alpha > 0.01 ? st.alpha : 0,
          st.nonFlashCueAlpha > 0.01 ? st.nonFlashCueAlpha : 0,
        );
        expect(
          visibleAlpha,
          `intensity=${intensity} progress=${st.progress.toFixed(2)} must never hit invisibility cliff`,
        ).toBeGreaterThanOrEqual(expectedBaseCue * 0.49);
        expect(visibleAlpha).toBeGreaterThan(0.10);

        prevAlpha = st.alpha;
        prevCue = st.nonFlashCueAlpha;
      }

      // 50% alpha preserves exact half scaling while nonFlashCueAlpha blends to 50%
      const half = flash.getFlashState('target-soft', makeA11y(true, 0.5));
      expect(half.alpha).toBeCloseTo(full.alpha * 0.5, 8);
      expect(half.nonFlashCueAlpha).toBeCloseTo(expectedBaseCue * 0.5, 8);

      // At t=0, flashIntensity = 0.01 keeps full 0% nonFlashCueAlpha baseline (zero invisibility cliff & zero 0%->1% dip!)
      if (stepDt === 0) {
        const onePct = flash.getFlashState('target-soft', makeA11y(true, 0.01));
        expect(onePct.alpha).toBeLessThan(0.01);
        expect(onePct.nonFlashCueAlpha).toBeGreaterThan(0.70);
        expect(onePct.nonFlashCueAlpha).toBeCloseTo(cfg.nonFlashCueAlpha, 8);
      }
    }

    // Suppressed strobe (rapid repeat within 340ms) caps nonFlashCueAlpha <= 0.16 (WCAG 2.3.1) consistently across ALL intensities
    const rapid = new HitFlashController();
    rapid.trigger('boss-1', 0.8, true);
    rapid.update(16);
    rapid.trigger('boss-1', 0.8, true); // rapid repeat -> suppressedStrobe = true
    const supOff = rapid.getFlashState('boss-1', makeA11y(false, 0));
    expect(supOff.suppressedStrobe).toBe(true);
    expect(supOff.nonFlashCueAlpha).toBeGreaterThan(0.01);
    expect(supOff.nonFlashCueAlpha).toBeLessThanOrEqual(0.16);
    for (const intensity of intensities) {
      const sup = rapid.getFlashState('boss-1', makeA11y(true, intensity));
      expect(sup.suppressedStrobe).toBe(true);
      expect(sup.nonFlashCueAlpha).toBeCloseTo(supOff.nonFlashCueAlpha, 8);
      expect(sup.nonFlashCueAlpha).toBeLessThanOrEqual(0.16);
    }

    // Horde bright saturation (> 8 concurrent bright targets) also enforces suppressed strobe cap <= 0.16
    const horde = new HitFlashController();
    for (let i = 0; i < 10; i += 1) {
      horde.trigger(`mob-${i}`, 0.2, false);
    }
    const satFull = horde.getFlashState('mob-9', makeA11y(true, 1.0));
    const satHalf = horde.getFlashState('mob-9', makeA11y(true, 0.5));
    expect(satFull.suppressedStrobe).toBe(true);
    expect(satHalf.suppressedStrobe).toBe(true);
    expect(satFull.nonFlashCueAlpha).toBeCloseTo(satHalf.nonFlashCueAlpha, 8);
    expect(satFull.nonFlashCueAlpha).toBeLessThanOrEqual(0.16);
    expect(satFull.nonFlashCueAlpha).toBeGreaterThan(0.01);
  });

  it('[R30-F2 · P1 · Cat 4 掉帧/60Hz GC] RenderInterpolationTracker makes 0 Map iterator / inline closure allocations across 60Hz entity churn + clear(), pools TrackedVec2, and preserves exact interpolation', () => {
    // 1. Source guard: zero for-of on prevAshers/prevProjectiles/map and zero inline .forEach(( closures
    const source = readFileSync(RENDER_INTERP_SRC_PATH, 'utf8');
    expect(
      /for\s*\([^)]*\bof\s+(?:map|this\.prevAshers|this\.prevProjectiles)\b/.test(source),
      'renderInterpolation.ts must not use for-of Map iteration on the 60Hz hot path',
    ).toBe(false);
    expect(
      /\.forEach\(\s*\(/.test(source),
      'renderInterpolation.ts must not allocate inline arrow closures inside .forEach()',
    ).toBe(false);

    const tracker = new RenderInterpolationTracker();
    const internal = tracker as unknown as {
      prevAshers: Map<number, { x: number; y: number; gen: number }>;
      prevProjectiles: Map<number, { x: number; y: number; gen: number }>;
      pointPool: Array<{ x: number; y: number; gen: number }>;
    };

    // Seed initial batch of entities and record their TrackedVec2 object identities
    let nextAsherId = 1;
    let nextProjId = 1;
    const ashers: Asher[] = [];
    const projectiles: Projectile[] = [];
    for (let i = 0; i < 24; i += 1) {
      ashers.push(makeMockAsher(nextAsherId++, 80 + i * 16, 140 + (i % 6) * 28));
      projectiles.push(makeMockProjectile(nextProjId++, 100 + i * 14, 760 - (i % 5) * 22));
    }
    tracker.captureBeforeTick(makeMockSim(ashers, projectiles, -Math.PI / 2, 0));

    const initialRefs = new Set<object>();
    for (let i = 0; i < 10; i += 1) {
      const aRef = internal.prevAshers.get(ashers[i]!.id);
      const pRef = internal.prevProjectiles.get(projectiles[i]!.id);
      expect(aRef).toBeDefined();
      expect(pRef).toBeDefined();
      initialRefs.add(aRef!);
      initialRefs.add(pRef!);
    }

    // 2. Runtime zero-iterator & pre-bound callback identity verification across 60 churn ticks
    const iterSpy = vi.spyOn(Map.prototype, Symbol.iterator);
    const entriesSpy = vi.spyOn(Map.prototype, 'entries');
    const keysSpy = vi.spyOn(Map.prototype, 'keys');
    const valuesSpy = vi.spyOn(Map.prototype, 'values');
    const asherForEachSpy = vi.spyOn(internal.prevAshers, 'forEach');
    const projForEachSpy = vi.spyOn(internal.prevProjectiles, 'forEach');

    let recycledHits = 0;
    for (let tick = 0; tick < 60; tick += 1) {
      // Remove 6 oldest entities & spawn 6 brand-new IDs every single tick -> forces pruning every tick!
      ashers.splice(0, 6);
      projectiles.splice(0, 6);
      for (const a of ashers) {
        a.y += 1.5;
      }
      for (const p of projectiles) {
        p.y -= 15;
      }
      const spawnedAsherIds: number[] = [];
      const spawnedProjIds: number[] = [];
      for (let k = 0; k < 6; k += 1) {
        const aid = nextAsherId++;
        const pid = nextProjId++;
        spawnedAsherIds.push(aid);
        spawnedProjIds.push(pid);
        ashers.push(makeMockAsher(aid, 90 + k * 50, 120 + tick));
        projectiles.push(makeMockProjectile(pid, 110 + k * 45, 800));
      }

      tracker.captureBeforeTick(
        makeMockSim(ashers, projectiles, -Math.PI / 2 + tick * 0.01, (tick % 4) * 0.2),
      );

      expect(tracker.getTrackedAsherCount()).toBe(ashers.length);
      expect(tracker.getTrackedProjectileCount()).toBe(projectiles.length);

      if (tick === 1) {
        for (const aid of spawnedAsherIds) {
          const ref = internal.prevAshers.get(aid);
          if (ref !== undefined && initialRefs.has(ref)) {
            recycledHits += 1;
          }
        }
        for (const pid of spawnedProjIds) {
          const ref = internal.prevProjectiles.get(pid);
          if (ref !== undefined && initialRefs.has(ref)) {
            recycledHits += 1;
          }
        }
      }
    }

    expect(iterSpy, '60Hz captureBeforeTick must make 0 Map[Symbol.iterator] calls').toHaveBeenCalledTimes(0);
    expect(entriesSpy, '60Hz captureBeforeTick must make 0 Map.entries() calls').toHaveBeenCalledTimes(0);
    expect(keysSpy, '60Hz captureBeforeTick must make 0 Map.keys() calls').toHaveBeenCalledTimes(0);
    expect(valuesSpy, '60Hz captureBeforeTick must make 0 Map.values() calls').toHaveBeenCalledTimes(0);

    // Pruning actually ran on every churn tick and reused the exact same pre-bound callback reference
    expect(asherForEachSpy.mock.calls.length).toBe(60);
    expect(projForEachSpy.mock.calls.length).toBe(60);
    const firstAsherPruneCb = asherForEachSpy.mock.calls[0]![0];
    const firstProjPruneCb = projForEachSpy.mock.calls[0]![0];
    for (let i = 1; i < 60; i += 1) {
      expect(asherForEachSpy.mock.calls[i]![0]).toBe(firstAsherPruneCb);
      expect(projForEachSpy.mock.calls[i]![0]).toBe(firstProjPruneCb);
    }
    expect(recycledHits, 'newly spawned entities must reuse pooled TrackedVec2 entries').toBeGreaterThan(0);

    // 3. Exact interpolation accuracy check (tracked entity + newly spawned + turret angle/recoil)
    const trackedAsher = ashers[0]!;
    const prevY = trackedAsher.y;
    trackedAsher.y += 12;
    const out = { x: 0, y: 0 };
    tracker.getAsherPos(trackedAsher, 0.25, out);
    expect(out.x).toBeCloseTo(trackedAsher.x, 6);
    expect(out.y).toBeCloseTo(prevY + 3, 6);

    const trackedProj = projectiles[0]!;
    const prevProjY = trackedProj.y;
    trackedProj.y -= 20;
    tracker.getProjectilePos(trackedProj, 0.5, out);
    expect(out.y).toBeCloseTo(prevProjY - 10, 6);

    // Newly spawned entity back-projects 1 tick along velocity
    const brandNewAsher = makeMockAsher(999999, 270, 200, 0, 120);
    tracker.getAsherPos(brandNewAsher, 0, out);
    expect(out.y).toBeCloseTo(200 - 120 * FIXED_DT, 6);

    // Turret angle & recoil interpolation
    const lastAim = -Math.PI / 2 + 59 * 0.01;
    expect(tracker.getTurretAngle(lastAim + 0.4, 0.5)).toBeCloseTo(lastAim + 0.2, 6);
    const lastRecoil = (59 % 4) * 0.2;
    expect(tracker.getTurretRecoil(lastRecoil + 1, 0.5)).toBeCloseTo(lastRecoil + 0.5, 6);

    // 4. clear() recycles points using a single pre-bound callback identity and resets snapshot state
    asherForEachSpy.mockClear();
    projForEachSpy.mockClear();
    const poolBeforeClear = internal.pointPool.length;
    tracker.clear();
    expect(tracker.getTrackedAsherCount()).toBe(0);
    expect(tracker.getTrackedProjectileCount()).toBe(0);
    expect(internal.pointPool.length).toBeGreaterThan(poolBeforeClear);
    expect(internal.pointPool.length).toBeLessThanOrEqual(512);
    expect(asherForEachSpy).toHaveBeenCalledTimes(1);
    expect(projForEachSpy).toHaveBeenCalledTimes(1);
    const recycleCbA = asherForEachSpy.mock.calls[0]![0];
    const recycleCbP = projForEachSpy.mock.calls[0]![0];
    expect(recycleCbA).toBe(recycleCbP);

    // Second clear cycle reuses the exact same pre-bound recycle callback
    tracker.snap(makeMockSim(ashers.slice(0, 2), projectiles.slice(0, 2), -Math.PI / 2, 0));
    asherForEachSpy.mockClear();
    projForEachSpy.mockClear();
    tracker.clear();
    expect(asherForEachSpy.mock.calls[0]![0]).toBe(recycleCbA);
    expect(projForEachSpy.mock.calls[0]![0]).toBe(recycleCbA);

    // After clear(), hasSnapshot is false so getAsherPos / getTurretAngle return current state verbatim
    tracker.getAsherPos(brandNewAsher, 0, out);
    expect(out.x).toBe(brandNewAsher.x);
    expect(out.y).toBe(brandNewAsher.y);
    expect(tracker.getTurretAngle(0.75, 0)).toBe(0.75);
    expect(tracker.getTurretRecoil(0.5, 0)).toBe(0.5);

    expect(iterSpy).toHaveBeenCalledTimes(0);
    expect(entriesSpy).toHaveBeenCalledTimes(0);
    expect(keysSpy).toHaveBeenCalledTimes(0);
    expect(valuesSpy).toHaveBeenCalledTimes(0);
  });

  it('[R30-F5 · P2 · Cat 4 热路径分配] DamageNumberPool.setBounds reuses internal roadBoundsScratch with zero per-call object allocation and clean null/invalid/normalization handling', () => {
    // 1. Source guard: constructor and setBounds must use fillNormalizedRoadBounds (never allocating normalizeRoadBounds)
    const source = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    const ctorBody = extractMethodBody(source, 'constructor(');
    const setBoundsBody = extractMethodBody(source, 'setBounds(');
    expect(ctorBody).not.toContain('normalizeRoadBounds(');
    expect(setBoundsBody).not.toContain('normalizeRoadBounds(');
    expect(ctorBody).toContain('fillNormalizedRoadBounds(');
    expect(setBoundsBody).toContain('fillNormalizedRoadBounds(');

    // 2. Runtime identity reuse across repeated non-null setBounds calls (simulating AshtideScene damageBoundsScratch)
    const initial: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 782,
      orientation: 'vertical',
    };
    const pool = new DamageNumberPool({ jitterX: 0, jitterY: 0, handoffEnabled: false }, 20261201, initial);
    const firstRef = pool.bounds;
    expect(firstRef).not.toBeNull();
    expect(firstRef).toEqual(initial);
    // Must NOT alias caller's input object directly
    expect(firstRef).not.toBe(initial);

    // Repeated updates (including Boss HP bar, Law Badge, Warning Banner, inverted coords, orientation changes)
    const sequence: ReadonlyArray<{
      readonly input: RenderRoadBounds;
      readonly expected: RenderRoadBounds;
    }> = [
      {
        input: { left: 50, right: 490, top: 118, bottom: 782, orientation: 'vertical' },
        expected: { left: 50, right: 490, top: 118, bottom: 782, orientation: 'vertical' },
      },
      {
        input: { left: 50, right: 490, top: 140, bottom: 782, orientation: 'vertical' },
        expected: { left: 50, right: 490, top: 140, bottom: 782, orientation: 'vertical' },
      },
      {
        input: { left: 490, right: 50, top: 782, bottom: 294, orientation: 'horizontal' },
        expected: { left: 50, right: 490, top: 294, bottom: 782, orientation: 'horizontal' },
      },
      {
        input: { left: 60, right: 480, top: 90, bottom: 760 },
        expected: { left: 60, right: 480, top: 90, bottom: 760 },
      },
    ];

    for (const step of sequence) {
      pool.setBounds(step.input);
      expect(pool.bounds, 'setBounds must reuse exact roadBoundsScratch identity').toBe(firstRef);
      expect(pool.bounds).toEqual(step.expected);
    }

    // Self-aliasing setBounds(pool.bounds) preserves exact identity & values
    pool.setBounds(pool.bounds);
    expect(pool.bounds).toBe(firstRef);
    expect(pool.bounds).toEqual({ left: 60, right: 480, top: 90, bottom: 760 });

    // null -> returns null, then invalid NaN -> returns null, then valid -> reuses exact same scratch object
    pool.setBounds(null);
    expect(pool.bounds).toBeNull();

    pool.setBounds({ left: Number.NaN, right: 490, top: 66, bottom: 782, orientation: 'vertical' });
    expect(pool.bounds).toBeNull();

    pool.setBounds({ left: 50, right: 490, top: 294, bottom: 782, orientation: 'vertical' });
    expect(pool.bounds).toBe(firstRef);
    expect(pool.bounds).toEqual({
      left: 50,
      right: 490,
      top: 294,
      bottom: 782,
      orientation: 'vertical',
    });

    // Active damage numbers are still clamped cleanly when setBounds tightens top bound
    const spawned = pool.spawn({ x: 270, y: 120, damage: 42, isCrit: false, armorMitigated: false });
    expect(spawned.y).toBeGreaterThanOrEqual(294);

    // Null-initialized pool also reuses scratch cleanly once bounds are set
    const nullPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261202, null);
    expect(nullPool.bounds).toBeNull();
    nullPool.setBounds({ left: 50, right: 490, top: 100, bottom: 780, orientation: 'vertical' });
    const nullPoolRef = nullPool.bounds;
    expect(nullPoolRef).not.toBeNull();
    nullPool.setBounds({ left: 50, right: 490, top: 160, bottom: 780, orientation: 'vertical' });
    expect(nullPool.bounds).toBe(nullPoolRef);
    expect(nullPool.bounds!.top).toBe(160);
  });

  it('[R19-AUD-2] lerpScalar and lerpAngleRad stay finite when curr - prev overflows IEEE-754', () => {
    expect(lerpScalar(-1e308, 1e308, 0)).toBe(-1e308);
    expect(lerpScalar(-1e308, 1e308, 0.5)).toBe(0);
    expect(lerpScalar(-1e308, 1e308, 1)).toBe(1e308);
    expect(lerpScalar(Number.MAX_VALUE, Number.MAX_VALUE, 0.5)).toBe(Number.MAX_VALUE);

    expect(lerpAngleRad(-1e308, 1e308, 0)).toBe(-1e308);
    expect(lerpAngleRad(-1e308, 1e308, 1)).toBe(1e308);
    expect(Number.isFinite(lerpAngleRad(-1e308, 1e308, 0.5))).toBe(true);
    expect(lerpAngleRad(-0.5, 0.5, 0.5)).toBeCloseTo(0, 8);
  });

  it('[C4b · P1/P2] RenderInterpolationTracker.getAsherPos and getProjectilePos match lerpScalar bit-for-bit across overflow, boundary alpha, non-exact IEEE-754 endpoints, signed-zero, and non-finite inputs', () => {
    const tracker = new RenderInterpolationTracker();
    const out = { x: 0, y: 0 };

    const coordPairs: ReadonlyArray<readonly [number, number]> = [
      // [R19-AUD-2] IEEE-754 difference overflow pairs
      [-1e308, 1e308],
      [1e308, -1e308],
      [Number.MAX_VALUE, Number.MAX_VALUE],
      [-Number.MAX_VALUE, Number.MAX_VALUE],
      // Ordinary highway coordinates where prev + (curr - prev) * 1 !== curr in IEEE-754
      [500, 100.7],
      [780, 100.1],
      [100, 0.1],
      [1e16, 1],
      [0.1, 0.3],
      // Signed-zero parity pairs
      [-0, -0],
      [-0, 0],
      [0, -0],
      [-0, 10],
      [10, -0],
      [-0, -Number.MIN_VALUE],
      // Non-finite fallback pairs
      [Number.NaN, 50],
      [50, Number.NaN],
      [Number.POSITIVE_INFINITY, 50],
      [50, Number.NEGATIVE_INFINITY],
      [Number.NaN, Number.NaN],
    ];

    const alphas: ReadonlyArray<number> = [
      -0.5,
      -0,
      0,
      0.25,
      0.5,
      0.75,
      0.9999999999999999,
      1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (let i = 0; i < coordPairs.length; i += 1) {
      const [px, cx] = coordPairs[i]!;
      const [py, cy] = coordPairs[(i + 5) % coordPairs.length]!;

      const asher = makeMockAsher(1000 + i, px, py);
      const proj = makeMockProjectile(2000 + i, px, py);
      tracker.captureBeforeTick(makeMockSim([asher], [proj]));

      asher.x = cx;
      asher.y = cy;
      proj.x = cx;
      proj.y = cy;

      for (const alpha of alphas) {
        const expX = lerpScalar(px, cx, alpha);
        const expY = lerpScalar(py, cy, alpha);

        tracker.getAsherPos(asher, alpha, out);
        expect(
          Object.is(out.x, expX),
          `getAsherPos.x mismatch for (${Object.is(px, -0) ? '-0' : px}, ${Object.is(cx, -0) ? '-0' : cx}, alpha=${alpha}): got ${Object.is(out.x, -0) ? '-0' : out.x}, expected ${Object.is(expX, -0) ? '-0' : expX}`,
        ).toBe(true);
        expect(
          Object.is(out.y, expY),
          `getAsherPos.y mismatch for (${Object.is(py, -0) ? '-0' : py}, ${Object.is(cy, -0) ? '-0' : cy}, alpha=${alpha}): got ${Object.is(out.y, -0) ? '-0' : out.y}, expected ${Object.is(expY, -0) ? '-0' : expY}`,
        ).toBe(true);

        if (Number.isFinite(px) && Number.isFinite(cx)) {
          const loX = Math.min(px, cx);
          const hiX = Math.max(px, cx);
          expect(out.x).toBeGreaterThanOrEqual(loX);
          expect(out.x).toBeLessThanOrEqual(hiX);
        }

        tracker.getProjectilePos(proj, alpha, out);
        expect(
          Object.is(out.x, expX),
          `getProjectilePos.x mismatch for (${Object.is(px, -0) ? '-0' : px}, ${Object.is(cx, -0) ? '-0' : cx}, alpha=${alpha}): got ${Object.is(out.x, -0) ? '-0' : out.x}, expected ${Object.is(expX, -0) ? '-0' : expX}`,
        ).toBe(true);
        expect(
          Object.is(out.y, expY),
          `getProjectilePos.y mismatch for (${Object.is(py, -0) ? '-0' : py}, ${Object.is(cy, -0) ? '-0' : cy}, alpha=${alpha}): got ${Object.is(out.y, -0) ? '-0' : out.y}, expected ${Object.is(expY, -0) ? '-0' : expY}`,
        ).toBe(true);
      }
    }
  });
});
