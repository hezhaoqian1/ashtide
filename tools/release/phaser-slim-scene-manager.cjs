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
        this.game = game;
        this.keys = Object.create(null);
        this.scenes = [];
        this._pending = [];
        this._start = [];
        this._queue = [];
        this._data = Object.create(null);
        this.isProcessing = false;
        this._flushingPending = false;
        this.isBooted = false;
        this.customViewports = 0;
        this.systemScene = undefined;

        if (sceneConfig)
        {
            if (!Array.isArray(sceneConfig))
            {
                sceneConfig = [ sceneConfig ];
            }

            for (var i = 0; i < sceneConfig.length; i++)
            {
                this._pending.push({
                    key: 'default',
                    scene: sceneConfig[i],
                    autoStart: (i === 0),
                    data: {}
                });
            }
        }

        game.events.once(GameEvents.READY, this.bootQueue, this);
    },

    bootQueue: function ()
    {
        if (this.isBooted || !this.game)
        {
            return;
        }

        var systemScene = this.createSceneFromInstance('__SYSTEM', new Scene());

        if (!this.game)
        {
            destroyUnattachedScene(systemScene);
            return;
        }

        this.systemScene = systemScene;

        this.game.events.emit(GameEvents.SYSTEM_READY, this.systemScene, this);

        if (!this.game)
        {
            return;
        }

        var i;
        var entry;
        var key;
        var sceneConfig;

        for (i = 0; i < this._pending.length; i++)
        {
            if (!this.game)
            {
                return;
            }

            entry = this._pending[i];
            key = entry.key;
            sceneConfig = entry.scene;

            var newScene = null;

            if (sceneConfig instanceof Scene)
            {
                newScene = this.createSceneFromInstance(key, sceneConfig);
            }
            else if (sceneConfig !== null && typeof sceneConfig === 'object')
            {
                newScene = this.createSceneFromObject(key, sceneConfig);
            }
            else if (typeof sceneConfig === 'function')
            {
                newScene = this.createSceneFromFunction(key, sceneConfig);
            }

            if (!this.game)
            {
                destroyUnattachedScene(newScene);
                return;
            }

            if (!newScene)
            {
                continue;
            }

            key = newScene.sys.settings.key;

            this.keys[key] = newScene;
            this.scenes.push(newScene);

            if (entry.data !== undefined)
            {
                newScene.sys.settings.data = entry.data;
            }

            if (Object.prototype.hasOwnProperty.call(this._data, key))
            {
                if (this._data[key].data !== undefined)
                {
                    newScene.sys.settings.data = this._data[key].data;
                }

                if (this._data[key].autoStart)
                {
                    entry.autoStart = true;
                }
            }

            if (entry.autoStart || newScene.sys.settings.active)
            {
                this._start.push(key);
            }
        }

        if (!this.game)
        {
            return;
        }

        this._pending.length = 0;
        this._data = Object.create(null);
        this.isBooted = true;

        var toStart = this._start;
        this._start = [];

        for (i = 0; i < toStart.length; i++)
        {
            if (!this.game)
            {
                return;
            }

            this.start(toStart[i]);
        }
    },

    processQueue: function ()
    {
        if (!this.game)
        {
            return;
        }

        var pending = this._pending;
        var queue = this._queue;

        if (pending.length === 0 && queue.length === 0)
        {
            return;
        }

        var i;
        var entry;

        if (pending.length)
        {
            this._pending = [];
            this._flushingPending = true;

            try
            {
                for (i = 0; i < pending.length; i++)
                {
                    if (!this.game)
                    {
                        return;
                    }

                    entry = pending[i];

                    this.add(entry.key, entry.scene, entry.autoStart, entry.data);
                }
            }
            catch (err)
            {
                this._start = [];
                throw err;
            }
            finally
            {
                this._flushingPending = false;
            }

            var toStart = this._start;
            this._start = [];

            for (i = 0; i < toStart.length; i++)
            {
                if (!this.game)
                {
                    return;
                }

                this.start(toStart[i]);
            }
        }

        if (this._queue.length && this.game)
        {
            var ops = this._queue;
            this._queue = [];

            for (i = 0; i < ops.length; i++)
            {
                if (!this.game)
                {
                    return;
                }

                entry = ops[i];

                this[entry.op](entry.keyA, entry.keyB, entry.data);
            }
        }
    },

    add: function (key, sceneConfig, autoStart, data)
    {
        if (!this.game)
        {
            return null;
        }

        if (autoStart === undefined) { autoStart = false; }
        if (data === undefined) { data = {}; }

        if (this.isProcessing || !this.isBooted)
        {
            this._pending.push({
                key: key,
                scene: sceneConfig,
                autoStart: autoStart,
                data: data
            });

            return null;
        }

        key = this.getKey(key, sceneConfig);

        var newScene = null;

        if (sceneConfig instanceof Scene)
        {
            newScene = this.createSceneFromInstance(key, sceneConfig);
        }
        else if (sceneConfig !== null && typeof sceneConfig === 'object')
        {
            newScene = this.createSceneFromObject(key, sceneConfig);
        }
        else if (typeof sceneConfig === 'function')
        {
            newScene = this.createSceneFromFunction(key, sceneConfig);
        }

        if (!this.game || !newScene)
        {
            if (!this.game)
            {
                destroyUnattachedScene(newScene);
            }

            return null;
        }

        newScene.sys.settings.data = data;

        key = newScene.sys.settings.key;

        this.keys[key] = newScene;
        this.scenes.push(newScene);

        if (autoStart || newScene.sys.settings.active)
        {
            if (this._pending.length || this._flushingPending)
            {
                this._start.push(key);
            }
            else
            {
                this.start(key);
            }
        }

        return newScene;
    },

    bootScene: function (scene)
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

    update: function (time, delta)
    {
        this.processQueue();

        if (!this.game)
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

    render: function (renderer)
    {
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

    create: function (scene)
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

    createSceneFromFunction: function (key, scene)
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

            if (Object.prototype.hasOwnProperty.call(this.keys, key))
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

    createSceneFromInstance: function (key, newScene)
    {
        if (!this.game)
        {
            return null;
        }

        var configKey = newScene.sys.settings.key;

        if (configKey === '')
        {
            newScene.sys.settings.key = key;
        }

        newScene.sys.init(this.game);

        return newScene;
    },

    createSceneFromObject: function (key, sceneConfig)
    {
        if (!this.game)
        {
            return null;
        }

        var newScene = new Scene(sceneConfig);
        var configKey = newScene.sys.settings.key;

        if (configKey !== '')
        {
            key = configKey;
        }
        else
        {
            newScene.sys.settings.key = key;
        }

        newScene.sys.init(this.game);

        var defaults = [ 'init', 'preload', 'create', 'update', 'render' ];

        for (var i = 0; i < defaults.length; i++)
        {
            var sceneCallback = GetValue(sceneConfig, defaults[i], null);

            if (sceneCallback)
            {
                newScene[defaults[i]] = sceneCallback;
            }
        }

        if (Object.prototype.hasOwnProperty.call(sceneConfig, 'extend'))
        {
            for (var propertyKey in sceneConfig.extend)
            {
                if (!Object.prototype.hasOwnProperty.call(sceneConfig.extend, propertyKey))
                {
                    continue;
                }

                var value = sceneConfig.extend[propertyKey];

                if (propertyKey === 'data' && Object.prototype.hasOwnProperty.call(newScene, 'data') && typeof value === 'object')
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

    getKey: function (key, sceneConfig)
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
        else if (sceneConfig !== null && typeof sceneConfig === 'object' && Object.prototype.hasOwnProperty.call(sceneConfig, 'key'))
        {
            key = sceneConfig.key;
        }

        if (Object.prototype.hasOwnProperty.call(this.keys, key))
        {
            throw new Error('Cannot add Scene with duplicate key: ' + key);
        }

        return key;
    },

    getScenes: function (isActive, inReverse)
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

    getScene: function (key)
    {
        if (typeof key === 'string')
        {
            if (Object.prototype.hasOwnProperty.call(this.keys, key))
            {
                return this.keys[key];
            }
        }
        else
        {
            for (var i = 0; i < this.scenes.length; i++)
            {
                if (key === this.scenes[i])
                {
                    return key;
                }
            }
        }

        return null;
    },

    isActive: function (key)
    {
        var scene = this.getScene(key);

        return scene ? scene.sys.isActive() : null;
    },

    isPaused: function (key)
    {
        var scene = this.getScene(key);

        return scene ? scene.sys.isPaused() : null;
    },

    isVisible: function (key)
    {
        var scene = this.getScene(key);

        return scene ? scene.sys.isVisible() : null;
    },

    isSleeping: function (key)
    {
        var scene = this.getScene(key);

        return scene ? scene.sys.isSleeping() : null;
    },

    getAt: function (index)
    {
        return this.scenes[index];
    },

    getIndex: function (key)
    {
        var scene = this.getScene(key);

        return this.scenes.indexOf(scene);
    },

    start: function (key, data)
    {
        if (!this.game)
        {
            return this;
        }

        if (!this.isBooted)
        {
            this._data[key] = {
                autoStart: true,
                data: data
            };

            return this;
        }

        var scene = this.getScene(key);

        if (!scene)
        {
            return this;
        }

        var sys = scene.sys;
        var status = sys.settings.status;

        if (status === CONST.DESTROYED || (status >= CONST.START && status <= CONST.CREATING))
        {
            return this;
        }
        else if (status >= CONST.RUNNING && status <= CONST.SLEEPING)
        {
            sys.shutdown();

            if (!this.game || sys.settings.status === CONST.DESTROYED)
            {
                return this;
            }

            sys.sceneUpdate = NOOP;
            sys.start(data);
        }
        else
        {
            sys.sceneUpdate = NOOP;
            sys.start(data);
        }

        if (!this.game || sys.settings.status === CONST.DESTROYED)
        {
            return this;
        }

        this.bootScene(scene);

        return this;
    },

    destroy: function ()
    {
        if (!this.game && !this.systemScene && this.scenes.length === 0)
        {
            return;
        }

        var scenes = this.scenes;
        var systemScene = this.systemScene;
        var game = this.game;

        this.update = NOOP;
        this.render = NOOP;
        this.keys = Object.create(null);
        this.scenes = [];
        this._pending = [];
        this._start = [];
        this._queue = [];
        this._data = Object.create(null);
        this.isProcessing = false;
        this._flushingPending = false;
        this.isBooted = false;
        this.customViewports = 0;
        this.game = null;
        this.systemScene = null;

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

        if (game && game.events)
        {
            try
            {
                game.events.off(GameEvents.READY, this.bootQueue, this);
            }
            catch (err)
            {
                capture(err);
            }
        }

        for (var i = 0; i < scenes.length; i++)
        {
            if (scenes[i] && scenes[i].sys)
            {
                try
                {
                    scenes[i].sys.destroy();
                }
                catch (err)
                {
                    capture(err);
                }
            }
        }

        if (systemScene && systemScene.sys)
        {
            try
            {
                systemScene.sys.destroy();
            }
            catch (err)
            {
                capture(err);
            }
        }

        this.customViewports = 0;

        if (hasErr)
        {
            throw firstErr;
        }
    }

});

slimUnsupported.attachPruned(
    SceneManager.prototype,
    'Scenes.SceneManager',
    'remove pause resume sleep wake run stop switch bringToTop sendToBack moveDown moveUp moveAbove moveBelow queueOp swapPosition dump'
);

module.exports = SceneManager;
