/**
 * Slim GameObjects.GetTextSize helper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 text measurement semantics: `style.syncFont(canvas, context)`,
 * `style.maxLines` clamping, `strokeThickness`, zero and non-zero `letterSpacing` (UTF-16 code
 * unit iteration), `style.wordWrap` trailing-space adjustment, `Math.ceil` per-line widths,
 * `Math.max` max width (preserving `NaN` propagation), `lineHeight = size.fontSize + stroke`,
 * and `lineSpacing` multi-line height calculation.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function GetTextSize (text, size, lines)
{
    var ctx = text.context;
    var style = text.style;
    var stroke = style.strokeThickness;
    var letterSpacing = text.letterSpacing;
    var maxLines = style.maxLines;
    var drawnLines = (maxLines > 0 && maxLines < lines.length) ? maxLines : lines.length;
    var lineWidths = [];
    var width = 0;

    style.syncFont(text.canvas, ctx);

    for (var i = 0; i < drawnLines; i++)
    {
        var line = lines[i];
        var w = stroke;

        if (letterSpacing === 0)
        {
            w += ctx.measureText(line).width;
        }
        else
        {
            for (var j = 0; j < line.length; j++)
            {
                w += ctx.measureText(line[j]).width;
            }

            if (line.length > 1)
            {
                w += letterSpacing * (line.length - 1);
            }
        }

        if (style.wordWrap)
        {
            w -= ctx.measureText(' ').width;
        }

        width = Math.max(width, lineWidths[i] = Math.ceil(w));
    }

    var lineHeight = size.fontSize + stroke;
    var lineSpacing = text.lineSpacing;
    var height = lineHeight * drawnLines;

    if (drawnLines > 1)
    {
        height += lineSpacing * (drawnLines - 1);
    }

    return {
        width,
        height,
        lines: drawnLines,
        lineWidths,
        lineSpacing,
        lineHeight
    };
}

module.exports = GetTextSize;
