/**
 * Slim Geom type constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compactly generates all 7 stock `geom/const.js` geometry type constants (`CIRCLE: 0`..
 * `TRIANGLE: 6`) via the shared `seq` helper with 100% stock parity.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = require('./phaser-slim-unsupported.cjs').seq(
    'CIRCLE ELLIPSE LINE POINT POLYGON RECTANGLE TRIANGLE'
);
