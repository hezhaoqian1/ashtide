import type Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  DamageNumberPool,
  FeedbackPipeline,
  HitFlashController,
  HitstopController,
  PALETTE,
  ParticleBudgetPool,
  ScreenShakeController,
  adaptSimStateToRenderSnapshot,
  clamp01,
  computeDamageNumberHandoffMs,
  countDamageNumberOverlaps,
  createHitMomentPreviewFrame,
  createIdentityAdapter,
  createSimPresentationAdapter,
  createStaticPreviewFrame,
  mapKillEnemyKind,
  mapWeaponKind,
  normalizeAccessibility,
  normalizeFeelConfig,
  renderBattleCanvas,
  resolveHitFlashDurationMs,
} from '../src/render/index';
import type { DamageNumberItem, RenderSimEvent } from '../src/render/index';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';
import { createSimState, stepSim } from '../src/sim/index';
import type { AsherArchetype, SimEvent, SimPhase } from '../src/sim/types';

interface TextDrawOp {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fillStyle: string;
  readonly opIndex: number;
}

interface PanelBounds {
  readonly minX: number;
  readonly maxX: number;
}

interface CanvasRecording {
  readonly fillStyles: string[];
  readonly strokeStyles: string[];
  readonly strokeTexts: string[];
  readonly fillTexts: string[];
  readonly textOps: readonly TextDrawOp[];
  readonly hudPanels: readonly PanelBounds[];
  readonly opLog: readonly string[];
  readonly cameraTransforms: number;
  readonly saveDepth: number;
  readonly minSaveDepth: number;
  readonly nanCalls: number;
  readonly maxBossStrokeWidth: number;
}

function createMockCanvasContext(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly record: CanvasRecording;
} {
  const fillStyles: string[] = [];
  const strokeStyles: string[] = [];
  const strokeTexts: string[] = [];
  const fillTexts: string[] = [];
  const textOps: TextDrawOp[] = [];
  const hudPanels: PanelBounds[] = [];
  const opLog: string[] = [];
  let nanCalls = 0;
  let saveDepth = 0;
  let minSaveDepth = 0;
  let cameraTransforms = 0;
  let maxBossStrokeWidth = 0;

  interface CtxState {
    fillStyle: string;
    strokeStyle: string;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    globalAlpha: number;
    tx: number;
    ty: number;
  }

  let state: CtxState = {
    fillStyle: '#INITIAL_FILL',
    strokeStyle: '#INITIAL_STROKE',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    tx: 0,
    ty: 0,
  };
  const stack: CtxState[] = [];
  let pathXs: number[] = [];

  const checkFinite = (...nums: number[]): void => {
    for (const n of nums) {
      if (!Number.isFinite(n)) {
        nanCalls += 1;
      }
    }
  };

  const stub = {
    get fillStyle(): string {
      return state.fillStyle;
    },
    set fillStyle(value: string) {
      state.fillStyle = value;
    },
    get strokeStyle(): string {
      return state.strokeStyle;
    },
    set strokeStyle(value: string) {
      state.strokeStyle = value;
    },
    get lineWidth(): number {
      return state.lineWidth;
    },
    set lineWidth(value: number) {
      state.lineWidth = value;
    },
    get lineCap(): string {
      return state.lineCap;
    },
    set lineCap(value: string) {
      state.lineCap = value;
    },
    get lineJoin(): string {
      return state.lineJoin;
    },
    set lineJoin(value: string) {
      state.lineJoin = value;
    },
    get globalAlpha(): number {
      return state.globalAlpha;
    },
    set globalAlpha(value: number) {
      state.globalAlpha = value;
    },
    font: '12px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save(): void {
      stack.push({ ...state });
      saveDepth += 1;
    },
    restore(): void {
      saveDepth -= 1;
      if (saveDepth < minSaveDepth) {
        minSaveDepth = saveDepth;
      }
      const prev = stack.pop();
      if (prev) {
        state = prev;
      }
    },
    translate(x: number, y: number): void {
      checkFinite(x, y);
      if (saveDepth === 2) {
        cameraTransforms += 1;
      }
      state.tx += x;
      state.ty += y;
    },
    rotate(a: number): void {
      checkFinite(a);
      if (saveDepth === 2) {
        cameraTransforms += 1;
      }
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
    },
    beginPath(): void {
      pathXs = [];
    },
    closePath(): void {},
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
      pathXs.push(x);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
      pathXs.push(x);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
      pathXs.push(cpx, x);
    },
    arc(x: number, y: number, r: number, start: number, end: number): void {
      checkFinite(x, y, r, start, end);
    },
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rot: number,
      start: number,
      end: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, start, end);
    },
    setLineDash(): void {},
    fill(): void {
      fillStyles.push(state.fillStyle);
      opLog.push(`fill:${state.fillStyle}`);
      if (state.fillStyle === PALETTE.hud.panelBg && pathXs.length > 0) {
        hudPanels.push({
          minX: Math.min(...pathXs),
          maxX: Math.max(...pathXs),
        });
      }
    },
    stroke(): void {
      strokeStyles.push(state.strokeStyle);
      opLog.push(`stroke:${state.strokeStyle}`);
      if (state.strokeStyle === PALETTE.enemies.boss.rim) {
        maxBossStrokeWidth = Math.max(maxBossStrokeWidth, state.lineWidth);
      }
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      fillStyles.push(state.fillStyle);
      opLog.push(`fillRect:${state.fillStyle}`);
    },
    strokeText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      strokeTexts.push(text);
    },
    fillText(text: string, x: number, y: number): void {
      checkFinite(x, y);
      const opIndex = opLog.length;
      opLog.push(`fillText:${text}`);
      fillTexts.push(text);
      textOps.push({
        text,
        x: state.tx + x,
        y: state.ty + y,
        fillStyle: state.fillStyle,
        opIndex,
      });
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    record: {
      fillStyles,
      strokeStyles,
      strokeTexts,
      fillTexts,
      textOps,
      hudPanels,
      opLog,
      get cameraTransforms(): number {
        return cameraTransforms;
      },
      get saveDepth(): number {
        return saveDepth;
      },
      get minSaveDepth(): number {
        return minSaveDepth;
      },
      get nanCalls(): number {
        return nanCalls;
      },
      get maxBossStrokeWidth(): number {
        return maxBossStrokeWidth;
      },
    },
  };
}

describe('contracts & config helpers', () => {
  it('createIdentityAdapter returns snapshot as-is and shallow-copies events', () => {
    const adapter = createIdentityAdapter();
    const frame = createHitMomentPreviewFrame();
    expect(adapter.toRenderSnapshot(frame.snapshot)).toBe(frame.snapshot);
    const copied = adapter.toRenderEvents(frame.events);
    expect(copied).toEqual(frame.events);
    expect(copied).not.toBe(frame.events);
  });

  it('simPresentationAdapter maps all archetypes, phases, weapons, and events with state context', () => {
    const adapter = createSimPresentationAdapter();
    const sim = createSimState(20261129, { totalTides: 12 });

    // Exercise all 6 SimPhase mappings (including intermission -> combat)
    const phaseMap: ReadonlyArray<readonly [SimPhase, string]> = [
      ['combat', 'combat'],
      ['intermission', 'combat'],
      ['upgrade', 'upgrade'],
      ['boss_intro', 'boss_intro'],
      ['victory', 'victory'],
      ['defeat', 'defeat'],
    ];
    for (const [simPhase, expected] of phaseMap) {
      sim.phase = simPhase;
      expect(adapter.toRenderSnapshot(sim).phase).toBe(expected);
    }
    sim.phase = 'combat';

    // Exercise weapon ID mappings including scatter_gun and unknown fallback
    const weaponCases: ReadonlyArray<readonly [string, string]> = [
      ['heavy_cannon', 'heavy_cannon'],
      ['ridgebreaker', 'heavy_cannon'],
      ['scattergun', 'scattergun'],
      ['scatter_gun', 'scattergun'],
      ['pierce_lance', 'pierce_lance'],
      ['boomerang_blade', 'boomerang_blade'],
      ['incendiary_mortar', 'incendiary_mortar'],
      ['cinderlob', 'incendiary_mortar'],
      ['autocannon', 'autocannon'],
      ['ashrain', 'autocannon'],
      ['unknown_proto', 'autocannon'],
    ];
    for (const [weaponId, expected] of weaponCases) {
      sim.turret.spec = { ...sim.turret.spec, id: weaponId };
      expect(adapter.toRenderSnapshot(sim).turret.weaponId).toBe(expected);
    }

    // Exercise all 6 AsherArchetype mappings + cached entity archetype lookup for kill
    const archetypes: ReadonlyArray<readonly [AsherArchetype, boolean, string]> = [
      ['crawler', false, 'crawler'],
      ['sprinter', false, 'rusher'],
      ['armored', false, 'armored'],
      ['splitter', false, 'splitter'],
      ['spitter', false, 'spitter'],
      ['warden', false, 'boss'],
      ['crawler', true, 'boss'],
    ];
    sim.tide = 10;
    sim.turret.heat = 82;
    sim.turret.spec = { ...sim.turret.spec, id: 'scatter_gun', maxHeat: 120 };
    sim.ashers = archetypes.map(([archetype, isBoss], idx) => ({
      id: 100 + idx,
      kind: `custom_unit_${idx}`,
      name: `u${idx}`,
      archetype,
      x: 200 + idx * 20,
      y: 300,
      vx: 0,
      vy: 40,
      radius: 18,
      hp: 50,
      maxHp: 50,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0.2,
      speed: 40,
      contactDamage: 10,
      reward: 10,
      isBoss,
      formIndex: 0,
      hitFlashMs: 0,
    }));
    const snap = adapter.toRenderSnapshot(sim);
    expect(snap.enemies.map((e) => e.kind)).toEqual(archetypes.map(([, , expected]) => expected));

    // Exercise all 9 SimEvent variants using cached context (1-arg call) and explicit overrides
    const allEvents: readonly SimEvent[] = [
      { type: 'fire', tick: 1, weaponId: 'scatter_gun', muzzleX: 270, muzzleY: 826, angle: -Math.PI / 2, heatRatio: 0.5 },
      { type: 'hit', tick: 1, targetId: 101, x: 220, y: 300, damage: 24, isCrit: false, shieldDamage: 0, hpDamage: 24, armorMitigated: 0, hardness: 0, piercedCount: 0, angle: -Math.PI / 2, flashMs: 80 },
      { type: 'hit', tick: 1, targetId: 102, x: 240, y: 300, damage: 12, isCrit: false, shieldDamage: 12, hpDamage: 0, armorMitigated: 8, hardness: 1, piercedCount: 1, angle: -Math.PI / 2, flashMs: 36 },
      { type: 'kill', tick: 1, targetId: 101, kind: 'custom_unit_1', x: 220, y: 300, radius: 18, angle: -Math.PI / 2, overkillDamage: 4, isCrit: false, isBoss: false, isSplit: false, reward: 10 },
      { type: 'kill', tick: 1, targetId: 999, kind: 'ash_spitter_v2', x: 260, y: 300, radius: 18, angle: -Math.PI / 2, overkillDamage: 0, isCrit: false, isBoss: false, isSplit: false, reward: 10 },
      { type: 'overheat', tick: 1, entered: true },
      { type: 'overheat', tick: 1, entered: false },
      { type: 'turret_hit', tick: 1, targetId: 100, damage: 12, remainingHp: 88, sourceX: 270, sourceY: 820 },
      { type: 'tide_start', tick: 1, tide: 10, totalTides: 12, isBossTide: true },
      { type: 'tide_clear', tick: 1, tide: 10 },
      { type: 'boss_spawn', tick: 1, bossId: 500, name: '执潮者', formIndex: 2, x: 270, y: 120 },
      { type: 'run_end', tick: 1, outcome: 'victory', finalTide: 12, kills: 40, score: 1000 },
    ];
    const mapped = adapter.toRenderEvents(allEvents);
    expect(mapped.length).toBe(10); // overheat(entered:false) and run_end omitted
    expect(mapped[0]).toMatchObject({ type: 'fire', weaponId: 'scattergun' });
    expect(mapped[1]).toMatchObject({ type: 'hit', armorMitigated: false });
    expect(mapped[2]).toMatchObject({ type: 'hit', armorMitigated: true });
    expect(mapped[3]).toMatchObject({ type: 'kill', kind: 'rusher' }); // resolved via cached snapshot map
    expect(mapped[4]).toMatchObject({ type: 'kill', kind: 'spitter' }); // fallback mapKillEnemyKind
    expect(mapped[5]).toMatchObject({ type: 'overheat', x: 270, y: 860, heat: 82, maxHeat: 120 });
    expect(mapped[6]).toMatchObject({ type: 'turret_hit', x: 270, y: 860, angle: Math.PI / 2 });
    expect(mapped[7]).toMatchObject({ type: 'tide_start', tide: 10, totalTides: 12 });
    expect(mapped[8]).toMatchObject({ type: 'tide_clear', tide: 10, totalTides: 12 });
    expect(mapped[9]).toMatchObject({ type: 'boss_spawn', targetId: '500', tide: 10 });

    // Without state context, turret_hit gracefully falls back to downward impact angle Math.PI / 2 (never 0)
    const statelessAdapter = createSimPresentationAdapter();
    const statelessEvents = statelessAdapter.toRenderEvents([
      { type: 'turret_hit', tick: 2, targetId: 1, damage: 10, remainingHp: 90, sourceX: 200, sourceY: 820 },
    ]);
    expect(statelessEvents[0]).toMatchObject({ type: 'turret_hit', angle: Math.PI / 2 });
    expect(mapKillEnemyKind('unknown_id', false, true)).toBe('splitter');
    expect(mapKillEnemyKind('warden_mk2', false, false)).toBe('boss');

    // End-to-end live sim -> adapter -> FeedbackPipeline -> renderBattleCanvas smoke test
    const liveSim = createSimState(20261129);
    const liveAdapter = createSimPresentationAdapter();
    const livePipeline = new FeedbackPipeline({ seed: 20261129 });
    let hitObserved = false;
    for (let tick = 0; tick < 180; tick += 1) {
      const target = liveSim.ashers[0];
      const events = stepSim(liveSim, {
        aimX: target ? target.x : 270,
        aimY: target ? target.y : 200,
        holdFire: true,
      });
      const renderSnap = liveAdapter.toRenderSnapshot(liveSim);
      livePipeline.setRoadBounds(renderSnap.road);
      const renderEvs = liveAdapter.toRenderEvents(events, liveSim);
      if (renderEvs.some((e) => e.type === 'hit')) {
        hitObserved = true;
      }
      livePipeline.ingest(renderEvs);
      livePipeline.step(1000 / 60);
    }
    expect(hitObserved).toBe(true);
    const mock = createMockCanvasContext();
    renderBattleCanvas(mock.ctx, liveAdapter.toRenderSnapshot(liveSim), livePipeline, {
      showMinimalHud: true,
    });
    expect(mock.record.nanCalls).toBe(0);
    expect(mock.record.saveDepth).toBe(0);
  });

  it('mapWeaponKind, mapKillEnemyKind, and simAdapter cover all 6 turret IDs, data ashling IDs, and overheat_blast/upgrade events', () => {
    const weaponCases: ReadonlyArray<readonly [string, string]> = [
      ['ridgebreaker', 'heavy_cannon'],
      ['ashrain', 'autocannon'],
      ['cinderlob', 'incendiary_mortar'],
      ['mawbore', 'scattergun'],
      ['ashlance', 'pierce_lance'],
      ['tidereel', 'boomerang_blade'],
      ['heavy_cannon', 'heavy_cannon'],
      ['autocannon', 'autocannon'],
      ['scattergun', 'scattergun'],
      ['scatter_gun', 'scattergun'],
      ['pierce_lance', 'pierce_lance'],
      ['boomerang_blade', 'boomerang_blade'],
      ['incendiary_mortar', 'incendiary_mortar'],
      ['MawBore', 'scattergun'],
      ['unknown_proto', 'autocannon'],
      ['', 'autocannon'],
    ];
    for (const [weaponId, expected] of weaponCases) {
      expect(mapWeaponKind(weaponId)).toBe(expected);
    }

    const killKindCases: ReadonlyArray<readonly [string, boolean, boolean, string]> = [
      ['cinder-dart', false, false, 'rusher'],
      ['slag-carapace', false, false, 'armored'],
      ['ash-mite', false, false, 'rusher'],
      ['fissure-husk', false, false, 'splitter'],
      ['ember-spitter', false, false, 'spitter'],
      ['ash-dragger', false, false, 'crawler'],
      ['warden_mk2', false, false, 'boss'],
      ['ash_sprinter', false, false, 'rusher'],
      ['ash_armored', false, false, 'armored'],
      ['ash_splitter', false, false, 'splitter'],
      ['ash_spitter_v2', false, false, 'spitter'],
      ['ash_crawler', false, false, 'crawler'],
      ['cinder-dart', true, false, 'boss'],
      // @tide-core [R61-D4]: ec38cb6 fission elites (isSplit=true) retain true species kill-burst archetype
      ['ash-dragger', false, true, 'crawler'],
    ];
    for (const [kind, isBoss, isSplit, expected] of killKindCases) {
      expect(mapKillEnemyKind(kind, isBoss, isSplit)).toBe(expected);
    }

    const adapter = createSimPresentationAdapter();
    const sim = createSimState(20261129);
    sim.turret.heat = 100;
    for (const [id, expected] of [
      ['mawbore', 'scattergun'],
      ['ashlance', 'pierce_lance'],
      ['tidereel', 'boomerang_blade'],
    ] as const) {
      sim.turret.spec = { ...sim.turret.spec, id };
      expect(adapter.toRenderSnapshot(sim).turret.weaponId).toBe(expected);
    }

    const extraEvents: readonly SimEvent[] = [
      { type: 'overheat_blast', tick: 12, x: 270, y: 820, radius: 135, hitCount: 3 },
      {
        type: 'upgrade_offered',
        tick: 13,
        tide: 1,
        choices: [
          { id: 'c1', name: '过热冲击波', category: '炮体改造', summary: '过热触发冲击波' },
        ],
      },
      {
        type: 'upgrade_picked',
        tick: 14,
        tide: 1,
        cardId: 'c1',
        cardName: '过热冲击波',
        choiceIndex: 0,
      },
    ];
    const mappedExtra = adapter.toRenderEvents(extraEvents, sim);
    expect(mappedExtra).toEqual([
      {
        type: 'overheat',
        x: 270,
        y: 820,
        heat: 100,
        maxHeat: sim.turret.spec.maxHeat,
      },
    ]);
  });

  it('clamp01 and normalizers safely bound NaN, Infinity, and out-of-range values', () => {
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(2.5)).toBe(1);

    const acc = normalizeAccessibility({
      shakeEnabled: false,
      shakeIntensity: Number.NaN,
      flashIntensity: 5,
    });
    expect(acc.shakeEnabled).toBe(false);
    // [Audit R6-4] Explicit NaN / ±Infinity intensities fail closed to 0 (never escalate to 100%)
    expect(acc.shakeIntensity).toBe(0);
    expect(acc.flashEnabled).toBe(true);
    expect(acc.flashIntensity).toBe(1);

    const cfg = normalizeFeelConfig({
      hitFlash: { softDurationMs: 24, hardDurationMs: 120 },
      hitstop: { minMs: 30, maxMs: 10, scale: -3 },
      particles: { maxParticles: 0 },
      screenShake: { normalMaxOffsetPx: 8, heavyMaxOffsetPx: 4 },
    });
    expect(cfg.hitFlash.softDurationMs).toBe(24);
    expect(cfg.hitFlash.hardDurationMs).toBeLessThanOrEqual(cfg.hitFlash.softDurationMs);
    expect(resolveHitFlashDurationMs(1, true, { ...DEFAULT_FEEL_CONFIG.hitFlash, softDurationMs: 40, hardDurationMs: 120 })).toBeLessThanOrEqual(40);
    expect(cfg.hitstop.maxMs).toBe(30);
    expect(cfg.hitstop.scale).toBe(0);
    expect(cfg.particles.maxParticles).toBe(1);
    expect(cfg.screenShake.heavyMaxOffsetPx).toBe(8);
  });
});

describe('HitFlashController (受击闪白)', () => {
  it('shortens flash duration monotonically from soft (100ms) to hard (32ms)', () => {
    const softMs = resolveHitFlashDurationMs(0, false, DEFAULT_FEEL_CONFIG);
    const midMs = resolveHitFlashDurationMs(0.56, false, DEFAULT_FEEL_CONFIG);
    const hardMs = resolveHitFlashDurationMs(1, false, DEFAULT_FEEL_CONFIG);

    expect(softMs).toBe(100);
    expect(midMs).toBe(62);
    expect(hardMs).toBe(32);
    expect(softMs).toBeGreaterThan(midMs);
    expect(midMs).toBeGreaterThan(hardMs);

    const mitigatedSoftMs = resolveHitFlashDurationMs(0.1, true, DEFAULT_FEEL_CONFIG);
    expect(mitigatedSoftMs).toBeLessThan(midMs);
    expect(mitigatedSoftMs).toBeGreaterThanOrEqual(32);
  });

  it('expires hard targets strictly sooner than soft targets', () => {
    const flash = new HitFlashController();
    flash.trigger('soft', 0, false);
    flash.trigger('hard', 1, true);

    expect(flash.getFlashState('soft').durationMs).toBe(100);
    expect(flash.getFlashState('hard').durationMs).toBe(32);

    flash.update(34);
    expect(flash.getFlashState('hard').active).toBe(false);
    expect(flash.getFlashState('hard').alpha).toBe(0);
    expect(flash.getFlashState('soft').active).toBe(true);
    expect(flash.getFlashState('soft').alpha).toBeGreaterThan(0);

    flash.update(70);
    expect(flash.getFlashState('soft').active).toBe(false);
    expect(flash.activeCount).toBe(0);
  });

  it('strictly zeroes flash alpha when accessibility disables flash or sets intensity to 0', () => {
    const flash = new HitFlashController();
    flash.trigger('enemy-1', 0.1, false);

    const enabled = flash.getFlashState('enemy-1', DEFAULT_ACCESSIBILITY);
    expect(enabled.active).toBe(true);
    expect(enabled.alpha).toBeGreaterThan(0.8);
    expect(enabled.nonFlashCueAlpha).toBe(0);

    const disabled = flash.getFlashState('enemy-1', {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: false,
      flashIntensity: 1,
    });
    expect(disabled.active).toBe(true);
    expect(disabled.alpha).toBe(0);
    expect(disabled.nonFlashCueAlpha).toBeGreaterThan(0);

    const zeroIntensity = flash.getFlashState('enemy-1', {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 0,
    });
    expect(zeroIntensity.alpha).toBe(0);
    expect(zeroIntensity.nonFlashCueAlpha).toBeGreaterThan(0);

    const halfIntensity = flash.getFlashState('enemy-1', {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 0.5,
    });
    expect(halfIntensity.alpha).toBeCloseTo(enabled.alpha * 0.5, 5);
  });

  it('clears target flash immediately on kill and ignores invalid inputs', () => {
    const flash = new HitFlashController();
    flash.trigger('victim', 0, false);
    expect(flash.activeCount).toBe(1);

    flash.clearTarget('victim');
    expect(flash.activeCount).toBe(0);
    expect(flash.getFlashState('victim').active).toBe(false);
    expect(flash.getFlashState('victim').alpha).toBe(0);

    flash.trigger('safe', Number.NaN, false);
    flash.update(-50);
    flash.update(Number.NaN);
    flash.update(Number.POSITIVE_INFINITY);
    expect(flash.getFlashState('safe').active).toBe(true);
    expect(flash.getFlashState('safe').progress).toBe(0);

    // Rapid hard graze does not shorten an ongoing longer soft flash
    flash.reset();
    flash.trigger('layered', 0, false); // 100ms
    flash.update(10); // 90ms remaining
    const refreshedMs = flash.trigger('layered', 1, true); // 32ms new, 90ms remaining -> keeps 90ms
    expect(refreshedMs).toBe(90);
  });
});

describe('HitstopController (30~60ms 顿帧与防连发冷却)', () => {
  it('enforces default durations strictly within [30, 60]ms and clamps out-of-range overrides', () => {
    const cases = [
      ['armored', 30],
      ['normal', 32],
      ['crit', 48],
      ['kill', 56],
      ['boss_kill', 60],
    ] as const;

    for (const [kind, expectedMs] of cases) {
      const ctrl = new HitstopController();
      expect(ctrl.trigger(kind)).toBe(true);
      expect(ctrl.remainingMs).toBe(expectedMs);
      expect(ctrl.remainingMs).toBeGreaterThanOrEqual(30);
      expect(ctrl.remainingMs).toBeLessThanOrEqual(60);
    }

    const clampedCtrl = new HitstopController({
      normalMs: 5,
      killMs: 250,
      critMs: 180,
      minMs: 30,
      maxMs: 60,
    });
    expect(clampedCtrl.trigger('normal')).toBe(true);
    expect(clampedCtrl.remainingMs).toBe(30);
    clampedCtrl.reset();
    expect(clampedCtrl.trigger('kill')).toBe(true);
    expect(clampedCtrl.remainingMs).toBe(60);
    clampedCtrl.reset();
    expect(clampedCtrl.trigger('crit')).toBe(true);
    expect(clampedCtrl.remainingMs).toBe(60);
  });

  it('[Audit P2-1] honors configured bossKillMs=115 above regular maxMs=60 while still clamping normal/armored/crit/kill to maxMs', () => {
    const bossCtrl = new HitstopController({
      bossKillMs: 115,
      killMs: 140,
      critMs: 120,
      normalMs: 90,
      armoredMs: 85,
      minMs: 30,
      maxMs: 60,
    });
    expect(bossCtrl.trigger('boss_kill')).toBe(true);
    expect(bossCtrl.remainingMs).toBe(115);

    // Regular hitstop kinds remain strictly capped at maxMs = 60
    for (const kind of ['kill', 'crit', 'normal', 'armored'] as const) {
      bossCtrl.reset();
      expect(bossCtrl.trigger(kind)).toBe(true);
      expect(bossCtrl.remainingMs).toBe(60);
    }

    // Scale intensity still applies proportionally to bossKillMs=115
    const halfBossCtrl = new HitstopController({ bossKillMs: 115, scale: 0.5 });
    expect(halfBossCtrl.trigger('boss_kill')).toBe(true);
    expect(halfBossCtrl.remainingMs).toBeCloseTo(57.5, 5);
  });

  it('returns frozen: true and effectiveDtMs: 0 during freeze, then hands back exact remainder', () => {
    const ctrl = new HitstopController();
    ctrl.trigger('normal'); // 32ms

    const s1 = ctrl.advance(16);
    expect(s1.frozen).toBe(true);
    expect(s1.effectiveDtMs).toBe(0);
    expect(s1.freezeRemainingMs).toBe(16);
    expect(ctrl.isFrozen).toBe(true);

    const s2 = ctrl.advance(20);
    expect(s2.frozen).toBe(false);
    expect(s2.freezeRemainingMs).toBe(0);
    expect(s2.effectiveDtMs).toBe(4);
    expect(ctrl.isFrozen).toBe(false);
  });

  it('prevents normal rapid-fire stutter lock (90ms) while letting crit/kill preempt after 45ms', () => {
    const ctrl = new HitstopController();
    expect(ctrl.trigger('normal')).toBe(true);
    ctrl.advance(32); // freeze ends

    ctrl.advance(44); // 44ms live time (<45ms): neither normal nor crit may trigger
    expect(ctrl.trigger('normal')).toBe(false);
    expect(ctrl.trigger('crit')).toBe(false);

    ctrl.advance(2); // 46ms live time (>=45ms, <90ms): normal blocked, crit allowed
    expect(ctrl.trigger('normal')).toBe(false);
    expect(ctrl.trigger('crit')).toBe(true);
    expect(ctrl.remainingMs).toBe(48);

    ctrl.advance(48); // ends crit freeze
    ctrl.advance(89); // 89ms live time (<90ms): normal still blocked
    expect(ctrl.trigger('normal')).toBe(false);
    ctrl.advance(1); // 90ms live time: normal allowed again
    expect(ctrl.trigger('normal')).toBe(true);
    expect(ctrl.remainingMs).toBe(32);
  });

  it('allows same-frame priority upgrade without exceeding 60ms continuous freeze and respects enabled/scale', () => {
    const ctrl = new HitstopController();
    expect(ctrl.trigger('normal')).toBe(true);
    expect(ctrl.remainingMs).toBe(32);

    // Mid-freeze kill upgrades remaining freeze so total continuous freeze stays 56ms (not 16 + 56)
    ctrl.advance(16);
    expect(ctrl.remainingMs).toBe(16);
    expect(ctrl.trigger('kill')).toBe(true);
    expect(ctrl.remainingMs).toBe(40);

    // Lower-priority hit cannot extend or re-trigger while frozen
    expect(ctrl.trigger('normal')).toBe(false);
    expect(ctrl.remainingMs).toBe(40);

    const disabled = new HitstopController({ enabled: false });
    expect(disabled.trigger('boss_kill')).toBe(false);
    expect(disabled.advance(16)).toEqual({
      frozen: false,
      freezeRemainingMs: 0,
      effectiveDtMs: 16,
    });

    const halfScaled = new HitstopController({ scale: 0.5 });
    expect(halfScaled.trigger('crit')).toBe(true);
    expect(halfScaled.remainingMs).toBe(24);

    // Shrinking maxMs mid-freeze immediately clamps remaining freeze duration
    const liveCap = new HitstopController();
    expect(liveCap.trigger('boss_kill')).toBe(true);
    expect(liveCap.remainingMs).toBe(60);
    liveCap.setConfig({ maxMs: 35 });
    expect(liveCap.remainingMs).toBeLessThanOrEqual(35);
  });
});

describe('DamageNumberPool (分层清晰与防重叠排斥)', () => {
  it('distinguishes crit (32px #FFE066 + pop), normal (22px #F7F2E8), and armored (18px #9FB0C2)', () => {
    const pool = new DamageNumberPool(undefined, 12345);
    const armored = pool.spawn({
      x: 200,
      y: 200,
      damage: 14,
      isCrit: false,
      armorMitigated: true,
    });
    const normal = pool.spawn({
      x: 400,
      y: 200,
      damage: 45,
      isCrit: false,
      armorMitigated: false,
    });
    const crit = pool.spawn({
      x: 600,
      y: 200,
      damage: 162,
      isCrit: true,
      armorMitigated: false,
    });

    expect(armored.tier).toBe('armored');
    expect(armored.fontSizePx).toBe(20);
    expect(armored.color).toBe(PALETTE.damageNumber.armored);
    expect(armored.lifetimeMs).toBe(540);

    expect(normal.tier).toBe('normal');
    expect(normal.fontSizePx).toBe(26);
    expect(normal.color).toBe(PALETTE.damageNumber.normal);
    expect(normal.lifetimeMs).toBe(680);

    expect(crit.tier).toBe('crit');
    expect(crit.fontSizePx).toBe(28);
    expect(crit.color).toBe(PALETTE.damageNumber.crit);
    expect(crit.strokeColor).toBe(PALETTE.damageNumber.critStroke);
    expect(crit.text).toBe('162');
    expect(crit.scale).toBeCloseTo(1.28, 5);
    expect(crit.tiltRad).toBeLessThan(0);
    expect(crit.slashAlpha).toBe(1);
    expect(crit.lifetimeMs).toBe(720);

    // Crit spring overshoot: 1.28 -> dip below 1.0 (~0.94) -> settle to 1.0 by 120ms
    const startY = crit.y;
    pool.update(76);
    const midCrit = pool.getActive().find((item) => item.id === crit.id);
    expect(midCrit).toBeDefined();
    if (!midCrit) {
      throw new Error('Expected active crit damage number at 76ms');
    }
    expect(midCrit.scale).toBeLessThan(1);
    expect(midCrit.scale).toBeGreaterThanOrEqual(0.93);

    pool.update(54); // 130ms total (past 120ms pop & 130ms X-slash)
    const updatedCrit = pool.getActive().find((item) => item.id === crit.id);
    expect(updatedCrit).toBeDefined();
    if (!updatedCrit) {
      throw new Error('Expected active crit damage number after 130ms');
    }
    expect(updatedCrit.scale).toBeCloseTo(1, 5);
    expect(updatedCrit.y).toBeLessThan(startY);
    expect(updatedCrit.slashAlpha).toBe(0);

    // Armored expires at 540ms while crit stays visible until 720ms
    pool.update(420); // 550ms total
    expect(pool.getActive().some((item) => item.id === armored.id)).toBe(false);
    expect(pool.getActive().some((item) => item.id === crit.id)).toBe(true);

    pool.update(180); // 730ms total
    expect(pool.getActive().length).toBe(0);

    // Zero popDurationMs starts at scale=1 even when popScaleStart > 1
    const zeroPopPool = new DamageNumberPool(
      { normal: { popDurationMs: 0, popScaleStart: 1.5 } },
      54321,
    );
    const instant = zeroPopPool.spawn({
      x: 320,
      y: 260,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    expect(instant.scale).toBe(1);
  });

  it('separates rapid overlapping hits deterministically (|dx| >= 36 or |dy| >= 26) and enforces pool cap', () => {
    const poolA = new DamageNumberPool(undefined, 98765);
    const poolB = new DamageNumberPool(undefined, 98765);

    for (let i = 0; i < 12; i += 1) {
      poolA.spawn({ x: 400, y: 300, damage: 30 + i, isCrit: i === 5, armorMitigated: false });
      poolB.spawn({ x: 400, y: 300, damage: 30 + i, isCrit: i === 5, armorMitigated: false });
    }

    const activeA = poolA.getActive();
    const activeB = poolB.getActive();
    expect(activeA.length).toBe(12);
    expect(activeA.map((item) => [item.x, item.y])).toEqual(
      activeB.map((item) => [item.x, item.y]),
    );

    for (let i = 0; i < activeA.length; i += 1) {
      const a = activeA[i];
      if (!a) {
        continue;
      }
      for (let j = i + 1; j < activeA.length; j += 1) {
        const b = activeA[j];
        if (!b) {
          continue;
        }
        const dx = Math.abs(a.x - b.x);
        const dy = Math.abs(a.y - b.y);
        expect(dx >= 36 || dy >= 26).toBe(true);
      }
    }

    // Pool capacity hard cap (64), crit protection, and same-frame FIFO eviction (no slot-0 thrash)
    const capPool = new DamageNumberPool(undefined, 777);
    const firstCrit = capPool.spawn({
      x: 300,
      y: 300,
      damage: 250,
      isCrit: true,
      armorMitigated: false,
    });
    const recentNormalIds: number[] = [];
    for (let i = 0; i < 80; i += 1) {
      const spawned = capPool.spawn({
        x: 300,
        y: 300,
        damage: 10 + i,
        isCrit: false,
        armorMitigated: false,
      });
      if (i >= 75) {
        recentNormalIds.push(spawned.id);
      }
    }
    expect(capPool.getActive().length).toBe(64);
    expect(capPool.getActive().some((item) => item.id === firstCrit.id)).toBe(true);
    for (const id of recentNormalIds) {
      expect(capPool.getActive().some((item) => item.id === id)).toBe(true);
    }

    // Shrinking maxActive preserves active crits over older normal hits
    const shrinkPool = new DamageNumberPool({ maxActive: 20 }, 111);
    for (let i = 0; i < 15; i += 1) {
      shrinkPool.spawn({ x: 400, y: 300, damage: 12, isCrit: false, armorMitigated: false });
    }
    const lateCrit = shrinkPool.spawn({
      x: 400,
      y: 300,
      damage: 220,
      isCrit: true,
      armorMitigated: false,
    });
    shrinkPool.setConfig({ maxActive: 5 });
    expect(shrinkPool.getActive().length).toBe(5);
    expect(shrinkPool.getActive().some((item) => item.id === lateCrit.id)).toBe(true);
  });

  it('clamps spawns and rising popups within vertical and horizontal road safe zones without corner overlap', () => {
    const verticalRoad = { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' as const };
    const vPool = new DamageNumberPool(undefined, 31415, verticalRoad);

    // Rapid burst at the very top-left corner of the vertical road
    for (let i = 0; i < 10; i += 1) {
      const item = vPool.spawn({
        x: 284,
        y: 20,
        damage: 140 + i,
        isCrit: i % 2 === 0,
        armorMitigated: false,
      });
      expect(item.x).toBeGreaterThanOrEqual(316);
      expect(item.x).toBeLessThanOrEqual(964);
      expect(item.y).toBeGreaterThanOrEqual(item.tier === 'crit' ? 84 : 68);
      expect(item.y).toBeLessThanOrEqual(696);
    }

    const vActive = vPool.getActive();
    for (let i = 0; i < vActive.length; i += 1) {
      const a = vActive[i];
      if (!a) continue;
      for (let j = i + 1; j < vActive.length; j += 1) {
        const b = vActive[j];
        if (!b) continue;
        expect(Math.abs(a.x - b.x) >= 36 || Math.abs(a.y - b.y) >= 26).toBe(true);
      }
    }

    // Even near the end of rise, top crits stay >= 24px inside canvas
    vPool.update(600);
    for (const item of vPool.getActive()) {
      expect(item.y).toBeGreaterThanOrEqual(24);
    }

    // Horizontal road: top shoulder HUD occupies y < 110; crits at y=120 stay clear inside road after rising 54px
    const horizontalRoad = { left: 0, right: 1280, top: 110, bottom: 610, orientation: 'horizontal' as const };
    const hPool = new DamageNumberPool(undefined, 27182, horizontalRoad);
    const topCrit = hPool.spawn({
      x: 500,
      y: 120,
      damage: 210,
      isCrit: true,
      armorMitigated: false,
    });
    expect(topCrit.y).toBeGreaterThanOrEqual(194);
    hPool.update(700);
    const risenCrit = hPool.getActive().find((item) => item.id === topCrit.id);
    expect(risenCrit).toBeDefined();
    if (!risenCrit) {
      throw new Error('Expected horizontal road crit to remain active at 700ms');
    }
    expect(risenCrit.y).toBeGreaterThanOrEqual(134);

    // Thin horizontal road (height=80 <= 2*24 + 64 -> minY===maxY) must still fan out crits horizontally
    const thinBounds = { left: 0, right: 1280, top: 200, bottom: 280, orientation: 'horizontal' as const };
    const perSpawnPool = new DamageNumberPool(undefined, 9001);
    for (let i = 0; i < 6; i += 1) {
      perSpawnPool.spawn({
        x: 640,
        y: 240,
        damage: 150 + i,
        isCrit: true,
        armorMitigated: false,
        bounds: thinBounds,
      });
    }
    const thinActive = perSpawnPool.getActive();
    for (let i = 0; i < thinActive.length; i += 1) {
      const a = thinActive[i];
      if (!a) continue;
      for (let j = i + 1; j < thinActive.length; j += 1) {
        const b = thinActive[j];
        if (!b) continue;
        expect(Math.abs(a.x - b.x) >= 36 || Math.abs(a.y - b.y) >= 26).toBe(true);
      }
    }
    // Per-spawn bounds override must also keep rising popups >= bounds.top + padY
    perSpawnPool.update(700);
    for (const item of perSpawnPool.getActive()) {
      expect(item.y).toBeGreaterThanOrEqual(220);
    }

    // Ultra-narrow road (height=36 < 48) still clamps top at bounds.top + height*0.25 = 109
    const ultraNarrow = { left: 0, right: 400, top: 100, bottom: 136, orientation: 'horizontal' as const };
    const narrowPool = new DamageNumberPool(undefined, 42, ultraNarrow);
    narrowPool.spawn({ x: 200, y: 118, damage: 99, isCrit: true, armorMitigated: false });
    narrowPool.update(650);
    const narrowItem = narrowPool.getActive()[0];
    expect(narrowItem).toBeDefined();
    if (!narrowItem) {
      throw new Error('Expected narrow road crit to remain active');
    }
    expect(narrowItem.y).toBeGreaterThanOrEqual(109);
  });

  it('anchors popups above entity HP bars, offsets top-edge crits laterally, and keeps 3-hit combos overlap-free', () => {
    const portraitRoad = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical' as const,
    };
    const pool = new DamageNumberPool(undefined, 2026, portraitRoad);

    // 1. Mid-road entity-anchored normal hit clears the overhead HP bar (bar sits at entityY - r - 10)
    const normalHit = pool.spawn({
      x: 270,
      y: 310,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'asher-1',
      entityX: 270,
      entityY: 300,
      entityRadius: 17,
    });
    const hpBarTopY = 300 - 17 - 11; // 272
    expect(normalHit.y).toBeLessThanOrEqual(hpBarTopY - 12);
    expect(Math.abs(normalHit.x - 270)).toBeLessThanOrEqual(4);

    // 2. Top-edge crit hit (enemy near HUD bar) shifts laterally clear of the enemy silhouette
    const topEdgeCrit = pool.spawn({
      x: 270,
      y: 98,
      damage: 48,
      isCrit: true,
      armorMitigated: false,
      targetId: 'asher-top',
      entityX: 270,
      entityY: 98,
      entityRadius: 17,
    });
    expect(Math.abs(topEdgeCrit.x - 270)).toBeGreaterThanOrEqual(17 + topEdgeCrit.boxWidth * 0.5);

    // 3. Three rapid autocannon hits on the same moving target stay strictly overlap-free across flight
    pool.clear();
    let entityY = 360;
    const hitTimes = [0, 133, 266];
    let nextHitIdx = 0;
    let spawnedCount = 0;
    let maxSimultaneousActive = 0;
    let sawCrit = false;
    let elapsed = 0;
    for (let step = 0; step < 65; step += 1) {
      while (nextHitIdx < hitTimes.length && elapsed >= (hitTimes[nextHitIdx] ?? Infinity)) {
        const isThirdCrit = nextHitIdx === 2;
        pool.spawn({
          x: 270,
          y: entityY,
          damage: isThirdCrit ? 48 : 24,
          isCrit: isThirdCrit,
          armorMitigated: false,
          targetId: 'combo-target',
          entityX: 270,
          entityY,
          entityRadius: 17,
        });
        spawnedCount += 1;
        nextHitIdx += 1;
      }
      entityY += 0.9;
      pool.syncTargetPositions((id) => (id === 'combo-target' ? { x: 270, y: entityY } : null));
      pool.update(16);
      elapsed += 16;
      const active = pool.getActive();
      if (active.length > maxSimultaneousActive) {
        maxSimultaneousActive = active.length;
      }
      if (active.some((item) => item.tier === 'crit')) {
        sawCrit = true;
      }
      expect(countDamageNumberOverlaps(active)).toBe(0);
    }
    expect(spawnedCount).toBe(3);
    expect(maxSimultaneousActive).toBe(3);
    expect(sawCrit).toBe(true);

    // 3b. Consecutive non-crit hits climb cleanly upper-right (+15px X step) with tapered scale & opacity
    pool.clear();
    const hit0 = pool.spawn({
      x: 240,
      y: 340,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'stair-target',
      entityX: 240,
      entityY: 340,
      entityRadius: 17,
    });
    pool.update(133);
    const hit1 = pool.spawn({
      x: 240,
      y: 348,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'stair-target',
      entityX: 240,
      entityY: 348,
      entityRadius: 17,
    });
    pool.update(133);
    const hit2 = pool.spawn({
      x: 240,
      y: 356,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'stair-target',
      entityX: 240,
      entityY: 356,
      entityRadius: 17,
    });
    const stairActive = pool.getActive();
    expect(stairActive.length).toBe(3);
    expect(countDamageNumberOverlaps(stairActive)).toBe(0);
    const live0 = stairActive.find((i) => i.id === hit0.id);
    const live1 = stairActive.find((i) => i.id === hit1.id);
    const live2 = stairActive.find((i) => i.id === hit2.id);
    if (!live0 || !live1 || !live2) {
      throw new Error('Expected all 3 staircase combo items active');
    }
    // Strictly climbing upper-right: x0 < x1 < x2 and y0 > y1 > y2
    expect(live1.x - live0.x).toBeGreaterThanOrEqual(10);
    expect(live1.x - live0.x).toBeLessThanOrEqual(24);
    expect(live2.x - live1.x).toBeGreaterThanOrEqual(10);
    expect(live2.x - live1.x).toBeLessThanOrEqual(24);
    expect(live1.y).toBeLessThan(live0.y);
    expect(live2.y).toBeLessThan(live1.y);
    // Progressive opacity and resting-scale taper (hit0 > hit1 > hit2, high-contrast floor)
    expect(live0.alpha).toBeCloseTo(1, 5);
    expect(live1.alpha).toBeCloseTo(0.9, 5);
    expect(live2.alpha).toBeCloseTo(0.82, 5);
    pool.update(100); // Let pop settle so resting scales reflect 1.0 -> 0.93 -> 0.88
    const settled = pool.getActive();
    const s0 = settled.find((i) => i.id === hit0.id);
    const s1 = settled.find((i) => i.id === hit1.id);
    const s2 = settled.find((i) => i.id === hit2.id);
    expect(s0?.scale).toBeCloseTo(1, 5);
    expect(s1?.scale).toBeCloseTo(0.93, 5);
    expect(s2?.scale).toBeCloseTo(0.88, 5);

    // 3c. Near the right road wall, cascade cleanly mirrors upper-left so it never clips the wall
    pool.clear();
    const wall0 = pool.spawn({
      x: 440,
      y: 340,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'wall-target',
      entityX: 440,
      entityY: 340,
      entityRadius: 17,
    });
    const wall1 = pool.spawn({
      x: 440,
      y: 340,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'wall-target',
      entityX: 440,
      entityY: 340,
      entityRadius: 17,
    });
    expect(wall1.x).toBeLessThan(wall0.x - 10);
    expect(wall1.y).toBeLessThan(wall0.y);
    expect(countDamageNumberOverlaps(pool.getActive())).toBe(0);

    // 3d. Crit on combo hit #3 never shrinks or dims (always stays 100% alpha & 1.0 resting scale)
    pool.clear();
    pool.spawn({
      x: 240,
      y: 360,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'crit-combo',
      entityX: 240,
      entityY: 360,
      entityRadius: 17,
    });
    pool.update(133);
    pool.spawn({
      x: 240,
      y: 368,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'crit-combo',
      entityX: 240,
      entityY: 368,
      entityRadius: 17,
    });
    pool.update(133);
    const critFinisher = pool.spawn({
      x: 240,
      y: 376,
      damage: 48,
      isCrit: true,
      armorMitigated: false,
      targetId: 'crit-combo',
      entityX: 240,
      entityY: 376,
      entityRadius: 17,
    });
    expect(critFinisher.alpha).toBeCloseTo(1, 5);
    expect(critFinisher.scale).toBeCloseTo(1.28, 5);
    pool.update(140);
    const settledFinisher = pool.getActive().find((i) => i.id === critFinisher.id);
    expect(settledFinisher?.alpha).toBeCloseTo(1, 5);
    expect(settledFinisher?.scale).toBeCloseTo(1, 5);

    // 3e. Top-edge right-midlane combo (x=340, y=85): shoulder-offset aligns comboDirX so follow-ups
    // continue away from the enemy into open mid-road instead of bouncing back onto the enemy face
    pool.clear();
    const topRight0 = pool.spawn({
      x: 340,
      y: 85,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'top-mid-right',
      entityX: 340,
      entityY: 85,
      entityRadius: 17,
    });
    pool.update(133);
    const topRight1 = pool.spawn({
      x: 340,
      y: 93,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'top-mid-right',
      entityX: 340,
      entityY: 93,
      entityRadius: 17,
    });
    pool.update(133);
    const topRight2 = pool.spawn({
      x: 340,
      y: 101,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'top-mid-right',
      entityX: 340,
      entityY: 101,
      entityRadius: 17,
    });
    expect(topRight0.x).toBeLessThan(340 - 17);
    expect(topRight1.x).toBeLessThan(topRight0.x);
    expect(topRight2.x).toBeLessThan(topRight1.x);
    expect(Math.abs(topRight1.x - 340)).toBeGreaterThanOrEqual(17 + topRight1.boxWidth * 0.5);
    expect(Math.abs(topRight2.x - 340)).toBeGreaterThanOrEqual(17 + topRight2.boxWidth * 0.5);
    expect(countDamageNumberOverlaps(pool.getActive())).toBe(0);

    // 3f. Armored multi-hit staircase stays tight (+15px X step) with zero jitter-induced false-overlap jumps
    for (let seed = 1; seed <= 20; seed += 1) {
      const armorPool = new DamageNumberPool(undefined, seed * 997, portraitRoad);
      const a0 = armorPool.spawn({
        x: 200,
        y: 480,
        damage: 14,
        isCrit: false,
        armorMitigated: true,
        targetId: 'armored-stair',
        entityX: 200,
        entityY: 480,
        entityRadius: 20,
      });
      const a1 = armorPool.spawn({
        x: 200,
        y: 480,
        damage: 14,
        isCrit: false,
        armorMitigated: true,
        targetId: 'armored-stair',
        entityX: 200,
        entityY: 480,
        entityRadius: 20,
      });
      const a2 = armorPool.spawn({
        x: 200,
        y: 480,
        damage: 14,
        isCrit: false,
        armorMitigated: true,
        targetId: 'armored-stair',
        entityX: 200,
        entityY: 480,
        entityRadius: 20,
      });
      expect(a1.x - a0.x).toBeGreaterThanOrEqual(12);
      expect(a1.x - a0.x).toBeLessThanOrEqual(18);
      expect(a2.x - a1.x).toBeGreaterThanOrEqual(12);
      expect(a2.x - a1.x).toBeLessThanOrEqual(18);
      expect(a0.y - a1.y).toBeGreaterThanOrEqual(26);
      expect(a0.y - a1.y).toBeLessThanOrEqual(32);
      expect(countDamageNumberOverlaps(armorPool.getActive())).toBe(0);
    }

    // 4. Pending handoff locks 100% to moving enemy and keeps crit X-slash continuous over exact 130ms
    pool.clear();
    pool.spawn({
      x: 260,
      y: 340,
      damage: 48,
      isCrit: true,
      armorMitigated: false,
      targetId: 'runner-1',
      entityX: 260,
      entityY: 340,
      entityRadius: 17,
      revealDelayMs: 52,
    });
    expect(pool.getActive().length).toBe(0);
    expect(pool.getPendingCount()).toBe(1);
    const pendingAt0 = pool.getPendingCritSlashes();
    expect(pendingAt0.length).toBe(1);
    expect(pendingAt0[0]?.alpha).toBeCloseTo(1, 5);

    pool.syncTargetPositions(() => ({ x: 260, y: 360 }));
    pool.advancePendingReveals(26);
    const pendingAt26 = pool.getPendingCritSlashes();
    expect(pendingAt26[0]?.alpha).toBeCloseTo(1 - 26 / 130, 5);

    pool.advancePendingReveals(26); // 52ms total -> reveals smoothly without slash brightness jump
    expect(pool.getPendingCount()).toBe(0);
    expect(pool.getPendingCritSlashes().length).toBe(0);
    const revealed = pool.getActive();
    expect(revealed.length).toBe(1);
    expect(revealed[0]?.originY).toBeCloseTo(360 - 17, 4);
    expect(revealed[0]?.scale).toBeCloseTo(1.28, 5);
    expect(revealed[0]?.slashAlpha).toBeCloseTo(1 - 52 / 130, 5);

    // Remaining 78ms brings total X-slash lifetime to exact 130ms (52 + 78 = 130 -> alpha 0)
    pool.update(78);
    expect(pool.getActive()[0]?.slashAlpha).toBe(0);
  });

  it('preserves top-edge crit "暴击" micro-tab clearance below portrait HUD across spawn and flight', () => {
    const portraitRoad = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical' as const,
    };
    const pool = new DamageNumberPool(undefined, 20261129, portraitRoad);

    const topCrit = pool.spawn({
      x: 270,
      y: 74,
      damage: 48,
      isCrit: true,
      armorMitigated: false,
      targetId: 'top-hud-crit',
      entityX: 270,
      entityY: 74,
      entityRadius: 17,
    });

    // '暴击' slanted micro-tab clears the y=66 top HUD border with breathing room at spawn & peak pop
    expect(topCrit.y - (topCrit.fontSizePx + 6) * 0.5 - 10).toBeGreaterThanOrEqual(66 + 4);
    expect(
      topCrit.y - ((topCrit.fontSizePx + 6) * 0.5 + 10) * topCrit.scale,
    ).toBeGreaterThanOrEqual(66);
    expect(Math.abs(topCrit.x - 270)).toBeGreaterThanOrEqual(17 + topCrit.boxWidth * 0.5);

    // Clearance holds across the entire upward flight duration
    let observedActiveSteps = 0;
    for (let step = 0; step < 50; step += 1) {
      pool.update(16);
      const live = pool.getActive().find((item) => item.id === topCrit.id);
      if (live) {
        observedActiveSteps += 1;
        expect(live.y - (live.fontSizePx + 6) * 0.5 - 10).toBeGreaterThanOrEqual(66 + 4);
      }
    }
    expect(observedActiveSteps).toBeGreaterThan(40);

    // Smaller sprinter (r=14 at y=74) and freshly entering crawler (r=17 at y=68) MUST also
    // trigger lateral shoulder offset so the '暴击' top tab never covers the struck face.
    pool.clear();
    const sprinterTopCrit = pool.spawn({
      x: 270,
      y: 74,
      damage: 42,
      isCrit: true,
      armorMitigated: false,
      targetId: 'top-sprinter-crit',
      entityX: 270,
      entityY: 74,
      entityRadius: 14,
    });
    expect(Math.abs(sprinterTopCrit.x - 270)).toBeGreaterThanOrEqual(
      14 + sprinterTopCrit.boxWidth * 0.5,
    );

    pool.clear();
    const enteringCrawlerCrit = pool.spawn({
      x: 270,
      y: 68,
      damage: 45,
      isCrit: true,
      armorMitigated: false,
      targetId: 'top-entering-crawler-crit',
      entityX: 270,
      entityY: 68,
      entityRadius: 17,
    });
    expect(Math.abs(enteringCrawlerCrit.x - 270)).toBeGreaterThanOrEqual(
      17 + enteringCrawlerCrit.boxWidth * 0.5,
    );

    // Non-crit top clamping remains unaffected (minY = 66 + 24 = 90)
    pool.clear();
    const topNormal = pool.spawn({
      x: 270,
      y: 74,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      targetId: 'top-hud-normal',
      entityX: 270,
      entityY: 74,
      entityRadius: 17,
    });
    expect(topNormal.y).toBe(90);
  });

  it('computes synchronized "停 → 亮 → 数字" handoff delays across hitstop, flash, and disabled states', () => {
    // Armored 30ms stop + 32ms flash -> 32ms (right as both freeze & flash end)
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 30,
        flashDurationMs: 32,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: true,
      }),
    ).toBe(32);

    // Mid-hardness normal 32ms stop + 76ms flash -> 36ms (4ms after unfreeze)
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 32,
        flashDurationMs: 76,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: false,
      }),
    ).toBe(36);

    // Soft normal 32ms stop + 100ms flash -> 44ms (capped <= hitstop + 12ms)
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 32,
        flashDurationMs: 100,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: false,
      }),
    ).toBe(44);

    // Crit 48ms stop + 76ms flash -> 52ms
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 48,
        flashDurationMs: 76,
        flashEnabled: true,
        isCrit: true,
        armorMitigated: false,
      }),
    ).toBe(52);

    // Kill 56ms stop + 0ms flash -> 60ms
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 56,
        flashDurationMs: 0,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: false,
      }),
    ).toBe(60);

    // Hitstop in cooldown (0ms), flash active (76ms) -> 32ms flash-lead handoff
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 0,
        flashDurationMs: 76,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: false,
      }),
    ).toBe(32);

    // Both hitstop=0 and flash disabled -> 0ms instant reveal
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 0,
        flashDurationMs: 76,
        flashEnabled: false,
        isCrit: false,
        armorMitigated: false,
      }),
    ).toBe(0);

    // Extreme hitstop (>64ms) still respects 64ms hard ceiling without reversed-clamp blowup
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 120,
        flashDurationMs: 80,
        flashEnabled: true,
        isCrit: true,
        armorMitigated: false,
      }),
    ).toBe(64);
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 1e18,
        flashDurationMs: 80,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: false,
      }),
    ).toBe(64);

    // Short custom flash (<24ms) with no hitstop never delays beyond the flash itself
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 0,
        flashDurationMs: 10,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: true,
      }),
    ).toBe(10);
    expect(
      computeDamageNumberHandoffMs({
        hitstopMs: 0,
        flashDurationMs: 10,
        flashEnabled: true,
        isCrit: false,
        armorMitigated: false,
      }),
    ).toBe(10);
  });
});

describe('ScreenShakeController (创伤平方衰减与无障碍归零)', () => {
  it('strictly returns zero offset and rotation when disabled or intensity <= 0', () => {
    const shake = new ScreenShakeController();
    shake.addTrauma(0.95, 1, 0, true);

    expect(
      shake.sample({ ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 1 }),
    ).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });

    expect(
      shake.sample({ ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 0 }),
    ).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
  });

  it('caps normal shake at 7px, heavy shake at 11px, and decays via trauma² at 3.8/s', () => {
    const shake = new ScreenShakeController();

    for (let i = 0; i < 8; i += 1) {
      shake.addTrauma(0.35, 1, 0, false);
    }
    expect(shake.trauma).toBe(1);
    for (let step = 0; step < 12; step += 1) {
      const sample = shake.sample(DEFAULT_ACCESSIBILITY);
      expect(Math.hypot(sample.offsetX, sample.offsetY)).toBeLessThanOrEqual(7 + 1e-6);
      shake.update(16);
    }

    // Heavy impact allows up to 11px and strictly stays <= 11px
    shake.reset();
    shake.addTrauma(0.9, 0, 1, true);
    const peak = shake.sample(DEFAULT_ACCESSIBILITY);
    const peakDist = Math.hypot(peak.offsetX, peak.offsetY);
    expect(peakDist).toBeGreaterThan(0);
    expect(peakDist).toBeLessThanOrEqual(11 + 1e-6);

    // Decay 3.8/s: from trauma=0.9, after 100ms trauma = 0.52; after 300ms trauma = 0
    shake.update(100);
    expect(shake.trauma).toBeCloseTo(0.52, 4);
    shake.update(200);
    expect(shake.trauma).toBe(0);
    expect(shake.sample(DEFAULT_ACCESSIBILITY)).toEqual({
      offsetX: 0,
      offsetY: 0,
      rotationRad: 0,
    });

    // Sustained normal hits after a heavy hit must not keep heavy 11px channel stuck active
    shake.reset();
    shake.addTrauma(0.62, 0, 1, true);
    expect(shake.isHeavyActive).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      shake.update(50);
      shake.addTrauma(0.35, 1, 0, false);
    }
    expect(shake.isHeavyActive).toBe(false);
    shake.addTrauma(0.9, 1, 0, false);
    for (let step = 0; step < 10; step += 1) {
      const s = shake.sample(DEFAULT_ACCESSIBILITY);
      expect(Math.hypot(s.offsetX, s.offsetY)).toBeLessThanOrEqual(7 + 1e-6);
      shake.update(10);
    }

    // Continuous anti-nausea phase: repeated addTrauma while already active never jumps phase
    shake.reset();
    shake.addTrauma(0.5, 1, 0, false);
    const beforeSustained = shake.sample(DEFAULT_ACCESSIBILITY);
    shake.addTrauma(0.01, 1, 0, false);
    const afterSustained = shake.sample(DEFAULT_ACCESSIBILITY);
    expect(Math.hypot(afterSustained.offsetX - beforeSustained.offsetX, afterSustained.offsetY - beforeSustained.offsetY)).toBeLessThan(0.5);

    // Rapid-hit flash anti-flicker: same-frame multi-pellet shotgun preserves full first-hit peak,
    // cross-frame hits within 340ms attenuate to 14%, and clearTarget() resets the repeat window.
    const rapidFlash = new HitFlashController();
    rapidFlash.trigger('boss-tank', 0.5, false);
    const firstPeak = rapidFlash.getFlashState('boss-tank').alpha;
    rapidFlash.trigger('boss-tank', 0.5, false);
    rapidFlash.trigger('boss-tank', 0.5, false);
    expect(rapidFlash.getFlashState('boss-tank').alpha).toBeCloseTo(firstPeak, 4);

    rapidFlash.update(60);
    rapidFlash.trigger('boss-tank', 0.5, false);
    const repeatPeak = rapidFlash.getFlashState('boss-tank').alpha;
    expect(repeatPeak).toBeLessThanOrEqual(0.16);
    // Same-frame extra pellet during attenuated repeat keeps attenuated peak (no double drop)
    rapidFlash.trigger('boss-tank', 0.5, false);
    expect(rapidFlash.getFlashState('boss-tank').alpha).toBeCloseTo(repeatPeak, 4);

    // After WCAG 340ms anti-strobe window clears, full bright peak restores cleanly
    rapidFlash.update(350);
    rapidFlash.trigger('boss-tank', 0.5, false);
    expect(rapidFlash.getFlashState('boss-tank').alpha).toBeCloseTo(firstPeak, 4);

    // clearTarget clears active entry immediately while global 340ms staggered bright gate stays intact; reset() re-arms full bright immediately
    rapidFlash.update(30);
    rapidFlash.clearTarget('boss-tank');
    expect(rapidFlash.getFlashState('boss-tank').active).toBe(false);
    rapidFlash.trigger('boss-tank', 0.5, false);
    expect(rapidFlash.getFlashState('boss-tank').suppressedStrobe).toBe(true);
    expect(rapidFlash.getFlashState('boss-tank').alpha).toBeLessThanOrEqual(0.16);
    rapidFlash.reset();
    rapidFlash.trigger('boss-tank', 0.5, false);
    expect(rapidFlash.getFlashState('boss-tank').alpha).toBeCloseTo(firstPeak, 4);
  });
});

describe('ParticleBudgetPool (硬上限 80 与克制高信号粒子)', () => {
  it('enforces restrained counts for hit sparks and kill bursts', () => {
    const pool = new ParticleBudgetPool();

    pool.emitHitSparks(100, 100, 0, { isCrit: false, armorMitigated: false });
    expect(pool.getActive().length).toBe(3);

    pool.clear();
    pool.emitHitSparks(100, 100, 0, { isCrit: false, armorMitigated: true });
    expect(pool.getActive().length).toBe(2);

    pool.clear();
    pool.emitHitSparks(100, 100, 0, { isCrit: true, armorMitigated: false });
    expect(pool.getActive().length).toBe(4);

    pool.clear();
    pool.emitKillBurst(200, 200, 20, 0, { isBoss: false });
    const burst = pool.getActive();
    const rings = burst.filter((p) => p.kind === 'ash_ring');
    const shards = burst.filter((p) => p.kind === 'shell_shard');
    expect(rings.length).toBe(1);
    const firstRing = rings[0];
    const firstShard = shards[0];
    if (!firstRing || !firstShard) {
      throw new Error('Expected ash_ring and shell_shard from kill burst');
    }
    expect(firstRing.lifetimeMs).toBe(160);
    expect(shards.length).toBe(5);
    expect(firstShard.lifetimeMs).toBe(240);

    // Ring expires at 160ms while shards live until 240ms
    pool.update(170);
    expect(pool.getActive().filter((p) => p.kind === 'ash_ring').length).toBe(0);
    expect(pool.getActive().filter((p) => p.kind === 'shell_shard').length).toBe(5);
    pool.update(80);
    expect(pool.getActive().length).toBe(0);

    // Custom muzzleSparksCount is honored without hidden truncation
    const customMuzzlePool = new ParticleBudgetPool({ muzzleSparksCount: 4 });
    customMuzzlePool.emitMuzzleFlash(100, 100, 0, false);
    expect(customMuzzlePool.getActive().length).toBe(5);
  });

  it('never exceeds maxParticles (80) and evicts lower-priority or oldest same-frame particles FIFO', () => {
    const pool = new ParticleBudgetPool();

    // Fill all 80 slots with priority-1 muzzle flashes/sparks
    for (let i = 0; i < 40; i += 1) {
      pool.emitMuzzleFlash(100, 100, 0, false);
    }
    expect(pool.getActive().length).toBe(80);
    expect(pool.stats().activeCount).toBe(80);

    // Emit high-priority kill burst (1 ring p=4 + 5 shards p=3): must survive via eviction
    pool.emitKillBurst(300, 300, 24, 0, { isBoss: false });
    expect(pool.getActive().length).toBe(80);
    expect(pool.stats().evictedCount).toBeGreaterThanOrEqual(6);
    expect(pool.getActive().filter((p) => p.kind === 'ash_ring').length).toBe(1);
    expect(pool.getActive().filter((p) => p.kind === 'shell_shard').length).toBe(5);

    // Same-frame equal-priority full-pool burst must evict oldest FIFO, keeping all 5 new shards
    pool.clear();
    for (let i = 0; i < 20; i += 1) {
      pool.emitHitSparks(100, 100, 0, { isCrit: true });
    }
    expect(pool.getActive().length).toBe(80);
    pool.emitKillBurst(300, 300, 24, 0, { isBoss: false });
    expect(pool.getActive().length).toBe(80);
    expect(pool.getActive().filter((p) => p.kind === 'ash_ring').length).toBe(1);
    expect(pool.getActive().filter((p) => p.kind === 'shell_shard').length).toBe(5);
  });
});

describe('FeedbackPipeline & renderBattleCanvas 完整协同', () => {
  it('keeps newly triggered flash and damage numbers vivid during hitstop freeze, and clears flash on kill', () => {
    const pipeline = new FeedbackPipeline({ seed: 42 });
    const events: readonly RenderSimEvent[] = [
      {
        type: 'fire',
        weaponId: 'heavy_cannon',
        x: 480,
        y: 500,
        angle: -Math.PI / 2,
      },
      {
        type: 'hit',
        targetId: 'soft-target',
        x: 480,
        y: 280,
        damage: 148,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 148,
        armorMitigated: false,
        hardness: 0.05,
        piercedCount: 1,
        angle: -Math.PI / 2,
      },
      {
        type: 'hit',
        targetId: 'doomed-target',
        x: 520,
        y: 340,
        damage: 65,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 65,
        armorMitigated: false,
        hardness: 0.1,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
      {
        type: 'kill',
        targetId: 'doomed-target',
        kind: 'crawler',
        x: 520,
        y: 340,
        radius: 20,
        angle: -Math.PI / 2,
        overkillDamage: 20,
        isBoss: false,
        isSplit: false,
      },
    ];

    pipeline.ingest(events);

    // Immediately on ingest: flash is at peak alpha and kill cleared doomed-target flash
    expect(pipeline.hitFlash.getFlashState('doomed-target').active).toBe(false);
    expect(pipeline.hitFlash.getFlashState('doomed-target').alpha).toBe(0);
    expect(pipeline.hitFlash.getFlashState('soft-target').progress).toBe(0);
    expect(pipeline.hitFlash.getFlashState('soft-target').alpha).toBeGreaterThan(0.9);
    expect(pipeline.recoilOffset).toBe(9);

    // Hitstop active (upgraded to kill 56ms): "停 → 亮 → 数字" holds numbers in pending handoff
    // during freeze while hitFlash blazes and immediate crit X-slash cracks at the impact edge
    const frozenStep = pipeline.step(16);
    expect(frozenStep.frozen).toBe(true);
    expect(frozenStep.effectiveDtMs).toBe(0);
    expect(pipeline.hitFlash.getFlashState('soft-target').progress).toBeGreaterThan(0);
    expect(pipeline.hitFlash.getFlashState('soft-target').alpha).toBeGreaterThan(0.7);
    expect(pipeline.damageNumbers.getPendingCount()).toBe(2);
    expect(pipeline.damageNumbers.getActive().length).toBe(0);
    expect(pipeline.damageNumbers.getPendingCritSlashes().length).toBe(1);
    expect(pipeline.overPenTrails.length).toBe(1);
    expect(pipeline.recoilOffset).toBe(9);

    // Live accessibility toggle immediately disables shake and white flash
    pipeline.setAccessibility({ shakeEnabled: false, flashEnabled: false });
    expect(pipeline.hitFlash.getFlashState('soft-target', pipeline.accessibility).alpha).toBe(0);
    expect(pipeline.screenShake.sample(pipeline.accessibility)).toEqual({
      offsetX: 0,
      offsetY: 0,
      rotationRad: 0,
    });

    // Unfreeze right after 56ms freeze + 4ms cushion (60ms total): numbers burst at exact peak scale
    const handoffStep = pipeline.step(44);
    expect(handoffStep.frozen).toBe(false);
    expect(handoffStep.effectiveDtMs).toBe(4);
    expect(pipeline.damageNumbers.getPendingCount()).toBe(0);
    expect(pipeline.damageNumbers.getActive().length).toBe(2);
    const critPopup = pipeline.damageNumbers.getActive().find((d) => d.tier === 'crit');
    expect(critPopup).toBeDefined();
    if (!critPopup) {
      throw new Error('Expected revealed crit popup immediately after freeze handoff');
    }
    expect(critPopup.scale).toBeCloseTo(1.28, 5);

    const liveStep = pipeline.step(16);
    expect(liveStep.frozen).toBe(false);
    expect(liveStep.effectiveDtMs).toBe(16);
    expect(pipeline.hitFlash.getFlashState('soft-target').progress).toBeGreaterThan(0.7);

    // When both hitstop and flash are disabled, damage numbers reveal immediately (0ms delay)
    const instantPipe = new FeedbackPipeline({
      seed: 13,
      accessibility: { flashEnabled: false, shakeEnabled: false },
      feelConfig: { hitstop: { enabled: false } },
    });
    instantPipe.ingest([
      {
        type: 'hit',
        targetId: 'instant-target',
        x: 480,
        y: 300,
        damage: 42,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 42,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    expect(instantPipe.damageNumbers.getPendingCount()).toBe(0);
    expect(instantPipe.damageNumbers.getActive().length).toBe(1);

    // Real-time flash fidelity: a 32ms armored flash expires after 32ms real time despite 30ms hitstop
    const fidelity = new FeedbackPipeline({ seed: 7 });
    fidelity.ingest([
      {
        type: 'hit',
        targetId: 'shielded-armored',
        x: 640,
        y: 300,
        damage: 18,
        isCrit: false,
        shieldDamage: 18,
        hpDamage: 0,
        armorMitigated: true,
        hardness: 1,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
      {
        type: 'hit',
        targetId: 'soft-rusher',
        x: 520,
        y: 300,
        damage: 45,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 45,
        armorMitigated: false,
        hardness: 0,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    const f1 = fidelity.step(16);
    expect(f1.frozen).toBe(true);
    expect(fidelity.hitFlash.getFlashState('shielded-armored').active).toBe(true);
    fidelity.step(16); // 32ms real time total
    expect(fidelity.hitFlash.getFlashState('shielded-armored').active).toBe(false);
    expect(fidelity.hitFlash.getFlashState('soft-rusher').active).toBe(true);

    // boss_spawn triggers heavy channel shake (0.62 trauma)
    fidelity.reset();
    fidelity.ingest([{ type: 'boss_spawn', targetId: 'boss-5', x: 640, y: 120, tide: 5 }]);
    expect(fidelity.screenShake.trauma).toBeCloseTo(0.62, 5);
    expect(fidelity.screenShake.isHeavyActive).toBe(true);
  });

  it('preview fixtures and canvasRenderer execute cleanly and respect flashEnabled: false', () => {
    const staticFrame = createStaticPreviewFrame();
    expect(staticFrame.pipeline.hitstop.isFrozen).toBe(false);
    expect(staticFrame.pipeline.damageNumbers.getActive().length).toBe(0);

    const hitFrame = createHitMomentPreviewFrame();
    expect(hitFrame.pipeline.hitstop.isFrozen).toBe(true);
    expect(hitFrame.snapshot.enemies.some((e) => e.id === 'crawler-2')).toBe(false);
    expect(hitFrame.pipeline.hitFlash.getFlashState('crawler-2').active).toBe(false);

    const softFlash = hitFrame.pipeline.hitFlash.getFlashState('rusher-1');
    const midFlash = hitFrame.pipeline.hitFlash.getFlashState('crawler-1');
    const hardFlash = hitFrame.pipeline.hitFlash.getFlashState('armored-1');
    expect(softFlash.active).toBe(true);
    expect(midFlash.active).toBe(true);
    expect(hardFlash.active).toBe(true);
    expect(softFlash.durationMs).toBe(100);
    expect(midFlash.durationMs).toBe(62);
    expect(hardFlash.durationMs).toBe(32);
    expect(softFlash.alpha).toBeGreaterThan(midFlash.alpha);
    expect(midFlash.alpha).toBeGreaterThan(0);
    expect(hardFlash.alpha).toBeGreaterThan(0);
    expect(hardFlash.suppressedStrobe).toBe(false);
    expect(midFlash.suppressedStrobe).toBe(true);
    expect(softFlash.suppressedStrobe).toBe(true);
    expect(hitFrame.pipeline.damageNumbers.getActive().length).toBe(5);
    expect(hitFrame.pipeline.particles.stats().activeCount).toBeLessThanOrEqual(80);

    const normalMock = createMockCanvasContext();
    renderBattleCanvas(normalMock.ctx, hitFrame.snapshot, hitFrame.pipeline, {
      showMinimalHud: true,
    });
    expect(normalMock.record.saveDepth).toBe(0);
    expect(normalMock.record.minSaveDepth).toBe(0);
    // [R57-F4] Hitstop freeze suppresses camera shake so the impact pose stays rock-solid
    expect(normalMock.record.cameraTransforms).toBe(0);
    expect(normalMock.ctx.fillStyle).toBe('#INITIAL_FILL');
    expect(normalMock.ctx.lineCap).toBe('butt');
    expect(normalMock.ctx.lineJoin).toBe('miter');
    expect(normalMock.record.fillStyles).toContain(PALETTE.feedback.hitFlash);
    expect(normalMock.record.fillTexts).toContain('186');
    expect(normalMock.record.fillTexts).toContain('暴击');
    expect(normalMock.record.nanCalls).toBe(0);
    expect(normalMock.record.hudPanels.length).toBe(2);
    for (const panel of normalMock.record.hudPanels) {
      const clearOfRoad = panel.maxX <= 280 || panel.minX >= 1000;
      expect(clearOfRoad).toBe(true);
    }

    // Z-order invariant: all damage numbers render strictly AFTER hit flash, and armored -> normal -> crit
    const lastFlashOp = normalMock.record.opLog.lastIndexOf(`fill:${PALETTE.feedback.hitFlash}`);
    const armoredOp = normalMock.record.textOps.find((op) => op.text === '19');
    const normalOp = normalMock.record.textOps.find((op) => op.text === '44');
    const critOp = normalMock.record.textOps.find((op) => op.text === '186');
    expect(lastFlashOp).toBeGreaterThan(-1);
    expect(armoredOp).toBeDefined();
    expect(normalOp).toBeDefined();
    expect(critOp).toBeDefined();
    if (!armoredOp || !normalOp || !critOp) {
      throw new Error('Expected armored, normal, and crit damage texts');
    }
    expect(armoredOp.opIndex).toBeGreaterThan(lastFlashOp);
    expect(normalOp.opIndex).toBeGreaterThan(armoredOp.opIndex);
    expect(critOp.opIndex).toBeGreaterThan(normalOp.opIndex);

    // Once hitstop freeze unlocks while shake trauma is still active, camera transforms resume
    hitFrame.pipeline.step(hitFrame.pipeline.hitstop.remainingMs + 16);
    expect(hitFrame.pipeline.hitstop.isFrozen).toBe(false);
    expect(hitFrame.pipeline.screenShake.trauma).toBeGreaterThan(0);
    const postHitstopMock = createMockCanvasContext();
    renderBattleCanvas(postHitstopMock.ctx, hitFrame.snapshot, hitFrame.pipeline, {
      showMinimalHud: true,
    });
    expect(postHitstopMock.record.saveDepth).toBe(0);
    expect(postHitstopMock.record.minSaveDepth).toBe(0);
    expect(postHitstopMock.record.cameraTransforms).toBeGreaterThan(0);

    // Accessibility: flashEnabled=false + shakeEnabled=false -> zero hitFlash fills/strokes, zero camera shake, non-flash cues rendered
    const accessibleFrame = createHitMomentPreviewFrame({
      flashEnabled: false,
      shakeEnabled: false,
    });
    const noFlashMock = createMockCanvasContext();
    renderBattleCanvas(noFlashMock.ctx, accessibleFrame.snapshot, accessibleFrame.pipeline);
    expect(noFlashMock.record.saveDepth).toBe(0);
    expect(noFlashMock.record.minSaveDepth).toBe(0);
    expect(noFlashMock.record.cameraTransforms).toBe(0);
    expect(noFlashMock.record.fillStyles).not.toContain(PALETTE.feedback.hitFlash);
    expect(noFlashMock.record.strokeStyles).not.toContain(PALETTE.feedback.hitFlash);
    expect(noFlashMock.record.strokeStyles).toContain(PALETTE.feedback.nonFlashSoftCue);
    const normalHardCueStrokes = normalMock.record.strokeStyles.filter(
      (s) => s === PALETTE.feedback.nonFlashHardCue,
    ).length;
    const noFlashHardCueStrokes = noFlashMock.record.strokeStyles.filter(
      (s) => s === PALETTE.feedback.nonFlashHardCue,
    ).length;
    expect(noFlashHardCueStrokes).toBe(normalHardCueStrokes + 2);
    expect(noFlashMock.record.fillTexts).toContain('186');
    expect(noFlashMock.record.fillTexts).toContain('暴击');
    expect(noFlashMock.record.nanCalls).toBe(0);

    // Render-time drawDamageNumbers clamp keeps even unbounded popups inside road safe zone
    const unboundedPipeline = new FeedbackPipeline({ seed: 5 });
    unboundedPipeline.damageNumbers.spawn({
      x: 5,
      y: 2,
      damage: 77,
      isCrit: false,
      armorMitigated: false,
    });
    const clampMock = createMockCanvasContext();
    renderBattleCanvas(clampMock.ctx, staticFrame.snapshot, unboundedPipeline);
    const clampedText = clampMock.record.textOps.find((op) => op.text === '77');
    expect(clampedText).toBeDefined();
    if (!clampedText) {
      throw new Error('Expected rendered damage text 77');
    }
    expect(clampedText.x).toBeGreaterThanOrEqual(280 + 36);
    expect(clampedText.x).toBeLessThanOrEqual(1000 - 36);
    expect(clampedText.y).toBeGreaterThanOrEqual(24);
    expect(clampedText.y).toBeLessThanOrEqual(720 - 24);
  });

  it('clears flash even if kill precedes hit in same batch, enforces heat thresholds & NaN safety, and renders all weapons', () => {
    const pipeline = new FeedbackPipeline({ seed: 99 });
    pipeline.ingest([
      {
        type: 'kill',
        targetId: 'order-edge',
        kind: 'boss',
        x: 500,
        y: 300,
        radius: 50,
        angle: 0,
        overkillDamage: 40,
        isBoss: true,
        isSplit: false,
      },
      {
        type: 'hit',
        targetId: 'order-edge',
        x: 500,
        y: 300,
        damage: 90,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 90,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: 0,
      },
    ]);
    expect(pipeline.hitFlash.getFlashState('order-edge').active).toBe(false);
    expect(pipeline.hitstop.remainingMs).toBe(60);

    // Verify heat color thresholds (0-49% cool, 50-74% warm, 75-99% hot, 100%/overheated red)
    const base = createStaticPreviewFrame();
    const heatChecks = [
      [45, false, PALETTE.heat.cool],
      [70, false, PALETTE.heat.warm],
      [92, false, PALETTE.heat.hot],
      [100, true, PALETTE.heat.overheat],
    ] as const;
    for (const [heat, overheated, expectedColor] of heatChecks) {
      const mock = createMockCanvasContext();
      renderBattleCanvas(
        mock.ctx,
        {
          ...base.snapshot,
          enemies: [],
          projectiles: [],
          turret: { ...base.snapshot.turret, heat, maxHeat: 100, overheated },
        },
        base.pipeline,
        { showMinimalHud: true },
      );
      expect(mock.record.fillStyles).toContain(expectedColor);
      expect(mock.record.strokeStyles).toContain(expectedColor);
      if (overheated) {
        expect(mock.record.fillTexts).toContain('过热锁定');
      }
    }

    // NaN snapshot fields never leak NaN draw calls or text, and narrow vertical HUD stays strictly out of road
    const nanMock = createMockCanvasContext();
    const firstEnemy = base.snapshot.enemies[0];
    if (!firstEnemy) {
      throw new Error('Expected preview enemy');
    }
    renderBattleCanvas(
      nanMock.ctx,
      {
        ...base.snapshot,
        width: 960,
        height: 640,
        tide: Number.NaN,
        totalTides: Number.POSITIVE_INFINITY,
        kills: Number.NaN,
        road: { left: 180, right: 780, top: 0, bottom: 640, orientation: 'vertical' },
        turret: { ...base.snapshot.turret, aimAngle: Number.NaN },
        enemies: [{ ...firstEnemy, radius: Number.NaN, vx: Number.NaN }],
        projectiles: [
          {
            id: 'nan-proj',
            weaponId: 'boomerang_blade',
            x: 400,
            y: 300,
            prevX: Number.NaN,
            prevY: 320,
            radius: Number.NaN,
            piercedCount: 0,
          },
        ],
      },
      base.pipeline,
      { showMinimalHud: true },
    );
    expect(nanMock.record.saveDepth).toBe(0);
    expect(nanMock.record.minSaveDepth).toBe(0);
    expect(nanMock.record.nanCalls).toBe(0);
    expect(nanMock.record.fillTexts.some((t) => t.includes('NaN'))).toBe(false);
    expect(nanMock.record.hudPanels.length).toBe(2);
    for (const panel of nanMock.record.hudPanels) {
      expect(panel.maxX <= 180 || panel.minX >= 780).toBe(true);
    }

    // Ultra-narrow vertical shoulder (< 120px) omits HUD panels instead of intruding onto road
    const ultraNarrowMock = createMockCanvasContext();
    renderBattleCanvas(
      ultraNarrowMock.ctx,
      {
        ...base.snapshot,
        width: 960,
        height: 640,
        road: { left: 100, right: 860, top: 0, bottom: 640, orientation: 'vertical' },
      },
      base.pipeline,
      { showMinimalHud: true },
    );
    expect(ultraNarrowMock.record.hudPanels.length).toBe(0);

    // Boss archetype without explicit isBoss flag still gets thick boss rim (>= 2.5px) and full-HP bar
    const bossSnapshot = {
      ...base.snapshot,
      enemies: [
        {
          id: 'implicit-boss',
          kind: 'boss' as const,
          x: 640,
          y: 220,
          vx: 0,
          vy: 12,
          radius: 50,
          hp: 1200,
          maxHp: 1200,
          shield: 0,
          maxShield: 0,
        },
      ],
      projectiles: [],
    };
    const implicitBossMock = createMockCanvasContext();
    renderBattleCanvas(implicitBossMock.ctx, bossSnapshot, base.pipeline, {
      showEnemyBars: true,
    });
    const implicitBossNoBarMock = createMockCanvasContext();
    renderBattleCanvas(implicitBossNoBarMock.ctx, bossSnapshot, base.pipeline, {
      showEnemyBars: false,
    });
    expect(implicitBossMock.record.maxBossStrokeWidth).toBeGreaterThanOrEqual(2.5);
    expect(implicitBossMock.record.fillStyles).toContain(PALETTE.damageNumber.stroke);
    expect(implicitBossNoBarMock.record.fillStyles).not.toContain(PALETTE.damageNumber.stroke);
    const barHpFills = implicitBossMock.record.fillStyles.filter(
      (s) => s === PALETTE.hud.hpFill,
    ).length;
    const noBarHpFills = implicitBossNoBarMock.record.fillStyles.filter(
      (s) => s === PALETTE.hud.hpFill,
    ).length;
    expect(barHpFills).toBe(noBarHpFills + 1);

    const weapons = [
      'heavy_cannon',
      'autocannon',
      'scattergun',
      'pierce_lance',
      'boomerang_blade',
      'incendiary_mortar',
    ] as const;

    for (const weaponId of weapons) {
      const mock = createMockCanvasContext();
      renderBattleCanvas(
        mock.ctx,
        {
          ...base.snapshot,
          road: { left: 0, right: 1280, top: 110, bottom: 610, orientation: 'horizontal' },
          turret: {
            ...base.snapshot.turret,
            x: 120,
            y: 360,
            aimAngle: 0,
            heat: 100,
            overheated: true,
            weaponId,
          },
          projectiles: [
            {
              id: `proj-${weaponId}`,
              weaponId,
              x: 420,
              y: 360,
              prevX: 380,
              prevY: 360,
              radius: 5,
              piercedCount: weaponId === 'pierce_lance' ? 2 : 0,
            },
          ],
          enemies: [
            ...base.snapshot.enemies,
            {
              id: 'boss-1',
              kind: 'boss',
              x: 960,
              y: 360,
              vx: -18,
              vy: 0,
              radius: 50,
              hp: 900,
              maxHp: 1200,
              shield: 240,
              maxShield: 300,
              isBoss: true,
              hardness: 0.95,
            },
          ],
        },
        pipeline,
        { showMinimalHud: true },
      );
      expect(mock.record.fillStyles.length).toBeGreaterThan(0);
      expect(mock.record.nanCalls).toBe(0);
    }
  });
});

interface MockPhaserTextMetrics {
  ascent: number;
  descent: number;
  fontSize: number;
}

interface MockPhaserTextObj {
  text: string;
  depth: number;
  visible: boolean;
  destroyed: boolean;
  styleCalls: number;
  textCalls: number;
  updateTextCalls: number;
  metrics: MockPhaserTextMetrics;
  lastStyle: Record<string, unknown> | null;
  style: {
    setStyle(style: Record<string, unknown>, updateText?: boolean): MockPhaserTextObj;
  };
  getTextMetrics(): MockPhaserTextMetrics;
  setOrigin(x: number, y: number): MockPhaserTextObj;
  setDepth(depth: number): MockPhaserTextObj;
  setVisible(visible: boolean): MockPhaserTextObj;
  setStyle(style: Record<string, unknown>): MockPhaserTextObj;
  setText(text: string): MockPhaserTextObj;
  setPosition(x: number, y: number): MockPhaserTextObj;
  setRotation(rad: number): MockPhaserTextObj;
  setScale(scale: number): MockPhaserTextObj;
  setAlpha(alpha: number): MockPhaserTextObj;
  destroy(): void;
}

interface MockPhaserGraphicsObj {
  depth: number;
  destroyed: boolean;
  destroyCalls: number;
  setDepth(depth: number): MockPhaserGraphicsObj;
  clear(): MockPhaserGraphicsObj;
  fillStyle(color: number, alpha?: number): MockPhaserGraphicsObj;
  lineStyle(width: number, color: number, alpha?: number): MockPhaserGraphicsObj;
  beginPath(): MockPhaserGraphicsObj;
  moveTo(x: number, y: number): MockPhaserGraphicsObj;
  lineTo(x: number, y: number): MockPhaserGraphicsObj;
  closePath(): MockPhaserGraphicsObj;
  fillPath(): MockPhaserGraphicsObj;
  strokePath(): MockPhaserGraphicsObj;
  destroy(): void;
}

function createMockPhaserScene(): {
  readonly scene: Phaser.Scene;
  readonly graphics: MockPhaserGraphicsObj[];
  readonly texts: MockPhaserTextObj[];
} {
  const graphics: MockPhaserGraphicsObj[] = [];
  const texts: MockPhaserTextObj[] = [];

  const sceneLike = {
    add: {
      graphics(): MockPhaserGraphicsObj {
        const g: MockPhaserGraphicsObj = {
          depth: 0,
          destroyed: false,
          destroyCalls: 0,
          setDepth(d: number) {
            this.depth = d;
            return this;
          },
          clear() {
            return this;
          },
          fillStyle() {
            return this;
          },
          lineStyle() {
            return this;
          },
          beginPath() {
            return this;
          },
          moveTo() {
            return this;
          },
          lineTo() {
            return this;
          },
          closePath() {
            return this;
          },
          fillPath() {
            return this;
          },
          strokePath() {
            return this;
          },
          destroy() {
            this.destroyed = true;
            this.destroyCalls += 1;
          },
        };
        graphics.push(g);
        return g;
      },
      text(_x: number, _y: number, initialText: string, initialStyle?: Record<string, unknown>): MockPhaserTextObj {
        const parseFontPx = (styleObj?: Record<string, unknown>): number => {
          const raw = typeof styleObj?.fontSize === 'string' ? Number.parseFloat(styleObj.fontSize) : 26;
          return Number.isFinite(raw) && raw > 0 ? raw : 26;
        };
        const measurePx = (px: number): MockPhaserTextMetrics => ({
          ascent: Math.round(px * 0.8),
          descent: Math.round(px * 0.2),
          fontSize: px,
        });
        const applyStyleInternal = (
          target: MockPhaserTextObj,
          style: Record<string, unknown>,
          updateText: boolean,
        ): MockPhaserTextObj => {
          target.styleCalls += 1;
          target.lastStyle = style;
          const explicitMetrics = style.metrics as MockPhaserTextMetrics | undefined;
          const styleRef = target.style as { metrics?: MockPhaserTextMetrics | null };
          if (explicitMetrics && typeof explicitMetrics.fontSize === 'number') {
            target.metrics = { ...explicitMetrics };
            styleRef.metrics = { ...explicitMetrics };
          } else if (updateText || !styleRef.metrics) {
            // Mirrors real Phaser 3.90 TextStyle.js:430-441: MeasureText runs when updateText || !this.metrics
            const measured = measurePx(parseFontPx(style));
            target.metrics = measured;
            styleRef.metrics = { ...measured };
          }
          if (updateText) {
            target.updateTextCalls += 1;
          }
          return target;
        };
        const initialMeasured = measurePx(parseFontPx(initialStyle));
        const t: MockPhaserTextObj = {
          text: initialText,
          depth: 0,
          visible: true,
          destroyed: false,
          styleCalls: 0,
          textCalls: 0,
          updateTextCalls: 0,
          metrics: initialMeasured,
          lastStyle: initialStyle ?? null,
          style: {
            metrics: { ...initialMeasured },
            setStyle(style: Record<string, unknown>, updateText = true) {
              return applyStyleInternal(t, style, updateText);
            },
          } as MockPhaserTextObj['style'],
          getTextMetrics() {
            return { ...this.metrics };
          },
          setOrigin() {
            return this;
          },
          setDepth(d: number) {
            this.depth = d;
            return this;
          },
          setVisible(v: boolean) {
            this.visible = v;
            return this;
          },
          setStyle(style: Record<string, unknown>) {
            return applyStyleInternal(this, style, true);
          },
          setText(next: string) {
            this.textCalls += 1;
            this.updateTextCalls += 1;
            this.text = next;
            return this;
          },
          setPosition() {
            return this;
          },
          setRotation() {
            return this;
          },
          setScale() {
            return this;
          },
          setAlpha() {
            return this;
          },
          destroy() {
            this.destroyed = true;
          },
        };
        texts.push(t);
        return t;
      },
    },
  };

  return {
    scene: sceneLike as unknown as Phaser.Scene,
    graphics,
    texts,
  };
}

function makeDamageItem(overrides: Partial<DamageNumberItem>): DamageNumberItem {
  return {
    id: 1,
    text: '24',
    damage: 24,
    tier: 'normal',
    x: 270,
    y: 400,
    originX: 270,
    originY: 430,
    alpha: 1,
    scale: 1,
    tiltRad: 0,
    slashAlpha: 0,
    fontSizePx: 26,
    boxWidth: 52,
    boxHeight: 36,
    ageMs: 40,
    lifetimeMs: 680,
    targetId: 'mock-target',
    comboIndex: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ...overrides,
  };
}

describe('PhaserDamageNumberRenderer (稳定 ID 槽位绑定与零纹理抖动)', () => {
  it('keeps living items pinned to stable slots without redundant setStyle/setText, handles id=0, cleans crit->normal badges, and destroys idempotently', () => {
    const mock = createMockPhaserScene();
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
    // For capacity 4, texts alternate: [main0, badge0, main1, badge1, ...]
    const mainTexts = mock.texts.filter((_, idx) => idx % 2 === 0);
    const badgeTexts = mock.texts.filter((_, idx) => idx % 2 === 1);
    expect(mainTexts.length).toBe(4);
    expect(badgeTexts.length).toBe(4);

    // 1. id === 0 must not collide with free-slot sentinel when another item arrives
    const itemZero = makeDamageItem({ id: 0, text: '18', tier: 'normal' });
    const itemLive = makeDamageItem({ id: 2, text: '48', tier: 'crit', fontSizePx: 30, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    renderer.render([itemZero, itemLive]);

    const visibleMainsFrame1 = mainTexts.filter((t) => t.visible);
    expect(visibleMainsFrame1.length).toBe(2);
    const liveSlot = mainTexts.find((t) => t.visible && t.text === '48');
    expect(liveSlot).toBeDefined();
    expect(liveSlot?.depth).toBe(39);
    expect(badgeTexts.filter((b) => b.visible).length).toBe(1);
    const styleCallsAfterSpawn = liveSlot!.styleCalls;
    const textCallsAfterSpawn = liveSlot!.textCalls;

    // 2. Expiring item id=0 must NOT shift itemLive's slot or re-trigger setStyle/setText
    renderer.render([{ ...itemLive, y: 380, ageMs: 80 }]);
    expect(mainTexts.filter((t) => t.visible).length).toBe(1);
    expect(liveSlot!.visible).toBe(true);
    expect(liveSlot!.styleCalls).toBe(styleCallsAfterSpawn);
    expect(liveSlot!.textCalls).toBe(textCallsAfterSpawn);
    expect(badgeTexts.filter((b) => b.visible).length).toBe(1);

    // 3. Same ID switching crit -> normal must hide/release the '暴击' badge and reset depth/shadow
    renderer.render([makeDamageItem({ id: 2, text: '22', tier: 'normal', fontSizePx: 26 })]);
    expect(badgeTexts.filter((b) => b.visible).length).toBe(0);
    expect(liveSlot!.depth).toBe(37);
    expect(liveSlot!.text).toBe('22');
    const lastShadow = liveSlot!.lastStyle?.shadow as { readonly fill?: boolean } | undefined;
    expect(lastShadow?.fill).toBe(false);

    // 4. destroy() is idempotent and subsequent render() is a safe no-op
    renderer.destroy();
    renderer.destroy();
    expect(mock.graphics.every((g) => g.destroyed && g.destroyCalls === 1)).toBe(true);
    expect(mock.texts.every((t) => t.destroyed)).toBe(true);
    expect(() => renderer.render([itemZero])).not.toThrow();
  });

  it('reuses cached (tier, text) slots with zero setStyle/setText churn and accurately caches Phaser TextStyle metrics without poisoning', () => {
    const mock = createMockPhaserScene();
    const styleUpdateFlags: boolean[] = [];
    const passedMetrics: Array<{ ascent: number; descent: number; fontSize: number } | undefined> =
      [];
    let measureCalls = 0;

    const parsePx = (raw: unknown): number => {
      if (typeof raw === 'string') {
        const parsed = Number.parseInt(raw, 10);
        return Number.isFinite(parsed) ? parsed : 26;
      }
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : 26;
    };

    // Replicate Phaser 3.90 TextStyle.js:426-446 setStyle(style, updateText, setDefaults) semantics faithfully:
    // metrics update when style.metrics is provided OR (updateText || !this.metrics).
    const origAddText = mock.scene.add.text;
    mock.scene.add.text = ((x: number, y: number, text: string, style?: Record<string, unknown>) => {
      const obj = origAddText(x, y, text, style) as unknown as Record<string, unknown>;
      const initPx = parsePx(style?.fontSize);
      const initialMetrics =
        style?.metrics !== undefined
          ? { ...(style.metrics as { ascent: number; descent: number; fontSize: number }) }
          : (() => {
              measureCalls += 1;
              return { ascent: initPx - 4, descent: 4, fontSize: initPx };
            })();
      const styleObj = {
        metrics: initialMetrics as { ascent: number; descent: number; fontSize: number } | null,
        setStyle(nextStyle: Record<string, unknown>, updateText = true) {
          styleUpdateFlags.push(updateText);
          passedMetrics.push(
            nextStyle.metrics as { ascent: number; descent: number; fontSize: number } | undefined,
          );
          const wasMetricsNull = !styleObj.metrics;
          (obj.setStyle as (s: Record<string, unknown>) => unknown)(nextStyle);
          if (nextStyle.metrics !== undefined) {
            styleObj.metrics = {
              ...(nextStyle.metrics as { ascent: number; descent: number; fontSize: number }),
            };
          } else if (updateText || wasMetricsNull) {
            measureCalls += 1;
            const nextPx = parsePx(nextStyle.fontSize);
            styleObj.metrics = { ascent: nextPx - 4, descent: 4, fontSize: nextPx };
          }
          return obj;
        },
        getTextMetrics() {
          return styleObj.metrics
            ? { ...styleObj.metrics }
            : { ascent: 0, descent: 0, fontSize: 0 };
        },
      };
      obj.style = styleObj;
      return obj as unknown as Phaser.GameObjects.Text;
    }) as typeof mock.scene.add.text;

    const renderer = new PhaserDamageNumberRenderer(mock.scene, 6);
    const mainTexts = mock.texts.filter((_, idx) => idx % 2 === 0);
    // Constructor seeded 'normal:26' metrics once and reused it across all 5 remaining normal slots
    const measureCallsAtBoot = measureCalls;

    // Burst 1: spawn normal '24' (initialized as normal -> 0 style calls!), armored '12', and crit '48'
    renderer.render([
      makeDamageItem({ id: 10, text: '24', tier: 'normal', fontSizePx: 26 }),
      makeDamageItem({
        id: 11,
        text: '12',
        tier: 'armored',
        fontSizePx: 20,
        color: PALETTE.damageNumber.armored,
      }),
      makeDamageItem({
        id: 12,
        text: '48',
        tier: 'crit',
        fontSizePx: 30,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      }),
    ]);

    // First-ever armored:20 and crit:30 cache misses null style.metrics and pass updateText=false
    // so Phaser 3.90 measures exact 20px / 30px metrics while deferring the single GPU upload to setText().
    expect(styleUpdateFlags).toEqual([false, false]);
    expect(measureCalls).toBe(measureCallsAtBoot + 2);

    const styleCallsAfterBurst1 = mainTexts.reduce((acc, t) => acc + t.styleCalls, 0);
    const textCallsAfterBurst1 = mainTexts.reduce((acc, t) => acc + t.textCalls, 0);
    // Normal '24' skipped setStyle completely (constructor already initialized tier='normal', fontStyle='800')
    expect(styleCallsAfterBurst1).toBe(2);
    expect(textCallsAfterBurst1).toBe(3);

    // Frame 2: expire all 3 slots
    renderer.render([]);

    // Frame 3: spawn brand-new IDs with the exact same repeated combat values ('48' crit, '24' normal, '12' armored)
    renderer.render([
      makeDamageItem({ id: 20, text: '24', tier: 'normal', fontSizePx: 26 }),
      makeDamageItem({
        id: 21,
        text: '12',
        tier: 'armored',
        fontSizePx: 20,
        color: PALETTE.damageNumber.armored,
      }),
      makeDamageItem({
        id: 22,
        text: '48',
        tier: 'crit',
        fontSizePx: 30,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      }),
    ]);

    // Exact cache hits: ZERO extra setStyle and ZERO extra setText calls!
    expect(mainTexts.reduce((acc, t) => acc + t.styleCalls, 0)).toBe(styleCallsAfterBurst1);
    expect(mainTexts.reduce((acc, t) => acc + t.textCalls, 0)).toBe(textCallsAfterBurst1);

    // Frame 4: spawn a second simultaneous crit ('96') -> allocates a virgin slot, hits 'crit:30' metrics cache, passes updateText=false (single upload!)
    renderer.render([
      makeDamageItem({
        id: 22,
        text: '48',
        tier: 'crit',
        fontSizePx: 30,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      }),
      makeDamageItem({
        id: 23,
        text: '96',
        tier: 'crit',
        fontSizePx: 30,
        color: PALETTE.damageNumber.crit,
        strokeColor: PALETTE.damageNumber.critStroke,
      }),
    ]);
    expect(styleUpdateFlags[styleUpdateFlags.length - 1]).toBe(false);
    expect(passedMetrics[passedMetrics.length - 1]).toEqual({ ascent: 26, descent: 4, fontSize: 30 });
    expect(measureCalls).toBe(measureCallsAtBoot + 2); // Cached metrics reused without re-measuring

    // Frame 5: styleChanged && !textChanged (same id=22 keeps text '48' but switches crit -> normal) MUST pass updateText=true with normal:26 metrics
    renderer.render([makeDamageItem({ id: 22, text: '48', tier: 'normal', fontSizePx: 26 })]);
    expect(styleUpdateFlags[styleUpdateFlags.length - 1]).toBe(true);
    expect(passedMetrics[passedMetrics.length - 1]).toEqual({ ascent: 22, descent: 4, fontSize: 26 });
    expect(measureCalls).toBe(measureCallsAtBoot + 2);

    renderer.destroy();
  });

  it('defers DamageNumberPool collision passes across advancePendingReveals/update/syncTargetPositions and resolves once on getActive', () => {
    const pool = new DamageNumberPool(undefined, 0x5a17c3d1, {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    });
    for (let i = 0; i < 16; i += 1) {
      pool.spawn({
        x: 270,
        y: 520,
        damage: 250,
        isCrit: i % 4 === 0,
        armorMitigated: false,
        targetId: String(100 + i),
        entityX: 270,
        entityY: 520,
        entityRadius: 17,
        revealDelayMs: 32,
      });
    }
    const resolveSpy = vi.spyOn(
      pool as unknown as { resolveActiveCollisions: () => void },
      'resolveActiveCollisions',
    );

    // Full hitstop-end frame sequence: advancePendingReveals + update + syncTargetPositions + getActive
    pool.advancePendingReveals(32);
    pool.update(16);
    pool.syncTargetPositions(() => ({ x: 270, y: 522 }));
    expect(resolveSpy).toHaveBeenCalledTimes(0);

    const active = pool.getActive();
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(active.length).toBe(16);
    expect(countDamageNumberOverlaps(active)).toBe(0);
    // Repeated getActive() within same frame reuses cached snapshot with zero extra passes
    pool.getActive();
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    resolveSpy.mockRestore();
  });

  it('caps sustained HitstopController freeze ratio under dense rapid-fire combat while preserving high-priority crit/kill/boss_kill impacts', () => {
    const ctrl = new HitstopController();
    const frameMs = 1000 / 60;
    const totalFrames = 600; // 10 seconds of dense Tide 12/20 multi-beam combat
    let frozenMsTotal = 0;
    const frozenHistory: number[] = [];
    let peakFrozenIn1s = 0;
    let priorityTriggers = 0;

    for (let f = 0; f < totalFrames; f += 1) {
      const step = ctrl.advance(frameMs);
      const frozenThisFrame = Math.max(0, frameMs - step.effectiveDtMs);
      frozenMsTotal += frozenThisFrame;
      frozenHistory.push(frozenThisFrame);
      if (frozenHistory.length > 60) {
        frozenHistory.shift();
      }
      const rolling1s = frozenHistory.reduce((acc, v) => acc + v, 0);
      if (rolling1s > peakFrozenIn1s) {
        peakFrozenIn1s = rolling1s;
      }

      if (!step.frozen) {
        // Dense multi-beam rapid fire: normal/armored hits every other live frame, crit every 6th, kill every 10th
        if (f % 10 === 0) {
          if (ctrl.trigger('kill')) {
            priorityTriggers += 1;
          }
        } else if (f % 6 === 0) {
          if (ctrl.trigger('crit')) {
            priorityTriggers += 1;
          }
        } else if (f % 2 === 0) {
          ctrl.trigger(f % 4 === 0 ? 'armored' : 'normal');
        }
      }
    }

    const totalWallMs = totalFrames * frameMs;
    const frozenRatio = frozenMsTotal / totalWallMs;

    // Must stay within smooth budget (<= 15% sustained, <= 220ms peak in any 1s window)
    expect(frozenRatio).toBeLessThanOrEqual(0.15);
    expect(peakFrozenIn1s).toBeLessThanOrEqual(220);
    // High-priority crit/kill hits must still punctuate combat cleanly (not starved by normal spam)
    expect(priorityTriggers).toBeGreaterThanOrEqual(15);

    // Boss kill must ALWAYS punch through even when budget is near-empty (after cooldown clears)
    ctrl.advance(60);
    ctrl.advance(50);
    expect(ctrl.trigger('boss_kill')).toBe(true);
    expect(ctrl.remainingMs).toBe(60);
  });

  it('shares crit badge TextMetrics at boot so only 1 MeasureText runs across the crit badge pool', () => {
    let badgeMeasureCalls = 0;
    const badgeMetricsPassed: Array<unknown> = [];
    const mockScene = {
      add: {
        graphics: () => ({
          setDepth() {
            return this;
          },
          clear() {
            return this;
          },
          fillStyle() {
            return this;
          },
          lineStyle() {
            return this;
          },
          beginPath() {
            return this;
          },
          moveTo() {
            return this;
          },
          lineTo() {
            return this;
          },
          closePath() {
            return this;
          },
          fillPath() {
            return this;
          },
          strokePath() {
            return this;
          },
          destroy() {},
        }),
        text: (_x: number, _y: number, text: string, initStyle?: { metrics?: unknown }) => {
          const isBadge = text === '暴击';
          if (isBadge) {
            badgeMetricsPassed.push(initStyle?.metrics);
            if (!initStyle?.metrics) {
              badgeMeasureCalls += 1;
            }
          }
          const metrics = initStyle?.metrics ?? { ascent: 10, descent: 2, fontSize: 12 };
          return {
            style: {
              getTextMetrics: () => metrics,
              setStyle: () => {},
            },
            setOrigin() {
              return this;
            },
            setDepth() {
              return this;
            },
            setVisible() {
              return this;
            },
            destroy() {},
          };
        },
      },
    } as unknown as Phaser.Scene;

    const renderer = new PhaserDamageNumberRenderer(mockScene, 16);
    expect(badgeMeasureCalls).toBe(1);
    expect(badgeMetricsPassed.slice(1).every((m) => m !== undefined)).toBe(true);
    renderer.destroy();
  });
});

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexToRelativeLuminance(hexA);
  const l2 = hexToRelativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

describe('Quality Red-Team Reproduction Suite (震屏/光敏闪白/重叠/对比度/纹理上传)', () => {
  it('[P0 2.1] prevents >=3Hz photosensitive white-flash strobing on a single target (4-9.2Hz hits)', () => {
    const flash = new HitFlashController();
    // 5 Hz sustained fire (200ms interval): previously bypassed 140ms window and pulsed 0.94 alpha 5x/sec!
    let brightFlashesInOneSec = 0;
    for (let i = 0; i < 6; i += 1) {
      flash.trigger('boss-strobe', 0.88, true);
      const state = flash.getFlashState('boss-strobe', DEFAULT_ACCESSIBILITY);
      if (state.alpha >= 0.25) {
        brightFlashesInOneSec += 1;
      }
      flash.update(200);
    }
    // WCAG 2.1 SC 2.3.1: strictly <= 3 bright flashes per second on the same target
    expect(brightFlashesInOneSec).toBeLessThanOrEqual(3);

    // 9.2 Hz autocannon hits (109ms interval) within 340ms repeat window must suppress white strobe to <= 0.16 alpha
    const fastFlash = new HitFlashController();
    fastFlash.trigger('armored-fast', 0.88, true);
    expect(fastFlash.getFlashState('armored-fast').alpha).toBeGreaterThan(0.8);
    fastFlash.update(109);
    fastFlash.trigger('armored-fast', 0.88, true);
    const suppressed = fastFlash.getFlashState('armored-fast');
    expect(suppressed.active).toBe(true);
    expect(suppressed.alpha).toBeLessThanOrEqual(0.16);
    expect(suppressed.nonFlashCueAlpha).toBeGreaterThan(0);
  });

  it('[P0 3.1] forwards entityX/entityY/entityRadius through simAdapter -> FeedbackPipeline so HP-bar clearance & top shoulder offset work', () => {
    const sim = createSimState(20261129);
    sim.ashers.push({
      id: 77,
      kind: 'crawler',
      name: '蠕行灰者',
      archetype: 'crawler',
      x: 270,
      y: 74,
      vx: 0,
      vy: 42,
      radius: 18,
      hp: 60,
      maxHp: 60,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0.3,
      speed: 42,
      contactDamage: 12,
      reward: 10,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });
    const adapter = createSimPresentationAdapter();
    adapter.toRenderSnapshot(sim);
    const renderEvents = adapter.toRenderEvents(
      [
        {
          type: 'hit',
          tick: 1,
          targetId: 77,
          x: 270,
          y: 74,
          damage: 48,
          isCrit: true,
          shieldDamage: 0,
          hpDamage: 48,
          armorMitigated: 0,
          hardness: 0.3,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 70,
        },
      ],
      sim,
    );

    const hitEv = renderEvents[0];
    expect(hitEv?.type).toBe('hit');
    if (hitEv && hitEv.type === 'hit') {
      expect(hitEv.entityX).toBe(270);
      expect(hitEv.entityY).toBe(74);
      expect(hitEv.entityRadius).toBe(18);
    }

    const pipe = new FeedbackPipeline({
      seed: 11,
      roadBounds: { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
      feelConfig: { hitstop: { enabled: false } },
      accessibility: { flashEnabled: false },
    });
    pipe.ingest(renderEvents);
    const crit = pipe.damageNumbers.getActive()[0];
    expect(crit).toBeDefined();
    // Must laterally clear the top-edge entity rather than sitting on top of x=270!
    expect(Math.abs((crit?.x ?? 270) - 270)).toBeGreaterThanOrEqual(18 + (crit?.boxWidth ?? 58) * 0.5);
  });

  it('[P1 1.1] caps single-batch multi-hit normal shake and restricts full roll to heavy impacts', () => {
    const pipe = new FeedbackPipeline({ seed: 9 });
    // Single-tick pierce/AOE batch: 4 regular hits + 2 regular kills must NOT instantly max trauma to 1.0
    pipe.ingest([
      { type: 'hit', targetId: 'e1', x: 200, y: 300, damage: 30, isCrit: false, shieldDamage: 0, hpDamage: 30, armorMitigated: false, hardness: 0.3, piercedCount: 0, angle: -Math.PI / 2 },
      { type: 'hit', targetId: 'e2', x: 240, y: 300, damage: 30, isCrit: false, shieldDamage: 0, hpDamage: 30, armorMitigated: false, hardness: 0.3, piercedCount: 1, angle: -Math.PI / 2 },
      { type: 'hit', targetId: 'e3', x: 280, y: 300, damage: 30, isCrit: false, shieldDamage: 0, hpDamage: 30, armorMitigated: false, hardness: 0.3, piercedCount: 2, angle: -Math.PI / 2 },
      { type: 'hit', targetId: 'e4', x: 320, y: 300, damage: 30, isCrit: false, shieldDamage: 0, hpDamage: 30, armorMitigated: false, hardness: 0.3, piercedCount: 3, angle: -Math.PI / 2 },
      { type: 'kill', targetId: 'e1', kind: 'crawler', x: 200, y: 300, radius: 18, angle: -Math.PI / 2, overkillDamage: 5, isBoss: false, isSplit: false },
      { type: 'kill', targetId: 'e2', kind: 'crawler', x: 240, y: 300, radius: 18, angle: -Math.PI / 2, overkillDamage: 5, isBoss: false, isSplit: false },
    ]);
    expect(pipe.screenShake.trauma).toBeLessThanOrEqual(0.55);

    // Non-heavy max trauma caps camera rotation to <= 25% of maxRotationRad
    const shake = new ScreenShakeController();
    shake.addTrauma(1.0, 1, 0, false);
    for (let i = 0; i < 20; i += 1) {
      const s = shake.sample(DEFAULT_ACCESSIBILITY);
      expect(Math.abs(s.rotationRad)).toBeLessThanOrEqual(
        DEFAULT_FEEL_CONFIG.screenShake.maxRotationRad * 0.25 + 1e-6,
      );
      shake.update(10);
    }
  });

  it('[P1 2.3] emits zero bright muzzle_flash cones when flashEnabled is false', () => {
    const pipe = new FeedbackPipeline({
      seed: 19,
      accessibility: { flashEnabled: false, flashIntensity: 0 },
    });
    pipe.ingest([{ type: 'fire', weaponId: 'autocannon', x: 270, y: 820, angle: -Math.PI / 2 }]);
    const muzzleFlashes = pipe.particles.getActive().filter((p) => p.kind === 'muzzle_flash');
    expect(muzzleFlashes.length).toBe(0);
  });

  it('[P1 3.2 & 3.3 & 5.1 & 5.2] enforces full crit/armored collision boxes, WCAG AA HUD border, and high-contrast 11px crit badge', () => {
    const pool = new DamageNumberPool(undefined, 20261129, {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    });
    const crit = pool.spawn({
      x: 270,
      y: 400,
      damage: 192,
      isCrit: true,
      armorMitigated: false,
      targetId: 't1',
    });
    // Crit boxHeight must cover top '暴击' tab & bevel clearance (>= fontSizePx + 24)
    expect(crit.boxHeight).toBeGreaterThanOrEqual(crit.fontSizePx + 24);

    const armored = pool.spawn({
      x: 180,
      y: 400,
      damage: 12,
      isCrit: false,
      armorMitigated: true,
      targetId: 't2',
    });
    // Armored boxWidth must include left '//' deflection ticks (>= 50px for 2-digit)
    expect(armored.boxWidth).toBeGreaterThanOrEqual(50);

    // WCAG 1.4.11 UI border contrast >= 3.0:1 against deep asphalt #25282D
    expect(contrastRatio(PALETTE.hud.panelBorder, PALETTE.road.asphalt)).toBeGreaterThanOrEqual(3.0);

    // Crit badge text uses crisp 11px dark text (#120D0A) on critAccent (#FF6B2B) -> 6.73:1 >= 4.5:1 AA
    expect(contrastRatio(PALETTE.damageNumber.critPlateBg, PALETTE.damageNumber.critAccent)).toBeGreaterThanOrEqual(4.5);
  });

  it('[P1 4.2] reuses same-tier free slots and caches font metrics for single-upload cross-tier reuse', () => {
    const mock = createMockPhaserScene();
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
    const mainTexts = mock.texts.filter((_, idx) => idx % 2 === 0);

    // Frame 1: TIER_RENDER_ORDER renders normal first (slot 0 = normal id 2), then crit (slot 1 = crit id 1)
    const c1 = makeDamageItem({ id: 1, text: '88', tier: 'crit', fontSizePx: 28, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    const n1 = makeDamageItem({ id: 2, text: '24', tier: 'normal', fontSizePx: 26 });
    renderer.render([c1, n1]);
    expect(mainTexts[0]?.metrics.fontSize).toBe(26);
    expect(mainTexts[1]?.metrics.fontSize).toBe(28);

    // Frame 2: both expire
    renderer.render([]);
    const styleCallsBefore = mainTexts.reduce((sum, t) => sum + t.styleCalls, 0);
    const textCallsBefore = mainTexts.reduce((sum, t) => sum + t.textCalls, 0);
    const updatesBefore = mainTexts.reduce((sum, t) => sum + t.updateTextCalls, 0);

    // Case A (same-tier + same-text): picks previously-crit slot 1 with 0 styleCalls, 0 textCalls, 0 GPU uploads
    const c2 = makeDamageItem({ id: 3, text: '88', tier: 'crit', fontSizePx: 28, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    renderer.render([c2]);
    expect(mainTexts.reduce((sum, t) => sum + t.styleCalls, 0)).toBe(styleCallsBefore);
    expect(mainTexts.reduce((sum, t) => sum + t.textCalls, 0)).toBe(textCallsBefore);
    expect(mainTexts.reduce((sum, t) => sum + t.updateTextCalls, 0)).toBe(updatesBefore);
    expect(mainTexts[1]?.visible).toBe(true);
    expect(mainTexts[0]?.visible).toBe(false);

    // Case B (SLRU blank-slot priority [8849687b]): c3 ('96') claims virgin slot 2 using cached 28px crit metrics
    // in a single GPU upload, preserving hot-protected slot 1 ('88') rather than thrashing it.
    renderer.render([]);
    const slot2UpdatesBefore = mainTexts[2]!.updateTextCalls;
    const c3 = makeDamageItem({ id: 4, text: '96', tier: 'crit', fontSizePx: 28, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    renderer.render([c3]);
    expect(mainTexts.reduce((sum, t) => sum + t.styleCalls, 0)).toBe(styleCallsBefore + 1);
    expect(mainTexts.reduce((sum, t) => sum + t.textCalls, 0)).toBe(textCallsBefore + 1);
    expect(mainTexts.reduce((sum, t) => sum + t.updateTextCalls, 0)).toBe(updatesBefore + 1);
    expect(mainTexts[2]?.visible).toBe(true);
    expect(mainTexts[2]?.metrics.fontSize).toBe(28);
    expect(mainTexts[2]?.updateTextCalls).toBe(slot2UpdatesBefore + 1);
    expect(mainTexts[1]?.visible).toBe(false);

    // Case C (virgin-slot preservation + cross-tier reuse after crit metrics were cached):
    // First, c4 ('96') exact-reuses slot 2 (0 uploads) and c5 ('144') claims virgin slot 3 rather than
    // evicting warm normal slot 0 ('24'), using cached 28px crit metrics in a single GPU upload.
    renderer.render([]);
    const slot3UpdatesBefore = mainTexts[3]!.updateTextCalls;
    const c4 = makeDamageItem({ id: 5, text: '96', tier: 'crit', fontSizePx: 28, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    const c5 = makeDamageItem({ id: 6, text: '144', tier: 'crit', fontSizePx: 28, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    renderer.render([c4, c5]);
    expect(mainTexts[0]?.visible).toBe(false);
    expect(mainTexts[2]?.visible).toBe(true);
    expect(mainTexts[3]?.visible).toBe(true);
    expect(mainTexts[3]?.text).toBe('144');
    expect(mainTexts[3]?.metrics.fontSize).toBe(28);
    expect(mainTexts[3]?.updateTextCalls).toBe(slot3UpdatesBefore + 1);

    // Next, when all 4 pool slots are occupied by crits, warm normal slot 0 (26px) converts cross-tier
    // to crit 28px via deferred style.setStyle({ ...nextStyle, metrics }, false) + setText() -> 1 GPU upload,
    // and hot-protected crit slot 1 (already 28px crit) updates text in 1 GPU upload with 0 styleCalls!
    const slot0UpdatesBefore = mainTexts[0]!.updateTextCalls;
    const slot1StyleCallsBefore = mainTexts[1]!.styleCalls;
    const slot1UpdatesBefore = mainTexts[1]!.updateTextCalls;
    const c6 = makeDamageItem({ id: 7, text: '188', tier: 'crit', fontSizePx: 28, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    const c7 = makeDamageItem({ id: 8, text: '220', tier: 'crit', fontSizePx: 28, color: PALETTE.damageNumber.crit, strokeColor: PALETTE.damageNumber.critStroke });
    renderer.render([c4, c5, c6, c7]);
    expect(mainTexts[0]?.visible).toBe(true);
    expect(mainTexts[0]?.text).toBe('188');
    expect(mainTexts[0]?.metrics.fontSize).toBe(28);
    expect(mainTexts[0]?.updateTextCalls).toBe(slot0UpdatesBefore + 1);
    expect(mainTexts[1]?.visible).toBe(true);
    expect(mainTexts[1]?.text).toBe('220');
    expect(mainTexts[1]?.styleCalls).toBe(slot1StyleCallsBefore);
    expect(mainTexts[1]?.updateTextCalls).toBe(slot1UpdatesBefore + 1);
  });

  it('[Audit Defect #5.1a] returns strict ZERO_SHAKE from FeedbackPipeline.step() during hitstop freeze and resumes cleanly on unfreeze', () => {
    const freezePipe = new FeedbackPipeline({ seed: 501 });
    freezePipe.ingest([
      {
        type: 'hit',
        targetId: 'e-freeze',
        x: 270,
        y: 300,
        damage: 96,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 96,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
    ]);
    const frozenStep1 = freezePipe.step(16);
    expect(frozenStep1.frozen).toBe(true);
    expect(frozenStep1.shakeOffset).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    const frozenStep2 = freezePipe.step(16);
    expect(frozenStep2.frozen).toBe(true);
    expect(frozenStep2.shakeOffset).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    // After freeze expires (48ms crit hitstop), live shake resumes cleanly
    const unfrozenStep = freezePipe.step(20);
    expect(unfrozenStep.frozen).toBe(false);
    expect(Math.hypot(unfrozenStep.shakeOffset.offsetX, unfrozenStep.shakeOffset.offsetY)).toBeGreaterThan(0);
  });

  it('[Audit Defect #5.1b] caps sustained rapid-fire normal trauma via 1s leaky bucket over 300 frames while preserving heavy punches', () => {
    // Sustained rapid multi-hit combat: 300 frames of autocannon fire + 3 hits + kills every 15 frames
    // must NOT saturate > 50% of frames over 2px displacement
    const sustainPipe = new FeedbackPipeline({ seed: 502 });
    const frameMs = 1000 / 60;
    let framesOver2Px = 0;

    for (let f = 0; f < 300; f += 1) {
      const batch: RenderSimEvent[] = [
        {
          type: 'fire',
          weaponId: 'autocannon',
          x: 270,
          y: 826,
          angle: -Math.PI / 2,
        },
        {
          type: 'hit',
          targetId: `t-${f}-0`,
          x: 240,
          y: 320,
          damage: 24,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 24,
          armorMitigated: false,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
        },
        {
          type: 'hit',
          targetId: `t-${f}-1`,
          x: 270,
          y: 320,
          damage: 24,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 24,
          armorMitigated: false,
          hardness: 0.2,
          piercedCount: 1,
          angle: -Math.PI / 2,
        },
        {
          type: 'hit',
          targetId: `t-${f}-2`,
          x: 300,
          y: 320,
          damage: 24,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 24,
          armorMitigated: false,
          hardness: 0.2,
          piercedCount: 2,
          angle: -Math.PI / 2,
        },
      ];
      if (f > 0 && f % 15 === 0) {
        batch.push({
          type: 'kill',
          targetId: `t-${f}-0`,
          kind: 'crawler',
          x: 240,
          y: 320,
          radius: 17,
          angle: -Math.PI / 2,
          overkillDamage: 8,
          isBoss: false,
          isSplit: false,
        });
      }
      sustainPipe.ingest(batch);
      const stepRes = sustainPipe.step(frameMs);
      const disp = Math.hypot(stepRes.shakeOffset.offsetX, stepRes.shakeOffset.offsetY);
      if (disp > 2) {
        framesOver2Px += 1;
      }
    }

    expect(framesOver2Px / 300).toBeLessThan(0.25);

    // Heavy impacts (turret_hit / boss_kill) still punch clearly right after sustained combat
    sustainPipe.step(80); // clear any residual hitstop
    sustainPipe.ingest([
      {
        type: 'turret_hit',
        x: 270,
        y: 860,
        damage: 15,
        angle: Math.PI / 2,
        hpRemaining: 85,
      },
    ]);
    const heavyStep = sustainPipe.step(frameMs);
    expect(sustainPipe.screenShake.isHeavyActive).toBe(true);
    expect(Math.hypot(heavyStep.shakeOffset.offsetX, heavyStep.shakeOffset.offsetY)).toBeGreaterThan(2.0);
  });

  it('[Audit Defect #5.2] deduplicates same-tick overheat(entered:true) + overheat_blast into a single overheat RenderSimEvent', () => {
    const adapter = createSimPresentationAdapter();
    const sim = createSimState(503);
    sim.turret.heat = 100;

    // Order A: overheat(entered:true) followed by overheat_blast on the same tick (exact engine.ts emission order)
    const sameTickBatchA: readonly SimEvent[] = [
      { type: 'overheat', tick: 42, entered: true },
      { type: 'overheat_blast', tick: 42, x: 270, y: 820, radius: 135, hitCount: 3 },
    ];
    const mappedA = adapter.toRenderEvents(sameTickBatchA, sim);
    const overheatsA = mappedA.filter((e) => e.type === 'overheat');
    expect(overheatsA.length).toBe(1);
    expect(overheatsA[0]).toMatchObject({ type: 'overheat', x: 270, y: 820 });

    // Order B: overheat_blast followed by overheat(entered:true) on the same tick
    const sameTickBatchB: readonly SimEvent[] = [
      { type: 'overheat_blast', tick: 43, x: 270, y: 820, radius: 135, hitCount: 2 },
      { type: 'overheat', tick: 43, entered: true },
    ];
    const mappedB = adapter.toRenderEvents(sameTickBatchB, sim);
    expect(mappedB.filter((e) => e.type === 'overheat').length).toBe(1);

    // Distinct ticks still each emit one overheat event
    const multiTickBatch: readonly SimEvent[] = [
      { type: 'overheat', tick: 50, entered: true },
      { type: 'overheat_blast', tick: 50, x: 270, y: 820, radius: 135, hitCount: 1 },
      { type: 'overheat', tick: 120, entered: true },
    ];
    const mappedMulti = adapter.toRenderEvents(multiTickBatch, sim);
    expect(mappedMulti.filter((e) => e.type === 'overheat').length).toBe(2);
  });

  it('routes boss_ability trigger shake through normal trauma batch/rate budgets while boss_phase_change stays heavy', () => {
    const pipe = new FeedbackPipeline({ seed: 504 });
    // Multiple non-summon boss_ability triggers in a single batch must be capped by MAX_BATCH_NORMAL_TRAUMA (0.48)
    pipe.ingest([
      { type: 'boss_ability', targetId: 'b1', kind: 'tidebringer-ironspine', abilityKind: 'heat_flare', phase: 'trigger', x: 270, y: 490, value: 18 },
      { type: 'boss_ability', targetId: 'b1', kind: 'tidebringer-ironspine', abilityKind: 'lunge_surge', phase: 'trigger', x: 270, y: 490, value: 2.2 },
      { type: 'boss_ability', targetId: 'b1', kind: 'tidebringer-ironspine', abilityKind: 'heat_flare', phase: 'trigger', x: 270, y: 490, value: 18 },
    ]);
    expect(pipe.screenShake.trauma).toBeLessThanOrEqual(0.48 + 1e-6);
    expect(pipe.screenShake.isHeavyActive).toBe(false);

    // boss_phase_change stays a crisp heavy punctuation shake
    pipe.ingest([
      { type: 'boss_phase_change', targetId: 'b1', kind: 'tidebringer-ironspine', name: '铁脊执潮者', fromForm: 1, toForm: 2, phaseName: '裂脊召潮', shieldGranted: 0 },
    ]);
    expect(pipe.screenShake.isHeavyActive).toBe(true);
  });

  it('[Audit BUG 3 P1] rate-limits rapid multi-breach heavy trauma and caps heavy offset/camera roll to anti-nausea comfort bounds', () => {
    const pipe = new FeedbackPipeline({ seed: 505 });
    const frameMs = 1000 / 60;
    let maxTrauma = 0;
    let maxPx = 0;
    let maxRotDeg = 0;

    // 6 ashers breaching the defense line 5 frames (83ms) apart over 0.42s
    for (let frame = 0; frame < 60; frame += 1) {
      if (frame < 30 && frame % 5 === 0) {
        pipe.ingest([
          {
            type: 'turret_hit',
            x: 270,
            y: 860,
            damage: 12,
            angle: Math.PI / 2,
            hpRemaining: Math.max(0, 100 - ((frame / 5) + 1) * 12),
          },
        ]);
      }
      const step = pipe.step(frameMs);
      if (pipe.screenShake.trauma > maxTrauma) {
        maxTrauma = pipe.screenShake.trauma;
      }
      const px = Math.hypot(step.shakeOffset.offsetX, step.shakeOffset.offsetY);
      if (px > maxPx) {
        maxPx = px;
      }
      const rotDeg = (Math.abs(step.shakeOffset.rotationRad) * 180) / Math.PI;
      if (rotDeg > maxRotDeg) {
        maxRotDeg = rotDeg;
      }
    }

    expect(maxTrauma).toBeLessThan(0.85);
    expect(maxPx).toBeLessThanOrEqual(7.0);
    expect(maxRotDeg).toBeLessThanOrEqual(0.25);
  });

  it('[Boss Entrance P2] suppresses stale bossWarningActive in RenderWorldSnapshot after defeat during Tide 5 warning window', () => {
    const sim = createSimState(506);
    sim.tideState.bossWarningTicksLeft = 80;
    sim.tideState.bossWarningName = '铁脊执潮者';
    sim.phase = 'combat';
    expect(adaptSimStateToRenderSnapshot(sim).bossWarningActive).toBe(true);

    sim.phase = 'defeat';
    expect(adaptSimStateToRenderSnapshot(sim).bossWarningActive).toBe(false);
    expect(adaptSimStateToRenderSnapshot(sim).bossWarningProgress).toBe(0);
  });

  it('[Audit P2-2] HitstopController.setConfig preserves active 115ms boss_kill freeze without truncating to maxMs (60ms)', () => {
    const hs = new HitstopController({ bossKillMs: 115 });
    expect(hs.trigger('boss_kill')).toBe(true);
    expect(hs.remainingMs).toBe(115);

    hs.advance(16);
    expect(hs.remainingMs).toBeCloseTo(99, 4);

    // Updating config mid-boss_kill freeze must keep bossKillMs upper cap (not truncate to 60ms)
    hs.setConfig({ scale: 1 });
    expect(hs.remainingMs).toBeCloseTo(99, 4);

    // Scaling down to 0.5 halves relative to 115ms (57.5 - 16 = 41.5ms)
    hs.setConfig({ scale: 0.5 });
    expect(hs.remainingMs).toBeCloseTo(41.5, 4);
  });

  it('[R17-AUD-2] guards DamageNumberPool clockMs overflow, extreme entity anchor coordinates, and maxActive/maxParticles array caps', () => {
    // 1. Huge dtMs (1e308) must not overflow clockMs to +Infinity or freeze comboIndex at 0
    const clockPool = new DamageNumberPool({ handoffEnabled: false }, 20261702);
    clockPool.update(1e308);
    clockPool.update(1e308);
    const c0 = clockPool.spawn({
      x: 240,
      y: 360,
      damage: 25,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r17-combo',
      entityX: 240,
      entityY: 360,
      entityRadius: 17,
    });
    clockPool.update(16);
    const c1 = clockPool.spawn({
      x: 240,
      y: 360,
      damage: 25,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r17-combo',
      entityX: 240,
      entityY: 360,
      entityRadius: 17,
    });
    expect(c0.comboIndex, '[R17-AUD-2] first hit starts combo at 0').toBe(0);
    expect(c1.comboIndex, '[R17-AUD-2] rapid follow-up hit after update(1e308) must advance comboIndex to 1').toBe(1);
    clockPool.update(600);
    const cReset = clockPool.spawn({
      x: 240,
      y: 360,
      damage: 25,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r17-combo',
      entityX: 240,
      entityY: 360,
      entityRadius: 17,
    });
    expect(cReset.comboIndex, '[R17-AUD-2] combo window still expires normally after 600ms').toBe(0);

    // 2. Extreme finite entityY/entityRadius must never leak -Infinity into item.y or item.originY
    const unboundedPool = new DamageNumberPool({ handoffEnabled: false }, 20261703, null);
    const extremeItem = unboundedPool.spawn({
      x: 200,
      y: 200,
      damage: 50,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r17-extreme',
      entityX: 200,
      entityY: -1e308,
      entityRadius: 1e308,
    });
    expect(Number.isFinite(extremeItem.x), '[R17-AUD-2] extremeItem.x must be finite').toBe(true);
    expect(Number.isFinite(extremeItem.y), '[R17-AUD-2] extremeItem.y must be finite').toBe(true);
    expect(Number.isFinite(extremeItem.originX), '[R17-AUD-2] extremeItem.originX must be finite').toBe(true);
    expect(Number.isFinite(extremeItem.originY), '[R17-AUD-2] extremeItem.originY must be finite').toBe(true);

    // 3. normalizeFeelConfig caps maxActive (<= 512) and maxParticles (<= 4096) so setConfig never throws RangeError
    const normalized = normalizeFeelConfig({
      damageNumbers: { maxActive: 1e308 },
      particles: { maxParticles: 1e308 },
    });
    expect(normalized.damageNumbers.maxActive).toBeGreaterThanOrEqual(1);
    expect(normalized.damageNumbers.maxActive).toBeLessThanOrEqual(512);
    expect(normalized.particles.maxParticles).toBeGreaterThanOrEqual(1);
    expect(normalized.particles.maxParticles).toBeLessThanOrEqual(4096);

    const resizePool = new DamageNumberPool({ maxActive: 16 }, 20261704);
    expect(() => resizePool.setConfig({ maxActive: 1e308 })).not.toThrow();
    expect(() => new ParticleBudgetPool({ maxParticles: 1e308 })).not.toThrow();
  });

  it('[R18-AUD-5b] FeedbackPipeline fire recoil ignores Object.prototype weaponId keys and uses autocannon fallback', () => {
    const pipeline = new FeedbackPipeline({ seed: 1852 });
    pipeline.ingest([
      {
        type: 'fire',
        weaponId: 'toString' as unknown as 'autocannon',
        x: 270,
        y: 800,
        angle: -Math.PI / 2,
      },
    ]);
    expect(
      pipeline.recoilOffset,
      '[R18-AUD-5b] prototype weaponId must fall back to autocannon recoil (3px), not NaN -> 0',
    ).toBe(3);
  });

  it('[R20-AUD-2/3/5] caps per-event particle counts & finite sizing, guards HitFlashController clockMs overflow, and wraps ScreenShakeController phase', () => {
    // 1. [R20-AUD-2] Per-event particle counts capped & emit loop bounded by pool capacity; huge radius/overPen stays finite
    const cfg = normalizeFeelConfig({
      particles: {
        maxParticles: 64,
        muzzleSparksCount: 200_000,
        hitSparksNormal: 200_000,
        hitSparksArmored: 200_000,
        hitSparksCrit: 200_000,
        killShardsCount: 200_000,
        killShardsBossCount: 200_000,
      },
    });
    expect(cfg.particles.muzzleSparksCount).toBeLessThanOrEqual(256);
    expect(cfg.particles.hitSparksNormal).toBeLessThanOrEqual(256);
    expect(cfg.particles.hitSparksArmored).toBeLessThanOrEqual(256);
    expect(cfg.particles.hitSparksCrit).toBeLessThanOrEqual(256);
    expect(cfg.particles.killShardsCount).toBeLessThanOrEqual(256);
    expect(cfg.particles.killShardsBossCount).toBeLessThanOrEqual(256);

    const pPool = new ParticleBudgetPool(cfg.particles, 20262002);
    pPool.emitMuzzleFlash(270, 800, -Math.PI / 2);
    expect(pPool.stats().evictedCount).toBeLessThanOrEqual(64);

    pPool.clear();
    pPool.emitKillBurst(270, 360, 1e308, 0, { isBoss: true });
    pPool.emitOverPenTrail(-1e308, 0, 1e308, 0, 1);
    for (const p of pPool.getActive()) {
      expect(Number.isFinite(p.endSize), '[R20-AUD-2] particle endSize must be finite').toBe(true);
      expect(Number.isFinite(p.length), '[R20-AUD-2] particle length must be finite').toBe(true);
      expect(Number.isFinite(p.x), '[R20-AUD-2] particle x must be finite').toBe(true);
      expect(Number.isFinite(p.y), '[R20-AUD-2] particle y must be finite').toBe(true);
    }

    // 2. [R20-AUD-3] HitFlashController clockMs overflow/precision-loss must never lock hordeBrightSaturated or bypass strobe cap
    const hf = new HitFlashController();
    hf.update(1e308);
    hf.update(1e308);
    for (let i = 0; i < 8; i += 1) {
      hf.trigger(`t-${i}`, 0.2);
    }
    hf.update(5000);
    hf.trigger('fresh-target', 0.2);
    const freshSt = hf.getFlashState('fresh-target');
    expect(freshSt.suppressedStrobe, '[R20-AUD-3] fresh target 5s later must NOT stay permanently strobe-locked').toBe(false);
    expect(freshSt.alpha).toBeGreaterThan(0.5);

    // 3. [R20-AUD-5] ScreenShakeController phase accumulation must never overflow to Infinity -> NaN sample()
    const shake = new ScreenShakeController();
    for (let i = 0; i < 60; i += 1) {
      shake.update(1e308);
    }
    shake.addTrauma(0.8, 1, 0, true);
    const sample = shake.sample();
    expect(Number.isFinite(sample.offsetX), '[R20-AUD-5] offsetX must stay finite').toBe(true);
    expect(Number.isFinite(sample.offsetY), '[R20-AUD-5] offsetY must stay finite').toBe(true);
    expect(Number.isFinite(sample.rotationRad), '[R20-AUD-5] rotationRad must stay finite').toBe(true);
  });

  it('[R21-AUD-3] HitstopController.trigger rejects unknown kind without NaN-poisoning freeze or budget state', () => {
    const hs = new HitstopController();
    const bogusResult = hs.trigger('bogus' as unknown as Parameters<HitstopController['trigger']>[0]);
    expect(bogusResult, '[R21-AUD-3] unknown HitstopKind must return false').toBe(false);
    const step = hs.advance(16);
    expect(step.frozen).toBe(false);
    expect(step.freezeRemainingMs).toBe(0);
    expect(step.effectiveDtMs).toBe(16);
    // Subsequent valid trigger must still succeed (proving budgetRemainingMs was NOT poisoned with NaN)
    expect(hs.trigger('kill')).toBe(true);
  });

  it('[R23-AUD-5a] bounds particle lifetimes in normalizeFeelConfig and clamps ParticleBudgetPool.update dtMs so huge dt never overflows coords/angle', () => {
    const cfg = normalizeFeelConfig({
      particles: {
        killRingLifetimeMs: 1e308,
        killShardsLifetimeMs: 1e308,
        overPenTrailLifetimeMs: 1e308,
      },
    });
    expect(cfg.particles.killRingLifetimeMs).toBeLessThanOrEqual(60_000);
    expect(cfg.particles.killShardsLifetimeMs).toBeLessThanOrEqual(60_000);
    expect(cfg.particles.overPenTrailLifetimeMs).toBeLessThanOrEqual(60_000);

    // ParticleBudgetPool normalizes constructor lifetimes to <= 60_000 ms and clamps update(dtMs) to <= 60_000 ms
    const rawPool = new ParticleBudgetPool({
      ...DEFAULT_FEEL_CONFIG.particles,
      killShardsLifetimeMs: 1e308,
      killRingLifetimeMs: 1e308,
    });
    rawPool.emitKillBurst(270, 360, 16, 0);
    rawPool.update(59_999);
    const activeBeforeExpiry = rawPool.getActive();
    expect(activeBeforeExpiry.length).toBeGreaterThan(0);
    for (const p of activeBeforeExpiry) {
      expect(Number.isFinite(p.x), '[R23-AUD-5a] particle x must remain finite').toBe(true);
      expect(Number.isFinite(p.y), '[R23-AUD-5a] particle y must remain finite').toBe(true);
      expect(Number.isFinite(p.angle), '[R23-AUD-5a] particle angle must remain finite').toBe(true);
    }
    rawPool.update(1e307);
    expect(rawPool.getActive()).toHaveLength(0);
  });
});
