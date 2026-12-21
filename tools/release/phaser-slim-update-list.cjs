/**
 * Slim GameObjects.UpdateList plugin stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide only instantiates Graphics, Image, and Text GameObjects (none define `preUpdate`),
 * so `sys.updateList` remains permanently empty. Replacing `UpdateList` drops `structs/ProcessQueue.js`
 * plus `structs/events/*` and removes two idle per-frame Scene event listeners while preserving
 * `PluginCache` registration, lifecycle teardown, safe no-op removals, and fail-loud `add()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var SceneEvents = require('phaser/src/scene/events/index.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var UpdateList = new Class({

    initialize:

    function UpdateList (scene)
    {
        this.checkQueue = true;
        this.scene = scene;
        this.systems = scene.sys;
        this._pending = [];
        this._active = [];
        this._destroy = [];
        this._toProcess = 0;
        this._booted = this._started = this._destroying = this._destroyed = false;

        scene.sys.events.once(SceneEvents.BOOT, this.boot, this);
        scene.sys.events.on(SceneEvents.START, this.start, this);
    },

    boot ()
    {
        if (!this._destroyed && !this._destroying && !this._booted && this.systems && this.systems.events)
        {
            this.systems.events.once(SceneEvents.DESTROY, this.destroy, this);
            if (!this._destroyed && !this._destroying) { this._booted = true; }
        }
    },

    start ()
    {
        if (!this._destroyed && !this._destroying && !this._started && this.systems && this.systems.events)
        {
            this.systems.events.once(SceneEvents.SHUTDOWN, this.shutdown, this);
            if (!this._destroyed && !this._destroying) { this._started = true; }
        }
    },

    add: slimUnsupported.makePruned('GameObjects.UpdateList.add'),

    remove (_item) { return this; },

    removeAll () { return this; },

    update () { return this._active; },

    sceneUpdate (_time, _delta) {},

    getActive () { return this._active; },

    removeAllListeners (_event) { return this; },

    shutdown ()
    {
        this._started = false;
        this._toProcess = 0;
        this._pending = [];
        this._active = [];
        this._destroy = [];

        var ev = this.systems && this.systems.events;

        if (ev)
        {
            var g = slimUnsupported.createGuard();

            g.off(ev, SceneEvents.SHUTDOWN, this.shutdown, this);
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
                SceneEvents.BOOT, s.boot,
                SceneEvents.START, s.start,
                SceneEvents.DESTROY, s.destroy
            ], s);
        }
        finally
        {
            s._booted = s._started = false;
            s._destroyed = true;
            s._destroying = false;
            s.scene = s.systems = null;
        }

        g.rethrow();
    },

    length: {
        get () { return 0; }
    }

});

PluginCache.register('UpdateList', UpdateList, 'updateList');

module.exports = UpdateList;
