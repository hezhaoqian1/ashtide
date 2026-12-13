/**
 * Slim Loader.Events constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * `scene/SceneManager.js` references `COMPLETE` behind `if (sys.load)` (disabled in slim mode).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
    COMPLETE: 'complete'
};
