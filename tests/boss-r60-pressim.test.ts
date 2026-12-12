import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  BOSS_BAR_WALK_IN_FADE_START,
  BOSS_FIXED_DT_MS,
  BossPresentationController,
  computeBossBarWalkInAlpha,
  type BossPresentationInput,
  type BossSnapshot,
} from '../src/render/bossPresentation.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  TICK_RATE,
  TURRET_X,
  createSimState,
  hashSimState,
  makeWardenSpec,
  spawnAsherFromSpec,
  spawnTidebringerSummons,
  stepSim,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  DEFAULT_INTERRUPT_STAGGER_TICKS,
  isTidebringerBarrageCoreExposed,
  maybeTriggerTidebringerChargeInterrupt,
} from '../src/sim/tidebringer.ts';

function makePresInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 180,
    pendingSpawns: [],
    activeBoss: null,
    ...overrides,
  };
}

function makeBossSnap(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 6001,
    name: '铁脊执潮者',
    tidebringerId: 'tidebringer-ironspine',
    x: 270,
    y: -44,
    radius: 44,
    hp: 560,
    maxHp: 560,
    shield: 157,
    maxShield: 157,
    formIndex: 1,
    entranceComplete: false,
    ...overrides,
  };
}

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 10,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    ...overrides,
  };
}

function makeEmptyHoldProvider(): (tide: number) => TideConfig {
  return (tide) => ({
    tide,
    name: 'R60-Hold-Tide',
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: {
          id: 'dummy_hold',
          name: '占位灰者',
          archetype: 'crawler',
          maxHp: 1_000_000,
          maxShield: 0,
          armor: 0,
          speed: 0,
          radius: 12,
          contactDamage: 0,
          reward: 0,
        },
        count: 1,
        spawnIntervalTicks: 999_999,
        startDelayTicks: 999_999,
        laneX: [HIGHWAY_LANES[0]!],
      },
    ],
  });
}

function makeVeilcasterP2State(
  seed: number,
  turretDamage: number,
): { readonly state: SimState; readonly boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 5000,
    turretSpec: makePrecisionTurret({ damage: turretDamage }),
    tideProvider: () => ({
      tide: 10,
      name: 'R60-Veilcaster-P2',
      isBossTide: true,
      intermissionTicks: 0,
      groups: [
        {
          spec: makeWardenSpec(10),
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[2]!],
        },
      ],
    }),
  });
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = state.ashers.find((a) => a.isBoss)!;
  const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
  const p2 = veilDef.phases[1]!;
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  boss.formIndex = 2;
  boss.x = TURRET_X;
  boss.y = 460;
  boss.vx = 0;
  boss.vy = 0;
  boss.speed = p2.speed;
  boss.stopRange = p2.stopRange;
  boss.hardness = p2.armorHardness;
  boss.baseHardness = p2.armorHardness;
  boss.shieldDamageReduction = p2.shieldDamageReduction;
  boss.kbResist = p2.knockbackResist;
  boss.maxShield = Math.round(boss.maxHp * p2.shieldGrantRatio); // 114
  boss.shield = boss.maxShield;
  boss.hp = 640;
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.chargeInterruptThresholdRatio = 0.04;
  boss.chargeInterruptPushbackPx = 0;
  boss.shieldTetherReduction = 0;
  boss.shieldTetherMaxLinks = 0;
  boss.activeTetherCount = 0;
  boss.summonCooldownTicks = 9999;
  boss.pressureCooldownTicks = 9999;
  return { state, boss };
}

describe('Commit #89K-R60-PresSim: Boss Presentation & Sim Quality Fixes (Zero Golden-Hash Drift)', () => {
  describe('R60-C3-1 [P0]: Top Boss HP Bar walk-in smoothstep fade (0.60 -> 1.0) eliminates upper-lane Boss occlusion', () => {
    it('exports pure computeBossBarWalkInAlpha & BOSS_BAR_WALK_IN_FADE_START = 0.6 with monotonic smoothstep, zero occlusion behind HUD/bar, and NaN safety', () => {
      expect(BOSS_BAR_WALK_IN_FADE_START, 'BOSS_BAR_WALK_IN_FADE_START must be exported as 0.6').toBe(
        0.6,
      );
      expect(typeof computeBossBarWalkInAlpha, 'computeBossBarWalkInAlpha must be exported').toBe(
        'function',
      );

      // Spawn (-44) through upper-lane occlusion band (y=66 behind top HUD + Boss bar 66..108) -> exact 0
      expect(computeBossBarWalkInAlpha(-44, 44, 152, false)).toBe(0);
      expect(computeBossBarWalkInAlpha(0, 44, 152, false)).toBe(0);
      expect(computeBossBarWalkInAlpha(66, 44, 152, false)).toBe(0);
      // Exact 0.60 boundary: simY = 0.60 * (152 + 44) - 44 = 73.6 -> 0
      expect(computeBossBarWalkInAlpha(73.6, 44, 152, false)).toBe(0);
      // Midpoint 0.80: simY = 0.80 * 196 - 44 = 112.8 -> smoothstep(0.5) = 0.5
      expect(computeBossBarWalkInAlpha(112.8, 44, 152, false)).toBeCloseTo(0.5, 6);
      // Arrival at engageY or entranceComplete === true -> exact 1
      expect(computeBossBarWalkInAlpha(152, 44, 152, false)).toBe(1);
      expect(computeBossBarWalkInAlpha(-44, 44, 152, true)).toBe(1);

      // 41-step monotonic ramp from progress 0.60 -> 1.00 with zero cliffs
      let prev = 0;
      for (let i = 0; i <= 40; i += 1) {
        const progress = 0.6 + (0.4 * i) / 40;
        const simY = progress * (152 + 44) - 44;
        const alpha = computeBossBarWalkInAlpha(simY, 44, 152, false);
        expect(Number.isFinite(alpha)).toBe(true);
        expect(alpha).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(alpha - prev).toBeLessThanOrEqual(0.08);
        prev = alpha;
      }
      expect(prev).toBeCloseTo(1, 6);

      // Non-finite & edge guards fail safely inside [0, 1]
      const nanRes = computeBossBarWalkInAlpha(Number.NaN, Number.NaN, Number.NaN, false);
      expect(Number.isFinite(nanRes)).toBe(true);
      expect(nanRes).toBeGreaterThanOrEqual(0);
      expect(nanRes).toBeLessThanOrEqual(1);
    });

    it('keeps bar.alpha === 0 while all 4 Tidebringers spawn and pass behind the top HUD/bar slab, smoothly fades to 1 by engageY, preserves Law y=110 bound contract, isolates multi-Boss, and is 0-GC', () => {
      const specs: ReadonlyArray<{
        readonly tide: 5 | 10 | 15 | 20;
        readonly id: string;
        readonly name: string;
        readonly radius: number;
        readonly engageY: number;
      }> = [
        { tide: 5, id: 'tidebringer-ironspine', name: '铁脊执潮者', radius: 44, engageY: 152 },
        { tide: 10, id: 'tidebringer-veilcaster', name: '灰幕铸潮者', radius: 46, engageY: 154 },
        { tide: 15, id: 'tidebringer-breachfang', name: '蚀壁冲潮者', radius: 49, engageY: 157 },
        { tide: 20, id: 'tidebringer-ashencrown', name: '终烬执潮者', radius: 51, engageY: 181 },
      ];

      for (const sp of specs) {
        const ctrl = new BossPresentationController();
        // Frame 0 at spawn (-r): bar.visible=true (suppresses duplicate world HP bar) & bar.alpha=0 (no opaque slab over upper-lane Boss!)
        const atSpawn = ctrl.update(
          makePresInput({
            tide: sp.tide,
            tideTick: 180,
            activeBoss: makeBossSnap({
              id: 6100 + sp.tide,
              tidebringerId: sp.id,
              name: sp.name,
              radius: sp.radius,
              y: -sp.radius,
              entranceComplete: false,
            }),
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(atSpawn.bar.visible, `T${sp.tide} spawn keeps bar.visible=true`).toBe(true);
        expect(atSpawn.bar.alpha, `T${sp.tide} spawn bar.alpha MUST be 0 (no slab occlusion)`).toBe(
          0,
        );

        // Passing right behind top HUD + Boss bar slab (y = 66): bar.alpha MUST remain 0
        const behindBar = ctrl.update(
          makePresInput({
            tide: sp.tide,
            tideTick: 210,
            activeBoss: makeBossSnap({
              id: 6100 + sp.tide,
              tidebringerId: sp.id,
              name: sp.name,
              radius: sp.radius,
              y: 66,
              entranceComplete: false,
            }),
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(behindBar.bar.alpha, `T${sp.tide} y=66 behind bar slab MUST stay alpha=0`).toBe(0);

        // 80% walk-in progress -> midpoint smoothstep ~0.5
        const midY = 0.8 * (sp.engageY + sp.radius) - sp.radius;
        const midFade = ctrl.update(
          makePresInput({
            tide: sp.tide,
            tideTick: 230,
            activeBoss: makeBossSnap({
              id: 6100 + sp.tide,
              tidebringerId: sp.id,
              name: sp.name,
              radius: sp.radius,
              y: midY,
              entranceComplete: false,
            }),
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(midFade.bar.alpha, `T${sp.tide} 80% walk-in smoothstep midpoint`).toBeCloseTo(
          0.5,
          3,
        );

        // Arrival at engageY (entranceComplete: true) -> exact 1
        const arrived = ctrl.update(
          makePresInput({
            tide: sp.tide,
            tideTick: 250,
            activeBoss: makeBossSnap({
              id: 6100 + sp.tide,
              tidebringerId: sp.id,
              name: sp.name,
              radius: sp.radius,
              y: sp.engageY,
              entranceComplete: true,
            }),
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(arrived.bar.alpha, `T${sp.tide} arrived bar.alpha MUST reach 1`).toBe(1);
      }

      // Existing boss-visuals-audit contract: Ashencrown entering at y=110 (r=51, engageY=181)
      // has progress = 161/232 = 0.6940 -> bar.alpha ~0.140 (> 0.01 so damageNumberTopBound=118 stays green!)
      const lawCtrl = new BossPresentationController();
      const lawAt110 = lawCtrl.update(
        makePresInput({
          tide: 20,
          tideTick: 120,
          activeBoss: makeBossSnap({
            id: 6200,
            tidebringerId: 'tidebringer-ashencrown',
            name: '终烬执潮者',
            radius: 51,
            y: 110,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(lawAt110.bar.alpha).toBeGreaterThan(0.01);
      expect(lawAt110.bar.alpha).toBeLessThan(0.25);

      // Multi-Boss isolation: arrived activeBoss keeps bar.alpha=1 while distinct enteringBoss walks in at y=-44
      const multiCtrl = new BossPresentationController();
      const arrivedBoss = makeBossSnap({ id: 6301, y: 280, entranceComplete: true });
      const incomingBoss = makeBossSnap({ id: 6302, y: -44, entranceComplete: false });
      const multiState = multiCtrl.update(
        makePresInput({
          tide: 15,
          tideTick: 300,
          activeBoss: arrivedBoss,
          enteringBoss: incomingBoss,
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(multiState.bar.alpha, 'arrived activeBoss must NOT fade when distinct enteringBoss walks in').toBe(
        1,
      );

      // Zero-GC reuse across 180 walk-in ticks
      const gcCtrl = new BossPresentationController();
      const firstRef = gcCtrl.update(
        makePresInput({ tide: 5, tideTick: 180, activeBoss: makeBossSnap({ id: 6400, y: -44 }) }),
        BOSS_FIXED_DT_MS,
      );
      const firstBarRef = firstRef.bar;
      let prevAlpha = firstRef.bar.alpha;
      for (let t = 1; t <= 180; t += 1) {
        const y = -44 + ((152 + 44) * t) / 180;
        const st = gcCtrl.update(
          makePresInput({
            tide: 5,
            tideTick: 180 + t,
            activeBoss: makeBossSnap({ id: 6400, y, entranceComplete: y >= 152 }),
          }),
          BOSS_FIXED_DT_MS,
        );
        expect(st).toBe(firstRef);
        expect(st.bar).toBe(firstBarRef);
        expect(st.bar.alpha).toBeGreaterThanOrEqual(prevAlpha - 1e-12);
        prevAlpha = st.bar.alpha;
      }
      expect(prevAlpha).toBe(1);
    });

    it('keeps spawnTidebringerSummons minY at least 12px below Boss HP bar (topEdge >= 120) and Law Badge (topEdge >= 142)', () => {
      // Standard Boss (non-Law): Veilcaster at high y=110 trying to summon ember-spitter (r=14)
      const stdState = createSimState(60101, {
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const stdBoss = spawnAsherFromSpec(stdState, makeWardenSpec(10), TURRET_X, [], 110);
      stdBoss.entranceComplete = true;
      const stdRows: number[] = [];
      spawnTidebringerSummons(
        stdState,
        stdBoss,
        {
          ashlingId: 'ember-spitter',
          onEnterCount: 1,
          periodicCount: 0,
          intervalSec: 10,
          maxTotalSummons: 1,
          flankOffset: 84,
        },
        1,
        [],
        {
          findBestLateralX: (_bx, candY) => {
            stdRows.push(candY);
            return null;
          },
          minClearanceToAshers: () => 50,
        },
      );
      expect(stdRows.length).toBeGreaterThan(0);
      for (const rowY of stdRows) {
        expect(rowY - 14, `standard Boss summon top edge (${rowY - 14}) must clear 108px bar by >=12px`).toBeGreaterThanOrEqual(
          120,
        );
      }

      // Law-override Boss (T20 Ashencrown P1): high y=120 trying to summon ember-spitter (r=14)
      const lawState = createSimState(60102, {
        enableUpgrades: false,
        tideProvider: makeEmptyHoldProvider(),
      });
      const lawBoss = spawnAsherFromSpec(lawState, makeWardenSpec(20), TURRET_X, [], 120);
      lawBoss.entranceComplete = true;
      const lawRows: number[] = [];
      spawnTidebringerSummons(
        lawState,
        lawBoss,
        {
          ashlingId: 'ember-spitter',
          onEnterCount: 1,
          periodicCount: 0,
          intervalSec: 10,
          maxTotalSummons: 1,
          flankOffset: 95,
        },
        1,
        [],
        {
          findBestLateralX: (_bx, candY) => {
            lawRows.push(candY);
            return null;
          },
          minClearanceToAshers: () => 50,
        },
      );
      expect(lawRows.length).toBeGreaterThan(0);
      for (const rowY of lawRows) {
        expect(rowY - 14, `Law Boss summon top edge (${rowY - 14}) must clear 130px Law Badge by >=12px`).toBeGreaterThanOrEqual(
          142,
        );
      }
    });
  });

  describe('R60-C5-1 [P2]: Veilcaster P2 unshielded ranged_barrage bare-core overload backfire', () => {
    it('deals phase-gated 3.5% maxHp overload backfire (40 HP on T10 maxHp=1140) with counterplayBreak: true while keeping Ashencrown core-exposure defense drop exclusive', () => {
      const veilDef = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
      const p2 = veilDef.phases[1]!;
      const p3 = veilDef.phases[2]!;
      expect(BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO).toBe(0.035);

      // 1. End-to-end unshielded Veilcaster P2 ranged_barrage interrupt (hp=640, shield=0, 60-dmg shot >= 4% threshold 46)
      const { state, boss } = makeVeilcasterP2State(60501, 60);
      boss.shield = 0;
      boss.hp = 640;
      boss.pressureCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.telegraphKind).toBe('ranged_barrage');
      // Ashencrown core-exposure defense drop MUST remain Ashencrown-exclusive
      expect(isTidebringerBarrageCoreExposed(boss)).toBe(false);
      expect(boss.hardness).toBeCloseTo(p2.armorHardness, 6);
      expect(boss.shieldDamageReduction).toBeCloseTo(p2.shieldDamageReduction, 6);

      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        );
      }

      const expectedBackfireHp = Math.round(
        boss.maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
      ); // Math.round(1140 * 0.035) = 40
      expect(expectedBackfireHp).toBe(40);
      expect(intrEv, 'Veilcaster P2 barrage interrupt must emit charge_interrupt trigger').toBeDefined();
      expect(intrEv?.counterplayBreak, 'Veilcaster P2 bare-core overload stamps counterplayBreak: true').toBe(
        true,
      );
      expect(intrEv?.backfireShieldDamage, 'bare-core overload omits backfireShieldDamage').toBeUndefined();
      expect(intrEv?.value).toBe(60 + expectedBackfireHp);
      expect(boss.hp).toBeCloseTo(640 - 60 - expectedBackfireHp, 5);
      expect(boss.chargeInterruptStaggerTicks).toBe(DEFAULT_INTERRUPT_STAGGER_TICKS);
      expect(p2.pressure?.kind).toBe('ranged_barrage');
      const p2IntervalSec = p2.pressure?.kind === 'ranged_barrage' ? p2.pressure.intervalSec : 0;
      expect(boss.pressureCooldownTicks).toBe(Math.round(p2IntervalSec * TICK_RATE));

      // 2. Phase-gate clamp strictly above P3 floor: ceil(1140 * 0.32) + 1 = 365 + 1 = 366 (NEVER skips P2->P3!)
      const p3Floor = Math.ceil(boss.maxHp * p3.hpThresholdRatio) + 1;
      expect(p3Floor).toBe(366);
      const { state: clampState, boss: clampBoss } = makeVeilcasterP2State(60502, 60);
      clampBoss.shield = 0;
      clampBoss.hp = p3Floor + 14; // 380 -> 40 backfire clamps to 366 (actual backfire = 14)
      clampBoss.telegraphKind = 'ranged_barrage';
      clampBoss.telegraphTicksLeft = 40;
      clampBoss.telegraphTotalTicks = 57;
      clampBoss.telegraphDamageTaken = 0;
      clampBoss.telegraphShieldDamageTaken = 0;
      const clampEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(clampState, clampBoss, 0, 60, clampEvs)).toBe(true);
      expect(clampBoss.formIndex, 'phase-gate clamp preserves formIndex=2').toBe(2);
      expect(clampBoss.hp, 'clamps strictly at ceil(maxHp * 0.32) + 1 = 366').toBe(p3Floor);
      const clampEv = clampEvs[0] as BossAbilityEvent;
      expect(clampEv.counterplayBreak).toBe(true);
      expect(clampEv.value).toBe(60 + 14);

      // 3. Floor boundary & sub-0.5 fractional dust parity:
      //    (a) Already at floor (hp === 366) -> 0 backfire, omit counterplayBreak
      clampBoss.hp = p3Floor;
      clampBoss.telegraphKind = 'ranged_barrage';
      clampBoss.telegraphTicksLeft = 40;
      clampBoss.telegraphDamageTaken = 0;
      const atFloorEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(clampState, clampBoss, 0, 60, atFloorEvs)).toBe(true);
      expect(clampBoss.hp).toBe(p3Floor);
      expect((atFloorEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();
      expect((atFloorEvs[0] as BossAbilityEvent).value).toBe(60);

      //    (b) Sub-0.5 fractional dust (hp = 366.4 -> actual 0.4 -> rounds to 0) -> omit counterplayBreak
      clampBoss.hp = p3Floor + 0.4;
      clampBoss.telegraphKind = 'ranged_barrage';
      clampBoss.telegraphTicksLeft = 40;
      clampBoss.telegraphDamageTaken = 0;
      const dustEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(clampState, clampBoss, 0, 60, dustEvs)).toBe(true);
      expect(clampBoss.hp).toBe(p3Floor);
      expect((dustEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();
      expect((dustEvs[0] as BossAbilityEvent).value).toBe(60);

      //    (c) >= 0.5 net backfire (hp = 366.6 -> actual 0.6 -> rounds to 1) -> counterplayBreak: true
      clampBoss.hp = p3Floor + 0.6;
      clampBoss.telegraphKind = 'ranged_barrage';
      clampBoss.telegraphTicksLeft = 40;
      clampBoss.telegraphDamageTaken = 0;
      const aboveHalfEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(clampState, clampBoss, 0, 60, aboveHalfEvs)).toBe(true);
      expect(clampBoss.hp).toBe(p3Floor);
      expect((aboveHalfEvs[0] as BossAbilityEvent).counterplayBreak).toBe(true);
      expect((aboveHalfEvs[0] as BossAbilityEvent).value).toBe(61);
    });

    it('enforces shielded mutual exclusion, sub-meaningful sliver parity, NaN fail-closed, R63-C5-1 P3 bare-core parity, and twin-run JSON round-trip determinism', () => {
      // 1. Shielded Veilcaster P2 takes 30% maxShield backfire (34), 0 bare-core HP backfire, omits counterplayBreak
      const { state: shState, boss: shBoss } = makeVeilcasterP2State(60511, 60);
      shBoss.hp = 640;
      shBoss.shield = 114;
      shBoss.telegraphKind = 'ranged_barrage';
      shBoss.telegraphTicksLeft = 40;
      shBoss.telegraphDamageTaken = 0;
      shBoss.telegraphShieldDamageTaken = 0;
      const shEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(shState, shBoss, 114, 60, shEvs)).toBe(true);
      expect(shBoss.hp).toBe(640);
      expect((shEvs[0] as BossAbilityEvent).backfireShieldDamage).toBe(Math.round(114 * 0.3));
      expect((shEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // 2. [FiveClassAudit_R66 Finding #3] Meaningful same-hit shield break at full threshold (60 >= 46):
      //    prevShield = 30 < targetShieldBackfire = 34 spills proportionally (Math.round(1140 * 0.035 * (34-30)/34) = 5 HP),
      //    while prevShield >= 34 (34 -> 0) deals 0 bare-core HP backfire
      shBoss.hp = 640;
      shBoss.shield = 0;
      shBoss.telegraphKind = 'ranged_barrage';
      shBoss.telegraphTicksLeft = 40;
      shBoss.telegraphDamageTaken = 0;
      shBoss.telegraphShieldDamageTaken = 0;
      const breakEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(shState, shBoss, 30, 60, breakEvs)).toBe(true);
      expect(shBoss.hp).toBe(635);
      expect((breakEvs[0] as BossAbilityEvent).counterplayBreak).toBe(true);

      shBoss.hp = 640;
      shBoss.shield = 0;
      shBoss.telegraphKind = 'ranged_barrage';
      shBoss.telegraphTicksLeft = 40;
      shBoss.telegraphDamageTaken = 0;
      shBoss.telegraphShieldDamageTaken = 0;
      const fullBreakEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(shState, shBoss, 34, 60, fullBreakEvs)).toBe(true);
      expect(shBoss.hp).toBe(640);
      expect((fullBreakEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // 3. Residual shield sliver (prevShield = 4 -> shield=0) at full 4% threshold -> smooth proportional spillover:
      //    Math.round(1140 * 0.035 * (34 - 4) / 34) = 35 HP (continuous across minMeaningfulShield boundary, 0 cliff!)
      shBoss.hp = 640;
      shBoss.shield = 0;
      shBoss.telegraphKind = 'ranged_barrage';
      shBoss.telegraphTicksLeft = 40;
      shBoss.telegraphDamageTaken = 0;
      shBoss.telegraphShieldDamageTaken = 0;
      const sliverEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(shState, shBoss, 4, 60, sliverEvs)).toBe(true);
      expect(shBoss.hp).toBe(605);
      expect((sliverEvs[0] as BossAbilityEvent).counterplayBreak).toBe(true);

      // 4. NaN prevShield / NaN shield fail-closed -> 0 bare-core HP backfire
      shBoss.hp = 640;
      shBoss.shield = 0;
      shBoss.telegraphKind = 'ranged_barrage';
      shBoss.telegraphTicksLeft = 40;
      shBoss.telegraphDamageTaken = 0;
      const nanPrevEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(shState, shBoss, Number.NaN, 60, nanPrevEvs)).toBe(true);
      expect(shBoss.hp).toBe(640);
      expect((nanPrevEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      shBoss.hp = 640;
      shBoss.shield = Number.NaN;
      shBoss.telegraphKind = 'ranged_barrage';
      shBoss.telegraphTicksLeft = 40;
      shBoss.telegraphDamageTaken = 0;
      const nanCurEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(shState, shBoss, 0, 60, nanCurEvs)).toBe(true);
      expect(shBoss.hp).toBe(640);
      expect((nanCurEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // 5. [R63-C5-1] Veilcaster P3 (孤幕崩压) unshielded ranged_barrage interrupt grants 3.5% maxHp
      //    (40 HP) bare-core overload parity (counterplayBreak: true, clamped >= 1 HP) alongside its
      //    explicit 65u (48.75px) pushback & 0.75s (45t) stagger, while shielded P3 & non-bare-core
      //    Bosses (Breachfang P1 / Ironspine P3) remain strictly excluded from bare-core HP backfire.
      const { state: p3State, boss: p3Boss } = makeVeilcasterP2State(60512, 60);
      p3Boss.formIndex = 3;
      p3Boss.y = 460;
      p3Boss.hp = 350;
      p3Boss.shield = 0;
      p3Boss.maxShield = Math.round(p3Boss.maxHp * 0.08); // 91
      p3Boss.chargeInterruptPushbackPx = undefined;
      p3Boss.telegraphKind = 'ranged_barrage';
      p3Boss.telegraphTicksLeft = 40;
      p3Boss.telegraphTotalTicks = 51;
      p3Boss.telegraphDamageTaken = 0;
      p3Boss.telegraphShieldDamageTaken = 0;
      const p3Evs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(p3State, p3Boss, 0, 60, p3Evs)).toBe(true);
      expect(p3Boss.hp, '[R63-C5-1] Veilcaster P3 bare-core overload deals 40 HP backfire (350 -> 310)').toBe(
        310,
      );
      expect((p3Evs[0] as BossAbilityEvent).counterplayBreak).toBe(true);
      expect((p3Evs[0] as BossAbilityEvent).backfireShieldDamage).toBeUndefined();
      expect((p3Evs[0] as BossAbilityEvent).value).toBe(100);
      expect(p3Boss.y, '[R63-C5-1] Veilcaster P3 still applies explicit 65u (48.75px) pushback').toBeCloseTo(
        460 - 65 * 0.75,
        4,
      );
      expect(p3Boss.chargeInterruptStaggerTicks, '[R63-C5-1] Veilcaster P3 still applies 0.75s (45t) stagger').toBe(
        Math.round(0.75 * TICK_RATE),
      );

      // 5b. Veilcaster P3 final-form bare-core floor strictly clamps >= 1 HP (never executes Boss directly)
      p3Boss.hp = 18;
      p3Boss.shield = 0;
      p3Boss.telegraphKind = 'ranged_barrage';
      p3Boss.telegraphTicksLeft = 40;
      p3Boss.telegraphDamageTaken = 0;
      p3Boss.telegraphShieldDamageTaken = 0;
      const p3FloorEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(p3State, p3Boss, 0, 60, p3FloorEvs)).toBe(true);
      expect(p3Boss.hp, '[R63-C5-1] Veilcaster P3 bare-core clamps strictly >= 1 HP').toBe(1);
      expect((p3FloorEvs[0] as BossAbilityEvent).counterplayBreak).toBe(true);
      expect((p3FloorEvs[0] as BossAbilityEvent).value).toBe(60 + 17);

      // 5c. Shielded Veilcaster P3 takes 30% maxShield backfire (27), 0 bare-core HP backfire, omits counterplayBreak
      p3Boss.hp = 350;
      p3Boss.shield = p3Boss.maxShield; // 91
      p3Boss.telegraphKind = 'ranged_barrage';
      p3Boss.telegraphTicksLeft = 40;
      p3Boss.telegraphDamageTaken = 0;
      p3Boss.telegraphShieldDamageTaken = 0;
      const p3ShEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(p3State, p3Boss, 91, 60, p3ShEvs)).toBe(true);
      expect(p3Boss.hp, 'shielded Veilcaster P3 receives 0 bare-core HP backfire').toBe(350);
      expect((p3ShEvs[0] as BossAbilityEvent).backfireShieldDamage).toBe(Math.round(91 * 0.3));
      expect((p3ShEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // 5d. Negative control: non-bare-core Boss (Ironspine P3 unshielded) receives 0 bare-core HP backfire
      const ironState = createSimState(60514, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 60 }),
        tideProvider: () => ({
          tide: 5,
          name: 'R63-Ironspine-Neg',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(5),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
          ],
        }),
      });
      stepSim(ironState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const ironBoss = ironState.ashers.find((a) => a.isBoss)!;
      ironBoss.entranceComplete = true;
      ironBoss.phase1SummonTriggered = true;
      ironBoss.formIndex = 3;
      ironBoss.hp = 160;
      ironBoss.shield = 0;
      ironBoss.telegraphKind = 'ranged_barrage';
      ironBoss.telegraphTicksLeft = 40;
      ironBoss.telegraphTotalTicks = 51;
      ironBoss.telegraphDamageTaken = 0;
      ironBoss.telegraphShieldDamageTaken = 0;
      ironBoss.chargeInterruptThresholdRatio = 0.04;
      const ironEvs: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(ironState, ironBoss, 0, 60, ironEvs)).toBe(true);
      expect(ironBoss.hp, 'non-bare-core Boss (Ironspine P3) receives 0 bare-core HP backfire').toBe(160);
      expect((ironEvs[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

      // 6. Twin-run + mid-interrupt JSON round-trip determinism
      const runDet = (roundTrip: boolean): string[] => {
        const pair = makeVeilcasterP2State(60513, 60);
        let s = pair.state;
        pair.boss.shield = 0;
        pair.boss.hp = 640;
        pair.boss.pressureCooldownTicks = 1;
        const hashes: string[] = [];
        for (let t = 0; t < 25; t += 1) {
          if (roundTrip && t === 3) {
            s = JSON.parse(JSON.stringify(s)) as SimState;
          }
          const curBoss = s.ashers.find((a) => a.isBoss)!;
          stepSim(s, { aimX: curBoss.x, aimY: curBoss.y, holdFire: t === 4 });
          hashes.push(hashSimState(s));
        }
        return hashes;
      };
      expect(runDet(true)).toEqual(runDet(false));
    });
  });

  describe('[R61-C2-1 · P2] Commit #90A Breachfang P3 Thermal-Duel Lunge Edge Cases', () => {
    function makeBreachfangP3State(seed: number): { state: SimState; boss: Asher } {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 2000,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 1,
          fireRate: 60,
          projectileSpeed: 6000,
          spreadRad: 0,
          critChance: 0,
          heatPerShot: 0,
          maxHeat: 100,
          coolRate: 0,
          knockback: 0,
        },
        tideProvider: (tide): TideConfig => ({
          tide: tide === 1 ? 15 : tide,
          name: 'R61 Breachfang P3 单测潮',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(15),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
          ],
        }),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = state.ashers.find((a) => a.isBoss)!;
      boss.x = TURRET_X;
      boss.y = 420;
      boss.entranceComplete = true;
      boss.phase1SummonTriggered = true;
      const def = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
      transitionTidebringerPhase(state, boss, def, def.phases[2]!, [], {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      });
      state.ashers = [boss];
      boss.phaseTransitionTicks = 0;
      boss.chargeInterruptStaggerTicks = 0;
      boss.summonCooldownTicks = 9999;
      boss.pressureCooldownTicks = 9999;
      return { state, boss };
    }

    it('R61-C2-1(a): wall-lunge +5 heat launch tripping #04 overheat_blast restores vy=speed & safe meleeAttackCooldownTicks (zero mid-air freeze, zero armed 0-cd slam) with deterministic twin runs', () => {
      for (const startY of [DEFENSE_LINE_Y, DEFENSE_LINE_Y - 1]) {
        const { state, boss } = makeBreachfangP3State(61201 + Math.round(DEFENSE_LINE_Y - startY));
        state.cardMods.overheatBlastDamage = 232;
        state.cardMods.overheatBlastRadius = 300;
        state.cardMods.overheatBlastKnockback = 250;
        state.cardMods.overheatBlastArmorShred = 0.65;
        boss.y = startY;
        boss.hp = Math.max(400, Math.round(boss.maxHp * 0.25));
        boss.shield = 0;
        boss.telegraphKind = 'lunge_surge';
        boss.telegraphTicksLeft = 1;
        boss.telegraphTotalTicks = 54;
        boss.meleeAttackCooldownTicks = 120;
        state.turret.heat = state.turret.spec.maxHeat - 2;
        state.turret.overheated = false;
        const hpStart = state.hp;

        const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(
          evs.some((e) => e.type === 'overheat' && e.entered),
          'launchTurretHeatAdd (+5) must trip overheat',
        ).toBe(true);
        expect(boss.y, 'overheat_blast must knock Breachfang upward off defenseLineY').toBeLessThan(
          DEFENSE_LINE_Y - 1,
        );
        expect(
          state.hp,
          'knocked-back wall-lunge must NOT deal a melee slam on the same tick',
        ).toBe(hpStart);
        expect(boss.vy, 'knocked-back Breachfang must resume marching (vy === speed, no mid-air stall)').toBeCloseTo(
          boss.speed,
          6,
        );
        const halfInterval = Math.max(1, Math.round((boss.meleeAttackIntervalTicks ?? 120) * 0.5));
        // stepAshersAndBreaches decrements meleeAttackCooldownTicks by 1 after stepTidebringerAbilities
        expect(
          boss.meleeAttackCooldownTicks,
          'knocked-back Breachfang must NOT carry an armed 0-cd wall slam',
        ).toBeGreaterThanOrEqual(halfInterval - 1);

        // Next tick continues marching downward smoothly and does not instantly slam upon re-arrival
        const yAfterBlast = boss.y;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(boss.y).toBeGreaterThan(yAfterBlast);
      }

      // Edge-case guards (DiffReview_89K_R61 P2 #1): meleeAttackIntervalTicks in {1, 2, 0, -5, NaN} & NaN speed
      for (const badInterval of [1, 2, 0, -5, Number.NaN]) {
        const { state, boss } = makeBreachfangP3State(61220);
        state.cardMods.overheatBlastDamage = 232;
        state.cardMods.overheatBlastRadius = 300;
        state.cardMods.overheatBlastKnockback = 250;
        state.cardMods.overheatBlastArmorShred = 0.65;
        boss.y = DEFENSE_LINE_Y;
        boss.hp = Math.round(boss.maxHp * 0.25);
        boss.shield = 0;
        boss.meleeAttackIntervalTicks = badInterval;
        boss.telegraphKind = 'lunge_surge';
        boss.telegraphTicksLeft = 1;
        boss.telegraphTotalTicks = 54;
        state.turret.heat = 98;
        state.turret.overheated = false;
        const hpBefore = state.hp;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(state.hp, `badInterval=${String(badInterval)} must not fire same-tick melee slam`).toBe(hpBefore);
        expect(
          boss.meleeAttackCooldownTicks,
          `badInterval=${String(badInterval)} post-step cooldown must stay >= 1`,
        ).toBeGreaterThanOrEqual(1);
        if (!Number.isFinite(badInterval) || badInterval <= 0) {
          expect(boss.meleeAttackCooldownTicks).toBeGreaterThanOrEqual(59);
        }
      }
      {
        const { state, boss } = makeBreachfangP3State(61229);
        state.cardMods.overheatBlastDamage = 232;
        state.cardMods.overheatBlastRadius = 300;
        state.cardMods.overheatBlastKnockback = 250;
        state.cardMods.overheatBlastArmorShred = 0.65;
        boss.y = DEFENSE_LINE_Y;
        boss.hp = Math.round(boss.maxHp * 0.25);
        boss.shield = 0;
        boss.speed = Number.NaN;
        boss.telegraphKind = 'lunge_surge';
        boss.telegraphTicksLeft = 1;
        boss.telegraphTotalTicks = 54;
        state.turret.heat = 98;
        state.turret.overheated = false;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        expect(Number.isFinite(boss.vy), 'NaN boss.speed must be sanitized to finite vy=0').toBe(true);
        expect(boss.vy).toBe(0);
        expect(Number.isFinite(boss.y)).toBe(true);
      }

      // Determinism twin-run check
      const runDet = (): string => {
        const { state, boss } = makeBreachfangP3State(61209);
        state.cardMods.overheatBlastDamage = 232;
        state.cardMods.overheatBlastRadius = 300;
        state.cardMods.overheatBlastKnockback = 250;
        state.cardMods.overheatBlastArmorShred = 0.65;
        boss.y = DEFENSE_LINE_Y;
        boss.hp = Math.round(boss.maxHp * 0.25);
        boss.shield = 0;
        boss.telegraphKind = 'lunge_surge';
        boss.telegraphTicksLeft = 1;
        boss.telegraphTotalTicks = 54;
        state.turret.heat = 98;
        state.turret.overheated = false;
        for (let t = 0; t < 10; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        }
        return hashSimState(state);
      };
      expect(runDet()).toBe(runDet());
    });

    it('R61-C2-1(b): unshielded Breachfang P3 lunge interrupt at 0 turret heat emits NO false counterplayBreak, while positive heat > 0 cools cleanly and sets counterplayBreak: true', () => {
      // Case 1: shield === 0 && turret.heat === 0 -> 0 shield backfired & 0 heat vented -> counterplayBreak MUST be undefined
      const { state: s0, boss: b0 } = makeBreachfangP3State(61211);
      b0.shield = 0;
      b0.telegraphKind = 'lunge_surge';
      b0.telegraphTicksLeft = 30;
      b0.telegraphTotalTicks = 54;
      b0.telegraphDamageTaken = 0;
      b0.telegraphShieldDamageTaken = 0;
      s0.turret.heat = 0;
      s0.turret.overheated = false;
      const evs0: SimEvent[] = [];
      const threshold = Math.ceil(b0.maxHp * 0.07);
      expect(maybeTriggerTidebringerChargeInterrupt(s0, b0, 0, threshold, evs0)).toBe(true);
      const intr0 = evs0.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt',
      );
      expect(intr0).toBeDefined();
      expect(intr0?.backfireShieldDamage).toBeUndefined();
      expect(
        intr0?.counterplayBreak,
        '0-shield + 0-heat interrupt must NOT emit false counterplayBreak: true',
      ).toBeUndefined();
      expect(s0.turret.heat).toBe(0);

      // Case 2: shield === 0 && turret.heat === 0.25 -> real heat vented (0.25 -> 0) -> counterplayBreak === true
      const { state: sPos, boss: bPos } = makeBreachfangP3State(61212);
      bPos.shield = 0;
      bPos.telegraphKind = 'lunge_surge';
      bPos.telegraphTicksLeft = 30;
      bPos.telegraphTotalTicks = 54;
      bPos.telegraphDamageTaken = 0;
      bPos.telegraphShieldDamageTaken = 0;
      sPos.turret.heat = 0.25;
      sPos.turret.overheated = false;
      const evsPos: SimEvent[] = [];
      expect(maybeTriggerTidebringerChargeInterrupt(sPos, bPos, 0, threshold, evsPos)).toBe(true);
      const intrPos = evsPos.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt',
      );
      expect(intrPos?.counterplayBreak).toBe(true);
      expect(sPos.turret.heat).toBe(0);
    });
  });
});
