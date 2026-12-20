/**
 * Slim Math constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% bit-for-bit parity with stock `math/const.js` while factoring `Math.PI`
 * and dropping dead IE11 `|| ±9007199254740991` fallbacks on ES2022 `Number.MIN_SAFE_INTEGER`
 * / `Number.MAX_SAFE_INTEGER`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var PI = Math.PI;

module.exports = {
    PI2: PI * 2,
    TAU: PI * 0.5,
    EPSILON: 1.0e-6,
    DEG_TO_RAD: PI / 180,
    RAD_TO_DEG: 180 / PI,
    RND: null,
    MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER,
    MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER
};
