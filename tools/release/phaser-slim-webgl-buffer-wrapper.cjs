/**
 * Slim Renderer.WebGL.Wrappers.WebGLBufferWrapper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/wrappers/WebGLBufferWrapper.js`, this preserves
 * 100% live fields (`webGLBuffer`, `gl`, `initialDataOrSize`, `bufferType`, `bufferUsage`),
 * constructor metadata, and context-restore parity while fixing real upstream GPU/memory leaks:
 * 1. `destroy()` clears `initialDataOrSize`, `webGLBuffer`, `gl`, and marks `_destroyed = true`
 *    even when `webGLBuffer === null` (context-lost or deferred teardown), skips `deleteBuffer`
 *    when `webGLBuffer` is null or context is lost, and is safely idempotent & re-entrancy-safe
 *    (stock threw `TypeError` on repeat `destroy()` and leaked `initialDataOrSize` if `gl` threw).
 * 2. `createResource()` guards `_destroyed` / `initialDataOrSize === null` / `!gl` /
 *    `gl.isContextLost()`, deletes any prior owned `webGLBuffer` on repeat `createResource()`
 *    (zero GPU VBO leak), guards `gl.createBuffer()` returning `null`, restores previous
 *    `ARRAY_BUFFER` / `ELEMENT_ARRAY_BUFFER` binding inside `try/finally` even on `bufferData`
 *    throw, and cleans up newly allocated GPU buffers on throw or re-entrant `destroy()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');

function drop (gl, buf)
{
    try
    {
        if (buf && gl && !gl.isContextLost?.() && (!gl.isBuffer || gl.isBuffer(buf))) gl.deleteBuffer?.(buf);
    }
    catch (_e) {}
}

var WebGLBufferWrapper = new Class({

    initialize:

    function WebGLBufferWrapper (gl, initialDataOrSize, bufferType, bufferUsage)
    {
        this.webGLBuffer = null;
        this.gl = gl;
        this.initialDataOrSize = initialDataOrSize;
        this.bufferType = bufferType;
        this.bufferUsage = bufferUsage;

        this.createResource();
    },

    createResource ()
    {
        var s = this;
        var gl = s.gl;

        if (s._destroyed || s.initialDataOrSize === null || !gl || gl.isContextLost?.()) return;

        var prev = s.webGLBuffer;

        s.webGLBuffer = null;

        if (prev)
        {
            drop(gl, prev);

            if (s._destroyed || s.gl !== gl || gl.isContextLost?.()) return;
        }

        var buf = gl.createBuffer();

        if (!buf) return;

        var type = s.bufferType;
        var cur;
        var ok;

        try
        {
            if (s._destroyed || s.gl !== gl) return;

            var p = type === gl.ARRAY_BUFFER
                ? gl.ARRAY_BUFFER_BINDING
                : type === gl.ELEMENT_ARRAY_BUFFER && gl.ELEMENT_ARRAY_BUFFER_BINDING;

            var prevCur = (p && gl.getParameter?.(p)) || null;

            if (s._destroyed || s.gl !== gl) return;

            cur = prevCur === prev ? null : prevCur;

            gl.bindBuffer(type, buf);

            if (s._destroyed || s.gl !== gl) return;

            gl.bufferData(type, s.initialDataOrSize, s.bufferUsage);

            if (!s._destroyed && s.gl === gl)
            {
                s.webGLBuffer = buf;
                ok = 1;
            }
        }
        finally
        {
            if (cur !== undefined)
            {
                try { gl.bindBuffer(type, cur); } catch (_e) {}
            }

            if (!ok) drop(gl, buf);
        }
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed) return;

        var gl = s.gl;
        var buf = s.webGLBuffer;

        s._destroyed = true;
        s.webGLBuffer = s.initialDataOrSize = s.gl = null;

        if (buf && gl && !gl.isContextLost?.() && (!gl.isBuffer || gl.isBuffer(buf))) gl.deleteBuffer?.(buf);
    }

});

module.exports = WebGLBufferWrapper;
