/**
 * Fail-loudly Geom.Ellipse stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * `gameobjects/graphics/Graphics.js` (`fillEllipse`/`strokeEllipse`) and `input/InputPlugin.js`
 * (`setHitAreaEllipse`) statically import `geom/ellipse/Ellipse.js` and `Contains.js`.
 * Ashtide never uses Phaser Ellipse geometry.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function Ellipse ()
{
    throw new Error(
        'Geom.Ellipse is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser Geom.Ellipse.'
    );
};
