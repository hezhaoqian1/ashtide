/**
 * Slim GameObjects.GetCalcMatrix for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 zero-GC hot-path matrix calculation: persistent reusable
 * `{ camera, sprite, calc }` `TransformMatrix` singleton, bit-exact Float32 `applyITRS`,
 * `copyFrom`, `multiplyWithOffset`, scroll offset subtraction, and `multiply` while dropping
 * dead local aliases, redundant `spriteMatrix.e/f` reassignment after `applyITRS`, and
 * duplicated `camera.scroll * src.scrollFactor` multiplications.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var TransformMatrix = require('phaser/src/gameobjects/components/TransformMatrix.js');

var camMatrix = new TransformMatrix();
var spriteMatrix = new TransformMatrix();
var calcMatrix = new TransformMatrix();

var result = { camera: camMatrix, sprite: spriteMatrix, calc: calcMatrix };

var GetCalcMatrix = function (src, camera, parentMatrix)
{
    spriteMatrix.applyITRS(src.x, src.y, src.rotation, src.scaleX, src.scaleY);
    camMatrix.copyFrom(camera.matrix);

    var sx = camera.scrollX * src.scrollFactorX;
    var sy = camera.scrollY * src.scrollFactorY;

    if (parentMatrix)
    {
        camMatrix.multiplyWithOffset(parentMatrix, -sx, -sy);
    }
    else
    {
        spriteMatrix.e -= sx;
        spriteMatrix.f -= sy;
    }

    camMatrix.multiply(spriteMatrix, calcMatrix);

    return result;
};

module.exports = GetCalcMatrix;
