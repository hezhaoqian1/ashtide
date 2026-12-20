/**
 * Slim Renderer.WebGL.WebGLPipeline for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/WebGLPipeline.js` (~68.4 kB source / ~11.1 kB min), this:
 * 1. Drops `RenderTarget` (eliminating `RenderTarget.js` + `WebGLFramebufferWrapper.js` from
 *    `phaser-engine` when paired with `phaser-slim-webgl-renderer.cjs`; non-false `config.renderTarget`
 *    and `bindRenderTarget()` fail loud), `DeepCopy` (replaced with tiny inline `cloneAttributes`),
 *    `flipProjectionMatrix`, `setTime`, `addTextureToBatch`, and 17 unused typed uniform delegates
 *    (keeping the 4 live uniform delegates `set1i`, `set1iv`, `set2f`, `setMatrix4fv` used by
 *    `MultiPipeline`, `MobilePipeline`, `SinglePipeline`, and `resize()`).
 * 2. Preserves 100% live WebGL batching & `src/render/fastGraphicsBatch.ts` compatibility:
 *    - `shouldFlush` preserves the exact stock signature/body matched by `STANDARD_SHOULD_FLUSH_*_RE`.
 *    - `onBatch` remains an empty function `{}` matched by `isNoopOnBatch`.
 *    - Full `vertexViewF32`, `vertexViewU32`, `vertexCapacity`, `vertexCount`, `topology`,
 *      `currentShader`, `currentBatch`, `currentUnit`, `pushBatch`, `setTexture2D`, `flush`,
 *      `batchVert`, `batchQuad`, `batchTri`, `drawFillRect`, `bind`, `rebind`, `restoreContext`,
 *      `resize`, `setProjectionMatrix`, `updateProjectionMatrix`, `setShader`, `getShaderByName`,
 *      `setShadersFromConfig`, `setVertexBuffer`, `preBatch`, `postBatch`, `unbind`, `bindTexture`,
 *      and lifecycle hooks (`onBoot`, `onResize`, `onActive`, `onBind`, `onRebind`, `onPreBatch`,
 *      `onPostBatch`, `onPreRender`, `onRender`, `onPostRender`, `onBeforeFlush`, `onAfterFlush`, `onDraw`).
 * 3. Hardens `boot()` against duplicate boot and `destroy()` against pre-boot / double destroy.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/renderer/webgl/pipelines/events/index.js');
var GetFastValue = require('phaser/src/utils/object/GetFastValue.js');
var Matrix4 = require('phaser/src/math/Matrix4.js');
var RendererEvents = require('phaser/src/renderer/events/index.js');
var Utils = require('phaser/src/renderer/webgl/Utils.js');
var WebGLShader = require('phaser/src/renderer/webgl/WebGLShader.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var PIPELINE_NAME = 'Renderer.WebGL.WebGLPipeline';
var UNDEF_KEYS = 'manager vertexData vertexBuffer activeBuffer bytes vertexViewF32 vertexViewU32 currentRenderTarget currentShader projectionMatrix';

function noop ()
{
}

function setFields (target, keys, val)
{
    for (var k of keys.split(' '))
    {
        target[k] = val;
    }
}

function releaseVertexBuffer (p, renderer)
{
    var buf = p.vertexBuffer;

    if (buf)
    {
        if (p.activeBuffer === buf)
        {
            p.activeBuffer = null;
        }

        p.vertexBuffer = p._destroyed ? null : undefined;
        renderer.deleteBuffer(buf);
    }
}

function destroyShaders (p, g)
{
    var shaders = p.shaders ? p.shaders.slice() : null;

    p.shaders = p._destroyed ? null : [];
    p.currentShader = p._destroyed ? null : undefined;

    if (shaders)
    {
        for (var i = 0; i < shaders.length; i++)
        {
            if (shaders[i])
            {
                g.run(shaders[i].destroy, shaders[i]);
            }
        }
    }
}

function rendererEvents (p)
{
    return [
        RendererEvents.RESIZE, p.resize,
        RendererEvents.PRE_RENDER, p.onPreRender,
        RendererEvents.RENDER, p.onRender,
        RendererEvents.POST_RENDER, p.onPostRender
    ];
}

function makeUniform (method, arity3)
{
    return arity3
        ? function (a, b, c, s)
        {
            if (s === undefined) { s = this.currentShader; }

            if (s) { s[method](a, b, c); }

            return this;
        }
        : function (a, b, s)
        {
            if (s === undefined) { s = this.currentShader; }

            if (s) { s[method](a, b); }

            return this;
        };
}

function cloneAttributeTree (value)
{
    if (!value || typeof value !== 'object')
    {
        return value;
    }

    if (Array.isArray(value))
    {
        return value.map(cloneAttributeTree);
    }

    var out = {};

    for (var key in value)
    {
        if (Object.hasOwn(value, key))
        {
            out[key] = cloneAttributeTree(value[key]);
        }
    }

    return out;
}

var WebGLPipeline = new Class({

    Extends: EventEmitter,

    initialize:

    function WebGLPipeline (config)
    {
        EventEmitter.call(this);

        var s = this;
        var game = config.game;
        var renderer = game.renderer;
        var gl = renderer.gl;

        s.name = GetFastValue(config, 'name', 'WebGLPipeline');
        s.game = game;
        s.renderer = renderer;
        s.gl = gl;
        s.view = game.canvas;
        s.topology = GetFastValue(config, 'topology', gl.TRIANGLES);
        s.active = true;
        s.forceZero = GetFastValue(config, 'forceZero', false);
        s.config = config;
        s.resizeUniform = GetFastValue(config, 'resizeUniform', '');
        s.renderTargets = [];
        s.shaders = [];
        s.batch = [];
        s.activeTextures = [];
        s.currentBatch = s.currentTexture = null;

        setFields(s, 'width height vertexCount vertexCapacity projectionWidth projectionHeight currentUnit', 0);
        setFields(s, 'hasBooted isPostFX isPreFX glReset _booting _destroying _destroyed', false);
        setFields(s, UNDEF_KEYS, undefined);
    },

    boot ()
    {
        var s = this;

        if (s._booting || s.hasBooted || !s.renderer || s._destroying || s._destroyed)
        {
            return;
        }

        s._booting = true;

        try
        {
            var i;
            var gl = s.gl;
            var config = s.config;
            var renderer = s.renderer;
            var targets = GetFastValue(config, 'renderTarget', false);

            if (targets === true || (typeof targets === 'number' && targets > 0) || (Array.isArray(targets) && targets.length > 0))
            {
                slimUnsupported.unsupported(PIPELINE_NAME + '.renderTarget');
            }

            var batchSize = GetFastValue(config, 'batchSize', renderer.config.batchSize);

            if (!(batchSize >= 0) || !isFinite(batchSize))
            {
                throw new RangeError('Invalid WebGLPipeline batchSize: ' + batchSize);
            }

            if (!s.isPostFX)
            {
                s.projectionMatrix = new Matrix4().identity();
            }

            var ev = rendererEvents(s);

            function rollbackBoot (orphanVbo)
            {
                var g = slimUnsupported.createGuard();

                if (orphanVbo && orphanVbo !== s.vertexBuffer)
                {
                    g.run(renderer.deleteBuffer, renderer, orphanVbo);
                }

                g.run(releaseVertexBuffer, null, s, renderer);
                destroyShaders(s, g);
                g.off(renderer, ev, s);
            }

            try
            {
                s.setShadersFromConfig(config);

                if (s._destroying || s._destroyed || !s.renderer)
                {
                    rollbackBoot();
                    return;
                }

                var shaders = s.shaders;
                var vertexSize = 0;

                for (i = 0; i < shaders.length; i++)
                {
                    if (shaders[i].vertexSize > vertexSize)
                    {
                        vertexSize = shaders[i].vertexSize;
                    }
                }

                s.vertexCapacity = batchSize * 6;

                var configVerts = GetFastValue(config, 'vertices', null);
                var byteLength = s.vertexCapacity * vertexSize;

                if (configVerts && configVerts.length * 4 > byteLength)
                {
                    byteLength = configVerts.length * 4;
                }

                var data = new ArrayBuffer(byteLength);

                s.vertexData = data;
                s.bytes = new Uint8Array(data);
                s.vertexViewF32 = new Float32Array(data);
                s.vertexViewU32 = new Uint32Array(data);

                if (configVerts && s.vertexViewF32.length >= configVerts.length)
                {
                    s.vertexViewF32.set(configVerts);
                }

                releaseVertexBuffer(s, renderer);

                var vbo = renderer.createVertexBuffer(
                    configVerts ? data : data.byteLength,
                    configVerts ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW
                );

                if (s._destroying || s._destroyed || !s.renderer)
                {
                    rollbackBoot(vbo);
                    return;
                }

                s.vertexBuffer = vbo;

                s.setVertexBuffer();

                for (i = shaders.length - 1; i >= 0; i--)
                {
                    if (s._destroying || s._destroyed || !s.renderer)
                    {
                        rollbackBoot();
                        return;
                    }

                    shaders[i].rebind();
                }

                if (s._destroying || s._destroyed || !s.renderer)
                {
                    rollbackBoot();
                    return;
                }

                for (i = 0; i < ev.length; i += 2)
                {
                    if (typeof renderer.off === 'function')
                    {
                        renderer.off(ev[i], ev[i + 1], s);
                    }

                    renderer.on(ev[i], ev[i + 1], s);

                    if (s._destroying || s._destroyed || !s.renderer)
                    {
                        rollbackBoot();
                        return;
                    }
                }
            }
            catch (err)
            {
                rollbackBoot();
                throw err;
            }

            if (s._destroying || s._destroyed || !s.renderer)
            {
                return;
            }

            s.hasBooted = true;

            s.emit(Events.BOOT, s);

            if (s._destroying || s._destroyed || !s.renderer)
            {
                return;
            }

            s.onBoot();
        }
        finally
        {
            s._booting = false;
        }
    },

    onBoot: noop,

    onResize: noop,

    setShader (shader, setAttributes, vertexBuffer)
    {
        var s = this;

        if (shader && (!s.currentShader || shader !== s.currentShader || s.renderer.currentProgram !== s.currentShader.program))
        {
            s.flush();

            if (s.setVertexBuffer(vertexBuffer) && !setAttributes)
            {
                setAttributes = true;
            }

            shader.bind(setAttributes, false);

            s.currentShader = shader;
        }

        return s;
    },

    getShaderByName (name)
    {
        var shaders = this.shaders;

        for (var i = 0; i < shaders.length; i++)
        {
            if (shaders[i].name === name)
            {
                return shaders[i];
            }
        }
    },

    setShadersFromConfig (config)
    {
        var s = this;

        if (s._destroying || s._destroyed || !s.renderer)
        {
            return s;
        }

        var i;
        var shaders = s.shaders ? s.shaders.slice() : [];
        var renderer = s.renderer;
        var g = slimUnsupported.createGuard();

        s.shaders = [];
        s.currentShader = undefined;

        try
        {
            for (i = 0; i < shaders.length; i++)
            {
                if (shaders[i])
                {
                    g.run(shaders[i].destroy, shaders[i]);
                }
            }
        }
        finally
        {
            s.shaders = s._destroyed ? null : [];
            s.currentShader = s._destroyed ? null : undefined;
        }

        g.rethrow();

        if (s._destroying || s._destroyed || !s.renderer)
        {
            return s;
        }

        var vName = 'vertShader';
        var fName = 'fragShader';
        var aName = 'attributes';
        var parseMax = Utils.parseFragmentShaderMaxTextures;
        var maxTex = renderer.maxTextures;

        var defaultVertShader = GetFastValue(config, vName, null);
        var defaultFragShader = parseMax(GetFastValue(config, fName, null), maxTex);
        var defaultAttribs = GetFastValue(config, aName, null);
        var configShaders = GetFastValue(config, 'shaders', []);
        var len = configShaders.length;
        var newShaders = [];

        function cleanupNewShaders ()
        {
            var cg = slimUnsupported.createGuard();

            for (var j = 0; j < newShaders.length; j++)
            {
                if (newShaders[j])
                {
                    cg.run(newShaders[j].destroy, newShaders[j]);
                }
            }

            newShaders.length = 0;

            return cg;
        }

        try
        {
            if (len === 0)
            {
                if (defaultVertShader && defaultFragShader)
                {
                    if (s._destroying || s._destroyed || !s.renderer)
                    {
                        return s;
                    }

                    newShaders.push(new WebGLShader(s, 'default', defaultVertShader, defaultFragShader, cloneAttributeTree(defaultAttribs)));

                    if (s._destroying || s._destroyed || !s.renderer)
                    {
                        cleanupNewShaders().rethrow();
                        return s;
                    }
                }
            }
            else
            {
                for (i = 0; i < len; i++)
                {
                    if (s._destroying || s._destroyed || !s.renderer)
                    {
                        cleanupNewShaders().rethrow();
                        return s;
                    }

                    var shaderEntry = configShaders[i];
                    var name;
                    var vertShader;
                    var fragShader;
                    var attributes;

                    if (typeof shaderEntry === 'string')
                    {
                        name = 'default';
                        vertShader = defaultVertShader;
                        fragShader = parseMax(shaderEntry, maxTex);
                        attributes = defaultAttribs;
                    }
                    else
                    {
                        name = GetFastValue(shaderEntry, 'name', 'default');
                        vertShader = GetFastValue(shaderEntry, vName, defaultVertShader);
                        fragShader = parseMax(GetFastValue(shaderEntry, fName, defaultFragShader), maxTex);
                        attributes = GetFastValue(shaderEntry, aName, defaultAttribs);
                    }

                    if (name === 'default' && fragShader)
                    {
                        var test = fragShader.split('\n')[0].trim();

                        if (test.includes('#define SHADER_NAME'))
                        {
                            name = test.slice(20);
                        }
                    }

                    if (vertShader && fragShader)
                    {
                        if (s._destroying || s._destroyed || !s.renderer)
                        {
                            cleanupNewShaders().rethrow();
                            return s;
                        }

                        newShaders.push(new WebGLShader(s, name, vertShader, fragShader, cloneAttributeTree(attributes)));

                        if (s._destroying || s._destroyed || !s.renderer)
                        {
                            cleanupNewShaders().rethrow();
                            return s;
                        }
                    }
                }
            }
        }
        catch (err)
        {
            cleanupNewShaders();
            throw err;
        }

        if (s._destroying || s._destroyed || !s.renderer)
        {
            cleanupNewShaders().rethrow();
            return s;
        }

        s.shaders = newShaders;
        s.currentShader = s.shaders[0];

        if (!s.currentShader)
        {
            console.warn('Pipeline: ' + s.name + ' - Invalid shader config');
        }

        return s;
    },

    createBatch (texture)
    {
        var s = this;

        s.currentBatch = {
            start: s.vertexCount,
            count: 0,
            texture: [ texture ],
            unit: 0,
            maxUnit: 0
        };

        s.currentUnit = 0;
        s.currentTexture = texture;

        s.batch.push(s.currentBatch);

        return 0;
    },

    pushBatch (texture)
    {
        var s = this;

        if (!s.currentBatch || (s.forceZero && texture !== s.currentTexture))
        {
            return s.createBatch(texture);
        }

        if (texture === s.currentTexture)
        {
            return s.currentUnit;
        }

        var current = s.currentBatch;
        var idx = current.texture.indexOf(texture);

        if (idx === -1)
        {
            if (current.texture.length === s.renderer.maxTextures)
            {
                return s.createBatch(texture);
            }

            idx = ++current.unit;
            current.maxUnit++;
            current.texture.push(texture);
        }

        s.currentUnit = idx;
        s.currentTexture = texture;

        return idx;
    },

    setGameObject (gameObject, frame)
    {
        if (frame === undefined) { frame = gameObject.frame; }

        return this.pushBatch(frame.source.glTexture);
    },

    shouldFlush: function (amount)
    {
        if (amount === undefined) { amount = 0; }

        return (this.vertexCount + amount > this.vertexCapacity);
    },

    vertexAvailable ()
    {
        return this.vertexCapacity - this.vertexCount;
    },

    resize (width, height)
    {
        var s = this;

        if (s._destroyed)
        {
            return s;
        }

        if (width !== s.width || height !== s.height)
        {
            s.flush();
        }

        s.width = width;
        s.height = height;

        s.setProjectionMatrix(width, height);

        if (s.resizeUniform)
        {
            s.set2f(s.resizeUniform, width, height);
        }

        s.emit(Events.RESIZE, width, height, s);

        s.onResize(width, height);

        return s;
    },

    setProjectionMatrix (width, height)
    {
        var s = this;
        var projectionMatrix = s.projectionMatrix;

        if (!projectionMatrix)
        {
            return s;
        }

        s.projectionWidth = width;
        s.projectionHeight = height;

        projectionMatrix.ortho(0, width, height, 0, -1000, 1000);

        var shaders = s.shaders;
        var name = 'uProjectionMatrix';

        for (var i = 0; i < shaders.length; i++)
        {
            var shader = shaders[i];

            if (shader.hasUniform(name))
            {
                shader.resetUniform(name);
                shader.setMatrix4fv(name, false, projectionMatrix.val);
            }
        }

        return s;
    },

    updateProjectionMatrix ()
    {
        var s = this;

        if (s.projectionMatrix)
        {
            var r = s.renderer;
            var w = r.projectionWidth;
            var h = r.projectionHeight;

            if (s.projectionWidth !== w || s.projectionHeight !== h)
            {
                s.setProjectionMatrix(w, h);
            }
        }
    },

    bind (currentShader)
    {
        var s = this;

        if (currentShader === undefined) { currentShader = s.currentShader; }

        if (s.glReset)
        {
            return s.rebind(currentShader);
        }

        if (!currentShader)
        {
            return s;
        }

        var gl = s.gl;
        var vb = s.vertexBuffer;

        if (vb)
        {
            if (gl.getParameter(gl.ARRAY_BUFFER_BINDING) !== vb.webGLBuffer)
            {
                gl.bindBuffer(gl.ARRAY_BUFFER, vb.webGLBuffer);
            }

            s.activeBuffer = vb;
        }

        currentShader.bind(!!vb || currentShader !== s.currentShader);

        s.currentShader = currentShader;
        s.activeTextures.length = 0;

        s.emit(Events.BIND, s, currentShader);

        s.onActive(currentShader);

        return s;
    },

    rebind (currentShader)
    {
        var s = this;

        s.activeBuffer = null;

        s.setVertexBuffer();

        var shaders = s.shaders;

        for (var i = shaders.length - 1; i >= 0; i--)
        {
            var shader = shaders[i].rebind();

            if (!currentShader || shader === currentShader)
            {
                s.currentShader = shader;
            }
        }

        var cur = s.currentShader;

        if (cur && shaders.length > 0 && cur !== shaders[0])
        {
            cur.rebind();
        }

        s.activeTextures.length = 0;

        s.emit(Events.REBIND, cur);

        s.onActive(cur);

        s.onRebind();

        s.glReset = false;

        return s;
    },

    restoreContext ()
    {
        var s = this;
        var shaders = s.shaders;
        var hasVertexBuffer = !!s.vertexBuffer;

        s.vertexCount = s.currentUnit = s.activeTextures.length = s.batch.length = 0;
        s.activeBuffer = s.currentBatch = s.currentTexture = null;

        if (hasVertexBuffer)
        {
            s.setVertexBuffer();
        }

        for (var i = 0; i < shaders.length; i++)
        {
            var shader = shaders[i];

            shader.syncUniforms();

            if (hasVertexBuffer)
            {
                shader.rebind();
            }
        }
    },

    setVertexBuffer (buffer)
    {
        var s = this;

        if (buffer === undefined) { buffer = s.vertexBuffer; }

        if (buffer && buffer !== s.activeBuffer)
        {
            var gl = s.gl;

            gl.bindBuffer(gl.ARRAY_BUFFER, buffer.webGLBuffer);

            s.activeBuffer = buffer;

            return true;
        }

        return false;
    },

    preBatch (gameObject)
    {
        this.onPreBatch(gameObject);

        return this;
    },

    postBatch (gameObject)
    {
        this.onDraw(this.currentRenderTarget);
        this.onPostBatch(gameObject);

        return this;
    },

    onDraw: noop,

    unbind ()
    {
        this.activeBuffer = null;
    },

    flush (isPostFlush)
    {
        if (isPostFlush === undefined) { isPostFlush = false; }

        if (this.vertexCount > 0 && !this._destroyed && this.currentShader && this.gl)
        {
            this.emit(Events.BEFORE_FLUSH, this, isPostFlush);

            this.onBeforeFlush(isPostFlush);

            var gl = this.gl;
            var vertexCount = this.vertexCount;
            var vertexSize = this.currentShader.vertexSize;
            var topology = this.topology;

            if (this.active)
            {
                this.setVertexBuffer();

                if (vertexCount === this.vertexCapacity)
                {
                    gl.bufferData(gl.ARRAY_BUFFER, this.vertexData, gl.DYNAMIC_DRAW);
                }
                else
                {
                    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.bytes.subarray(0, vertexCount * vertexSize));
                }

                var i;
                var entry;
                var texture;
                var batch = this.batch;
                var activeTextures = this.activeTextures;

                if (this.forceZero)
                {
                    var unitZeroActive = false;

                    for (i = 0; i < batch.length; i++)
                    {
                        entry = batch[i];
                        texture = entry.texture[0];

                        if (activeTextures[0] !== texture)
                        {
                            if (!unitZeroActive)
                            {
                                gl.activeTexture(gl.TEXTURE0);
                                unitZeroActive = true;
                            }

                            gl.bindTexture(gl.TEXTURE_2D, texture.webGLTexture);

                            activeTextures[0] = texture;
                        }

                        gl.drawArrays(topology, entry.start, entry.count);
                    }
                }
                else
                {
                    for (i = 0; i < batch.length; i++)
                    {
                        entry = batch[i];

                        for (var t = 0; t <= entry.maxUnit; t++)
                        {
                            texture = entry.texture[t];

                            if (activeTextures[t] !== texture)
                            {
                                gl.activeTexture(gl.TEXTURE0 + t);
                                gl.bindTexture(gl.TEXTURE_2D, texture.webGLTexture);

                                activeTextures[t] = texture;
                            }
                        }

                        gl.drawArrays(topology, entry.start, entry.count);
                    }
                }
            }

            this.vertexCount = 0;
            this.batch.length = 0;
            this.currentBatch = null;
            this.currentTexture = null;
            this.currentUnit = 0;

            this.emit(Events.AFTER_FLUSH, this, isPostFlush);

            this.onAfterFlush(isPostFlush);
        }

        return this;
    },

    onActive: noop,

    onBind: noop,

    onRebind: noop,

    onBatch: function ()
    {
    },

    onPreBatch: noop,

    onPostBatch: noop,

    onPreRender: noop,

    onRender: noop,

    onPostRender: noop,

    onBeforeFlush: noop,

    onAfterFlush: noop,

    batchVert (x, y, u, v, unit, tintEffect, tint)
    {
        var vertexViewF32 = this.vertexViewF32;
        var vertexViewU32 = this.vertexViewU32;
        var vertexOffset = (this.vertexCount * this.currentShader.vertexComponentCount) - 1;

        vertexViewF32[++vertexOffset] = x;
        vertexViewF32[++vertexOffset] = y;
        vertexViewF32[++vertexOffset] = u;
        vertexViewF32[++vertexOffset] = v;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tint;

        this.vertexCount++;

        this.currentBatch.count = (this.vertexCount - this.currentBatch.start);
    },

    batchQuad (gameObject, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1, tintTL, tintTR, tintBL, tintBR, tintEffect, texture, unit)
    {
        if (unit === undefined) { unit = this.currentUnit; }

        var hasFlushed = false;

        if (this.shouldFlush(6))
        {
            this.flush();

            hasFlushed = true;
        }

        if (!this.currentBatch)
        {
            unit = this.setTexture2D(texture);
        }

        var vertexViewF32 = this.vertexViewF32;
        var vertexViewU32 = this.vertexViewU32;
        var vertexOffset = (this.vertexCount * this.currentShader.vertexComponentCount) - 1;

        vertexViewF32[++vertexOffset] = x0;
        vertexViewF32[++vertexOffset] = y0;
        vertexViewF32[++vertexOffset] = u0;
        vertexViewF32[++vertexOffset] = v0;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintTL;

        vertexViewF32[++vertexOffset] = x1;
        vertexViewF32[++vertexOffset] = y1;
        vertexViewF32[++vertexOffset] = u0;
        vertexViewF32[++vertexOffset] = v1;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintBL;

        vertexViewF32[++vertexOffset] = x2;
        vertexViewF32[++vertexOffset] = y2;
        vertexViewF32[++vertexOffset] = u1;
        vertexViewF32[++vertexOffset] = v1;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintBR;

        vertexViewF32[++vertexOffset] = x0;
        vertexViewF32[++vertexOffset] = y0;
        vertexViewF32[++vertexOffset] = u0;
        vertexViewF32[++vertexOffset] = v0;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintTL;

        vertexViewF32[++vertexOffset] = x2;
        vertexViewF32[++vertexOffset] = y2;
        vertexViewF32[++vertexOffset] = u1;
        vertexViewF32[++vertexOffset] = v1;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintBR;

        vertexViewF32[++vertexOffset] = x3;
        vertexViewF32[++vertexOffset] = y3;
        vertexViewF32[++vertexOffset] = u1;
        vertexViewF32[++vertexOffset] = v0;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintTR;

        this.vertexCount += 6;

        this.currentBatch.count = (this.vertexCount - this.currentBatch.start);

        this.onBatch(gameObject);

        return hasFlushed;
    },

    batchTri (gameObject, x0, y0, x1, y1, x2, y2, u0, v0, u1, v1, tintTL, tintTR, tintBL, tintEffect, texture, unit)
    {
        if (unit === undefined) { unit = this.currentUnit; }

        var hasFlushed = false;

        if (this.shouldFlush(3))
        {
            this.flush();

            hasFlushed = true;
        }

        if (!this.currentBatch)
        {
            unit = this.setTexture2D(texture);
        }

        var vertexViewF32 = this.vertexViewF32;
        var vertexViewU32 = this.vertexViewU32;
        var vertexOffset = (this.vertexCount * this.currentShader.vertexComponentCount) - 1;

        vertexViewF32[++vertexOffset] = x0;
        vertexViewF32[++vertexOffset] = y0;
        vertexViewF32[++vertexOffset] = u0;
        vertexViewF32[++vertexOffset] = v0;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintTL;

        vertexViewF32[++vertexOffset] = x1;
        vertexViewF32[++vertexOffset] = y1;
        vertexViewF32[++vertexOffset] = u0;
        vertexViewF32[++vertexOffset] = v1;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintTR;

        vertexViewF32[++vertexOffset] = x2;
        vertexViewF32[++vertexOffset] = y2;
        vertexViewF32[++vertexOffset] = u1;
        vertexViewF32[++vertexOffset] = v1;
        vertexViewF32[++vertexOffset] = unit;
        vertexViewF32[++vertexOffset] = tintEffect;
        vertexViewU32[++vertexOffset] = tintBL;

        this.vertexCount += 3;

        this.currentBatch.count = (this.vertexCount - this.currentBatch.start);

        this.onBatch(gameObject);

        return hasFlushed;
    },

    drawFillRect (x, y, width, height, color, alpha, texture, flipUV)
    {
        var s = this;
        var fl = Math.floor;

        if (texture === undefined) { texture = s.renderer.whiteTexture; }
        if (flipUV === undefined) { flipUV = true; }

        x = fl(x);
        y = fl(y);

        var xw = fl(x + width);
        var yh = fl(y + height);
        var unit = s.setTexture2D(texture);
        var tint = Utils.getTintAppendFloatAlphaAndSwap(color, alpha);

        s.batchQuad(null, x, y, x, yh, xw, yh, xw, y, 0, flipUV ? 1 : 0, 1, flipUV ? 0 : 1, tint, tint, tint, tint, 0, texture, unit);
    },

    setTexture2D (texture)
    {
        if (texture === undefined) { texture = this.renderer.whiteTexture; }

        return this.pushBatch(texture);
    },

    bindTexture (texture, unit)
    {
        if (unit === undefined) { unit = 0; }

        var gl = this.gl;

        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture.webGLTexture);

        if (this.activeTextures)
        {
            this.activeTextures[unit] = texture;
        }

        return this;
    },

    set2f: makeUniform('set2f', 1),

    set1iv: makeUniform('set1iv'),

    set1i: makeUniform('set1i'),

    setMatrix4fv: makeUniform('setMatrix4fv', 1),

    destroy ()
    {
        var s = this;
        var renderer = s.renderer;

        if (s._destroying || s._destroyed || !renderer)
        {
            return s;
        }

        s._destroying = true;

        var g = slimUnsupported.createGuard();

        try
        {
            g.run(s.emit, s, Events.DESTROY, s);

            var shaders = s.shaders ? s.shaders.slice() : null;

            if (shaders)
            {
                for (var i = 0; i < shaders.length; i++)
                {
                    if (shaders[i])
                    {
                        g.run(shaders[i].destroy, shaders[i]);
                    }
                }
            }

            if (s.vertexBuffer)
            {
                g.run(renderer.deleteBuffer, renderer, s.vertexBuffer);
            }

            g.off(renderer, rendererEvents(s), s);

            g.run(s.removeAllListeners, s);
        }
        finally
        {
            s._destroyed = true;
            s._destroying = s._booting = s.hasBooted = false;
            s.vertexCount = s.vertexCapacity = s.currentUnit = 0;
            setFields(s, UNDEF_KEYS, null);
            setFields(s, 'game renderer gl view shaders renderTargets activeTextures batch currentBatch currentTexture config', null);
        }

        g.rethrow();

        return s;
    }

});

slimUnsupported.attachPruned(
    WebGLPipeline.prototype,
    PIPELINE_NAME,
    'addTextureToBatch flipProjectionMatrix bindRenderTarget setTime setBoolean set1f set3f set4f set1fv set2fv set3fv set4fv set2iv set3iv set4iv set2i set3i set4i setMatrix2fv setMatrix3fv'
);

module.exports = WebGLPipeline;
