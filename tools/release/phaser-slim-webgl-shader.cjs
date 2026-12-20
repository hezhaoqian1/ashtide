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

function setUniformEntry (uniforms, key, location, stale)
{
    if (hasOwn(uniforms, key))
    {
        var existing = uniforms[key];

        if (existing && existing.location && existing.location !== location)
        {
            stale.push(existing.location);
            existing.location = null;
        }
    }

    uniforms[key] = {
        name: key,
        location: location,
        setter: null,
        value1: null,
        value2: null,
        value3: null,
        value4: null
    };
}

function deleteUniformLocations (renderer, oldUniforms, liveUniforms, stale, g)
{
    var skip = new Set();
    var k;
    var u;

    if (liveUniforms)
    {
        for (k in liveUniforms)
        {
            if (hasOwn(liveUniforms, k) && (u = liveUniforms[k]) && u.location)
            {
                skip.add(u.location);
            }
        }
    }

    if (oldUniforms)
    {
        for (k in oldUniforms)
        {
            if (hasOwn(oldUniforms, k) && (u = oldUniforms[k]) && u.location)
            {
                if (!stale) { stale = []; }

                stale.push(u.location);
                u.location = null;
            }
        }
    }

    if (stale)
    {
        for (var i = 0; i < stale.length; i++)
        {
            var loc = stale[i];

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
        this.pipeline = pipeline;
        this.name = name;
        this.renderer = pipeline.renderer;
        this.gl = this.renderer.gl;
        this.fragSrc = fragmentShader;
        this.vertSrc = vertexShader;
        this.program = this.renderer.createProgram(vertexShader, fragmentShader);
        this.attributes = [];
        this.vertexComponentCount = 0;
        this.vertexSize = 0;
        this.uniforms = {};
        this._destroying = false;

        try
        {
            this.createAttributes(attributes);
            this.createUniforms();
        }
        catch (err)
        {
            try
            {
                this.destroy();
            }
            catch (_e)
            {
                // Preserve original constructor error.
            }

            throw err;
        }
    },

    createAttributes: function (attributes)
    {
        var count = 0;
        var offset = 0;
        var result = [];

        this.vertexComponentCount = 0;

        if (attributes)
        {
            for (var i = 0; i < attributes.length; i++)
            {
                var element = attributes[i];
                var size = GetFastValue(element, 'size', 1);
                var glType = GetFastValue(element, 'type', WEBGL_CONST.FLOAT);
                var type = glType.enum;
                var typeSize = glType.size;
                var normalized = element.normalized ? true : false;

                result.push({
                    name: element.name,
                    size: size,
                    type: type,
                    normalized: normalized,
                    offset: offset,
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

    bind: function (setAttributes, flush)
    {
        if (setAttributes === undefined) { setAttributes = false; }
        if (flush === undefined) { flush = false; }

        if (flush)
        {
            this.pipeline.flush();
        }

        this.renderer.setProgram(this.program);

        if (setAttributes)
        {
            this.setAttribPointers();
        }

        return this;
    },

    rebind: function ()
    {
        if (!this.renderer || !this.program)
        {
            return this;
        }

        this.renderer.setProgram(this.program);

        this.setAttribPointers(true);

        return this;
    },

    setAttribPointers: function (reset)
    {
        if (reset === undefined) { reset = false; }

        var gl = this.gl;
        var renderer = this.renderer;
        var vertexSize = this.vertexSize;
        var attributes = this.attributes;
        var program = this.program;

        if (!program || !gl || !renderer || !attributes)
        {
            return this;
        }

        for (var i = 0; i < attributes.length; i++)
        {
            var element = attributes[i];
            var size = element.size;
            var type = element.type;
            var offset = element.offset;
            var enabled = element.enabled;
            var location = element.location;
            var normalized = element.normalized ? true : false;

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
                    gl.enableVertexAttribArray(attribLocation.webGLAttribLocation);
                    gl.vertexAttribPointer(attribLocation.webGLAttribLocation, size, type, normalized, vertexSize, offset);

                    element.enabled = true;
                }
                else
                {
                    if (attribLocation)
                    {
                        renderer.deleteAttribLocation(attribLocation);
                    }

                    element.enabled = false;
                    element.location = -1;
                }
            }
            else if (enabled)
            {
                gl.vertexAttribPointer(location.webGLAttribLocation, size, type, normalized, vertexSize, offset);
            }
            else if (location !== -1 && location.webGLAttribLocation > -1)
            {
                gl.disableVertexAttribArray(location.webGLAttribLocation);

                renderer.deleteAttribLocation(location);

                element.location = -1;
            }
        }

        return this;
    },

    createUniforms: function ()
    {
        var gl = this.gl;
        var renderer = this.renderer;
        var program = this.program;

        if (!program || !program.webGLProgram || !gl || !renderer)
        {
            return this;
        }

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

                if (!info)
                {
                    continue;
                }

                var name = info.name;
                var location = renderer.createUniformLocation(program, name);

                if (location !== null)
                {
                    setUniformEntry(uniforms, name, location, stale);
                }

                var struct = name.indexOf('[');

                if (struct > 0)
                {
                    var baseName = name.substring(0, struct);

                    if (!hasOwn(uniforms, baseName))
                    {
                        location = renderer.createUniformLocation(program, baseName);

                        if (location !== null)
                        {
                            setUniformEntry(uniforms, baseName, location, stale);
                        }
                    }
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

    syncUniforms: function ()
    {
        var gl = this.gl;
        var uniforms = this.uniforms;

        if (!this.program || !this.renderer || !gl)
        {
            return;
        }

        this.renderer.setProgram(this.program);

        for (var name in uniforms)
        {
            if (hasOwn(uniforms, name))
            {
                var uniform = uniforms[name];

                if (uniform.setter)
                {
                    if (uniform.arity === 2)
                    {
                        uniform.setter.call(gl, uniform.location.webGLUniformLocation, uniform.value1, uniform.value2);
                    }
                    else
                    {
                        uniform.setter.call(gl, uniform.location.webGLUniformLocation, uniform.value1);
                    }
                }
            }
        }
    },

    hasUniform: function (name)
    {
        return Boolean(this.uniforms && hasOwn(this.uniforms, name));
    },

    resetUniform: function (name)
    {
        var uniforms = this.uniforms;

        if (uniforms && hasOwn(uniforms, name))
        {
            var uniform = uniforms[name];

            uniform.setter = null;
            uniform.value1 = null;
            uniform.value2 = null;
            uniform.value3 = null;
            uniform.value4 = null;
        }

        return this;
    },

    setUniform1: function (setter, name, value1, skipCheck)
    {
        var uniforms = this.uniforms;

        if (!uniforms || !hasOwn(uniforms, name))
        {
            return this;
        }

        var uniform = uniforms[name];

        if (skipCheck || uniform.value1 !== value1)
        {
            uniform.setter = setter;
            uniform.arity = 1;
            uniform.value1 = value1;

            this.renderer.setProgram(this.program);

            setter.call(this.gl, uniform.location.webGLUniformLocation, value1);

            this.pipeline.currentShader = this;
        }

        return this;
    },

    setUniform2: function (setter, name, value1, value2, skipCheck)
    {
        var uniforms = this.uniforms;

        if (!uniforms || !hasOwn(uniforms, name))
        {
            return this;
        }

        var uniform = uniforms[name];

        if (skipCheck || uniform.value1 !== value1 || uniform.value2 !== value2)
        {
            uniform.setter = setter;
            uniform.arity = 2;
            uniform.value1 = value1;
            uniform.value2 = value2;

            this.renderer.setProgram(this.program);

            setter.call(this.gl, uniform.location.webGLUniformLocation, value1, value2);

            this.pipeline.currentShader = this;
        }

        return this;
    },

    set2f: function (name, x, y)
    {
        return this.gl ? this.setUniform2(this.gl.uniform2f, name, x, y) : this;
    },

    set1iv: function (name, arr)
    {
        return this.gl ? this.setUniform1(this.gl.uniform1iv, name, arr, true) : this;
    },

    set1i: function (name, x)
    {
        return this.gl ? this.setUniform1(this.gl.uniform1i, name, x) : this;
    },

    setMatrix4fv: function (name, transpose, matrix)
    {
        return this.gl ? this.setUniform2(this.gl.uniformMatrix4fv, name, transpose, matrix, true) : this;
    },

    createProgram: function (vertSrc, fragSrc)
    {
        if (vertSrc === undefined) { vertSrc = this.vertSrc; }
        if (fragSrc === undefined) { fragSrc = this.fragSrc; }

        var renderer = this.renderer;
        var newProgram = renderer.createProgram(vertSrc, fragSrc);

        if (!newProgram)
        {
            return this;
        }

        var oldUniforms = this.uniforms;
        var oldProgram = this.program;
        var g = slimUnsupported.createGuard();

        this.vertSrc = vertSrc;
        this.fragSrc = fragSrc;
        this.program = newProgram;
        this.uniforms = {};

        deleteUniformLocations(renderer, oldUniforms, null, null, g);

        if (oldProgram && oldProgram !== newProgram)
        {
            g.run(renderer.deleteProgram, renderer, oldProgram);
        }

        if (this.renderer)
        {
            g.run(this.createUniforms, this);
        }

        if (this.renderer)
        {
            g.run(this.rebind, this);
        }

        g.rethrow();

        return this;
    },

    destroy: function ()
    {
        var renderer = this.renderer;

        if (this._destroying || !renderer)
        {
            return;
        }

        this._destroying = true;

        var g = slimUnsupported.createGuard();

        try
        {
            deleteUniformLocations(renderer, this.uniforms, null, null, g);

            var attributes = this.attributes;

            if (attributes)
            {
                for (var i = 0; i < attributes.length; i++)
                {
                    if (attributes[i] && attributes[i].location && attributes[i].location !== -1)
                    {
                        g.run(renderer.deleteAttribLocation, renderer, attributes[i].location);
                    }
                }
            }

            if (this.program)
            {
                g.run(renderer.deleteProgram, renderer, this.program);
            }
        }
        finally
        {
            this._destroying = false;
            this.uniforms = this.attributes = this.pipeline = this.renderer = this.gl = this.program = null;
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
