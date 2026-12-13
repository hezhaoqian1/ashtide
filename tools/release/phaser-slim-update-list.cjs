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

        scene.sys.events.once(SceneEvents.BOOT, this.boot, this);
        scene.sys.events.on(SceneEvents.START, this.start, this);
    },

    boot: function ()
    {
        if (this.systems && this.systems.events)
        {
            this.systems.events.once(SceneEvents.DESTROY, this.destroy, this);
        }
    },

    start: function ()
    {
        if (this.systems && this.systems.events)
        {
            this.systems.events.once(SceneEvents.SHUTDOWN, this.shutdown, this);
        }
    },

    add: function ()
    {
        throw new Error(
            '[Ashtide Phaser Slim] GameObjects.UpdateList.add is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser UpdateList preUpdate GameObjects.'
        );
    },

    remove: function ()
    {
        return this;
    },

    removeAll: function ()
    {
        return this;
    },

    update: function ()
    {
        return this._active;
    },

    sceneUpdate: function ()
    {
    },

    getActive: function ()
    {
        return this._active;
    },

    removeAllListeners: function ()
    {
        return this;
    },

    shutdown: function ()
    {
        this._toProcess = 0;
        this._pending = [];
        this._active = [];
        this._destroy = [];

        if (this.systems && this.systems.events)
        {
            this.systems.events.off(SceneEvents.SHUTDOWN, this.shutdown, this);
        }
    },

    destroy: function ()
    {
        this.shutdown();

        if (this.systems && this.systems.events)
        {
            this.systems.events.off(SceneEvents.BOOT, this.boot, this);
            this.systems.events.off(SceneEvents.START, this.start, this);
            this.systems.events.off(SceneEvents.DESTROY, this.destroy, this);
        }

        this.scene = null;
        this.systems = null;
    },

    length: {
        get: function () { return 0; }
    }

});

PluginCache.register('UpdateList', UpdateList, 'updateList');

module.exports = UpdateList;
