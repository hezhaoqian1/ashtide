/**
 * Slim Input constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compactly generates all 9 stock `input/const.js` event constants (`MOUSE_DOWN: 0`..
 * `MOUSE_WHEEL: 8`) via the shared `seq` helper with 100% stock parity.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = require('./phaser-slim-unsupported.cjs').seq(
    'MOUSE_DOWN MOUSE_MOVE MOUSE_UP TOUCH_START TOUCH_MOVE TOUCH_END POINTER_LOCK_CHANGE TOUCH_CANCEL MOUSE_WHEEL'
);
