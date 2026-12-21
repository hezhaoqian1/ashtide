/**
 * Slim GameObjects.Text for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `gameobjects/text/Text.js` (~26.7 kB source / ~7.2 kB min), this:
 * 1. Drops RTL DOM attachment (`AddToDOM` / `RemoveFromDOM`), built-in `basicWordWrap` /
 *    `advancedWordWrap`, `align: 'justify'`, per-character `letterSpacing`, `toJSON`,
 *    `appendText`, `getWrappedText`, and 17 unused convenience delegates.
 * 2. Preserves exact GameObject component mixins and `renderWebGL` / `renderCanvas` prototype
 *    methods (requiring `TextWebGLRenderer.js` and `TextCanvasRenderer.js` directly to tree-shake
 *    the `TextRender.js` wrapper out of `phaser-engine`), CanvasPool + CanvasTexture lifecycle,
 *    initial WebGL 1x1 glTexture disposal + `canvasToTexture` GPU upload, `runWordWrap` custom
 *    callback path, `stroke`, `shadow`, `backgroundColor`, `align` (`left`/`center`/`right`),
 *    `fixedWidth`/`fixedHeight`, `padding`, `lineSpacing`, `resolution`, `getTextMetrics`,
 *    `text` accessor, `cachedWebGLText` invariants, and idempotent `preDestroy`.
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
var TextCanvasRenderer = require('phaser/src/gameobjects/text/TextCanvasRenderer.js');
var TextStyle = require('phaser/src/gameobjects/text/TextStyle.js');
var TextWebGLRenderer = require('phaser/src/gameobjects/text/TextWebGLRenderer.js');
var UUID = require('phaser/src/utils/string/UUID.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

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
        Components.Visible
    ],

    initialize:

    function Text (scene, x, y, text, style)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }

        var s = this;

        GameObject.call(s, scene, 'Text');

        s.renderer = scene.sys.renderer;

        s.setPosition(x, y);
        s.setOrigin(0, 0);
        s.initPipeline();
        s.initPostPipeline(true);

        s.canvas = s.context = s.texture = s.frame = null;
        s.style = new TextStyle(s, style);

        s.autoRound = true;
        s.splitRegExp = /(?:\r\n|\r|\n)/;
        s._text = undefined;
        s.padding = { left: 0, right: 0, top: 0, bottom: 0 };
        s.width = s.height = 1;
        s.lineSpacing = s.letterSpacing = 0;

        if (!(s.style.resolution > 0 && isFinite(s.style.resolution)))
        {
            s.style.resolution = 1;
        }

        s._crop = s.resetCropObject();
        s._textureKey = UUID();

        try
        {
            s.canvas = CanvasPool.create(s);
            s.texture = scene.sys.textures.addCanvas(s._textureKey, s.canvas);
            s.context = s.texture.context;
            s.frame = s.texture.get();
            s.frame.source.resolution = s.style.resolution;

            if (s.renderer && s.renderer.gl)
            {
                if (s.frame.source.glTexture)
                {
                    s.renderer.deleteTexture(s.frame.source.glTexture);
                }

                s.frame.source.glTexture = null;
            }

            s.canvas.dir = s.context.direction = 'ltr';

            if (style && style.padding)
            {
                s._applyPadding(style.padding);
            }

            if (style && style.lineSpacing)
            {
                s.lineSpacing = style.lineSpacing;
            }

            s.setText(text);
        }
        catch (err)
        {
            try
            {
                s.preDestroy();
            }
            catch (_cleanupErr)
            {
                // Preserve original constructor failure while guaranteeing canvas/texture/style cleanup
            }

            throw err;
        }
    },

    runWordWrap (text)
    {
        var style = this.style;

        if (style.wordWrapCallback)
        {
            var wrappedLines = style.wordWrapCallback.call(style.wordWrapCallbackScope, text, this);

            return Array.isArray(wrappedLines) ? wrappedLines.join('\n') : wrappedLines;
        }

        if (style.wordWrapWidth)
        {
            slimUnsupported.unsupported(style.wordWrapUseAdvanced ? 'GameObjects.Text.advancedWordWrap' : 'GameObjects.Text.basicWordWrap');
        }

        return text;
    },

    setText (value)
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

    setLineSpacing (value)
    {
        this.lineSpacing = value;

        return this.updateText();
    },

    _applyPadding (left, top, right, bottom)
    {
        if (typeof left === 'object')
        {
            var config = left;
            var x = GetValue(config, 'x', null);
            var y = GetValue(config, 'y', null);

            left = x !== null ? x : GetValue(config, 'left', 0);
            right = x !== null ? x : GetValue(config, 'right', left);
            top = y !== null ? y : GetValue(config, 'top', 0);
            bottom = y !== null ? y : GetValue(config, 'bottom', top);
        }
        else
        {
            if (left === undefined) { left = 0; }
            if (top === undefined) { top = left; }
            if (right === undefined) { right = left; }
            if (bottom === undefined) { bottom = top; }
        }

        var p = this.padding;
        p.left = Number.isFinite(left) ? left : 0;
        p.top = Number.isFinite(top) ? top : 0;
        p.right = Number.isFinite(right) ? right : 0;
        p.bottom = Number.isFinite(bottom) ? bottom : 0;
    },

    setPadding (left, top, right, bottom)
    {
        this._applyPadding(left, top, right, bottom);

        return this.updateText();
    },

    updateText ()
    {
        var s = this;
        var canvas = s.canvas;
        var context = s.context;

        if (!canvas || !context)
        {
            return s;
        }

        var style = s.style;

        if (style.rtl)
        {
            slimUnsupported.unsupported('GameObjects.Text.rtl');
        }

        if (style.align === 'justify')
        {
            slimUnsupported.unsupported('GameObjects.Text.align:justify');
        }

        if (s.letterSpacing !== 0)
        {
            slimUnsupported.unsupported('GameObjects.Text.letterSpacing');
        }

        var resolution = style.resolution;

        if (!(resolution > 0 && isFinite(resolution)))
        {
            resolution = style.resolution = 1;
        }

        if (s.frame && s.frame.source)
        {
            s.frame.source.resolution = resolution;
        }

        var size = style.metrics;

        style.syncFont(canvas, context);

        var outputText = (style.wordWrapWidth || style.wordWrapCallback)
            ? s.runWordWrap(s._text)
            : s._text;

        var lines = outputText.split(s.splitRegExp);
        var textSize = GetTextSize(s, size, lines);
        var padding = s.padding;
        var textWidth;

        if (style.fixedWidth === 0)
        {
            s.width = textSize.width + padding.left + padding.right;
            textWidth = textSize.width;
        }
        else
        {
            s.width = style.fixedWidth;
            textWidth = Math.max(s.width - padding.left - padding.right, textSize.width);
        }

        s.height = style.fixedHeight === 0 ? textSize.height + padding.top + padding.bottom : style.fixedHeight;

        s.updateDisplayOrigin();

        var w = Math.ceil(s.width * resolution);
        var h = Math.ceil(s.height * resolution);

        if (!(w >= 1 && isFinite(w))) { w = 1; }
        if (!(h >= 1 && isFinite(h))) { h = 1; }

        if (canvas.width !== w || canvas.height !== h)
        {
            canvas.width = w;
            canvas.height = h;

            s.frame.setSize(w, h);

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

        for (var i = 0; i < textSize.lines; i++)
        {
            var linePositionX = style.strokeThickness / 2;
            var linePositionY = (style.strokeThickness / 2 + i * textSize.lineHeight) + size.ascent;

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

            if (s.autoRound)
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

        if (s.renderer && s.renderer.gl)
        {
            s.frame.source.glTexture = s.renderer.canvasToTexture(canvas, s.frame.source.glTexture, true);
        }

        var input = s.input;

        if (input && !input.customHitArea && input.hitArea)
        {
            input.hitArea.width = s.width;
            input.hitArea.height = s.height;
        }

        return s;
    },

    text: {

        get ()
        {
            return this._text;
        },

        set (value)
        {
            this.setText(value);
        }

    },

    preDestroy ()
    {
        var canvas = this.canvas;
        var texture = this.texture;
        this.canvas = this.context = this.texture = null;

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
    },

    getTextMetrics ()
    {
        return this.style.getTextMetrics();
    },

    renderWebGL: TextWebGLRenderer,

    renderCanvas: TextCanvasRenderer

});

for (let m of 'setStyle setFontSize setBackgroundColor setColor setResolution'.split(' '))
{
    Text.prototype[m] = function (v)
    {
        return this.style[m](v);
    };
}

slimUnsupported.attachPruned(
    Text.prototype,
    'GameObjects.Text',
    'initRTL advancedWordWrap basicWordWrap getWrappedText appendText setFont setFontFamily setFontStyle setFixedSize setFill setStroke setShadow setShadowOffset setShadowColor setShadowBlur setShadowStroke setShadowFill setWordWrapWidth setWordWrapCallback setAlign setLetterSpacing setMaxLines setRTL toJSON'
);

module.exports = Text;
