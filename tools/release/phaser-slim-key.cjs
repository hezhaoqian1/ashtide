/**
 * Slim Input.Keyboard.Key for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `input/keyboard/keys/Key.js`:
 * 1. Uses `phaser/src/events/EventEmitter.js` cleanly for browser bundling (avoiding bare
 *    `eventemitter3` CJS imports) and deduplicates constructor field setup via `reset()` and
 *    single-path `Events.DOWN` emission in `onDown()`.
 * 2. Preserves 100% live properties & methods (`plugin`, `keyCode`, `originalEvent`, `enabled`,
 *    `isDown`, `isUp`, `altKey`, `ctrlKey`, `shiftKey`, `metaKey`, `location`, `timeDown`,
 *    `duration`, `timeUp`, `emitOnRepeat`, `repeats`, `_justDown`, `_justUp`, `_tick`,
 *    `setEmitOnRepeat`, `onDown`, `onUp`, `reset`, `getDuration`, `destroy`).
 * 3. Fixes stock `getDuration()` TypeError crash when `isDown` is true after detachment
 *    (`KeyboardPlugin.removeKey` / `destroy()`) and guarantees idempotent, leak-free `destroy()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/input/keyboard/events/index.js');

var Key = new Class({

    Extends: EventEmitter,

    initialize:

    function Key (plugin, keyCode)
    {
        EventEmitter.call(this);

        this.plugin = plugin;
        this.keyCode = keyCode;
        this.originalEvent = undefined;
        this.enabled = true;
        this.location = 0;
        this.emitOnRepeat = false;

        this.reset();
    },

    setEmitOnRepeat (value)
    {
        this.emitOnRepeat = value;

        return this;
    },

    onDown (event)
    {
        this.originalEvent = event;

        if (!this.enabled) return;

        this.altKey = event.altKey;
        this.ctrlKey = event.ctrlKey;
        this.shiftKey = event.shiftKey;
        this.metaKey = event.metaKey;
        this.location = event.location;
        this.repeats++;

        if (!this.isDown)
        {
            this.isDown = this._justDown = true;
            this.isUp = this._justUp = false;
            this.timeDown = event.timeStamp;
            this.duration = 0;
        }
        else if (!this.emitOnRepeat)
        {
            return;
        }

        this.emit(Events.DOWN, this, event);
    },

    onUp (event)
    {
        this.originalEvent = event;

        if (!this.enabled) return;

        this.isDown = this._justDown = false;
        this.isUp = this._justUp = true;
        this.timeUp = event.timeStamp;
        this.duration = this.timeUp - this.timeDown;
        this.repeats = 0;
        this._tick = -1;

        this.emit(Events.UP, this, event);
    },

    reset ()
    {
        this.isDown = this.altKey = this.ctrlKey = this.shiftKey = this.metaKey = this._justDown = this._justUp = false;
        this.isUp = true;
        this.timeDown = this.duration = this.timeUp = this.repeats = 0;
        this._tick = -1;

        return this;
    },

    getDuration ()
    {
        var loop = this.isDown && this.plugin?.game?.loop;

        return loop ? loop.time - this.timeDown : 0;
    },

    destroy ()
    {
        this.originalEvent = this.plugin = null;
        this.removeAllListeners();
    }

});

module.exports = Key;
