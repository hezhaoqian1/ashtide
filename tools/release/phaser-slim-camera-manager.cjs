/**
 * Slim Cameras.Scene2D.CameraManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide runs a single main Scene camera without JSON camera deserialization (`fromJSON`),
 * multi-camera pointer hit-testing (`getCamerasBelowPointer`), or dynamic camera swaps.
 *
 * Compared to stock Phaser 3.90 `cameras/2d/CameraManager.js` (~7.8 kB unminified), this:
 * 1. Drops `fromJSON`, `addExisting`, `getCamera`, `getCamerasBelowPointer`, `remove`,
 *    `resetAll`, and unused `GetFastValue`/`RectangleContains` requires.
 * 2. Eliminates per-frame closure allocation in `getVisibleChildren()` and preserves exact
 *    `boot`, `start`, `add`, `getNextID`, `getTotal`, `render`, `update`, `onResize`,
 *    `resize`, `shutdown`, and idempotent `destroy()` contracts.
 * 3. Fails loudly if pruned multi-camera/JSON camera APIs are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Camera = require('./phaser-slim-camera.cjs');
var Class = require('phaser/src/utils/Class.js');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var ScaleEvents = require('phaser/src/scale/events/index.js');
var SceneEvents = require('phaser/src/scene/events/index.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var CameraManager = new Class({

    initialize:

    function CameraManager (scene)
    {
        this.scene = scene;
        this.systems = scene.sys;
        this.roundPixels = scene.sys.game.config.roundPixels;
        this.cameras = [];
        this.main = undefined;
        this.default = undefined;

        scene.sys.events.once(SceneEvents.BOOT, this.boot, this);
        scene.sys.events.on(SceneEvents.START, this.start, this);
    },

    boot: function ()
    {
        if (!this.systems)
        {
            return;
        }

        var sys = this.systems;

        if (sys.settings.cameras)
        {
            this.fromJSON(sys.settings.cameras);
        }
        else
        {
            this.add();
        }

        this.main = this.cameras[0];

        this.default = new Camera(0, 0, sys.scale.width, sys.scale.height).setScene(this.scene);

        sys.game.scale.on(ScaleEvents.RESIZE, this.onResize, this);
        sys.events.once(SceneEvents.DESTROY, this.destroy, this);
    },

    start: function ()
    {
        if (!this.systems)
        {
            return;
        }

        if (!this.main)
        {
            var sys = this.systems;

            if (sys.settings.cameras)
            {
                this.fromJSON(sys.settings.cameras);
            }
            else
            {
                this.add();
            }

            this.main = this.cameras[0];
        }

        var eventEmitter = this.systems.events;

        eventEmitter.on(SceneEvents.UPDATE, this.update, this);
        eventEmitter.once(SceneEvents.SHUTDOWN, this.shutdown, this);
    },

    add: function (x, y, width, height, makeMain, name)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }
        if (width === undefined) { width = this.scene.sys.scale.width; }
        if (height === undefined) { height = this.scene.sys.scale.height; }
        if (makeMain === undefined) { makeMain = false; }
        if (name === undefined) { name = ''; }

        var camera = new Camera(x, y, width, height);

        camera.setName(name);
        camera.setScene(this.scene);
        camera.setRoundPixels(this.roundPixels);

        camera.id = this.getNextID();

        this.cameras.push(camera);

        if (makeMain)
        {
            this.main = camera;
        }

        return camera;
    },

    getNextID: function ()
    {
        var cameras = this.cameras;
        var testID = 1;

        for (var t = 0; t < 32; t++)
        {
            var found = false;

            for (var i = 0; i < cameras.length; i++)
            {
                var camera = cameras[i];

                if (camera && camera.id === testID)
                {
                    found = true;
                    break;
                }
            }

            if (found)
            {
                testID = testID << 1;
            }
            else
            {
                return testID;
            }
        }

        return 0;
    },

    getTotal: function (isVisible)
    {
        if (isVisible === undefined) { isVisible = false; }

        var total = 0;
        var cameras = this.cameras;

        for (var i = 0; i < cameras.length; i++)
        {
            if (!isVisible || cameras[i].visible)
            {
                total++;
            }
        }

        return total;
    },

    render: function (renderer, displayList)
    {
        var scene = this.scene;
        var cameras = this.cameras;

        for (var i = 0; i < cameras.length; i++)
        {
            var camera = cameras[i];

            if (camera.visible && camera.alpha > 0)
            {
                camera.preRender();

                var visibleChildren = this.getVisibleChildren(displayList.getChildren(), camera);

                renderer.render(scene, visibleChildren, camera);
            }
        }
    },

    getVisibleChildren: function (children, camera)
    {
        var out = [];

        for (var i = 0; i < children.length; i++)
        {
            var child = children[i];

            if (child.willRender(camera))
            {
                out.push(child);
            }
        }

        return out;
    },

    update: function (time, delta)
    {
        for (var i = 0; i < this.cameras.length; i++)
        {
            this.cameras[i].update(time, delta);
        }
    },

    onResize: function (gameSize, baseSize, displaySize, previousWidth, previousHeight)
    {
        for (var i = 0; i < this.cameras.length; i++)
        {
            var cam = this.cameras[i];

            if (cam._x === 0 && cam._y === 0 && cam._width === previousWidth && cam._height === previousHeight)
            {
                cam.setSize(baseSize.width, baseSize.height);
            }
        }
    },

    resize: function (width, height)
    {
        for (var i = 0; i < this.cameras.length; i++)
        {
            this.cameras[i].setSize(width, height);
        }
    },

    shutdown: function ()
    {
        this.main = undefined;

        var cameras = this.cameras;
        this.cameras = [];

        if (this.systems && this.systems.events)
        {
            this.systems.events.off(SceneEvents.UPDATE, this.update, this);
            this.systems.events.off(SceneEvents.SHUTDOWN, this.shutdown, this);
        }

        var hasErr = false;
        var firstErr;

        for (var i = 0; i < cameras.length; i++)
        {
            if (cameras[i])
            {
                try
                {
                    cameras[i].destroy();
                }
                catch (err)
                {
                    if (!hasErr)
                    {
                        hasErr = true;
                        firstErr = err;
                    }
                }
            }
        }

        if (hasErr)
        {
            throw firstErr;
        }
    },

    destroy: function ()
    {
        var sys = this.systems;

        if (!sys)
        {
            return;
        }

        var defaultCam = this.default;

        this.scene = null;
        this.systems = null;
        this.default = null;

        var hasErr = false;
        var firstErr;
        var capture = function (err)
        {
            if (!hasErr)
            {
                hasErr = true;
                firstErr = err;
            }
        };

        if (sys.events)
        {
            try
            {
                sys.events.off(SceneEvents.BOOT, this.boot, this);
                sys.events.off(SceneEvents.START, this.start, this);
                sys.events.off(SceneEvents.UPDATE, this.update, this);
                sys.events.off(SceneEvents.SHUTDOWN, this.shutdown, this);
                sys.events.off(SceneEvents.DESTROY, this.destroy, this);
            }
            catch (err)
            {
                capture(err);
            }
        }

        if (sys.game && sys.game.scale)
        {
            try
            {
                sys.game.scale.off(ScaleEvents.RESIZE, this.onResize, this);
            }
            catch (err)
            {
                capture(err);
            }
        }

        try
        {
            this.shutdown();
        }
        catch (err)
        {
            capture(err);
        }

        if (defaultCam)
        {
            try
            {
                defaultCam.destroy();
            }
            catch (err)
            {
                capture(err);
            }
        }

        if (hasErr)
        {
            throw firstErr;
        }
    }

});

slimUnsupported.attachPruned(
    CameraManager.prototype,
    'Cameras.Scene2D.CameraManager',
    'addExisting fromJSON getCamera getCamerasBelowPointer remove resetAll'
);

PluginCache.register('CameraManager', CameraManager, 'cameras');

module.exports = CameraManager;
