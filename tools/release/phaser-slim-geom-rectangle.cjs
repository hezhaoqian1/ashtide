/**
 * Slim Geom.Rectangle implementation for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Replaces stock `phaser/src/geom/rectangle/Rectangle.js` to preserve 100% of the
 * Rectangle properties and methods used by Camera, BaseCamera, ScaleManager,
 * TextureManager, GetBounds, and InputPlugin (`x`, `y`, `width`, `height`, `type`,
 * `left`, `right`, `top`, `bottom`, `centerX`, `centerY`, `contains`, `setTo`,
 * `setEmpty`, `setPosition`, `setSize`, `isEmpty`) while pruning transitive imports
 * of `geom/line/*` (5 files) and `geom/rectangle/{GetPoint,GetPoints,Perimeter,Random}`
 * (4 files).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Contains = require('phaser/src/geom/rectangle/Contains.js');
var GEOM_CONST = require('phaser/src/geom/const.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function Rectangle (x, y, width, height)
{
    if (x === undefined) { x = 0; }
    if (y === undefined) { y = 0; }
    if (width === undefined) { width = 0; }
    if (height === undefined) { height = 0; }

    this.type = GEOM_CONST.RECTANGLE;
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
}

Rectangle.prototype = {

    constructor: Rectangle,

    contains (x, y)
    {
        return Contains(this, x, y);
    },

    setTo (x, y, width, height)
    {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;

        return this;
    },

    setEmpty ()
    {
        return this.setTo(0, 0, 0, 0);
    },

    setPosition (x, y)
    {
        if (y === undefined) { y = x; }

        this.x = x;
        this.y = y;

        return this;
    },

    setSize (width, height)
    {
        if (height === undefined) { height = width; }

        this.width = width;
        this.height = height;

        return this;
    },

    isEmpty ()
    {
        return (this.width <= 0 || this.height <= 0);
    }

};

slimUnsupported.attachPruned(
    Rectangle.prototype,
    'Geom.Rectangle',
    'getPoint getPoints getRandomPoint getLineA getLineB getLineC getLineD'
);

Object.defineProperties(Rectangle.prototype, {

    left: {
        enumerable: true,
        configurable: true,
        get () { return this.x; },
        set (value)
        {
            this.width = (value >= this.right) ? 0 : (this.right - value);
            this.x = value;
        }
    },

    right: {
        enumerable: true,
        configurable: true,
        get () { return this.x + this.width; },
        set (value) { this.width = (value <= this.x) ? 0 : (value - this.x); }
    },

    top: {
        enumerable: true,
        configurable: true,
        get () { return this.y; },
        set (value)
        {
            this.height = (value >= this.bottom) ? 0 : (this.bottom - value);
            this.y = value;
        }
    },

    bottom: {
        enumerable: true,
        configurable: true,
        get () { return this.y + this.height; },
        set (value) { this.height = (value <= this.y) ? 0 : (value - this.y); }
    },

    centerX: {
        enumerable: true,
        configurable: true,
        get () { return this.x + (this.width / 2); },
        set (value) { this.x = value - (this.width / 2); }
    },

    centerY: {
        enumerable: true,
        configurable: true,
        get () { return this.y + (this.height / 2); },
        set (value) { this.y = value - (this.height / 2); }
    }

});

module.exports = Rectangle;
