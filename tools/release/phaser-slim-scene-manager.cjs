/**
 * Slim Scenes.SceneManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide boots and runs a single persistent `AshtideScene` without Phaser's Loader,
 * Scene transitions, or multi-scene stacking/switching/sleep/dump queues.
 *
 * Compared to stock Phaser 3.90 `scene/SceneManager.js` (~16.4 kB unminified), this:
 * 1. Drops `loader/events/index.js`, Loader payload/preload hooks, Scene transitions, and
 *    17 unused multi-scene management/ordering/dump methods.
 * 2. Preserves exact `bootQueue` (incl. `systemScene` & `GameEvents.SYSTEM_READY`),
 *    `processQueue`, `add`, `bootScene`, `create`, `update`, `render`, `start`, query
 *    helpers (`getScenes`, `getScene`, `getKey`, `getAt`, `getIndex`, `isActive`,
 *    `isPaused`, `isVisible`, `isSleeping`), and idempotent `destroy()`.
 * 3. Fails loudly if pruned multi-scene switching/ordering/pause/sleep/dump APIs are called.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/scene/const.js');
var Events = require('phaser/src/scene/events/index.js');
var GameEvents = require('phaser/src/core/events/index.js');
var GetValue = require('phaser/src/utils/object/GetValue.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var Scene = require('phaser/src/scene/Scene.js');
var Systems = require('phaser/src/scene/Systems.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');
var hasOwn = Object.hasOwn;

function isDead (mgr)
{
    return !mgr.game || mgr._destroying || mgr._destroyed;
}

function createSceneFromConfig (mgr, key, sceneConfig)
{
    if (sceneConfig instanceof Scene)
    {
        return mgr.createSceneFromInstance(key, sceneConfig);
    }

    if (sceneConfig !== null && typeof sceneConfig === 'object')
    {
        return mgr.createSceneFromObject(key, sceneConfig);
    }

    if (typeof sceneConfig === 'function')
    {
        return mgr.createSceneFromFunction(key, sceneConfig);
    }

    return null;
}

function destroyUnattachedScene (scene)
{
    if (scene && scene.sys && (!scene.sys.settings || scene.sys.settings.status !== CONST.DESTROYED) && typeof scene.sys.destroy === 'function')
    {
        scene.sys.destroy();
    }
}

var SceneManager = new Class({

    initialize:

    function SceneManager (game, sceneConfig)
    {
        var s = this;

        s.game = game;
        s.keys = Object.create(null);
        s.scenes = [];
        s._pending = [];
        s._start = [];
        s._queue = [];
        s._data = Object.create(null);
        s.isProcessing = s._flushingPending = s.isBooted = s._destroying = s._destroyed = false;
        s.customViewports = 0;
        s.systemScene = undefined;

        if (sceneConfig)
        {
            if (!Array.isArray(sceneConfig))
            {
                sceneConfig = [ sceneConfig ];
            }

            for (var i = 0; i < sceneConfig.length; i++)
            {
                s._pending.push({
                    key: 'default',
                    scene: sceneConfig[i],
                    autoStart: (i === 0),
                    data: {}
                });
            }
        }

        game.events.once(GameEvents.READY, s.bootQueue, s);
    },

    bootQueue ()
    {
        var s = this;

        if (s.isBooted || isDead(s))
        {
            return;
        }

        var systemScene = s.createSceneFromInstance('__SYSTEM', new Scene());

        if (!s.game)
        {
            destroyUnattachedScene(systemScene);
            return;
        }

        s.systemScene = systemScene;

        s.game.events.emit(GameEvents.SYSTEM_READY, s.systemScene, s);

        if (!s.game)
        {
            return;
        }

        for (var i = 0; i < s._pending.length; i++)
        {
            if (!s.game)
            {
                return;
            }

            var entry = s._pending[i];
            var newScene = createSceneFromConfig(s, entry.key, entry.scene);

            if (!s.game)
            {
                destroyUnattachedScene(newScene);
                return;
            }

            if (!newScene)
            {
                continue;
            }

            var key = newScene.sys.settings.key;

            s.keys[key] = newScene;
            s.scenes.push(newScene);

            if (entry.data !== undefined)
            {
                newScene.sys.settings.data = entry.data;
            }

            if (hasOwn(s._data, key))
            {
                if (s._data[key].data !== undefined)
                {
                    newScene.sys.settings.data = s._data[key].data;
                }

                if (s._data[key].autoStart)
                {
                    entry.autoStart = true;
                }
            }

            if (entry.autoStart || newScene.sys.settings.active)
            {
                s._start.push(key);
            }
        }

        if (!s.game)
        {
            return;
        }

        s._pending.length = 0;
        s._data = Object.create(null);
        s.isBooted = true;

        var toStart = s._start;
        s._start = [];

        for (i = 0; i < toStart.length; i++)
        {
            if (!s.game)
            {
                return;
            }

            s.start(toStart[i]);
        }
    },

    processQueue ()
    {
        var s = this;

        if (isDead(s))
        {
            return;
        }

        var pending = s._pending;
        var queue = s._queue;

        if (pending.length === 0 && queue.length === 0)
        {
            return;
        }

        var i;
        var entry;

        if (pending.length)
        {
            s._pending = [];
            s._flushingPending = true;

            try
            {
                for (i = 0; i < pending.length; i++)
                {
                    if (!s.game)
                    {
                        return;
                    }

                    entry = pending[i];

                    s.add(entry.key, entry.scene, entry.autoStart, entry.data);
                }
            }
            catch (err)
            {
                s._start = [];
                throw err;
            }
            finally
            {
                s._flushingPending = false;
            }

            var toStart = s._start;
            s._start = [];

            for (i = 0; i < toStart.length; i++)
            {
                if (!s.game)
                {
                    return;
                }

                s.start(toStart[i]);
            }
        }

        if (s._queue.length && s.game)
        {
            var ops = s._queue;
            s._queue = [];

            for (i = 0; i < ops.length; i++)
            {
                if (!s.game)
                {
                    return;
                }

                entry = ops[i];

                s[entry.op](entry.keyA, entry.keyB, entry.data);
            }
        }
    },

    add (key, sceneConfig, autoStart, data)
    {
        if (autoStart === undefined) { autoStart = false; }
        if (data === undefined) { data = {}; }

        var s = this;

        if (isDead(s))
        {
            return null;
        }

        if (s.isProcessing || !s.isBooted)
        {
            s._pending.push({
                key,
                scene: sceneConfig,
                autoStart,
                data
            });

            return null;
        }

        key = s.getKey(key, sceneConfig);

        var newScene = createSceneFromConfig(s, key, sceneConfig);

        if (!s.game || !newScene)
        {
            if (!s.game)
            {
                destroyUnattachedScene(newScene);
            }

            return null;
        }

        newScene.sys.settings.data = data;

        key = newScene.sys.settings.key;

        s.keys[key] = newScene;
        s.scenes.push(newScene);

        if (autoStart || newScene.sys.settings.active)
        {
            if (s._pending.length || s._flushingPending)
            {
                s._start.push(key);
            }
            else
            {
                s.start(key);
            }
        }

        return newScene;
    },

    bootScene (scene)
    {
        var sys = scene.sys;
        var settings = sys.settings;

        sys.sceneUpdate = NOOP;

        if (scene.init)
        {
            scene.init.call(scene, settings.data);

            if (!this.game || settings.status === CONST.DESTROYED)
            {
                return;
            }

            settings.status = CONST.INIT;
        }

        if (typeof scene.preload === 'function')
        {
            slimUnsupported.unsupported('Scenes.SceneManager.preload');
        }

        this.create(scene);
    },

    update (time, delta)
    {
        this.processQueue();

        if (isDead(this))
        {
            return;
        }

        this.isProcessing = true;

        try
        {
            for (var i = this.scenes.length - 1; i >= 0; i--)
            {
                if (!this.game)
                {
                    return;
                }

                var scene = this.scenes[i];

                if (!scene || !scene.sys)
                {
                    continue;
                }

                var sys = scene.sys;

                if (sys.settings.status > CONST.START && sys.settings.status <= CONST.RUNNING)
                {
                    sys.step(time, delta);
                }
            }
        }
        catch (err)
        {
            this.isProcessing = false;
            throw err;
        }
    },

    render (renderer)
    {
        if (isDead(this))
        {
            return;
        }

        try
        {
            for (var i = 0; i < this.scenes.length; i++)
            {
                var scene = this.scenes[i];

                if (!scene || !scene.sys)
                {
                    continue;
                }

                var sys = scene.sys;

                if (sys.settings.visible && sys.settings.status >= CONST.LOADING && sys.settings.status < CONST.SLEEPING)
                {
                    sys.render(renderer);
                }
            }
        }
        finally
        {
            this.isProcessing = false;
        }
    },

    create (scene)
    {
        var sys = scene.sys;
        var settings = sys.settings;

        if (scene.create)
        {
            settings.status = CONST.CREATING;

            scene.create.call(scene, settings.data);

            if (!this.game || settings.status === CONST.DESTROYED)
            {
                return;
            }
        }

        if (scene.update)
        {
            sys.sceneUpdate = scene.update;
        }

        settings.status = CONST.RUNNING;

        sys.events.emit(Events.CREATE, scene);
    },

    createSceneFromFunction (key, scene)
    {
        var newScene = new scene();

        if (!this.game)
        {
            return null;
        }

        if (newScene instanceof Scene)
        {
            var configKey = newScene.sys.settings.key;

            if (configKey !== '')
            {
                key = configKey;
            }

            if (hasOwn(this.keys, key))
            {
                throw new Error('Cannot add Scene with duplicate key: ' + key);
            }

            return this.createSceneFromInstance(key, newScene);
        }

        newScene.sys = new Systems(newScene);
        newScene.sys.settings.key = key;
        newScene.sys.init(this.game);

        return newScene;
    },

    createSceneFromInstance (key, newScene)
    {
        if (!this.game)
        {
            return null;
        }

        if (newScene.sys.settings.key === '')
        {
            newScene.sys.settings.key = key;
        }

        newScene.sys.init(this.game);

        return newScene;
    },

    createSceneFromObject (key, sceneConfig)
    {
        if (!this.game)
        {
            return null;
        }

        var newScene = new Scene(sceneConfig);

        if (newScene.sys.settings.key === '')
        {
            newScene.sys.settings.key = key;
        }

        newScene.sys.init(this.game);

        for (var cbName of [ 'init', 'preload', 'create', 'update', 'render' ])
        {
            var sceneCallback = GetValue(sceneConfig, cbName, null);

            if (sceneCallback)
            {
                newScene[cbName] = sceneCallback;
            }
        }

        if (hasOwn(sceneConfig, 'extend'))
        {
            var extend = sceneConfig.extend;

            for (var propertyKey in extend)
            {
                if (!hasOwn(extend, propertyKey)) { continue; }

                var value = extend[propertyKey];

                if (propertyKey === 'data' && hasOwn(newScene, 'data') && typeof value === 'object')
                {
                    newScene.data.merge(value);
                }
                else if (propertyKey !== 'sys')
                {
                    newScene[propertyKey] = value;
                }
            }
        }

        return newScene;
    },

    getKey (key, sceneConfig)
    {
        if (!key) { key = 'default'; }

        if (typeof sceneConfig === 'function')
        {
            return key;
        }
        else if (sceneConfig instanceof Scene)
        {
            key = sceneConfig.sys.settings.key;
        }
        else if (sceneConfig !== null && typeof sceneConfig === 'object' && hasOwn(sceneConfig, 'key'))
        {
            key = sceneConfig.key;
        }

        if (hasOwn(this.keys, key))
        {
            throw new Error('Cannot add Scene with duplicate key: ' + key);
        }

        return key;
    },

    getScenes (isActive, inReverse)
    {
        if (isActive === undefined) { isActive = true; }
        if (inReverse === undefined) { inReverse = false; }

        var out = [];
        var scenes = this.scenes;

        for (var i = 0; i < scenes.length; i++)
        {
            var scene = scenes[i];

            if (scene && (!isActive || scene.sys.isActive()))
            {
                out.push(scene);
            }
        }

        return inReverse ? out.reverse() : out;
    },

    getScene (key)
    {
        if (typeof key === 'string')
        {
            return hasOwn(this.keys, key) ? this.keys[key] : null;
        }

        return this.scenes.indexOf(key) !== -1 ? key : null;
    },

    getAt (index)
    {
        return this.scenes[index];
    },

    getIndex (key)
    {
        return this.scenes.indexOf(this.getScene(key));
    },

    start (key, data)
    {
        var s = this;

        if (isDead(s))
        {
            return s;
        }

        if (!s.isBooted)
        {
            s._data[key] = {
                autoStart: true,
                data
            };

            return s;
        }

        var scene = s.getScene(key);

        if (!scene)
        {
            return s;
        }

        var sys = scene.sys;
        var status = sys.settings.status;

        if (status === CONST.DESTROYED || (status >= CONST.START && status <= CONST.CREATING))
        {
            return s;
        }

        if (status >= CONST.RUNNING && status <= CONST.SLEEPING)
        {
            sys.shutdown();

            if (!s.game || sys.settings.status === CONST.DESTROYED)
            {
                return s;
            }
        }

        sys.sceneUpdate = NOOP;
        sys.start(data);

        if (!s.game || sys.settings.status === CONST.DESTROYED)
        {
            return s;
        }

        s.bootScene(scene);

        return s;
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed || s._destroying)
        {
            return;
        }

        s._destroying = true;

        var scenes = s.scenes ? s.scenes.slice() : [];
        var systemScene = s.systemScene;
        var game = s.game;
        var g = slimUnsupported.createGuard();

        try
        {
            g.off(game && game.events, GameEvents.READY, s.bootQueue, s);

            for (var i = 0; i < scenes.length; i++)
            {
                if (scenes[i] && scenes[i].sys)
                {
                    g.run(scenes[i].sys.destroy, scenes[i].sys);
                }
            }

            if (systemScene && systemScene.sys)
            {
                g.run(systemScene.sys.destroy, systemScene.sys);
            }
        }
        finally
        {
            s._destroyed = true;
            s._destroying = s.isProcessing = s._flushingPending = s.isBooted = false;
            s.update = s.render = NOOP;
            s.keys = Object.create(null);
            s._data = Object.create(null);
            s.scenes = [];
            s._pending = [];
            s._start = [];
            s._queue = [];
            s.customViewports = 0;
            s.game = s.systemScene = null;
        }

        g.rethrow();
    }

});

for (let method of [ 'isActive', 'isPaused', 'isVisible', 'isSleeping' ])
{
    SceneManager.prototype[method] = function (key)
    {
        var scene = this.getScene(key);

        return scene ? scene.sys[method]() : null;
    };
}

slimUnsupported.attachPruned(
    SceneManager.prototype,
    'Scenes.SceneManager',
    'remove pause resume sleep wake run stop switch bringToTop sendToBack moveDown moveUp moveAbove moveBelow queueOp swapPosition dump'
);

module.exports = SceneManager;
