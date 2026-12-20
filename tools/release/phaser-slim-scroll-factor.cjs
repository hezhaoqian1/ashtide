/**
 * Slim GameObjects.Components.ScrollFactor mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`scrollFactorX: 1`, `scrollFactorY: 1`) and
 * `setScrollFactor(x, y = x)` returning `this` (exact `y === undefined` default to `x`,
 * preserving `0`, `-0`, `NaN`, and `null` values untouched).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {

    scrollFactorX: 1,

    scrollFactorY: 1,

    setScrollFactor (x, y)
    {
        this.scrollFactorX = x;
        this.scrollFactorY = y === undefined ? x : y;

        return this;
    }

};
