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

function dispatchMouse (mgr, event, method, type, move)
{
    var mousePointer = mgr.mousePointer;

    if (!mousePointer)
    {
        return;
    }

    mousePointer[method](event);

    if (move)
    {
        mousePointer.updateMotion();
    }

    mgr.activePointer = mousePointer;
    mgr.updateInputPlugins(type, mgr.mousePointerContainer);
}

function dispatchTouchEnd (mgr, event, method, type)
{
    var pointers = mgr.pointers;
    var changed = [];

    for (var c = 0; c < event.changedTouches.length; c++)
    {
        var changedTouch = event.changedTouches[c];

        for (var i = 1; i < pointers.length; i++)
        {
            var pointer = pointers[i];

            if (pointer.active && pointer.identifier === changedTouch.identifier)
            {
                pointer[method](changedTouch, event);
                changed.push(pointer);
                break;
            }
        }
    }

    mgr.updateInputPlugins(type, changed);
}

var InputManager = new Class({

    initialize:

    function InputManager (game, config)
    {
        var s = this;

        s.game = game;
        s.scaleManager = s.canvas = undefined;
        s.config = config;
        s.enabled = s.isOver = s.globalTopOnly = true;
        s.events = new EventEmitter();
        s.defaultCursor = '';

        s.keyboard = config.inputKeyboard ? new Keyboard(s) : null;
        s.mouse = config.inputMouse ? new Mouse(s) : null;
        s.touch = config.inputTouch ? new Touch(s) : null;

        s.pointers = [];
        s.pointersTotal = config.inputActivePointers;

        for (var i = 0; i <= s.pointersTotal; i++)
        {
            var pointer = new Pointer(s, i);
            pointer.smoothFactor = config.inputSmoothFactor;
            s.pointers.push(pointer);
        }

        s.mousePointer = config.inputMouse ? s.pointers[0] : null;
        s.activePointer = s.pointers[0];
        s.time = 0;
        s._tempSkip = s._booted = s._booting = s._destroying = s._destroyed = false;
        s.mousePointerContainer = [ s.mousePointer ];

        game.events.once(GameEvents.BOOT, s.boot, s);
    },

    boot ()
    {
        var s = this;

        if (s._booted || s._booting || s._destroyed || s._destroying || !s.game)
        {
            return;
        }

        var game = s.game;
        var events = game.events;

        function rollback ()
        {
            var g = slimUnsupported.createGuard();

            g.off(events, [
                GameEvents.PRE_RENDER, s.preRender,
                GameEvents.DESTROY, s.destroy
            ], s);
        }

        s._booting = true;

        try
        {
            s.canvas = game.canvas;
            s.scaleManager = game.scale;

            s.events.emit(Events.MANAGER_BOOT);

            if (s._destroyed || s._destroying || !s.game)
            {
                rollback();
                return;
            }

            events.on(GameEvents.PRE_RENDER, s.preRender, s);

            if (s._destroyed || s._destroying || !s.game)
            {
                rollback();
                return;
            }

            events.once(GameEvents.DESTROY, s.destroy, s);

            if (s._destroyed || s._destroying || !s.game)
            {
                rollback();
                return;
            }

            s._booted = true;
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
    },

    setCanvasOver (event)
    {
        this.isOver = true;
        this.events.emit(Events.GAME_OVER, event);
    },

    setCanvasOut (event)
    {
        this.isOver = false;
        this.events.emit(Events.GAME_OUT, event);
    },

    preRender ()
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

    setDefaultCursor (cursor)
    {
        this.defaultCursor = cursor;

        if (this.canvas && this.canvas.style.cursor !== cursor)
        {
            this.canvas.style.cursor = cursor;
        }
    },

    resetCursor (interactiveObject, forceReset)
    {
        if ((forceReset || (interactiveObject && interactiveObject.cursor)) && this.canvas)
        {
            this.canvas.style.cursor = this.defaultCursor;
        }
    },

    addPointer (quantity)
    {
        if (quantity === undefined) { quantity = 1; }

        var output = [];

        if (this.pointersTotal + quantity > 10)
        {
            quantity = 10 - this.pointersTotal;
        }

        for (var i = 0; i < quantity; i++)
        {
            var pointer = new Pointer(this, this.pointers.length);

            pointer.smoothFactor = this.config.inputSmoothFactor;

            this.pointers.push(pointer);
            this.pointersTotal++;
            output.push(pointer);
        }

        return output;
    },

    updateInputPlugins (type, pointers)
    {
        if (this._destroyed || !this.game || !this.game.scene)
        {
            return;
        }

        var scenes = this.game.scene.getScenes(false, true);

        this._tempSkip = false;

        for (var i = 0; i < scenes.length; i++)
        {
            if (this._destroyed || !this.game)
            {
                return;
            }

            var scene = scenes[i];

            if (scene && scene.sys && scene.sys.input)
            {
                var capture = scene.sys.input.update(type, pointers);

                if (this._destroyed || !this.game || (capture && this.globalTopOnly) || this._tempSkip)
                {
                    return;
                }
            }
        }
    },

    onTouchStart (event)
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

    onTouchMove (event)
    {
        if (this._destroyed || !this.pointers)
        {
            return;
        }

        var pointers = this.pointers;
        var changed = [];

        for (var c = 0; c < event.changedTouches.length; c++)
        {
            if (this._destroyed || !this.pointers)
            {
                return;
            }

            var changedTouch = event.changedTouches[c];

            for (var i = 1; i < pointers.length; i++)
            {
                if (this._destroyed || !this.pointers)
                {
                    return;
                }

                var pointer = pointers[i];

                if (pointer && pointer.active && pointer.identifier === changedTouch.identifier)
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

                    if (this._destroyed || !pointer.manager)
                    {
                        return;
                    }

                    if (this.isOver)
                    {
                        pointer.touchmove(changedTouch, event);

                        if (this._destroyed || !pointer.manager)
                        {
                            return;
                        }

                        this.activePointer = pointer;
                        changed.push(pointer);
                    }

                    break;
                }
            }
        }

        if (this._destroyed)
        {
            return;
        }

        this.updateInputPlugins(CONST.TOUCH_MOVE, changed);
    },

    onTouchEnd (event)
    {
        dispatchTouchEnd(this, event, 'touchend', CONST.TOUCH_END);
    },

    onTouchCancel (event)
    {
        dispatchTouchEnd(this, event, 'touchcancel', CONST.TOUCH_CANCEL);
    },

    onMouseDown (event)
    {
        dispatchMouse(this, event, 'down', CONST.MOUSE_DOWN, true);
    },

    onMouseMove (event)
    {
        dispatchMouse(this, event, 'move', CONST.MOUSE_MOVE, true);
    },

    onMouseUp (event)
    {
        dispatchMouse(this, event, 'up', CONST.MOUSE_UP, true);
    },

    onMouseWheel (event)
    {
        dispatchMouse(this, event, 'wheel', CONST.MOUSE_WHEEL, false);
    },

    onPointerLockChange (event)
    {
        var isLocked = this.mouse ? this.mouse.locked : false;

        if (this.mousePointer)
        {
            this.mousePointer.locked = isLocked;
        }

        this.events.emit(Events.POINTERLOCK_CHANGE, event, isLocked);
    },

    transformPointer (pointer, pageX, pageY, wasMove)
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

    destroy ()
    {
        var s = this;

        if (s._destroying || s._destroyed)
        {
            return;
        }

        s._destroying = s._destroyed = true;

        var game = s.game;
        var subs = [ s.keyboard, s.mouse, s.touch ].concat(s.pointers);
        var g = slimUnsupported.createGuard();

        try
        {
            g.run(s.events.removeAllListeners, s.events);

            g.off(game && game.events, [
                GameEvents.BOOT, s.boot,
                GameEvents.PRE_RENDER, s.preRender,
                GameEvents.DESTROY, s.destroy
            ], s);

            for (var sub of subs)
            {
                if (sub) { g.run(sub.destroy, sub); }
            }
        }
        finally
        {
            s.enabled = s._booted = s._destroying = false;
            s.pointers = [];
            s.mousePointerContainer = [];
            s.mousePointer = s.activePointer = s.keyboard = s.mouse =
                s.touch = s.canvas = s.scaleManager = s.game = null;
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    InputManager.prototype,
    'Input.InputManager',
    'setCursor inputCandidate hitTest pointWithinHitArea pointWithinInteractiveObject'
);

module.exports = InputManager;
