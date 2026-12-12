import { describe, expect, it, vi } from 'vitest';

class StubEmitter {
  private readonly listeners = new Map<string, Array<{ fn: (...args: unknown[]) => void; once: boolean }>>();

  public on(event: string, fn: (...args: unknown[]) => void): this {
    const arr = this.listeners.get(event) ?? [];
    arr.push({ fn, once: false });
    this.listeners.set(event, arr);
    return this;
  }

  public once(event: string, fn: (...args: unknown[]) => void): this {
    const arr = this.listeners.get(event) ?? [];
    arr.push({ fn, once: true });
    this.listeners.set(event, arr);
    return this;
  }

  public off(event: string, fn?: (...args: unknown[]) => void): this {
    if (!fn) {
      this.listeners.delete(event);
      return this;
    }
    const arr = this.listeners.get(event);
    if (!arr) return this;
    this.listeners.set(
      event,
      arr.filter((entry) => entry.fn !== fn),
    );
    return this;
  }

  public listenerCount(event: string): number {
    return this.listeners.get(event)?.length ?? 0;
  }

  public emit(event: string, ...args: unknown[]): void {
    const arr = this.listeners.get(event);
    if (!arr || arr.length === 0) return;
    const snapshot = [...arr];
    const remaining = arr.filter((entry) => !entry.once);
    if (remaining.length > 0) {
      this.listeners.set(event, remaining);
    } else {
      this.listeners.delete(event);
    }
    for (const entry of snapshot) {
      entry.fn(...args);
    }
  }
}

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
      Scale: { Events: { RESIZE: 'resize' } },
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

import { AshtideScene, STATIC_HIGHWAY_TEXTURE_KEY } from '../src/game/AshtideScene';

function makeStubGfx(opts?: { onGenerateTexture?: (key: string) => void; throwOnGenerate?: boolean }) {
  const g = {
    destroyed: false,
    clear() { return g; },
    fillStyle() { return g; },
    fillRect() { return g; },
    fillRoundedRect() { return g; },
    fillCircle() { return g; },
    fillTriangle() { return g; },
    fillEllipse() { return g; },
    fillPoints() { return g; },
    fillPath() { return g; },
    lineStyle() { return g; },
    lineBetween() { return g; },
    strokeRect() { return g; },
    strokeRoundedRect() { return g; },
    strokeCircle() { return g; },
    strokeTriangle() { return g; },
    strokePath() { return g; },
    beginPath() { return g; },
    moveTo() { return g; },
    lineTo() { return g; },
    closePath() { return g; },
    arc() { return g; },
    slice() { return g; },
    setDepth() { return g; },
    setScrollFactor() { return g; },
    setVisible() { return g; },
    setAlpha() { return g; },
    setScale() { return g; },
    generateTexture(key: string) {
      if (opts?.throwOnGenerate) {
        throw new Error('simulated generateTexture failure');
      }
      opts?.onGenerateTexture?.(key);
      return g;
    },
    destroy() {
      g.destroyed = true;
    },
  };
  return g;
}

function makeStubText() {
  const t = {
    text: '',
    visible: true,
    destroyed: false,
    height: 16,
    width: 32,
    style: {
      metrics: { ascent: 12, descent: 4, fontSize: 16 },
      setFontSize() {},
    },
    setOrigin() { return t; },
    setDepth() { return t; },
    setScrollFactor() { return t; },
    setVisible(v: boolean) { t.visible = v; return t; },
    setAlpha() { return t; },
    setPosition() { return t; },
    setText(v: string) { t.text = v; return t; },
    setColor() { return t; },
    setFontSize() { return t; },
    setLineSpacing() { return t; },
    setResolution() { return t; },
    setWordWrapWidth() { return t; },
    destroy() { t.destroyed = true; },
  };
  return t;
}

function attachSceneBootHarness(opts?: { preExistingTextures?: readonly string[]; throwOnGenerate?: boolean }) {
  const scene = new AshtideScene();
  const s = scene as unknown as Record<string, unknown>;
  const events = new StubEmitter();
  const scale = Object.assign(new StubEmitter(), { width: 540, height: 960 });
  const textures = new Set<string>(opts?.preExistingTextures ?? []);
  const createdGfx: Array<ReturnType<typeof makeStubGfx>> = [];
  const createdImages: Array<{ destroyed: boolean }> = [];
  let generateTextureCalls = 0;

  const input = Object.assign(new StubEmitter(), {
    activePointer: { x: 270, y: 400, isDown: false, rightButtonDown: () => false },
    mouse: { disableContextMenu: () => {} },
    keyboard: {
      manager: {
        captures: new Set<number>(),
        removeCapture() {},
      },
      keys: [] as unknown[],
      addKey(code: number) {
        const key = {
          code,
          isDown: false,
          on() { return key; },
          off() { return key; },
          reset() { key.isDown = false; return key; },
        };
        return key;
      },
      removeKey() {},
      resetKeys() {},
    },
  });

  s['events'] = events;
  s['scale'] = scale;
  s['input'] = input;
  s['textures'] = {
    exists(key: string) {
      return textures.has(key);
    },
    remove(key: string) {
      textures.delete(key);
    },
  };
  s['cameras'] = {
    main: {
      setBackgroundColor() {},
      setViewport() {},
      setOrigin() {},
      setZoom() {},
      setScroll() {},
      scrollX: 0,
      scrollY: 0,
    },
  };
  s['add'] = {
    graphics() {
      const g = makeStubGfx({
        throwOnGenerate: opts?.throwOnGenerate,
        onGenerateTexture(key: string) {
          generateTextureCalls += 1;
          textures.add(key);
        },
      });
      createdGfx.push(g);
      return g;
    },
    image() {
      const img = {
        destroyed: false,
        setOrigin() { return img; },
        setDepth() { return img; },
        setDisplaySize() { return img; },
        destroy() { img.destroyed = true; },
      };
      createdImages.push(img);
      return img;
    },
    text() {
      return makeStubText();
    },
  };

  return {
    scene,
    s,
    events,
    textures,
    createdGfx,
    createdImages,
    getGenerateTextureCalls: () => generateTextureCalls,
  };
}

function inflateTransientPools(s: Record<string, unknown>, count = 180): void {
  const hpTrailMap = s['hpTrailMap'] as Map<number, { ratio: number; holdMs: number }>;
  const hpTrailPool = s['hpTrailPool'] as Array<{ ratio: number; holdMs: number }>;
  const freshHpTrailIdsScratch = s['freshHpTrailIdsScratch'] as Set<number>;
  const aliveIdScratch = s['aliveIdScratch'] as Set<number>;
  const idStringCache = s['idStringCache'] as Map<number, string>;
  const preStepAsherPool = s['preStepAsherPool'] as unknown[];
  const preStepProjectiles = s['preStepProjectiles'] as unknown[];
  const preStepProjById = s['preStepProjById'] as Map<number, unknown>;
  const hitBatchPool = s['hitBatchPool'] as unknown[];
  const hitBatchView = s['hitBatchView'] as unknown[];
  const killBatchPool = s['killBatchPool'] as unknown[];
  const killBatchView = s['killBatchView'] as unknown[];
  const killedEntityPool = s['killedEntityPool'] as unknown[];
  const sameTickFireRays = s['sameTickFireRays'] as unknown[];
  const bulwarkEmitterPool = s['bulwarkEmitterPool'] as unknown[];
  const tetheredEscortScratch = s['tetheredEscortScratch'] as unknown[];
  const markedAsherScratch = s['markedAsherScratch'] as unknown[];

  for (let i = 0; i < count; i += 1) {
    hpTrailMap.set(10_000 + i, { ratio: 0.8, holdMs: 120 });
    hpTrailPool.push({ ratio: 0.5, holdMs: 0 });
    freshHpTrailIdsScratch.add(10_000 + i);
    aliveIdScratch.add(10_000 + i);
    idStringCache.set(10_000 + i, String(10_000 + i));
    preStepAsherPool.push({ id: i });
    const projSnap = { id: i };
    preStepProjectiles.push(projSnap);
    preStepProjById.set(i, projSnap);
    hitBatchPool.push({ targetId: i });
    hitBatchView.push({ targetId: i });
    killBatchPool.push({ id: i });
    killBatchView.push({ id: i });
    killedEntityPool.push({ x: 0, y: 0, radius: 10, isBoss: false });
    sameTickFireRays.push({ x: 0, y: 0 });
    bulwarkEmitterPool.push({ x: 0, y: 0 });
    tetheredEscortScratch.push({ id: i });
    markedAsherScratch.push({ id: i });
  }
  s['preStepAsherCount'] = count;
  s['preStepProjectileCount'] = count;
  s['sameTickFireRayCount'] = count;
  s['activeBulwarkEmitterCount'] = count;
}

describe('Commit A3: Transient Combat Pool Shrinkage & DESTROY-only Static Highway Texture Cleanup', () => {
  it('clears transient maps/scratches and trims high-water pools to warm caps across enterUpgradePhase(), freezeEndPhaseVisuals(), and startNewRun()', () => {
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const stubDom = {
      addEventListener() {},
      removeEventListener() {},
      location: { search: '' },
      devicePixelRatio: 1,
      hidden: false,
    };
    (globalThis as Record<string, unknown>).window = stubDom;
    (globalThis as Record<string, unknown>).document = stubDom;

    try {
      const h = attachSceneBootHarness();
      h.scene.create();
      const s = h.s;

      const assertTrimmed = (phaseLabel: string, allowSeededHpTrails = false): void => {
        if (!allowSeededHpTrails) {
          expect((s['hpTrailMap'] as Map<number, unknown>).size, `${phaseLabel}: hpTrailMap`).toBe(0);
        } else {
          expect((s['hpTrailMap'] as Map<number, unknown>).size, `${phaseLabel}: stale hpTrailMap entries cleared`).toBeLessThan(100);
        }
        expect((s['freshHpTrailIdsScratch'] as Set<number>).size, `${phaseLabel}: freshHpTrailIdsScratch`).toBe(0);
        expect((s['aliveIdScratch'] as Set<number>).size, `${phaseLabel}: aliveIdScratch`).toBe(0);
        expect((s['idStringCache'] as Map<number, string>).size, `${phaseLabel}: idStringCache`).toBe(0);
        expect((s['preStepProjById'] as Map<number, unknown>).size, `${phaseLabel}: preStepProjById`).toBe(0);
        expect((s['hitBatchView'] as unknown[]).length, `${phaseLabel}: hitBatchView`).toBe(0);
        expect((s['killBatchView'] as unknown[]).length, `${phaseLabel}: killBatchView`).toBe(0);
        expect((s['tetheredEscortScratch'] as unknown[]).length, `${phaseLabel}: tetheredEscortScratch`).toBe(0);
        expect((s['markedAsherScratch'] as unknown[]).length, `${phaseLabel}: markedAsherScratch`).toBe(0);
        expect(s['preStepAsherCount'], `${phaseLabel}: preStepAsherCount`).toBe(0);
        expect(s['preStepProjectileCount'], `${phaseLabel}: preStepProjectileCount`).toBe(0);
        expect(s['sameTickFireRayCount'], `${phaseLabel}: sameTickFireRayCount`).toBe(0);
        expect(s['activeBulwarkEmitterCount'], `${phaseLabel}: activeBulwarkEmitterCount`).toBe(0);

        expect((s['hpTrailPool'] as unknown[]).length, `${phaseLabel}: hpTrailPool <= 64`).toBe(64);
        expect((s['preStepAsherPool'] as unknown[]).length, `${phaseLabel}: preStepAsherPool <= 64`).toBe(64);
        expect((s['preStepProjectiles'] as unknown[]).length, `${phaseLabel}: preStepProjectiles <= 64`).toBe(64);
        expect((s['hitBatchPool'] as unknown[]).length, `${phaseLabel}: hitBatchPool <= 64`).toBe(64);
        expect((s['killBatchPool'] as unknown[]).length, `${phaseLabel}: killBatchPool <= 64`).toBe(64);
        expect((s['killedEntityPool'] as unknown[]).length, `${phaseLabel}: killedEntityPool <= 64`).toBe(64);
        expect((s['sameTickFireRays'] as unknown[]).length, `${phaseLabel}: sameTickFireRays <= 32`).toBe(32);
        expect((s['bulwarkEmitterPool'] as unknown[]).length, `${phaseLabel}: bulwarkEmitterPool <= 32`).toBe(32);
      };

      // 1. enterUpgradePhase()
      inflateTransientPools(s, 180);
      (s['enterUpgradePhase'] as () => void).call(h.scene);
      assertTrimmed('enterUpgradePhase');

      // 2. freezeEndPhaseVisuals('defeat')
      inflateTransientPools(s, 180);
      (s['freezeEndPhaseVisuals'] as (p: 'victory' | 'defeat') => void).call(h.scene, 'defeat');
      assertTrimmed('freezeEndPhaseVisuals');

      // 3. startNewRun()
      inflateTransientPools(s, 180);
      (s['startNewRun'] as (seed: number) => void).call(h.scene, 20261129);
      assertTrimmed('startNewRun', true);

      // 4. Warm small pools (below ceiling) must NOT be needlessly collapsed to 0
      (s['hpTrailPool'] as unknown[]).length = 12;
      (s['sameTickFireRays'] as unknown[]).length = 8;
      (s['enterUpgradePhase'] as () => void).call(h.scene);
      expect((s['hpTrailPool'] as unknown[]).length).toBe(12);
      expect((s['sameTickFireRays'] as unknown[]).length).toBe(8);
    } finally {
      if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = origWindow;
      if (origDocument === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = origDocument;
    }
  });

  it('preserves STATIC_HIGHWAY_TEXTURE_KEY across startNewRun() & SHUTDOWN restart, removes it strictly on DESTROY & create() rollbacks without leaking listeners, preserves external textures, and destroys tmpGfx on generateTexture throw', () => {
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const stubDom = {
      addEventListener() {},
      removeEventListener() {},
      location: { search: '' },
      devicePixelRatio: 1,
      hidden: false,
    };
    (globalThis as Record<string, unknown>).window = stubDom;
    (globalThis as Record<string, unknown>).document = stubDom;

    try {
      // 1. Cold boot -> startNewRun() & SHUTDOWN preserve cached texture (quality-scene.test.ts:1222 & :1703) -> restart reuses it without re-baking -> direct DESTROY removes it
      const h = attachSceneBootHarness();
      h.scene.create();
      expect(h.textures.has(STATIC_HIGHWAY_TEXTURE_KEY)).toBe(true);
      expect(h.getGenerateTextureCalls()).toBe(1);
      expect(h.events.listenerCount('shutdown')).toBe(1);
      expect(h.events.listenerCount('destroy')).toBe(1);

      // Normal player run replays via startNewRun() keep cached STATIC_HIGHWAY_TEXTURE_KEY with 0 re-bakes
      (h.s['startNewRun'] as (seed: number) => void).call(h.scene, 20261130);
      expect(h.getGenerateTextureCalls(), 'startNewRun() replays must reuse cached highway texture with 0 re-bakes').toBe(1);
      expect(h.textures.has(STATIC_HIGHWAY_TEXTURE_KEY)).toBe(true);

      // Repeated bindInput() must detach both prior SHUTDOWN and DESTROY listeners (no listener leak)
      (h.s['bindInput'] as () => void).call(h.scene);
      expect(h.events.listenerCount('shutdown')).toBe(1);
      expect(h.events.listenerCount('destroy')).toBe(1);

      // SHUTDOWN: detaches both listeners (quality-scene.test.ts:1702-1703), destroys highwayImage, PRESERVES STATIC_HIGHWAY_TEXTURE_KEY (quality-scene.test.ts:1222)
      h.events.emit('shutdown');
      expect(h.events.listenerCount('shutdown')).toBe(0);
      expect(h.events.listenerCount('destroy')).toBe(0);
      expect(h.createdImages[0]!.destroyed).toBe(true);
      expect(
        h.textures.has(STATIC_HIGHWAY_TEXTURE_KEY),
        'SHUTDOWN must preserve STATIC_HIGHWAY_TEXTURE_KEY for fast scene restart (quality-scene.test.ts:1222)',
      ).toBe(true);

      // Scene restart via create() reuses cached highway texture without re-baking
      h.scene.create();
      expect(h.getGenerateTextureCalls(), 'restart create() must reuse cached highway texture').toBe(1);
      expect(h.events.listenerCount('shutdown')).toBe(1);
      expect(h.events.listenerCount('destroy')).toBe(1);

      // Direct DESTROY (Phaser 3.90 SceneManager.remove -> sys.destroy): detaches both listeners, destroys highwayImage, REMOVES STATIC_HIGHWAY_TEXTURE_KEY
      h.events.emit('destroy');
      expect(h.events.listenerCount('shutdown')).toBe(0);
      expect(h.events.listenerCount('destroy')).toBe(0);
      expect(h.createdImages[1]!.destroyed).toBe(true);
      expect(
        h.textures.has(STATIC_HIGHWAY_TEXTURE_KEY),
        'direct DESTROY must remove scene-owned STATIC_HIGHWAY_TEXTURE_KEY',
      ).toBe(false);

      // 2. Externally pre-existing STATIC_HIGHWAY_TEXTURE_KEY must NOT be deleted on DESTROY
      const ext = attachSceneBootHarness({ preExistingTextures: [STATIC_HIGHWAY_TEXTURE_KEY] });
      ext.scene.create();
      expect(ext.getGenerateTextureCalls()).toBe(0);
      ext.events.emit('destroy');
      expect(
        ext.textures.has(STATIC_HIGHWAY_TEXTURE_KEY),
        'DESTROY must not remove pre-existing externally owned STATIC_HIGHWAY_TEXTURE_KEY',
      ).toBe(true);

      // 3. Throw inside generateTexture must still destroy tmpGfx via try/finally
      const errH = attachSceneBootHarness({ throwOnGenerate: true });
      expect(() => errH.scene.create()).toThrow('simulated generateTexture failure');
      expect(errH.createdGfx.length).toBeGreaterThanOrEqual(1);
      expect(
        errH.createdGfx[0]!.destroyed,
        'tmpGfx must be destroyed via try/finally if generateTexture throws',
      ).toBe(true);

      // 4. [Commit A3 Audit · P1] Mid-create() throw BEFORE bindInput() (after createStaticHighway) must release owned texture and allow clean retry
      const preBindH = attachSceneBootHarness();
      const origCreateHud = (preBindH.s['createHud'] as () => void).bind(preBindH.scene);
      let failPreBind = true;
      preBindH.s['createHud'] = () => {
        if (failPreBind) {
          throw new Error('simulated pre-bindInput createHud throw');
        }
        origCreateHud();
      };
      expect(() => preBindH.scene.create()).toThrow('simulated pre-bindInput createHud throw');
      expect(preBindH.getGenerateTextureCalls()).toBe(1);
      expect(
        preBindH.textures.has(STATIC_HIGHWAY_TEXTURE_KEY),
        'pre-bindInput create() throw must release newly owned STATIC_HIGHWAY_TEXTURE_KEY',
      ).toBe(false);
      expect(preBindH.s['ownsStaticHighwayTexture']).toBe(false);
      failPreBind = false;
      expect(() => preBindH.scene.create()).not.toThrow();
      expect(preBindH.getGenerateTextureCalls()).toBe(2);
      expect(preBindH.textures.has(STATIC_HIGHWAY_TEXTURE_KEY)).toBe(true);
      preBindH.events.emit('destroy');
      expect(preBindH.textures.has(STATIC_HIGHWAY_TEXTURE_KEY)).toBe(false);

      // 5. [Commit A3 Audit · P1] Mid-create() throw AFTER bindInput() (e.g. startNewRun throw) must ALSO release owned texture (not orphan it via SHUTDOWN path) and allow clean retry
      const postBindH = attachSceneBootHarness();
      const origStartNewRun = (postBindH.s['startNewRun'] as (seed: number) => void).bind(postBindH.scene);
      let failPostBind = true;
      postBindH.s['startNewRun'] = (seed: number) => {
        if (failPostBind) {
          throw new Error('simulated post-bindInput startNewRun throw');
        }
        origStartNewRun(seed);
      };
      expect(() => postBindH.scene.create()).toThrow('simulated post-bindInput startNewRun throw');
      expect(postBindH.getGenerateTextureCalls()).toBe(1);
      expect(postBindH.events.listenerCount('shutdown')).toBe(0);
      expect(postBindH.events.listenerCount('destroy')).toBe(0);
      expect(
        postBindH.textures.has(STATIC_HIGHWAY_TEXTURE_KEY),
        '[Commit A3 Audit · P1] post-bindInput create() throw must release owned STATIC_HIGHWAY_TEXTURE_KEY instead of orphaning it',
      ).toBe(false);
      expect(postBindH.s['ownsStaticHighwayTexture']).toBe(false);
      failPostBind = false;
      expect(() => postBindH.scene.create()).not.toThrow();
      expect(postBindH.getGenerateTextureCalls()).toBe(2);
      expect(postBindH.textures.has(STATIC_HIGHWAY_TEXTURE_KEY)).toBe(true);
      postBindH.events.emit('destroy');
      expect(postBindH.textures.has(STATIC_HIGHWAY_TEXTURE_KEY)).toBe(false);
    } finally {
      if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = origWindow;
      if (origDocument === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = origDocument;
    }
  });
});
