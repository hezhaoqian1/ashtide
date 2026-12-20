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

var BLEND_MODES = [
    'source-over',
    'lighter',
    'multiply',
    'screen',
    'overlay',
    'darken',
    'lighten',
    'color-dodge',
    'color-burn',
    'hard-light',
    'soft-light',
    'difference',
    'exclusion',
    'hue',
    'saturation',
    'color',
    'luminosity',
    'destination-out',
    'source-in',
    'source-out',
    'source-atop',
    'destination-over',
    'destination-in',
    'destination-out',
    'destination-atop',
    'lighter',
    'copy',
    'xor'
];

function isDead (r)
{
    return r._destroying || r._destroyed;
}

var CanvasRenderer = new Class({

    Extends: EventEmitter,

    initialize:

    function CanvasRenderer (game)
    {
        EventEmitter.call(this);

        var gameConfig = game.config;

        this.config = {
            clearBeforeRender: gameConfig.clearBeforeRender,
            backgroundColor: gameConfig.backgroundColor,
            antialias: gameConfig.antialias,
            roundPixels: gameConfig.roundPixels,
            transparent: gameConfig.transparent
        };

        this.game = game;
        this.type = CONST.CANVAS;
        this.drawCount = 0;
        this.width = 0;
        this.height = 0;
        this.gameCanvas = game.canvas;

        var contextOptions = {
            alpha: gameConfig.transparent,
            desynchronized: gameConfig.desynchronized,
            willReadFrequently: false
        };

        this.gameContext = gameConfig.context ? gameConfig.context : this.gameCanvas.getContext('2d', contextOptions);
        this.currentContext = this.gameContext;
        this.antialias = gameConfig.antialias;
        this.blendModes = BLEND_MODES.slice();
        this._tempMatrix1 = new TransformMatrix();
        this._tempMatrix2 = new TransformMatrix();
        this.isBooted = this._destroying = this._destroyed = false;

        this.init();
    },

    init: function ()
    {
        var game = this.game;

        game.events.once(GameEvents.BOOT, this.onGameBoot, this);
        game.textures.once(TextureEvents.READY, this.boot, this);
    },

    onGameBoot: function ()
    {
        var config = this.config;

        if (!isDead(this) && !config.transparent && this.gameContext && this.gameCanvas)
        {
            var ctx = this.gameContext;
            var gameCanvas = this.gameCanvas;

            ctx.fillStyle = config.backgroundColor.rgba;
            ctx.fillRect(0, 0, gameCanvas.width, gameCanvas.height);
        }
    },

    boot: function ()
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

    onResize: function (gameSize, baseSize)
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

    resize: function (width, height)
    {
        this.width = width;
        this.height = height;

        this.emit(Events.RESIZE, width, height);
    },

    resetTransform: function ()
    {
        this.currentContext.setTransform(1, 0, 0, 1, 0, 0);
    },

    setBlendMode: function (blendMode)
    {
        this.currentContext.globalCompositeOperation = blendMode;

        return this;
    },

    setContext: function (ctx)
    {
        this.currentContext = ctx ? ctx : this.gameContext;

        return this;
    },

    setAlpha: function (alpha)
    {
        this.currentContext.globalAlpha = alpha;

        return this;
    },

    preRender: function ()
    {
        var ctx = this.gameContext;

        if (!ctx)
        {
            return;
        }

        var config = this.config;
        var width = this.width;
        var height = this.height;

        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        this.emit(Events.PRE_RENDER_CLEAR);

        if (config.clearBeforeRender)
        {
            ctx.clearRect(0, 0, width, height);

            if (!config.transparent)
            {
                ctx.fillStyle = config.backgroundColor.rgba;
                ctx.fillRect(0, 0, width, height);
            }
        }

        ctx.save();

        this.drawCount = 0;

        this.emit(Events.PRE_RENDER);
    },

    render: function (scene, children, camera)
    {
        if (camera.renderToTexture)
        {
            slimUnsupported.unsupported('Renderer.Canvas.CanvasRenderer.renderToTexture');
        }

        if (camera.mask)
        {
            slimUnsupported.unsupported('Renderer.Canvas.CanvasRenderer.mask');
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
                ctx.fillStyle = camera.backgroundColor.rgba;
                ctx.fillRect(cx, cy, cw, ch);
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
                    slimUnsupported.unsupported('Renderer.Canvas.CanvasRenderer.mask');
                }

                child.renderCanvas(this, child, camera);
            }

            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 1;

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

    postRender: function ()
    {
        var ctx = this.gameContext;

        if (!ctx)
        {
            return;
        }

        ctx.restore();

        this.emit(Events.POST_RENDER);
    },

    batchSprite: function (sprite, frame, camera, parentTransformMatrix)
    {
        if (sprite.mask)
        {
            slimUnsupported.unsupported('Renderer.Canvas.CanvasRenderer.mask');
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
        var res = frame.source.resolution;
        var displayOriginX = sprite.displayOriginX;
        var displayOriginY = sprite.displayOriginY;
        var x = -displayOriginX + frame.x;
        var y = -displayOriginY + frame.y;

        if (sprite.isCropped)
        {
            var crop = sprite._crop;

            if (crop.flipX !== sprite.flipX || crop.flipY !== sprite.flipY)
            {
                frame.updateCropUVs(crop, sprite.flipX, sprite.flipY);
            }

            frameWidth = crop.cw;
            frameHeight = crop.ch;
            frameX = crop.cx;
            frameY = crop.cy;
            x = -displayOriginX + crop.x;
            y = -displayOriginY + crop.y;

            if (sprite.flipX)
            {
                x = x >= 0 ? -(x + frameWidth) : (Math.abs(x) - frameWidth);
            }

            if (sprite.flipY)
            {
                y = y >= 0 ? -(y + frameHeight) : (Math.abs(y) - frameHeight);
            }
        }

        var flipX = 1;
        var flipY = 1;

        if (sprite.flipX)
        {
            if (!customPivot)
            {
                x += (-frame.realWidth + (displayOriginX * 2));
            }

            flipX = -1;
        }

        if (sprite.flipY)
        {
            if (!customPivot)
            {
                y += (-frame.realHeight + (displayOriginY * 2));
            }

            flipY = -1;
        }

        var gx = sprite.x;
        var gy = sprite.y;

        if (camera.roundPixels)
        {
            gx = Math.floor(gx);
            gy = Math.floor(gy);
        }

        spriteMatrix.applyITRS(gx, gy, sprite.rotation, sprite.scaleX * flipX, sprite.scaleY * flipY);

        camMatrix.copyFrom(camera.matrix);

        if (parentTransformMatrix)
        {
            camMatrix.multiplyWithOffset(parentTransformMatrix, -camera.scrollX * sprite.scrollFactorX, -camera.scrollY * sprite.scrollFactorY);
            spriteMatrix.e = gx;
            spriteMatrix.f = gy;
        }
        else
        {
            spriteMatrix.e -= camera.scrollX * sprite.scrollFactorX;
            spriteMatrix.f -= camera.scrollY * sprite.scrollFactorY;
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
            ctx.imageSmoothingEnabled = !frame.source.scaleMode;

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
                    frame.source.image,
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

    destroy: function ()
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
    'Renderer.Canvas.CanvasRenderer',
    'snapshot snapshotArea snapshotPixel snapshotCanvas'
);

module.exports = CanvasRenderer;
