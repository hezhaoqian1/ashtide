/**
 * Slim GameObjects.GameObject for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide instantiates Graphics, Image, and Text GameObjects without Phaser's
 * DataManager, GameObject-level hit-area interactivity, JSON serialization, or
 * manual list/index helpers.
 *
 * Compared to stock Phaser 3.90 `gameobjects/GameObject.js` (~28 kB source), this:
 * 1. Drops `components/ToJSON` and `data/DataManager` dependencies completely, and
 *    uses `phaser/src/events/EventEmitter.js` cleanly for browser bundling.
 * 2. Preserves exact constructor fields, Scene event hooks, `queueDepthSort()`,
 *    `GameObject.RENDER_MASK = 15`, `addedToScene`, `removedFromScene`, `update`,
 *    `willRender`, null-safe `removeFromDisplayList` and `removeFromUpdateList`,
 *    `getDisplayList`, and idempotent stock `destroy(fromScene)` including
 *    `preDestroy.call(this)`.
 * 3. Fails loudly on all 15 pruned methods (`setActive`, `setName`, `setState`,
 *    `setDataEnabled`, `setData`, `incData`, `toggleData`, `getData`,
 *    `setInteractive`, `disableInteractive`, `removeInteractive`, `toJSON`,
 *    `getIndexList`, `addToDisplayList`, `addToUpdateList`).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/gameobjects/events/index.js');
var SceneEvents = require('phaser/src/scene/events/index.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var GameObject = new Class({

    Extends: EventEmitter,

    initialize:

    function GameObject (scene, type)
    {
        EventEmitter.call(this);

        this.scene = scene;
        this.displayList = null;
        this.type = type;
        this.state = 0;
        this.parentContainer = null;
        this.name = '';
        this.active = true;
        this.tabIndex = -1;
        this.data = null;
        this.renderFlags = 15;
        this.cameraFilter = 0;
        this.input = null;
        this.body = null;
        this.ignoreDestroy = false;
        this._destroying = false;

        this.on(Events.ADDED_TO_SCENE, this.addedToScene, this);
        this.on(Events.REMOVED_FROM_SCENE, this.removedFromScene, this);

        scene.sys.queueDepthSort();
    },

    addedToScene: function ()
    {
    },

    removedFromScene: function ()
    {
    },

    update: function ()
    {
    },

    willRender: function (camera)
    {
        var listWillRender = (this.displayList && this.displayList.active) ? this.displayList.willRender(camera) : true;

        return !(!listWillRender || GameObject.RENDER_MASK !== this.renderFlags || (this.cameraFilter !== 0 && (this.cameraFilter & camera.id)));
    },

    removeFromDisplayList: function ()
    {
        var displayList = this.displayList || (this.scene && this.scene.sys ? this.scene.sys.displayList : null);

        if (displayList && displayList.exists(this))
        {
            displayList.remove(this, true);

            displayList.queueDepthSort();

            this.displayList = null;

            this.emit(Events.REMOVED_FROM_SCENE, this, this.scene);

            if (displayList.events)
            {
                displayList.events.emit(SceneEvents.REMOVED_FROM_SCENE, this, this.scene);
            }
        }

        return this;
    },

    removeFromUpdateList: function ()
    {
        if (this.scene && this.scene.sys && this.scene.sys.updateList && this.preUpdate)
        {
            this.scene.sys.updateList.remove(this);
        }

        return this;
    },

    getDisplayList: function ()
    {
        var list = null;

        if (this.parentContainer)
        {
            list = this.parentContainer.list;
        }
        else if (this.displayList)
        {
            list = this.displayList.list;
        }

        return list;
    },

    destroy: function (fromScene)
    {
        if (this._destroying || !this.scene || this.ignoreDestroy)
        {
            return;
        }

        this._destroying = true;

        if (fromScene === undefined) { fromScene = false; }

        var hasErr = false;
        var firstErr;

        try
        {
            if (this.preDestroy)
            {
                try
                {
                    this.preDestroy.call(this);
                }
                catch (err)
                {
                    hasErr = true;
                    firstErr = err;
                }
            }

            try
            {
                this.emit(Events.DESTROY, this, fromScene);
            }
            catch (err)
            {
                if (!hasErr) { hasErr = true; firstErr = err; }
            }

            try
            {
                this.removeAllListeners();
            }
            catch (err)
            {
                if (!hasErr) { hasErr = true; firstErr = err; }
            }

            if (this.postPipelines)
            {
                try
                {
                    this.resetPostPipeline(true);
                }
                catch (err)
                {
                    if (!hasErr) { hasErr = true; firstErr = err; }
                }
            }

            try
            {
                this.removeFromDisplayList();
            }
            catch (err)
            {
                if (!hasErr) { hasErr = true; firstErr = err; }
            }

            try
            {
                this.removeFromUpdateList();
            }
            catch (err)
            {
                if (!hasErr) { hasErr = true; firstErr = err; }
            }

            if (this.input)
            {
                if (this.scene && this.scene.sys && this.scene.sys.input)
                {
                    try
                    {
                        this.scene.sys.input.clear(this);
                    }
                    catch (err)
                    {
                        if (!hasErr) { hasErr = true; firstErr = err; }
                    }
                }

                this.input = undefined;
            }

            var sub;

            if ((sub = this.data))
            {
                this.data = undefined;

                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }

            if ((sub = this.body))
            {
                this.body = undefined;

                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }

            if ((sub = this.preFX))
            {
                this.preFX = undefined;

                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }

            if ((sub = this.postFX))
            {
                this.postFX = undefined;

                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }
        }
        finally
        {
            this.active = false;
            this.visible = false;

            this.scene = undefined;
            this.parentContainer = undefined;
            this._destroying = false;
        }

        if (hasErr)
        {
            throw firstErr;
        }
    }

});

slimUnsupported.attachPruned(
    GameObject.prototype,
    'GameObjects.GameObject',
    'setActive setName setState setDataEnabled setData incData toggleData getData setInteractive disableInteractive removeInteractive toJSON getIndexList addToDisplayList addToUpdateList'
);

GameObject.RENDER_MASK = 15;

module.exports = GameObject;
