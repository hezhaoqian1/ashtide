/**
 * Slim GameObjects.Components.Crop mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`texture`, `frame`, `isCropped`) and methods
 * (`setCrop`, `resetCropObject`) while unifying the numeric and rectangle `setCrop` paths
 * into a single `frame.setCropUVs` call. Also reused by `phaser-slim-texture-crop.cjs`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {

    texture: null,
    frame: null,
    isCropped: false,

    setCrop (x, y, width, height)
    {
        if (x === undefined)
        {
            this.isCropped = false;
        }
        else if (this.frame)
        {
            if (typeof x !== 'number')
            {
                ({ x, y, width, height } = x);
            }

            this.frame.setCropUVs(this._crop, x, y, width, height, this.flipX, this.flipY);
            this.isCropped = true;
        }

        return this;
    },

    resetCropObject ()
    {
        return {
            u0: 0,
            v0: 0,
            u1: 0,
            v1: 0,
            width: 0,
            height: 0,
            x: 0,
            y: 0,
            flipX: false,
            flipY: false,
            cx: 0,
            cy: 0,
            cw: 0,
            ch: 0
        };
    }

};
