/**
 * Slim Renderer.WebGL.Wrappers.WebGLAttribLocationWrapper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/wrappers/WebGLAttribLocationWrapper.js`, this
 * preserves 100% live fields (`webGLAttribLocation`, `gl`, `program`, `name`), constructor
 * metadata, and context-restore parity while fixing upstream crashes & lifecycle leaks:
 * 1. `createResource()` guards `_destroyed`, `!program || program.webGLProgram == null`, and
 *    `!gl || gl.isContextLost()` (stock crashed with `TypeError` on post-destroy / null-`program`
 *    / null-`gl` calls and passed `undefined` when `program.webGLProgram` was `undefined`), plus
 *    re-entrancy guards if `destroy()` runs during `gl.getAttribLocation()`.
 * 2. `destroy()` marks `_destroyed = true`, nulls `gl`, `program`, `name`, resets
 *    `webGLAttribLocation = -1`, and is cleanly idempotent.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');

var WebGLAttribLocationWrapper = new Class({

    initialize:

    function WebGLAttribLocationWrapper (gl, program, name)
    {
        this.webGLAttribLocation = -1;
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
            s.webGLAttribLocation = -1;
            return;
        }

        var gl = s.gl;

        if (gl && !gl.isContextLost?.() && !s._destroyed && s.gl === gl)
        {
            var loc = gl.getAttribLocation(p, s.name);

            if (!s._destroyed && s.gl === gl) s.webGLAttribLocation = loc;
        }
    },

    destroy ()
    {
        this._destroyed = true;
        this.gl = this.program = this.name = null;
        this.webGLAttribLocation = -1;
    }

});

module.exports = WebGLAttribLocationWrapper;
