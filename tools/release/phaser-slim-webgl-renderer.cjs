/**
 * Slim Renderer.WebGL.WebGLRenderer for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/WebGLRenderer.js` (~93.8 kB source / ~16.5 kB min), this:
 * 1. Eliminates all 3 idle full-screen offscreen GPU `RenderTarget` FBOs allocated at WebGL boot
 *    (`renderTarget`, `maskTarget`, `maskSource`), saving ~25+ MB VRAM on 2x DPR devices and
 *    dropping `RenderTarget.js` + `WebGLFramebufferWrapper.js` from `phaser-engine` when paired
 *    with `phaser-slim-webgl-pipeline.cjs`.
 * 2. Drops 30 boot-time / context-restore compressed-texture `gl.getExtension(...)` probes
 *    (`getCompressedTextures`), `WebGLSnapshot` (`phaser-slim-snapshot-stub.cjs`), Spector debug
 *    hooks, framebuffer stack/capture APIs, bitmap/stencil mask pipelines, video texture
 *    upload paths, custom blend-mode mutation APIs, and unused `glFuncMap` / `glFormats` tables.
 *    All pruned entrypoints fail loud with a clear diagnostic pointing to `ASHTIDE_PHASER_MODE=full`.
 * 3. Preserves 100% live WebGL1/2 rendering parity (`init`, `boot`, `setExtensions`,
 *    `setContextHandlers`, `dispatchContextLost`, `dispatchContextRestored` + `Events.LOSE_WEBGL` /
 *    `Events.RESTORE_WEBGL`, `createTemporaryTextures`, `onResize`, `resize`, `setProjectionMatrix`,
 *    `resetProjectionMatrix`, `flush`, scissor stack, `hasActiveStencilMask`, `resetViewport`,
 *    `setBlendMode`, `setProgram`, texture/program/buffer/attrib/uniform create & delete wrappers,
 *    `preRenderCamera`, `postRenderCamera`, `preRender`, `render`, `postRender`, `canvasToTexture`,
 *    `createCanvasTexture`, `updateCanvasTexture`, `createUint8ArrayTexture`, `setTextureFilter`, `getMaxTextureSize`, `destroy`).
 * 4. Fixes stock Phaser bugs:
 *    - `setContextHandlers`: removes `previousContextRestoredHandler` from `'webglcontextrestored'`
 *      (stock mistakenly passed `'webglcontextlost'`).
 *    - `createTemporaryTextures`: resets `textureIndexes.length = 0` so context restore does not
 *      double `textureIndexes`, and reuses one 4-byte `Uint8Array` across all texture units.
 *    - `dispatchContextRestored`: restores `gl.disable(gl.CULL_FACE)` (matching `init` & `rebind`)
 *      and refreshes `setExtensions()` before `pipelines.restoreContext()` so `vaoExtension` is fresh.
 *    - `destroy()`: idempotent pre-boot & post-boot cleanup detaching `TextureEvents.READY`,
 *      `ScaleEvents.RESIZE`, and canvas context listeners cleanly.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var ArrayRemove = require('phaser/src/utils/array/Remove.js');
var CameraEvents = require('phaser/src/cameras/2d/events/index.js');
var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/const.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/renderer/events/index.js');
var IsSizePowerOfTwo = require('phaser/src/math/pow2/IsSizePowerOfTwo.js');
var Matrix4 = require('phaser/src/math/Matrix4.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var PipelineManager = require('phaser/src/renderer/webgl/PipelineManager.js');
var ScaleEvents = require('phaser/src/scale/events/index.js');
var TextureEvents = require('phaser/src/textures/events/index.js');
var Utils = require('phaser/src/renderer/webgl/Utils.js');
var WebGLBufferWrapper = require('phaser/src/renderer/webgl/wrappers/WebGLBufferWrapper.js');
var WebGLProgramWrapper = require('phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js');
var WebGLTextureWrapper = require('phaser/src/renderer/webgl/wrappers/WebGLTextureWrapper.js');
var WebGLAttribLocationWrapper = require('phaser/src/renderer/webgl/wrappers/WebGLAttribLocationWrapper.js');
var WebGLUniformLocationWrapper = require('phaser/src/renderer/webgl/wrappers/WebGLUniformLocationWrapper.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var VALID_MIPMAPS = [
    'NEAREST',
    'LINEAR',
    'NEAREST_MIPMAP_NEAREST',
    'LINEAR_MIPMAP_NEAREST',
    'NEAREST_MIPMAP_LINEAR',
    'LINEAR_MIPMAP_LINEAR'
];

function recreateWrappers (list)
{
    for (var i = 0; i < list.length; i++)
    {
        list[i].createResource();
    }
}

function destroyWrappers (list)
{
    if (!list)
    {
        return;
    }

    for (var i = 0; i < list.length; i++)
    {
        list[i].destroy();
    }

    list.length = 0;
}

function acquireCameraFillPipeline (pipelines)
{
    var def = pipelines.default;

    if (def && (def === pipelines._mobilePipeline || def === pipelines._multiPipeline) && typeof def.drawFillRect === 'function')
    {
        return pipelines.set(def);
    }

    return pipelines.setMulti();
}

function restoreTopScissorNoFlush (renderer)
{
    var scissor = renderer.scissorStack[renderer.scissorStack.length - 1];

    if (!renderer.gl)
    {
        renderer.currentScissor = scissor;
        return;
    }

    var prevLost = renderer.contextLost;

    renderer.contextLost = true;

    try
    {
        if (scissor)
        {
            renderer.setScissor(scissor[0], scissor[1], scissor[2], scissor[3]);
        }

        renderer.currentScissor = scissor;
    }
    catch (_restoreErr)
    {
        renderer.currentScissor = scissor;
    }
    finally
    {
        renderer.contextLost = prevLost;
    }
}

function unwindCameraOnError (renderer, camera)
{
    renderer.newType = false;

    var prevLost = renderer.contextLost;

    if (renderer.gl)
    {
        try
        {
            renderer.setBlendMode(CONST.BlendModes.NORMAL);
        }
        catch (_blendErr)
        {
            renderer.contextLost = true;

            try
            {
                if (renderer.gl)
                {
                    renderer.setBlendMode(CONST.BlendModes.NORMAL, true);
                }
            }
            catch (_fallbackBlendErr)
            {
                // Preserve original render error if GL context was torn down.
            }
            finally
            {
                renderer.contextLost = prevLost;
            }
        }
    }

    try
    {
        renderer.popScissor();
    }
    catch (_scissorErr)
    {
        restoreTopScissorNoFlush(renderer);
    }

    try
    {
        if (renderer.pipelines)
        {
            renderer.pipelines.postBatchCamera(camera);
        }
    }
    catch (_postErr)
    {
        // Preserve original render error while still restoring GL scissor & blend state
    }
}

var WebGLRenderer = new Class({

    Extends: EventEmitter,

    initialize:

    function WebGLRenderer (game)
    {
        EventEmitter.call(this);

        var gameConfig = game.config;

        var contextCreationConfig = {
            alpha: gameConfig.transparent,
            desynchronized: gameConfig.desynchronized,
            depth: true,
            antialias: gameConfig.antialiasGL,
            premultipliedAlpha: gameConfig.premultipliedAlpha,
            stencil: true,
            failIfMajorPerformanceCaveat: gameConfig.failIfMajorPerformanceCaveat,
            powerPreference: gameConfig.powerPreference,
            preserveDrawingBuffer: gameConfig.preserveDrawingBuffer,
            willReadFrequently: false
        };

        this.config = {
            clearBeforeRender: gameConfig.clearBeforeRender,
            antialias: gameConfig.antialias,
            backgroundColor: gameConfig.backgroundColor,
            contextCreation: contextCreationConfig,
            roundPixels: gameConfig.roundPixels,
            maxTextures: gameConfig.maxTextures,
            maxTextureSize: gameConfig.maxTextureSize,
            batchSize: gameConfig.batchSize,
            maxLights: gameConfig.maxLights,
            mipmapFilter: gameConfig.mipmapFilter
        };

        this.game = game;
        this.type = CONST.WEBGL;
        this.pipelines = null;
        this.width = 0;
        this.height = 0;
        this.canvas = game.canvas;
        this.blendModes = [];
        this.contextLost = false;
        this.maxTextures = 0;
        this.textureIndexes = [];

        this.glBufferWrappers = [];
        this.glProgramWrappers = [];
        this.glTextureWrappers = [];
        this.glFramebufferWrappers = [];
        this.glAttribLocationWrappers = [];
        this.glUniformLocationWrappers = [];

        this.currentFramebuffer = null;
        this.fboStack = [];
        this.currentProgram = null;
        this.currentBlendMode = Infinity;
        this.currentScissorEnabled = false;
        this.currentScissor = null;
        this.scissorStack = [];

        this.contextLostHandler = NOOP;
        this.contextRestoredHandler = NOOP;
        this.previousContextLostHandler = NOOP;
        this.previousContextRestoredHandler = NOOP;

        this.gl = null;
        this.supportedExtensions = null;
        this.instancedArraysExtension = null;
        this.vaoExtension = null;
        this.extensions = {};
        this.compression = { IMG: true };
        this.drawingBufferHeight = 0;

        this.blankTexture = null;
        this.normalTexture = null;
        this.whiteTexture = null;

        this.maskCount = 0;
        this.maskStack = [];
        this.currentMask = { mask: null, camera: null };
        this.currentCameraMask = { mask: null, camera: null };

        this.currentType = '';
        this.newType = false;
        this.nextTypeMatch = false;
        this.finalType = false;

        this.mipmapFilter = null;
        this.defaultScissor = [ 0, 0, 0, 0 ];
        this.isBooted = false;

        this.renderTarget = null;
        this.projectionMatrix = null;
        this.projectionWidth = 0;
        this.projectionHeight = 0;
        this.maskSource = null;
        this.maskTarget = null;

        this.init(this.config);
    },

    init: function (config)
    {
        var gl;
        var game = this.game;
        var canvas = this.canvas;
        var clearColor = config.backgroundColor;

        if (game.config.context)
        {
            gl = game.config.context;
        }
        else
        {
            gl = canvas.getContext('webgl', config.contextCreation) || canvas.getContext('experimental-webgl', config.contextCreation);
        }

        if (!gl || gl.isContextLost())
        {
            this.contextLost = true;

            throw new Error('WebGL unsupported');
        }

        this.gl = gl;

        this.setExtensions();

        this.setContextHandlers();

        game.context = gl;

        for (var i = 0; i <= 27; i++)
        {
            this.blendModes.push({ func: [ gl.ONE, gl.ONE_MINUS_SRC_ALPHA ], equation: gl.FUNC_ADD });
        }

        //  ADD
        this.blendModes[1].func = [ gl.ONE, gl.DST_ALPHA ];

        //  MULTIPLY
        this.blendModes[2].func = [ gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA ];

        //  SCREEN
        this.blendModes[3].func = [ gl.ONE, gl.ONE_MINUS_SRC_COLOR ];

        //  ERASE
        this.blendModes[17] = { func: [ gl.ZERO, gl.ONE_MINUS_SRC_ALPHA ], equation: gl.FUNC_REVERSE_SUBTRACT };

        if (!config.maxTextures || config.maxTextures === -1)
        {
            config.maxTextures = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
        }

        if (!config.maxTextureSize)
        {
            config.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        }

        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);

        gl.clearColor(clearColor.redGL, clearColor.greenGL, clearColor.blueGL, clearColor.alphaGL);
        gl.clear(gl.COLOR_BUFFER_BIT);

        if (VALID_MIPMAPS.indexOf(config.mipmapFilter) !== -1)
        {
            this.mipmapFilter = gl[config.mipmapFilter];
        }

        this.maxTextures = Utils.checkShaderMax(gl, config.maxTextures);

        this.createTemporaryTextures();

        this.pipelines = new PipelineManager(this);

        this.setBlendMode(CONST.BlendModes.NORMAL);

        this.projectionMatrix = new Matrix4().identity();

        game.textures.once(TextureEvents.READY, this.boot, this);

        return this;
    },

    boot: function ()
    {
        if (this.isBooted || !this.game)
        {
            return;
        }

        var game = this.game;
        var pipelineManager = this.pipelines;
        var baseSize = game.scale.baseSize;
        var width = baseSize.width;
        var height = baseSize.height;

        this.width = width;
        this.height = height;
        this.isBooted = true;

        var config = game.config;

        pipelineManager.boot(config.pipeline, config.defaultPipeline, config.autoMobilePipeline);

        this.blankTexture = game.textures.getFrame('__DEFAULT').glTexture;
        this.normalTexture = game.textures.getFrame('__NORMAL').glTexture;
        this.whiteTexture = game.textures.getFrame('__WHITE').glTexture;

        var gl = this.gl;

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.enable(gl.SCISSOR_TEST);

        game.scale.on(ScaleEvents.RESIZE, this.onResize, this);

        this.resize(width, height);
    },

    setExtensions: function ()
    {
        var gl = this.gl;
        var exts = gl.getSupportedExtensions() || [];

        this.supportedExtensions = exts;

        var vaoString = 'OES_vertex_array_object';

        this.vaoExtension = (exts.indexOf(vaoString) > -1) ? gl.getExtension(vaoString) : null;
    },

    setContextHandlers: function (contextLost, contextRestored)
    {
        var canvas = this.canvas;

        if (!canvas)
        {
            return;
        }

        if (this.previousContextLostHandler && this.previousContextLostHandler !== NOOP)
        {
            canvas.removeEventListener('webglcontextlost', this.previousContextLostHandler, false);
        }

        if (this.previousContextRestoredHandler && this.previousContextRestoredHandler !== NOOP)
        {
            canvas.removeEventListener('webglcontextrestored', this.previousContextRestoredHandler, false);
        }

        if (typeof contextLost === 'function')
        {
            this.contextLostHandler = contextLost.bind(this);
        }
        else
        {
            this.contextLostHandler = this.dispatchContextLost.bind(this);
        }

        if (typeof contextRestored === 'function')
        {
            this.contextRestoredHandler = contextRestored.bind(this);
        }
        else
        {
            this.contextRestoredHandler = this.dispatchContextRestored.bind(this);
        }

        canvas.addEventListener('webglcontextlost', this.contextLostHandler, false);
        canvas.addEventListener('webglcontextrestored', this.contextRestoredHandler, false);

        this.previousContextLostHandler = this.contextLostHandler;
        this.previousContextRestoredHandler = this.contextRestoredHandler;
    },

    dispatchContextLost: function (event)
    {
        this.contextLost = true;

        if (console)
        {
            console.warn('WebGL Context lost. Renderer disabled');
        }

        this.emit(Events.LOSE_WEBGL, this);

        if (event && typeof event.preventDefault === 'function')
        {
            event.preventDefault();
        }
    },

    dispatchContextRestored: function (event)
    {
        var gl = this.gl;

        if (!gl || gl.isContextLost())
        {
            if (console)
            {
                console.log('WebGL Context restored, but context is still lost');
            }

            return;
        }

        this.contextLost = true;
        this.currentProgram = null;
        this.currentFramebuffer = null;
        this.currentBlendMode = Infinity;

        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);

        recreateWrappers(this.glTextureWrappers);
        recreateWrappers(this.glBufferWrappers);
        recreateWrappers(this.glProgramWrappers);
        recreateWrappers(this.glAttribLocationWrappers);
        recreateWrappers(this.glUniformLocationWrappers);

        this.createTemporaryTextures();

        this.setExtensions();

        if (this.pipelines)
        {
            this.pipelines.restoreContext();
        }

        this.setBlendMode(CONST.BlendModes.NORMAL, true);

        if (this.game && this.game.scale)
        {
            this.resize(this.game.scale.baseSize.width, this.game.scale.baseSize.height);
        }

        this.contextLost = false;

        if (console)
        {
            console.warn('WebGL Context restored. Renderer running again.');
        }

        this.emit(Events.RESTORE_WEBGL, this);

        if (event && typeof event.preventDefault === 'function')
        {
            event.preventDefault();
        }
    },

    createTemporaryTextures: function ()
    {
        var gl = this.gl;
        var pixel = new Uint8Array([ 0, 0, 255, 255 ]);

        this.textureIndexes.length = 0;

        for (var index = 0; index < this.maxTextures; index++)
        {
            var tempTexture = gl.createTexture();

            gl.activeTexture(gl.TEXTURE0 + index);
            gl.bindTexture(gl.TEXTURE_2D, tempTexture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixel);

            this.textureIndexes.push(index);
        }
    },

    onResize: function (gameSize, baseSize)
    {
        if (!baseSize)
        {
            return;
        }

        if (baseSize.width !== this.width || baseSize.height !== this.height)
        {
            this.resize(baseSize.width, baseSize.height);
        }
    },

    resize: function (width, height)
    {
        var gl = this.gl;

        this.width = width;
        this.height = height;

        this.setProjectionMatrix(width, height);

        gl.viewport(0, 0, width, height);

        this.drawingBufferHeight = gl.drawingBufferHeight;

        gl.scissor(0, (gl.drawingBufferHeight - height), width, height);

        this.defaultScissor[2] = width;
        this.defaultScissor[3] = height;

        this.emit(Events.RESIZE, width, height);

        return this;
    },

    setProjectionMatrix: function (width, height)
    {
        if (width !== this.projectionWidth || height !== this.projectionHeight)
        {
            this.projectionWidth = width;
            this.projectionHeight = height;

            this.projectionMatrix.ortho(0, width, height, 0, -1000, 1000);
        }

        return this;
    },

    resetProjectionMatrix: function ()
    {
        return this.setProjectionMatrix(this.width, this.height);
    },

    flush: function ()
    {
        if (!this.contextLost && this.pipelines)
        {
            this.pipelines.flush();
        }
    },

    pushScissor: function (x, y, width, height, drawingBufferHeight)
    {
        if (drawingBufferHeight === undefined) { drawingBufferHeight = this.drawingBufferHeight; }

        var scissor = [ x, y, width, height ];

        this.scissorStack.push(scissor);

        this.setScissor(x, y, width, height, drawingBufferHeight);

        this.currentScissor = scissor;

        return scissor;
    },

    setScissor: function (x, y, width, height, drawingBufferHeight)
    {
        if (drawingBufferHeight === undefined) { drawingBufferHeight = this.drawingBufferHeight; }

        var gl = this.gl;
        var current = this.currentScissor;
        var setScissor = (width > 0 && height > 0);

        if (current && setScissor)
        {
            setScissor = (current[0] !== x || current[1] !== y || current[2] !== width || current[3] !== height);
        }

        if (setScissor)
        {
            this.flush();

            gl.scissor(x, (drawingBufferHeight - y - height), width, height);
        }
    },

    resetScissor: function ()
    {
        var gl = this.gl;

        gl.enable(gl.SCISSOR_TEST);

        var current = this.currentScissor;

        if (current)
        {
            var width = current[2];
            var height = current[3];

            if (width > 0 && height > 0)
            {
                gl.scissor(current[0], (this.drawingBufferHeight - current[1] - height), width, height);
            }
        }
    },

    popScissor: function ()
    {
        var scissorStack = this.scissorStack;

        scissorStack.pop();

        var scissor = scissorStack[scissorStack.length - 1];

        if (scissor)
        {
            this.setScissor(scissor[0], scissor[1], scissor[2], scissor[3]);
        }

        this.currentScissor = scissor;
    },

    hasActiveStencilMask: function ()
    {
        return false;
    },

    resetViewport: function ()
    {
        var gl = this.gl;

        gl.viewport(0, 0, this.width, this.height);

        this.drawingBufferHeight = gl.drawingBufferHeight;
    },

    setBlendMode: function (blendModeId, force)
    {
        if (force === undefined) { force = false; }

        var gl = this.gl;
        var blendMode = this.blendModes[blendModeId];

        if (!blendMode)
        {
            return false;
        }

        if (force || (blendModeId !== CONST.BlendModes.SKIP_CHECK && this.currentBlendMode !== blendModeId))
        {
            this.flush();

            gl.enable(gl.BLEND);
            gl.blendEquation(blendMode.equation);

            if (blendMode.func.length > 2)
            {
                gl.blendFuncSeparate(blendMode.func[0], blendMode.func[1], blendMode.func[2], blendMode.func[3]);
            }
            else
            {
                gl.blendFunc(blendMode.func[0], blendMode.func[1]);
            }

            this.currentBlendMode = blendModeId;

            return true;
        }

        return false;
    },

    setProgram: function (program)
    {
        var nextProgram = program || null;

        if (nextProgram !== this.currentProgram)
        {
            this.flush();

            this.gl.useProgram(nextProgram ? nextProgram.webGLProgram : null);

            this.currentProgram = nextProgram;

            return true;
        }

        return false;
    },

    createTextureFromSource: function (source, width, height, scaleMode, forceClamp)
    {
        if (source && source.compressed)
        {
            slimUnsupported.unsupported('Renderer.WebGL.WebGLRenderer.createTextureFromSource(compressed)');
        }

        if (forceClamp === undefined) { forceClamp = false; }

        var gl = this.gl;
        var minFilter = gl.NEAREST;
        var magFilter = gl.NEAREST;
        var wrap = gl.CLAMP_TO_EDGE;

        width = source ? source.width : width;
        height = source ? source.height : height;

        var pow = IsSizePowerOfTwo(width, height);

        if (pow && !forceClamp)
        {
            wrap = gl.REPEAT;
        }

        if (scaleMode === CONST.ScaleModes.LINEAR && this.config.antialias)
        {
            minFilter = (this.mipmapFilter && pow) ? this.mipmapFilter : gl.LINEAR;
            magFilter = gl.LINEAR;
        }

        if (!source && typeof width === 'number' && typeof height === 'number')
        {
            return this.createTexture2D(0, minFilter, magFilter, wrap, wrap, gl.RGBA, null, width, height);
        }

        return this.createTexture2D(0, minFilter, magFilter, wrap, wrap, gl.RGBA, source);
    },

    createTexture2D: function (mipLevel, minFilter, magFilter, wrapT, wrapS, format, pixels, width, height, pma, forceSize, flipY)
    {
        if (typeof width !== 'number') { width = pixels ? pixels.width : 1; }
        if (typeof height !== 'number') { height = pixels ? pixels.height : 1; }

        var texture = new WebGLTextureWrapper(this.gl, mipLevel, minFilter, magFilter, wrapT, wrapS, format, pixels, width, height, pma, forceSize, flipY);

        this.glTextureWrappers.push(texture);

        return texture;
    },

    createProgram: function (vertexShader, fragmentShader)
    {
        var wrapper = new WebGLProgramWrapper(this.gl, vertexShader, fragmentShader);

        this.glProgramWrappers.push(wrapper);

        return wrapper;
    },

    createVertexBuffer: function (initialDataOrSize, bufferUsage)
    {
        var gl = this.gl;
        var vertexBuffer = new WebGLBufferWrapper(gl, initialDataOrSize, gl.ARRAY_BUFFER, bufferUsage);

        this.glBufferWrappers.push(vertexBuffer);

        return vertexBuffer;
    },

    createAttribLocation: function (program, name)
    {
        var attrib = new WebGLAttribLocationWrapper(this.gl, program, name);

        this.glAttribLocationWrappers.push(attrib);

        return attrib;
    },

    createUniformLocation: function (program, name)
    {
        var uniform = new WebGLUniformLocationWrapper(this.gl, program, name);

        this.glUniformLocationWrappers.push(uniform);

        return uniform;
    },

    deleteTexture: function (texture)
    {
        if (texture)
        {
            ArrayRemove(this.glTextureWrappers, texture);
            texture.destroy();
        }

        return this;
    },

    deleteProgram: function (program)
    {
        if (program)
        {
            ArrayRemove(this.glProgramWrappers, program);
            program.destroy();
        }

        return this;
    },

    deleteAttribLocation: function (attrib)
    {
        if (attrib)
        {
            ArrayRemove(this.glAttribLocationWrappers, attrib);
            attrib.destroy();
        }

        return this;
    },

    deleteUniformLocation: function (uniform)
    {
        if (uniform)
        {
            ArrayRemove(this.glUniformLocationWrappers, uniform);
            uniform.destroy();
        }

        return this;
    },

    deleteBuffer: function (buffer)
    {
        if (buffer)
        {
            ArrayRemove(this.glBufferWrappers, buffer);
            buffer.destroy();
        }

        return this;
    },

    preRenderCamera: function (camera)
    {
        if (camera.mask)
        {
            slimUnsupported.unsupported('Renderer.WebGL.WebGLRenderer.preRenderCamera(mask)');
        }

        var cx = camera.x;
        var cy = camera.y;
        var cw = camera.width;
        var ch = camera.height;
        var color = camera.backgroundColor;

        camera.emit(CameraEvents.PRE_RENDER, camera);

        this.pipelines.preBatchCamera(camera);

        try
        {
            this.pushScissor(cx, cy, cw, ch);

            if (color.alphaGL > 0)
            {
                var pipeline = acquireCameraFillPipeline(this.pipelines);

                if (pipeline)
                {
                    pipeline.drawFillRect(
                        cx, cy, cw, ch,
                        Utils.getTintFromFloats(color.blueGL, color.greenGL, color.redGL, 1),
                        color.alphaGL
                    );
                }
            }
        }
        catch (err)
        {
            unwindCameraOnError(this, camera);

            throw err;
        }
    },

    postRenderCamera: function (camera)
    {
        try
        {
            if (camera.mask)
            {
                slimUnsupported.unsupported('Renderer.WebGL.WebGLRenderer.postRenderCamera(mask)');
            }

            var flashEffect = camera.flashEffect;
            var fadeEffect = camera.fadeEffect;

            if (flashEffect.isRunning || (fadeEffect.isRunning || fadeEffect.isComplete))
            {
                var pipeline = acquireCameraFillPipeline(this.pipelines);

                if (pipeline)
                {
                    flashEffect.postRenderWebGL(pipeline, Utils.getTintFromFloats);
                    fadeEffect.postRenderWebGL(pipeline, Utils.getTintFromFloats);
                }
            }

            camera.dirty = false;
        }
        catch (err)
        {
            unwindCameraOnError(this, camera);

            throw err;
        }

        try
        {
            this.popScissor();
        }
        catch (err)
        {
            restoreTopScissorNoFlush(this);

            try
            {
                this.pipelines.postBatchCamera(camera);
            }
            catch (_postErr)
            {
                // Preserve original flush error
            }

            throw err;
        }

        this.pipelines.postBatchCamera(camera);

        camera.emit(CameraEvents.POST_RENDER, camera);
    },

    preRender: function ()
    {
        if (this.contextLost)
        {
            return;
        }

        var gl = this.gl;

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        if (Events.PRE_RENDER_CLEAR)
        {
            this.emit(Events.PRE_RENDER_CLEAR);
        }

        if (this.config.clearBeforeRender)
        {
            var clearColor = this.config.backgroundColor;

            gl.clearColor(clearColor.redGL, clearColor.greenGL, clearColor.blueGL, clearColor.alphaGL);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
        }

        gl.enable(gl.SCISSOR_TEST);

        this.currentScissor = this.defaultScissor;
        this.scissorStack.length = 0;
        this.scissorStack.push(this.currentScissor);

        if (this.game.scene.customViewports)
        {
            gl.scissor(0, (this.drawingBufferHeight - this.height), this.width, this.height);
        }

        this.currentMask.mask = null;
        this.currentCameraMask.mask = null;
        this.maskStack.length = 0;

        this.emit(Events.PRE_RENDER);
    },

    render: function (scene, children, camera)
    {
        if (this.contextLost)
        {
            return;
        }

        var childCount = children.length;

        this.emit(Events.RENDER, scene, camera);

        this.preRenderCamera(camera);

        if (childCount === 0)
        {
            try
            {
                this.setBlendMode(CONST.BlendModes.NORMAL);
            }
            catch (err)
            {
                unwindCameraOnError(this, camera);

                throw err;
            }

            this.postRenderCamera(camera);

            return;
        }

        this.currentType = '';

        try
        {
            for (var i = 0; i < childCount; i++)
            {
                this.finalType = (i === childCount - 1);

                var child = children[i];

                if (child.mask)
                {
                    slimUnsupported.unsupported('Renderer.WebGL.WebGLRenderer.render(mask)');
                }

                if (child.blendMode !== this.currentBlendMode)
                {
                    this.setBlendMode(child.blendMode);
                }

                var type = child.type;

                if (type !== this.currentType)
                {
                    this.newType = true;
                    this.currentType = type;
                }

                if (!this.finalType)
                {
                    this.nextTypeMatch = (children[i + 1].type === this.currentType);
                }
                else
                {
                    this.nextTypeMatch = false;
                }

                child.renderWebGL(this, child, camera);

                this.newType = false;
            }

            this.setBlendMode(CONST.BlendModes.NORMAL);
        }
        catch (err)
        {
            unwindCameraOnError(this, camera);

            throw err;
        }

        this.postRenderCamera(camera);
    },

    postRender: function ()
    {
        if (this.contextLost)
        {
            return;
        }

        this.flush();

        this.emit(Events.POST_RENDER);
    },

    canvasToTexture: function (srcCanvas, dstTexture, noRepeat, flipY)
    {
        if (noRepeat === undefined) { noRepeat = false; }
        if (flipY === undefined) { flipY = false; }

        var gl = this.gl;
        var minFilter = gl.NEAREST;
        var magFilter = gl.NEAREST;
        var width = srcCanvas.width;
        var height = srcCanvas.height;
        var wrapping = gl.CLAMP_TO_EDGE;
        var pow = IsSizePowerOfTwo(width, height);

        if (!noRepeat && pow)
        {
            wrapping = gl.REPEAT;
        }

        if (this.config.antialias)
        {
            minFilter = (pow && this.mipmapFilter) ? this.mipmapFilter : gl.LINEAR;
            magFilter = gl.LINEAR;
        }

        if (!dstTexture)
        {
            return this.createTexture2D(0, minFilter, magFilter, wrapping, wrapping, gl.RGBA, srcCanvas, width, height, true, false, flipY);
        }

        if (width > 0 && height > 0)
        {
            dstTexture.update(srcCanvas, width, height, flipY, wrapping, wrapping, minFilter, magFilter, dstTexture.format);
        }

        return dstTexture;
    },

    createCanvasTexture: function (srcCanvas, noRepeat, flipY)
    {
        if (noRepeat === undefined) { noRepeat = false; }
        if (flipY === undefined) { flipY = false; }

        return this.canvasToTexture(srcCanvas, null, noRepeat, flipY);
    },

    updateCanvasTexture: function (srcCanvas, dstTexture, flipY, noRepeat)
    {
        if (flipY === undefined) { flipY = false; }
        if (noRepeat === undefined) { noRepeat = false; }

        return this.canvasToTexture(srcCanvas, dstTexture, noRepeat, flipY);
    },

    createUint8ArrayTexture: function (data, width, height)
    {
        var gl = this.gl;
        var wrap = IsSizePowerOfTwo(width, height) ? gl.REPEAT : gl.CLAMP_TO_EDGE;

        return this.createTexture2D(0, gl.NEAREST, gl.NEAREST, wrap, wrap, gl.RGBA, data, width, height);
    },

    setTextureFilter: function (texture, filter)
    {
        var gl = this.gl;
        var glFilter = (filter === 0) ? gl.LINEAR : gl.NEAREST;

        gl.activeTexture(gl.TEXTURE0);

        var currentTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);

        gl.bindTexture(gl.TEXTURE_2D, texture.webGLTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, glFilter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, glFilter);

        texture.minFilter = glFilter;
        texture.magFilter = glFilter;

        if (currentTexture)
        {
            gl.bindTexture(gl.TEXTURE_2D, currentTexture);
        }

        return this;
    },

    getMaxTextureSize: function ()
    {
        return this.config.maxTextureSize;
    },

    destroy: function ()
    {
        var game = this.game;

        if (game)
        {
            if (game.textures && typeof game.textures.off === 'function')
            {
                game.textures.off(TextureEvents.READY, this.boot, this);
            }

            if (game.scale && typeof game.scale.off === 'function')
            {
                game.scale.off(ScaleEvents.RESIZE, this.onResize, this);
            }
        }

        var canvas = this.canvas;

        if (canvas && typeof canvas.removeEventListener === 'function')
        {
            if (this.contextLostHandler && this.contextLostHandler !== NOOP)
            {
                canvas.removeEventListener('webglcontextlost', this.contextLostHandler, false);
            }

            if (this.contextRestoredHandler && this.contextRestoredHandler !== NOOP)
            {
                canvas.removeEventListener('webglcontextrestored', this.contextRestoredHandler, false);
            }
        }

        this.contextLostHandler = NOOP;
        this.contextRestoredHandler = NOOP;
        this.previousContextLostHandler = NOOP;
        this.previousContextRestoredHandler = NOOP;

        this.contextLost = true;

        if (this.pipelines)
        {
            this.pipelines.destroy();
        }

        destroyWrappers(this.glAttribLocationWrappers);
        destroyWrappers(this.glBufferWrappers);
        destroyWrappers(this.glProgramWrappers);
        destroyWrappers(this.glTextureWrappers);
        destroyWrappers(this.glUniformLocationWrappers);

        this.removeAllListeners();

        this.fboStack = [];
        this.maskStack = [];
        this.scissorStack = [];
        this.extensions = {};
        this.textureIndexes = [];

        this.gl = null;
        this.game = null;
        this.canvas = null;
        this.pipelines = null;
        this.projectionMatrix = null;
        this.blankTexture = null;
        this.normalTexture = null;
        this.whiteTexture = null;
        this.currentProgram = null;
        this.currentScissor = null;
        this.currentMask = null;
        this.currentCameraMask = null;
        this.supportedExtensions = null;
        this.vaoExtension = null;
        this.contextLost = true;
        this.isBooted = false;
    }

});

slimUnsupported.attachPruned(
    WebGLRenderer.prototype,
    'Renderer.WebGL.WebGLRenderer',
    'captureFrame captureNextFrame getFps log startCapture stopCapture onCapture beginCapture endCapture getCompressedTextures getCompressedTextureName supportsCompressedTexture getAspectRatio hasExtension getExtension addBlendMode updateBlendMode removeBlendMode pushFramebuffer setFramebuffer popFramebuffer restoreFramebuffer resetProgram createFramebuffer beginBitmapMask drawBitmapMask createIndexBuffer deleteFramebuffer getCurrentStencilMask clearStencilMask restoreStencilMask snapshot snapshotArea snapshotPixel snapshotFramebuffer videoToTexture createVideoTexture updateVideoTexture'
);

module.exports = WebGLRenderer;
