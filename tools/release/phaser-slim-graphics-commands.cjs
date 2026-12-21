/**
 * Slim GameObjects.Graphics.Commands constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compactly generates all 19 stock Graphics command opcodes (`ARC: 0`..`STROKE_TRIANGLE: 11`,
 * `SAVE: 14`..`ROTATE: 18`, `GRADIENT_FILL_STYLE: 21`, `GRADIENT_LINE_STYLE: 22`) via the
 * shared `seq` helper with 100% parity with stock `gameobjects/graphics/Commands.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = require('./phaser-slim-unsupported.cjs').seq(
    'ARC BEGIN_PATH CLOSE_PATH FILL_RECT LINE_TO MOVE_TO LINE_STYLE FILL_STYLE ' +
    'FILL_PATH STROKE_PATH FILL_TRIANGLE STROKE_TRIANGLE ' +
    '14 SAVE RESTORE TRANSLATE SCALE ROTATE ' +
    '21 GRADIENT_FILL_STYLE GRADIENT_LINE_STYLE'
);
