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

function isDead (cm)
{
    return cm._destroyed || cm._destroying;
}

function isTearingDown (cm)
{
    return isDead(cm) || cm._shuttingDown;
}

function destroyCams (cams, g)
{
    if (cams) for (var cam of cams) if (cam) g.run(cam.destroy, cam);
}

function offRun (cm, ev, g)
{
    g.off(ev, [ SceneEvents.UPDATE, cm.update, SceneEvents.SHUTDOWN, cm.shutdown ], cm);
}

function initMain (cm, sys)
{
    if (sys.settings.cameras)
    {
        cm.fromJSON(sys.settings.cameras);
    }
    else
    {
        cm.add();
    }

    cm.main = cm.cameras[0];
}

var CameraManager = new Class({

    initialize:

    function CameraManager (scene)
    {
        var s = this;
        var sys = scene.sys;

        s.scene = scene;
        s.systems = sys;
        s.roundPixels = sys.game.config.roundPixels;
        s.cameras = [];
        s.main = s.default = undefined;
        s._booted = s._booting = s._started = s._starting = s._shuttingDown = s._destroying = s._destroyed = false;
        s._shutdownCount = 0;

        sys.events.once(SceneEvents.BOOT, s.boot, s);
        sys.events.on(SceneEvents.START, s.start, s);
    },

    boot ()
    {
        var s = this;

        if (s._booted || s._booting || isTearingDown(s) || !s.systems)
        {
            return;
        }

        s._booting = true;

        var sys = s.systems;
        var scale = sys.game && sys.game.scale;
        var defaultCam;
        var g;

        function rollback ()
        {
            var rg = slimUnsupported.createGuard();
            var cameras = s.cameras ? s.cameras.slice() : [];
            var def = defaultCam || s.default;

            defaultCam = undefined;

            rg.off(scale, ScaleEvents.RESIZE, s.onResize, s);
            rg.off(sys && sys.events, SceneEvents.DESTROY, s.destroy, s);

            destroyCams(cameras, rg);

            if (def) rg.run(def.destroy, def);

            s._booted = false;
            s.cameras = [];
            s.main = undefined;
            s.default = isDead(s) ? null : undefined;

            return rg;
        }

        try
        {
            initMain(s, sys);

            if (!isTearingDown(s))
            {
                defaultCam = new Camera(0, 0, sys.scale.width, sys.scale.height);
                defaultCam.setScene(s.scene);
            }

            if (!isTearingDown(s))
            {
                s.default = defaultCam;
                defaultCam = undefined;
                scale.on(ScaleEvents.RESIZE, s.onResize, s);
            }

            if (!isTearingDown(s))
            {
                sys.events.once(SceneEvents.DESTROY, s.destroy, s);
            }

            if (isTearingDown(s)) g = rollback();
            else s._booted = true;
        }
        catch (err)
        {
            rollback();
            throw err;
        }
        finally
        {
            s._booting = false;
        }

        if (g) g.rethrow();
    },

    start ()
    {
        var s = this;

        if (isTearingDown(s) || !s.systems || !s.systems.events || s._started || s._starting)
        {
            return;
        }

        s._starting = true;

        var sys = s.systems;
        var eventEmitter = sys.events;
        var shutdownEpoch = s._shutdownCount;
        var createdMain = !s.main;
        var g;

        function rollback ()
        {
            var rg = slimUnsupported.createGuard();

            s._started = false;

            offRun(s, eventEmitter, rg);

            if (createdMain && !isDead(s) && s._shutdownCount === shutdownEpoch)
            {
                var cameras = s.cameras ? s.cameras.slice() : [];

                s.main = undefined;
                s.cameras = [];

                destroyCams(cameras, rg);
            }

            return rg;
        }

        function aborted ()
        {
            return isTearingDown(s) || !s.systems || s._shutdownCount !== shutdownEpoch;
        }

        try
        {
            if (createdMain) initMain(s, sys);
            if (!aborted()) eventEmitter.on(SceneEvents.UPDATE, s.update, s);
            if (!aborted()) eventEmitter.once(SceneEvents.SHUTDOWN, s.shutdown, s);

            if (aborted()) g = rollback();
            else s._started = true;
        }
        catch (err)
        {
            rollback();
            throw err;
        }
        finally
        {
            s._starting = false;
        }

        if (g) g.rethrow();
    },

    add (x, y, width, height, makeMain, name)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }
        if (makeMain === undefined) { makeMain = false; }
        if (name === undefined) { name = ''; }

        if (isTearingDown(this) || !this.scene || !this.systems)
        {
            return null;
        }

        var scale = this.scene.sys.scale;
        if (width === undefined) { width = scale.width; }
        if (height === undefined) { height = scale.height; }

        var shutdownEpoch = this._shutdownCount;
        var camera = new Camera(x, y, width, height);

        try
        {
            camera.setName(name);
            camera.setScene(this.scene);
            camera.setRoundPixels(this.roundPixels);
        }
        catch (err)
        {
            slimUnsupported.createGuard().run(camera.destroy, camera);
            throw err;
        }

        if (isTearingDown(this) || this._shutdownCount !== shutdownEpoch)
        {
            camera.destroy();

            return null;
        }

        camera.id = this.getNextID();

        this.cameras.push(camera);

        if (makeMain)
        {
            this.main = camera;
        }

        return camera;
    },

    getNextID ()
    {
        var cameras = this.cameras;
        var testID = 1;

        for (var t = 0; t < 32; t++, testID <<= 1)
        {
            if (!cameras.some((c) => c && c.id === testID)) return testID;
        }

        return 0;
    },

    getTotal (isVisible)
    {
        if (isVisible === undefined) { isVisible = false; }

        var total = 0;

        for (var cam of this.cameras)
        {
            if (!isVisible || cam.visible) total++;
        }

        return total;
    },

    render (renderer, displayList)
    {
        if (isTearingDown(this)) return;

        var scene = this.scene;
        var cameras = this.cameras;

        for (var i = 0; i < cameras.length; i++)
        {
            var camera = cameras[i];

            if (camera.visible && camera.alpha > 0)
            {
                camera.preRender();
                renderer.render(scene, this.getVisibleChildren(displayList.getChildren(), camera), camera);
            }
        }
    },

    getVisibleChildren (children, camera)
    {
        var out = [];

        for (var i = 0; i < children.length; i++)
        {
            var child = children[i];

            if (child.willRender(camera)) out.push(child);
        }

        return out;
    },

    update (time, delta)
    {
        if (isTearingDown(this)) return;

        var cameras = this.cameras;
        for (var i = 0; i < cameras.length; i++) cameras[i].update(time, delta);
    },

    onResize (gameSize, baseSize, displaySize, previousWidth, previousHeight)
    {
        if (isTearingDown(this)) return;

        for (var cam of this.cameras)
        {
            if (cam._x === 0 && cam._y === 0 && cam._width === previousWidth && cam._height === previousHeight)
            {
                cam.setSize(baseSize.width, baseSize.height);
            }
        }
    },

    resize (width, height)
    {
        if (isTearingDown(this)) return;

        for (var cam of this.cameras) cam.setSize(width, height);
    },

    shutdown ()
    {
        var s = this;

        if (s._shuttingDown || s._destroyed) return;

        s._shuttingDown = true;
        s._shutdownCount++;
        s._started = false;

        var sys = s.systems;
        var cameras = s.cameras ? s.cameras.slice() : [];
        var g = slimUnsupported.createGuard();

        s.main = undefined;

        try
        {
            destroyCams(cameras, g);
        }
        finally
        {
            s._shuttingDown = false;
            s._started = false;
            s.main = undefined;
            s.cameras = [];

            offRun(s, sys && sys.events, g);
        }

        g.rethrow();
    },

    destroy ()
    {
        var s = this;

        if (isDead(s)) return;

        s._destroying = true;

        var sys = s.systems;
        var defaultCam = s.default;
        var g = slimUnsupported.createGuard();

        try
        {
            g.run(s.shutdown, s);

            if (defaultCam) g.run(defaultCam.destroy, defaultCam);
        }
        finally
        {
            s._destroyed = true;
            s._destroying = s._booted = s._started = false;

            var ev = sys && sys.events;
            offRun(s, ev, g);
            g.off(ev, [
                SceneEvents.BOOT, s.boot,
                SceneEvents.START, s.start,
                SceneEvents.DESTROY, s.destroy
            ], s);

            g.off(sys && sys.game && sys.game.scale, ScaleEvents.RESIZE, s.onResize, s);

            s.main = undefined;
            s.cameras = [];
            s.scene = s.systems = s.default = null;
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    CameraManager.prototype,
    'Cameras.Scene2D.CameraManager',
    'addExisting fromJSON getCamera getCamerasBelowPointer remove resetAll'
);

PluginCache.register('CameraManager', CameraManager, 'cameras');

module.exports = CameraManager;
