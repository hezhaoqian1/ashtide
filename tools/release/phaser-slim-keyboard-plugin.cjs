/**
 * Slim Input.Keyboard.KeyboardPlugin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `input/keyboard/KeyboardPlugin.js` (~7.9 kB rendered), this:
 * 1. Drops unused `KeyCombo`, `KeyMap` (eliminating ~110-key boot-time reverse map; fails fast
 *    on `keydown-*`/`keyup-*` listener registration), `SnapFloor`, `GetValue`, `KeyCodes`, and 8
 *    unused helpers (`createCombo`, `createCursorKeys`, `addKeys`, `checkDown`, `getCaptures`,
 *    `enableGlobalCapture`, `disableGlobalCapture`, `clearCaptures`).
 * 2. Preserves exact `addKey(code | Key)`, `removeKey(Key | code, destroy, removeCapture)`,
 *    `removeAllKeys(destroy, removeCapture)`, `addCapture`, `removeCapture`, `resetKeys`,
 *    `update()` (with stopPropagation/stopImmediatePropagation, duplicate-event bailout, and
 *    `ANY_KEY_DOWN`/`ANY_KEY_UP`), and `InputPluginCache.register(...)`.
 * 3. Fixes stock Phaser's missing `this` context on `game.events.off(BLUR, resetKeys, this)`,
 *    the `boot()` `addCaptures` typo, and makes pre-boot/repeated `shutdown()`/`destroy()` safe.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/input/keyboard/events/index.js');
var GameEvents = require('phaser/src/core/events/index.js');
var InputEvents = require('phaser/src/input/events/index.js');
var InputPluginCache = require('phaser/src/input/InputPluginCache.js');
var Key = require('phaser/src/input/keyboard/keys/Key.js');
var SceneEvents = require('phaser/src/scene/events/index.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function attachEventControls (ev)
{
    ev.cancelled = 0;
    ev.stopImmediatePropagation = function ()
    {
        ev.cancelled = 1;
    };
    ev.stopPropagation = function ()
    {
        ev.cancelled = -1;
    };
}

function assertSupportedKeyEvent (methodName, event)
{
    if (typeof event === 'string' && (event.indexOf('keydown-') === 0 || event.indexOf('keyup-') === 0))
    {
        slimUnsupported.unsupported('Input.Keyboard.KeyboardPlugin.' + methodName + '("' + event + '")');
    }
}

var KeyboardPlugin = new Class({

    Extends: EventEmitter,

    initialize:

    function KeyboardPlugin (sceneInputPlugin)
    {
        EventEmitter.call(this);

        this.game = sceneInputPlugin.systems.game;
        this.scene = sceneInputPlugin.scene;
        this.settings = this.scene.sys.settings;
        this.sceneInputPlugin = sceneInputPlugin;
        this.manager = sceneInputPlugin.manager.keyboard;
        this.enabled = true;
        this.keys = [];
        this.prevCode = null;
        this.prevTime = 0;
        this.prevType = null;
        this._managerEvents = null;
        this._destroying = false;
        this._destroyed = false;

        sceneInputPlugin.pluginEvents.once(InputEvents.BOOT, this.boot, this);
        sceneInputPlugin.pluginEvents.on(InputEvents.START, this.start, this);
        sceneInputPlugin.pluginEvents.once(InputEvents.DESTROY, this.destroy, this);
    },

    boot: function ()
    {
        if (this._destroying || this._destroyed || !this.sceneInputPlugin || this.sceneInputPlugin._destroyed || !this.settings)
        {
            return;
        }

        var inputSettings = this.settings.input;

        if (inputSettings && typeof inputSettings === 'object' && Object.prototype.hasOwnProperty.call(inputSettings, 'keyboard'))
        {
            var kbSetting = inputSettings.keyboard;

            if (kbSetting !== undefined)
            {
                this.enabled = Boolean(kbSetting);
            }

            if (kbSetting && typeof kbSetting === 'object' && kbSetting.capture)
            {
                this.addCapture(kbSetting.capture);
            }
        }
        else
        {
            this.enabled = true;
        }
    },

    start: function ()
    {
        if (this._destroying || this._destroyed || !this.sceneInputPlugin || this.sceneInputPlugin._destroyed || !this.scene || !this.game)
        {
            return;
        }

        if (this.sceneInputPlugin.manager && this.sceneInputPlugin.manager.events)
        {
            this._managerEvents = this.sceneInputPlugin.manager.events;
            this._managerEvents.on(InputEvents.MANAGER_PROCESS, this.update, this);
        }

        this.sceneInputPlugin.pluginEvents.once(InputEvents.SHUTDOWN, this.shutdown, this);
        this.game.events.on(GameEvents.BLUR, this.resetKeys, this);
        this.scene.sys.events.on(SceneEvents.PAUSE, this.resetKeys, this);
        this.scene.sys.events.on(SceneEvents.SLEEP, this.resetKeys, this);
    },

    isActive: function ()
    {
        return Boolean(this.enabled && this.scene && this.scene.sys && this.scene.sys.canInput());
    },

    addCapture: function (keycode)
    {
        if (this.manager)
        {
            this.manager.addCapture(keycode);
        }

        return this;
    },

    removeCapture: function (keycode)
    {
        if (this.manager)
        {
            this.manager.removeCapture(keycode);
        }

        return this;
    },

    addKey: function (key, enableCapture, emitOnRepeat)
    {
        if (enableCapture === undefined) { enableCapture = true; }
        if (emitOnRepeat === undefined) { emitOnRepeat = false; }

        if (typeof key === 'string')
        {
            slimUnsupported.unsupported('Input.Keyboard.KeyboardPlugin.addKey(string)');
        }

        var keys = this.keys;

        if (key instanceof Key)
        {
            var idx = keys.indexOf(key);

            if (idx > -1)
            {
                keys[idx] = key;
            }
            else
            {
                keys[key.keyCode] = key;
            }

            if (enableCapture)
            {
                this.addCapture(key.keyCode);
            }

            key.setEmitOnRepeat(emitOnRepeat);

            return key;
        }

        if (typeof key !== 'number' || !Number.isInteger(key) || key < 0)
        {
            return null;
        }

        if (!keys[key])
        {
            keys[key] = new Key(this, key);

            if (enableCapture)
            {
                this.addCapture(key);
            }

            keys[key].setEmitOnRepeat(emitOnRepeat);
        }

        return keys[key];
    },

    removeKey: function (key, destroy, removeCapture)
    {
        if (destroy === undefined) { destroy = false; }
        if (removeCapture === undefined) { removeCapture = false; }

        if (typeof key === 'string')
        {
            slimUnsupported.unsupported('Input.Keyboard.KeyboardPlugin.removeKey(string)');
        }

        var keys = this.keys;
        var ref;

        if (key instanceof Key)
        {
            var idx = keys.indexOf(key);

            if (idx > -1)
            {
                ref = keys[idx];
                keys[idx] = undefined;
            }
        }
        else if (typeof key === 'number' && Number.isInteger(key) && key >= 0 && keys[key])
        {
            ref = keys[key];
            keys[key] = undefined;
        }

        if (ref)
        {
            ref.plugin = null;

            var g = slimUnsupported.createGuard();

            if (removeCapture)
            {
                g.run(this.removeCapture, this, ref.keyCode);
            }

            if (destroy)
            {
                g.run(ref.destroy, ref);
            }

            g.rethrow();
        }

        return this;
    },

    removeAllKeys: function (destroy, removeCapture)
    {
        if (destroy === undefined) { destroy = false; }
        if (removeCapture === undefined) { removeCapture = false; }

        var keys = this.keys;
        var g = slimUnsupported.createGuard();

        for (var i = 0; i < keys.length; i++)
        {
            var key = keys[i];

            if (key)
            {
                keys[i] = undefined;
                key.plugin = null;

                if (removeCapture)
                {
                    g.run(this.removeCapture, this, key.keyCode);
                }

                if (destroy)
                {
                    g.run(key.destroy, key);
                }
            }
        }

        g.rethrow();

        return this;
    },

    update: function ()
    {
        if (!this.isActive() || !this.manager)
        {
            return;
        }

        var queue = this.manager.queue;

        if (!queue || queue.length === 0)
        {
            return;
        }

        var len = queue.length;

        for (var i = 0; i < len && i < queue.length; i++)
        {
            if (!this.isActive() || !this.manager)
            {
                break;
            }

            var event = queue[i];

            if (!event)
            {
                continue;
            }

            var code = event.keyCode;
            var key = (typeof code === 'number' && Number.isInteger(code) && code >= 0 && Object.prototype.hasOwnProperty.call(this.keys, code))
                ? this.keys[code]
                : undefined;
            var repeat = false;

            if (event.cancelled === undefined)
            {
                attachEventControls(event);
            }

            if (event.cancelled === -1)
            {
                continue;
            }

            if (code === this.prevCode && event.timeStamp === this.prevTime && event.type === this.prevType)
            {
                continue;
            }

            this.prevCode = code;
            this.prevTime = event.timeStamp;
            this.prevType = event.type;

            if (event.type === 'keydown')
            {
                if (key)
                {
                    repeat = key.isDown;
                    key.onDown(event);
                }

                if (!event.cancelled && this.isActive() && (!key || !repeat))
                {
                    this.emit(Events.ANY_KEY_DOWN, event);
                }
            }
            else
            {
                if (key)
                {
                    key.onUp(event);
                }

                if (!event.cancelled && this.isActive())
                {
                    this.emit(Events.ANY_KEY_UP, event);
                }
            }

            if (event.cancelled === 1)
            {
                event.cancelled = 0;
            }
        }
    },

    resetKeys: function ()
    {
        var keys = this.keys;

        for (var i = 0; i < keys.length; i++)
        {
            if (keys[i])
            {
                keys[i].reset();
            }
        }

        return this;
    },

    shutdown: function ()
    {
        var managerEvents = this._managerEvents;
        var inputPlugin = this.sceneInputPlugin;
        var game = this.game;
        var scene = this.scene;

        if (!managerEvents && inputPlugin && inputPlugin.manager && inputPlugin.manager.events)
        {
            managerEvents = inputPlugin.manager.events;
        }

        this._managerEvents = null;

        var g = slimUnsupported.createGuard();

        g.run(this.removeAllKeys, this, true);
        g.run(this.removeAllListeners, this);
        g.off(managerEvents, InputEvents.MANAGER_PROCESS, this.update, this);
        g.off(inputPlugin && inputPlugin.pluginEvents, InputEvents.SHUTDOWN, this.shutdown, this);
        g.off(game && game.events, GameEvents.BLUR, this.resetKeys, this);
        g.off(scene && scene.sys && scene.sys.events, [
            SceneEvents.PAUSE, this.resetKeys,
            SceneEvents.SLEEP, this.resetKeys
        ], this);

        g.rethrow();
    },

    destroy: function ()
    {
        if (this._destroying || this._destroyed)
        {
            return;
        }

        this._destroying = true;

        var g = slimUnsupported.createGuard();

        try
        {
            g.off(this.sceneInputPlugin && this.sceneInputPlugin.pluginEvents, [
                InputEvents.BOOT, this.boot,
                InputEvents.START, this.start,
                InputEvents.DESTROY, this.destroy
            ], this);

            g.run(this.shutdown, this);
        }
        finally
        {
            this._destroyed = true;
            this._destroying = false;
            this.keys = [];
            this._managerEvents = this.game = this.scene = this.settings = this.sceneInputPlugin = this.manager = null;
        }

        g.rethrow();
    },

    on: function (event, fn, context)
    {
        assertSupportedKeyEvent('on', event);
        return EventEmitter.prototype.on.call(this, event, fn, context);
    },

    addListener: function (event, fn, context)
    {
        assertSupportedKeyEvent('addListener', event);
        return EventEmitter.prototype.addListener.call(this, event, fn, context);
    },

    once: function (event, fn, context)
    {
        assertSupportedKeyEvent('once', event);
        return EventEmitter.prototype.once.call(this, event, fn, context);
    },

    time: {

        get: function ()
        {
            return (this.sceneInputPlugin && this.sceneInputPlugin.manager)
                ? this.sceneInputPlugin.manager.time
                : 0;
        }

    }

});

slimUnsupported.attachPruned(
    KeyboardPlugin.prototype,
    'Input.Keyboard.KeyboardPlugin',
    'getCaptures enableGlobalCapture disableGlobalCapture clearCaptures createCursorKeys addKeys createCombo checkDown'
);

InputPluginCache.register('KeyboardPlugin', KeyboardPlugin, 'keyboard', 'keyboard', 'inputKeyboard');

module.exports = KeyboardPlugin;
