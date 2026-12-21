/**
 * Slim Math.Pow2.IsSizePowerOfTwo for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves exact stock Phaser 3.90 bitmask check semantics (`Function.length === 2`,
 * `name === 'IsSizePowerOfTwo'`) while combining both zero-mask checks via bitwise OR.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var IsSizePowerOfTwo = function (width, height)
{
    return width > 0 && height > 0 && ((width & (width - 1)) | (height & (height - 1))) === 0;
};

module.exports = IsSizePowerOfTwo;
