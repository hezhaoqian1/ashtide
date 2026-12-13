/**
 * Slim Input.Pointer for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide consumes mouse and multi-touch pointer coordinates, button state, wheel deltas, and
 * touch lifecycle flags without Phaser's smoothed motion velocity/angle polling or gesture
 * distance/duration/interpolation helpers.
 *
 * Compared to stock Phaser 3.90 `input/Pointer.js` (~8.5 kB code), this:
 * 1. Drops 4 unused math dependencies (`AngleBetween`, `DistanceBetween`, `FuzzyEqual`,
 *    `SmoothStepInterpolation`) and turns per-event/per-frame `updateMotion()` into a fast no-op.
 * 2. Preserves all pointer properties, mouse (`down`/`move`/`up`/`wheel`), multi-touch
 *    (`touchstart`/`touchmove`/`touchend`/`touchcancel`), all 11 button query methods,
 *    `updateWorldPoint`, `positionToCamera`, `reset`, idempotent `destroy()`, and `x`/`y`/`time`
 *    accessors with exact stock Phaser semantics.
 * 3. Fails loudly if pruned gesture helpers (`getDistance`, `getDistanceX`, `getDistanceY`,
 *    `getDuration`, `getAngle`, `getInterpolatedPosition`) are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var OS = require('phaser/src/device/OS.js');
var Vector2 = require('./phaser-slim-vector2.cjs');

var _tempPoint = { x: 0, y: 0 };

function unsupportedSlimPointer (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Input.Pointer.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable Pointer gesture distance/angle/duration/interpolation helpers.'
    );
}

var Pointer = new Class({

    initialize:

    function Pointer (manager, id)
    {
        this.manager = manager;
        this.id = id;
        this.event = undefined;
        this.downElement = undefined;
        this.upElement = undefined;
        this.camera = null;
        this.button = 0;
        this.buttons = 0;
        this.position = new Vector2();
        this.prevPosition = new Vector2();
        this.midPoint = new Vector2(-1, -1);
        this.velocity = new Vector2();
        this.angle = 0;
        this.distance = 0;
        this.smoothFactor = 0;
        this.motionFactor = 0.2;
        this.worldX = 0;
        this.worldY = 0;
        this.moveTime = 0;
        this.downX = 0;
        this.downY = 0;
        this.downTime = 0;
        this.upX = 0;
        this.upY = 0;
        this.upTime = 0;
        this.primaryDown = false;
        this.isDown = false;
        this.wasTouch = false;
        this.wasCanceled = false;
        this.movementX = 0;
        this.movementY = 0;
        this.identifier = 0;
        this.pointerId = null;
        this.active = (id === 0);
        this.locked = false;
        this.deltaX = 0;
        this.deltaY = 0;
        this.deltaZ = 0;
    },

    updateWorldPoint: function (camera)
    {
        var temp = camera.getWorldPoint(this.x, this.y, _tempPoint);

        this.worldX = temp.x;
        this.worldY = temp.y;

        return this;
    },

    positionToCamera: function (camera, output)
    {
        return camera.getWorldPoint(this.x, this.y, output);
    },

    updateMotion: function () {},

    up: function (event)
    {
        if ('buttons' in event)
        {
            this.buttons = event.buttons;
        }

        this.event = event;
        this.button = event.button;
        this.upElement = event.target;

        this.manager.transformPointer(this, event.pageX, event.pageY, false);

        if (event.button === 0)
        {
            this.primaryDown = false;
            this.upX = this.x;
            this.upY = this.y;
        }

        if (this.buttons === 0)
        {
            this.isDown = false;
            this.upTime = event.timeStamp;
            this.wasTouch = false;
        }
    },

    down: function (event)
    {
        if ('buttons' in event)
        {
            this.buttons = event.buttons;
        }

        this.event = event;
        this.button = event.button;
        this.downElement = event.target;

        this.manager.transformPointer(this, event.pageX, event.pageY, false);

        if (event.button === 0)
        {
            this.primaryDown = true;
            this.downX = this.x;
            this.downY = this.y;
        }

        if (OS.macOS && event.ctrlKey)
        {
            this.buttons = 2;
            this.primaryDown = false;
        }

        if (!this.isDown)
        {
            this.isDown = true;
            this.downTime = event.timeStamp;
        }

        this.wasTouch = false;
    },

    move: function (event)
    {
        if ('buttons' in event)
        {
            this.buttons = event.buttons;
        }

        this.event = event;

        this.manager.transformPointer(this, event.pageX, event.pageY, true);

        if (this.locked)
        {
            this.movementX = event.movementX || event.mozMovementX || event.webkitMovementX || 0;
            this.movementY = event.movementY || event.mozMovementY || event.webkitMovementY || 0;
        }

        this.moveTime = event.timeStamp;
        this.wasTouch = false;
    },

    wheel: function (event)
    {
        if ('buttons' in event)
        {
            this.buttons = event.buttons;
        }

        this.event = event;

        this.manager.transformPointer(this, event.pageX, event.pageY, false);

        this.deltaX = event.deltaX;
        this.deltaY = event.deltaY;
        this.deltaZ = event.deltaZ;
        this.wasTouch = false;
    },

    touchstart: function (touch, event)
    {
        if (touch['pointerId'])
        {
            this.pointerId = touch.pointerId;
        }

        this.identifier = touch.identifier;
        this.target = touch.target;
        this.active = true;
        this.buttons = 1;
        this.event = event;
        this.downElement = touch.target;

        this.manager.transformPointer(this, touch.pageX, touch.pageY, false);

        this.primaryDown = true;
        this.downX = this.x;
        this.downY = this.y;
        this.downTime = event.timeStamp;
        this.isDown = true;
        this.wasTouch = true;
        this.wasCanceled = false;
    },

    touchmove: function (touch, event)
    {
        this.event = event;

        this.manager.transformPointer(this, touch.pageX, touch.pageY, true);

        this.moveTime = event.timeStamp;
        this.wasTouch = true;
    },

    touchend: function (touch, event)
    {
        this.buttons = 0;
        this.event = event;
        this.upElement = touch.target;

        this.manager.transformPointer(this, touch.pageX, touch.pageY, false);

        this.primaryDown = false;
        this.upX = this.x;
        this.upY = this.y;
        this.upTime = event.timeStamp;
        this.isDown = false;
        this.wasTouch = true;
        this.wasCanceled = false;
        this.active = false;
    },

    touchcancel: function (touch, event)
    {
        this.buttons = 0;
        this.event = event;
        this.upElement = touch.target;

        this.manager.transformPointer(this, touch.pageX, touch.pageY, false);

        this.primaryDown = false;
        this.upX = this.x;
        this.upY = this.y;
        this.upTime = event.timeStamp;
        this.isDown = false;
        this.wasTouch = true;
        this.wasCanceled = true;
        this.active = false;
    },

    noButtonDown: function () { return (this.buttons === 0); },
    leftButtonDown: function () { return (this.buttons & 1) ? true : false; },
    rightButtonDown: function () { return (this.buttons & 2) ? true : false; },
    middleButtonDown: function () { return (this.buttons & 4) ? true : false; },
    backButtonDown: function () { return (this.buttons & 8) ? true : false; },
    forwardButtonDown: function () { return (this.buttons & 16) ? true : false; },

    leftButtonReleased: function () { return this.buttons === 0 ? (this.button === 0 && !this.isDown) : this.button === 0; },
    rightButtonReleased: function () { return this.buttons === 0 ? (this.button === 2 && !this.isDown) : this.button === 2; },
    middleButtonReleased: function () { return this.buttons === 0 ? (this.button === 1 && !this.isDown) : this.button === 1; },
    backButtonReleased: function () { return this.buttons === 0 ? (this.button === 3 && !this.isDown) : this.button === 3; },
    forwardButtonReleased: function () { return this.buttons === 0 ? (this.button === 4 && !this.isDown) : this.button === 4; },

    getDistance: function () { unsupportedSlimPointer('getDistance'); },
    getDistanceX: function () { unsupportedSlimPointer('getDistanceX'); },
    getDistanceY: function () { unsupportedSlimPointer('getDistanceY'); },
    getDuration: function () { unsupportedSlimPointer('getDuration'); },
    getAngle: function () { unsupportedSlimPointer('getAngle'); },
    getInterpolatedPosition: function () { unsupportedSlimPointer('getInterpolatedPosition'); },

    reset: function ()
    {
        this.event = null;
        this.downElement = null;
        this.upElement = null;
        this.target = null;

        this.button = 0;
        this.buttons = 0;

        if (this.position) { this.position.set(0, 0); }
        if (this.prevPosition) { this.prevPosition.set(0, 0); }
        if (this.midPoint) { this.midPoint.set(-1, -1); }
        if (this.velocity) { this.velocity.set(0, 0); }

        this.angle = 0;
        this.distance = 0;
        this.worldX = 0;
        this.worldY = 0;
        this.downX = 0;
        this.downY = 0;
        this.upX = 0;
        this.upY = 0;
        this.moveTime = 0;
        this.upTime = 0;
        this.downTime = 0;
        this.primaryDown = false;
        this.isDown = false;
        this.wasTouch = false;
        this.wasCanceled = false;
        this.movementX = 0;
        this.movementY = 0;
        this.identifier = 0;
        this.pointerId = null;
        this.deltaX = 0;
        this.deltaY = 0;
        this.deltaZ = 0;

        this.active = (this.id === 0);
    },

    destroy: function ()
    {
        this.camera = null;
        this.manager = null;
        this.position = null;
        this.prevPosition = null;
        this.midPoint = null;
        this.velocity = null;
        this.event = null;
        this.downElement = null;
        this.upElement = null;
        this.target = null;
    },

    x: {
        get: function () { return this.position.x; },
        set: function (value) { this.position.x = value; }
    },

    y: {
        get: function () { return this.position.y; },
        set: function (value) { this.position.y = value; }
    },

    time: {
        get: function () { return (this.event) ? this.event.timeStamp : 0; }
    }

});

module.exports = Pointer;
