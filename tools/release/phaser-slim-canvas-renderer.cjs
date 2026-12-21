/**
 * Slim Renderer.Canvas.CanvasRenderer for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/canvas/CanvasRenderer.js` (~16.9 kB source / ~4.6 kB min), this:
 * 1. Drops `CanvasSnapshot` (`snapshot`, `snapshotArea`, `snapshotPixel`, `snapshotCanvas` fail loud),
 *    `GetBlendModes` (replaced with static 28-entry ES2022 standard composite table, eliminating
 *    `renderer/canvas/utils/GetBlendModes.js`), unused `_tempMatrix3`, `snapshotState`, and dead
 *    `renderToTexture` / `mask` branches (failing loud before `ctx.save()` if invoked).
 * 2. Preserves full Canvas2D fallback rendering parity (`preRender`, `render`, `postRender`,
 *    `batchSprite` with `isCropped`/`flipX`/`flipY`/`roundPixels`/`renderRoundPixels`/`parentTransformMatrix`/
 *    `scaleMode`/`blendModes`, `resize`/`onResize`, `resetTransform`, `setBlendMode`, `setContext`,
 *    `setAlpha`, and all `Renderer.Events` + `CameraEvents`).
 * 3. Fixes stock Phaser's pre-boot & post-boot `destroy()` listener leaks by detaching `GameEvents.BOOT`,
 *    `TextureEvents.READY`, and `ScaleEvents.RESIZE` cleanly and clearing `currentContext` idempotently.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CameraEvents = require('phaser/src/cameras/2d/events/index.js');
var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/const.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/renderer/events/index.js');
var GameEvents = require('phaser/src/core/events/index.js');
var ScaleEvents = require('phaser/src/scale/events/index.js');
var TextureEvents = require('phaser/src/textures/events/index.js');
var TransformMatrix = require('phaser/src/gameobjects/components/TransformMatrix.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var RENDERER_NAME = 'Renderer.Canvas.CanvasRenderer';
var BLEND_MODES = 'source-over lighter multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity destination-out source-in source-out source-atop destination-over destination-in destination-out destination-atop lighter copy xor'.split(' ');

function unsupported (suffix)
{
    slimUnsupported.unsupported(RENDERER_NAME + '.' + suffix);
}

function isDead (r)
{
    return r._destroying || r._destroyed;
}

function resetCtx (ctx)
{
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
}

function fillBg (ctx, color, x, y, width, height)
{
    ctx.fillStyle = color.rgba;
    ctx.fillRect(x, y, width, height);
}

var CanvasRenderer = new Class({

    Extends: EventEmitter,

    initialize:

    function CanvasRenderer (game)
    {
        var s = this;

        EventEmitter.call(s);

        var gameConfig = game.config;

        s.config = {
            clearBeforeRender: gameConfig.clearBeforeRender,
            backgroundColor: gameConfig.backgroundColor,
            antialias: gameConfig.antialias,
            roundPixels: gameConfig.roundPixels,
            transparent: gameConfig.transparent
        };

        s.game = game;
        s.type = CONST.CANVAS;
        s.drawCount = s.width = s.height = 0;
        s.gameCanvas = game.canvas;

        s.gameContext = gameConfig.context || s.gameCanvas.getContext('2d', {
            alpha: gameConfig.transparent,
            desynchronized: gameConfig.desynchronized,
            willReadFrequently: false
        });
        s.currentContext = s.gameContext;
        s.antialias = gameConfig.antialias;
        s.blendModes = BLEND_MODES.slice();
        s._tempMatrix1 = new TransformMatrix();
        s._tempMatrix2 = new TransformMatrix();
        s.isBooted = s._destroying = s._destroyed = false;

        s.init();
    },

    init ()
    {
        var game = this.game;

        try
        {
            game.events.once(GameEvents.BOOT, this.onGameBoot, this);
            game.textures.once(TextureEvents.READY, this.boot, this);
        }
        catch (err)
        {
            try { this.destroy(); } catch (_e) {}

            throw err;
        }
    },

    onGameBoot ()
    {
        var config = this.config;
        var ctx = this.gameContext;
        var gameCanvas = this.gameCanvas;

        if (!isDead(this) && !config.transparent && ctx && gameCanvas)
        {
            fillBg(ctx, config.backgroundColor, 0, 0, gameCanvas.width, gameCanvas.height);
        }
    },

    boot ()
    {
        var game = this.game;

        if (this.isBooted || isDead(this) || !game || !game.scale)
        {
            return;
        }

        var baseSize = game.scale.baseSize;

        this.width = baseSize.width;
        this.height = baseSize.height;
        this.isBooted = true;

        game.scale.on(ScaleEvents.RESIZE, this.onResize, this);

        this.resize(baseSize.width, baseSize.height);
    },

    onResize (gameSize, baseSize)
    {
        if (!baseSize || isDead(this))
        {
            return;
        }

        if (baseSize.width !== this.width || baseSize.height !== this.height)
        {
            this.resize(baseSize.width, baseSize.height);
        }
    },

    resize (width, height)
    {
        this.width = width;
        this.height = height;

        this.emit(Events.RESIZE, width, height);
    },

    resetTransform ()
    {
        this.currentContext.setTransform(1, 0, 0, 1, 0, 0);
    },

    setBlendMode (blendMode)
    {
        this.currentContext.globalCompositeOperation = blendMode;

        return this;
    },

    setContext (ctx)
    {
        this.currentContext = ctx || this.gameContext;

        return this;
    },

    setAlpha (alpha)
    {
        this.currentContext.globalAlpha = alpha;

        return this;
    },

    preRender ()
    {
        var ctx = this.gameContext;

        if (!ctx)
        {
            return;
        }

        var config = this.config;
        var width = this.width;
        var height = this.height;

        resetCtx(ctx);

        this.emit(Events.PRE_RENDER_CLEAR);

        if (config.clearBeforeRender)
        {
            ctx.clearRect(0, 0, width, height);

            if (!config.transparent)
            {
                fillBg(ctx, config.backgroundColor, 0, 0, width, height);
            }
        }

        ctx.save();

        this.drawCount = 0;

        this.emit(Events.PRE_RENDER);
    },

    render (scene, children, camera)
    {
        if (camera.renderToTexture)
        {
            unsupported('renderToTexture');
        }

        if (camera.mask)
        {
            unsupported('mask');
        }

        var childCount = children.length;

        this.emit(Events.RENDER, scene, camera);

        var cx = camera.x;
        var cy = camera.y;
        var cw = camera.width;
        var ch = camera.height;
        var ctx = scene.sys.context;

        ctx.save();

        try
        {
            if (this.game && this.game.scene && this.game.scene.customViewports)
            {
                ctx.beginPath();
                ctx.rect(cx, cy, cw, ch);
                ctx.clip();
            }

            camera.emit(CameraEvents.PRE_RENDER, camera);

            this.currentContext = ctx;

            if (!camera.transparent)
            {
                fillBg(ctx, camera.backgroundColor, cx, cy, cw, ch);
            }

            ctx.globalAlpha = camera.alpha;
            ctx.globalCompositeOperation = 'source-over';

            this.drawCount += childCount;

            camera.matrix.copyToContext(ctx);

            for (var i = 0; i < childCount; i++)
            {
                var child = children[i];

                if (child.mask)
                {
                    unsupported('mask');
                }

                child.renderCanvas(this, child, camera);
            }

            resetCtx(ctx);

            if (camera.flashEffect)
            {
                camera.flashEffect.postRenderCanvas(ctx);
            }

            if (camera.fadeEffect)
            {
                camera.fadeEffect.postRenderCanvas(ctx);
            }

            camera.dirty = false;
        }
        finally
        {
            ctx.restore();
        }

        camera.emit(CameraEvents.POST_RENDER, camera);
    },

    postRender ()
    {
        var ctx = this.gameContext;

        if (!ctx)
        {
            return;
        }

        ctx.restore();

        this.emit(Events.POST_RENDER);
    },

    batchSprite (sprite, frame, camera, parentTransformMatrix)
    {
        if (sprite.mask)
        {
            unsupported('mask');
        }

        var alpha = camera.alpha * sprite.alpha;

        if (alpha === 0)
        {
            return;
        }

        var ctx = this.currentContext;
        var camMatrix = this._tempMatrix1;
        var spriteMatrix = this._tempMatrix2;
        var cd = frame.canvasData;
        var frameX = cd.x;
        var frameY = cd.y;
        var frameWidth = frame.cutWidth;
        var frameHeight = frame.cutHeight;
        var customPivot = frame.customPivot;
        var source = frame.source;
        var res = source.resolution;
        var displayOriginX = sprite.displayOriginX;
        var displayOriginY = sprite.displayOriginY;
        var x = -displayOriginX + frame.x;
        var y = -displayOriginY + frame.y;
        var sfx = sprite.flipX;
        var sfy = sprite.flipY;

        if (sprite.isCropped)
        {
            var crop = sprite._crop;

            if (crop.flipX !== sfx || crop.flipY !== sfy)
            {
                frame.updateCropUVs(crop, sfx, sfy);
            }

            frameWidth = crop.cw;
            frameHeight = crop.ch;
            frameX = crop.cx;
            frameY = crop.cy;
            x = -displayOriginX + crop.x;
            y = -displayOriginY + crop.y;

            if (sfx)
            {
                x = -x - frameWidth;
            }

            if (sfy)
            {
                y = -y - frameHeight;
            }
        }

        if (!customPivot)
        {
            if (sfx)
            {
                x += (-frame.realWidth + (displayOriginX * 2));
            }

            if (sfy)
            {
                y += (-frame.realHeight + (displayOriginY * 2));
            }
        }

        var gx = sprite.x;
        var gy = sprite.y;

        if (camera.roundPixels)
        {
            gx = Math.floor(gx);
            gy = Math.floor(gy);
        }

        spriteMatrix.applyITRS(gx, gy, sprite.rotation, sfx ? -sprite.scaleX : sprite.scaleX, sfy ? -sprite.scaleY : sprite.scaleY);

        camMatrix.copyFrom(camera.matrix);

        var sx = camera.scrollX * sprite.scrollFactorX;
        var sy = camera.scrollY * sprite.scrollFactorY;

        if (parentTransformMatrix)
        {
            camMatrix.multiplyWithOffset(parentTransformMatrix, -sx, -sy);
            spriteMatrix.e = gx;
            spriteMatrix.f = gy;
        }
        else
        {
            spriteMatrix.e -= sx;
            spriteMatrix.f -= sy;
        }

        camMatrix.multiply(spriteMatrix);

        if (camera.renderRoundPixels)
        {
            camMatrix.e = Math.floor(camMatrix.e + 0.5);
            camMatrix.f = Math.floor(camMatrix.f + 0.5);
        }

        ctx.save();

        try
        {
            camMatrix.setToContext(ctx);

            ctx.globalCompositeOperation = this.blendModes[sprite.blendMode];
            ctx.globalAlpha = alpha;
            ctx.imageSmoothingEnabled = !source.scaleMode;

            if (frameWidth > 0 && frameHeight > 0)
            {
                var fw = frameWidth / res;
                var fh = frameHeight / res;

                if (camera.roundPixels)
                {
                    x = Math.floor(x + 0.5);
                    y = Math.floor(y + 0.5);
                    fw += 0.5;
                    fh += 0.5;
                }

                ctx.drawImage(
                    source.image,
                    frameX, frameY,
                    frameWidth, frameHeight,
                    x, y,
                    fw, fh
                );
            }
        }
        finally
        {
            ctx.restore();
        }
    },

    destroy ()
    {
        var s = this;

        if (isDead(s))
        {
            return;
        }

        s._destroying = true;

        var game = s.game;
        var g = slimUnsupported.createGuard();

        try
        {
            if (game)
            {
                g.off(game.events, GameEvents.BOOT, s.onGameBoot, s);
                g.off(game.textures, TextureEvents.READY, s.boot, s);
                g.off(game.scale, ScaleEvents.RESIZE, s.onResize, s);
            }
        }
        finally
        {
            g.run(s.removeAllListeners, s);

            s._destroying = s.isBooted = false;
            s._destroyed = true;
            s.game = s.gameCanvas = s.gameContext = s.currentContext = null;
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    CanvasRenderer.prototype,
    RENDERER_NAME,
    'snapshot snapshotArea snapshotPixel snapshotCanvas'
);

module.exports = CanvasRenderer;
