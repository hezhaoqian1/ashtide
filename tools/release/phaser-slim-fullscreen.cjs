/**
 * Slim Device.Fullscreen stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide never invokes Phaser's Fullscreen API. Returning `available: false` cleanly skips
 * ScaleManager's 8 vendor-prefixed DOM fullscreen event listener registrations on cold boot
 * while preserving the exact `Phaser.Device.Fullscreen` property shape.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
    available: false,
    active: false,
    cancel: '',
    keyboard: false,
    request: ''
};
