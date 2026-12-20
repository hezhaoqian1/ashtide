/**
 * Slim Scene lifecycle constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compactly generates all 10 stock `scene/const.js` state constants (`PENDING: 0`..
 * `DESTROYED: 9`) via the shared `seq` helper with 100% stock parity.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = require('./phaser-slim-unsupported.cjs').seq(
    'PENDING INIT START LOADING CREATING RUNNING PAUSED SLEEPING SHUTDOWN DESTROYED'
);
