import { describe, expect, it } from 'vitest';
import type Phaser from 'phaser';
import type { DamageNumberItem } from '../src/render/damageNumbers';
import { getFastWebGLGraphicsBatchStats } from '../src/render/fastGraphicsBatch';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers';

interface StubTextObj {
  x: number;
  y: number;
  text: string;
  depth: number;
  visible: boolean;
  resolution: number;
  destroyed: boolean;
  rotation: number;
  scale: number;
  alpha: number;
  style: {
    resolution: number;
    fontSize: string;
    metrics: { ascent: number; descent: number; fontSize: number };
    getTextMetrics(): { ascent: number; descent: number; fontSize: number };
    setStyle(payload: { fontSize?: string; resolution?: number; metrics?: { ascent: number; descent: number; fontSize: number } }): void;
  };
  setOrigin(): StubTextObj;
  setDepth(d: number): StubTextObj;
  setVisible(v: boolean): StubTextObj;
  setPosition(x: number, y: number): StubTextObj;
  setRotation(r: number): StubTextObj;
  setScale(s: number): StubTextObj;
  setAlpha(a: number): StubTextObj;
  setText(t: string): StubTextObj;
  setResolution(r: number): StubTextObj;
  destroy(): void;
}

interface StubImageObj {
  textureKey: string;
  depth: number;
  visible: boolean;
  scale: number;
  destroyed: boolean;
  setOrigin(): StubImageObj;
  setDepth(d: number): StubImageObj;
  setVisible(v: boolean): StubImageObj;
  setPosition(): StubImageObj;
  setRotation(): StubImageObj;
  setScale(s: number): StubImageObj;
  setAlpha(): StubImageObj;
  setTexture(k: string): StubImageObj;
  destroy(): void;
}

function makeMockGfx(webgl = false) {
  const g = {
    destroyed: false,
    ...(webgl
      ? {
          commandBuffer: [] as number[],
          renderWebGL() {},
          preDestroy() {},
        }
      : {}),
    clear() { return g; },
    fillStyle() { return g; },
    fillRect() { return g; },
    fillTriangle() { return g; },
    lineStyle() { return g; },
    beginPath() { return g; },
    moveTo() { return g; },
    lineTo() { return g; },
    closePath() { return g; },
    strokePath() { return g; },
    setDepth() { return g; },
    destroy() { g.destroyed = true; },
  };
  return g;
}

function createRendererMockScene(opts?: {
  withCanvasTexture?: boolean;
  rendererType?: number;
  sysGameOnly?: boolean;
  preExistingTextures?: readonly string[];
  failDepthOnTextCall?: number;
  failDepthOnImageCall?: number;
}) {
  const graphics: Array<ReturnType<typeof makeMockGfx>> = [];
  const texts: StubTextObj[] = [];
  const images: StubImageObj[] = [];
  const textures = new Set<string>(opts?.preExistingTextures ?? []);
  let textCalls = 0;
  let imageCalls = 0;
  const rendererType = opts?.rendererType ?? 1;
  const gameRef = { renderer: { type: rendererType } };

  const scene = {
    ...(opts?.sysGameOnly ? {} : { game: gameRef }),
    sys: { game: gameRef },
    textures: opts?.withCanvasTexture
      ? {
          exists(key: string) {
            return textures.has(key);
          },
          createCanvas(key: string) {
            textures.add(key);
            return {
              getContext() {
                return {
                  clearRect() {},
                  fillText() {},
                  font: '',
                  fillStyle: '',
                  textAlign: '',
                  textBaseline: '',
                };
              },
              refresh() {},
            };
          },
          remove(key: string) {
            textures.delete(key);
          },
        }
      : undefined,
    add: {
      graphics() {
        const g = makeMockGfx(rendererType === 2);
        graphics.push(g);
        return g;
      },
      text(
        x: number,
        y: number,
        text: string,
        style: {
          fontSize?: string;
          resolution?: number;
          metrics?: { ascent: number; descent: number; fontSize: number };
        },
      ): StubTextObj {
        textCalls += 1;
        const callNo = textCalls;
        const res = style.resolution ?? 1;
        const fs = Number.parseFloat(style.fontSize ?? '26') || 26;
        // Real Phaser 3.90 MeasureText.js measures CSS font metrics independent of text resolution
        const metrics = style.metrics
          ? { ...style.metrics }
          : { ascent: fs * 0.8, descent: fs * 0.2, fontSize: fs };
        const obj: StubTextObj = {
          x,
          y,
          text,
          depth: 0,
          visible: true,
          resolution: res,
          destroyed: false,
          rotation: 0,
          scale: 1,
          alpha: 1,
          style: {
            resolution: res,
            fontSize: style.fontSize ?? '26px',
            metrics,
            getTextMetrics() {
              return obj.style.metrics;
            },
            setStyle(payload) {
              if (payload.fontSize) obj.style.fontSize = payload.fontSize;
              if (payload.resolution !== undefined) {
                obj.style.resolution = payload.resolution;
                obj.resolution = payload.resolution;
              }
              if (payload.metrics) {
                obj.style.metrics = { ...payload.metrics };
              } else if (obj.style.metrics == null) {
                const nextFs = Number.parseFloat(obj.style.fontSize) || 26;
                obj.style.metrics = {
                  ascent: nextFs * 0.8,
                  descent: nextFs * 0.2,
                  fontSize: nextFs,
                };
              }
            },
          },
          setOrigin() {
            return obj;
          },
          setDepth(d: number) {
            if (opts?.failDepthOnTextCall === callNo) {
              throw new Error('simulated text setDepth throw');
            }
            obj.depth = d;
            return obj;
          },
          setVisible(v: boolean) {
            obj.visible = v;
            return obj;
          },
          setPosition(nx: number, ny: number) {
            obj.x = nx;
            obj.y = ny;
            return obj;
          },
          setRotation(r: number) {
            obj.rotation = r;
            return obj;
          },
          setScale(s: number) {
            obj.scale = s;
            return obj;
          },
          setAlpha(a: number) {
            obj.alpha = a;
            return obj;
          },
          setText(t: string) {
            obj.text = t;
            return obj;
          },
          setResolution(r: number) {
            obj.resolution = r;
            obj.style.resolution = r;
            return obj;
          },
          destroy() {
            obj.destroyed = true;
          },
        };
        texts.push(obj);
        return obj;
      },
      image(_x: number, _y: number, key: string): StubImageObj {
        imageCalls += 1;
        const callNo = imageCalls;
        const img: StubImageObj = {
          textureKey: key,
          depth: 0,
          visible: true,
          scale: 1,
          destroyed: false,
          setOrigin() {
            return img;
          },
          setDepth(d: number) {
            if (opts?.failDepthOnImageCall === callNo) {
              throw new Error('simulated image setDepth throw');
            }
            img.depth = d;
            return img;
          },
          setVisible(v: boolean) {
            img.visible = v;
            return img;
          },
          setPosition() {
            return img;
          },
          setRotation() {
            return img;
          },
          setScale(s: number) {
            img.scale = s;
            return img;
          },
          setAlpha() {
            return img;
          },
          setTexture(k: string) {
            img.textureKey = k;
            return img;
          },
          destroy() {
            img.destroyed = true;
          },
        };
        images.push(img);
        return img;
      },
    },
  };

  return { scene: scene as unknown as Phaser.Scene, rawScene: scene, graphics, texts, images, textures };
}

function makeItem(id: number, tier: 'normal' | 'crit' | 'armored' = 'normal'): DamageNumberItem {
  return {
    id,
    text: String(20 + id),
    damage: 20 + id,
    x: 200 + (id % 5) * 20,
    y: 300 + (id % 4) * 15,
    tier,
    fontSizePx: tier === 'crit' ? 28 : 26,
    color: tier === 'crit' ? '#ffe066' : '#f8fafc',
    strokeColor: '#090b0f',
    scale: 1,
    alpha: 1,
    ageMs: 20,
    lifetimeMs: 520,
    targetId: `t-${id}`,
    originX: 200,
    originY: 300,
    comboIndex: 0,
    boxWidth: 44,
    boxHeight: 28,
    tiltRad: 0,
    slashAlpha: tier === 'crit' ? 0.8 : 0,
  };
}

describe('Commit B3c: On-Demand High-Water Pooling in PhaserDamageNumberRenderer', () => {
  it('prewarms only initialPrewarmCount slots at cold boot, grows on demand up to capacity, reuses without over-growing, inherits updated resolution/baked key, and cleans up completely on destroy', () => {
    // 1. Default 3-arg constructor remains 100% backward-compatible (eagerly prewarms full capacity)
    {
      const mock = createRendererMockScene({ withCanvasTexture: true });
      const eager = new PhaserDamageNumberRenderer(mock.scene, 12, 2);
      expect(mock.texts).toHaveLength(12);
      expect(mock.images).toHaveLength(12);
      eager.destroy();
    }

    // 2. Cold boot with capacity=16, initialPrewarmCount=4 allocates ONLY 4 mainTexts + 4 critBadges (-75%)
    const mock = createRendererMockScene({ withCanvasTexture: true });
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16, 2, 4);
    expect(mock.texts).toHaveLength(4);
    expect(mock.images).toHaveLength(4);

    // 3. Rendering <= 4 concurrent items triggers 0 additional allocations
    renderer.render([makeItem(1), makeItem(2), makeItem(3, 'crit'), makeItem(4, 'crit')]);
    expect(mock.texts).toHaveLength(4);
    expect(mock.images).toHaveLength(4);

    // 4. Resolution change BEFORE growth: newly grown slots must inherit textResolution=3 & updated baked texture key!
    renderer.setTextResolution(3);
    expect(mock.textures.has('ashtide-crit-badge-r3')).toBe(true);
    expect(mock.textures.has('ashtide-crit-badge-r2')).toBe(false);

    // 5. Burst of 10 concurrent items (6 crits) grows mainTexts to 10 and critBadges to 6 (exact high-water!)
    const burst10 = [
      makeItem(11, 'crit'),
      makeItem(12, 'crit'),
      makeItem(13, 'crit'),
      makeItem(14, 'crit'),
      makeItem(15, 'crit'),
      makeItem(16, 'crit'),
      makeItem(17, 'normal'),
      makeItem(18, 'normal'),
      makeItem(19, 'armored'),
      makeItem(20, 'armored'),
    ];
    renderer.render(burst10);
    expect(mock.texts).toHaveLength(10);
    expect(mock.images).toHaveLength(6);
    // Newly grown text slot #9 and badge #5 must carry resolution=3 and r3 texture key!
    expect(mock.texts[9]!.resolution).toBe(3);
    expect(mock.images[5]!.textureKey).toBe('ashtide-crit-badge-r3');

    // 6. When concurrency drops to 3 new items, existing slots are reused with 0 new allocations!
    renderer.render([makeItem(21, 'normal'), makeItem(22, 'crit'), makeItem(23, 'armored')]);
    expect(mock.texts).toHaveLength(10);
    expect(mock.images).toHaveLength(6);

    // 7. Overflow beyond capacity (20 items with capacity=16) strictly caps pool at 16
    const burst20 = Array.from({ length: 20 }, (_, i) => makeItem(100 + i, 'crit'));
    renderer.render(burst20);
    expect(mock.texts).toHaveLength(16);
    expect(mock.images).toHaveLength(16);

    // 8. destroy() destroys EVERY eager + lazily created object and post-destroy render allocates 0
    renderer.destroy();
    expect(mock.texts.every((t) => t.destroyed)).toBe(true);
    expect(mock.images.every((img) => img.destroyed)).toBe(true);
    expect(mock.textures.size).toBe(0);
    renderer.render([makeItem(999, 'crit')]);
    expect(mock.texts).toHaveLength(16);
    expect(mock.images).toHaveLength(16);
  });

  it('handles text-fallback badges, clamps extreme/non-finite initialPrewarmCount, rolls back partial display object on setDepth throw, and fails closed when add factory disappears', () => {
    // 1. Clamping: negative -> 0, > capacity -> capacity, NaN -> capacity
    {
      const m0 = createRendererMockScene({ withCanvasTexture: false });
      const r0 = new PhaserDamageNumberRenderer(m0.scene, 8, 1, -5);
      expect(m0.texts).toHaveLength(0);
      r0.render([makeItem(1, 'crit'), makeItem(2, 'crit')]);
      // 2 main texts + 2 fallback text badges = 4 texts
      expect(m0.texts).toHaveLength(4);
      r0.setTextResolution(2);
      r0.render([makeItem(1, 'crit'), makeItem(2, 'crit'), makeItem(3, 'crit')]);
      // Freshly grown slot #3 (main + fallback badge) inherits resolution=2
      expect(m0.texts).toHaveLength(6);
      expect(m0.texts[4]!.resolution).toBe(2);
      expect(m0.texts[5]!.resolution).toBe(2);
      r0.destroy();

      const mNan = createRendererMockScene({ withCanvasTexture: true });
      const rNan = new PhaserDamageNumberRenderer(mNan.scene, 5, 2, Number.NaN);
      expect(mNan.texts).toHaveLength(5);
      rNan.destroy();

      const mOver = createRendererMockScene({ withCanvasTexture: true });
      const rOver = new PhaserDamageNumberRenderer(mOver.scene, 5, 2, 999);
      expect(mOver.texts).toHaveLength(5);
      rOver.destroy();

      // Negative capacity with default 3-arg call must clamp capacity=1 AND prewarm 1 slot (matching pre-B3c behavior)
      const mNegCap = createRendererMockScene({ withCanvasTexture: true });
      const rNegCap = new PhaserDamageNumberRenderer(mNegCap.scene, -5, 2);
      expect(mNegCap.texts).toHaveLength(1);
      expect(mNegCap.images).toHaveLength(1);
      rNegCap.destroy();
    }

    // 2. Constructor partial-failure rollback: mid-prewarm throw MUST destroy baseGfx, critGfx, baked CanvasTexture,
    // and every previously created mainText/critBadge (caller never receives instance to call destroy()).
    {
      const mCtorTextFail = createRendererMockScene({ withCanvasTexture: true, failDepthOnTextCall: 2 });
      expect(() => new PhaserDamageNumberRenderer(mCtorTextFail.scene, 16, 2, 4)).toThrow(
        'simulated text setDepth throw',
      );
      expect(mCtorTextFail.graphics).toHaveLength(2);
      expect(mCtorTextFail.graphics.every((g) => g.destroyed), 'baseGfx and critGfx must be destroyed on ctor throw').toBe(true);
      expect(mCtorTextFail.texts.length).toBe(2);
      expect(mCtorTextFail.texts.every((t) => t.destroyed), 'all prewarmed + failing texts must be destroyed on ctor throw').toBe(true);
      expect(mCtorTextFail.images.length).toBe(1);
      expect(mCtorTextFail.images.every((img) => img.destroyed), 'all prewarmed images must be destroyed on ctor throw').toBe(true);
      expect(mCtorTextFail.textures.size, 'baked crit badge CanvasTexture must be removed on ctor throw').toBe(0);

      const mCtorImgFail = createRendererMockScene({ withCanvasTexture: true, failDepthOnImageCall: 1 });
      expect(() => new PhaserDamageNumberRenderer(mCtorImgFail.scene, 16, 2, 4)).toThrow(
        'simulated image setDepth throw',
      );
      expect(mCtorImgFail.graphics.every((g) => g.destroyed), 'baseGfx/critGfx destroyed on image ctor throw').toBe(true);
      expect(mCtorImgFail.texts.every((t) => t.destroyed), 'prewarmed text #0 destroyed on image ctor throw').toBe(true);
      expect(mCtorImgFail.images.every((img) => img.destroyed), 'failing image #0 destroyed on image ctor throw').toBe(true);
      expect(mCtorImgFail.textures.size, 'baked texture removed on image ctor throw').toBe(0);
    }

    // 3. Mid-slot setDepth throw during render() destroys the partially created text/image and never leaks into pool
    {
      const mockTextFail = createRendererMockScene({ withCanvasTexture: true, failDepthOnTextCall: 2 });
      const r = new PhaserDamageNumberRenderer(mockTextFail.scene, 4, 2, 1);
      expect(mockTextFail.texts).toHaveLength(1);
      expect(() => r.render([makeItem(1), makeItem(2)])).toThrow('simulated text setDepth throw');
      expect(mockTextFail.texts[1]!.destroyed, 'failed main text must be destroyed on rollback').toBe(true);
      r.destroy();

      const mockImgFail = createRendererMockScene({ withCanvasTexture: true, failDepthOnImageCall: 2 });
      const r2 = new PhaserDamageNumberRenderer(mockImgFail.scene, 4, 2, 1);
      expect(() => r2.render([makeItem(1, 'crit'), makeItem(2, 'crit')])).toThrow('simulated image setDepth throw');
      expect(mockImgFail.images[1]!.destroyed, 'failed crit badge image must be destroyed on rollback').toBe(true);
      r2.destroy();
    }

    // 3. Fail-closed when scene.add disappears after construction
    {
      const mock = createRendererMockScene({ withCanvasTexture: true });
      const r = new PhaserDamageNumberRenderer(mock.scene, 6, 2, 1);
      (mock.rawScene as { add?: unknown }).add = undefined;
      expect(() => r.render([makeItem(1, 'crit'), makeItem(2, 'crit')])).not.toThrow();
      expect(mock.texts).toHaveLength(1);
      expect(mock.images).toHaveLength(1);
      r.destroy();
    }
  });

  it('[Audit-eb49793 · P1/P2] rescales visible baked crit badges immediately on setTextResolution without render(), caps metricsCacheByTier <= 64, preserves pre-existing textures on destroy(), and supports WebGL type=2 lazy growth', () => {
    // 1. P1: Visible baked crit badge at res=2 (scale=1 -> obj.scale=0.5) must immediately rescale to 0.25 on setTextResolution(4) WITHOUT calling render()!
    {
      const mock = createRendererMockScene({ withCanvasTexture: true, rendererType: 2 });
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 8, 2, 2);
      expect(
        getFastWebGLGraphicsBatchStats(mock.graphics[0]),
        '[Audit-R10A · P1] WebGL type=2 must actually install fastGraphicsBatch on baseGfx',
      ).not.toBeNull();
      expect(
        getFastWebGLGraphicsBatchStats(mock.graphics[1]),
        '[Audit-R10A · P1] WebGL type=2 must actually install fastGraphicsBatch on critGfx',
      ).not.toBeNull();
      renderer.render([makeItem(1, 'crit')]);
      expect(mock.images[0]!.visible).toBe(true);
      expect(mock.images[0]!.textureKey).toBe('ashtide-crit-badge-r2');
      expect(mock.images[0]!.scale).toBeCloseTo(0.5, 6);

      // Simulate Armory/pause resize: setTextResolution(4) runs with NO subsequent render()
      renderer.setTextResolution(4);
      expect(mock.images[0]!.textureKey).toBe('ashtide-crit-badge-r4');
      expect(
        mock.images[0]!.scale,
        '[Audit-eb49793 · P1] baked crit badge must immediately rescale from 0.5 to 0.25 on res 2->4',
      ).toBeCloseTo(0.25, 6);

      // Lazy growth on WebGL type=2 after resize works cleanly and inherits res=4
      renderer.render([makeItem(1, 'crit'), makeItem(2, 'crit'), makeItem(3, 'crit')]);
      expect(mock.texts).toHaveLength(3);
      expect(mock.images).toHaveLength(3);
      expect(mock.images[2]!.textureKey).toBe('ashtide-crit-badge-r4');
      expect(mock.images[2]!.scale).toBeCloseTo(0.25, 6);
      renderer.destroy();
    }

    // 1b. P1: sys.game.renderer.type === 2 fallback (without top-level scene.game) must also detect WebGL & install fastGraphicsBatch
    {
      const sysOnlyMock = createRendererMockScene({ withCanvasTexture: true, rendererType: 2, sysGameOnly: true });
      const sysOnlyRenderer = new PhaserDamageNumberRenderer(sysOnlyMock.scene, 4, 2, 1);
      expect(
        getFastWebGLGraphicsBatchStats(sysOnlyMock.graphics[0]),
        '[Audit-R10A · P1] sys.game.renderer.type===2 fallback must install fastGraphicsBatch on baseGfx',
      ).not.toBeNull();
      expect(
        getFastWebGLGraphicsBatchStats(sysOnlyMock.graphics[1]),
        '[Audit-R10A · P1] sys.game.renderer.type===2 fallback must install fastGraphicsBatch on critGfx',
      ).not.toBeNull();
      sysOnlyRenderer.destroy();
    }

    // 2. P1: metricsCacheByTier must be bounded (<= 64 entries per tier) across 100 distinct fontSizePx values
    {
      const mock = createRendererMockScene({ withCanvasTexture: true });
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4, 2, 2);
      for (let i = 0; i < 100; i += 1) {
        const item = { ...makeItem(100 + i, 'normal'), fontSizePx: 14 + i * 0.25 };
        renderer.render([item]);
      }
      const caches = (renderer as unknown as { metricsCacheByTier: readonly Map<number, unknown>[] }).metricsCacheByTier;
      expect(
        caches[0]!.size,
        '[Audit-eb49793 · P1] metricsCacheByTier[0] must be capped <= 64',
      ).toBeLessThanOrEqual(64);
      renderer.destroy();
    }

    // 3. P1: Pre-existing crit badge CanvasTexture in scene.textures must NOT be claimed/deleted on destroy()
    {
      const mock = createRendererMockScene({
        withCanvasTexture: true,
        preExistingTextures: ['ashtide-crit-badge-r2'],
      });
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4, 2, 2);
      renderer.destroy();
      expect(
        mock.textures.has('ashtide-crit-badge-r2'),
        '[Audit-eb49793 · P1] destroy() must NOT remove a pre-existing shared crit badge texture it did not create',
      ).toBe(true);
    }
  });
});
