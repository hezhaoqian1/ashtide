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
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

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

    setPadding (padding)
    {
        if (padding === undefined) { padding = 0; }

        this.padding = padding;

        return this.gameObject;
    },

    onFXCopy () {},

    onFX () {},

    enable (_padding)
    {
        if (!this.isPost)
        {
            slimUnsupported.unsupported('FX.enable');
        }
    },

    clear ()
    {
        var g = slimUnsupported.createGuard();

        try
        {
            if (this.isPost)
            {
                if (this.gameObject && typeof this.gameObject.resetPostPipeline === 'function')
                {
                    g.run(this.gameObject.resetPostPipeline, this.gameObject, true);
                }
            }
            else
            {
                var list = Array.isArray(this.list) ? this.list.slice() : null;

                this.list = [];

                if (list)
                {
                    for (var item of list)
                    {
                        if (item && typeof item.destroy === 'function')
                        {
                            g.run(item.destroy, item);
                        }
                    }
                }
            }
        }
        finally
        {
            this.enabled = false;
        }

        g.rethrow();

        return this.gameObject;
    },

    remove (_fx)
    {
        return this.gameObject;
    },

    disable (clear)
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

    destroy ()
    {
        try
        {
            this.clear();
        }
        finally
        {
            this.gameObject = null;
            this.enabled = false;
        }
    }

});

slimUnsupported.attachPruned(
    FX.prototype,
    'FX',
    'add addGlow addShadow addPixelate addVignette addShine addBlur addGradient addBloom addColorMatrix addCircle addBarrel addDisplacement addWipe addReveal addBokeh addTiltShift'
);

module.exports = FX;
