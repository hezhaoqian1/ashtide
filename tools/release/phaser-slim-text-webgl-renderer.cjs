/**
 * Slim GameObjects.TextWebGLRenderer for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 zero-GC WebGL text rendering parity: `width === 0` /
 * `height === 0` early-out (preserving strict `=== 0` `NaN` behavior), `camera.addToRenderList`,
 * `renderer.pipelines.set`, `pipeline.setTexture2D`, exact 32-argument `pipeline.batchTexture`
 * call, dynamic `Utils.getTintAppendFloatAlpha` lookup, and bit-exact `camera.alpha * src._alpha*`
 * tint packing while deduplicating repeated `src.frame`, `glTexture`, `src.style.resolution`,
 * and `camera.alpha` lookups.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Utils = require('phaser/src/renderer/webgl/Utils.js');

var TextWebGLRenderer = function (renderer, src, camera, parentMatrix)
{
    if (src.width === 0 || src.height === 0)
    {
        return;
    }

    camera.addToRenderList(src);

    var { width, height, glTexture } = src.frame;
    var getTint = Utils.getTintAppendFloatAlpha;
    var pipeline = renderer.pipelines.set(src.pipeline, src);
    var textureUnit = pipeline.setTexture2D(glTexture, src);
    var res = src.style.resolution;
    var alpha = camera.alpha;

    pipeline.batchTexture(
        src,
        glTexture,
        width, height,
        src.x, src.y,
        width / res, height / res,
        src.scaleX, src.scaleY,
        src.rotation,
        src.flipX, src.flipY,
        src.scrollFactorX, src.scrollFactorY,
        src.displayOriginX, src.displayOriginY,
        0, 0, width, height,
        getTint(src.tintTopLeft, alpha * src._alphaTL),
        getTint(src.tintTopRight, alpha * src._alphaTR),
        getTint(src.tintBottomLeft, alpha * src._alphaBL),
        getTint(src.tintBottomRight, alpha * src._alphaBR),
        src.tintFill,
        0, 0,
        camera,
        parentMatrix,
        false,
        textureUnit
    );
};

module.exports = TextWebGLRenderer;
