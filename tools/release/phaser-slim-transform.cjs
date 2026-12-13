/**
 * Slim GameObjects.Components.Transform mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves the exact Transform component properties (`hasTransformComponent`, `_scaleX`,
 * `_scaleY`, `_rotation`, `x`, `y`, `z`, `w`), accessor descriptors (`scale`, `scaleX`,
 * `scaleY`, `angle`, `rotation` with `renderFlags` bit `_FLAG = 4`), and core mutators
 * (`setPosition`, `setRotation`, `setScale`), while dropping `TransformMatrix`, `TransformXY`,
 * and `Vector2` dependencies and failing loudly on 12 unused transform/matrix/point helpers.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var MATH_CONST = require('phaser/src/math/const.js');
var WrapAngle = require('phaser/src/math/angle/Wrap.js');
var WrapAngleDegrees = require('phaser/src/math/angle/WrapDegrees.js');

var _FLAG = 4;

var PRUNED_METHODS = [
    'copyPosition',
    'setRandomPosition',
    'setAngle',
    'setX',
    'setY',
    'setZ',
    'setW',
    'getLocalTransformMatrix',
    'getWorldTransformMatrix',
    'getLocalPoint',
    'getWorldPoint',
    'getParentRotation'
];

function unsupportedSlimTransform (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] GameObjects.Components.Transform.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser Transform helpers.'
    );
}

var Transform = {

    hasTransformComponent: true,

    _scaleX: 1,

    _scaleY: 1,

    _rotation: 0,

    x: 0,

    y: 0,

    z: 0,

    w: 0,

    scale: {

        get: function ()
        {
            return (this._scaleX + this._scaleY) / 2;
        },

        set: function (value)
        {
            this._scaleX = value;
            this._scaleY = value;

            if (value === 0)
            {
                this.renderFlags &= ~_FLAG;
            }
            else
            {
                this.renderFlags |= _FLAG;
            }
        }

    },

    scaleX: {

        get: function ()
        {
            return this._scaleX;
        },

        set: function (value)
        {
            this._scaleX = value;

            if (value === 0)
            {
                this.renderFlags &= ~_FLAG;
            }
            else if (this._scaleY !== 0)
            {
                this.renderFlags |= _FLAG;
            }
        }

    },

    scaleY: {

        get: function ()
        {
            return this._scaleY;
        },

        set: function (value)
        {
            this._scaleY = value;

            if (value === 0)
            {
                this.renderFlags &= ~_FLAG;
            }
            else if (this._scaleX !== 0)
            {
                this.renderFlags |= _FLAG;
            }
        }

    },

    angle: {

        get: function ()
        {
            return WrapAngleDegrees(this._rotation * MATH_CONST.RAD_TO_DEG);
        },

        set: function (value)
        {
            this.rotation = WrapAngleDegrees(value) * MATH_CONST.DEG_TO_RAD;
        }

    },

    rotation: {

        get: function ()
        {
            return this._rotation;
        },

        set: function (value)
        {
            this._rotation = WrapAngle(value);
        }

    },

    setPosition: function (x, y, z, w)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = x; }
        if (z === undefined) { z = 0; }
        if (w === undefined) { w = 0; }

        this.x = x;
        this.y = y;
        this.z = z;
        this.w = w;

        return this;
    },

    setRotation: function (radians)
    {
        if (radians === undefined) { radians = 0; }

        this.rotation = radians;

        return this;
    },

    setScale: function (x, y)
    {
        if (x === undefined) { x = 1; }
        if (y === undefined) { y = x; }

        this.scaleX = x;
        this.scaleY = y;

        return this;
    }

};

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (name)
    {
        Transform[name] = function ()
        {
            unsupportedSlimTransform(name);
        };
    })(PRUNED_METHODS[p]);
}

module.exports = Transform;
