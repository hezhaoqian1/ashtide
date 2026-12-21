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
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function snapFloor (value, gap)
{
    return gap ? gap * Math.floor(value / gap) : value;
}

function setSnapPair (x, y)
{
    this.x = x || 0;
    this.y = (y === undefined) ? this.x : (y || 0);

    return this;
}

function clampDim (value, min, max, parent, prop, checkParent)
{
    value = Clamp(value, min, max);

    if (checkParent && parent && value > parent[prop])
    {
        value = Math.max(min, parent[prop]);
    }

    return value;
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
        this.minWidth = this.minHeight = 0;
        this.maxWidth = this.maxHeight = Number.MAX_VALUE;
        this.snapTo = { x: 0, y: 0, set: setSnapPair };
    },

    setAspectMode (value)
    {
        if (value === undefined) { value = 0; }

        this.aspectMode = value;

        return this.setSize(this._width, this._height);
    },

    setSnap (snapWidth, snapHeight)
    {
        if (snapWidth === undefined) { snapWidth = 0; }
        if (snapHeight === undefined) { snapHeight = snapWidth; }

        if (this.snapTo)
        {
            this.snapTo.set(snapWidth, snapHeight);
        }

        return this.setSize(this._width, this._height);
    },

    setParent (parent)
    {
        this._parent = parent;

        return this.setSize(this._width, this._height);
    },

    setMin (width, height)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = width; }

        this.minWidth = Clamp(width, 0, this.maxWidth);
        this.minHeight = Clamp(height, 0, this.maxHeight);

        return this.setSize(this._width, this._height);
    },

    setMax (width, height)
    {
        if (width === undefined) { width = Number.MAX_VALUE; }
        if (height === undefined) { height = width; }

        this.maxWidth = Clamp(width, this.minWidth, Number.MAX_VALUE);
        this.maxHeight = Clamp(height, this.minHeight, Number.MAX_VALUE);

        return this.setSize(this._width, this._height);
    },

    setSize (width, height)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = width; }

        var snap = this.snapTo;
        var sx = snap ? snap.x : 0;
        var sy = snap ? snap.y : 0;

        switch (this.aspectMode)
        {
            case Size.NONE:
                return this.resize(width, height);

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

    setAspectRatio (ratio)
    {
        this.aspectRatio = ratio;

        return this.setSize(this._width, this._height);
    },

    resize (width, height)
    {
        var snap = this.snapTo;
        var sx = snap ? snap.x : 0;
        var sy = snap ? snap.y : 0;

        this._width = this.getNewWidth(snapFloor(width, sx));
        this._height = this.getNewHeight(snapFloor(height, sy));
        this.aspectRatio = (this._height === 0) ? 1 : this._width / this._height;

        return this;
    },

    getNewWidth (value, checkParent)
    {
        if (checkParent === undefined) { checkParent = true; }

        return clampDim(value, this.minWidth, this.maxWidth, this._parent, 'width', checkParent);
    },

    getNewHeight (value, checkParent)
    {
        if (checkParent === undefined) { checkParent = true; }

        return clampDim(value, this.minHeight, this.maxHeight, this._parent, 'height', checkParent);
    },

    constrain (width, height, fit)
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

    destroy ()
    {
        this._parent = this.snapTo = null;
    },

    width: {
        get () { return this._width; },
        set (value) { this.setSize(value, this._height); }
    },

    height: {
        get () { return this._height; },
        set (value) { this.setSize(this._width, value); }
    }

});

slimUnsupported.attachPruned(
    Size.prototype,
    'Structs.Size',
    'fitTo envelop setWidth setHeight toString setCSS copy'
);

Size.NONE = 0;
Size.WIDTH_CONTROLS_HEIGHT = 1;
Size.HEIGHT_CONTROLS_WIDTH = 2;
Size.FIT = 3;
Size.ENVELOP = 4;

module.exports = Size;
