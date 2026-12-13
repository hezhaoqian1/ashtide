/**
 * Slim Display.Color implementation for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Replaces stock `phaser/src/display/color/Color.js` to preserve the full RGBA,
 * WebGL normalized float (`gl`, `redGL`, `greenGL`, `blueGL`, `alphaGL`), integer
 * (`color`, `color32`), and CSS (`rgba`) contract used by Core.Config, BaseCamera,
 * WebGLRenderer, CanvasRenderer, CanvasTexture, and TextureManager, while pruning
 * HSV color-space conversion modules and procedural color manipulation
 * helpers (`saturate`, `desaturate`, `lighten`, `darken`, `brighten`, `random`).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function unsupportedSlimColor (methodName)
{
    throw new Error(
        'Display.Color.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser HSV/Color manipulation.'
    );
}

function Color (red, green, blue, alpha)
{
    if (red === undefined) { red = 0; }
    if (green === undefined) { green = 0; }
    if (blue === undefined) { blue = 0; }
    if (alpha === undefined) { alpha = 255; }

    this.r = 0;
    this.g = 0;
    this.b = 0;
    this.a = 255;
    this._locked = false;
    this.gl = [ 0, 0, 0, 1 ];
    this._color = 0;
    this._color32 = 0;
    this._rgba = '';

    this.setTo(red, green, blue, alpha);
}

Color.prototype = {

    constructor: Color,

    transparent: function ()
    {
        return this.setTo(0, 0, 0, 0);
    },

    setTo: function (red, green, blue, alpha)
    {
        if (alpha === undefined) { alpha = 255; }

        this._locked = true;

        this.red = red;
        this.green = green;
        this.blue = blue;
        this.alpha = alpha;

        this._locked = false;

        return this.update();
    },

    setGLTo: function (red, green, blue, alpha)
    {
        if (alpha === undefined) { alpha = 1; }

        this._locked = true;

        this.redGL = red;
        this.greenGL = green;
        this.blueGL = blue;
        this.alphaGL = alpha;

        this._locked = false;

        return this.update();
    },

    setFromRGB: function (color)
    {
        this._locked = true;

        this.red = color.r;
        this.green = color.g;
        this.blue = color.b;

        if (Object.prototype.hasOwnProperty.call(color, 'a'))
        {
            this.alpha = color.a;
        }

        this._locked = false;

        return this.update();
    },

    update: function ()
    {
        if (this._locked)
        {
            return this;
        }

        var r = this.r;
        var g = this.g;
        var b = this.b;
        var a = this.a;

        this._color = (r << 16) | (g << 8) | b;
        this._color32 = (a << 24) | (r << 16) | (g << 8) | b;
        this._rgba = 'rgba(' + r + ',' + g + ',' + b + ',' + (a / 255) + ')';

        return this;
    },

    clone: function ()
    {
        return new Color(this.r, this.g, this.b, this.a);
    },

    gray: function (shade)
    {
        return this.setTo(shade, shade, shade);
    },

    setFromHSV: function () { unsupportedSlimColor('setFromHSV'); },
    updateHSV: function () { unsupportedSlimColor('updateHSV'); },
    random: function () { unsupportedSlimColor('random'); },
    randomGray: function () { unsupportedSlimColor('randomGray'); },
    saturate: function () { unsupportedSlimColor('saturate'); },
    desaturate: function () { unsupportedSlimColor('desaturate'); },
    lighten: function () { unsupportedSlimColor('lighten'); },
    darken: function () { unsupportedSlimColor('darken'); },
    brighten: function () { unsupportedSlimColor('brighten'); }

};

Object.defineProperties(Color.prototype, {

    color: { get: function () { return this._color; } },
    color32: { get: function () { return this._color32; } },
    rgba: { get: function () { return this._rgba; } },

    redGL: {
        get: function () { return this.gl[0]; },
        set: function (value)
        {
            this.gl[0] = Math.min(Math.abs(value), 1);
            this.r = Math.floor(this.gl[0] * 255);
            this.update();
        }
    },

    greenGL: {
        get: function () { return this.gl[1]; },
        set: function (value)
        {
            this.gl[1] = Math.min(Math.abs(value), 1);
            this.g = Math.floor(this.gl[1] * 255);
            this.update();
        }
    },

    blueGL: {
        get: function () { return this.gl[2]; },
        set: function (value)
        {
            this.gl[2] = Math.min(Math.abs(value), 1);
            this.b = Math.floor(this.gl[2] * 255);
            this.update();
        }
    },

    alphaGL: {
        get: function () { return this.gl[3]; },
        set: function (value)
        {
            this.gl[3] = Math.min(Math.abs(value), 1);
            this.a = Math.floor(this.gl[3] * 255);
            this.update();
        }
    },

    red: {
        get: function () { return this.r; },
        set: function (value)
        {
            value = Math.floor(Math.abs(value));
            this.r = Math.min(value, 255);
            this.gl[0] = value / 255;
            this.update();
        }
    },

    green: {
        get: function () { return this.g; },
        set: function (value)
        {
            value = Math.floor(Math.abs(value));
            this.g = Math.min(value, 255);
            this.gl[1] = value / 255;
            this.update();
        }
    },

    blue: {
        get: function () { return this.b; },
        set: function (value)
        {
            value = Math.floor(Math.abs(value));
            this.b = Math.min(value, 255);
            this.gl[2] = value / 255;
            this.update();
        }
    },

    alpha: {
        get: function () { return this.a; },
        set: function (value)
        {
            value = Math.floor(Math.abs(value));
            this.a = Math.min(value, 255);
            this.gl[3] = value / 255;
            this.update();
        }
    },

    h: {
        get: function () { unsupportedSlimColor('h'); },
        set: function () { unsupportedSlimColor('h'); }
    },

    s: {
        get: function () { unsupportedSlimColor('s'); },
        set: function () { unsupportedSlimColor('s'); }
    },

    v: {
        get: function () { unsupportedSlimColor('v'); },
        set: function () { unsupportedSlimColor('v'); }
    }

});

module.exports = Color;
