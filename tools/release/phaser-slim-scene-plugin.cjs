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
        var s = this;

        s.scene = scene;
        s.systems = scene.sys;
        s.settings = scene.sys.settings;
        s.key = scene.sys.settings.key;
        s.manager = scene.sys.game.scene;
        s.transitionProgress = s._elapsed = s._duration = 0;
        s._target = null;
        s._onUpdate = s._onUpdateScope = undefined;
        s._willSleep = s._willRemove = s._booted = s._started = s._destroying = s._destroyed = false;

        scene.sys.events.once(Events.BOOT, s.boot, s);
        scene.sys.events.on(Events.START, s.pluginStart, s);
    },

    boot ()
    {
        if (!this._destroyed && !this._destroying && !this._booted && this.systems && this.systems.events)
        {
            this.systems.events.once(Events.DESTROY, this.destroy, this);
            if (!this._destroyed && !this._destroying) { this._booted = true; }
        }
    },

    pluginStart ()
    {
        if (this._destroyed || this._destroying || this._started)
        {
            return;
        }

        this._target = null;

        if (this.systems && this.systems.events)
        {
            this.systems.events.once(Events.SHUTDOWN, this.shutdown, this);
            if (!this._destroyed && !this._destroying) { this._started = true; }
        }
    },

    get (key)
    {
        return this.manager.getScene(key);
    },

    getStatus (key)
    {
        var scene = this.manager.getScene(key);

        if (scene)
        {
            return scene.sys.getStatus();
        }
    },

    shutdown ()
    {
        this._started = false;
        var ev = this.systems && this.systems.events;

        if (ev)
        {
            var g = slimUnsupported.createGuard();

            g.off(ev, Events.SHUTDOWN, this.shutdown, this);
            if (typeof ev.off === 'function')
            {
                g.run(ev.off, ev, Events.TRANSITION_OUT);
            }

            g.rethrow();
        }
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed || s._destroying)
        {
            return;
        }

        s._destroying = true;

        var ev = s.systems && s.systems.events;
        var g = slimUnsupported.createGuard();

        try
        {
            g.run(s.shutdown, s);
            g.off(ev, [
                Events.BOOT, s.boot,
                Events.START, s.pluginStart,
                Events.DESTROY, s.destroy
            ], s);
        }
        finally
        {
            s._booted = s._started = false;
            s._destroyed = true;
            s._destroying = false;
            s.scene = s.systems = s.settings = s.manager = null;
        }

        g.rethrow();
    }

});

for (let m of 'getIndex isSleeping isActive isPaused isVisible'.split(' '))
{
    ScenePlugin.prototype[m] = function (key)
    {
        if (key === undefined) { key = this.key; }

        return this.manager[m](key);
    };
}

slimUnsupported.attachPruned(
    ScenePlugin.prototype,
    'Scenes.ScenePlugin',
    'start restart transition add launch run pause resume sleep wake switch stop setActive setVisible remove moveAbove moveBelow moveUp moveDown bringToTop sendToBack swapPosition'
);

PluginCache.register('ScenePlugin', ScenePlugin, 'scenePlugin');

module.exports = ScenePlugin;
