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
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var _tempPoint = { x: 0, y: 0 };

function resetState (s)
{
    s.button = s.buttons = s.angle = s.distance = s.worldX = s.worldY =
        s.moveTime = s.downX = s.downY = s.downTime = s.upX = s.upY = s.upTime =
        s.movementX = s.movementY = s.identifier = s.deltaX = s.deltaY = s.deltaZ = 0;
    s.primaryDown = s.isDown = s.wasTouch = s.wasCanceled = false;
    s.pointerId = null;
    s.active = (s.id === 0);
}

function endTouch (s, touch, event, canceled)
{
    s.buttons = 0;
    s.event = event;
    s.upElement = touch.target;

    s.manager.transformPointer(s, touch.pageX, touch.pageY, false);

    s.primaryDown = s.isDown = s.active = false;
    s.upX = s.x;
    s.upY = s.y;
    s.upTime = event.timeStamp;
    s.wasTouch = true;
    s.wasCanceled = canceled;
}

var Pointer = new Class({

    initialize:

    function Pointer (manager, id)
    {
        var s = this;

        s.manager = manager;
        s.id = id;
        s.event = s.downElement = s.upElement = undefined;
        s.camera = null;
        s.position = new Vector2();
        s.prevPosition = new Vector2();
        s.midPoint = new Vector2(-1, -1);
        s.velocity = new Vector2();
        s.smoothFactor = 0;
        s.motionFactor = 0.2;
        s.locked = false;

        resetState(s);
    },

    updateWorldPoint (camera)
    {
        var temp = camera.getWorldPoint(this.x, this.y, _tempPoint);

        this.worldX = temp.x;
        this.worldY = temp.y;

        return this;
    },

    positionToCamera (camera, output)
    {
        return camera.getWorldPoint(this.x, this.y, output);
    },

    updateMotion () {},

    up (event)
    {
        var s = this;

        if ('buttons' in event) { s.buttons = event.buttons; }

        s.event = event;
        s.button = event.button;
        s.upElement = event.target;

        s.manager.transformPointer(s, event.pageX, event.pageY, false);

        if (event.button === 0)
        {
            s.primaryDown = false;
            s.upX = s.x;
            s.upY = s.y;
        }

        if (s.buttons === 0)
        {
            s.isDown = s.wasTouch = false;
            s.upTime = event.timeStamp;
        }
    },

    down (event)
    {
        var s = this;

        if ('buttons' in event) { s.buttons = event.buttons; }

        s.event = event;
        s.button = event.button;
        s.downElement = event.target;

        s.manager.transformPointer(s, event.pageX, event.pageY, false);

        if (event.button === 0)
        {
            s.primaryDown = true;
            s.downX = s.x;
            s.downY = s.y;
        }

        if (OS.macOS && event.ctrlKey)
        {
            s.buttons = 2;
            s.primaryDown = false;
        }

        if (!s.isDown)
        {
            s.isDown = true;
            s.downTime = event.timeStamp;
        }

        s.wasTouch = false;
    },

    move (event)
    {
        var s = this;

        if ('buttons' in event) { s.buttons = event.buttons; }

        s.event = event;

        s.manager.transformPointer(s, event.pageX, event.pageY, true);

        if (s.locked)
        {
            s.movementX = event.movementX || event.mozMovementX || event.webkitMovementX || 0;
            s.movementY = event.movementY || event.mozMovementY || event.webkitMovementY || 0;
        }

        s.moveTime = event.timeStamp;
        s.wasTouch = false;
    },

    wheel (event)
    {
        var s = this;

        if ('buttons' in event) { s.buttons = event.buttons; }

        s.event = event;

        s.manager.transformPointer(s, event.pageX, event.pageY, false);

        s.deltaX = event.deltaX;
        s.deltaY = event.deltaY;
        s.deltaZ = event.deltaZ;
        s.wasTouch = false;
    },

    touchstart (touch, event)
    {
        var s = this;

        if (touch.pointerId)
        {
            s.pointerId = touch.pointerId;
        }

        s.identifier = touch.identifier;
        s.target = s.downElement = touch.target;
        s.active = s.primaryDown = s.isDown = s.wasTouch = true;
        s.wasCanceled = false;
        s.buttons = 1;
        s.event = event;

        s.manager.transformPointer(s, touch.pageX, touch.pageY, false);

        s.downX = s.x;
        s.downY = s.y;
        s.downTime = event.timeStamp;
    },

    touchmove (touch, event)
    {
        this.event = event;
        this.manager.transformPointer(this, touch.pageX, touch.pageY, true);
        this.moveTime = event.timeStamp;
        this.wasTouch = true;
    },

    touchend (touch, event)
    {
        endTouch(this, touch, event, false);
    },

    touchcancel (touch, event)
    {
        endTouch(this, touch, event, true);
    },

    noButtonDown ()
    {
        return this.buttons === 0;
    },

    reset ()
    {
        var s = this;

        s.event = s.downElement = s.upElement = s.target = null;

        if (s.position) { s.position.set(0, 0); }
        if (s.prevPosition) { s.prevPosition.set(0, 0); }
        if (s.midPoint) { s.midPoint.set(-1, -1); }
        if (s.velocity) { s.velocity.set(0, 0); }

        resetState(s);
    },

    destroy ()
    {
        this.camera = this.manager = this.position = this.prevPosition = this.midPoint =
            this.velocity = this.event = this.downElement = this.upElement = this.target = null;
    },

    x: {
        get () { return this.position.x; },
        set (value) { this.position.x = value; }
    },

    y: {
        get () { return this.position.y; },
        set (value) { this.position.y = value; }
    },

    time: {
        get () { return this.event ? this.event.timeStamp : 0; }
    }

});

for (let [ name, mask, code ] of [
    [ 'left', 1, 0 ],
    [ 'right', 2, 2 ],
    [ 'middle', 4, 1 ],
    [ 'back', 8, 3 ],
    [ 'forward', 16, 4 ]
])
{
    Pointer.prototype[name + 'ButtonDown'] = function ()
    {
        return Boolean(this.buttons & mask);
    };

    Pointer.prototype[name + 'ButtonReleased'] = function ()
    {
        return this.button === code && (this.buttons !== 0 || !this.isDown);
    };
}

slimUnsupported.attachPruned(
    Pointer.prototype,
    'Input.Pointer',
    'getDistance getDistanceX getDistanceY getDuration getAngle getInterpolatedPosition'
);

module.exports = Pointer;
