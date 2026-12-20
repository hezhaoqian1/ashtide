/**
 * Slim Renderer.WebGL.Utils for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% bit-exact math and behavior for every live helper (`getTintFromFloats`,
 * `getTintAppendFloatAlpha`, `getTintAppendFloatAlphaAndSwap`, `getFloatsFromUintRGB`,
 * `checkShaderMax`, `parseFragmentShaderMaxTextures`) while failing loud on dead
 * Glow FX shader helper `setGlowQuality`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

module.exports = {

    getTintFromFloats (r, g, b, a)
    {
        return ((a * 255) << 24 | (r * 255 & 255) << 16 | (g * 255 & 255) << 8 | b * 255 & 255) >>> 0;
    },

    getTintAppendFloatAlpha (rgb, a)
    {
        return ((a * 255) << 24 | rgb) >>> 0;
    },

    getTintAppendFloatAlphaAndSwap (rgb, a)
    {
        return ((a * 255) << 24 | (rgb & 255) << 16 | rgb & 65280 | rgb >> 16 & 255) >>> 0;
    },

    getFloatsFromUintRGB (rgb)
    {
        return [ (rgb >> 16 & 255) / 255, (rgb >> 8 & 255) / 255, (rgb & 255) / 255 ];
    },

    checkShaderMax (gl, maxTextures)
    {
        var gpuMax = Math.min(16, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS));

        return (!maxTextures || maxTextures === -1) ? gpuMax : Math.min(gpuMax, maxTextures);
    },

    parseFragmentShaderMaxTextures (fragmentShaderSource, maxTextures)
    {
        if (!fragmentShaderSource) return '';

        var src = '';

        for (var i = 0; i < maxTextures; i++)
        {
            src += (i ? '\n\telse ' : '')
                + (i < maxTextures - 1 ? 'if (outTexId < ' + i + '.5)' : '')
                + '\n\t{\n\t\ttexture = texture2D(uMainSampler[' + i + '], outTexCoord);\n\t}';
        }

        return fragmentShaderSource
            .replace(/%count%/gi, '' + maxTextures)
            .replace(/%forloop%/gi, src);
    },

    setGlowQuality: slimUnsupported.makePruned('Renderer.WebGL.Utils.setGlowQuality')

};
