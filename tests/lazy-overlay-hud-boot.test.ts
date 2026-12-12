import { describe, expect, it, vi } from 'vitest';

class StubEventEmitter {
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

interface StubCreatedText {
  x: number;
  y: number;
  text: string;
  resolution: number;
  depth: number;
  visible: boolean;
  alpha: number;
  destroyed: boolean;
  height: number;
  width: number;
  style: {
    fontFamily?: string;
    fontSize?: string | number;
    color?: string;
    metrics: { ascent: number; descent: number; fontSize: number };
    setFontSize(v: string | number): void;
  };
  setOrigin(x: number, y?: number): StubCreatedText;
  setDepth(d: number): StubCreatedText;
  setScrollFactor(x: number, y?: number): StubCreatedText;
  setVisible(v: boolean): StubCreatedText;
  setAlpha(a: number): StubCreatedText;
  setPosition(x: number, y: number): StubCreatedText;
  setText(t: string): StubCreatedText;
  setColor(c: string): StubCreatedText;
  setFontSize(fs: string | number): StubCreatedText;
  setLineSpacing(ls: number): StubCreatedText;
  setResolution(r: number): StubCreatedText;
  setWordWrapWidth(w: number, useAdvancedWrap?: boolean): StubCreatedText;
  destroy(): void;
}

interface StubGraphics {
  clearCalls: number;
  fillRectCalls: number;
  destroyed: boolean;
  clear(): StubGraphics;
  fillStyle(): StubGraphics;
  fillRect(): StubGraphics;
  fillRoundedRect(): StubGraphics;
  fillCircle(): StubGraphics;
  fillTriangle(): StubGraphics;
  fillEllipse(): StubGraphics;
  fillPoints(): StubGraphics;
  fillPath(): StubGraphics;
  lineStyle(): StubGraphics;
  lineBetween(): StubGraphics;
  strokeRect(): StubGraphics;
  strokeRoundedRect(): StubGraphics;
  strokeCircle(): StubGraphics;
  strokeTriangle(): StubGraphics;
  strokePath(): StubGraphics;
  beginPath(): StubGraphics;
  moveTo(): StubGraphics;
  lineTo(): StubGraphics;
  closePath(): StubGraphics;
  arc(): StubGraphics;
  slice(): StubGraphics;
  setDepth(): StubGraphics;
  setScrollFactor(): StubGraphics;
  setVisible(): StubGraphics;
  setAlpha(): StubGraphics;
  generateTexture(): StubGraphics;
  destroy(): void;
}

function makeStubGraphics(): StubGraphics {
  const gfx: StubGraphics = {
    clearCalls: 0,
    fillRectCalls: 0,
    destroyed: false,
    clear() {
      gfx.clearCalls += 1;
      return gfx;
    },
    fillStyle() {
      return gfx;
    },
    fillRect() {
      gfx.fillRectCalls += 1;
      return gfx;
    },
    fillRoundedRect() {
      return gfx;
    },
    fillCircle() {
      return gfx;
    },
    fillTriangle() {
      return gfx;
    },
    fillEllipse() {
      return gfx;
    },
    fillPoints() {
      return gfx;
    },
    fillPath() {
      return gfx;
    },
    lineStyle() {
      return gfx;
    },
    lineBetween() {
      return gfx;
    },
    strokeRect() {
      return gfx;
    },
    strokeRoundedRect() {
      return gfx;
    },
    strokeCircle() {
      return gfx;
    },
    strokeTriangle() {
      return gfx;
    },
    strokePath() {
      return gfx;
    },
    beginPath() {
      return gfx;
    },
    moveTo() {
      return gfx;
    },
    lineTo() {
      return gfx;
    },
    closePath() {
      return gfx;
    },
    arc() {
      return gfx;
    },
    slice() {
      return gfx;
    },
    setDepth() {
      return gfx;
    },
    setScrollFactor() {
      return gfx;
    },
    setVisible() {
      return gfx;
    },
    setAlpha() {
      return gfx;
    },
    generateTexture() {
      return gfx;
    },
    destroy() {
      gfx.destroyed = true;
    },
  };
  return gfx;
}

function makeStubText(
  x: number,
  y: number,
  text: string,
  style: {
    fontFamily?: string;
    fontSize?: string | number;
    color?: string;
    resolution?: number;
    metrics?: { ascent: number; descent: number; fontSize: number };
  },
): StubCreatedText {
  const fsPx =
    typeof style.fontSize === 'number'
      ? style.fontSize
      : Number.parseFloat(String(style.fontSize ?? '16')) || 16;
  const obj: StubCreatedText = {
    x,
    y,
    text,
    resolution: style.resolution ?? 1,
    depth: 0,
    visible: true,
    alpha: 1,
    destroyed: false,
    height: fsPx,
    width: Math.max(10, text.length * fsPx * 0.6),
    style: {
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      color: style.color,
      metrics: style.metrics ? { ...style.metrics } : { ascent: fsPx * 0.8, descent: fsPx * 0.2, fontSize: fsPx },
      setFontSize(v: string | number) {
        obj.style.fontSize = v;
      },
    },
    setOrigin() {
      return obj;
    },
    setDepth(d: number) {
      obj.depth = d;
      return obj;
    },
    setScrollFactor() {
      return obj;
    },
    setVisible(v: boolean) {
      obj.visible = v;
      return obj;
    },
    setAlpha(a: number) {
      obj.alpha = a;
      return obj;
    },
    setPosition(nx: number, ny: number) {
      obj.x = nx;
      obj.y = ny;
      return obj;
    },
    setText(t: string) {
      obj.text = t;
      obj.width = Math.max(10, t.length * 8);
      return obj;
    },
    setColor(c: string) {
      obj.style.color = c;
      return obj;
    },
    setFontSize(fs: string | number) {
      obj.style.fontSize = fs;
      return obj;
    },
    setLineSpacing() {
      return obj;
    },
    setResolution(r: number) {
      obj.resolution = r;
      return obj;
    },
    setWordWrapWidth() {
      return obj;
    },
    destroy() {
      obj.destroyed = true;
    },
  };
  return obj;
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
      Scale: {
        Events: { RESIZE: 'resize' },
      },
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

interface LazyOverlayHudSceneAccess {
  create(): void;
  update(time: number, delta: number): void;
  createHud(): void;
  renderOverlays(): void;
  enterUpgradePhase(): void;
  ensureUpgradeOverlayHud(): boolean;
  ensureArmoryOverlayHud(): boolean;
  ensureShowcaseOverlayHud(): boolean;
  hideUpgradeOverlayTexts(): void;
  hideArmoryOverlayTexts(): void;
  hideShowcaseOverlayTexts(): void;
  resetUpgradeOverlayCache(): void;
  clearLazyOverlayHudRefs(): void;
  destroySceneDisplayObjects(): void;
  hudActive: boolean;
  unsubscribeMetaStore: (() => void) | null;
  cleanupViewportListeners: (() => void) | null;
  highwayImage: { destroyed: boolean } | null;
  worldGfx: StubGraphics;
  fxGfx: StubGraphics;
  hudGfx: StubGraphics;
  a11yPillsGfx: StubGraphics;
  armoryOpen: boolean;
  upgradeOverlayHudCreated: boolean;
  armoryOverlayHudCreated: boolean;
  showcaseOverlayHudCreated: boolean;
  lastOverlayHadGraphics: boolean;
  lastUpgradeOverlayValid: boolean;
  lastArmoryOverlayValid: boolean;
  textResolution: number;
  managedTexts: StubCreatedText[];
  overlayGfx: StubGraphics;
  sim: {
    phase: string;
    tide: number;
    upgradeChoices: Array<{
      id: string;
      name: string;
      category: string;
      summary: string;
      oneLiner?: string;
      rarity?: string;
      archetype?: string;
      kind?: string;
    }>;
  };
  turretShowcase: {
    open(turretId: string, source: 'armory_preview' | 'unlock_celebration'): void;
    close(): void;
  };
  _armoryHeaderTitle: StubCreatedText | undefined;
  _armoryTurretSlots: Array<{ titleText: StubCreatedText; subText: StubCreatedText }>;
  _armoryCardSlots: Array<{ titleText: StubCreatedText; subText: StubCreatedText }>;
  _armoryBonusSlots: Array<{ titleText: StubCreatedText; subText: StubCreatedText }>;
  upgradeCardSlots: unknown[];
  armoryTurretSlots: unknown[];
  armoryCardSlots: unknown[];
  armoryBonusSlots: unknown[];
  showcaseStatLabels: unknown[];
  showcaseHitPopupLabels: StubCreatedText[];
  showcaseTitleLabel: StubCreatedText;
  events: StubEventEmitter;
  scale: StubEventEmitter & { width: number; height: number };
  textures: { exists(key: string): boolean; remove(key: string): void };
  cameras: {
    main: {
      setBackgroundColor(): void;
      setViewport(): void;
      setOrigin(): void;
      setZoom(): void;
      setScroll(): void;
      scrollX: number;
      scrollY: number;
    };
  };
  input: StubEventEmitter & {
    activePointer: { x: number; y: number; isDown: boolean; rightButtonDown(): boolean };
    mouse: { disableContextMenu(): void };
    keyboard: {
      manager: { captures: Set<number>; removeCapture(codes: number | number[]): void } | null;
      keys: unknown[];
      addKey(code: number): {
        code: number;
        isDown: boolean;
        on(): unknown;
        off(): unknown;
        reset(): unknown;
      };
      removeKey(): void;
      resetKeys(): void;
    };
  };
  add:
    | {
        graphics(): StubGraphics;
        image(): {
          setOrigin(): unknown;
          setDepth(): unknown;
          destroy(): void;
        };
        text(
          x: number,
          y: number,
          text: string,
          style: {
            fontFamily?: string;
            fontSize?: string | number;
            color?: string;
            resolution?: number;
            metrics?: { ascent: number; descent: number; fontSize: number };
          },
        ): StubCreatedText;
      }
    | undefined;
}

function attachFullBootHarness(scene: LazyOverlayHudSceneAccess, hooks?: { onAddText?: () => void }) {
  let addTextCalls = 0;
  const createdTexts: StubCreatedText[] = [];
  const createdImages: Array<{ destroyed: boolean }> = [];
  const textures = new Set<string>();
  const events = new StubEventEmitter();
  const scale = Object.assign(new StubEventEmitter(), { width: 540, height: 960 });
  const captures = new Set<number>();
  const input = Object.assign(new StubEventEmitter(), {
    activePointer: { x: 270, y: 400, isDown: false, rightButtonDown: () => false },
    mouse: { disableContextMenu: () => {} },
    keyboard: {
      manager: {
        captures,
        removeCapture(codes: number | number[]) {
          for (const c of Array.isArray(codes) ? codes : [codes]) {
            captures.delete(c);
          }
        },
      },
      keys: [] as unknown[],
      addKey(code: number) {
        captures.add(code);
        const key = {
          code,
          isDown: false,
          on() {
            return key;
          },
          off() {
            return key;
          },
          reset() {
            key.isDown = false;
            return key;
          },
        };
        return key;
      },
      removeKey() {},
      resetKeys() {},
    },
  });

  scene.events = events;
  scene.scale = scale;
  scene.input = input;
  scene.textures = {
    exists(key: string) {
      return textures.has(key);
    },
    remove(key: string) {
      textures.delete(key);
    },
  };
  scene.cameras = {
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
  scene.add = {
    graphics() {
      const g = makeStubGraphics();
      g.generateTexture = (key?: unknown) => {
        if (typeof key === 'string') textures.add(key);
        return g;
      };
      return g;
    },
    image() {
      const img = {
        destroyed: false,
        setOrigin() {
          return img;
        },
        setDepth() {
          return img;
        },
        destroy() {
          img.destroyed = true;
        },
      };
      createdImages.push(img);
      return img;
    },
    text(x, y, text, style) {
      addTextCalls += 1;
      hooks?.onAddText?.();
      const t = makeStubText(x, y, text, style);
      createdTexts.push(t);
      return t;
    },
  };

  return {
    getAddTextCalls: () => addTextCalls,
    createdTexts,
    createdImages,
    events,
  };
}

describe('Commit B3b: Lazy Hidden Overlay HUD Creation (Cold-Boot Phaser.Text Deferral)', () => {
  it('defers 98 hidden Upgrade/Armory/Showcase Phaser.Text objects out of createHud(), keeps hide/reset zero-alloc, materializes idempotently on demand with live textResolution, and never resurrects after shutdown', () => {
    const scene = new AshtideScene() as unknown as LazyOverlayHudSceneAccess;
    const harness = attachFullBootHarness(scene);

    // 1. Cold boot createHud() creates ONLY the 45 eager combat/HUD texts (98 fewer than 143 = -68.5%)
    scene.createHud();
    expect(scene.hudActive).toBe(true);
    expect(scene.upgradeOverlayHudCreated).toBe(false);
    expect(scene.armoryOverlayHudCreated).toBe(false);
    expect(scene.showcaseOverlayHudCreated).toBe(false);
    const bootCount = scene.managedTexts.length;
    expect(harness.getAddTextCalls()).toBe(bootCount);
    expect(bootCount).toBeLessThanOrEqual(50);

    // 2. Combat-phase hide/reset calls before any overlay opens create 0 texts and never throw
    scene.hideUpgradeOverlayTexts();
    scene.hideArmoryOverlayTexts();
    scene.hideShowcaseOverlayTexts();
    scene.resetUpgradeOverlayCache();
    expect(scene.managedTexts.length).toBe(bootCount);
    expect(harness.getAddTextCalls()).toBe(bootCount);
    expect(scene.upgradeOverlayHudCreated).toBe(false);
    expect(scene.armoryOverlayHudCreated).toBe(false);
    expect(scene.showcaseOverlayHudCreated).toBe(false);

    // 3. Viewport DPR / textResolution changes BEFORE first overlay open are inherited by lazily created texts
    scene.textResolution = 1.5;

    // 4. First Upgrade open materializes exact 32 texts (2 headers + 4*7 slot texts + 2 detail texts); 2nd call is idempotent
    expect(scene.ensureUpgradeOverlayHud()).toBe(true);
    expect(scene.upgradeOverlayHudCreated).toBe(true);
    const afterUpgrade = scene.managedTexts.length;
    expect(afterUpgrade - bootCount).toBe(32);
    expect(scene.upgradeCardSlots).toHaveLength(4);
    expect(scene.managedTexts[afterUpgrade - 1]!.resolution).toBe(1.5);
    expect(scene.ensureUpgradeOverlayHud()).toBe(true);
    expect(scene.managedTexts.length).toBe(afterUpgrade);

    // 5. First Armory open materializes exact 39 texts (11 labels + 6*2 + 4*2 + 4*2 slot texts); idempotent
    expect(scene.ensureArmoryOverlayHud()).toBe(true);
    expect(scene.armoryOverlayHudCreated).toBe(true);
    const afterArmory = scene.managedTexts.length;
    expect(afterArmory - afterUpgrade).toBe(39);
    expect(scene.armoryTurretSlots).toHaveLength(6);
    expect(scene.armoryCardSlots).toHaveLength(4);
    expect(scene.armoryBonusSlots).toHaveLength(4);
    expect(scene.managedTexts[afterArmory - 1]!.resolution).toBe(1.5);
    expect(scene.ensureArmoryOverlayHud()).toBe(true);
    expect(scene.managedTexts.length).toBe(afterArmory);

    // 6. First Showcase open materializes exact 27 texts (7 modal labels + 4*2 stat labels + 12 hit popups); idempotent
    expect(scene.ensureShowcaseOverlayHud()).toBe(true);
    expect(scene.showcaseOverlayHudCreated).toBe(true);
    const afterShowcase = scene.managedTexts.length;
    expect(afterShowcase - afterArmory).toBe(27);
    expect(scene.showcaseStatLabels).toHaveLength(4);
    expect(scene.showcaseHitPopupLabels).toHaveLength(12);
    expect(scene.showcaseHitPopupLabels.every((p) => p.depth === 67 && !p.visible)).toBe(true);
    expect(scene.managedTexts[afterShowcase - 1]!.resolution).toBe(1.5);
    expect(scene.ensureShowcaseOverlayHud()).toBe(true);
    expect(scene.managedTexts.length).toBe(afterShowcase);

    // Total deferred across all 3 overlays = 32 + 39 + 27 = 98 texts
    expect(afterShowcase - bootCount).toBe(98);

    // 7. Post-shutdown with add.text STILL defined (real Phaser 3.90 GameObjectFactory.shutdown() leaves add.text intact):
    // BOTH getters AND direct ensure*OverlayHud() calls MUST return false and resurrect 0 texts!
    const snapshotBeforeShutdown = [...scene.managedTexts];
    scene.destroySceneDisplayObjects();
    scene.managedTexts.length = 0;
    scene.hudActive = false;
    scene.clearLazyOverlayHudRefs();
    for (const txt of snapshotBeforeShutdown) {
      expect(txt.destroyed).toBe(true);
    }
    const callsAtShutdown = harness.getAddTextCalls();
    expect(scene.add).toBeDefined();
    expect(typeof scene.add?.text).toBe('function');
    expect(scene.ensureUpgradeOverlayHud(), 'ensureUpgradeOverlayHud must refuse creation when hudActive===false').toBe(false);
    expect(scene.ensureArmoryOverlayHud(), 'ensureArmoryOverlayHud must refuse creation when hudActive===false').toBe(false);
    expect(scene.ensureShowcaseOverlayHud(), 'ensureShowcaseOverlayHud must refuse creation when hudActive===false').toBe(false);
    expect(scene.upgradeCardSlots).toHaveLength(0);
    expect(scene.armoryTurretSlots).toHaveLength(0);
    expect(scene.armoryCardSlots).toHaveLength(0);
    expect(scene.armoryBonusSlots).toHaveLength(0);
    expect(scene.showcaseStatLabels).toHaveLength(0);
    expect(scene.showcaseHitPopupLabels).toHaveLength(0);
    expect(harness.getAddTextCalls(), 'post-shutdown ensure/getter calls must NOT resurrect texts').toBe(callsAtShutdown);

    // 8. Scene restart (createHud() again) restores lazy creation cleanly on demand
    scene.createHud();
    expect(scene.managedTexts.length).toBe(bootCount);
    expect(scene.upgradeCardSlots).toHaveLength(4); // getter lazily materializes while hudActive===true
    expect(scene.upgradeOverlayHudCreated).toBe(true);
    expect(scene.managedTexts.length).toBe(bootCount + 32);

    // 9. Fail-closed when add.text is unavailable (unmounted / destroyed scene)
    scene.hudActive = false;
    scene.clearLazyOverlayHudRefs();
    scene.add = undefined;
    expect(scene.ensureUpgradeOverlayHud()).toBe(false);
    expect(scene.ensureArmoryOverlayHud()).toBe(false);
    expect(scene.ensureShowcaseOverlayHud()).toBe(false);
  });

  it('[Audit-B3b-R2] runs real create() -> startNewRun() -> combat update() with 0 lazy creations, blocks post-SHUTDOWN resurrection even when add.text stays defined, and avoids sticky blank overlay cache', () => {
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
      const scene = new AshtideScene() as unknown as LazyOverlayHudSceneAccess;
      const harness = attachFullBootHarness(scene);

      // Real cold-boot path: create() -> createHud() -> startNewRun() -> combat update() frames
      scene.create();
      scene.update(100, 16.67);
      scene.update(116.67, 16.67);

      expect(scene.hudActive).toBe(true);
      expect(scene.upgradeOverlayHudCreated, 'cold boot + combat frames must NOT materialize Upgrade HUD').toBe(false);
      expect(scene.armoryOverlayHudCreated, 'cold boot + combat frames must NOT materialize Armory HUD').toBe(false);
      expect(scene.showcaseOverlayHudCreated, 'cold boot + combat frames must NOT materialize Showcase HUD').toBe(false);
      const bootManagedCount = scene.managedTexts.length;
      expect(bootManagedCount).toBeLessThanOrEqual(50);

      // Real Phaser 3.90 SHUTDOWN event: GameObjectFactory.shutdown() does NOT null scene.add or scene.add.text!
      const callsBeforeShutdown = harness.getAddTextCalls();
      harness.events.emit('shutdown');
      expect(scene.hudActive).toBe(false);
      expect(typeof scene.add?.text).toBe('function');

      // Calling renderOverlays() in Armory, Showcase, and Upgrade phases post-SHUTDOWN must NOT resurrect texts OR poison caches
      scene.armoryOpen = true;
      scene.renderOverlays();
      expect(scene.lastArmoryOverlayValid, 'failed Armory ensure must NOT commit sticky lastArmoryOverlayValid').toBe(false);
      expect(scene.lastOverlayHadGraphics, 'failed Armory ensure must NOT set lastOverlayHadGraphics').toBe(false);
      expect(harness.getAddTextCalls()).toBe(callsBeforeShutdown);

      scene.turretShowcase.open('ashrain', 'armory_preview');
      scene.renderOverlays();
      expect(scene.lastOverlayHadGraphics, 'failed Showcase ensure must NOT set lastOverlayHadGraphics').toBe(false);
      expect(harness.getAddTextCalls()).toBe(callsBeforeShutdown);
      scene.turretShowcase.close();

      scene.armoryOpen = false;
      scene.sim.phase = 'upgrade';
      scene.sim.upgradeChoices = [
        { id: 'c1', name: 'A', category: 'weapon', summary: 'test' },
      ];
      scene.renderOverlays();
      expect(scene.lastUpgradeOverlayValid, 'failed Upgrade ensure must NOT commit sticky lastUpgradeOverlayValid').toBe(false);
      expect(scene.lastOverlayHadGraphics, 'failed Upgrade ensure must NOT set lastOverlayHadGraphics').toBe(false);
      expect(harness.getAddTextCalls()).toBe(callsBeforeShutdown);

      // Once hudActive is restored (scene restart / createHud), the very next renderOverlays() immediately renders (not stuck blank!)
      scene.createHud();
      const fillRectsBeforeUpgrade = scene.overlayGfx.fillRectCalls;
      scene.renderOverlays();
      expect(scene.upgradeOverlayHudCreated).toBe(true);
      expect(scene.lastUpgradeOverlayValid).toBe(true);
      expect(scene.lastOverlayHadGraphics).toBe(true);
      expect(scene.overlayGfx.fillRectCalls, 'Upgrade overlay must actually draw after recovery').toBeGreaterThan(fillRectsBeforeUpgrade);

      // Same recovery proof for Armory overlay (switching from active Upgrade -> hudActive=false -> hudActive=true)
      scene.hudActive = false;
      scene.clearLazyOverlayHudRefs();
      scene.armoryOpen = true;
      scene.renderOverlays();
      expect(scene.lastArmoryOverlayValid).toBe(false);
      expect(scene.lastOverlayHadGraphics).toBe(false);

      scene.createHud();
      const fillRectsBeforeArmory = scene.overlayGfx.fillRectCalls;
      scene.renderOverlays();
      expect(scene.armoryOverlayHudCreated).toBe(true);
      expect(scene.lastArmoryOverlayValid).toBe(true);
      expect(scene.lastOverlayHadGraphics).toBe(true);
      expect(scene.overlayGfx.fillRectCalls, 'Armory overlay must actually draw after recovery').toBeGreaterThan(fillRectsBeforeArmory);

      // Showcase opens cleanly on demand from Armory
      scene.turretShowcase.open('ashrain', 'armory_preview');
      scene.renderOverlays();
      expect(scene.showcaseOverlayHudCreated).toBe(true);
      const initialShowcaseTitle = scene.showcaseTitleLabel.text;
      expect(initialShowcaseTitle.length, 'Showcase title must populate on first render').toBeGreaterThan(0);

      // [Audit-83914a1 · P2 & Audit-eb49793 · P1] Re-initializing HUD via createHud() while Showcase remains open
      // MUST destroy all prior managedTexts (including old showcaseTitleLabel) so GPU texts never leak,
      // AND reset lastShowcaseTitleTurretId so the recreated showcaseTitleLabel is repopulated!
      const oldShowcaseTitle = scene.showcaseTitleLabel;
      const managedBeforeReinit = [...scene.managedTexts];
      scene.createHud();
      expect(
        oldShowcaseTitle.destroyed,
        '[Audit-eb49793 · P1] createHud() re-init must destroy prior showcaseTitleLabel instead of leaking it',
      ).toBe(true);
      expect(
        managedBeforeReinit.every((t) => t.destroyed),
        '[Audit-eb49793 · P1] createHud() re-init must destroy all prior managedTexts',
      ).toBe(true);
      expect(
        scene.managedTexts.length,
        '[Audit-eb49793 · P1] createHud() re-init must reset managedTexts length to eager boot count',
      ).toBe(bootManagedCount);
      scene.renderOverlays();
      expect(scene.showcaseOverlayHudCreated).toBe(true);
      expect(
        scene.showcaseTitleLabel.text,
        '[Audit-83914a1 · P2] recreated showcaseTitleLabel must repopulate title instead of staying blank',
      ).toBe(initialShowcaseTitle);
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
      if (origDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = origDocument;
      }
    }
  });

  it('[Audit-B3b-R2] rolls back newly created managedTexts and clears partial refs on mid-init throw for Upgrade, Armory, and Showcase, and rejects incomplete pre-populated refs', () => {
    const verifyRollback = (
      overlay: 'upgrade' | 'armory' | 'showcase',
      failOnCallOffset: number,
      expectedFullCount: number,
    ): void => {
      const scene = new AshtideScene() as unknown as LazyOverlayHudSceneAccess;
      let throwAtCall = -1;
      const harness = attachFullBootHarness(scene, {
        onAddText() {
          if (throwAtCall > 0 && harness.getAddTextCalls() === throwAtCall) {
            throw new Error(`simulated mid-init failure (${overlay})`);
          }
        },
      });
      scene.createHud();
      const baseLen = scene.managedTexts.length;
      const createdBeforeEnsure = harness.createdTexts.length;

      throwAtCall = harness.getAddTextCalls() + failOnCallOffset;
      const invoke = () =>
        overlay === 'upgrade'
          ? scene.ensureUpgradeOverlayHud()
          : overlay === 'armory'
            ? scene.ensureArmoryOverlayHud()
            : scene.ensureShowcaseOverlayHud();

      expect(invoke).toThrow(`simulated mid-init failure (${overlay})`);

      // All newly created texts before the throw MUST be destroyed and removed from managedTexts!
      expect(scene.managedTexts.length, `${overlay}: managedTexts must roll back to pre-call length`).toBe(baseLen);
      expect(harness.createdTexts.length).toBeGreaterThan(createdBeforeEnsure);
      for (let i = createdBeforeEnsure; i < harness.createdTexts.length; i += 1) {
        expect(harness.createdTexts[i]!.destroyed, `${overlay}: leaked text #${i - createdBeforeEnsure}`).toBe(true);
      }
      if (overlay === 'upgrade') {
        expect(scene.upgradeOverlayHudCreated).toBe(false);
      } else if (overlay === 'armory') {
        expect(scene.armoryOverlayHudCreated).toBe(false);
      } else {
        expect(scene.showcaseOverlayHudCreated).toBe(false);
      }

      // Retry after error clears must materialize the full overlay cleanly with exact text count
      throwAtCall = -1;
      expect(invoke()).toBe(true);
      expect(scene.managedTexts.length - baseLen).toBe(expectedFullCount);
    };

    verifyRollback('upgrade', 6, 32);
    verifyRollback('armory', 8, 39);
    verifyRollback('showcase', 5, 27);

    // Incomplete manual pre-population (e.g. _armoryHeaderTitle + slot arrays without _armoryNoticeLabel)
    // must NOT falsely flip armoryOverlayHudCreated=true when hudActive===false!
    const partialScene = new AshtideScene() as unknown as LazyOverlayHudSceneAccess;
    attachFullBootHarness(partialScene);
    const dummy = makeStubText(0, 0, '', {});
    partialScene._armoryHeaderTitle = dummy;
    partialScene._armoryTurretSlots = Array.from({ length: 6 }, () => ({ titleText: dummy, subText: dummy }));
    partialScene._armoryCardSlots = Array.from({ length: 4 }, () => ({ titleText: dummy, subText: dummy }));
    partialScene._armoryBonusSlots = Array.from({ length: 4 }, () => ({ titleText: dummy, subText: dummy }));
    expect(partialScene.ensureArmoryOverlayHud()).toBe(false);
    expect(partialScene.armoryOverlayHudCreated).toBe(false);
  });

  it('[Audit-eb49793 · P1] rolls back partial managedTexts on createHud() mid-init throw and cleans up metaStore/viewport/displayObjects when create() throws before bindInput()', () => {
    // 1. createHud() mid-init throw rollback
    const hudScene = new AshtideScene() as unknown as LazyOverlayHudSceneAccess;
    let hudThrowAt = 15;
    const hudHarness = attachFullBootHarness(hudScene, {
      onAddText() {
        if (hudThrowAt > 0 && hudHarness.getAddTextCalls() === hudThrowAt) {
          throw new Error('simulated createHud mid-init throw');
        }
      },
    });
    expect(() => hudScene.createHud()).toThrow('simulated createHud mid-init throw');
    expect(hudScene.hudActive).toBe(false);
    expect(hudScene.managedTexts).toHaveLength(0);
    expect(hudHarness.createdTexts.length).toBe(14);
    expect(
      hudHarness.createdTexts.every((t) => t.destroyed),
      '[Audit-eb49793 · P1] all partial texts created before createHud() throw must be destroyed',
    ).toBe(true);

    // Retry succeeds cleanly
    hudThrowAt = -1;
    hudScene.createHud();
    expect(hudScene.hudActive).toBe(true);
    expect(hudScene.managedTexts.length).toBeGreaterThan(0);
    expect(hudScene.managedTexts.length).toBeLessThanOrEqual(50);

    // 2. create() mid-init throw BEFORE bindInput() must release metaStore, viewport resize listener, highwayImage, graphics, and partial managedTexts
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
      const bootScene = new AshtideScene() as unknown as LazyOverlayHudSceneAccess;
      let bootThrowAt = 10;
      const bootHarness = attachFullBootHarness(bootScene, {
        onAddText() {
          if (bootThrowAt > 0 && bootHarness.getAddTextCalls() === bootThrowAt) {
            throw new Error('simulated create() mid-init throw');
          }
        },
      });
      expect(() => bootScene.create()).toThrow('simulated create() mid-init throw');
      expect(bootScene.unsubscribeMetaStore, 'metaStore subscription must be released on create() throw').toBeNull();
      expect(bootScene.cleanupViewportListeners, 'viewport resize listener must be released on create() throw').toBeNull();
      expect(bootScene.scale.listenerCount('resize')).toBe(0);
      expect(bootScene.highwayImage).toBeNull();
      expect(bootHarness.createdImages.length).toBeGreaterThanOrEqual(1);
      expect(bootHarness.createdImages[0]!.destroyed).toBe(true);
      expect(bootScene.worldGfx.destroyed).toBe(true);
      expect(bootScene.fxGfx.destroyed).toBe(true);
      expect(bootScene.hudGfx.destroyed).toBe(true);
      expect(bootScene.a11yPillsGfx.destroyed).toBe(true);
      expect(bootScene.overlayGfx.destroyed).toBe(true);
      expect(bootScene.managedTexts).toHaveLength(0);
      expect(bootScene.hudActive).toBe(false);
      expect(bootHarness.createdTexts.every((t) => t.destroyed)).toBe(true);
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
      if (origDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = origDocument;
      }
    }
  });
});
