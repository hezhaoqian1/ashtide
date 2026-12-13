/**
 * Slim Math.Vector2 for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves the exact constructor, `x`/`y` coordinates, core setters/cloning (`clone`, `copy`,
 * `setFromObject`, `set`, `setTo`, `equals`, `reset`), and static directional vectors (`ZERO`,
 * `RIGHT`, `LEFT`, `UP`, `DOWN`, `ONE`) used across Pointer, Camera, BaseCamera, Transform,
 * TransformMatrix, ScaleManager, and Size, while failing loudly on unused vector algebra helpers.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var Vector2 = new Class({

    initialize:

    function Vector2 (x, y)
    {
        this.x = 0;
        this.y = 0;

        if (x && typeof x === 'object')
        {
            this.x = x.x || 0;
            this.y = x.y || 0;
        }
        else
        {
            if (y === undefined) { y = x; }

            this.x = x || 0;
            this.y = y || 0;
        }
    },

    clone: function ()
    {
        return new Vector2(this.x, this.y);
    },

    copy: function (src)
    {
        this.x = src.x || 0;
        this.y = src.y || 0;

        return this;
    },

    setFromObject: function (obj)
    {
        this.x = obj.x || 0;
        this.y = obj.y || 0;

        return this;
    },

    set: function (x, y)
    {
        if (y === undefined) { y = x; }

        this.x = x;
        this.y = y;

        return this;
    },

    setTo: function (x, y)
    {
        return this.set(x, y);
    },

    equals: function (v)
    {
        return (this.x === v.x && this.y === v.y);
    },

    reset: function ()
    {
        this.x = 0;
        this.y = 0;

        return this;
    }

});

slimUnsupported.attachPruned(
    Vector2.prototype,
    'Math.Vector2',
    'setToPolar fuzzyEquals angle setAngle add subtract multiply scale divide negate distance distanceSq length setLength lengthSq normalize normalizeRightHand normalizeLeftHand dot cross lerp transformMat3 transformMat4 limit reflect mirror rotate project'
);

Vector2.ZERO = new Vector2();
Vector2.RIGHT = new Vector2(1, 0);
Vector2.LEFT = new Vector2(-1, 0);
Vector2.UP = new Vector2(0, -1);
Vector2.DOWN = new Vector2(0, 1);
Vector2.ONE = new Vector2(1, 1);

module.exports = Vector2;
