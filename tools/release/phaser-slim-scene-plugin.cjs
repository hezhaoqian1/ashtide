/**
 * Slim Scenes.ScenePlugin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide runs a single persistent `AshtideScene` and never invokes multi-scene switching or
 * transition APIs (`start`, `restart`, `launch`, `transition`, etc.). Preserves exact
 * `PluginCache` registration, Systems/SceneManager fields (`_target`, `_duration`), read-only
 * query helpers, and idempotent lifecycle teardown while failing loudly on pruned operations.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var Events = require('phaser/src/scene/events/index.js');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var ScenePlugin = new Class({

    initialize:

    function ScenePlugin (scene)
    {
        this.scene = scene;
        this.systems = scene.sys;
        this.settings = scene.sys.settings;
        this.key = scene.sys.settings.key;
        this.manager = scene.sys.game.scene;
        this.transitionProgress = 0;
        this._elapsed = 0;
        this._target = null;
        this._duration = 0;
        this._onUpdate = undefined;
        this._onUpdateScope = undefined;
        this._willSleep = false;
        this._willRemove = false;

        scene.sys.events.once(Events.BOOT, this.boot, this);
        scene.sys.events.on(Events.START, this.pluginStart, this);
    },

    boot: function ()
    {
        if (this.systems && this.systems.events)
        {
            this.systems.events.once(Events.DESTROY, this.destroy, this);
        }
    },

    pluginStart: function ()
    {
        this._target = null;

        if (this.systems && this.systems.events)
        {
            this.systems.events.once(Events.SHUTDOWN, this.shutdown, this);
        }
    },

    get: function (key)
    {
        return this.manager.getScene(key);
    },

    getStatus: function (key)
    {
        var scene = this.manager.getScene(key);

        if (scene)
        {
            return scene.sys.getStatus();
        }
    },

    getIndex: function (key)
    {
        if (key === undefined) { key = this.key; }

        return this.manager.getIndex(key);
    },

    isSleeping: function (key)
    {
        if (key === undefined) { key = this.key; }

        return this.manager.isSleeping(key);
    },

    isActive: function (key)
    {
        if (key === undefined) { key = this.key; }

        return this.manager.isActive(key);
    },

    isPaused: function (key)
    {
        if (key === undefined) { key = this.key; }

        return this.manager.isPaused(key);
    },

    isVisible: function (key)
    {
        if (key === undefined) { key = this.key; }

        return this.manager.isVisible(key);
    },

    shutdown: function ()
    {
        if (this.systems && this.systems.events)
        {
            var eventEmitter = this.systems.events;
            eventEmitter.off(Events.SHUTDOWN, this.shutdown, this);
            eventEmitter.off(Events.TRANSITION_OUT);
        }
    },

    destroy: function ()
    {
        this.shutdown();

        if (this.systems && this.systems.events)
        {
            this.systems.events.off(Events.BOOT, this.boot, this);
            this.systems.events.off(Events.START, this.pluginStart, this);
            this.systems.events.off(Events.DESTROY, this.destroy, this);
        }

        this.scene = null;
        this.systems = null;
        this.settings = null;
        this.manager = null;
    }

});

slimUnsupported.attachPruned(
    ScenePlugin.prototype,
    'Scenes.ScenePlugin',
    'start restart transition add launch run pause resume sleep wake switch stop setActive setVisible remove moveAbove moveBelow moveUp moveDown bringToTop sendToBack swapPosition'
);

PluginCache.register('ScenePlugin', ScenePlugin, 'scenePlugin');

module.exports = ScenePlugin;
