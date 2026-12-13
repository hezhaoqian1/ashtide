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

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

module.exports = slimUnsupported.attachPruned(
    {},
    'GameObjects.Components.GetBounds',
    'prepareBoundsOutput getCenter getTopLeft getTopCenter getTopRight getLeftCenter getRightCenter getBottomLeft getBottomCenter getBottomRight getBounds'
);
