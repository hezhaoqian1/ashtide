/**
 * Lightweight DynamicTexture stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Stock `TextureManager.js` and `textures/index.js` statically require `DynamicTexture.js`
 * even when a game never calls `textures.addDynamicTexture()`. `TextureSource.js` only
 * checks `source.type === 'DynamicTexture'` (no `instanceof`), and `TextureManager.boot()`
 * creates an `Image` stamp rather than a `DynamicTexture`.
 *
 * This stub keeps `Phaser.Textures.DynamicTexture` defined as a constructor function
 * while failing loudly if instantiated in slim mode.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function DynamicTexture ()
{
    throw new Error(
        'Textures.DynamicTexture is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable DynamicTexture.'
    );
}

module.exports = DynamicTexture;
