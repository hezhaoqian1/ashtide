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

function noop () {}

var GameObject = new Class({

    Extends: EventEmitter,

    initialize:

    function GameObject (scene, type)
    {
        var s = this;

        EventEmitter.call(s);

        s.scene = scene;
        s.type = type;
        s.displayList = s.parentContainer = s.data = s.input = s.body = null;
        s.state = s.cameraFilter = 0;
        s.name = '';
        s.active = true;
        s.tabIndex = -1;
        s.renderFlags = 15;
        s.ignoreDestroy = s._destroying = false;

        s.on(Events.ADDED_TO_SCENE, s.addedToScene, s);
        s.on(Events.REMOVED_FROM_SCENE, s.removedFromScene, s);

        scene.sys.queueDepthSort();
    },

    addedToScene: noop,

    removedFromScene: noop,

    update: noop,

    willRender (camera)
    {
        var listWillRender = (this.displayList && this.displayList.active) ? this.displayList.willRender(camera) : true;

        return !(!listWillRender || GameObject.RENDER_MASK !== this.renderFlags || (this.cameraFilter !== 0 && (this.cameraFilter & camera.id)));
    },

    removeFromDisplayList ()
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

    removeFromUpdateList ()
    {
        if (this.scene && this.scene.sys && this.scene.sys.updateList && this.preUpdate)
        {
            this.scene.sys.updateList.remove(this);
        }

        return this;
    },

    getDisplayList ()
    {
        return this.parentContainer ? this.parentContainer.list : (this.displayList ? this.displayList.list : null);
    },

    destroy (fromScene)
    {
        if (fromScene === undefined) { fromScene = false; }

        var s = this;

        if (s._destroying || !s.scene || s.ignoreDestroy)
        {
            return;
        }

        s._destroying = true;

        var hasErr = false;
        var firstErr;

        try
        {
            if (s.preDestroy)
            {
                try { s.preDestroy.call(s); }
                catch (err) { hasErr = true; firstErr = err; }
            }

            try { s.emit(Events.DESTROY, s, fromScene); }
            catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }

            try { s.removeAllListeners(); }
            catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }

            if (s.postPipelines)
            {
                try { s.resetPostPipeline(true); }
                catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }

            try { s.removeFromDisplayList(); }
            catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }

            try { s.removeFromUpdateList(); }
            catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }

            if (s.input)
            {
                if (s.scene && s.scene.sys && s.scene.sys.input)
                {
                    try { s.scene.sys.input.clear(s); }
                    catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
                }

                s.input = undefined;
            }

            var sub;

            if ((sub = s.data))
            {
                s.data = undefined;
                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }

            if ((sub = s.body))
            {
                s.body = undefined;
                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }

            if ((sub = s.preFX))
            {
                s.preFX = undefined;
                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }

            if ((sub = s.postFX))
            {
                s.postFX = undefined;
                try { sub.destroy(); } catch (err) { if (!hasErr) { hasErr = true; firstErr = err; } }
            }
        }
        finally
        {
            s.active = s.visible = s._destroying = false;
            s.scene = s.parentContainer = undefined;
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
