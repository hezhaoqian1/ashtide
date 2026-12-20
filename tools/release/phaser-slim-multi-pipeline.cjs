/**
 * Slim Renderer.WebGL.Pipelines.MultiPipeline for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/pipelines/MultiPipeline.js`:
 * 1. Preserves 100% of live fields, default shaders, attributes (`inPosition`, `inTexCoord`,
 *    `inTexId`, `inTintEffect`, `inTint` 4x UNSIGNED_BYTE normalized), `resizeUniform: 'uResolution'`,
 *    `MobilePipeline` inheritance (`Extends: MultiPipeline`), `src/render/fastGraphicsBatch.ts`
 *    attribute compatibility, and all 9 zero-GC batching methods (`batchSprite`, `batchTexture`,
 *    `batchTextureFrame`, `batchFillRect`, `batchFillTriangle`, `batchStrokeTriangle`,
 *    `batchFillPath`, `batchStrokePath`, `batchLine`) with exact stock math.
 * 2. Deduplicates shared hot-path matrix/quad/shape setup into zero-GC helpers (`buildQuad`,
 *    `prepShape`, `emitTexQuad`, `emitSolidQuad`, `emitFillTri`, `setQuadCache`).
 * 3. Fixes real upstream Phaser 3.90 bugs in `MultiPipeline.destroy()` (stock nulled
 *    `_tempMatrix1` three times, leaking `_tempMatrix2`/`_tempMatrix3`/`calcMatrix` and all
 *    internal caches, lacked throw isolation, and threw `TypeError` on repeat `destroy()`) and
 *    guards `boot()` against destroyed/detached pipelines.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var Earcut = require('phaser/src/geom/polygon/Earcut.js');
var GetFastValue = require('phaser/src/utils/object/GetFastValue.js');
var ShaderSourceFS = require('phaser/src/renderer/webgl/shaders/Multi-frag.js');
var ShaderSourceVS = require('phaser/src/renderer/webgl/shaders/Multi-vert.js');
var TransformMatrix = require('phaser/src/gameobjects/components/TransformMatrix.js');
var Utils = require('phaser/src/renderer/webgl/Utils.js');
var WEBGL_CONST = require('phaser/src/renderer/webgl/const.js');
var WebGLPipeline = require('phaser/src/renderer/webgl/WebGLPipeline.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function buildQuad (p, gx, gy, rot, sx, sy, sfx, sfy, x, y, w, h, camera, parentMatrix)
{
    var camMatrix = p._tempMatrix1;
    var spriteMatrix = p._tempMatrix2;
    var calcMatrix = p._tempMatrix3;

    if (camera.roundPixels)
    {
        gx = Math.floor(gx);
        gy = Math.floor(gy);
    }

    spriteMatrix.applyITRS(gx, gy, rot, sx, sy);

    camMatrix.copyFrom(camera.matrix);

    if (parentMatrix)
    {
        camMatrix.multiplyWithOffset(parentMatrix, -camera.scrollX * sfx, -camera.scrollY * sfy);

        spriteMatrix.e = gx;
        spriteMatrix.f = gy;
    }
    else
    {
        spriteMatrix.e -= camera.scrollX * sfx;
        spriteMatrix.f -= camera.scrollY * sfy;
    }

    camMatrix.multiply(spriteMatrix, calcMatrix);

    return calcMatrix.setQuad(x, y, x + w, y + h, camera.renderRoundPixels);
}

function prepShape (p, currentMatrix, parentMatrix)
{
    p.renderer.pipelines.set(p);

    var m = p.calcMatrix;

    if (parentMatrix)
    {
        parentMatrix.multiply(currentMatrix, m);
    }

    return m;
}

function emitTexQuad (p, go, q, u0, v0, u1, v1, tl, tr, bl, br, eff, tex, unit)
{
    p.batchQuad(go, q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], u0, v0, u1, v1, tl, tr, bl, br, eff, tex, unit);
}

function emitSolidQuad (p, x0, y0, x1, y1, x2, y2, x3, y3, tint)
{
    p.batchQuad(null, x0, y0, x1, y1, x2, y2, x3, y3, 0, 0, 1, 1, tint.TL, tint.TR, tint.BL, tint.BR, 2);
}

function emitFillTri (p, m, x0, y0, x1, y1, x2, y2, tint)
{
    p.batchTri(
        null,
        m.getX(x0, y0), m.getY(x0, y0),
        m.getX(x1, y1), m.getY(x1, y1),
        m.getX(x2, y2), m.getY(x2, y2),
        0, 0, 1, 1,
        tint.TL, tint.TR, tint.BL, 2
    );
}

function setQuadCache (q, x0, y0, x1, y1)
{
    q[0] = x0;
    q[1] = y0;
    q[2] = x1;
    q[3] = y1;
    q[4] = 1;
}

var MultiPipeline = new Class({

    Extends: WebGLPipeline,

    initialize:

    function MultiPipeline (config)
    {
        var s = this;
        var renderer = config.game.renderer;

        config.fragShader = Utils.parseFragmentShaderMaxTextures(
            GetFastValue(config, 'fragShader', ShaderSourceFS),
            renderer.maxTextures
        );
        config.vertShader = GetFastValue(config, 'vertShader', ShaderSourceVS);
        config.attributes = GetFastValue(config, 'attributes', [
            { name: 'inPosition', size: 2 },
            { name: 'inTexCoord', size: 2 },
            { name: 'inTexId' },
            { name: 'inTintEffect' },
            { name: 'inTint', size: 4, type: WEBGL_CONST.UNSIGNED_BYTE, normalized: true }
        ]);
        config.resizeUniform = 'uResolution';

        WebGLPipeline.call(s, config);

        s._tempMatrix1 = new TransformMatrix();
        s._tempMatrix2 = new TransformMatrix();
        s._tempMatrix3 = new TransformMatrix();
        s.calcMatrix = new TransformMatrix();
        s.tempTriangle = [ 0, 0, 0, 0 ].map(function () { return { x: 0, y: 0, width: 0 }; });
        s.strokeTint = { TL: 0, TR: 0, BL: 0, BR: 0 };
        s.fillTint = { TL: 0, TR: 0, BL: 0, BR: 0 };
        s.currentFrame = { u0: 0, v0: 0, u1: 1, v1: 1 };
        s.firstQuad = [ 0, 0, 0, 0, 0 ];
        s.prevQuad = [ 0, 0, 0, 0, 0 ];
        s.polygonCache = [];
    },

    boot ()
    {
        var s = this;

        if (s._booting || s.hasBooted || s._destroying || s._destroyed || !s.renderer)
        {
            return;
        }

        WebGLPipeline.prototype.boot.call(s);

        var renderer = s.renderer;

        if (!s.hasBooted || s._destroying || s._destroyed || !renderer)
        {
            return;
        }

        s.set1iv('uMainSampler', renderer.textureIndexes);
        s.set2f('uResolution', renderer.width, renderer.height);
    },

    batchSprite (gameObject, camera, parentTransformMatrix)
    {
        var s = this;

        s.manager.set(s, gameObject);

        var frame = gameObject.frame;
        var src = frame;
        var w = frame.cutWidth;
        var h = frame.cutHeight;

        if (gameObject.isCropped)
        {
            src = gameObject._crop;

            if (src.flipX !== gameObject.flipX || src.flipY !== gameObject.flipY)
            {
                frame.updateCropUVs(src, gameObject.flipX, gameObject.flipY);
            }

            w = src.width;
            h = src.height;
        }

        var originX = gameObject.displayOriginX;
        var originY = gameObject.displayOriginY;
        var x = -originX + src.x;
        var y = -originY + src.y;
        var flipX = 1;
        var flipY = 1;

        if (gameObject.flipX)
        {
            if (!frame.customPivot)
            {
                x += -frame.realWidth + (originX * 2);
            }

            flipX = -1;
        }

        if (gameObject.flipY)
        {
            if (!frame.customPivot)
            {
                y += -frame.realHeight + (originY * 2);
            }

            flipY = -1;
        }

        var quad = buildQuad(
            s,
            gameObject.x, gameObject.y,
            gameObject.rotation,
            gameObject.scaleX * flipX, gameObject.scaleY * flipY,
            gameObject.scrollFactorX, gameObject.scrollFactorY,
            x, y, w, h,
            camera, parentTransformMatrix
        );

        var getTint = Utils.getTintAppendFloatAlpha;
        var camAlpha = camera.alpha;

        if (s.shouldFlush(6))
        {
            s.flush();
        }

        var unit = s.setGameObject(gameObject, frame);

        s.manager.preBatch(gameObject);

        emitTexQuad(
            s, gameObject, quad,
            src.u0, src.v0, src.u1, src.v1,
            getTint(gameObject.tintTopLeft, camAlpha * gameObject._alphaTL),
            getTint(gameObject.tintTopRight, camAlpha * gameObject._alphaTR),
            getTint(gameObject.tintBottomLeft, camAlpha * gameObject._alphaBL),
            getTint(gameObject.tintBottomRight, camAlpha * gameObject._alphaBR),
            gameObject.tintFill, frame.glTexture, unit
        );

        s.manager.postBatch(gameObject);
    },

    batchTexture (
        gameObject,
        texture,
        textureWidth, textureHeight,
        srcX, srcY,
        srcWidth, srcHeight,
        scaleX, scaleY,
        rotation,
        flipX, flipY,
        scrollFactorX, scrollFactorY,
        displayOriginX, displayOriginY,
        frameX, frameY, frameWidth, frameHeight,
        tintTL, tintTR, tintBL, tintBR, tintEffect,
        uOffset, vOffset,
        camera,
        parentTransformMatrix,
        skipFlip,
        textureUnit,
        skipPrePost
    )
    {
        var s = this;

        s.manager.set(s, gameObject);

        var ox = frameX;
        var oy = frameY;
        var uw = frameWidth;
        var uh = frameHeight;
        var w = srcWidth;
        var h = srcHeight;
        var x = -displayOriginX;
        var y = -displayOriginY;

        if (gameObject && gameObject.isCropped)
        {
            var crop = gameObject._crop;
            var cx = crop.x;
            var cy = crop.y;

            uw = w = srcWidth = crop.width;
            uh = h = srcHeight = crop.height;
            ox = flipX ? (frameWidth - cx - uw) : cx;
            oy = flipY ? (frameHeight - cy - uh) : cy;
            x += cx;
            y += cy;
        }

        var u0 = (ox / textureWidth) + uOffset;
        var v0 = (oy / textureHeight) + vOffset;
        var u1 = (ox + uw) / textureWidth + uOffset;
        var v1 = (oy + uh) / textureHeight + vOffset;

        flipY = flipY ^ (!skipFlip && texture.isRenderTexture ? 1 : 0);

        if (flipX)
        {
            w = -w;
            x += srcWidth;
        }

        if (flipY)
        {
            h = -h;
            y += srcHeight;
        }

        var quad = buildQuad(
            s,
            srcX, srcY,
            rotation,
            scaleX, scaleY,
            scrollFactorX, scrollFactorY,
            x, y, w, h,
            camera, parentTransformMatrix
        );

        if (textureUnit === undefined || textureUnit === null)
        {
            textureUnit = s.setTexture2D(texture);
        }

        var runPrePost = gameObject && !skipPrePost;

        if (runPrePost)
        {
            s.manager.preBatch(gameObject);
        }

        emitTexQuad(s, gameObject, quad, u0, v0, u1, v1, tintTL, tintTR, tintBL, tintBR, tintEffect, texture, textureUnit);

        if (runPrePost)
        {
            s.manager.postBatch(gameObject);
        }
    },

    batchTextureFrame (frame, x, y, tint, alpha, transformMatrix, parentTransformMatrix)
    {
        var s = this;

        s.manager.set(s);

        var spriteMatrix = s._tempMatrix1.copyFrom(transformMatrix);
        var calcMatrix = spriteMatrix;

        if (parentTransformMatrix)
        {
            calcMatrix = s._tempMatrix2;
            spriteMatrix.multiply(parentTransformMatrix, calcMatrix);
        }

        var quad = calcMatrix.setQuad(x, y, x + frame.width, y + frame.height);
        var unit = s.setTexture2D(frame.source.glTexture);

        tint = Utils.getTintAppendFloatAlpha(tint, alpha);

        emitTexQuad(s, null, quad, frame.u0, frame.v0, frame.u1, frame.v1, tint, tint, tint, tint, 0, frame.glTexture, unit);
    },

    batchFillRect (x, y, width, height, currentMatrix, parentMatrix)
    {
        var q = prepShape(this, currentMatrix, parentMatrix).setQuad(x, y, x + width, y + height);

        emitSolidQuad(this, q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], this.fillTint);
    },

    batchFillTriangle (x0, y0, x1, y1, x2, y2, currentMatrix, parentMatrix)
    {
        emitFillTri(this, prepShape(this, currentMatrix, parentMatrix), x0, y0, x1, y1, x2, y2, this.fillTint);
    },

    batchStrokeTriangle (x0, y0, x1, y1, x2, y2, lineWidth, currentMatrix, parentMatrix)
    {
        var t = this.tempTriangle;

        t[0].x = t[3].x = x0;
        t[0].y = t[3].y = y0;
        t[1].x = x1;
        t[1].y = y1;
        t[2].x = x2;
        t[2].y = y2;
        t[0].width = t[1].width = t[2].width = t[3].width = lineWidth;

        this.batchStrokePath(t, lineWidth, false, currentMatrix, parentMatrix);
    },

    batchFillPath (path, currentMatrix, parentMatrix)
    {
        var m = prepShape(this, currentMatrix, parentMatrix);
        var cache = this.polygonCache;
        var tint = this.fillTint;
        var i;

        try
        {
            for (i = 0; i < path.length; i++)
            {
                cache.push(path[i].x, path[i].y);
            }

            var indices = Earcut(cache);

            for (i = 0; i < indices.length; i += 3)
            {
                var p0 = indices[i] * 2;
                var p1 = indices[i + 1] * 2;
                var p2 = indices[i + 2] * 2;

                emitFillTri(
                    this, m,
                    cache[p0], cache[p0 + 1],
                    cache[p1], cache[p1 + 1],
                    cache[p2], cache[p2 + 1],
                    tint
                );
            }
        }
        finally
        {
            cache.length = 0;
        }
    },

    batchStrokePath (path, lineWidth, pathOpen, currentMatrix, parentMatrix)
    {
        var s = this;

        s.renderer.pipelines.set(s);

        s.prevQuad[4] = s.firstQuad[4] = 0;

        var pathLength = path.length - 1;

        for (var i = 0; i < pathLength; i++)
        {
            var p0 = path[i];
            var p1 = path[i + 1];

            s.batchLine(
                p0.x, p0.y,
                p1.x, p1.y,
                p0.width / 2, p1.width / 2,
                lineWidth, i,
                !pathOpen && (i === pathLength - 1),
                currentMatrix, parentMatrix
            );
        }
    },

    batchLine (ax, ay, bx, by, aLineWidth, bLineWidth, lineWidth, index, closePath, currentMatrix, parentMatrix)
    {
        var s = this;
        var m = prepShape(s, currentMatrix, parentMatrix);
        var dx = bx - ax;
        var dy = by - ay;
        var len = Math.sqrt(dx * dx + dy * dy);

        if (len === 0)
        {
            return;
        }

        var ndx = ax - bx;
        var al0 = aLineWidth * dy / len;
        var al1 = aLineWidth * ndx / len;
        var bl0 = bLineWidth * dy / len;
        var bl1 = bLineWidth * ndx / len;

        var lx0 = bx - bl0;
        var ly0 = by - bl1;
        var lx1 = ax - al0;
        var ly1 = ay - al1;
        var lx2 = bx + bl0;
        var ly2 = by + bl1;
        var lx3 = ax + al0;
        var ly3 = ay + al1;

        var brX = m.getX(lx0, ly0);
        var brY = m.getY(lx0, ly0);
        var blX = m.getX(lx1, ly1);
        var blY = m.getY(lx1, ly1);
        var trX = m.getX(lx2, ly2);
        var trY = m.getY(lx2, ly2);
        var tlX = m.getX(lx3, ly3);
        var tlY = m.getY(lx3, ly3);

        var tint = s.strokeTint;

        emitSolidQuad(s, tlX, tlY, blX, blY, brX, brY, trX, trY, tint);

        if (lineWidth <= 2)
        {
            return;
        }

        var prev = s.prevQuad;
        var first = s.firstQuad;

        if (index > 0 && prev[4])
        {
            emitSolidQuad(s, tlX, tlY, blX, blY, prev[0], prev[1], prev[2], prev[3], tint);
        }
        else
        {
            setQuadCache(first, tlX, tlY, blX, blY);
        }

        if (closePath && first[4])
        {
            emitSolidQuad(s, brX, brY, trX, trY, first[0], first[1], first[2], first[3], tint);
        }
        else
        {
            setQuadCache(prev, brX, brY, trX, trY);
        }
    },

    destroy ()
    {
        var s = this;

        if (s._destroying || s._destroyed)
        {
            return s;
        }

        var g = slimUnsupported.createGuard();
        var m1 = s._tempMatrix1;
        var m2 = s._tempMatrix2;
        var m3 = s._tempMatrix3;
        var cm = s.calcMatrix;

        s._tempMatrix1 = s._tempMatrix2 = s._tempMatrix3 = s.calcMatrix = null;
        s._destroying = true;

        try
        {
            g.run(m1 && m1.destroy, m1);
            g.run(m2 && m2.destroy, m2);
            g.run(m3 && m3.destroy, m3);
            g.run(cm && cm.destroy, cm);

            s._destroying = false;

            g.run(WebGLPipeline.prototype.destroy, s);
        }
        finally
        {
            s._destroyed = true;
            s._destroying = false;
            s.tempTriangle = s.strokeTint = s.fillTint = s.currentFrame =
                s.firstQuad = s.prevQuad = s.polygonCache = null;
        }

        g.rethrow();

        return s;
    }

});

module.exports = MultiPipeline;
