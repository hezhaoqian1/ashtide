/**
 * Slim Scale barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves exact stock `scale/index.js` exports (`Center`, `Events`, `Orientation`,
 * `ScaleManager`, `ScaleModes`, `Zoom`, plus all flattened constant keys from
 * `CENTER`, `ORIENTATION`, `SCALE_MODE`, and `ZOOM`) while sourcing the 4 constant maps
 * directly from `scale/const/index.js` and flattening via `Object.assign` instead of
 * 4 `Extend()` calls and 4 separate sub-constant requires.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var { CENTER, ORIENTATION, SCALE_MODE, ZOOM } = require('phaser/src/scale/const/index.js');

module.exports = Object.assign(
    {
        Center: CENTER,
        Events: require('phaser/src/scale/events/index.js'),
        Orientation: ORIENTATION,
        ScaleManager: require('phaser/src/scale/ScaleManager.js'),
        ScaleModes: SCALE_MODE,
        Zoom: ZOOM
    },
    CENTER,
    ORIENTATION,
    SCALE_MODE,
    ZOOM
);
