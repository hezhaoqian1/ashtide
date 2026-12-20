/**
 * Slim Renderer.WebGL.Wrappers.WebGLUniformLocationWrapper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/wrappers/WebGLUniformLocationWrapper.js`, this
 * preserves 100% live fields (`webGLUniformLocation`, `gl`, `program`, `name`), constructor
 * metadata, and context-restore parity while fixing upstream crashes & lifecycle leaks:
 * 1. `createResource()` guards `_destroyed`, `!program || program.webGLProgram == null`, and
 *    `!gl || gl.isContextLost()` (stock crashed with `TypeError` on post-destroy / null-`program`
 *    / null-`gl` calls and passed `undefined` when `program.webGLProgram` was `undefined`), plus
 *    re-entrancy guards if `destroy()` runs during `gl.getUniformLocation()`.
 * 2. `destroy()` marks `_destroyed = true`, nulls `gl`, `program`, `name`, and
 *    `webGLUniformLocation`, and is cleanly idempotent.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');

var WebGLUniformLocationWrapper = new Class({

    initialize:

    function WebGLUniformLocationWrapper (gl, program, name)
    {
        this.webGLUniformLocation = null;
        this.gl = gl;
        this.program = program;
        this.name = name;

        this.createResource();
    },

    createResource ()
    {
        var s = this;

        if (s._destroyed) return;

        var p = s.program?.webGLProgram;

        if (p == null)
        {
            s.webGLUniformLocation = null;
            return;
        }

        var gl = s.gl;

        if (gl && !gl.isContextLost?.() && !s._destroyed && s.gl === gl)
        {
            var loc = gl.getUniformLocation(p, s.name);

            if (!s._destroyed && s.gl === gl) s.webGLUniformLocation = loc;
        }
    },

    destroy ()
    {
        this._destroyed = true;
        this.gl = this.program = this.name = this.webGLUniformLocation = null;
    }

});

module.exports = WebGLUniformLocationWrapper;
