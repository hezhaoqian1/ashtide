/**
 * Lightweight GenerateTexture stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Stock `TextureManager.js` statically requires `create/GenerateTexture.js` (and the
 * Arne16 pixel-art palette) exclusively for `textures.generate()`. Ashtide only calls
 * `Graphics.prototype.generateTexture()`, which uses `TextureManager.createCanvas()`
 * directly and never invokes `create/GenerateTexture.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function GenerateTexture ()
{
    throw new Error(
        'Create.GenerateTexture (textures.generate) is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable procedural palette texture generation.'
    );
}

module.exports = GenerateTexture;
