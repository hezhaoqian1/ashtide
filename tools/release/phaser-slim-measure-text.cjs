/**
 * Slim GameObjects.MeasureText for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live TextMetrics calculation — both the modern fast path
 * (`actualBoundingBoxAscent` / `actualBoundingBoxDescent`) and the legacy pixel-scan /
 * null-ImageData fallback — while fixing stock Phaser 3.90's CanvasPool leak:
 * 1. Wraps `CanvasPool.create(...)` in `try { ... } finally { CanvasPool.remove(canvas); }`
 *    so a throwing `syncFont()`, `measureText()`, `getImageData()`, or `null` 2D context
 *    NEVER leaks a pooled canvas entry.
 * 2. Uses `this || ts` as the pool parent under `'use strict'` so pooled entries stay
 *    uniquely owned while measuring instead of appearing free (`parent === undefined`).
 * 3. Unifies the pixel-scan ascent/descent loops into one directional scan helper with
 *    exact mathematical parity against stock Phaser 3.90.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CanvasPool = require('phaser/src/display/canvas/CanvasPool.js');

module.exports = function MeasureText (ts)
{
    var canvas = CanvasPool.create(this || ts);

    try
    {
        var ctx = canvas.getContext('2d', { willReadFrequently: true });

        ts.syncFont(canvas, ctx);

        var m = ctx.measureText(ts.testString);
        var a = m.actualBoundingBoxAscent;
        var d = m.actualBoundingBoxDescent;

        if (!('actualBoundingBoxAscent' in m))
        {
            var w = Math.ceil(m.width * ts.baselineX);
            var h = 2 * w;
            var base = w * ts.baselineY | 0;

            canvas.width = w;
            canvas.height = h;
            ctx.fillStyle = '#f00';
            ctx.fillRect(0, 0, w, h);
            ctx.font = ts._font;
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = '#000';
            ctx.fillText(ts.testString, 0, base);

            var img = ctx.getImageData(0, 0, w, h);

            if (!img)
            {
                a = base;
                d = base + 6;
            }
            else
            {
                var px = img.data;
                var line = w * 4;
                var scan = (start, end, dir, idx) => {
                    for (; dir > 0 ? start < end : start > end; start += dir, idx += dir * line)
                    {
                        for (var j = 0; j < line; j += 4) if (px[idx + j] !== 255) return start;
                    }
                    return start;
                };

                a = base - scan(0, base, 1, 0);
                d = scan(h, base, -1, px.length - line) - base;
            }
        }

        return { ascent: a, descent: d, fontSize: a + d };
    }
    finally
    {
        CanvasPool.remove(canvas);
    }
};
