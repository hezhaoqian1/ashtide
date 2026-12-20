/**
 * Slim Scale.const barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Consolidates stock `scale/const/{index,CENTER_CONST,ORIENTATION_CONST,SCALE_MODE_CONST,ZOOM_CONST}.js`
 * into a single CommonJS module exporting the exact `{ CENTER, ORIENTATION, SCALE_MODE, ZOOM }`
 * constant maps, eliminating 4 separate sub-constant CJS wrappers from `phaser-engine`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
    CENTER: {
        NO_CENTER: 0,
        CENTER_BOTH: 1,
        CENTER_HORIZONTALLY: 2,
        CENTER_VERTICALLY: 3
    },
    ORIENTATION: {
        LANDSCAPE: 'landscape-primary',
        LANDSCAPE_SECONDARY: 'landscape-secondary',
        PORTRAIT: 'portrait-primary',
        PORTRAIT_SECONDARY: 'portrait-secondary'
    },
    SCALE_MODE: {
        NONE: 0,
        WIDTH_CONTROLS_HEIGHT: 1,
        HEIGHT_CONTROLS_WIDTH: 2,
        FIT: 3,
        ENVELOP: 4,
        RESIZE: 5,
        EXPAND: 6
    },
    ZOOM: {
        NO_ZOOM: 1,
        ZOOM_2X: 2,
        ZOOM_4X: 4,
        MAX_ZOOM: -1
    }
};
