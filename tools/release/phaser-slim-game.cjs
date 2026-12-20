/**
 * Slim Core.Game for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live fields (`config`, `renderer`, `domContainer`, `canvas`, `context`,
 * `isBooted`, `isRunning`, `events`, `anims`, `textures`, `cache`, `registry`, `input`,
 * `scene`, `device`, `scale`, `sound = null`, `loop`, `plugins`, `pendingDestroy`,
 * `removeCanvas`, `noReturn`, `hasFocus`, `isPaused`), full lifecycle & `src/main.ts`
 * synchronous `pagehide` flush (`destroy(true)` + `step(0, 0)`), and zero-GC `step()` /
 * `headlessStep()` hot paths while fixing real upstream Phaser 3.90 bugs & pruning dead
 * feature-flag / exclusive helper wrapper overhead:
 * 1. Throw isolation in `runDestroy()`: wraps every teardown step via
 *    `slimUnsupported.createGuard()` so a throw in `scene.destroy()` or an `Events.DESTROY`
 *    listener NEVER skips `events.removeAllListeners()`, `renderer.destroy()` (GPU cleanup),
 *    `CanvasPool.remove(canvas)` + DOM removal, `domContainer` removal, or `loop.destroy()`.
 * 2. Idempotent / re-entrancy-safe `boot()`, `texturesReady()`, `start()`, `destroy()`, and
 *    `runDestroy()` (`_d` 0=live/1=destroying/2=destroyed, `_r` ready-emitted, `isBooted` /
 *    `isRunning` guards), plus clean pre-boot / in-boot `destroy()` abort (cancels pending
 *    `DOMContentLoaded`/`load` listeners without creating renderer/canvas/RAF) and safe
 *    post-destroy calls to `onHidden`, `pause`, `onVisible`, `resume`, `onBlur`, `onFocus`,
 *    `step`, `headlessStep`, `getFrame`, and `getTime`.
 * 3. Drops dead `FEATURE_SOUND` / `PLUGIN_FBINSTANT` / `WEBGL_DEBUG` branches and no-op
 *    `DebugHeader` require, preserves fail-loud `DOM.CreateDOMContainer`, and inlines
 *    cancellable `DOMContentLoaded` + `AddToDOM` to eliminate 4 exclusive CJS module
 *    wrappers from `phaser-engine`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var AnimationManager = require('phaser/src/animations/AnimationManager.js');
var CacheManager = require('phaser/src/cache/CacheManager.js');
var CanvasPool = require('phaser/src/display/canvas/CanvasPool.js');
var Config = require('phaser/src/core/Config.js');
var CreateRenderer = require('phaser/src/core/CreateRenderer.js');
var DataManager = require('phaser/src/data/DataManager.js');
var Device = require('phaser/src/device/index.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/core/events/index.js');
var InputManager = require('phaser/src/input/InputManager.js');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var PluginManager = require('phaser/src/plugins/PluginManager.js');
var ScaleManager = require('phaser/src/scale/ScaleManager.js');
var SceneManager = require('phaser/src/scene/SceneManager.js');
var TextureEvents = require('phaser/src/textures/events/index.js');
var TextureManager = require('phaser/src/textures/TextureManager.js');
var TimeStep = require('phaser/src/core/TimeStep.js');
var VisibilityHandler = require('phaser/src/core/VisibilityHandler.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function onDOMReady (cb)
{
    var d = typeof document !== 'undefined' && document;
    if (!d || d.readyState === 'complete' || d.readyState === 'interactive') return cb(), null;

    var w = typeof window !== 'undefined' && window;
    var active = 1;
    var off = () => {
        if (!active) return;
        active = 0;
        var g = slimUnsupported.createGuard();
        if (d.removeEventListener) g.run(d.removeEventListener, d, 'DOMContentLoaded', run, true);
        if (w?.removeEventListener) g.run(w.removeEventListener, w, 'load', run, true);
        g.rethrow();
    };

    function run () { if (active) { off(); cb(); } }

    d.addEventListener?.('DOMContentLoaded', run, true);
    try
    {
        w?.addEventListener?.('load', run, true);
    }
    catch (err)
    {
        try { off(); } catch (_e) {}
        throw err;
    }

    return active ? off : null;
}

function addToDOM (el, p)
{
    if (!el || (!p && (el.parentElement || p === null))) return;
    var d = typeof document !== 'undefined' && document;
    var t = p && (typeof p === 'string' ? d && d.getElementById?.(p) : p.nodeType === 1 && p);
    (t || (d && d.body))?.appendChild?.(el);
}

function halt (g)
{
    if (g._d) return 1;
    if (g.pendingDestroy) return g.runDestroy(), 1;
}

function runStep (g, time, delta, headless)
{
    if (g.pendingDestroy) return g.runDestroy();
    if (g._d || g.isPaused) return;

    var ev = g.events;
    var sc = g.scene;
    if (!ev || !sc) return;

    ev.emit(Events.PRE_STEP, time, delta);
    if (g._d) return;
    ev.emit(Events.STEP, time, delta);
    if (g._d) return;
    sc.update(time, delta);
    if (g._d) return;
    ev.emit(Events.POST_STEP, time, delta);
    if (g._d) return;

    var r = headless ? null : g.renderer;
    if (headless) sc.isProcessing = false;
    else if (r) r.preRender();
    else return;
    if (g._d) return;

    ev.emit(Events.PRE_RENDER, r, time, delta);
    if (g._d) return;
    if (r)
    {
        sc.render(r);
        if (g._d) return;
        r.postRender();
        if (g._d) return;
    }
    ev.emit(Events.POST_RENDER, r, time, delta);
}

function Game (config)
{
    var s = this;
    var c = s.config = new Config(config);

    s.renderer = s.domContainer = s.canvas = s.context = s.sound = s._c = s._v = null;
    s.isBooted = s.isRunning = s.pendingDestroy = s.removeCanvas = s.noReturn = s.hasFocus = s.isPaused = false;
    s._d = s._r = 0;

    s.events = new EventEmitter();
    s.anims = new AnimationManager(s);
    s.textures = new TextureManager(s);
    s.cache = new CacheManager(s);
    s.registry = new DataManager(s, new EventEmitter());
    s.input = new InputManager(s, c);
    s.scene = new SceneManager(s, c.sceneConfig);
    s.device = Device;
    s.scale = new ScaleManager(s, c);
    s.loop = new TimeStep(s, c.fps);
    s.plugins = new PluginManager(s, c);

    s._c = onDOMReady(s.boot.bind(s));
}

Object.assign(Game.prototype, {

    boot ()
    {
        var s = this;
        if (s.isBooted || halt(s)) return;
        if (!PluginCache.hasCore('EventEmitter')) return console.warn('Aborting. Core Plugins missing.');

        var off = s._c;
        s._c = null;
        if (off) off();
        if (halt(s)) return;

        s.isBooted = true;

        var c = s.config;
        c.preBoot(s);
        if (halt(s)) return;

        if (c.parent && c.domCreateContainer)
        {
            slimUnsupported.unsupported('DOM.CreateDOMContainer');
        }

        s.scale.preBoot();
        if (halt(s)) return;

        CreateRenderer(s);
        if (s._d)
        {
            var rg = slimUnsupported.createGuard();
            if (s.renderer) rg.run(s.renderer.destroy, s.renderer);
            if (s.removeCanvas && s.canvas)
            {
                rg.run(CanvasPool.remove, CanvasPool, s.canvas);
                if (s.canvas.parentNode) rg.run(s.canvas.parentNode.removeChild, s.canvas.parentNode, s.canvas);
            }
            rg.rethrow();
            return;
        }
        if (halt(s)) return;

        addToDOM(s.canvas, c.parent);
        if (s._d)
        {
            if (s.removeCanvas && s.canvas?.parentNode) s.canvas.parentNode.removeChild(s.canvas);
            return;
        }
        if (halt(s)) return;

        s.textures?.once(TextureEvents.READY, s.texturesReady, s);
        s.events.emit(Events.BOOT);
        halt(s);
    },

    texturesReady ()
    {
        var s = this;
        if (s._r || halt(s)) return;
        s._r = 1;
        s.events?.emit(Events.READY);
        if (!halt(s)) s.start();
    },

    start ()
    {
        var s = this;
        if (s.isRunning || halt(s)) return;

        s.isRunning = true;
        s.config.postBoot(s);
        if (halt(s)) return;

        s.loop.start((s.renderer ? s.step : s.headlessStep).bind(s));
        if (halt(s)) return;

        var v = VisibilityHandler(s) || null;
        if (s._d)
        {
            v?.();
            return;
        }
        s._v = v;
        if (halt(s)) return;

        var ev = s.events;
        if (ev)
        {
            ev.on(Events.HIDDEN, s.onHidden, s);
            ev.on(Events.VISIBLE, s.onVisible, s);
            ev.on(Events.BLUR, s.onBlur, s);
            ev.on(Events.FOCUS, s.onFocus, s);
        }
    },

    step (time, delta)
    {
        return runStep(this, time, delta, 0);
    },

    headlessStep (time, delta)
    {
        return runStep(this, time, delta, 1);
    },

    onHidden ()
    {
        if (this._d) return;
        this.loop?.pause();
        this.events?.emit(Events.PAUSE);
    },

    pause ()
    {
        if (this._d || this.isPaused) return;
        this.isPaused = true;
        this.events?.emit(Events.PAUSE);
    },

    onVisible ()
    {
        if (this._d) return;
        this.loop?.resume();
        this.events?.emit(Events.RESUME, this.loop?.pauseDuration ?? 0);
    },

    resume ()
    {
        if (this._d || !this.isPaused) return;
        this.isPaused = false;
        this.events?.emit(Events.RESUME, 0);
    },

    onBlur ()
    {
        if (this._d) return;
        this.hasFocus = false;
        this.loop?.blur();
    },

    onFocus ()
    {
        if (this._d) return;
        this.hasFocus = true;
        this.loop?.focus();
    },

    getFrame ()
    {
        return this.loop?.frame ?? 0;
    },

    getTime ()
    {
        return this.loop?.now ?? 0;
    },

    destroy (removeCanvas, noReturn)
    {
        if (this._d) return;
        this.pendingDestroy = true;
        this.removeCanvas = removeCanvas;
        this.noReturn = noReturn === undefined ? false : noReturn;
    },

    runDestroy ()
    {
        var s = this;
        if (s._d) return;
        s._d = 1;

        var g = slimUnsupported.createGuard();
        var run = g.run;
        var kill = (o) => o && run(o.destroy, o);
        var rm = (o) => o?.parentNode && run(o.parentNode.removeChild, o.parentNode, o);
        var ev = s.events;
        var c = s._c;
        var v = s._v;
        s._c = s._v = null;

        try
        {
            run(c);
            g.off(s.textures, TextureEvents.READY, s.texturesReady, s);
            kill(s.scene);

            if (ev)
            {
                run(ev.emit, ev, Events.DESTROY);
                run(ev.removeAllListeners, ev);
            }

            run(v);

            for (var m of [ s.cache, s.plugins, s.anims, s.textures, s.input, s.scale ])
            {
                if (m?.game && m.destroy) kill(m);
            }
            kill(s.registry);
            kill(s.renderer);

            if (s.removeCanvas && s.canvas)
            {
                run(CanvasPool.remove, CanvasPool, s.canvas);
                rm(s.canvas);
            }

            rm(s.domContainer);
            kill(s.loop);
        }
        finally
        {
            s.pendingDestroy = s.isRunning = false;
            s._d = 2;
        }

        g.rethrow();
    }

});

module.exports = Game;
