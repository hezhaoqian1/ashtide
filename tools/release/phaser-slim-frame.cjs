/**
 * Slim Textures.Frame for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide creates untrimmed runtime frames from CanvasTexture (`__BASE`), Graphics
 * `generateTexture`, and Phaser's built-in boot textures without texture-packer trim,
 * scale9 borders, rotated atlas frames, or custom UV overrides.
 *
 * Compared to stock Phaser 3.90 `textures/Frame.js`, this:
 * 1. Eliminates the nested `data` object (`cut`, `sourceSize`, `spriteSourceSize`, `scale9Borders`),
 *    `Extend` deep-copy dependency, `pivotX`/`pivotY`/`rotated`/`autoRound`/`customData`, and 6
 *    pruned atlas/trim/scale9/UV-override methods.
 * 2. Calls `updateUVs()` once in `setSize()` instead of three times (stock `setSize` called
 *    `setCutPosition` -> `updateUVs`, `setCutSize` -> `updateUVs`, then `updateUVs`).
 * 3. Preserves the live `glTexture` getter (critical for `cachedWebGLText` / `phaserDamageNumbers`
 *    which swap `frame.source.glTexture` dynamically), `setSize`, `updateUVs`, untrimmed
 *    `setCropUVs` / `updateCropUVs`, `clone`, and idempotent `destroy` (`source = null`).
 * 4. Fails loudly if pruned trim/scale9/cut/UV-override methods are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Clamp = require('phaser/src/math/Clamp.js');
var Class = require('phaser/src/utils/Class.js');

var PRUNED_METHODS = [
    'setCutPosition',
    'setCutSize',
    'setTrim',
    'setScale9',
    'setUVs',
    'updateUVsInverted'
];

function unsupportedSlimFrame (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Textures.Frame.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable atlas trim, scale9, or custom UV overrides.'
    );
}

var Frame = new Class({

    initialize:

    function Frame (texture, name, sourceIndex, x, y, width, height)
    {
        this.texture = texture;
        this.name = name;
        this.sourceIndex = sourceIndex;
        this.source = (texture && texture.source) ? (texture.source[sourceIndex] || null) : null;

        this.x = 0;
        this.y = 0;

        this.cutX = 0;
        this.cutY = 0;
        this.cutWidth = 0;
        this.cutHeight = 0;

        this.width = 0;
        this.height = 0;
        this.halfWidth = 0;
        this.halfHeight = 0;
        this.centerX = 0;
        this.centerY = 0;
        this.realWidth = 0;
        this.realHeight = 0;

        this.u0 = 0;
        this.v0 = 0;
        this.u1 = 0;
        this.v1 = 0;

        this.customPivot = false;

        this.canvasData = {
            x: 0,
            y: 0,
            width: 0,
            height: 0
        };

        this.setSize(width, height, x, y);
    },

    setSize: function (width, height, x, y)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = 0; }
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }

        this.cutX = x;
        this.cutY = y;
        this.cutWidth = width;
        this.cutHeight = height;

        this.width = width;
        this.height = height;
        this.halfWidth = Math.floor(width * 0.5);
        this.halfHeight = Math.floor(height * 0.5);
        this.centerX = Math.floor(width / 2);
        this.centerY = Math.floor(height / 2);
        this.realWidth = width;
        this.realHeight = height;

        return this.updateUVs();
    },

    updateUVs: function ()
    {
        var cx = this.cutX;
        var cy = this.cutY;
        var cw = this.cutWidth;
        var ch = this.cutHeight;

        var cd = this.canvasData;

        if (cd)
        {
            cd.x = cx;
            cd.y = cy;
            cd.width = cw;
            cd.height = ch;
        }

        var source = this.source;
        var sw = source ? source.width : 0;
        var sh = source ? source.height : 0;

        this.u0 = sw > 0 ? cx / sw : 0;
        this.v0 = sh > 0 ? cy / sh : 0;
        this.u1 = sw > 0 ? (cx + cw) / sw : 0;
        this.v1 = sh > 0 ? (cy + ch) / sh : 0;

        return this;
    },

    setCropUVs: function (crop, x, y, width, height, flipX, flipY)
    {
        var cx = this.cutX;
        var cy = this.cutY;
        var cw = this.cutWidth;
        var ch = this.cutHeight;
        var rw = this.realWidth;
        var rh = this.realHeight;

        x = Clamp(x, 0, rw);
        y = Clamp(y, 0, rh);

        width = Clamp(width, 0, rw - x);
        height = Clamp(height, 0, rh - y);

        var ox = cx + x;
        var oy = cy + y;
        var ow = width;
        var oh = height;

        if (flipX)
        {
            ox = cx + (cw - x - width);
        }

        if (flipY)
        {
            oy = cy + (ch - y - height);
        }

        var source = this.source;
        var tw = source ? source.width : 0;
        var th = source ? source.height : 0;

        crop.u0 = tw > 0 ? Clamp(ox / tw, 0, 1) : 0;
        crop.v0 = th > 0 ? Clamp(oy / th, 0, 1) : 0;
        crop.u1 = tw > 0 ? Clamp((ox + ow) / tw, 0, 1) : 0;
        crop.v1 = th > 0 ? Clamp((oy + oh) / th, 0, 1) : 0;

        crop.x = x;
        crop.y = y;

        crop.cx = ox;
        crop.cy = oy;
        crop.cw = ow;
        crop.ch = oh;

        crop.width = width;
        crop.height = height;

        crop.flipX = flipX;
        crop.flipY = flipY;

        return crop;
    },

    updateCropUVs: function (crop, flipX, flipY)
    {
        return this.setCropUVs(crop, crop.x, crop.y, crop.width, crop.height, flipX, flipY);
    },

    clone: function ()
    {
        var clone = new Frame(this.texture, this.name, this.sourceIndex, this.cutX, this.cutY, this.cutWidth, this.cutHeight);

        clone.x = this.x;
        clone.y = this.y;
        clone.width = this.width;
        clone.height = this.height;
        clone.customPivot = this.customPivot;

        return clone;
    },

    destroy: function ()
    {
        this.texture = null;
        this.source = null;
        this.canvasData = null;
    },

    glTexture: {

        get: function ()
        {
            return this.source ? this.source.glTexture : null;
        }

    }

});

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (name)
    {
        Frame.prototype[name] = function ()
        {
            unsupportedSlimFrame(name);
        };
    })(PRUNED_METHODS[p]);
}

module.exports = Frame;
