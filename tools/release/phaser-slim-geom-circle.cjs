/**
 * Fail-loudly Geom.Circle stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * `input/InputPlugin.js` statically imports `geom/circle/Circle.js` and `geom/circle/Contains.js`
 * solely for `setHitAreaCircle()`. Ashtide never uses Phaser hit-area Circle geometry.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

module.exports = slimUnsupported.makePruned('Geom.Circle');
