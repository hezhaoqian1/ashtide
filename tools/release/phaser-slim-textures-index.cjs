/**
 * Slim Textures barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves exact stock `textures/index.js` exports (`CanvasTexture`, `DynamicTexture`,
 * `Events`, `FilterMode`, `Frame`, `Parsers`, `Texture`, `TextureManager`, `TextureSource`,
 * plus top-level `LINEAR` and `NEAREST`) without requiring `Extend` or `textures/const.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
    CanvasTexture: require('phaser/src/textures/CanvasTexture.js'),
    DynamicTexture: require('phaser/src/textures/DynamicTexture.js'),
    Events: require('phaser/src/textures/events/index.js'),
    FilterMode: {
        LINEAR: 0,
        NEAREST: 1
    },
    Frame: require('phaser/src/textures/Frame.js'),
    Parsers: require('phaser/src/textures/parsers/index.js'),
    Texture: require('phaser/src/textures/Texture.js'),
    TextureManager: require('phaser/src/textures/TextureManager.js'),
    TextureSource: require('phaser/src/textures/TextureSource.js'),
    LINEAR: 0,
    NEAREST: 1
};
