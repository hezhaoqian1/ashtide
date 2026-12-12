import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => {
  class MockScene {
    public sys = {
      game: {
        canvas: null as HTMLCanvasElement | null,
        renderer: { type: 1 },
      },
    };
    public game = this.sys.game;
  }
  return {
    default: {
      AUTO: 0,
      CANVAS: 1,
      WEBGL: 2,
      HEADLESS: 3,
      Scene: MockScene,
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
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
            NUMPAD_FIVE: 101,
            NUMPAD_SIX: 102,
            H: 72,
            ESC: 27,
            ENTER: 13,
            Q: 81,
            E: 69,
          },
        },
      },
      Scenes: {
        Events: {
          SHUTDOWN: 'shutdown',
          DESTROY: 'destroy',
        },
      },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene';

interface MockKey {
  readonly code: number;
  isDown: boolean;
  resetCalls: number;
  onCalls: number;
  offCalls: number;
  reset(): MockKey;
  on(ev: string, fn: (...args: unknown[]) => void): MockKey;
  off(ev: string, fn: (...args: unknown[]) => void): MockKey;
}

function makeMockKey(code: number): MockKey {
  const key: MockKey = {
    code,
    isDown: false,
    resetCalls: 0,
    onCalls: 0,
    offCalls: 0,
    reset() {
      this.resetCalls += 1;
      this.isDown = false;
      return this;
    },
    on() {
      this.onCalls += 1;
      return this;
    },
    off() {
      this.offCalls += 1;
      return this;
    },
  };
  return key;
}

describe('Commit A1-Scene: AshtideScene keyboard.removeKey & soundEngine lifecycle cleanup', () => {
  it('releases all 31 Keyboard Keys & global captures across real Phaser 3.90 SHUTDOWN/DESTROY ordering, resets keys without removeKey, and detaches prior lifecycle listeners on repeated bindInput()', () => {
    const scene = new AshtideScene() as unknown as {
      bindInput(): void;
      cleanupInputListeners: (() => void) | null;
      cleanupSceneLifecycle: (() => void) | null;
      input: {
        on: ReturnType<typeof vi.fn>;
        off: ReturnType<typeof vi.fn>;
        keyboard: {
          manager: { captures: Set<number>; removeCapture(codes: number | number[]): void } | null;
          keys: Array<MockKey | undefined>;
          addKey(code: number, enableCapture?: boolean): MockKey;
          removeKey?: (key: MockKey, destroy?: boolean, removeCapture?: boolean) => void;
          removeCapture?: (codes: number | number[]) => void;
        };
      };
      events: {
        once: (ev: string, fn: () => void) => void;
        off: (ev: string, fn: () => void) => void;
      };
      soundEngine: {
        pruneExpired(): number;
        resetRun(): void;
        unlock(): void;
      };
      resetHeldInputs(): void;
      getMetaStore(): { syncFromStorage(): void; retryBackupMirror(): void };
    };

    const createdKeys = new Map<number, MockKey>();
    const removedCalls: Array<{ key: MockKey; destroy?: boolean; removeCapture?: boolean }> = [];
    const captures = new Set<number>();
    const manager = {
      captures,
      removeCapture(codes: number | number[]) {
        const list = Array.isArray(codes) ? codes : [codes];
        for (const c of list) {
          captures.delete(c);
        }
      },
    };
    const keysArr: Array<MockKey | undefined> = [];
    const eventListeners: Record<string, Array<() => void>> = {};

    scene.input = {
      on: vi.fn(),
      off: vi.fn(),
      keyboard: {
        manager,
        keys: keysArr,
        addKey(code: number, enableCapture = true) {
          const k = makeMockKey(code);
          createdKeys.set(code, k);
          keysArr[code] = k;
          if (enableCapture !== false) {
            captures.add(code);
          }
          return k;
        },
        removeKey(key: MockKey, destroy?: boolean, removeCapture?: boolean) {
          removedCalls.push({ key, destroy, removeCapture });
          // Mirror real Phaser 3.90 KeyboardPlugin.removeKey: only removes capture if key is still in this.keys
          const idx = keysArr.indexOf(key);
          if (idx > -1) {
            keysArr[idx] = undefined;
            if (removeCapture) {
              if (scene.input.keyboard.manager === null) {
                throw new TypeError("Cannot read properties of null (reading 'removeCapture')");
              }
              scene.input.keyboard.manager.removeCapture(key.code);
            }
          }
        },
        removeCapture(codes: number | number[]) {
          if (scene.input.keyboard.manager === null) {
            throw new TypeError("Cannot read properties of null (reading 'removeCapture')");
          }
          scene.input.keyboard.manager.removeCapture(codes);
        },
      },
    };
    scene.events = {
      once(ev: string, fn: () => void) {
        (eventListeners[ev] ??= []).push(fn);
      },
      off(ev: string, fn: () => void) {
        const list = eventListeners[ev];
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) {
          list.splice(idx, 1);
        }
      },
    };
    scene.resetHeldInputs = vi.fn();
    scene.getMetaStore = () => ({ syncFromStorage: vi.fn(), retryBackupMirror: vi.fn() });

    // Capture visibilitychange listener registered on document
    const docListeners: Record<string, Array<() => void>> = {};
    const origDoc = globalThis.document;
    const origWin = globalThis.window;
    let hiddenFlag = false;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        get hidden() {
          return hiddenFlag;
        },
        addEventListener: (ev: string, fn: () => void) => {
          (docListeners[ev] ??= []).push(fn);
        },
        removeEventListener: vi.fn(),
      },
    });

    const pruneSpy = vi.spyOn(scene.soundEngine, 'pruneExpired').mockReturnValue(0);
    const resetRunSpy = vi.spyOn(scene.soundEngine, 'resetRun').mockImplementation(() => {});

    try {
      scene.bindInput();
      expect(createdKeys.size).toBe(31);
      // 9 keys use enableCapture=false (TAB, N, [, ], \, S, DOWN, W, UP) -> 22 captured keys
      expect(captures.size).toBe(22);
      expect(eventListeners['shutdown']).toHaveLength(1);
      expect(eventListeners['destroy']).toHaveLength(1);

      // Visibility hidden -> prunes expired audio voices without resetting the run
      const visHandlers = docListeners['visibilitychange'] ?? [];
      expect(visHandlers.length).toBeGreaterThanOrEqual(1);
      hiddenFlag = true;
      visHandlers[0]!();
      expect(pruneSpy).toHaveBeenCalledTimes(1);
      expect(resetRunSpy).toHaveBeenCalledTimes(0);

      // Visibility visible -> does NOT call pruneExpired
      hiddenFlag = false;
      visHandlers[0]!();
      expect(pruneSpy).toHaveBeenCalledTimes(1);

      // (1) Simulate REAL Phaser 3.90 SHUTDOWN order:
      // KeyboardPlugin.shutdown() runs FIRST via removeAllKeys(true) (removeCapture=false),
      // clearing keys[] while leaving all 22 captured keyCodes in global KeyboardManager.captures!
      keysArr.length = 0;
      for (const k of createdKeys.values()) {
        k.isDown = true;
      }
      expect(captures.size).toBe(22);
      expect(scene.cleanupInputListeners).not.toBeNull();
      scene.cleanupInputListeners!();
      expect(removedCalls).toHaveLength(31);
      for (const call of removedCalls) {
        expect(call.destroy).toBe(true);
        expect(call.removeCapture).toBe(true);
        expect(call.key.resetCalls).toBe(1);
        expect(call.key.isDown).toBe(false);
      }
      // Explicit removeCapture() MUST clear all 22 global captures even after KeyboardPlugin.shutdown() cleared keys[]!
      expect(captures.size).toBe(0);

      // Idempotent second cleanup must not double-remove keys
      scene.cleanupInputListeners!();
      expect(removedCalls).toHaveLength(31);

      // (2) Repeated bindInput() must detach prior SHUTDOWN/DESTROY lifecycle listeners (no listener leak)
      createdKeys.clear();
      scene.bindInput();
      expect(eventListeners['shutdown']).toHaveLength(1);
      expect(eventListeners['destroy']).toHaveLength(1);
      expect(captures.size).toBe(22);

      // (3) Simulate Phaser 3.90 DESTROY order: KeyboardPlugin.destroy() runs removeAllKeys(true)
      // (leaving all 22 captures in global KeyboardManager.captures) and sets keyboard.manager = null.
      // cleanupInputListeners() must NOT throw AND must still release all 22 global captures via snapshotted manager!
      keysArr.length = 0;
      scene.input.keyboard.manager = null;
      expect(() => scene.cleanupInputListeners!()).not.toThrow();
      expect(
        captures.size,
        '[Audit-83a7ea6 · P1] direct scene DESTROY must clear all 22 global KeyboardManager captures even after KeyboardPlugin.destroy() nulls keyboard.manager',
      ).toBe(0);

      // (3b) Guard undefined keyboard.manager: removeKey must receive removeCapture=false so real Phaser removeKey cannot throw on undefined manager
      scene.input.keyboard.manager = manager;
      scene.bindInput();
      expect(captures.size).toBe(22);
      const removedBeforeUndef = removedCalls.length;
      (scene.input.keyboard as { manager?: unknown }).manager = undefined;
      expect(() => scene.cleanupInputListeners!()).not.toThrow();
      expect(removedCalls.length).toBe(removedBeforeUndef + 31);
      for (let i = removedBeforeUndef; i < removedCalls.length; i += 1) {
        expect(removedCalls[i]!.removeCapture).toBe(false);
      }
      expect(captures.size).toBe(0);

      // (4) Minimal mock without removeKey/removeCapture: must still reset held keys (isDown -> false) without throwing
      scene.input.keyboard.manager = manager;
      delete scene.input.keyboard.removeKey;
      delete scene.input.keyboard.removeCapture;
      createdKeys.clear();
      scene.bindInput();
      expect(eventListeners['shutdown']).toHaveLength(1);
      expect(eventListeners['destroy']).toHaveLength(1);
      for (const k of createdKeys.values()) {
        k.isDown = true;
      }
      expect(() => scene.cleanupInputListeners!()).not.toThrow();
      for (const k of createdKeys.values()) {
        expect(k.resetCalls).toBe(1);
        expect(k.isDown).toBe(false);
      }
    } finally {
      pruneSpy.mockRestore();
      resetRunSpy.mockRestore();
      Object.defineProperty(globalThis, 'document', { configurable: true, value: origDoc });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWin });
    }
  });

  it('calls soundEngine.resetRun() on startNewRun() and soundEngine.pruneExpired() on enterUpgradePhase() without cutting active chimes', () => {
    const scene = new AshtideScene() as unknown as {
      startNewRun(seed: number): void;
      enterUpgradePhase(): void;
      soundEngine: {
        resetRun(): void;
        pruneExpired(): number;
        stopAllVoices(): number;
      };
      cameras: { main: { setScroll: ReturnType<typeof vi.fn> } };
      bannerLabel: { setVisible: ReturnType<typeof vi.fn> };
      bossPhaseSubLabel: { setVisible: ReturnType<typeof vi.fn> };
      sweepCalloutLabel: { setVisible: ReturnType<typeof vi.fn> };
      sim: { phase: string };
      syncA11yToastPosition: ReturnType<typeof vi.fn>;
      hideBossHudLabels: ReturnType<typeof vi.fn>;
      hideAshlingDebutLabels: ReturnType<typeof vi.fn>;
      syncDamageNumberTopBound: ReturnType<typeof vi.fn>;
      resetUpgradeOverlayCache: ReturnType<typeof vi.fn>;
      clearPreStepProjectiles: ReturnType<typeof vi.fn>;
      renderInterp: { snap: ReturnType<typeof vi.fn> };
    };

    const resetRunSpy = vi.spyOn(scene.soundEngine, 'resetRun').mockImplementation(() => {});
    const pruneSpy = vi.spyOn(scene.soundEngine, 'pruneExpired').mockReturnValue(0);
    const stopAllSpy = vi.spyOn(scene.soundEngine, 'stopAllVoices').mockReturnValue(0);

    try {
      // enterUpgradePhase() must call pruneExpired() (and NEVER stopAllVoices/resetRun which would cut the tide chime)
      const s = scene as unknown as Record<string, unknown>;
      scene.cameras = { main: { setScroll: vi.fn() } };
      scene.bannerLabel = { setVisible: vi.fn() };
      scene.bossPhaseSubLabel = { setVisible: vi.fn() };
      scene.sweepCalloutLabel = { setVisible: vi.fn() };
      s['onboardingHintLabel'] = { setVisible: vi.fn(), setAlpha: vi.fn(), text: '' };
      s['coolPadLabel'] = { setVisible: vi.fn() };
      s['armoryPillLabel'] = { setVisible: vi.fn(), text: '' };
      s['overheatReticleLabel'] = { setVisible: vi.fn() };
      scene.sim = { phase: 'upgrade' };
      scene.syncA11yToastPosition = vi.fn();
      scene.hideBossHudLabels = vi.fn();
      scene.hideAshlingDebutLabels = vi.fn();
      s['hideOnboardingCueLabels'] = vi.fn();
      scene.syncDamageNumberTopBound = vi.fn();
      scene.resetUpgradeOverlayCache = vi.fn();
      scene.clearPreStepProjectiles = vi.fn();
      s['resetAsherByIdIndex'] = vi.fn();
      s['resetTransientWorldFxPools'] = vi.fn();
      s['resetExpansionFxPools'] = vi.fn();
      s['clearPendingTouchModalTaps'] = vi.fn();
      s['clearBanishedAsherPhantoms'] = vi.fn();
      s['hitTestUpgradeCard'] = vi.fn(() => -1);
      scene.renderInterp = { snap: vi.fn() };

      scene.enterUpgradePhase();
      expect(pruneSpy).toHaveBeenCalledTimes(1);
      expect(stopAllSpy).toHaveBeenCalledTimes(0);
      expect(resetRunSpy).toHaveBeenCalledTimes(0);

      // startNewRun() must invoke soundEngine.resetRun() cleanly end-to-end without throwing
      s['computeCurrentLoadoutSignature'] = () => '';
      s['resetSettlementOverlayCache'] = vi.fn();
      s['resetHudThrottleCache'] = vi.fn();
      s['clearHpTrailMap'] = vi.fn();
      s['ensureAsherByIdIndex'] = vi.fn();
      s['resetClimaxVictoryOutroState'] = vi.fn();
      s['resetArmoryOverlayCache'] = vi.fn();
      s['resetPausedBackdropCache'] = vi.fn();
      s['resetHeatTrendTracker'] = vi.fn();
      s['resetBossHudCache'] = vi.fn();
      s['hideClimaxBannerLabels'] = vi.fn();
      s['hideUpgradeOverlayTexts'] = vi.fn();
      s['hideEndOverlayTexts'] = vi.fn();
      s['hideArmoryOverlayTexts'] = vi.fn();
      s['hideShowcaseOverlayTexts'] = vi.fn();
      s['seedHpTrails'] = vi.fn();
      s['showBanner'] = vi.fn();
      s['setTextIfChanged'] = vi.fn();
      s['checkAshlingDebutEmergence'] = vi.fn();
      s['damageNumberPool'] = {
        clear: vi.fn(),
        clearCorridorExclusion: vi.fn(),
        clearBossSilhouetteExclusion: vi.fn(),
        setNonBossFlippedBarExclusions: vi.fn(),
      };
      s['damageNumberRenderer'] = { clear: vi.fn(), reset: vi.fn(), render: vi.fn() };

      const origConsumeSimEvents = (
        scene as unknown as { consumeSimEvents(events: readonly unknown[]): boolean }
      ).consumeSimEvents.bind(scene);
      s['consumeSimEvents'] = vi.fn(() => false);

      // Verify startNewRun invokes soundEngine.resetRun() directly before any downstream HUD/sim mutations
      const callOrder: string[] = [];
      resetRunSpy.mockImplementation(() => {
        callOrder.push('soundEngine.resetRun');
      });
      s['getMetaStore'] = () => ({
        syncFromStorage: () => {
          callOrder.push('metaStore.syncFromStorage');
        },
        getLoadStatus: () => 'ok',
        wasRepairedFromCorruption: () => false,
        buildSimOptions: () => ({}),
        getState: () => ({
          unlockedTurretIds: ['ashrain'],
          selectedTurretId: 'ashrain',
          unlockedCardIds: [],
          bonuses: {},
          ash: 0,
          totalAshEarned: 0,
          runsPlayed: 0,
          bestTide: 0,
          stats: { victories: 1, runsCompleted: 1, runsPlayed: 1, totalKills: 0, bestTide: 0 },
          onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
        }),
      });
      scene.startNewRun(20261129);
      expect(resetRunSpy).toHaveBeenCalledTimes(1);
      expect(callOrder.slice(0, 2)).toEqual(['soundEngine.resetRun', 'metaStore.syncFromStorage']);

      // case 'run_end' inside consumeSimEvents() must invoke soundEngine.pruneExpired() without calling stopAllVoices/resetRun
      s['consumeSimEvents'] = origConsumeSimEvents;
      s['settleRunOnce'] = vi.fn();
      s['flushOnboardingPersistPatch'] = vi.fn();
      s['hideClimaxBannerLabels'] = vi.fn();
      const pruneBeforeRunEnd = pruneSpy.mock.calls.length;
      origConsumeSimEvents([{ type: 'run_end', outcome: 'defeat', finalTide: 3, kills: 42 }]);
      expect(pruneSpy).toHaveBeenCalledTimes(pruneBeforeRunEnd + 1);
      expect(stopAllSpy).toHaveBeenCalledTimes(0);
      expect(resetRunSpy).toHaveBeenCalledTimes(1);
    } finally {
      resetRunSpy.mockRestore();
      pruneSpy.mockRestore();
      stopAllSpy.mockRestore();
    }
  });

  it('[Audit-eb49793 · P1] tolerates null input.keyboard in bindInput(), resets climax labels before destroying display objects, and isolates teardown throws on real SHUTDOWN', () => {
    const scene = new AshtideScene() as unknown as Record<string, unknown> & {
      bindInput(): void;
      cleanupInputListeners: (() => void) | null;
      cleanupViewportListeners: (() => void) | null;
      cleanupSceneLifecycle: (() => void) | null;
      hudActive: boolean;
      soundEngineDisposed: boolean;
      managedTexts: Array<{ destroy(): void }>;
      soundEngine: { dispose(): void; unlock(): void; pruneExpired(): number };
      input: {
        on: ReturnType<typeof vi.fn>;
        off: ReturnType<typeof vi.fn>;
        keyboard: null;
      };
      events: {
        once: (ev: string, fn: () => void) => void;
        off: (ev: string, fn: () => void) => void;
        emit: (ev: string) => void;
      };
    };

    const eventListeners: Record<string, Array<() => void>> = {};
    scene.input = {
      on: vi.fn(),
      off: vi.fn(),
      keyboard: null,
    };
    scene.events = {
      once(ev: string, fn: () => void) {
        (eventListeners[ev] ??= []).push(fn);
      },
      off(ev: string, fn: () => void) {
        const list = eventListeners[ev];
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      emit(ev: string) {
        const list = [...(eventListeners[ev] ?? [])];
        eventListeners[ev] = [];
        for (const fn of list) fn();
      },
    };
    scene['resetHeldInputs'] = vi.fn();
    scene['getMetaStore'] = () => ({ syncFromStorage: vi.fn(), retryBackupMirror: vi.fn() });

    const origDoc = globalThis.document;
    const origWin = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });

    const disposeSpy = vi.spyOn(scene.soundEngine, 'dispose').mockImplementation(() => {});

    try {
      // 1. bindInput() with input.keyboard === null must NOT throw TypeError
      expect(() => scene.bindInput()).not.toThrow();
      expect(eventListeners['shutdown']).toHaveLength(1);
      expect(eventListeners['destroy']).toHaveLength(1);

      // 2. Wire real climax labels whose setVisible(false) throws if called AFTER destroy(),
      // plus a throwing managedText.destroy() and throwing cleanupViewportListeners()
      const callOrder: string[] = [];
      const makeStrictLabel = (name: string) => {
        const label = {
          destroyed: false,
          visible: true,
          setVisible(v: boolean) {
            if (label.destroyed) {
              throw new Error(`${name}.setVisible(${v}) called AFTER destroy()`);
            }
            label.visible = v;
            callOrder.push(`${name}:setVisible`);
            return label;
          },
          destroy() {
            label.destroyed = true;
            callOrder.push(`${name}:destroy`);
          },
        };
        return label;
      };

      const climaxTitle = makeStrictLabel('climaxTitle');
      const climaxSub = makeStrictLabel('climaxSub');
      const settlementClimaxSub = makeStrictLabel('settlementClimaxSub');
      const throwingText = {
        destroy() {
          throw new Error('simulated managedText destroy failure');
        },
      };
      const survivorText = {
        destroyed: false,
        destroy() {
          survivorText.destroyed = true;
        },
      };
      const damageRendererDestroy = vi.fn();

      scene['climaxBannerTitleLabel'] = climaxTitle;
      scene['climaxBannerSubLabel'] = climaxSub;
      scene['settlementClimaxSubtitleLabel'] = settlementClimaxSub;
      scene['damageNumberRenderer'] = { destroy: damageRendererDestroy };
      scene.cleanupViewportListeners = () => {
        throw new Error('simulated viewport cleanup throw');
      };
      scene.hudActive = true;
      scene.managedTexts = [throwingText, climaxTitle, climaxSub, settlementClimaxSub, survivorText];

      // 3. Fire real SHUTDOWN via scene.events.emit('shutdown')
      expect(() => scene.events.emit('shutdown')).not.toThrow();

      // Climax labels MUST have setVisible(false) BEFORE destroy() (no post-destroy mutation!)
      for (const name of ['climaxTitle', 'climaxSub', 'settlementClimaxSub']) {
        const hideIdx = callOrder.indexOf(`${name}:setVisible`);
        const destroyIdx = callOrder.indexOf(`${name}:destroy`);
        expect(hideIdx, `${name} must call setVisible(false)`).toBeGreaterThanOrEqual(0);
        expect(destroyIdx, `${name} must call destroy()`).toBeGreaterThan(hideIdx);
      }
      expect(climaxTitle.destroyed).toBe(true);
      expect(climaxSub.destroyed).toBe(true);
      expect(settlementClimaxSub.destroyed).toBe(true);

      // Earlier throws MUST NOT skip remaining display objects, damageNumberRenderer, soundEngine.dispose(), or hudActive reset
      expect(survivorText.destroyed, 'survivor managedText must still be destroyed after earlier throw').toBe(true);
      expect(damageRendererDestroy).toHaveBeenCalledTimes(1);
      expect(disposeSpy).toHaveBeenCalledTimes(1);
      expect(scene.soundEngineDisposed).toBe(true);
      expect(scene.managedTexts).toHaveLength(0);
      expect(scene.hudActive).toBe(false);
      expect(scene.cleanupSceneLifecycle).toBeNull();
      expect(scene.cleanupViewportListeners).toBeNull();
    } finally {
      disposeSpy.mockRestore();
      Object.defineProperty(globalThis, 'document', { configurable: true, value: origDoc });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWin });
    }
  });
});
