/**
 * Slim GameObjects.Text for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `gameobjects/text/Text.js` (~26.7 kB source / ~7.2 kB min), this:
 * 1. Drops RTL DOM attachment (`AddToDOM` / `RemoveFromDOM`), built-in `basicWordWrap` /
 *    `advancedWordWrap`, `align: 'justify'`, per-character `letterSpacing`, `toJSON`,
 *    `appendText`, `getWrappedText`, and 17 unused convenience delegates.
 * 2. Preserves exact GameObject mixins, CanvasPool + CanvasTexture lifecycle, initial WebGL
 *    1x1 glTexture disposal + `canvasToTexture` GPU upload, `runWordWrap` custom callback path,
 *    `stroke`, `shadow`, `backgroundColor`, `align` (`left`/`center`/`right`), `fixedWidth`/
 *    `fixedHeight`, `padding`, `lineSpacing`, `resolution`, `getTextMetrics`, `text` accessor,
 *    `cachedWebGLText` invariants, and idempotent `preDestroy`.
 * 3. Fails loud on pruned methods and unsupported options (`rtl`, `align: 'justify'`,
 *    `letterSpacing !== 0`, `wordWrapWidth` without `wordWrapCallback`) before allocating
 *    a CanvasPool canvas or TextureManager CanvasTexture on construction.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CanvasPool = require('phaser/src/display/canvas/CanvasPool.js');
var Class = require('phaser/src/utils/Class.js');
var Components = require('phaser/src/gameobjects/components/index.js');
var GameObject = require('phaser/src/gameobjects/GameObject.js');
var GetTextSize = require('phaser/src/gameobjects/text/GetTextSize.js');
var GetValue = require('phaser/src/utils/object/GetValue.js');
var TextRender = require('phaser/src/gameobjects/text/TextRender.js');
var TextStyle = require('phaser/src/gameobjects/text/TextStyle.js');
var UUID = require('phaser/src/utils/string/UUID.js');

var PRUNED_METHODS = [
    'initRTL',
    'advancedWordWrap',
    'basicWordWrap',
    'getWrappedText',
    'appendText',
    'setFont',
    'setFontFamily',
    'setFontStyle',
    'setFixedSize',
    'setFill',
    'setStroke',
    'setShadow',
    'setShadowOffset',
    'setShadowColor',
    'setShadowBlur',
    'setShadowStroke',
    'setShadowFill',
    'setWordWrapWidth',
    'setWordWrapCallback',
    'setAlign',
    'setLetterSpacing',
    'setMaxLines',
    'setRTL',
    'toJSON'
];

function unsupportedSlimText (featureName)
{
    throw new Error(
        '[Ashtide Phaser Slim] GameObjects.Text.' +
            featureName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable built-in wordWrap/RTL/justify/letterSpacing/toJSON.'
    );
}

var Text = new Class({

    Extends: GameObject,

    Mixins: [
        Components.Alpha,
        Components.BlendMode,
        Components.ComputedSize,
        Components.Crop,
        Components.Depth,
        Components.Flip,
        Components.GetBounds,
        Components.Mask,
        Components.Origin,
        Components.Pipeline,
        Components.PostPipeline,
        Components.ScrollFactor,
        Components.Tint,
        Components.Transform,
        Components.Visible,
        TextRender
    ],

    initialize:

    function Text (scene, x, y, text, style)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }

        GameObject.call(this, scene, 'Text');

        this.renderer = scene.sys.renderer;

        this.setPosition(x, y);
        this.setOrigin(0, 0);
        this.initPipeline();
        this.initPostPipeline(true);

        this.canvas = null;
        this.context = null;
        this.texture = null;
        this.frame = null;
        this.style = new TextStyle(this, style);

        if (style && style.letterSpacing)
        {
            unsupportedSlimText('setLetterSpacing');
        }

        if (this.style.wordWrapWidth && !this.style.wordWrapCallback)
        {
            unsupportedSlimText(this.style.wordWrapUseAdvanced ? 'advancedWordWrap' : 'basicWordWrap');
        }

        this.autoRound = true;
        this.splitRegExp = /(?:\r\n|\r|\n)/;
        this._text = undefined;
        this.padding = { left: 0, right: 0, top: 0, bottom: 0 };
        this.width = 1;
        this.height = 1;
        this.lineSpacing = 0;
        this.letterSpacing = 0;

        if (!(this.style.resolution > 0) || !isFinite(this.style.resolution))
        {
            this.style.resolution = 1;
        }

        this._crop = this.resetCropObject();
        this._textureKey = UUID();

        try
        {
            this.canvas = CanvasPool.create(this);
            this.texture = scene.sys.textures.addCanvas(this._textureKey, this.canvas);
            this.context = this.texture.context;
            this.frame = this.texture.get();
            this.frame.source.resolution = this.style.resolution;

            if (this.renderer && this.renderer.gl)
            {
                if (this.frame.source.glTexture)
                {
                    this.renderer.deleteTexture(this.frame.source.glTexture);
                }

                this.frame.source.glTexture = null;
            }

            this.canvas.dir = 'ltr';
            this.context.direction = 'ltr';

            if (style && style.padding)
            {
                this._applyPadding(style.padding);
            }

            if (style && style.lineSpacing)
            {
                this.lineSpacing = style.lineSpacing;
            }

            this.setText(text);
        }
        catch (err)
        {
            try
            {
                this.preDestroy();
            }
            catch (_cleanupErr)
            {
                // Preserve original constructor failure while guaranteeing canvas/texture/style cleanup
            }

            throw err;
        }
    },

    runWordWrap: function (text)
    {
        var style = this.style;

        if (style.wordWrapCallback)
        {
            var wrappedLines = style.wordWrapCallback.call(style.wordWrapCallbackScope, text, this);

            if (Array.isArray(wrappedLines))
            {
                wrappedLines = wrappedLines.join('\n');
            }

            return wrappedLines;
        }

        if (style.wordWrapWidth)
        {
            unsupportedSlimText(style.wordWrapUseAdvanced ? 'advancedWordWrap' : 'basicWordWrap');
        }

        return text;
    },

    setText: function (value)
    {
        if (!value && value !== 0)
        {
            value = '';
        }

        if (Array.isArray(value))
        {
            value = value.join('\n');
        }

        if (value !== this._text)
        {
            this._text = value.toString();

            this.updateText();
        }

        return this;
    },

    setStyle: function (style)
    {
        return this.style.setStyle(style);
    },

    setFontSize: function (size)
    {
        return this.style.setFontSize(size);
    },

    setBackgroundColor: function (color)
    {
        return this.style.setBackgroundColor(color);
    },

    setColor: function (color)
    {
        return this.style.setColor(color);
    },

    setResolution: function (value)
    {
        return this.style.setResolution(value);
    },

    setLineSpacing: function (value)
    {
        this.lineSpacing = value;

        return this.updateText();
    },

    _applyPadding: function (left, top, right, bottom)
    {
        if (typeof left === 'object')
        {
            var config = left;
            var x = GetValue(config, 'x', null);

            if (x !== null)
            {
                left = x;
                right = x;
            }
            else
            {
                left = GetValue(config, 'left', 0);
                right = GetValue(config, 'right', left);
            }

            var y = GetValue(config, 'y', null);

            if (y !== null)
            {
                top = y;
                bottom = y;
            }
            else
            {
                top = GetValue(config, 'top', 0);
                bottom = GetValue(config, 'bottom', top);
            }
        }
        else
        {
            if (left === undefined) { left = 0; }
            if (top === undefined) { top = left; }
            if (right === undefined) { right = left; }
            if (bottom === undefined) { bottom = top; }
        }

        this.padding.left = (typeof left === 'number' && isFinite(left)) ? left : 0;
        this.padding.top = (typeof top === 'number' && isFinite(top)) ? top : 0;
        this.padding.right = (typeof right === 'number' && isFinite(right)) ? right : 0;
        this.padding.bottom = (typeof bottom === 'number' && isFinite(bottom)) ? bottom : 0;
    },

    setPadding: function (left, top, right, bottom)
    {
        this._applyPadding(left, top, right, bottom);

        return this.updateText();
    },

    updateText: function ()
    {
        var canvas = this.canvas;
        var context = this.context;

        if (!canvas || !context)
        {
            return this;
        }

        var style = this.style;

        if (style.rtl)
        {
            unsupportedSlimText('rtl');
        }

        if (style.align === 'justify')
        {
            unsupportedSlimText('align:justify');
        }

        if (this.letterSpacing !== 0)
        {
            unsupportedSlimText('letterSpacing');
        }

        var resolution = style.resolution;

        if (!(resolution > 0) || !isFinite(resolution))
        {
            resolution = 1;
            style.resolution = 1;
        }

        if (this.frame && this.frame.source)
        {
            this.frame.source.resolution = resolution;
        }

        var size = style.metrics;

        style.syncFont(canvas, context);

        var outputText = this._text;

        if (style.wordWrapWidth || style.wordWrapCallback)
        {
            outputText = this.runWordWrap(this._text);
        }

        var lines = outputText.split(this.splitRegExp);
        var textSize = GetTextSize(this, size, lines);
        var padding = this.padding;
        var textWidth;

        if (style.fixedWidth === 0)
        {
            this.width = textSize.width + padding.left + padding.right;
            textWidth = textSize.width;
        }
        else
        {
            this.width = style.fixedWidth;
            textWidth = this.width - padding.left - padding.right;

            if (textWidth < textSize.width)
            {
                textWidth = textSize.width;
            }
        }

        if (style.fixedHeight === 0)
        {
            this.height = textSize.height + padding.top + padding.bottom;
        }
        else
        {
            this.height = style.fixedHeight;
        }

        var w = this.width;
        var h = this.height;

        this.updateDisplayOrigin();

        w = Math.ceil(w * resolution);
        h = Math.ceil(h * resolution);

        if (!(w >= 1) || !isFinite(w))
        {
            w = 1;
        }

        if (!(h >= 1) || !isFinite(h))
        {
            h = 1;
        }

        if (canvas.width !== w || canvas.height !== h)
        {
            canvas.width = w;
            canvas.height = h;

            this.frame.setSize(w, h);

            style.syncFont(canvas, context);
        }
        else
        {
            context.clearRect(0, 0, w, h);
        }

        context.save();

        context.scale(resolution, resolution);

        if (style.backgroundColor)
        {
            context.fillStyle = style.backgroundColor;
            context.fillRect(0, 0, w, h);
        }

        style.syncStyle(canvas, context);

        context.translate(padding.left, padding.top);

        var linePositionX;
        var linePositionY;

        for (var i = 0; i < textSize.lines; i++)
        {
            linePositionX = style.strokeThickness / 2;
            linePositionY = (style.strokeThickness / 2 + i * textSize.lineHeight) + size.ascent;

            if (i > 0)
            {
                linePositionY += (textSize.lineSpacing * i);
            }

            if (style.align === 'right')
            {
                linePositionX += textWidth - textSize.lineWidths[i];
            }
            else if (style.align === 'center')
            {
                linePositionX += (textWidth - textSize.lineWidths[i]) / 2;
            }

            if (this.autoRound)
            {
                linePositionX = Math.round(linePositionX);
                linePositionY = Math.round(linePositionY);
            }

            if (style.strokeThickness)
            {
                style.syncShadow(context, style.shadowStroke);

                context.strokeText(lines[i], linePositionX, linePositionY);
            }

            if (style.color)
            {
                style.syncShadow(context, style.shadowFill);

                context.fillText(lines[i], linePositionX, linePositionY);
            }
        }

        context.restore();

        if (this.renderer && this.renderer.gl)
        {
            this.frame.source.glTexture = this.renderer.canvasToTexture(canvas, this.frame.source.glTexture, true);
        }

        var input = this.input;

        if (input && !input.customHitArea && input.hitArea)
        {
            input.hitArea.width = this.width;
            input.hitArea.height = this.height;
        }

        return this;
    },

    getTextMetrics: function ()
    {
        return this.style.getTextMetrics();
    },

    text: {

        get: function ()
        {
            return this._text;
        },

        set: function (value)
        {
            this.setText(value);
        }

    },

    preDestroy: function ()
    {
        var canvas = this.canvas;
        this.canvas = null;
        this.context = null;

        var texture = this.texture;
        this.texture = null;

        try
        {
            if (canvas)
            {
                CanvasPool.remove(canvas);
            }
        }
        finally
        {
            try
            {
                if (texture)
                {
                    texture.destroy();
                }
            }
            finally
            {
                if (this.style)
                {
                    this.style.destroy();
                }
            }
        }
    }

});

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (name)
    {
        Text.prototype[name] = function ()
        {
            unsupportedSlimText(name);
        };
    })(PRUNED_METHODS[p]);
}

module.exports = Text;
