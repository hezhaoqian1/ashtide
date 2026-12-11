/**
 * Slim Texture Parsers registry for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide generates all sprites/damage numbers procedurally via Graphics.generateTexture,
 * TextureManager.createCanvas, and Phaser's internal base64 Image bootstrap (__DEFAULT /
 * __MISSING / __WHITE). Stock `textures/parsers/index.js` statically requires 8 external
 * atlas/GPU texture parsers (AtlasXML, JSONArray, JSONHash, KTXParser, PVRParser,
 * SpriteSheet, SpriteSheetFromAtlas, UnityYAML) that are never invoked.
 *
 * This module retains stock `Image` and `Canvas` parsers while failing loudly if any
 * pruned parser is ever called in slim mode.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CanvasParser = require('phaser/src/textures/parsers/Canvas.js');
var ImageParser = require('phaser/src/textures/parsers/Image.js');

function createUnsupportedParser (parserName)
{
    return function unsupportedSlimTextureParser ()
    {
        throw new Error(
            'Textures.Parsers.' + parserName +
            ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser atlas/compressed texture parsers.'
        );
    };
}

module.exports = {
    AtlasXML: createUnsupportedParser('AtlasXML'),
    Canvas: CanvasParser,
    Image: ImageParser,
    JSONArray: createUnsupportedParser('JSONArray'),
    JSONHash: createUnsupportedParser('JSONHash'),
    KTXParser: createUnsupportedParser('KTXParser'),
    PVRParser: createUnsupportedParser('PVRParser'),
    SpriteSheet: createUnsupportedParser('SpriteSheet'),
    SpriteSheetFromAtlas: createUnsupportedParser('SpriteSheetFromAtlas'),
    UnityYAML: createUnsupportedParser('UnityYAML')
};
