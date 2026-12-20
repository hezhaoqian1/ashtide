/**
 * Slim Renderer.WebGL.Pipelines.MobilePipeline for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/pipelines/MobilePipeline.js`:
 * 1. Derives exact byte-for-byte `PHASER_SINGLE_FS` and `PHASER_SINGLE_VS` shader sources from
 *    the already-bundled `Multi-frag.js` and `Multi-vert.js` (tree-shaking `Single-frag.js` and
 *    `Single-vert.js` out of `phaser-engine`) and delegates default 5-attribute layout &
 *    `resizeUniform: 'uResolution'` setup directly to `MultiPipeline` (preserving 100%
 *    `forceZero = true`, `Extends: MultiPipeline`, and `src/render/fastGraphicsBatch.ts` parity).
 * 2. Fixes upstream `MobilePipeline.boot()` crashes when called after `destroy()`, when
 *    destroyed inside `Events.BOOT` / `onBoot()`, or when called redundantly (`_booting` /
 *    `hasBooted`), and guards `destroy()` against re-entrancy and repeat calls.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var GetFastValue = require('phaser/src/utils/object/GetFastValue.js');
var MultiFS = require('phaser/src/renderer/webgl/shaders/Multi-frag.js');
var MultiPipeline = require('phaser/src/renderer/webgl/pipelines/MultiPipeline.js');
var MultiVS = require('phaser/src/renderer/webgl/shaders/Multi-vert.js');
var WebGLPipeline = require('phaser/src/renderer/webgl/WebGLPipeline.js');

function toSingle (src)
{
    return src.replace('MULTI_', 'SINGLE_').replace('varying float outTexId;\n', '');
}

var ShaderSourceFS = toSingle(MultiFS)
    .replace('[%count%]', '')
    .replace(';\n    %forloop%', ' = texture2D(uMainSampler, outTexCoord);');

var ShaderSourceVS = toSingle(MultiVS).replace('    outTexId = inTexId;\n', '');

var MobilePipeline = new Class({

    Extends: MultiPipeline,

    initialize:

    function MobilePipeline (config)
    {
        config.fragShader = GetFastValue(config, 'fragShader', ShaderSourceFS);
        config.vertShader = GetFastValue(config, 'vertShader', ShaderSourceVS);
        config.forceZero = true;

        MultiPipeline.call(this, config);
    },

    boot ()
    {
        var s = this;

        if (s._booting || s.hasBooted || s._destroying || s._destroyed || !s.renderer) return;

        WebGLPipeline.prototype.boot.call(s);

        var r = s.renderer;

        if (s.hasBooted && !s._destroying && !s._destroyed && r)
        {
            s.set1i('uMainSampler', 0);
            s.set2f('uResolution', r.width, r.height);
        }
    },

    destroy ()
    {
        if (this._destroying || this._destroyed) return this;

        try
        {
            return MultiPipeline.prototype.destroy.call(this);
        }
        finally
        {
            this._destroyed = true;
        }
    }

});

module.exports = MobilePipeline;
