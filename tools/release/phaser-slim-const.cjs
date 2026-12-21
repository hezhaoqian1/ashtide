/**
 * Slim global Phaser CONST module for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Consolidates stock `const.js`, `renderer/BlendModes.js` (-1..27), and
 * `renderer/ScaleModes.js` (DEFAULT/LINEAR/NEAREST) into a single CommonJS module
 * with 100% key-for-key and value-for-value parity, eliminating 2 separate CJS wrappers
 * from `phaser-engine` while preserving strict `Phaser.BlendModes === CONST.BlendModes`
 * and `Phaser.ScaleModes === CONST.ScaleModes` reference identity.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var seq = require('./phaser-slim-unsupported.cjs').seq;

module.exports = seq('AUTO CANVAS WEBGL HEADLESS NONE UP DOWN LEFT RIGHT -1 FOREVER', {
    VERSION: '3.90.0',
    LOG_VERSION: 'v390',
    BlendModes: seq(
        '-1 SKIP_CHECK NORMAL ADD MULTIPLY SCREEN OVERLAY DARKEN LIGHTEN ' +
        'COLOR_DODGE COLOR_BURN HARD_LIGHT SOFT_LIGHT DIFFERENCE EXCLUSION ' +
        'HUE SATURATION COLOR LUMINOSITY ERASE SOURCE_IN SOURCE_OUT SOURCE_ATOP ' +
        'DESTINATION_OVER DESTINATION_IN DESTINATION_OUT DESTINATION_ATOP LIGHTER COPY XOR'
    ),
    ScaleModes: {
        DEFAULT: 0,
        LINEAR: 0,
        NEAREST: 1
    }
});
