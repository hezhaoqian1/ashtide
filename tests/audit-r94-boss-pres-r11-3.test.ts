import { describe, expect, it } from 'vitest';
import {
  BOSS_FIXED_DT_MS,
  BossPresentationController,
  PHASE_FLASH_DURATION_MS,
  PHASE_FLASH_MAX_ALPHA,
  PHASE_FLASH_STEADY_ALPHA,
  type BossPresentationInput,
  type BossSnapshot,
} from '../src/render/bossPresentation';

function makeIronspineBoss(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 101,
    name: '铁脊主宰',
    tidebringerId: 'tidebringer-ironspine',
    x: 270,
    y: 220,
    radius: 28.5,
    hp: 500,
    maxHp: 780,
    shield: 0,
    maxShield: 195,
    formIndex: 2,
    entranceComplete: true,
    ...overrides,
  };
}

function makePresInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 300,
    pendingSpawns: [],
    activeBoss: null,
    ...overrides,
  };
}

describe('[R11-3] BossPresentationController first-frame mid-form bind + single explicit onPhaseChange allowance', () => {
  it('allows exactly ONE explicit onPhaseChange(1->2) after first-frame formIndex=2 bind without update() fabricating a reaction, and still deduplicates repeats', () => {
    const cases = [
      { label: 'flash-off', a11y: { flashEnabled: false, flashIntensity: 0 }, expectedAlpha: PHASE_FLASH_STEADY_ALPHA },
      {
        label: 'flash-50',
        a11y: { flashEnabled: true, flashIntensity: 0.5 },
        expectedAlpha: PHASE_FLASH_STEADY_ALPHA + (PHASE_FLASH_MAX_ALPHA - PHASE_FLASH_STEADY_ALPHA) * 0.5,
      },
      { label: 'flash-100', a11y: { flashEnabled: true, flashIntensity: 1 }, expectedAlpha: PHASE_FLASH_MAX_ALPHA },
    ] as const;

    for (const passBossId of [false, true] as const) {
      const firedAlphas: number[] = [];
      for (const tc of cases) {
        const ctrl = new BossPresentationController();
        const boss = makeIronspineBoss({ id: 501, formIndex: 2, hp: 500 });

        // 1. First-frame bind with formIndex=2 via update() must NOT fabricate a phase-switch reaction (preserves R29-R3 / C5)
        const bound = ctrl.update(makePresInput({ activeBoss: boss }), BOSS_FIXED_DT_MS, tc.a11y);
        expect(bound.bar.visible, `${tc.label} bound visible`).toBe(true);
        expect(bound.bar.justShiftedPhase, `${tc.label} update() must not auto-fabricate shift`).toBe(false);
        expect(bound.bar.phaseFlashAlpha, `${tc.label} update() phaseFlashAlpha stays 0`).toBe(0);
        expect(bound.bar.phaseCalloutAlpha, `${tc.label} update() phaseCalloutAlpha stays 0`).toBe(0);
        expect(bound.bar.shatteredNotchRatio, `${tc.label} update() shatteredNotchRatio stays null`).toBeNull();

        // 2. Subsequent explicit onPhaseChange(1, 2) MUST fire once
        const shifted = passBossId
          ? ctrl.onPhaseChange(1, 2, tc.a11y, 'tidebringer-ironspine', boss.id)
          : ctrl.onPhaseChange(1, 2, tc.a11y);
        expect(shifted.justShiftedPhase, `${tc.label} explicit onPhaseChange(1,2) fires`).toBe(true);
        expect(shifted.phaseFlashAlpha, `${tc.label} phaseFlashAlpha peak`).toBeCloseTo(tc.expectedAlpha, 6);
        expect(shifted.phaseCalloutAlpha, `${tc.label} phaseCalloutAlpha > 0`).toBeGreaterThan(0);
        expect(shifted.shatteredNotchRatio, `${tc.label} shatteredNotchRatio`).toBe(0.65);
        firedAlphas.push(shifted.phaseFlashAlpha);

        // 3. Next update() preserves frame-0 peak via explicitShiftLatch, then decays half-way
        const frame0Hold = ctrl.update(
          makePresInput({ tideTick: 301, activeBoss: { ...boss, hp: 495 } }),
          BOSS_FIXED_DT_MS,
          tc.a11y,
        );
        expect(frame0Hold.bar.justShiftedPhase).toBe(true);
        expect(frame0Hold.bar.phaseFlashAlpha).toBeCloseTo(tc.expectedAlpha, 6);

        const decayed = ctrl.update(
          makePresInput({ tideTick: 314, activeBoss: { ...boss, hp: 485 } }),
          PHASE_FLASH_DURATION_MS * 0.5,
          tc.a11y,
        );
        expect(decayed.bar.justShiftedPhase).toBe(false);
        expect(decayed.bar.phaseFlashAlpha).toBeCloseTo(tc.expectedAlpha * 0.5, 4);

        // 4. Repeat onPhaseChange(1, 2), (2, 2), and downgrade (2, 1) MUST remain strictly suppressed
        const dupReplay = passBossId
          ? ctrl.onPhaseChange(1, 2, tc.a11y, 'tidebringer-ironspine', boss.id)
          : ctrl.onPhaseChange(1, 2, tc.a11y);
        expect(dupReplay.justShiftedPhase, `${tc.label} duplicate (1,2) suppressed`).toBe(false);
        expect(dupReplay.phaseFlashAlpha).toBeCloseTo(tc.expectedAlpha * 0.5, 4);

        const dupSame = passBossId
          ? ctrl.onPhaseChange(2, 2, tc.a11y, 'tidebringer-ironspine', boss.id)
          : ctrl.onPhaseChange(2, 2, tc.a11y);
        expect(dupSame.justShiftedPhase).toBe(false);
        expect(dupSame.phaseFlashAlpha).toBeCloseTo(tc.expectedAlpha * 0.5, 4);

        const downgrade = passBossId
          ? ctrl.onPhaseChange(2, 1, tc.a11y, 'tidebringer-ironspine', boss.id)
          : ctrl.onPhaseChange(2, 1, tc.a11y);
        expect(downgrade.justShiftedPhase).toBe(false);
        expect(downgrade.phaseFlashAlpha).toBeCloseTo(tc.expectedAlpha * 0.5, 4);
      }

      expect(firedAlphas[1]!).toBeGreaterThan(firedAlphas[0]!);
      expect(firedAlphas[2]!).toBeGreaterThan(firedAlphas[1]!);
    }
  });

  it('enforces exact form match on formIndex=3 initial bind and symmetrically clears the latch across upgrade, kill-drain, boss switch, tide reset, and reset()', () => {
    const fullA11y = { flashEnabled: true, flashIntensity: 1 };

    // A. Initial bind at formIndex=3: (1->2) stays blocked; (2->3) fires once; repeat (2->3) blocked
    const ctrlF3 = new BossPresentationController();
    const bossF3 = makeIronspineBoss({ id: 601, formIndex: 3, hp: 200 });
    const boundF3 = ctrlF3.update(makePresInput({ activeBoss: bossF3 }), BOSS_FIXED_DT_MS, fullA11y);
    expect(boundF3.bar.phaseFlashAlpha).toBe(0);

    const lowerBlocked = ctrlF3.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 601);
    expect(lowerBlocked.justShiftedPhase).toBe(false);
    expect(lowerBlocked.phaseFlashAlpha).toBe(0);

    const exactAllowed = ctrlF3.onPhaseChange(2, 3, fullA11y, 'tidebringer-ironspine', 601);
    expect(exactAllowed.justShiftedPhase).toBe(true);
    expect(exactAllowed.phaseFlashAlpha).toBeCloseTo(PHASE_FLASH_MAX_ALPHA, 6);

    ctrlF3.update(makePresInput({ tideTick: 301, activeBoss: bossF3 }), BOSS_FIXED_DT_MS, fullA11y);
    ctrlF3.update(makePresInput({ tideTick: 320, activeBoss: bossF3 }), PHASE_FLASH_DURATION_MS, fullA11y);
    const repeatF3 = ctrlF3.onPhaseChange(2, 3, fullA11y, 'tidebringer-ironspine', 601);
    expect(repeatF3.justShiftedPhase).toBe(false);
    expect(repeatF3.phaseFlashAlpha).toBe(0);

    // B. Natural update() progression 2 -> 3 clears the initial-bound-form latch
    const ctrlUpgrade = new BossPresentationController();
    const bossUp = makeIronspineBoss({ id: 602, formIndex: 2, hp: 500 });
    ctrlUpgrade.update(makePresInput({ activeBoss: bossUp }), BOSS_FIXED_DT_MS, fullA11y);
    ctrlUpgrade.update(
      makePresInput({ tideTick: 301, activeBoss: { ...bossUp, hp: 200, formIndex: 3 } }),
      BOSS_FIXED_DT_MS,
      fullA11y,
    );
    ctrlUpgrade.update(
      makePresInput({ tideTick: 340, activeBoss: { ...bossUp, hp: 190, formIndex: 3 } }),
      PHASE_FLASH_DURATION_MS,
      fullA11y,
    );
    const staleAfterUpgrade = ctrlUpgrade.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 602);
    expect(staleAfterUpgrade.justShiftedPhase).toBe(false);
    expect(staleAfterUpgrade.phaseFlashAlpha).toBe(0);

    // C. Kill-drain entry suppresses onPhaseChange and clears initial-bound-form latch
    const ctrlKill = new BossPresentationController();
    const bossKill = makeIronspineBoss({ id: 603, formIndex: 2, hp: 500 });
    ctrlKill.update(makePresInput({ activeBoss: bossKill }), BOSS_FIXED_DT_MS, fullA11y);
    ctrlKill.update(makePresInput({ tideTick: 301, activeBoss: null }), BOSS_FIXED_DT_MS, fullA11y);
    const duringDrain = ctrlKill.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 603);
    expect(duringDrain.justShiftedPhase).toBe(false);
    expect(duringDrain.phaseFlashAlpha).toBe(0);

    // D. Direct boss switch from unfired formIndex=2 Boss A to formIndex=1 Boss B clears latch
    const ctrlSwitch = new BossPresentationController();
    ctrlSwitch.update(
      makePresInput({ activeBoss: makeIronspineBoss({ id: 604, formIndex: 2 }) }),
      BOSS_FIXED_DT_MS,
      fullA11y,
    );
    ctrlSwitch.update(
      makePresInput({ tideTick: 301, activeBoss: makeIronspineBoss({ id: 605, formIndex: 1, hp: 780 }) }),
      BOSS_FIXED_DT_MS,
      fullA11y,
    );
    // Boss B is at formIndex=1, so (1->2) legitimately fires once, then repeat (1->2) is blocked
    const bossBFirst = ctrlSwitch.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 605);
    expect(bossBFirst.justShiftedPhase).toBe(true);
    ctrlSwitch.update(
      makePresInput({ tideTick: 302, activeBoss: makeIronspineBoss({ id: 605, formIndex: 2, hp: 500 }) }),
      BOSS_FIXED_DT_MS,
      fullA11y,
    );
    ctrlSwitch.update(
      makePresInput({ tideTick: 340, activeBoss: makeIronspineBoss({ id: 605, formIndex: 2, hp: 480 }) }),
      PHASE_FLASH_DURATION_MS,
      fullA11y,
    );
    const bossBRepeat = ctrlSwitch.onPhaseChange(1, 2, fullA11y, 'tidebringer-ironspine', 605);
    expect(bossBRepeat.justShiftedPhase).toBe(false);
    expect(bossBRepeat.phaseFlashAlpha).toBe(0);

    // E. reset() and tide change clear initial-bound-form latch cleanly (C5 stays intact)
    const ctrlReset = new BossPresentationController();
    ctrlReset.update(
      makePresInput({ tide: 5, tideTick: 300, activeBoss: makeIronspineBoss({ id: 606, formIndex: 2 }) }),
      BOSS_FIXED_DT_MS,
      fullA11y,
    );
    ctrlReset.reset();
    // Fresh controller after reset() has lastTriggeredPhaseForm=1 and no stale Boss
    const postResetUpdate = ctrlReset.update(
      makePresInput({ tide: 5, tideTick: 300, activeBoss: makeIronspineBoss({ id: 606, formIndex: 2 }) }),
      BOSS_FIXED_DT_MS,
      fullA11y,
    );
    expect(postResetUpdate.bar.justShiftedPhase).toBe(false);
    expect(postResetUpdate.bar.phaseFlashAlpha).toBe(0);

    // New tide reset also clears without fabricating a reaction
    const postTide = ctrlReset.update(
      makePresInput({ tide: 10, tideTick: 10, activeBoss: makeIronspineBoss({ id: 607, formIndex: 2 }) }),
      BOSS_FIXED_DT_MS,
      fullA11y,
    );
    expect(postTide.bar.justShiftedPhase).toBe(false);
    expect(postTide.bar.phaseFlashAlpha).toBe(0);
  });
});
