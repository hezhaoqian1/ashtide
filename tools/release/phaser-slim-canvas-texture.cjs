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
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var CanvasTexture = new Class({

    Extends: Texture,

    initialize:

    function CanvasTexture (manager, key, source, width, height)
    {
        Texture.call(this, manager, key, source, width, height);

        try
        {
            this.add('__BASE', 0, 0, 0, width, height);

            this._source = this.frames['__BASE'].source;
            this.canvas = this._source.image;
            this.context = this.canvas ? this.canvas.getContext('2d') : null;
            this.width = width;
            this.height = height;

            this.imageData = this.data = this.pixels = this.buffer = null;
            this._destroyed = false;
        }
        catch (err)
        {
            this._destroyed = true;
            this.manager = null;

            try
            {
                Texture.prototype.destroy.call(this);
            }
            catch (_cleanupErr)
            {
                // Preserve original constructor error.
            }

            this._source = this.canvas = this.context = this.imageData = this.data = this.pixels = this.buffer = null;

            throw err;
        }
    },

    refresh ()
    {
        if (!this._destroyed && this._source)
        {
            this._source.update();
        }

        return this;
    },

    getCanvas ()
    {
        return this.canvas;
    },

    getContext ()
    {
        return this.context;
    },

    clear (x, y, width, height, update)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }
        if (width === undefined) { width = this.width; }
        if (height === undefined) { height = this.height; }
        if (update === undefined) { update = true; }

        if (this._destroyed)
        {
            return this;
        }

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

    setSize (width, height)
    {
        if (height === undefined) { height = width; }

        if (this._destroyed || !this.canvas || !this._source || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        {
            return this;
        }

        if (width !== this.width || height !== this.height)
        {
            this.canvas.width = this._source.width = this.width = width;
            this.canvas.height = this._source.height = this.height = height;
            this._source.isPowerOf2 = IsSizePowerOfTwo(width, height);

            this.frames.__BASE.setSize(width, height, 0, 0);

            this.refresh();
        }

        return this;
    },

    destroy ()
    {
        if (this._destroyed)
        {
            return;
        }

        this._destroyed = true;

        try
        {
            Texture.prototype.destroy.call(this);
        }
        finally
        {
            this._source = this.canvas = this.context = this.imageData = this.data = this.pixels = this.buffer = null;
        }
    }

});

slimUnsupported.attachPruned(
    CanvasTexture.prototype,
    'Textures.CanvasTexture',
    'update draw drawFrame setPixel putData getData getPixel getPixels getIndex'
);

module.exports = CanvasTexture;
