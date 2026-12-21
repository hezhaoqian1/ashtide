/**
 * Slim Renderer.WebGL.Shaders.MultiFrag for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% valid GLSL ES 1.00 token-for-token semantics, newline-terminated preprocessor
 * directives (`#define SHADER_NAME PHASER_MULTI_FS`, `#ifdef`, `#else`, `#endif`), `%count%`
 * and `%forloop%` placeholders, uniform/varying declarations, and tint/alpha math while
 * eliminating the `.join('\n')` array wrapper and redundant shader whitespace/indentation.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports =
    '#define SHADER_NAME PHASER_MULTI_FS\n' +
    '#ifdef GL_FRAGMENT_PRECISION_HIGH\n' +
    'precision highp float;\n' +
    '#else\n' +
    'precision mediump float;\n' +
    '#endif\n' +
    'uniform sampler2D uMainSampler[%count%];' +
    'varying vec2 outTexCoord;' +
    'varying float outTexId;' +
    'varying float outTintEffect;' +
    'varying vec4 outTint;' +
    'void main(){' +
    'vec4 texture;%forloop%' +
    'vec4 texel=vec4(outTint.bgr*outTint.a,outTint.a);' +
    'vec4 color=texture*texel;' +
    'if(outTintEffect==1.0){color.rgb=mix(texture.rgb,outTint.bgr*outTint.a,texture.a);}' +
    'else if(outTintEffect==2.0){color=texel;}' +
    'gl_FragColor=color;' +
    '}';
