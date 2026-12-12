/**
 * Slim GameObjects.Components.GetBounds fail-loud stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Stock Phaser 3.90 mixes `GetBounds` into `Image` and `Text` (pulling in `math/RotateAround.js`),
 * but Ashtide never invokes any `GetBounds` method at runtime. Replacing the mixin with fail-loud
 * stubs preserves diagnostics if a future caller ever invokes a bounds helper while pruning the
 * unused geometry implementation.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function unsupportedSlimGetBounds (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] GameObjects.Components.GetBounds.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser GetBounds.'
    );
}

module.exports = {
    prepareBoundsOutput: function () { unsupportedSlimGetBounds('prepareBoundsOutput'); },
    getCenter: function () { unsupportedSlimGetBounds('getCenter'); },
    getTopLeft: function () { unsupportedSlimGetBounds('getTopLeft'); },
    getTopCenter: function () { unsupportedSlimGetBounds('getTopCenter'); },
    getTopRight: function () { unsupportedSlimGetBounds('getTopRight'); },
    getLeftCenter: function () { unsupportedSlimGetBounds('getLeftCenter'); },
    getRightCenter: function () { unsupportedSlimGetBounds('getRightCenter'); },
    getBottomLeft: function () { unsupportedSlimGetBounds('getBottomLeft'); },
    getBottomCenter: function () { unsupportedSlimGetBounds('getBottomCenter'); },
    getBottomRight: function () { unsupportedSlimGetBounds('getBottomRight'); },
    getBounds: function () { unsupportedSlimGetBounds('getBounds'); }
};
