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

var PRUNED_METHODS = [
    'setActive',
    'setName',
    'setState',
    'setDataEnabled',
    'setData',
    'incData',
    'toggleData',
    'getData',
    'setInteractive',
    'disableInteractive',
    'removeInteractive',
    'toJSON',
    'getIndexList',
    'addToDisplayList',
    'addToUpdateList'
];

function unsupportedSlimGameObject (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] GameObjects.GameObject.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser GameObject data/interactive/toJSON/list methods.'
    );
}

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
        if (!this.scene || this.ignoreDestroy)
        {
            return;
        }

        if (fromScene === undefined) { fromScene = false; }

        if (this.preDestroy)
        {
            this.preDestroy.call(this);
        }

        this.emit(Events.DESTROY, this, fromScene);

        this.removeAllListeners();

        if (this.postPipelines)
        {
            this.resetPostPipeline(true);
        }

        this.removeFromDisplayList();
        this.removeFromUpdateList();

        if (this.input)
        {
            if (this.scene.sys && this.scene.sys.input)
            {
                this.scene.sys.input.clear(this);
            }

            this.input = undefined;
        }

        if (this.data)
        {
            this.data.destroy();

            this.data = undefined;
        }

        if (this.body)
        {
            this.body.destroy();

            this.body = undefined;
        }

        if (this.preFX)
        {
            this.preFX.destroy();

            this.preFX = undefined;
        }

        if (this.postFX)
        {
            this.postFX.destroy();

            this.postFX = undefined;
        }

        this.active = false;
        this.visible = false;

        this.scene = undefined;
        this.parentContainer = undefined;
    }

});

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (methodName)
    {
        GameObject.prototype[methodName] = function ()
        {
            unsupportedSlimGameObject(methodName);
        };
    })(PRUNED_METHODS[p]);
}

GameObject.RENDER_MASK = 15;

module.exports = GameObject;
