/**
 * Slim GameObjects.Image for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 `Image` inheritance (`GameObject`), all 15 `Components.*`
 * mixins in stock order, constructor call sequence (`GameObject.call`, `_crop`, `setTexture`,
 * `setPosition`, `setSizeToFrame`, `setOriginFromFrame`, `initPipeline`, `initPostPipeline(true)`),
 * and prototype `renderWebGL` / `renderCanvas` methods while inlining the trivial 2-line
 * `ImageWebGLRenderer` and `ImageCanvasRenderer` methods directly to tree-shake three
 * single-caller CommonJS wrappers (`ImageRender.js`, `ImageWebGLRenderer.js`, `ImageCanvasRenderer.js`).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var Components = require('phaser/src/gameobjects/components/index.js');
var GameObject = require('phaser/src/gameobjects/GameObject.js');

var Image = new Class({

    Extends: GameObject,

    Mixins: [
        Components.Alpha,
        Components.BlendMode,
        Components.Depth,
        Components.Flip,
        Components.GetBounds,
        Components.Mask,
        Components.Origin,
        Components.Pipeline,
        Components.PostPipeline,
        Components.ScrollFactor,
        Components.Size,
        Components.TextureCrop,
        Components.Tint,
        Components.Transform,
        Components.Visible
    ],

    initialize:

    function Image (scene, x, y, texture, frame)
    {
        var s = this;

        GameObject.call(s, scene, 'Image');

        s._crop = s.resetCropObject();

        s.setTexture(texture, frame);
        s.setPosition(x, y);
        s.setSizeToFrame();
        s.setOriginFromFrame();
        s.initPipeline();
        s.initPostPipeline(true);
    },

    renderWebGL (renderer, src, camera, parentMatrix)
    {
        camera.addToRenderList(src);

        this.pipeline.batchSprite(src, camera, parentMatrix);
    },

    renderCanvas (renderer, src, camera, parentMatrix)
    {
        camera.addToRenderList(src);

        renderer.batchSprite(src, src.frame, camera, parentMatrix);
    }

});

module.exports = Image;
