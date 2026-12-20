/**
 * Slim GameObjects.Components.TextureCrop for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Reuses `Crop` (`texture`, `frame`, `isCropped`, `setCrop`, `resetCropObject`, already
 * bundled by `Text`) while preserving 100% live fields & methods (`texture`, `frame`,
 * `isCropped`, `setCrop`, `setTexture`, `setFrame`, `resetCropObject`) and guarding destroyed
 * `scene`/`texture`/`frame` crash edges in `setTexture()` and `setFrame()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Crop = require('phaser/src/gameobjects/components/Crop.js');
var Frame = require('phaser/src/textures/Frame.js');

module.exports = Object.assign({}, Crop, {

    setTexture (key, frame)
    {
        var tex = this.scene?.sys?.textures;

        if (!tex) return this;

        this.texture = tex.get(key);

        return this.setFrame(frame);
    },

    setFrame (frame, updateSize, updateOrigin)
    {
        if (updateSize === undefined) updateSize = true;
        if (updateOrigin === undefined) updateOrigin = true;

        var f;

        if (frame instanceof Frame)
        {
            if (frame.texture)
            {
                var tex = this.scene?.sys?.textures;

                if (tex) this.texture = tex.get(frame.texture.key);
            }

            f = frame;
        }
        else
        {
            f = this.texture ? this.texture.get(frame) : null;
        }

        this.frame = f;

        if (!f || !f.cutWidth || !f.cutHeight)
        {
            this.renderFlags &= ~8;
        }
        else
        {
            this.renderFlags |= 8;
        }

        if (f)
        {
            if (this._sizeComponent && updateSize) this.setSizeToFrame();

            if (this._originComponent && updateOrigin)
            {
                if (f.customPivot) this.setOrigin(f.pivotX, f.pivotY);
                else this.updateDisplayOrigin();
            }

            if (this.isCropped) f.updateCropUVs(this._crop, this.flipX, this.flipY);
        }

        return this;
    }

});
