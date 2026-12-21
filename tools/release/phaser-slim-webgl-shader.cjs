/**
 * Slim Renderer.WebGL.WebGLShader for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/WebGLShader.js` (~45.0 kB source / ~6.1 kB min), this:
 * 1. Drops 18 unused uniform setters (`setUniform3`, `setUniform4`, `setBoolean`, `set1f`, `set3f`,
 *    `set4f`, `set1fv..4fv`, `set2iv..4iv`, `set2i..4i`, `setMatrix2fv`, `setMatrix3fv`) with
 *    fail-loud diagnostics while retaining the 4 live uniform setters (`set1i`, `set1iv`, `set2f`,
 *    `setMatrix4fv`) used by `MultiPipeline`, `MobilePipeline`, and `WebGLPipeline`.
 * 2. Preserves 100% live attribute layout (`vertexSize`, `vertexComponentCount`, `attributes`
 *    verified by `src/render/fastGraphicsBatch.ts` `hasCompatibleMultiPipelineAttributes`),
 *    `bind`, `rebind`, `setAttribPointers`, `createUniforms` (incl. `uMainSampler[0]` array
 *    aliasing), `syncUniforms` (context restore), `hasUniform`, `resetUniform`, `setUniform1`,
 *    `setUniform2`, `createProgram`, and `destroy`.
 * 3. Fixes stock Phaser's `destroy()` uniform-wrapper leak (`ArrayEach(this.uniforms, ...)` on a
 *    plain object `{}` iterated `0..undefined` and never deleted uniform location wrappers!) and
 *    makes `destroy()` cleanly idempotent.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var GetFastValue = require('phaser/src/utils/object/GetFastValue.js');
var WEBGL_CONST = require('phaser/src/renderer/webgl/const.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');
var hasOwn = Object.hasOwn;

function addUniform (renderer, program, uniforms, key, stale)
{
    var location = renderer.createUniformLocation(program, key);

    if (location !== null)
    {
        var existing = hasOwn(uniforms, key) && uniforms[key];

        if (existing && existing.location && existing.location !== location)
        {
            stale.push(existing.location);
            existing.location = null;
        }

        uniforms[key] = {
            name: key,
            location,
            setter: null,
            value1: null,
            value2: null,
            value3: null,
            value4: null
        };
    }
}

function callUniform (gl, u)
{
    var loc = u.location.webGLUniformLocation;

    if (u.arity === 2) u.setter.call(gl, loc, u.value1, u.value2);
    else u.setter.call(gl, loc, u.value1);
}

function setUniform (s, arity, setter, name, v1, v2, skip)
{
    var uniforms = s.uniforms;

    if (!uniforms || !hasOwn(uniforms, name)) return s;

    var u = uniforms[name];

    if (skip || u.value1 !== v1 || (arity === 2 && u.value2 !== v2))
    {
        u.setter = setter;
        u.arity = arity;
        u.value1 = v1;
        if (arity === 2) u.value2 = v2;

        s.renderer.setProgram(s.program);
        callUniform(s.gl, u);
        s.pipeline.currentShader = s;
    }

    return s;
}

function deleteUniformLocations (renderer, oldUniforms, liveUniforms, stale, g)
{
    var skip = new Set();
    var u;

    if (liveUniforms)
    {
        for (u of Object.values(liveUniforms)) if (u && u.location) skip.add(u.location);
    }

    if (oldUniforms)
    {
        for (u of Object.values(oldUniforms))
        {
            if (u && u.location)
            {
                (stale || (stale = [])).push(u.location);
                u.location = null;
            }
        }
    }

    if (stale)
    {
        for (var loc of stale)
        {
            if (loc && !skip.has(loc))
            {
                skip.add(loc);
                g.run(renderer.deleteUniformLocation, renderer, loc);
            }
        }
    }
}

var WebGLShader = new Class({

    initialize:

    function WebGLShader (pipeline, name, vertexShader, fragmentShader, attributes)
    {
        var s = this;

        s.pipeline = pipeline;
        s.name = name;
        s.renderer = pipeline.renderer;
        s.gl = s.renderer.gl;
        s.fragSrc = fragmentShader;
        s.vertSrc = vertexShader;
        s.program = s.renderer.createProgram(vertexShader, fragmentShader);
        s.attributes = [];
        s.vertexComponentCount = s.vertexSize = 0;
        s.uniforms = {};
        s._destroying = false;

        try
        {
            s.createAttributes(attributes);
            s.createUniforms();
        }
        catch (err)
        {
            try { s.destroy(); } catch (_e) {}
            throw err;
        }
    },

    createAttributes (attributes)
    {
        var count = 0;
        var offset = 0;
        var result = [];

        this.vertexComponentCount = 0;

        if (attributes)
        {
            for (var element of attributes)
            {
                var size = GetFastValue(element, 'size', 1);
                var glType = GetFastValue(element, 'type', WEBGL_CONST.FLOAT);
                var typeSize = glType.size;

                result.push({
                    name: element.name,
                    size,
                    type: glType.enum,
                    normalized: Boolean(element.normalized),
                    offset,
                    enabled: false,
                    location: -1
                });

                count += (typeSize === 4) ? size : 1;
                offset += size * typeSize;
            }
        }

        this.vertexSize = offset;
        this.vertexComponentCount = count;
        this.attributes = result;
    },

    bind (setAttributes, flush)
    {
        if (flush) this.pipeline.flush();
        this.renderer.setProgram(this.program);
        if (setAttributes) this.setAttribPointers();
        return this;
    },

    rebind ()
    {
        if (!this.renderer || !this.program) return this;
        this.renderer.setProgram(this.program);
        this.setAttribPointers(true);
        return this;
    },

    setAttribPointers (reset)
    {
        var gl = this.gl;
        var renderer = this.renderer;
        var vertexSize = this.vertexSize;
        var attributes = this.attributes;
        var program = this.program;

        if (!program || !gl || !renderer || !attributes) return this;

        for (var element of attributes)
        {
            var location = element.location;
            var ptrLoc = null;

            if (reset)
            {
                if (location !== -1)
                {
                    element.location = -1;
                    element.enabled = false;
                    renderer.deleteAttribLocation(location);
                }

                var attribLocation = renderer.createAttribLocation(program, element.name);

                if (attribLocation && attribLocation.webGLAttribLocation >= 0)
                {
                    element.location = attribLocation;
                    gl.enableVertexAttribArray(ptrLoc = attribLocation.webGLAttribLocation);
                }
                else
                {
                    if (attribLocation) renderer.deleteAttribLocation(attribLocation);
                    element.enabled = false;
                    element.location = -1;
                }
            }
            else if (element.enabled)
            {
                ptrLoc = location.webGLAttribLocation;
            }
            else if (location !== -1 && location.webGLAttribLocation > -1)
            {
                gl.disableVertexAttribArray(location.webGLAttribLocation);
                renderer.deleteAttribLocation(location);
                element.location = -1;
            }

            if (ptrLoc !== null)
            {
                gl.vertexAttribPointer(ptrLoc, element.size, element.type, Boolean(element.normalized), vertexSize, element.offset);
                if (reset) element.enabled = true;
            }
        }

        return this;
    },

    createUniforms ()
    {
        var gl = this.gl;
        var renderer = this.renderer;
        var program = this.program;

        if (!program || !program.webGLProgram || !gl || !renderer) return this;

        var totalUniforms = gl.getProgramParameter(program.webGLProgram, gl.ACTIVE_UNIFORMS);
        var prevUniforms = this.uniforms;
        var uniforms = {};
        var stale = [];
        var g = slimUnsupported.createGuard();

        this.uniforms = uniforms;

        try
        {
            for (var i = 0; i < totalUniforms; i++)
            {
                var info = gl.getActiveUniform(program.webGLProgram, i);

                if (!info) continue;

                var name = info.name;
                addUniform(renderer, program, uniforms, name, stale);

                var struct = name.indexOf('[');

                if (struct > 0)
                {
                    var baseName = name.substring(0, struct);
                    if (!hasOwn(uniforms, baseName)) addUniform(renderer, program, uniforms, baseName, stale);
                }
            }
        }
        catch (err)
        {
            g.capture(err);
        }
        finally
        {
            deleteUniformLocations(renderer, prevUniforms, uniforms, stale, g);
        }

        g.rethrow();

        return this;
    },

    syncUniforms ()
    {
        var gl = this.gl;
        var uniforms = this.uniforms;

        if (!this.program || !this.renderer || !gl || !uniforms) return;

        this.renderer.setProgram(this.program);

        for (var uniform of Object.values(uniforms))
        {
            if (uniform.setter) callUniform(gl, uniform);
        }
    },

    hasUniform (name)
    {
        return Boolean(this.uniforms && hasOwn(this.uniforms, name));
    },

    resetUniform (name)
    {
        var uniforms = this.uniforms;

        if (uniforms && hasOwn(uniforms, name))
        {
            var uniform = uniforms[name];
            uniform.setter = uniform.value1 = uniform.value2 = uniform.value3 = uniform.value4 = null;
        }

        return this;
    },

    setUniform1 (setter, name, value1, skipCheck)
    {
        return setUniform(this, 1, setter, name, value1, 0, skipCheck);
    },

    setUniform2 (setter, name, value1, value2, skipCheck)
    {
        return setUniform(this, 2, setter, name, value1, value2, skipCheck);
    },

    set2f (name, x, y)
    {
        return this.gl ? this.setUniform2(this.gl.uniform2f, name, x, y) : this;
    },

    set1iv (name, arr)
    {
        return this.gl ? this.setUniform1(this.gl.uniform1iv, name, arr, true) : this;
    },

    set1i (name, x)
    {
        return this.gl ? this.setUniform1(this.gl.uniform1i, name, x) : this;
    },

    setMatrix4fv (name, transpose, matrix)
    {
        return this.gl ? this.setUniform2(this.gl.uniformMatrix4fv, name, transpose, matrix, true) : this;
    },

    createProgram (vertSrc, fragSrc)
    {
        var s = this;
        if (vertSrc === undefined) { vertSrc = s.vertSrc; }
        if (fragSrc === undefined) { fragSrc = s.fragSrc; }
        var renderer = s.renderer;
        var newProgram = renderer.createProgram(vertSrc, fragSrc);

        if (!newProgram) return s;

        var oldUniforms = s.uniforms;
        var oldProgram = s.program;
        var g = slimUnsupported.createGuard();

        s.vertSrc = vertSrc;
        s.fragSrc = fragSrc;
        s.program = newProgram;
        s.uniforms = {};

        deleteUniformLocations(renderer, oldUniforms, null, null, g);

        if (oldProgram && oldProgram !== newProgram) g.run(renderer.deleteProgram, renderer, oldProgram);
        if (s.renderer) g.run(s.createUniforms, s);
        if (s.renderer) g.run(s.rebind, s);

        g.rethrow();

        return s;
    },

    destroy ()
    {
        var s = this;
        var renderer = s.renderer;

        if (s._destroying || !renderer) return;

        s._destroying = true;

        var g = slimUnsupported.createGuard();

        try
        {
            deleteUniformLocations(renderer, s.uniforms, null, null, g);

            if (s.attributes)
            {
                for (var attr of s.attributes)
                {
                    if (attr && attr.location && attr.location !== -1)
                    {
                        g.run(renderer.deleteAttribLocation, renderer, attr.location);
                    }
                }
            }

            if (s.program) g.run(renderer.deleteProgram, renderer, s.program);
        }
        finally
        {
            s._destroying = false;
            s.uniforms = s.attributes = s.pipeline = s.renderer = s.gl = s.program = null;
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    WebGLShader.prototype,
    'Renderer.WebGL.WebGLShader',
    'setUniform3 setUniform4 setBoolean set1f set3f set4f set1fv set2fv set3fv set4fv set2iv set3iv set4iv set2i set3i set4i setMatrix2fv setMatrix3fv'
);

module.exports = WebGLShader;
