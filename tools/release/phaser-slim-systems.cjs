/**
 * Slim Scenes.Systems for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live fields, settings parsing, plugin injection, status/query helpers,
 * and zero-GC `step()`/`render()` hot paths while compacting code and fixing real upstream
 * Phaser 3.90 bugs:
 * 1. Stock `destroy()` (`scene/Systems.js:814`) has a literal `'camera'` typo instead of
 *    `'cameras'`, leaving `this.cameras` strongly retained, AND never nulls `renderer`,
 *    `canvas`, `context`, `scale`, `input`, or resets `sceneUpdate = NOOP`.
 * 2. Stock `destroy()` crashes with `TypeError` on repeat calls (`this.events` is `null`),
 *    and aborts listener cleanup & reference nulling if a `DESTROY` listener throws.
 * 3. Slim guards `_destroying || _destroyed` in `shutdown()`/`destroy()`, isolates event
 *    emission & cleanup via `slimUnsupported.createGuard()` + `try/finally`, and nulls ALL
 *    retained references (including `cameras`, `renderer`, `canvas`, `context`, `scale`,
 *    `input`) plus resets `sceneUpdate = NOOP` in `finally`.
 * 4. Inlines stock `Settings.create` + `InjectionMap` + `GetScenePlugins` semantics to avoid
 *    pulling 5 extra exclusive CJS module wrappers (`Settings`, `InjectionMap`, `Merge`,
 *    `Clone`, `GetScenePlugins`) into `phaser-engine`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/scene/const.js');
var DefaultPlugins = require('phaser/src/plugins/DefaultPlugins.js');
var Events = require('phaser/src/scene/events/index.js');
var GetPhysicsPlugins = require('phaser/src/scene/GetPhysicsPlugins.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var hasOwn = Object.hasOwn;
var INJECTION_MAP = {
    scenePlugin: 'scene',
    displayList: 'children',
    arcadePhysics: 'physics',
    impactPhysics: 'impact',
    matterPhysics: 'matter'
};
for (var k of 'game renderer anims cache plugins registry scale sound textures events cameras add make lights data input load time tweens'.split(' '))
{
    INJECTION_MAP[k] = k;
}

var DESTROY_PROPS = 'scene game renderer canvas context anims cache plugins registry scale sound textures add cameras displayList events make scenePlugin updateList input'.split(' ');

var UNSET = {};

function createSettings (config)
{
    var c = typeof config === 'string' ? { key: config } : (config || {});
    var get = (key, def) => hasOwn(c, key) ? c[key] : def;
    var map = get('map', UNSET);

    if (map === UNSET)
    {
        map = { ...INJECTION_MAP };
        var mapAdd = get('mapAdd', null);

        if (mapAdd) for (var key in mapAdd) if (!hasOwn(map, key)) map[key] = mapAdd[key];
    }

    return {
        status: CONST.PENDING,
        key: get('key', ''),
        active: get('active', false),
        visible: get('visible', true),
        isBooted: false,
        isTransition: false,
        transitionFrom: null,
        transitionDuration: 0,
        transitionAllowInput: true,
        data: {},
        pack: get('pack', false),
        cameras: get('cameras', null),
        map,
        physics: get('physics', {}),
        loader: get('loader', {}),
        plugins: get('plugins', false),
        input: get('input', {})
    };
}

function pauseOrSleep (sys, isSleep, data)
{
    var set = sys.settings;
    var st = set.status;

    if (st !== CONST.CREATING && st !== CONST.RUNNING)
    {
        console.warn('Cannot ' + (isSleep ? 'sleep' : 'pause') + ' non-running Scene', set.key);
    }
    else if (isSleep || set.active)
    {
        set.status = isSleep ? CONST.SLEEPING : CONST.PAUSED;
        set.active = false;
        if (isSleep) set.visible = false;
        sys.events.emit(isSleep ? Events.SLEEP : Events.PAUSE, sys, data);
    }

    return sys;
}

var Systems = new Class({

    initialize:

    function Systems (scene, config)
    {
        this.scene = scene;
        this.config = config;
        this.settings = createSettings(config);
        this.sceneUpdate = NOOP;
        this._destroying = this._destroyed = false;
    },

    init (game)
    {
        var s = this;
        var plugins = game.plugins;
        var sp = s.settings.plugins;

        s.settings.status = CONST.INIT;
        s.sceneUpdate = NOOP;
        s.game = game;
        s.renderer = game.renderer;
        s.canvas = game.canvas;
        s.context = game.context;
        s.plugins = plugins;

        plugins.addToScene(s, DefaultPlugins.Global, [
            DefaultPlugins.CoreScene,
            Array.isArray(sp) ? sp : (plugins.getDefaultScenePlugins() || []),
            GetPhysicsPlugins(s)
        ]);

        s.events.emit(Events.BOOT, s);
        s.settings.isBooted = true;
    },

    step (time, delta)
    {
        var ev = this.events;

        ev.emit(Events.PRE_UPDATE, time, delta);
        ev.emit(Events.UPDATE, time, delta);
        this.sceneUpdate.call(this.scene, time, delta);
        ev.emit(Events.POST_UPDATE, time, delta);
    },

    render (renderer)
    {
        var dl = this.displayList;
        var ev = this.events;

        dl.depthSort();
        ev.emit(Events.PRE_RENDER, renderer);
        this.cameras.render(renderer, dl);
        ev.emit(Events.RENDER, renderer);
    },

    queueDepthSort () { this.displayList.queueDepthSort(); },
    depthSort () { this.displayList.depthSort(); },
    pause (data) { return pauseOrSleep(this, false, data); },
    sleep (data) { return pauseOrSleep(this, true, data); },

    resume (data)
    {
        var set = this.settings;

        if (!set.active)
        {
            set.status = CONST.RUNNING;
            set.active = true;
            this.events.emit(Events.RESUME, this, data);
        }

        return this;
    },

    wake (data)
    {
        var ev = this.events;
        var set = this.settings;

        set.status = CONST.RUNNING;
        set.active = set.visible = true;
        ev.emit(Events.WAKE, this, data);

        if (set.isTransition) ev.emit(Events.TRANSITION_WAKE, set.transitionFrom, set.transitionDuration);

        return this;
    },

    getData () { return this.settings.data; },
    getStatus () { return this.settings.status; },
    canInput () { var st = this.settings.status; return st > CONST.PENDING && st <= CONST.RUNNING; },
    isSleeping () { return this.settings.status === CONST.SLEEPING; },
    isActive () { return this.settings.status === CONST.RUNNING; },
    isPaused () { return this.settings.status === CONST.PAUSED; },
    isTransitioning () { return this.settings.isTransition || this.scenePlugin._target !== null; },
    isTransitionOut () { return this.scenePlugin._target !== null && this.scenePlugin._duration > 0; },
    isTransitionIn () { return this.settings.isTransition; },
    isVisible () { return this.settings.visible; },
    setVisible (value) { this.settings.visible = value; return this; },
    setActive (value, data) { return value ? this.resume(data) : this.pause(data); },

    start (data)
    {
        var ev = this.events;
        var set = this.settings;

        if (data) set.data = data;

        set.status = CONST.START;
        set.active = set.visible = true;
        ev.emit(Events.START, this);
        ev.emit(Events.READY, this, data);
    },

    shutdown (data)
    {
        var s = this;

        if (s._destroyed || s._destroying) return;

        var ev = s.events;
        var set = s.settings;
        var g = slimUnsupported.createGuard();

        if (ev)
        {
            for (var evName of [ Events.TRANSITION_INIT, Events.TRANSITION_START, Events.TRANSITION_COMPLETE, Events.TRANSITION_OUT ])
            {
                g.off(ev, evName);
            }
        }

        set.status = CONST.SHUTDOWN;
        set.active = set.visible = false;

        if (ev) g.run(ev.emit, ev, Events.SHUTDOWN, s, data);

        g.rethrow();
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed || s._destroying) return;

        s._destroying = true;

        var ev = s.events;
        var set = s.settings;
        var g = slimUnsupported.createGuard();

        try
        {
            set.status = CONST.DESTROYED;
            set.active = set.visible = false;

            if (ev)
            {
                g.run(ev.emit, ev, Events.DESTROY, s);
                g.run(ev.removeAllListeners, ev);
            }
        }
        finally
        {
            s._destroyed = true;
            s._destroying = false;
            s.sceneUpdate = NOOP;

            for (var p of DESTROY_PROPS) s[p] = null;
        }

        g.rethrow();
    }

});

module.exports = Systems;
