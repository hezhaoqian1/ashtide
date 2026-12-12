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

function unsupportedMaskMethod (methodName)
{
    throw new Error(
        'GameObjects.Components.Mask.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser BitmapMask/GeometryMask.'
    );
}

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
    },

    createBitmapMask: function ()
    {
        unsupportedMaskMethod('createBitmapMask');
    },

    createGeometryMask: function ()
    {
        unsupportedMaskMethod('createGeometryMask');
    }
};

module.exports = Mask;
