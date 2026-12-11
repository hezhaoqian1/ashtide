/**
 * Slim Math barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Within Ashtide's slim module graph, `phaser/src/math/index.js` is required exclusively
 * by `core/Config.js` (to initialize `PhaserMath.RND = new PhaserMath.RandomDataGenerator(seed)`)
 * and `utils/object/GetAdvancedValue.js` (to read `MATH.RND`). Stock `math/index.js` statically
 * pulls in 74 unused math modules (Matrix3/Matrix4, Vector3/Vector4, Quaternion, Euler,
 * interpolation, and easing barrels).
 *
 * This module exports a mutable singleton preserving the exact `RandomDataGenerator` + `RND`
 * contract shared across `Config.js` and `GetAdvancedValue.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var RandomDataGenerator = require('phaser/src/math/random-data-generator/RandomDataGenerator.js');

module.exports = {
    RandomDataGenerator: RandomDataGenerator,
    RND: null
};
