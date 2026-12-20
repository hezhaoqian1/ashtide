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
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var Frame = new Class({

    initialize:

    function Frame (texture, name, sourceIndex, x, y, width, height)
    {
        var s = this;

        s.texture = texture;
        s.name = name;
        s.sourceIndex = sourceIndex;
        s.source = (texture && texture.source) ? (texture.source[sourceIndex] || null) : null;

        s.x = s.y = s.cutX = s.cutY = s.cutWidth = s.cutHeight =
            s.width = s.height = s.halfWidth = s.halfHeight =
            s.centerX = s.centerY = s.realWidth = s.realHeight =
            s.radius = s.u0 = s.v0 = s.u1 = s.v1 = 0;

        s.customPivot = s.scale9 = s.is3Slice = false;

        s.canvasData = { x: 0, y: 0, width: 0, height: 0 };

        s.setSize(width, height, x, y);
    },

    setSize (width, height, x, y)
    {
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = 0; }
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }

        var s = this;

        s.cutX = x;
        s.cutY = y;
        s.cutWidth = s.width = s.realWidth = width;
        s.cutHeight = s.height = s.realHeight = height;
        s.halfWidth = s.centerX = Math.floor(width * 0.5);
        s.halfHeight = s.centerY = Math.floor(height * 0.5);
        s.radius = 0.5 * Math.sqrt(width * width + height * height);

        return s.updateUVs();
    },

    updateUVs ()
    {
        var s = this;
        var cx = s.cutX;
        var cy = s.cutY;
        var cw = s.cutWidth;
        var ch = s.cutHeight;
        var cd = s.canvasData;

        if (cd)
        {
            cd.x = cx;
            cd.y = cy;
            cd.width = cw;
            cd.height = ch;
        }

        var source = s.source;
        var sw = source ? source.width : 0;
        var sh = source ? source.height : 0;

        s.u0 = sw > 0 ? cx / sw : 0;
        s.v0 = sh > 0 ? cy / sh : 0;
        s.u1 = sw > 0 ? (cx + cw) / sw : 0;
        s.v1 = sh > 0 ? (cy + ch) / sh : 0;

        return s;
    },

    setCropUVs (crop, x, y, width, height, flipX, flipY)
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

        var ox = flipX ? cx + (cw - x - width) : cx + x;
        var oy = flipY ? cy + (ch - y - height) : cy + y;
        var source = this.source;
        var tw = source ? source.width : 0;
        var th = source ? source.height : 0;

        crop.u0 = tw > 0 ? Clamp(ox / tw, 0, 1) : 0;
        crop.v0 = th > 0 ? Clamp(oy / th, 0, 1) : 0;
        crop.u1 = tw > 0 ? Clamp((ox + width) / tw, 0, 1) : 0;
        crop.v1 = th > 0 ? Clamp((oy + height) / th, 0, 1) : 0;

        crop.x = x;
        crop.y = y;
        crop.cx = ox;
        crop.cy = oy;
        crop.cw = crop.width = width;
        crop.ch = crop.height = height;
        crop.flipX = flipX;
        crop.flipY = flipY;

        return crop;
    },

    updateCropUVs (crop, flipX, flipY)
    {
        return this.setCropUVs(crop, crop.x, crop.y, crop.width, crop.height, flipX, flipY);
    },

    clone ()
    {
        var s = this;
        var clone = new Frame(s.texture, s.name, s.sourceIndex, s.cutX, s.cutY, s.cutWidth, s.cutHeight);

        clone.x = s.x;
        clone.y = s.y;
        clone.width = s.width;
        clone.height = s.height;
        clone.halfWidth = s.halfWidth;
        clone.halfHeight = s.halfHeight;
        clone.centerX = s.centerX;
        clone.centerY = s.centerY;
        clone.realWidth = s.realWidth;
        clone.realHeight = s.realHeight;
        clone.radius = s.radius;
        clone.customPivot = s.customPivot;

        return clone;
    },

    destroy ()
    {
        this.texture = this.source = this.canvasData = null;
    },

    trimmed: {
        get () { return false; }
    },

    glTexture: {
        get () { return this.source ? this.source.glTexture : null; }
    }

});

slimUnsupported.attachPruned(
    Frame.prototype,
    'Textures.Frame',
    'setCutPosition setCutSize setTrim setScale9 setUVs updateUVsInverted'
);

module.exports = Frame;
