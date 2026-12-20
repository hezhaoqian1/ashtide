/**
 * Slim Texture Parsers registry for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide generates all sprites/damage numbers procedurally via Graphics.generateTexture,
 * TextureManager.createCanvas, and Phaser's internal base64 Image bootstrap (__DEFAULT /
 * __MISSING / __WHITE). Stock `textures/parsers/index.js` statically requires 8 external
 * atlas/GPU texture parsers (AtlasXML, JSONArray, JSONHash, KTXParser, PVRParser,
 * SpriteSheet, SpriteSheetFromAtlas, UnityYAML) that are never invoked, plus two
 * identical single-frame base parsers (`Canvas.js` and `Image.js`).
 *
 * This module consolidates `Canvas` and `Image` onto a shared `addBaseFrame` helper with
 * exact stock parity while failing loudly if any pruned parser is ever called in slim mode.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function addBaseFrame (texture, sourceIndex)
{
    var source = texture.source[sourceIndex];

    texture.add('__BASE', sourceIndex, 0, 0, source.width, source.height);

    return texture;
}

module.exports = slimUnsupported.attachPruned(
    {
        Canvas: addBaseFrame,
        Image: addBaseFrame
    },
    'Textures.Parsers',
    'AtlasXML JSONArray JSONHash KTXParser PVRParser SpriteSheet SpriteSheetFromAtlas UnityYAML'
);
