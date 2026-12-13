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

function unsupportedSlimVector2 (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Math.Vector2.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser Math.Vector2.'
    );
}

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
    },

    setToPolar: function () { unsupportedSlimVector2('setToPolar'); },
    fuzzyEquals: function () { unsupportedSlimVector2('fuzzyEquals'); },
    angle: function () { unsupportedSlimVector2('angle'); },
    setAngle: function () { unsupportedSlimVector2('setAngle'); },
    add: function () { unsupportedSlimVector2('add'); },
    subtract: function () { unsupportedSlimVector2('subtract'); },
    multiply: function () { unsupportedSlimVector2('multiply'); },
    scale: function () { unsupportedSlimVector2('scale'); },
    divide: function () { unsupportedSlimVector2('divide'); },
    negate: function () { unsupportedSlimVector2('negate'); },
    distance: function () { unsupportedSlimVector2('distance'); },
    distanceSq: function () { unsupportedSlimVector2('distanceSq'); },
    length: function () { unsupportedSlimVector2('length'); },
    setLength: function () { unsupportedSlimVector2('setLength'); },
    lengthSq: function () { unsupportedSlimVector2('lengthSq'); },
    normalize: function () { unsupportedSlimVector2('normalize'); },
    normalizeRightHand: function () { unsupportedSlimVector2('normalizeRightHand'); },
    normalizeLeftHand: function () { unsupportedSlimVector2('normalizeLeftHand'); },
    dot: function () { unsupportedSlimVector2('dot'); },
    cross: function () { unsupportedSlimVector2('cross'); },
    lerp: function () { unsupportedSlimVector2('lerp'); },
    transformMat3: function () { unsupportedSlimVector2('transformMat3'); },
    transformMat4: function () { unsupportedSlimVector2('transformMat4'); },
    limit: function () { unsupportedSlimVector2('limit'); },
    reflect: function () { unsupportedSlimVector2('reflect'); },
    mirror: function () { unsupportedSlimVector2('mirror'); },
    rotate: function () { unsupportedSlimVector2('rotate'); },
    project: function () { unsupportedSlimVector2('project'); }

});

Vector2.ZERO = new Vector2();
Vector2.RIGHT = new Vector2(1, 0);
Vector2.LEFT = new Vector2(-1, 0);
Vector2.UP = new Vector2(0, -1);
Vector2.DOWN = new Vector2(0, 1);
Vector2.ONE = new Vector2(1, 1);

module.exports = Vector2;
