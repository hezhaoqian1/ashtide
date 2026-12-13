/**
 * Slim GameObjects.Components.Mask mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves the exact `mask` field, `setMask`, and `clearMask` lifecycle expected by
 * Graphics, Image, Text, WebGLRenderer, and CanvasRenderer while pruning unused
 * `display/mask/BitmapMask.js` and `display/mask/GeometryMask.js` (~28 kB raw source).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var Mask = {
    mask: null,

    setMask: function (mask)
    {
        this.mask = mask;

        return this;
    },

    clearMask: function (destroyMask)
    {
        if (destroyMask === undefined) { destroyMask = false; }

        if (destroyMask && this.mask && typeof this.mask.destroy === 'function')
        {
            this.mask.destroy();
        }

        this.mask = null;

        return this;
    }
};

slimUnsupported.attachPruned(Mask, 'GameObjects.Components.Mask', 'createBitmapMask createGeometryMask');

module.exports = Mask;
