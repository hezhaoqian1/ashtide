/**
 * Slim Input.InputManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide handles all scene-level keyboard, mouse, wheel, and multi-touch pointer events directly
 * without Phaser per-GameObject hit testing or interactive cursor overrides.
 *
 * Compared to stock Phaser 3.90 `input/InputManager.js` (~9.8 kB code), this:
 * 1. Eliminates 2 cold-boot `TransformMatrix` allocations (`_tempMatrix`, `_tempMatrix2`),
 *    `_tempPoint`/`_tempHitTest`, and `InputManager`'s `TransformXY` usage.
 * 2. Prunes 5 unused GameObject hit-test / interactive cursor methods (`setCursor`,
 *    `inputCandidate`, `hitTest`, `pointWithinHitArea`, `pointWithinInteractiveObject`) with
 *    fail-loud errors.
 * 3. Preserves exact `boot`, `setCanvasOver`, `setCanvasOut`, `preRender`, `setDefaultCursor`,
 *    `resetCursor`, `addPointer`, `updateInputPlugins`, `onTouchStart`, `onTouchMove`,
 *    `onTouchEnd`, `onTouchCancel`, `onMouseDown`, `onMouseMove`, `onMouseUp`, `onMouseWheel`,
 *    `onPointerLockChange`, `transformPointer`, and idempotent `destroy()` with targeted listener cleanup.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/input/const.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/input/events/index.js');
var GameEvents = require('phaser/src/core/events/index.js');
var Keyboard = require('phaser/src/input/keyboard/KeyboardManager.js');
var Mouse = require('phaser/src/input/mouse/MouseManager.js');
var Pointer = require('phaser/src/input/Pointer.js');
var Touch = require('phaser/src/input/touch/TouchManager.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var InputManager = new Class({

    initialize:

    function InputManager (game, config)
    {
        this.game = game;
        this.scaleManager = undefined;
        this.canvas = undefined;
        this.config = config;
        this.enabled = true;
        this.events = new EventEmitter();
        this.isOver = true;
        this.defaultCursor = '';

        this.keyboard = (config.inputKeyboard) ? new Keyboard(this) : null;
        this.mouse = (config.inputMouse) ? new Mouse(this) : null;
        this.touch = (config.inputTouch) ? new Touch(this) : null;

        this.pointers = [];
        this.pointersTotal = config.inputActivePointers;

        for (var i = 0; i <= this.pointersTotal; i++)
        {
            var pointer = new Pointer(this, i);
            pointer.smoothFactor = config.inputSmoothFactor;
            this.pointers.push(pointer);
        }

        this.mousePointer = (config.inputMouse) ? this.pointers[0] : null;
        this.activePointer = this.pointers[0];
        this.globalTopOnly = true;
        this.time = 0;
        this._tempSkip = false;
        this.mousePointerContainer = [ this.mousePointer ];
        this._destroyed = false;

        game.events.once(GameEvents.BOOT, this.boot, this);
    },

    boot: function ()
    {
        if (this._destroyed || !this.game)
        {
            return;
        }

        var game = this.game;
        var events = game.events;

        this.canvas = game.canvas;
        this.scaleManager = game.scale;

        this.events.emit(Events.MANAGER_BOOT);

        if (this._destroyed || !this.game)
        {
            return;
        }

        events.on(GameEvents.PRE_RENDER, this.preRender, this);
        events.once(GameEvents.DESTROY, this.destroy, this);
    },

    setCanvasOver: function (event)
    {
        this.isOver = true;
        this.events.emit(Events.GAME_OVER, event);
    },

    setCanvasOut: function (event)
    {
        this.isOver = false;
        this.events.emit(Events.GAME_OUT, event);
    },

    preRender: function ()
    {
        if (this._destroyed || !this.game || !this.game.loop || !this.game.scene)
        {
            return;
        }

        var time = this.game.loop.now;
        var delta = this.game.loop.delta;
        var scenes = this.game.scene.getScenes(true, true);

        this.time = time;

        this.events.emit(Events.MANAGER_UPDATE);

        if (this._destroyed)
        {
            return;
        }

        for (var i = 0; i < scenes.length; i++)
        {
            if (this._destroyed)
            {
                return;
            }

            var scene = scenes[i];

            if (scene.sys.input && scene.sys.input.updatePoll(time, delta) && this.globalTopOnly)
            {
                return;
            }
        }
    },

    setDefaultCursor: function (cursor)
    {
        this.defaultCursor = cursor;

        if (this.canvas && this.canvas.style.cursor !== cursor)
        {
            this.canvas.style.cursor = cursor;
        }
    },

    resetCursor: function (interactiveObject, forceReset)
    {
        if ((forceReset || (interactiveObject && interactiveObject.cursor)) && this.canvas)
        {
            this.canvas.style.cursor = this.defaultCursor;
        }
    },

    addPointer: function (quantity)
    {
        if (quantity === undefined) { quantity = 1; }

        var output = [];

        if (this.pointersTotal + quantity > 10)
        {
            quantity = 10 - this.pointersTotal;
        }

        for (var i = 0; i < quantity; i++)
        {
            var id = this.pointers.length;
            var pointer = new Pointer(this, id);

            pointer.smoothFactor = this.config.inputSmoothFactor;

            this.pointers.push(pointer);
            this.pointersTotal++;
            output.push(pointer);
        }

        return output;
    },

    updateInputPlugins: function (type, pointers)
    {
        if (this._destroyed || !this.game || !this.game.scene)
        {
            return;
        }

        var scenes = this.game.scene.getScenes(false, true);

        this._tempSkip = false;

        for (var i = 0; i < scenes.length; i++)
        {
            var scene = scenes[i];

            if (scene.sys.input)
            {
                var capture = scene.sys.input.update(type, pointers);

                if ((capture && this.globalTopOnly) || this._tempSkip)
                {
                    return;
                }
            }
        }
    },

    onTouchStart: function (event)
    {
        var pointers = this.pointers;
        var changed = [];

        for (var c = 0; c < event.changedTouches.length; c++)
        {
            var changedTouch = event.changedTouches[c];

            for (var i = 1; i < pointers.length; i++)
            {
                var pointer = pointers[i];

                if (!pointer.active)
                {
                    pointer.touchstart(changedTouch, event);
                    this.activePointer = pointer;
                    changed.push(pointer);
                    break;
                }
            }
        }

        this.updateInputPlugins(CONST.TOUCH_START, changed);
    },

    onTouchMove: function (event)
    {
        var pointers = this.pointers;
        var changed = [];

        for (var c = 0; c < event.changedTouches.length; c++)
        {
            var changedTouch = event.changedTouches[c];

            for (var i = 1; i < pointers.length; i++)
            {
                var pointer = pointers[i];

                if (pointer.active && pointer.identifier === changedTouch.identifier)
                {
                    var element = (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function')
                        ? document.elementFromPoint(changedTouch.clientX, changedTouch.clientY)
                        : this.canvas;
                    var overCanvas = element === this.canvas;

                    if (!this.isOver && overCanvas)
                    {
                        this.setCanvasOver(event);
                    }
                    else if (this.isOver && !overCanvas)
                    {
                        this.setCanvasOut(event);
                    }

                    if (this.isOver)
                    {
                        pointer.touchmove(changedTouch, event);
                        this.activePointer = pointer;
                        changed.push(pointer);
                    }

                    break;
                }
            }
        }

        this.updateInputPlugins(CONST.TOUCH_MOVE, changed);
    },

    onTouchEnd: function (event)
    {
        var pointers = this.pointers;
        var changed = [];

        for (var c = 0; c < event.changedTouches.length; c++)
        {
            var changedTouch = event.changedTouches[c];

            for (var i = 1; i < pointers.length; i++)
            {
                var pointer = pointers[i];

                if (pointer.active && pointer.identifier === changedTouch.identifier)
                {
                    pointer.touchend(changedTouch, event);
                    changed.push(pointer);
                    break;
                }
            }
        }

        this.updateInputPlugins(CONST.TOUCH_END, changed);
    },

    onTouchCancel: function (event)
    {
        var pointers = this.pointers;
        var changed = [];

        for (var c = 0; c < event.changedTouches.length; c++)
        {
            var changedTouch = event.changedTouches[c];

            for (var i = 1; i < pointers.length; i++)
            {
                var pointer = pointers[i];

                if (pointer.active && pointer.identifier === changedTouch.identifier)
                {
                    pointer.touchcancel(changedTouch, event);
                    changed.push(pointer);
                    break;
                }
            }
        }

        this.updateInputPlugins(CONST.TOUCH_CANCEL, changed);
    },

    onMouseDown: function (event)
    {
        var mousePointer = this.mousePointer;

        if (!mousePointer)
        {
            return;
        }

        mousePointer.down(event);
        mousePointer.updateMotion();
        this.activePointer = mousePointer;

        this.updateInputPlugins(CONST.MOUSE_DOWN, this.mousePointerContainer);
    },

    onMouseMove: function (event)
    {
        var mousePointer = this.mousePointer;

        if (!mousePointer)
        {
            return;
        }

        mousePointer.move(event);
        mousePointer.updateMotion();
        this.activePointer = mousePointer;

        this.updateInputPlugins(CONST.MOUSE_MOVE, this.mousePointerContainer);
    },

    onMouseUp: function (event)
    {
        var mousePointer = this.mousePointer;

        if (!mousePointer)
        {
            return;
        }

        mousePointer.up(event);
        mousePointer.updateMotion();
        this.activePointer = mousePointer;

        this.updateInputPlugins(CONST.MOUSE_UP, this.mousePointerContainer);
    },

    onMouseWheel: function (event)
    {
        var mousePointer = this.mousePointer;

        if (!mousePointer)
        {
            return;
        }

        mousePointer.wheel(event);
        this.activePointer = mousePointer;

        this.updateInputPlugins(CONST.MOUSE_WHEEL, this.mousePointerContainer);
    },

    onPointerLockChange: function (event)
    {
        var isLocked = this.mouse ? this.mouse.locked : false;

        if (this.mousePointer)
        {
            this.mousePointer.locked = isLocked;
        }

        this.events.emit(Events.POINTERLOCK_CHANGE, event, isLocked);
    },

    transformPointer: function (pointer, pageX, pageY, wasMove)
    {
        if (!this.scaleManager || !pointer)
        {
            return;
        }

        var p0 = pointer.position;
        var p1 = pointer.prevPosition;

        p1.x = p0.x;
        p1.y = p0.y;

        var x = this.scaleManager.transformX(pageX);
        var y = this.scaleManager.transformY(pageY);
        var a = pointer.smoothFactor;

        if (!wasMove || a === 0)
        {
            p0.x = x;
            p0.y = y;
        }
        else
        {
            p0.x = x * a + p1.x * (1 - a);
            p0.y = y * a + p1.y * (1 - a);
        }
    },

    destroy: function ()
    {
        if (this._destroyed)
        {
            return;
        }

        this._destroyed = true;

        var game = this.game;
        var keyboard = this.keyboard;
        var mouse = this.mouse;
        var touch = this.touch;
        var pointers = this.pointers;

        var hasErr = false;
        var firstErr;
        var recordErr = function (err)
        {
            if (!hasErr)
            {
                hasErr = true;
                firstErr = err;
            }
        };
        var safeDestroy = function (target)
        {
            if (target)
            {
                try
                {
                    target.destroy();
                }
                catch (err)
                {
                    recordErr(err);
                }
            }
        };

        try
        {
            try
            {
                this.events.removeAllListeners();
            }
            catch (err)
            {
                recordErr(err);
            }

            if (game && game.events)
            {
                try
                {
                    game.events.off(GameEvents.BOOT, this.boot, this);
                    game.events.off(GameEvents.PRE_RENDER, this.preRender, this);
                    game.events.off(GameEvents.DESTROY, this.destroy, this);
                }
                catch (err)
                {
                    recordErr(err);
                }
            }

            safeDestroy(keyboard);
            safeDestroy(mouse);
            safeDestroy(touch);

            for (var i = 0; i < pointers.length; i++)
            {
                safeDestroy(pointers[i]);
            }
        }
        finally
        {
            this.pointers = [];
            this.mousePointer = null;
            this.activePointer = null;
            this.mousePointerContainer = [];
            this.keyboard = null;
            this.mouse = null;
            this.touch = null;
            this.canvas = null;
            this.scaleManager = null;
            this.game = null;
        }

        if (hasErr)
        {
            throw firstErr;
        }
    }

});

slimUnsupported.attachPruned(
    InputManager.prototype,
    'Input.InputManager',
    'setCursor inputCandidate hitTest pointWithinHitArea pointWithinInteractiveObject'
);

module.exports = InputManager;
