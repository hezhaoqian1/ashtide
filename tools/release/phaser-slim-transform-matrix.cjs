/**
 * Slim GameObjects.Components.TransformMatrix for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves the exact hot rendering matrix path used by Camera, BaseCamera, WebGLPipeline,
 * CanvasRenderer, Container, Image, Graphics, and Text (`matrix`/`quad` Float32Arrays,
 * `a`/`b`/`c`/`d`/`e`/`f`/`tx`/`ty`/`rotation`/`scaleX`/`scaleY` accessors, `loadIdentity`,
 * `translate`, `scale`, `multiply`, `multiplyWithOffset`, `copyFrom`, `copyToContext`,
 * `setToContext`, `setTransform`, `applyITRS`, `setQuad`, `getX`, `getY`, and idempotent
 * `destroy`), while dropping unused `MATH_CONST`/`Vector2` dependencies, the unused
 * `decomposedMatrix` constructor allocation, `rotationNormalized`, and 11 unused matrix helpers.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function mul (m, s, d, e0, f0)
{
    var a0 = m[0];
    var b0 = m[1];
    var c0 = m[2];
    var d0 = m[3];
    var a1 = s[0];
    var b1 = s[1];
    var c1 = s[2];
    var d1 = s[3];
    var e1 = s[4];
    var f1 = s[5];

    d[0] = a1 * a0 + b1 * c0;
    d[1] = a1 * b0 + b1 * d0;
    d[2] = c1 * a0 + d1 * c0;
    d[3] = c1 * b0 + d1 * d0;
    d[4] = e1 * a0 + f1 * c0 + e0;
    d[5] = e1 * b0 + f1 * d0 + f0;

    return d;
}

var def = {

    initialize:

    function TransformMatrix (a, b, c, d, tx, ty)
    {
        this.matrix = new Float32Array([
            a === undefined ? 1 : a,
            b ?? 0,
            c ?? 0,
            d === undefined ? 1 : d,
            tx ?? 0,
            ty ?? 0,
            0, 0, 1
        ]);
        this.quad = new Float32Array(8);
    },

    rotation: {
        get ()
        {
            return Math.acos(this.a / this.scaleX) * (Math.atan(-this.c / this.a) < 0 ? -1 : 1);
        }
    },

    rotationNormalized: {
        get: slimUnsupported.makePruned('GameObjects.Components.TransformMatrix.rotationNormalized')
    },

    scaleX: {
        get () { return Math.sqrt(this.a * this.a + this.b * this.b); }
    },

    scaleY: {
        get () { return Math.sqrt(this.c * this.c + this.d * this.d); }
    },

    loadIdentity ()
    {
        return this.setTransform(1, 0, 0, 1, 0, 0);
    },

    translate (x, y)
    {
        var matrix = this.matrix;

        matrix[4] = matrix[0] * x + matrix[2] * y + matrix[4];
        matrix[5] = matrix[1] * x + matrix[3] * y + matrix[5];

        return this;
    },

    scale (x, y)
    {
        var matrix = this.matrix;

        matrix[0] *= x;
        matrix[1] *= x;
        matrix[2] *= y;
        matrix[3] *= y;

        return this;
    },

    multiply (rhs, out)
    {
        var m = this.matrix;

        return mul(m, rhs.matrix, out === undefined ? m : out.matrix, m[4], m[5]);
    },

    multiplyWithOffset (src, offsetX, offsetY)
    {
        var m = this.matrix;

        mul(m, src.matrix, m, offsetX * m[0] + offsetY * m[2] + m[4], offsetX * m[1] + offsetY * m[3] + m[5]);

        return this;
    },

    copyFrom (src)
    {
        return this.setTransform(src.a, src.b, src.c, src.d, src.e, src.f);
    },

    copyToContext (ctx)
    {
        ctx.transform(this.a, this.b, this.c, this.d, this.e, this.f);

        return ctx;
    },

    setToContext (ctx)
    {
        ctx.setTransform(this.a, this.b, this.c, this.d, this.e, this.f);

        return ctx;
    },

    setTransform (a, b, c, d, tx, ty)
    {
        var matrix = this.matrix;

        matrix[0] = a;
        matrix[1] = b;
        matrix[2] = c;
        matrix[3] = d;
        matrix[4] = tx;
        matrix[5] = ty;

        return this;
    },

    applyITRS (x, y, rotation, scaleX, scaleY)
    {
        var matrix = this.matrix;
        var radianSin = Math.sin(rotation);
        var radianCos = Math.cos(rotation);

        matrix[4] = x;
        matrix[5] = y;
        matrix[0] = radianCos * scaleX;
        matrix[1] = radianSin * scaleX;
        matrix[2] = -radianSin * scaleY;
        matrix[3] = radianCos * scaleY;

        return this;
    },

    setQuad (x, y, xw, yh, roundPixels, quad)
    {
        if (quad === undefined) { quad = this.quad; }

        var m = this.matrix;
        var a = m[0];
        var b = m[1];
        var c = m[2];
        var d = m[3];
        var e = m[4];
        var f = m[5];

        var x0 = x * a + y * c + e;
        var y0 = x * b + y * d + f;
        var x1 = x * a + yh * c + e;
        var y1 = x * b + yh * d + f;
        var x2 = xw * a + yh * c + e;
        var y2 = xw * b + yh * d + f;
        var x3 = xw * a + y * c + e;
        var y3 = xw * b + y * d + f;

        if (roundPixels)
        {
            var rx0 = Math.floor(x0 + 0.5);
            var ry0 = Math.floor(y0 + 0.5);
            var dx = rx0 - x0;
            var dy = ry0 - y0;

            x0 = rx0;
            y0 = ry0;
            x1 += dx;
            y1 += dy;
            x2 += dx;
            y2 += dy;
            x3 += dx;
            y3 += dy;
        }

        quad[0] = x0;
        quad[1] = y0;
        quad[2] = x1;
        quad[3] = y1;
        quad[4] = x2;
        quad[5] = y2;
        quad[6] = x3;
        quad[7] = y3;

        return quad;
    },

    getX (x, y)
    {
        return x * this.a + y * this.c + this.e;
    },

    getY (x, y)
    {
        return x * this.b + y * this.d + this.f;
    },

    destroy ()
    {
        this.matrix = this.quad = null;
    }

};

'a b c d e f tx ty'.split(' ').forEach((k, i) => {
    var idx = i > 5 ? i - 2 : i;

    def[k] = {
        get () { return this.matrix[idx]; },
        set (value) { this.matrix[idx] = value; }
    };
});

var TransformMatrix = new Class(def);

slimUnsupported.attachPruned(
    TransformMatrix.prototype,
    'GameObjects.Components.TransformMatrix',
    'rotate transform transformPoint invert copyFromArray copyToArray decomposeMatrix applyInverse getXRound getYRound getCSSMatrix'
);

module.exports = TransformMatrix;
