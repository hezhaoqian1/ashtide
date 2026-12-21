/**
 * Slim Renderer.WebGL.Pipelines constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compactly generates all 11 stock pipeline name constants (`BITMAPMASK_PIPELINE` through
 * `FX_PIPELINE`, including `LIGHT_PIPELINE: 'Light2D'`) with 100% key-for-key and
 * value-for-value parity with stock `renderer/webgl/pipelines/const.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var PIPELINE_CONST = { LIGHT_PIPELINE: 'Light2D' };

for (var name of 'BitmapMask PointLight Single Multi Rope Graphics PostFX Utility Mobile Fx'.split(' '))
{
    PIPELINE_CONST[name.toUpperCase() + '_PIPELINE'] = name + 'Pipeline';
}

module.exports = PIPELINE_CONST;
