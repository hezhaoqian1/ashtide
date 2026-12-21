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
        var s = this;

        EventEmitter.call(s);

        s.game = sceneInputPlugin.systems.game;
        s.scene = sceneInputPlugin.scene;
        s.settings = s.scene.sys.settings;
        s.sceneInputPlugin = sceneInputPlugin;
        s.manager = sceneInputPlugin.manager.keyboard;
        s.enabled = true;
        s.keys = [];
        s.prevCode = s.prevType = s._managerEvents = null;
        s.prevTime = 0;
        s._started = s._destroying = s._destroyed = false;

        sceneInputPlugin.pluginEvents.once(InputEvents.BOOT, s.boot, s);
        sceneInputPlugin.pluginEvents.on(InputEvents.START, s.start, s);
        sceneInputPlugin.pluginEvents.once(InputEvents.DESTROY, s.destroy, s);
    },

    boot ()
    {
        if (this._destroying || this._destroyed || !this.sceneInputPlugin || this.sceneInputPlugin._destroyed || !this.settings)
        {
            return;
        }

        var inputSettings = this.settings.input;

        if (inputSettings && typeof inputSettings === 'object' && Object.hasOwn(inputSettings, 'keyboard'))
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

    start ()
    {
        var s = this;

        if (s._destroying || s._destroyed || s._started || !s.sceneInputPlugin || s.sceneInputPlugin._destroyed || !s.scene || !s.game)
        {
            return;
        }

        var managerEvents = (s.sceneInputPlugin.manager && s.sceneInputPlugin.manager.events) || null;
        var pluginEvents = s.sceneInputPlugin.pluginEvents;
        var gameEvents = s.game.events;
        var sceneEvents = s.scene.sys && s.scene.sys.events;

        function unwind (g)
        {
            s._managerEvents = null;
            s._started = false;
            g.off(managerEvents, InputEvents.MANAGER_PROCESS, s.update, s);
            g.off(pluginEvents, InputEvents.SHUTDOWN, s.shutdown, s);
            g.off(gameEvents, GameEvents.BLUR, s.resetKeys, s);
            g.off(sceneEvents, [
                SceneEvents.PAUSE, s.resetKeys,
                SceneEvents.SLEEP, s.resetKeys
            ], s);
        }

        try
        {
            if (managerEvents)
            {
                s._managerEvents = managerEvents;
                managerEvents.on(InputEvents.MANAGER_PROCESS, s.update, s);
            }

            if (!s._destroying && !s._destroyed) { pluginEvents.once(InputEvents.SHUTDOWN, s.shutdown, s); }
            if (!s._destroying && !s._destroyed) { gameEvents.on(GameEvents.BLUR, s.resetKeys, s); }
            if (!s._destroying && !s._destroyed) { sceneEvents.on(SceneEvents.PAUSE, s.resetKeys, s); }
            if (!s._destroying && !s._destroyed) { sceneEvents.on(SceneEvents.SLEEP, s.resetKeys, s); }

            if (s._destroying || s._destroyed)
            {
                var dg = slimUnsupported.createGuard();

                unwind(dg);
                dg.rethrow();

                return;
            }

            s._started = true;
        }
        catch (err)
        {
            var g = slimUnsupported.createGuard();

            g.capture(err);
            unwind(g);
            g.rethrow();
        }
    },

    isActive ()
    {
        return Boolean(this.enabled && this.scene && this.scene.sys && this.scene.sys.canInput());
    },

    addCapture (keycode)
    {
        if (this.manager)
        {
            this.manager.addCapture(keycode);
        }

        return this;
    },

    removeCapture (keycode)
    {
        if (this.manager)
        {
            this.manager.removeCapture(keycode);
        }

        return this;
    },

    addKey (key, enableCapture, emitOnRepeat)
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

            keys[idx > -1 ? idx : key.keyCode] = key;

            if (enableCapture)
            {
                this.addCapture(key.keyCode);
            }

            key.setEmitOnRepeat(emitOnRepeat);

            return key;
        }

        if (!Number.isInteger(key) || key < 0)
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

    removeKey (key, destroy, removeCapture)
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
        else if (Number.isInteger(key) && key >= 0 && keys[key])
        {
            ref = keys[key];
            keys[key] = undefined;
        }

        if (ref)
        {
            ref.plugin = null;

            var g = slimUnsupported.createGuard();

            if (removeCapture) { g.run(this.removeCapture, this, ref.keyCode); }
            if (destroy) { g.run(ref.destroy, ref); }

            g.rethrow();
        }

        return this;
    },

    removeAllKeys (destroy, removeCapture)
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

                if (removeCapture) { g.run(this.removeCapture, this, key.keyCode); }
                if (destroy) { g.run(key.destroy, key); }
            }
        }

        g.rethrow();

        return this;
    },

    update ()
    {
        var s = this;

        if (!s.isActive() || !s.manager)
        {
            return;
        }

        var queue = s.manager.queue;

        if (!queue || queue.length === 0)
        {
            return;
        }

        var len = queue.length;

        for (var i = 0; i < len && i < queue.length; i++)
        {
            if (!s.isActive() || !s.manager)
            {
                break;
            }

            var event = queue[i];

            if (!event)
            {
                continue;
            }

            var code = event.keyCode;
            var key = (Number.isInteger(code) && code >= 0 && Object.hasOwn(s.keys, code))
                ? s.keys[code]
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

            if (code === s.prevCode && event.timeStamp === s.prevTime && event.type === s.prevType)
            {
                continue;
            }

            s.prevCode = code;
            s.prevTime = event.timeStamp;
            s.prevType = event.type;

            if (event.type === 'keydown')
            {
                if (key)
                {
                    repeat = key.isDown;
                    key.onDown(event);
                }

                if (!event.cancelled && s.isActive() && (!key || !repeat))
                {
                    s.emit(Events.ANY_KEY_DOWN, event);
                }
            }
            else
            {
                if (key)
                {
                    key.onUp(event);
                }

                if (!event.cancelled && s.isActive())
                {
                    s.emit(Events.ANY_KEY_UP, event);
                }
            }

            if (event.cancelled === 1)
            {
                event.cancelled = 0;
            }
        }
    },

    resetKeys ()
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

    shutdown ()
    {
        var s = this;
        var managerEvents = s._managerEvents;
        var inputPlugin = s.sceneInputPlugin;
        var game = s.game;
        var scene = s.scene;

        if (!managerEvents && inputPlugin && inputPlugin.manager && inputPlugin.manager.events)
        {
            managerEvents = inputPlugin.manager.events;
        }

        s._managerEvents = null;
        s._started = false;

        var g = slimUnsupported.createGuard();

        g.run(s.removeAllKeys, s, true);
        g.run(s.removeAllListeners, s);
        g.off(managerEvents, InputEvents.MANAGER_PROCESS, s.update, s);
        g.off(inputPlugin && inputPlugin.pluginEvents, InputEvents.SHUTDOWN, s.shutdown, s);
        g.off(game && game.events, GameEvents.BLUR, s.resetKeys, s);
        g.off(scene && scene.sys && scene.sys.events, [
            SceneEvents.PAUSE, s.resetKeys,
            SceneEvents.SLEEP, s.resetKeys
        ], s);

        g.rethrow();
    },

    destroy ()
    {
        var s = this;

        if (s._destroying || s._destroyed)
        {
            return;
        }

        s._destroying = true;

        var g = slimUnsupported.createGuard();

        try
        {
            g.off(s.sceneInputPlugin && s.sceneInputPlugin.pluginEvents, [
                InputEvents.BOOT, s.boot,
                InputEvents.START, s.start,
                InputEvents.DESTROY, s.destroy
            ], s);

            g.run(s.shutdown, s);
        }
        finally
        {
            s._started = false;
            s._destroyed = true;
            s._destroying = false;
            s.keys = [];
            s._managerEvents = s.game = s.scene = s.settings = s.sceneInputPlugin = s.manager = null;
        }

        g.rethrow();
    },

    time: {

        get ()
        {
            return (this.sceneInputPlugin && this.sceneInputPlugin.manager)
                ? this.sceneInputPlugin.manager.time
                : 0;
        }

    }

});

for (let m of [ 'on', 'addListener', 'once' ])
{
    KeyboardPlugin.prototype[m] = function (event, fn, context)
    {
        assertSupportedKeyEvent(m, event);
        return EventEmitter.prototype[m].call(this, event, fn, context);
    };
}

slimUnsupported.attachPruned(
    KeyboardPlugin.prototype,
    'Input.Keyboard.KeyboardPlugin',
    'getCaptures enableGlobalCapture disableGlobalCapture clearCaptures createCursorKeys addKeys createCombo checkDown'
);

InputPluginCache.register('KeyboardPlugin', KeyboardPlugin, 'keyboard', 'keyboard', 'inputKeyboard');

module.exports = KeyboardPlugin;
