/**
 * Slim Device.Video capability stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide does not use Phaser Video GameObjects or HTMLVideoElement playback.
 * Replacing stock `device/Video.js` removes dead codec detection code and avoids
 * creating a temporary `<video>` element + 6 synchronous `canPlayType()` probes on boot.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = require('phaser/src/device/index.js').video;
