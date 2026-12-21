/**
 * Slim DOM.GetScreenOrientation for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 orientation detection priority order:
 * 1. `window.screen` (`orientation` / `mozOrientation` / `msOrientation`) `.type` or string
 * 2. `typeof window.orientation === 'number'` (0 / 180 -> portrait-primary, else landscape-primary)
 * 3. `window.matchMedia('(orientation: portrait)')` / `'(orientation: landscape)'`
 * 4. `height > width` dimension fallback (plus safe fallback when `window` is undefined).
 *
 * Shares the slimmed `scale/const/index.js` barrel so `ORIENTATION_CONST.js` remains 100%
 * tree-shaken out of `phaser-engine`, and eliminates repeated `window.orientation` /
 * `CONST.ORIENTATION.*` property chains in the scale/resize path.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var O = require('phaser/src/scale/const/index.js').ORIENTATION;

function GetScreenOrientation (width, height)
{
    var P = O.PORTRAIT;
    var L = O.LANDSCAPE;
    var w = typeof window !== 'undefined' ? window : null;

    if (w)
    {
        var s = w.screen;
        var o = s ? s.orientation || s.mozOrientation || s.msOrientation : 0;

        if (o && typeof o.type === 'string') return o.type;
        if (typeof o === 'string') return o;

        var a = w.orientation;

        if (typeof a === 'number') return (a === 0 || a === 180) ? P : L;

        if (w.matchMedia)
        {
            return w.matchMedia('(orientation: portrait)').matches ? P
                : w.matchMedia('(orientation: landscape)').matches ? L
                : undefined;
        }
    }

    return (height > width) ? P : L;
}

module.exports = GetScreenOrientation;
