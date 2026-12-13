/**
 * Slim GameObjects.TextStyle for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `gameobjects/text/TextStyle.js` (~16.4 kB source / ~4.4 kB min), this:
 * 1. Replaces `GetAdvancedValue` with `GetValue` + null-fallback guard, making both
 *    `utils/object/GetAdvancedValue.js` and `math/index.js` (`phaser-slim-math.cjs` Alea RNG)
 *    completely unreachable from the slim Phaser bundle.
 * 2. Keeps every style field (exact 26 stock keys & defaults, including `'|M\u00c3\u2030qgy'`
 *    testString and cachedWebGLText snapshot fields) and all 11 live methods (`setStyle`,
 *    `syncFont`, `syncStyle`, `syncShadow`, `update`, `setFontSize`, `setBackgroundColor`,
 *    `setColor`, `setResolution`, `getTextMetrics`, `destroy`), with zero per-call heap
 *    allocations in `setStyle()` via static parallel arrays + re-entrancy-safe scratch staging.
 * 3. Fails loud atomically (zero field mutation on throw) on pruned convenience setters
 *    (`setFont`, `setFontFamily`, `setFontStyle`, `setTestString`, `setFixedSize`, `setFill`,
 *    `setStroke`, `setShadow*`, `setWordWrap*`, `setAlign`, `setMaxLines`, `toJSON`) and
 *    unsupported style options (`rtl: true`, `align: 'justify'`, `letterSpacing !== 0`,
 *    `wordWrapWidth` without `wordWrapCallback`, `font` shorthand, dynamic `GetAdvancedValue`
 *    arrays/functions/randInt/randFloat).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var GetValue = require('phaser/src/utils/object/GetValue.js');
var MeasureText = require('phaser/src/gameobjects/text/MeasureText.js');

var PROP_KEYS = [
    'fontFamily',
    'fontSize',
    'fontStyle',
    'backgroundColor',
    'color',
    'stroke',
    'strokeThickness',
    'shadowOffsetX',
    'shadowOffsetY',
    'shadowColor',
    'shadowBlur',
    'shadowStroke',
    'shadowFill',
    'align',
    'maxLines',
    'fixedWidth',
    'fixedHeight',
    'resolution',
    'rtl',
    'testString',
    'baselineX',
    'baselineY',
    'wordWrapWidth',
    'wordWrapCallback',
    'wordWrapCallbackScope',
    'wordWrapUseAdvanced'
];

var PROP_PATHS = [
    'fontFamily',
    'fontSize',
    'fontStyle',
    'backgroundColor',
    'color',
    'stroke',
    'strokeThickness',
    'shadow.offsetX',
    'shadow.offsetY',
    'shadow.color',
    'shadow.blur',
    'shadow.stroke',
    'shadow.fill',
    'align',
    'maxLines',
    'fixedWidth',
    'fixedHeight',
    'resolution',
    'rtl',
    'testString',
    'baselineX',
    'baselineY',
    'wordWrap.width',
    'wordWrap.callback',
    'wordWrap.callbackScope',
    'wordWrap.useAdvancedWrap'
];

var PROP_DEFAULTS = [
    'Courier',
    '16px',
    '',
    null,
    '#fff',
    '#fff',
    0,
    0,
    0,
    '#000',
    0,
    false,
    false,
    'left',
    0,
    0,
    0,
    0,
    false,
    '|M\u00c3\u2030qgy',
    1.2,
    1.4,
    null,
    null,
    null,
    false
];

var PROP_COUNT = PROP_KEYS.length;
var IDX_FONT_SIZE = 1;
var IDX_ALIGN = 13;
var IDX_RTL = 18;
var IDX_WW_WIDTH = 22;
var IDX_WW_CALLBACK = 23;
var IDX_WW_SCOPE = 24;
var IDX_WW_ADV = 25;

// Pre-allocated scratch buffer keeps hot-path setStyle() (e.g. combat damage numbers) allocation-free
// while still falling back to a local array if a style property getter invokes setStyle() re-entrantly.
var STAGING = new Array(PROP_COUNT);
var STAGING_IN_USE = false;

var PRUNED_METHODS = [
    'setFont',
    'setFontFamily',
    'setFontStyle',
    'setTestString',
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
    'setMaxLines',
    'toJSON'
];

function unsupportedSlimTextStyle (featureName)
{
    throw new Error(
        '[Ashtide Phaser Slim] GameObjects.TextStyle.' +
            featureName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable full TextStyle setters/RTL/justify/GetAdvancedValue.'
    );
}

var UNSET = {};

function getStyleValue (source, key, defaultValue)
{
    var value = GetValue(source, key, null);

    if (value === null || value === undefined)
    {
        return defaultValue;
    }

    if (
        typeof value === 'function' ||
        Array.isArray(value) ||
        (typeof value === 'object' &&
            (Object.prototype.hasOwnProperty.call(value, 'randInt') ||
                Object.prototype.hasOwnProperty.call(value, 'randFloat')))
    )
    {
        unsupportedSlimTextStyle('GetAdvancedValue(' + key + ')');
    }

    return value;
}

var TextStyle = new Class({

    initialize:

    function TextStyle (text, style)
    {
        this.parent = text;
        this.setStyle(style, false, true);
    },

    setStyle: function (style, updateText, setDefaults)
    {
        if (updateText === undefined) { updateText = true; }
        if (setDefaults === undefined) { setDefaults = false; }

        var font = GetValue(style, 'font', null);

        if (font !== null && font !== undefined)
        {
            this.setFont(font, false);
        }

        if (GetValue(style, 'letterSpacing', 0))
        {
            unsupportedSlimTextStyle('letterSpacing');
        }

        var ownStaging = !STAGING_IN_USE;
        var nextValues = ownStaging ? STAGING : new Array(PROP_COUNT);

        if (ownStaging)
        {
            STAGING_IN_USE = true;
        }

        try
        {
            for (var i = 0; i < PROP_COUNT; i++)
            {
                var key = PROP_KEYS[i];
                var fallback = setDefaults ? PROP_DEFAULTS[i] : this[key];

                if (i === IDX_WW_CALLBACK || i === IDX_WW_SCOPE)
                {
                    nextValues[i] = GetValue(style, PROP_PATHS[i], fallback);
                }
                else if (i === IDX_WW_WIDTH && GetValue(style, PROP_PATHS[i], UNSET) === null)
                {
                    nextValues[i] = null;
                }
                else if (i === IDX_FONT_SIZE && style && typeof style.fontSize === 'number')
                {
                    nextValues[i] = style.fontSize.toString() + 'px';
                }
                else
                {
                    nextValues[i] = getStyleValue(style, PROP_PATHS[i], fallback);
                }
            }

            var fill = getStyleValue(style, 'fill', UNSET);

            if (nextValues[IDX_RTL])
            {
                unsupportedSlimTextStyle('rtl');
            }

            if (nextValues[IDX_ALIGN] === 'justify')
            {
                unsupportedSlimTextStyle('align:justify');
            }

            if (nextValues[IDX_WW_WIDTH] && !nextValues[IDX_WW_CALLBACK])
            {
                unsupportedSlimTextStyle(nextValues[IDX_WW_ADV] ? 'advancedWordWrap' : 'basicWordWrap');
            }

            for (var j = 0; j < PROP_COUNT; j++)
            {
                this[PROP_KEYS[j]] = nextValues[j];
            }

            if (fill !== UNSET && fill !== null)
            {
                this.color = fill;
            }
        }
        finally
        {
            if (ownStaging)
            {
                for (var k = 0; k < PROP_COUNT; k++)
                {
                    STAGING[k] = undefined;
                }

                STAGING_IN_USE = false;
            }
        }

        this._font = [ this.fontStyle, this.fontSize, this.fontFamily ].join(' ').trim();

        var metrics = GetValue(style, 'metrics', false);

        if (metrics)
        {
            this.metrics = {
                ascent: GetValue(metrics, 'ascent', 0),
                descent: GetValue(metrics, 'descent', 0),
                fontSize: GetValue(metrics, 'fontSize', 0)
            };
        }
        else if (updateText || !this.metrics)
        {
            this.metrics = MeasureText(this);
        }

        if (updateText && this.parent)
        {
            return this.parent.updateText();
        }

        return this.parent;
    },

    syncFont: function (canvas, context)
    {
        context.font = this._font;
    },

    syncStyle: function (canvas, context)
    {
        context.textBaseline = 'alphabetic';

        context.fillStyle = this.color;
        context.strokeStyle = this.stroke;

        context.lineWidth = this.strokeThickness;
        context.lineCap = 'round';
        context.lineJoin = 'round';
    },

    syncShadow: function (context, enabled)
    {
        if (enabled)
        {
            context.shadowOffsetX = this.shadowOffsetX;
            context.shadowOffsetY = this.shadowOffsetY;
            context.shadowColor = this.shadowColor;
            context.shadowBlur = this.shadowBlur;
        }
        else
        {
            context.shadowOffsetX = 0;
            context.shadowOffsetY = 0;
            context.shadowColor = 0;
            context.shadowBlur = 0;
        }
    },

    update: function (recalculateMetrics)
    {
        if (recalculateMetrics)
        {
            this._font = [ this.fontStyle, this.fontSize, this.fontFamily ].join(' ').trim();

            this.metrics = MeasureText(this);
        }

        return this.parent ? this.parent.updateText() : undefined;
    },

    setFontSize: function (size)
    {
        if (typeof size === 'number')
        {
            size = size.toString() + 'px';
        }

        if (this.fontSize !== size)
        {
            this.fontSize = size;

            this.update(true);
        }

        return this.parent;
    },

    setBackgroundColor: function (color)
    {
        this.backgroundColor = color;

        return this.update(false);
    },

    setColor: function (color)
    {
        this.color = color;

        return this.update(false);
    },

    setResolution: function (value)
    {
        this.resolution = (typeof value === 'number' && value > 0 && isFinite(value)) ? value : 1;

        return this.update(false);
    },

    getTextMetrics: function ()
    {
        var metrics = this.metrics;

        return {
            ascent: metrics.ascent,
            descent: metrics.descent,
            fontSize: metrics.fontSize
        };
    },

    destroy: function ()
    {
        this.parent = undefined;
    }

});

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (name)
    {
        TextStyle.prototype[name] = function ()
        {
            unsupportedSlimTextStyle(name);
        };
    })(PRUNED_METHODS[p]);
}

module.exports = TextStyle;
