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

function unsupportedSlimSceneManager (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Scenes.SceneManager.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable multi-scene management or scene ordering.'
    );
}

var SceneManager = new Class({

    initialize:

    function SceneManager (game, sceneConfig)
    {
        this.game = game;
        this.keys = {};
        this.scenes = [];
        this._pending = [];
        this._start = [];
        this._queue = [];
        this._data = {};
        this.isProcessing = false;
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

        this.systemScene = this.createSceneFromInstance('__SYSTEM', new Scene());

        this.game.events.emit(GameEvents.SYSTEM_READY, this.systemScene, this);

        var i;
        var entry;
        var key;
        var sceneConfig;

        for (i = 0; i < this._pending.length; i++)
        {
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

        this._pending.length = 0;
        this._data = {};
        this.isBooted = true;

        for (i = 0; i < this._start.length; i++)
        {
            this.start(this._start[i]);
        }

        this._start.length = 0;
    },

    processQueue: function ()
    {
        var pendingLength = this._pending.length;
        var queueLength = this._queue.length;

        if (pendingLength === 0 && queueLength === 0)
        {
            return;
        }

        var i;
        var entry;

        if (pendingLength)
        {
            for (i = 0; i < pendingLength; i++)
            {
                entry = this._pending[i];

                this.add(entry.key, entry.scene, entry.autoStart, entry.data);
            }

            for (i = 0; i < this._start.length; i++)
            {
                this.start(this._start[i]);
            }

            this._start.length = 0;
            this._pending.length = 0;
        }

        if (this._queue.length)
        {
            for (i = 0; i < this._queue.length; i++)
            {
                entry = this._queue[i];

                this[entry.op](entry.keyA, entry.keyB, entry.data);
            }

            this._queue.length = 0;
        }
    },

    add: function (key, sceneConfig, autoStart, data)
    {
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

            if (!this.isBooted)
            {
                var existing = Object.prototype.hasOwnProperty.call(this._data, key) ? this._data[key] : null;
                this._data[key] = {
                    autoStart: existing ? Boolean(existing.autoStart || autoStart) : autoStart,
                    data: (existing && existing.autoStart && existing.data !== undefined) ? existing.data : data
                };
            }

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
            sceneConfig.key = key;
            newScene = this.createSceneFromObject(key, sceneConfig);
        }
        else if (typeof sceneConfig === 'function')
        {
            newScene = this.createSceneFromFunction(key, sceneConfig);
        }

        if (!newScene)
        {
            return null;
        }

        newScene.sys.settings.data = data;

        key = newScene.sys.settings.key;

        this.keys[key] = newScene;
        this.scenes.push(newScene);

        if (autoStart || newScene.sys.settings.active)
        {
            if (this._pending.length)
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
            settings.status = CONST.INIT;

            scene.init.call(scene, settings.data);

            if (settings.status === CONST.DESTROYED)
            {
                return;
            }
        }

        if (typeof scene.preload === 'function')
        {
            unsupportedSlimSceneManager('preload');
        }

        this.create(scene);
    },

    update: function (time, delta)
    {
        this.processQueue();

        this.isProcessing = true;

        for (var i = this.scenes.length - 1; i >= 0; i--)
        {
            var sys = this.scenes[i].sys;

            if (sys.settings.status > CONST.START && sys.settings.status <= CONST.RUNNING)
            {
                sys.step(time, delta);
            }
        }
    },

    render: function (renderer)
    {
        for (var i = 0; i < this.scenes.length; i++)
        {
            var sys = this.scenes[i].sys;

            if (sys.settings.visible && sys.settings.status >= CONST.LOADING && sys.settings.status < CONST.SLEEPING)
            {
                sys.render(renderer);
            }
        }

        this.isProcessing = false;
    },

    create: function (scene)
    {
        var sys = scene.sys;
        var settings = sys.settings;

        if (scene.create)
        {
            settings.status = CONST.CREATING;

            scene.create.call(scene, settings.data);

            if (settings.status === CONST.DESTROYED)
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

        if (status >= CONST.START && status <= CONST.CREATING)
        {
            return this;
        }
        else if (status >= CONST.RUNNING && status <= CONST.SLEEPING)
        {
            sys.shutdown();
            sys.sceneUpdate = NOOP;
            sys.start(data);
        }
        else
        {
            sys.sceneUpdate = NOOP;
            sys.start(data);
        }

        this.bootScene(scene);

        return this;
    },

    remove: function () { unsupportedSlimSceneManager('remove'); },
    pause: function () { unsupportedSlimSceneManager('pause'); },
    resume: function () { unsupportedSlimSceneManager('resume'); },
    sleep: function () { unsupportedSlimSceneManager('sleep'); },
    wake: function () { unsupportedSlimSceneManager('wake'); },
    run: function () { unsupportedSlimSceneManager('run'); },
    stop: function () { unsupportedSlimSceneManager('stop'); },
    switch: function () { unsupportedSlimSceneManager('switch'); },
    bringToTop: function () { unsupportedSlimSceneManager('bringToTop'); },
    sendToBack: function () { unsupportedSlimSceneManager('sendToBack'); },
    moveDown: function () { unsupportedSlimSceneManager('moveDown'); },
    moveUp: function () { unsupportedSlimSceneManager('moveUp'); },
    moveAbove: function () { unsupportedSlimSceneManager('moveAbove'); },
    moveBelow: function () { unsupportedSlimSceneManager('moveBelow'); },
    queueOp: function () { unsupportedSlimSceneManager('queueOp'); },
    swapPosition: function () { unsupportedSlimSceneManager('swapPosition'); },
    dump: function () { unsupportedSlimSceneManager('dump'); },

    destroy: function ()
    {
        if (!this.game && !this.systemScene && this.scenes.length === 0)
        {
            return;
        }

        for (var i = 0; i < this.scenes.length; i++)
        {
            if (this.scenes[i] && this.scenes[i].sys)
            {
                this.scenes[i].sys.destroy();
            }
        }

        if (this.game && this.game.events)
        {
            this.game.events.off(GameEvents.READY, this.bootQueue, this);
        }

        if (this.systemScene && this.systemScene.sys)
        {
            this.systemScene.sys.destroy();
        }

        this.update = NOOP;
        this.keys = {};
        this.scenes = [];
        this._pending = [];
        this._start = [];
        this._queue = [];
        this._data = {};
        this.game = null;
        this.systemScene = null;
    }

});

module.exports = SceneManager;
