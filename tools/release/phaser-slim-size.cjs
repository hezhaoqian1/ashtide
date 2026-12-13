/**
 * Slim Structs.Size for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Used by `ScaleManager` for `parentSize`, `gameSize`, `baseSize`, and `displaySize`.
 *
 * Compared to stock Phaser 3.90 `structs/Size.js` (~20 kB source), this:
 * 1. Drops `math/snap/SnapFloor` (inlining exact `snapFloor(value, gap)` for
 *    `start = 0, divide = false`) and `math/Vector2` (using a lightweight
 *    `{ x, y, set }` object for `snapTo`).
 * 2. Preserves exact constructor defaults, fields, `width`/`height` accessors,
 *    all 5 aspect modes (`NONE`, `WIDTH_CONTROLS_HEIGHT`, `HEIGHT_CONTROLS_WIDTH`,
 *    `FIT`, `ENVELOP`), all 11 live methods (`setAspectMode`, `setSnap`, `setParent`,
 *    `setMin`, `setMax`, `setSize`, `setAspectRatio`, `resize`, `getNewWidth`,
 *    `getNewHeight`, `constrain`), and idempotent post-destroy-safe `destroy()`.
 * 3. Fails loudly on all 7 pruned methods (`fitTo`, `envelop`, `setWidth`,
 *    `setHeight`, `toString`, `setCSS`, `copy`).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Clamp = require('phaser/src/math/Clamp.js');
var Class = require('phaser/src/utils/Class.js');

var PRUNED_METHODS = [
    'fitTo',
    'envelop',
    'setWidth',
    'setHeight',
    'toString',
    'setCSS',
    'copy'
];

function unsupportedSlimSize (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Structs.Size.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser Structs.Size helpers.'
    );
}

function snapFloor (value, gap)
{
    if (!gap)
    {
        return value;
    }

    return gap * Math.floor(value / gap);
}

function setSnapPair (x, y)
{
    this.x = x || 0;
    this.y = (y === undefined) ? this.x : (y || 0);

    return this;
}

var Size = new Class({

    initialize:

    function Size (width, height, aspectMode, parent)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = width; }
        if (aspectMode === undefined) { aspectMode = 0; }
        if (parent === undefined) { parent = null; }

        this._width = width;
        this._height = height;
        this._parent = parent;
        this.aspectMode = aspectMode;
        this.aspectRatio = (height === 0) ? 1 : width / height;
        this.minWidth = 0;
        this.minHeight = 0;
        this.maxWidth = Number.MAX_VALUE;
        this.maxHeight = Number.MAX_VALUE;
        this.snapTo = { x: 0, y: 0, set: setSnapPair };
    },

    setAspectMode: function (value)
    {
        if (value === undefined) { value = 0; }

        this.aspectMode = value;

        return this.setSize(this._width, this._height);
    },

    setSnap: function (snapWidth, snapHeight)
    {
        if (snapWidth === undefined) { snapWidth = 0; }
        if (snapHeight === undefined) { snapHeight = snapWidth; }

        if (this.snapTo)
        {
            this.snapTo.set(snapWidth, snapHeight);
        }

        return this.setSize(this._width, this._height);
    },

    setParent: function (parent)
    {
        this._parent = parent;

        return this.setSize(this._width, this._height);
    },

    setMin: function (width, height)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = width; }

        this.minWidth = Clamp(width, 0, this.maxWidth);
        this.minHeight = Clamp(height, 0, this.maxHeight);

        return this.setSize(this._width, this._height);
    },

    setMax: function (width, height)
    {
        if (width === undefined) { width = Number.MAX_VALUE; }
        if (height === undefined) { height = width; }

        this.maxWidth = Clamp(width, this.minWidth, Number.MAX_VALUE);
        this.maxHeight = Clamp(height, this.minHeight, Number.MAX_VALUE);

        return this.setSize(this._width, this._height);
    },

    setSize: function (width, height)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = width; }

        var snap = this.snapTo;
        var sx = snap ? snap.x : 0;
        var sy = snap ? snap.y : 0;

        switch (this.aspectMode)
        {
            case Size.NONE:
                this._width = this.getNewWidth(snapFloor(width, sx));
                this._height = this.getNewHeight(snapFloor(height, sy));
                this.aspectRatio = (this._height === 0) ? 1 : this._width / this._height;
                break;

            case Size.WIDTH_CONTROLS_HEIGHT:
                this._width = this.getNewWidth(snapFloor(width, sx));
                this._height = this.getNewHeight(this._width * (1 / this.aspectRatio), false);
                break;

            case Size.HEIGHT_CONTROLS_WIDTH:
                this._height = this.getNewHeight(snapFloor(height, sy));
                this._width = this.getNewWidth(this._height * this.aspectRatio, false);
                break;

            case Size.FIT:
                this.constrain(width, height, true);
                break;

            case Size.ENVELOP:
                this.constrain(width, height, false);
                break;
        }

        return this;
    },

    setAspectRatio: function (ratio)
    {
        this.aspectRatio = ratio;

        return this.setSize(this._width, this._height);
    },

    resize: function (width, height)
    {
        var snap = this.snapTo;
        var sx = snap ? snap.x : 0;
        var sy = snap ? snap.y : 0;

        this._width = this.getNewWidth(snapFloor(width, sx));
        this._height = this.getNewHeight(snapFloor(height, sy));
        this.aspectRatio = (this._height === 0) ? 1 : this._width / this._height;

        return this;
    },

    getNewWidth: function (value, checkParent)
    {
        if (checkParent === undefined) { checkParent = true; }

        value = Clamp(value, this.minWidth, this.maxWidth);

        if (checkParent && this._parent && value > this._parent.width)
        {
            value = Math.max(this.minWidth, this._parent.width);
        }

        return value;
    },

    getNewHeight: function (value, checkParent)
    {
        if (checkParent === undefined) { checkParent = true; }

        value = Clamp(value, this.minHeight, this.maxHeight);

        if (checkParent && this._parent && value > this._parent.height)
        {
            value = Math.max(this.minHeight, this._parent.height);
        }

        return value;
    },

    constrain: function (width, height, fit)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = width; }
        if (fit === undefined) { fit = true; }

        width = this.getNewWidth(width);
        height = this.getNewHeight(height);

        var snap = this.snapTo;
        var sx = snap ? snap.x : 0;
        var sy = snap ? snap.y : 0;
        var newRatio = (height === 0) ? 1 : width / height;

        if ((fit && this.aspectRatio > newRatio) || (!fit && this.aspectRatio < newRatio))
        {
            width = snapFloor(width, sx);

            height = width / this.aspectRatio;

            if (sy > 0)
            {
                height = snapFloor(height, sy);

                width = height * this.aspectRatio;
            }
        }
        else if ((fit && this.aspectRatio < newRatio) || (!fit && this.aspectRatio > newRatio))
        {
            height = snapFloor(height, sy);

            width = height * this.aspectRatio;

            if (sx > 0)
            {
                width = snapFloor(width, sx);

                height = width * (1 / this.aspectRatio);
            }
        }

        this._width = width;
        this._height = height;

        return this;
    },

    destroy: function ()
    {
        this._parent = null;
        this.snapTo = null;
    },

    width: {

        get: function ()
        {
            return this._width;
        },

        set: function (value)
        {
            this.setSize(value, this._height);
        }

    },

    height: {

        get: function ()
        {
            return this._height;
        },

        set: function (value)
        {
            this.setSize(this._width, value);
        }

    }

});

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (methodName)
    {
        Size.prototype[methodName] = function ()
        {
            unsupportedSlimSize(methodName);
        };
    })(PRUNED_METHODS[p]);
}

Size.NONE = 0;
Size.WIDTH_CONTROLS_HEIGHT = 1;
Size.HEIGHT_CONTROLS_WIDTH = 2;
Size.FIT = 3;
Size.ENVELOP = 4;

module.exports = Size;
