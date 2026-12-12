/**
 * Fail-loudly Geom.Triangle stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * `input/InputPlugin.js` statically imports `geom/triangle/Triangle.js` and `Contains.js`
 * solely for `setHitAreaTriangle()`. Ashtide never uses Phaser Geom.Triangle hit areas.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function Triangle ()
{
    throw new Error(
        'Geom.Triangle is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser Geom.Triangle.'
    );
};
