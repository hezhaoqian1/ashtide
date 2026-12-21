/**
 * Slim Renderer.WebGL.Wrappers.WebGLProgramWrapper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/wrappers/WebGLProgramWrapper.js`, this preserves
 * 100% constructor/property/error-message/context-restore parity while fixing GPU shader/program
 * leaks:
 * 1. Immediately detaches and deletes temporary vertex & fragment `WebGLShader` handles once
 *    `gl.linkProgram(program)` succeeds (per WebGL 1.0/2.0 & OpenGL ES 2.0 spec, the linked
 *    executable program remains intact while driver shader objects & source ASTs are released,
 *    keeping `glLiveShaders === 0` during gameplay and on `pagehide`).
 * 2. Cleans up any created `vs`, `fs`, and `program` handles on compile/link/attach/useProgram
 *    failures (when `!gl.isContextLost()`) in isolated cleanup blocks so cleanup errors never
 *    mask the original compile/link error and `this.webGLProgram` is never assigned a broken handle.
 * 3. Guards `createResource()` when `!this.gl || this.gl.isContextLost()` (and skips committing if
 *    `destroy()` ran mid-create), and makes `destroy()` re-entrancy-safe and idempotent by nulling
 *    `this.webGLProgram` and `this.gl` before calling `gl.deleteProgram` (even if `webGLProgram`
 *    is `null` or `gl.deleteProgram`/`isContextLost` throws).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function isLost (gl)
{
    return Boolean(gl.isContextLost && gl.isContextLost());
}

function cleanup (gl, program, vs, fs, attached, dropProgram)
{
    try
    {
        if (isLost(gl)) { return; }
    }
    catch (_e)
    {
        return;
    }

    var shaders = [ vs, fs ];

    for (var i = 0; i < 2; i++)
    {
        var sh = shaders[i];

        if (sh)
        {
            if (program && gl.detachShader && i < attached)
            {
                try { gl.detachShader(program, sh); } catch (_e) {}
            }

            if (gl.deleteShader)
            {
                try { gl.deleteShader(sh); } catch (_e) {}
            }
        }
    }

    if (dropProgram && program && gl.deleteProgram)
    {
        try { gl.deleteProgram(program); } catch (_e) {}
    }
}

function WebGLProgramWrapper (gl, vertexSource, fragmentSource)
{
    this.webGLProgram = null;
    this.gl = gl;
    this.vertexSource = vertexSource;
    this.fragmentSource = fragmentSource;

    this.createResource();
}

var proto = WebGLProgramWrapper.prototype;

proto.createResource = function ()
{
    var gl = this.gl;

    if (!gl || isLost(gl))
    {
        return;
    }

    var program = null;
    var vs = null;
    var fs = null;
    var attached = 0;

    try
    {
        program = gl.createProgram();
        vs = gl.createShader(gl.VERTEX_SHADER);
        fs = gl.createShader(gl.FRAGMENT_SHADER);

        gl.shaderSource(vs, this.vertexSource);
        gl.shaderSource(fs, this.fragmentSource);

        gl.compileShader(vs);
        gl.compileShader(fs);

        var failed = 'Shader failed:\n';

        if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS))
        {
            throw new Error('Vertex ' + failed + gl.getShaderInfoLog(vs));
        }

        if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS))
        {
            throw new Error('Fragment ' + failed + gl.getShaderInfoLog(fs));
        }

        gl.attachShader(program, vs);
        attached = 1;

        gl.attachShader(program, fs);
        attached = 2;

        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        {
            throw new Error('Link ' + failed + gl.getProgramInfoLog(program));
        }

        cleanup(gl, program, vs, fs, 2, false);
        vs = fs = null;
        attached = 0;

        if (this.gl !== gl)
        {
            return;
        }

        gl.useProgram(program);

        if (this.gl === gl)
        {
            var prev = this.webGLProgram;
            this.webGLProgram = program;
            program = null;

            if (prev && prev !== this.webGLProgram && gl.deleteProgram)
            {
                try
                {
                    if (!isLost(gl) && (!gl.isProgram || gl.isProgram(prev)))
                    {
                        gl.deleteProgram(prev);
                    }
                }
                catch (_e) {}
            }
        }
    }
    finally
    {
        if (program || vs || fs)
        {
            cleanup(gl, program, vs, fs, attached, true);
        }
    }
};

proto.destroy = function ()
{
    var gl = this.gl;
    var program = this.webGLProgram;

    this.webGLProgram = this.gl = null;

    if (program && gl && !isLost(gl) && (!gl.isProgram || gl.isProgram(program)) && gl.deleteProgram)
    {
        gl.deleteProgram(program);
    }
};

module.exports = WebGLProgramWrapper;
