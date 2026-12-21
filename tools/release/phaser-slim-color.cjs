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

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function Color (red, green, blue, alpha)
{
    if (red === undefined) { red = 0; }
    if (green === undefined) { green = 0; }
    if (blue === undefined) { blue = 0; }
    if (alpha === undefined) { alpha = 255; }

    this.r = this.g = this.b = this._color = this._color32 = 0;
    this.a = 255;
    this._locked = false;
    this.gl = [ 0, 0, 0, 1 ];
    this._rgba = '';

    this.setTo(red, green, blue, alpha);
}

Color.prototype = {

    constructor: Color,

    transparent ()
    {
        return this.setTo(0, 0, 0, 0);
    },

    setTo (red, green, blue, alpha, _updateHSV)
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

    setGLTo (red, green, blue, alpha)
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

    setFromRGB (color)
    {
        this._locked = true;
        this.red = color.r;
        this.green = color.g;
        this.blue = color.b;

        if (Object.hasOwn(color, 'a'))
        {
            this.alpha = color.a;
        }

        this._locked = false;

        return this.update();
    },

    update (_updateHSV)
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
        this._color32 = (a << 24) | this._color;
        this._rgba = 'rgba(' + r + ',' + g + ',' + b + ',' + (a / 255) + ')';

        return this;
    },

    clone ()
    {
        return new Color(this.r, this.g, this.b, this.a);
    },

    gray (shade)
    {
        return this.setTo(shade, shade, shade);
    }

};

slimUnsupported.attachPruned(
    Color.prototype,
    'Display.Color',
    'setFromHSV updateHSV random randomGray saturate desaturate lighten darken brighten'
);

var colorProps = {
    color: { get () { return this._color; }, enumerable: true, configurable: true },
    color32: { get () { return this._color32; }, enumerable: true, configurable: true },
    rgba: { get () { return this._rgba; }, enumerable: true, configurable: true }
};

'red green blue alpha'.split(' ').forEach(function (name, i)
{
    var ch = name[0];

    colorProps[name + 'GL'] = {
        enumerable: true,
        configurable: true,
        get () { return this.gl[i]; },
        set (value)
        {
            this.gl[i] = Math.min(Math.abs(value), 1);
            this[ch] = Math.floor(this.gl[i] * 255);
            this.update();
        }
    };

    colorProps[name] = {
        enumerable: true,
        configurable: true,
        get () { return this[ch]; },
        set (value)
        {
            value = Math.floor(Math.abs(value));
            this[ch] = Math.min(value, 255);
            this.gl[i] = value / 255;
            this.update();
        }
    };
});

Object.defineProperties(Color.prototype, colorProps);

slimUnsupported.attachPrunedAccessors(Color.prototype, 'Display.Color', 'h s v', false);

module.exports = Color;
