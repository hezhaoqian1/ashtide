/**
 * Slim GameObjects.Components barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves all 21 components used by Camera, BaseCamera, Graphics, Image, and Text
 * (with FX, Mask, PostPipeline, and GetBounds intercepted by their fail-loud slim stubs) while
 * pruning unused `PathFollower.js` (plus transitive `tweens/tween/const.js` &
 * `tweens/builders/GetBoolean.js`) and `Texture.js` (`Image` uses `TextureCrop`, `Text` uses
 * `Crop`, `Graphics` uses neither). `Image`/`Text` mix in `GetBounds`, whose slim stub drops
 * exclusive transitive `math/RotateAround.js` while failing loudly if any method is ever called.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
    Alpha: require('phaser/src/gameobjects/components/Alpha.js'),
    AlphaSingle: require('phaser/src/gameobjects/components/AlphaSingle.js'),
    BlendMode: require('phaser/src/gameobjects/components/BlendMode.js'),
    ComputedSize: require('phaser/src/gameobjects/components/ComputedSize.js'),
    Crop: require('phaser/src/gameobjects/components/Crop.js'),
    Depth: require('phaser/src/gameobjects/components/Depth.js'),
    Flip: require('phaser/src/gameobjects/components/Flip.js'),
    FX: require('./phaser-slim-fx-stub.cjs'),
    GetBounds: require('./phaser-slim-get-bounds.cjs'),
    Mask: require('./phaser-slim-mask.cjs'),
    Origin: require('phaser/src/gameobjects/components/Origin.js'),
    PathFollower: {},
    Pipeline: require('phaser/src/gameobjects/components/Pipeline.js'),
    PostPipeline: require('./phaser-slim-post-pipeline.cjs'),
    ScrollFactor: require('phaser/src/gameobjects/components/ScrollFactor.js'),
    Size: require('phaser/src/gameobjects/components/Size.js'),
    Texture: {},
    TextureCrop: require('phaser/src/gameobjects/components/TextureCrop.js'),
    Tint: require('phaser/src/gameobjects/components/Tint.js'),
    ToJSON: require('phaser/src/gameobjects/components/ToJSON.js'),
    Transform: require('phaser/src/gameobjects/components/Transform.js'),
    TransformMatrix: require('phaser/src/gameobjects/components/TransformMatrix.js'),
    Visible: require('phaser/src/gameobjects/components/Visible.js')
};
