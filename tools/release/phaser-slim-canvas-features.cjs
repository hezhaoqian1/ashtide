/**
 * Slim Device.CanvasFeatures probe for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Stock `device/CanvasFeatures.js` decodes two base64 PNG Images asynchronously and executes
 * four synchronous/async `getImageData` Canvas2D readbacks on every cold boot, causing a
 * startup race (`supportNewBlendModes` starts `false`) and unnecessary GPU/CPU stalls.
 * All ES2022 browsers natively support Canvas2D blend modes and inverse alpha.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var isBrowser = typeof importScripts !== 'function' && typeof document !== 'undefined';

module.exports = {
    supportInverseAlpha: isBrowser,
    supportNewBlendModes: isBrowser
};
