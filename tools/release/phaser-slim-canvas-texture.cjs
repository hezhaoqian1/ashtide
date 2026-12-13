/**
 * Slim Textures.CanvasTexture for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide creates CanvasTextures via `Text` (`addCanvas`), `Graphics.generateTexture` (`createCanvas`),
 * and baked HUD badges (`createCanvas` + `getContext()` + `refresh()`) without ever reading pixels
 * via `getPixel`/`getPixels`/`getData`/`setPixel`/`putData`/`draw`/`drawFrame`/`update`.
 *
 * Compared to stock Phaser 3.90 `textures/CanvasTexture.js` (~5.9 kB code), this:
 * 1. Eliminates the synchronous `context.getImageData(0, 0, width, height)` GPU->CPU stall and
 *    unused `ImageData`/`ArrayBuffer`/`Uint32Array` heap allocations on every Text, Graphics
 *    `generateTexture`, and `createCanvas` call (and avoids forcing `{ willReadFrequently: true }`
 *    on newly created CanvasTexture contexts).
 * 2. Drops unused `Clamp` and `Color` dependencies and 9 unused pixel/blit methods.
 * 3. Preserves exact `Texture` inheritance, `'__BASE'` frame setup, `canvas`, `context`, `width`,
 *    `height`, `refresh()`, `getCanvas()`, `getContext()`, `clear()`, `setSize()`, and idempotent `destroy()`.
 * 4. Fails loudly if pruned pixel-readback/blit methods are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/const.js');
var IsSizePowerOfTwo = require('phaser/src/math/pow2/IsSizePowerOfTwo.js');
var Texture = require('phaser/src/textures/Texture.js');

function unsupportedSlimCanvasTexture (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Textures.CanvasTexture.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable CanvasTexture pixel readback or blit helpers.'
    );
}

var CanvasTexture = new Class({

    Extends: Texture,

    initialize:

    function CanvasTexture (manager, key, source, width, height)
    {
        Texture.call(this, manager, key, source, width, height);

        this.add('__BASE', 0, 0, 0, width, height);

        this._source = this.frames['__BASE'].source;
        this.canvas = this._source.image;
        this.context = this.canvas ? this.canvas.getContext('2d') : null;
        this.width = width;
        this.height = height;

        this.imageData = null;
        this.data = null;
        this.pixels = null;
        this.buffer = null;
        this._destroyed = false;
    },

    update: function () { unsupportedSlimCanvasTexture('update'); },
    draw: function () { unsupportedSlimCanvasTexture('draw'); },
    drawFrame: function () { unsupportedSlimCanvasTexture('drawFrame'); },
    setPixel: function () { unsupportedSlimCanvasTexture('setPixel'); },
    putData: function () { unsupportedSlimCanvasTexture('putData'); },
    getData: function () { unsupportedSlimCanvasTexture('getData'); },
    getPixel: function () { unsupportedSlimCanvasTexture('getPixel'); },
    getPixels: function () { unsupportedSlimCanvasTexture('getPixels'); },
    getIndex: function () { unsupportedSlimCanvasTexture('getIndex'); },

    refresh: function ()
    {
        if (this._source)
        {
            this._source.update();
        }

        return this;
    },

    getCanvas: function ()
    {
        return this.canvas;
    },

    getContext: function ()
    {
        return this.context;
    },

    clear: function (x, y, width, height, update)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }
        if (width === undefined) { width = this.width; }
        if (height === undefined) { height = this.height; }
        if (update === undefined) { update = true; }

        if (this.context)
        {
            this.context.clearRect(x, y, width, height);
        }

        if (update && this.manager && this.manager.game && this.manager.game.config && this.manager.game.config.renderType === CONST.WEBGL)
        {
            this.refresh();
        }

        return this;
    },

    setSize: function (width, height)
    {
        if (height === undefined) { height = width; }

        if (!this.canvas || !this._source || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        {
            return this;
        }

        if (width !== this.width || height !== this.height)
        {
            this.canvas.width = width;
            this.canvas.height = height;

            this._source.width = width;
            this._source.height = height;
            this._source.isPowerOf2 = IsSizePowerOfTwo(width, height);

            this.frames['__BASE'].setSize(width, height, 0, 0);

            this.width = width;
            this.height = height;

            this.refresh();
        }

        return this;
    },

    destroy: function ()
    {
        if (this._destroyed)
        {
            return;
        }

        this._destroyed = true;

        Texture.prototype.destroy.call(this);

        this._source = null;
        this.canvas = null;
        this.context = null;
        this.imageData = null;
        this.data = null;
        this.pixels = null;
        this.buffer = null;
    }

});

module.exports = CanvasTexture;
