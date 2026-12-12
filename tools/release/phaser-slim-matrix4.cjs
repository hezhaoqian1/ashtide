/**
 * Slim 2D orthographic Matrix4 replacement for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Within Ashtide's slim WebGL renderer graph, `Matrix4` is used exclusively by
 * `WebGLRenderer.js` and `WebGLPipeline.js` for 2D orthographic projection matrices
 * (`new Matrix4().identity()`, `.ortho(left, right, bottom, top, near, far)`, and `.val`).
 *
 * Replacing stock `math/Matrix4.js` (60 kB raw) drops 3D matrix/quaternion/lookAt/perspective
 * math and its transitive `math/Vector3.js` (16 kB raw) while keeping 2D WebGL projection
 * bit-for-bit identical (including stock division-by-zero guards).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function unsupportedMatrix4Method (methodName)
{
    throw new Error(
        'Math.Matrix4.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser 3D Matrix4 operations.'
    );
}

function Matrix4 (m)
{
    this.val = new Float32Array(16);

    if (m)
    {
        this.copy(m);
    }
    else
    {
        this.identity();
    }
}

Matrix4.prototype.clone = function ()
{
    return new Matrix4(this);
};

Matrix4.prototype.set = function (src)
{
    return this.copy(src);
};

Matrix4.prototype.setValues = function (
    m00, m01, m02, m03,
    m10, m11, m12, m13,
    m20, m21, m22, m23,
    m30, m31, m32, m33
)
{
    var out = this.val;

    out[0] = m00;
    out[1] = m01;
    out[2] = m02;
    out[3] = m03;

    out[4] = m10;
    out[5] = m11;
    out[6] = m12;
    out[7] = m13;

    out[8] = m20;
    out[9] = m21;
    out[10] = m22;
    out[11] = m23;

    out[12] = m30;
    out[13] = m31;
    out[14] = m32;
    out[15] = m33;

    return this;
};

Matrix4.prototype.copy = function (src)
{
    var out = this.val;
    var a = src.val;

    for (var i = 0; i < 16; i++)
    {
        out[i] = a[i];
    }

    return this;
};

Matrix4.prototype.fromArray = function (a)
{
    var out = this.val;

    for (var i = 0; i < 16; i++)
    {
        out[i] = a[i];
    }

    return this;
};

Matrix4.prototype.zero = function ()
{
    var out = this.val;

    for (var i = 0; i < 16; i++)
    {
        out[i] = 0;
    }

    return this;
};

Matrix4.prototype.identity = function ()
{
    return this.setValues(
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1
    );
};

Matrix4.prototype.ortho = function (left, right, bottom, top, near, far)
{
    var lr = left - right;
    var bt = bottom - top;
    var nf = near - far;

    // Avoid division by zero (matches stock Phaser 3.90 Matrix4.ortho)
    lr = (lr === 0) ? lr : 1 / lr;
    bt = (bt === 0) ? bt : 1 / bt;
    nf = (nf === 0) ? nf : 1 / nf;

    return this.setValues(
        -2 * lr, 0, 0, 0,
        0, -2 * bt, 0, 0,
        0, 0, 2 * nf, 0,
        (left + right) * lr, (top + bottom) * bt, (far + near) * nf, 1
    );
};

Matrix4.prototype.perspective = function () { unsupportedMatrix4Method('perspective'); };
Matrix4.prototype.lookAt = function () { unsupportedMatrix4Method('lookAt'); };
Matrix4.prototype.multiply = function () { unsupportedMatrix4Method('multiply'); };
Matrix4.prototype.invert = function () { unsupportedMatrix4Method('invert'); };
Matrix4.prototype.translate = function () { unsupportedMatrix4Method('translate'); };
Matrix4.prototype.scale = function () { unsupportedMatrix4Method('scale'); };
Matrix4.prototype.rotate = function () { unsupportedMatrix4Method('rotate'); };

module.exports = Matrix4;
