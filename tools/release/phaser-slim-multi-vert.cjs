/**
 * Slim Renderer.WebGL.Shaders.MultiVert for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% valid GLSL ES 1.00 token-for-token semantics, newline-terminated
 * `#define SHADER_NAME PHASER_MULTI_VS`, precision/uniform/attribute/varying declarations,
 * and `gl_Position = uProjectionMatrix * vec4(inPosition, 1.0, 1.0)` math while eliminating
 * the `.join('\n')` array wrapper and redundant shader whitespace/indentation.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports =
    '#define SHADER_NAME PHASER_MULTI_VS\n' +
    'precision mediump float;' +
    'uniform mat4 uProjectionMatrix;' +
    'uniform vec2 uResolution;' +
    'attribute vec2 inPosition;' +
    'attribute vec2 inTexCoord;' +
    'attribute float inTexId;' +
    'attribute float inTintEffect;' +
    'attribute vec4 inTint;' +
    'varying vec2 outTexCoord;' +
    'varying float outTexId;' +
    'varying float outTintEffect;' +
    'varying vec4 outTint;' +
    'void main(){' +
    'gl_Position=uProjectionMatrix*vec4(inPosition,1.0,1.0);' +
    'outTexCoord=inTexCoord;' +
    'outTexId=inTexId;' +
    'outTint=inTint;' +
    'outTintEffect=inTintEffect;' +
    '}';
