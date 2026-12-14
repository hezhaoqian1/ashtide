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

function cloneAttributeTree (value)
{
    if (!value || typeof value !== 'object')
    {
        return value;
    }

    if (Array.isArray(value))
    {
        var arr = [];

        for (var i = 0; i < value.length; i++)
        {
            arr[i] = cloneAttributeTree(value[i]);
        }

        return arr;
    }

    var out = {};

    for (var key in value)
    {
        if (Object.prototype.hasOwnProperty.call(value, key))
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

        var game = config.game;
        var renderer = game.renderer;
        var gl = renderer.gl;

        this.name = GetFastValue(config, 'name', 'WebGLPipeline');
        this.game = game;
        this.renderer = renderer;
        this.manager = undefined;
        this.gl = gl;
        this.view = game.canvas;
        this.width = 0;
        this.height = 0;

        this.vertexCount = 0;
        this.vertexCapacity = 0;
        this.vertexData = undefined;
        this.vertexBuffer = undefined;
        this.activeBuffer = undefined;
        this.topology = GetFastValue(config, 'topology', gl.TRIANGLES);
        this.bytes = undefined;
        this.vertexViewF32 = undefined;
        this.vertexViewU32 = undefined;

        this.active = true;
        this.forceZero = GetFastValue(config, 'forceZero', false);
        this.hasBooted = false;
        this.isPostFX = false;
        this.isPreFX = false;

        this.renderTargets = [];
        this.currentRenderTarget = undefined;

        this.shaders = [];
        this.currentShader = undefined;

        this.projectionMatrix = undefined;
        this.projectionWidth = 0;
        this.projectionHeight = 0;

        this.config = config;
        this.glReset = false;

        this.batch = [];
        this.currentBatch = null;
        this.currentTexture = null;
        this.currentUnit = 0;
        this.activeTextures = [];

        this.resizeUniform = GetFastValue(config, 'resizeUniform', '');
        this._destroying = false;
        this._destroyed = false;
    },

    boot: function ()
    {
        if (this.hasBooted || !this.renderer || this._destroying || this._destroyed)
        {
            return;
        }

        var i;
        var gl = this.gl;
        var config = this.config;
        var renderer = this.renderer;

        var targets = GetFastValue(config, 'renderTarget', false);

        if (targets === true || (typeof targets === 'number' && targets > 0) || (Array.isArray(targets) && targets.length > 0))
        {
            slimUnsupported.unsupported('Renderer.WebGL.WebGLPipeline.renderTarget');
        }

        var batchSize = GetFastValue(config, 'batchSize', renderer.config.batchSize);

        if (!(batchSize >= 0) || !isFinite(batchSize))
        {
            throw new RangeError('Invalid WebGLPipeline batchSize: ' + batchSize);
        }

        if (!this.isPostFX)
        {
            this.projectionMatrix = new Matrix4().identity();
        }

        this.setShadersFromConfig(config);

        var shaders = this.shaders;
        var vertexSize = 0;

        for (i = 0; i < shaders.length; i++)
        {
            if (shaders[i].vertexSize > vertexSize)
            {
                vertexSize = shaders[i].vertexSize;
            }
        }

        this.vertexCapacity = batchSize * 6;

        var configVerts = GetFastValue(config, 'vertices', null);
        var byteLength = this.vertexCapacity * vertexSize;

        if (configVerts)
        {
            var minVertBytes = configVerts.length ? configVerts.length * 4 : 0;

            if (minVertBytes > byteLength)
            {
                byteLength = minVertBytes;
            }
        }

        var data = new ArrayBuffer(byteLength);

        this.vertexData = data;
        this.bytes = new Uint8Array(data);
        this.vertexViewF32 = new Float32Array(data);
        this.vertexViewU32 = new Uint32Array(data);

        if (configVerts)
        {
            if (this.vertexViewF32.length >= configVerts.length)
            {
                this.vertexViewF32.set(configVerts);
            }

            this.vertexBuffer = renderer.createVertexBuffer(data, gl.STATIC_DRAW);
        }
        else
        {
            this.vertexBuffer = renderer.createVertexBuffer(data.byteLength, gl.DYNAMIC_DRAW);
        }

        this.setVertexBuffer();

        for (i = shaders.length - 1; i >= 0; i--)
        {
            shaders[i].rebind();
        }

        this.hasBooted = true;

        renderer.on(RendererEvents.RESIZE, this.resize, this);
        renderer.on(RendererEvents.PRE_RENDER, this.onPreRender, this);
        renderer.on(RendererEvents.RENDER, this.onRender, this);
        renderer.on(RendererEvents.POST_RENDER, this.onPostRender, this);

        this.emit(Events.BOOT, this);

        this.onBoot();
    },

    onBoot: function ()
    {
    },

    onResize: function ()
    {
    },

    setShader: function (shader, setAttributes, vertexBuffer)
    {
        if (!shader)
        {
            return this;
        }

        var renderer = this.renderer;

        if (!this.currentShader || shader !== this.currentShader || renderer.currentProgram !== this.currentShader.program)
        {
            this.flush();

            var wasBound = this.setVertexBuffer(vertexBuffer);

            if (wasBound && !setAttributes)
            {
                setAttributes = true;
            }

            shader.bind(setAttributes, false);

            this.currentShader = shader;
        }

        return this;
    },

    getShaderByName: function (name)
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

    setShadersFromConfig: function (config)
    {
        var i;
        var shaders = this.shaders ? this.shaders.slice() : [];
        var renderer = this.renderer;
        var g = slimUnsupported.createGuard();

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
            this.shaders = [];
            this.currentShader = undefined;
        }

        g.rethrow();

        var vName = 'vertShader';
        var fName = 'fragShader';
        var aName = 'attributes';

        var defaultVertShader = GetFastValue(config, vName, null);
        var defaultFragShader = Utils.parseFragmentShaderMaxTextures(GetFastValue(config, fName, null), renderer.maxTextures);
        var defaultAttribs = GetFastValue(config, aName, null);
        var configShaders = GetFastValue(config, 'shaders', []);
        var len = configShaders.length;

        if (len === 0)
        {
            if (defaultVertShader && defaultFragShader)
            {
                this.shaders = [ new WebGLShader(this, 'default', defaultVertShader, defaultFragShader, cloneAttributeTree(defaultAttribs)) ];
            }
        }
        else
        {
            var newShaders = [];

            try
            {
                for (i = 0; i < len; i++)
                {
                    var shaderEntry = configShaders[i];
                    var name;
                    var vertShader;
                    var fragShader;
                    var attributes;

                    if (typeof shaderEntry === 'string')
                    {
                        name = 'default';
                        vertShader = defaultVertShader;
                        fragShader = Utils.parseFragmentShaderMaxTextures(shaderEntry, renderer.maxTextures);
                        attributes = defaultAttribs;
                    }
                    else
                    {
                        name = GetFastValue(shaderEntry, 'name', 'default');
                        vertShader = GetFastValue(shaderEntry, vName, defaultVertShader);
                        fragShader = Utils.parseFragmentShaderMaxTextures(GetFastValue(shaderEntry, fName, defaultFragShader), renderer.maxTextures);
                        attributes = GetFastValue(shaderEntry, aName, defaultAttribs);
                    }

                    if (name === 'default' && fragShader)
                    {
                        var lines = fragShader.split('\n');
                        var test = lines[0].trim();

                        if (test.indexOf('#define SHADER_NAME') > -1)
                        {
                            name = test.substring(20);
                        }
                    }

                    if (vertShader && fragShader)
                    {
                        newShaders.push(new WebGLShader(this, name, vertShader, fragShader, cloneAttributeTree(attributes)));
                    }
                }
            }
            catch (err)
            {
                for (var j = 0; j < newShaders.length; j++)
                {
                    try
                    {
                        newShaders[j].destroy();
                    }
                    catch (_cleanupErr)
                    {
                        // Preserve original shader creation error.
                    }
                }

                throw err;
            }

            this.shaders = newShaders;
        }

        if (this.shaders.length === 0)
        {
            this.currentShader = undefined;
            console.warn('Pipeline: ' + this.name + ' - Invalid shader config');
        }
        else
        {
            this.currentShader = this.shaders[0];
        }

        return this;
    },

    createBatch: function (texture)
    {
        this.currentBatch = {
            start: this.vertexCount,
            count: 0,
            texture: [ texture ],
            unit: 0,
            maxUnit: 0
        };

        this.currentUnit = 0;
        this.currentTexture = texture;

        this.batch.push(this.currentBatch);

        return 0;
    },

    pushBatch: function (texture)
    {
        if (!this.currentBatch || (this.forceZero && texture !== this.currentTexture))
        {
            return this.createBatch(texture);
        }

        if (texture === this.currentTexture)
        {
            return this.currentUnit;
        }

        var current = this.currentBatch;
        var idx = current.texture.indexOf(texture);

        if (idx === -1)
        {
            if (current.texture.length === this.renderer.maxTextures)
            {
                return this.createBatch(texture);
            }

            current.unit++;
            current.maxUnit++;
            current.texture.push(texture);

            this.currentUnit = current.unit;
            this.currentTexture = texture;

            return current.unit;
        }

        this.currentUnit = idx;
        this.currentTexture = texture;

        return idx;
    },

    setGameObject: function (gameObject, frame)
    {
        if (frame === undefined) { frame = gameObject.frame; }

        return this.pushBatch(frame.source.glTexture);
    },

    shouldFlush: function (amount)
    {
        if (amount === undefined) { amount = 0; }

        return (this.vertexCount + amount > this.vertexCapacity);
    },

    vertexAvailable: function ()
    {
        return this.vertexCapacity - this.vertexCount;
    },

    resize: function (width, height)
    {
        if (width !== this.width || height !== this.height)
        {
            this.flush();
        }

        this.width = width;
        this.height = height;

        this.setProjectionMatrix(width, height);

        if (this.resizeUniform)
        {
            this.set2f(this.resizeUniform, width, height);
        }

        this.emit(Events.RESIZE, width, height, this);

        this.onResize(width, height);

        return this;
    },

    setProjectionMatrix: function (width, height)
    {
        var projectionMatrix = this.projectionMatrix;

        if (!projectionMatrix)
        {
            return this;
        }

        this.projectionWidth = width;
        this.projectionHeight = height;

        projectionMatrix.ortho(0, width, height, 0, -1000, 1000);

        var shaders = this.shaders;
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

        return this;
    },

    updateProjectionMatrix: function ()
    {
        if (this.projectionMatrix)
        {
            var globalWidth = this.renderer.projectionWidth;
            var globalHeight = this.renderer.projectionHeight;

            if (this.projectionWidth !== globalWidth || this.projectionHeight !== globalHeight)
            {
                this.setProjectionMatrix(globalWidth, globalHeight);
            }
        }
    },

    bind: function (currentShader)
    {
        if (currentShader === undefined) { currentShader = this.currentShader; }

        if (this.glReset)
        {
            return this.rebind(currentShader);
        }

        if (!currentShader)
        {
            return this;
        }

        var gl = this.gl;
        var hasBuffer = Boolean(this.vertexBuffer);

        if (hasBuffer)
        {
            if (gl.getParameter(gl.ARRAY_BUFFER_BINDING) !== this.vertexBuffer.webGLBuffer)
            {
                gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer.webGLBuffer);
            }

            this.activeBuffer = this.vertexBuffer;
        }

        currentShader.bind(hasBuffer || currentShader !== this.currentShader);

        this.currentShader = currentShader;
        this.activeTextures.length = 0;

        this.emit(Events.BIND, this, currentShader);

        this.onActive(currentShader);

        return this;
    },

    rebind: function (currentShader)
    {
        this.activeBuffer = null;

        this.setVertexBuffer();

        var shaders = this.shaders;

        for (var i = shaders.length - 1; i >= 0; i--)
        {
            var shader = shaders[i].rebind();

            if (!currentShader || shader === currentShader)
            {
                this.currentShader = shader;
            }
        }

        if (this.currentShader && shaders.length > 0 && this.currentShader !== shaders[0])
        {
            this.currentShader.rebind();
        }

        this.activeTextures.length = 0;

        this.emit(Events.REBIND, this.currentShader);

        this.onActive(this.currentShader);

        this.onRebind();

        this.glReset = false;

        return this;
    },

    restoreContext: function ()
    {
        var shaders = this.shaders;
        var hasVertexBuffer = !!this.vertexBuffer;

        this.vertexCount = 0;
        this.activeBuffer = null;
        this.activeTextures.length = 0;
        this.batch.length = 0;
        this.currentBatch = null;
        this.currentTexture = null;
        this.currentUnit = 0;

        if (hasVertexBuffer)
        {
            this.setVertexBuffer();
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

    setVertexBuffer: function (buffer)
    {
        if (buffer === undefined) { buffer = this.vertexBuffer; }

        if (!buffer)
        {
            return false;
        }

        if (buffer !== this.activeBuffer)
        {
            var gl = this.gl;

            gl.bindBuffer(gl.ARRAY_BUFFER, buffer.webGLBuffer);

            this.activeBuffer = buffer;

            return true;
        }

        return false;
    },

    preBatch: function (gameObject)
    {
        this.onPreBatch(gameObject);

        return this;
    },

    postBatch: function (gameObject)
    {
        this.onDraw(this.currentRenderTarget);
        this.onPostBatch(gameObject);

        return this;
    },

    onDraw: function ()
    {
    },

    unbind: function ()
    {
        this.activeBuffer = null;
    },

    flush: function (isPostFlush)
    {
        if (isPostFlush === undefined) { isPostFlush = false; }

        if (this.vertexCount > 0)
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
                    gl.activeTexture(gl.TEXTURE0);

                    for (i = 0; i < batch.length; i++)
                    {
                        entry = batch[i];
                        texture = entry.texture[0];

                        if (activeTextures[0] !== texture)
                        {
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

    onActive: function ()
    {
    },

    onBind: function ()
    {
    },

    onRebind: function ()
    {
    },

    onBatch: function ()
    {
    },

    onPreBatch: function ()
    {
    },

    onPostBatch: function ()
    {
    },

    onPreRender: function ()
    {
    },

    onRender: function ()
    {
    },

    onPostRender: function ()
    {
    },

    onBeforeFlush: function ()
    {
    },

    onAfterFlush: function ()
    {
    },

    batchVert: function (x, y, u, v, unit, tintEffect, tint)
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

    batchQuad: function (gameObject, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1, tintTL, tintTR, tintBL, tintBR, tintEffect, texture, unit)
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

    batchTri: function (gameObject, x0, y0, x1, y1, x2, y2, u0, v0, u1, v1, tintTL, tintTR, tintBL, tintEffect, texture, unit)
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

    drawFillRect: function (x, y, width, height, color, alpha, texture, flipUV)
    {
        if (texture === undefined) { texture = this.renderer.whiteTexture; }
        if (flipUV === undefined) { flipUV = true; }

        x = Math.floor(x);
        y = Math.floor(y);

        var xw = Math.floor(x + width);
        var yh = Math.floor(y + height);
        var unit = this.setTexture2D(texture);
        var tint = Utils.getTintAppendFloatAlphaAndSwap(color, alpha);
        var u0 = 0;
        var v0 = 0;
        var u1 = 1;
        var v1 = 1;

        if (flipUV)
        {
            v0 = 1;
            v1 = 0;
        }

        this.batchQuad(null, x, y, x, yh, xw, yh, xw, y, u0, v0, u1, v1, tint, tint, tint, tint, 0, texture, unit);
    },

    setTexture2D: function (texture)
    {
        if (texture === undefined) { texture = this.renderer.whiteTexture; }

        return this.pushBatch(texture);
    },

    bindTexture: function (texture, unit)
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

    set2f: function (name, x, y, shader)
    {
        if (shader === undefined) { shader = this.currentShader; }

        if (shader)
        {
            shader.set2f(name, x, y);
        }

        return this;
    },

    set1iv: function (name, arr, shader)
    {
        if (shader === undefined) { shader = this.currentShader; }

        if (shader)
        {
            shader.set1iv(name, arr);
        }

        return this;
    },

    set1i: function (name, x, shader)
    {
        if (shader === undefined) { shader = this.currentShader; }

        if (shader)
        {
            shader.set1i(name, x);
        }

        return this;
    },

    setMatrix4fv: function (name, transpose, matrix, shader)
    {
        if (shader === undefined) { shader = this.currentShader; }

        if (shader)
        {
            shader.setMatrix4fv(name, transpose, matrix);
        }

        return this;
    },

    destroy: function ()
    {
        var renderer = this.renderer;

        if (this._destroying || this._destroyed || !renderer)
        {
            return this;
        }

        this._destroying = true;

        var g = slimUnsupported.createGuard();

        try
        {
            g.run(this.emit, this, Events.DESTROY, this);

            var shaders = this.shaders ? this.shaders.slice() : null;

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

            if (this.vertexBuffer)
            {
                g.run(renderer.deleteBuffer, renderer, this.vertexBuffer);
            }

            g.off(renderer, [
                RendererEvents.RESIZE, this.resize,
                RendererEvents.PRE_RENDER, this.onPreRender,
                RendererEvents.RENDER, this.onRender,
                RendererEvents.POST_RENDER, this.onPostRender
            ], this);

            g.run(this.removeAllListeners, this);
        }
        finally
        {
            this._destroyed = true;
            this._destroying = false;
            this.hasBooted = false;
            this.game = this.renderer = this.manager = this.gl = this.view =
                this.shaders = this.renderTargets = this.bytes =
                this.vertexViewF32 = this.vertexViewU32 = this.vertexData =
                this.vertexBuffer = this.activeBuffer = this.currentShader =
                this.currentRenderTarget = this.activeTextures = this.batch =
                this.currentBatch = this.currentTexture = this.projectionMatrix =
                this.config = null;
        }

        g.rethrow();

        return this;
    }

});

slimUnsupported.attachPruned(
    WebGLPipeline.prototype,
    'Renderer.WebGL.WebGLPipeline',
    'addTextureToBatch flipProjectionMatrix bindRenderTarget setTime setBoolean set1f set3f set4f set1fv set2fv set3fv set4fv set2iv set3iv set4iv set2i set3i set4i setMatrix2fv setMatrix3fv'
);

module.exports = WebGLPipeline;
