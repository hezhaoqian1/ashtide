/**
 * Lightweight FX component stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Phaser's PostPipeline mixin instantiates `new FX(this, true/false)` for Cameras,
 * Graphics, Images, and Text, and `GameObject.destroy()` / `PostPipeline.clearFX()`
 * call `clear()` and `destroy()` on those instances. Stock `FX.js` statically requires
 * all 14 FX controllers in `phaser/src/fx/` even when a game never applies PreFX/PostFX.
 *
 * This stub preserves the full GameObject/Camera construction and teardown lifecycle
 * while failing loudly if any code attempts to add FX controllers in slim mode.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');

function unsupportedSlimFX (methodName)
{
    throw new Error(
        'FX.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser FX.'
    );
}

var FX = new Class({

    initialize:

    function FX (gameObject, isPost)
    {
        this.gameObject = gameObject;
        this.isPost = Boolean(isPost);
        this.enabled = false;
        this.list = [];
        this.padding = 0;
    },

    setPadding: function (padding)
    {
        this.padding = (padding === undefined) ? 0 : padding;

        return this.gameObject;
    },

    onFXCopy: function ()
    {
    },

    onFX: function ()
    {
    },

    enable: function ()
    {
        if (this.isPost)
        {
            return;
        }

        unsupportedSlimFX('enable');
    },

    clear: function ()
    {
        if (this.isPost)
        {
            if (this.gameObject && typeof this.gameObject.resetPostPipeline === 'function')
            {
                this.gameObject.resetPostPipeline(true);
            }
        }
        else
        {
            var list = this.list;

            for (var i = 0; i < list.length; i++)
            {
                if (list[i] && typeof list[i].destroy === 'function')
                {
                    list[i].destroy();
                }
            }

            this.list = [];
        }

        this.enabled = false;

        return this.gameObject;
    },

    remove: function ()
    {
        return this.gameObject;
    },

    disable: function (clear)
    {
        if (clear === undefined) { clear = false; }

        if (!this.isPost && this.gameObject && typeof this.gameObject.resetPipeline === 'function')
        {
            this.gameObject.resetPipeline();
        }

        this.enabled = false;

        if (clear)
        {
            this.clear();
        }

        return this.gameObject;
    },

    add: function () { unsupportedSlimFX('add'); },
    addGlow: function () { unsupportedSlimFX('addGlow'); },
    addShadow: function () { unsupportedSlimFX('addShadow'); },
    addPixelate: function () { unsupportedSlimFX('addPixelate'); },
    addVignette: function () { unsupportedSlimFX('addVignette'); },
    addShine: function () { unsupportedSlimFX('addShine'); },
    addBlur: function () { unsupportedSlimFX('addBlur'); },
    addGradient: function () { unsupportedSlimFX('addGradient'); },
    addBloom: function () { unsupportedSlimFX('addBloom'); },
    addColorMatrix: function () { unsupportedSlimFX('addColorMatrix'); },
    addCircle: function () { unsupportedSlimFX('addCircle'); },
    addBarrel: function () { unsupportedSlimFX('addBarrel'); },
    addDisplacement: function () { unsupportedSlimFX('addDisplacement'); },
    addWipe: function () { unsupportedSlimFX('addWipe'); },
    addReveal: function () { unsupportedSlimFX('addReveal'); },
    addBokeh: function () { unsupportedSlimFX('addBokeh'); },
    addTiltShift: function () { unsupportedSlimFX('addTiltShift'); },

    destroy: function ()
    {
        this.clear();
        this.gameObject = null;
    }

});

module.exports = FX;
