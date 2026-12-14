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

var RENDERER_NAME = 'Renderer.WebGL.WebGLRenderer';
var CTX_LOST = 'webglcontextlost';
var CTX_RESTORED = 'webglcontextrestored';
var WRAPPER_KEYS = [
    'glTextureWrappers',
    'glBufferWrappers',
    'glProgramWrappers',
    'glAttribLocationWrappers',
    'glUniformLocationWrappers'
];

function unsupported (suffix)
{
    slimUnsupported.unsupported(RENDERER_NAME + '.' + suffix);
}

function runWrappers (renderer, method, clear, errState)
{
    var len = WRAPPER_KEYS.length;

    for (var k = 0; k < len; k++)
    {
        var list = renderer[WRAPPER_KEYS[clear ? (len - 1 - k) : k]];

        if (!list)
        {
            continue;
        }

        for (var i = 0; i < list.length; i++)
        {
            var item = list[i];

            if (!item)
            {
                continue;
            }

            if (errState)
            {
                try
                {
                    item[method]();
                }
                catch (err)
                {
                    if (!errState.has)
                    {
                        errState.has = true;
                        errState.err = err;
                    }
                }
            }
            else
            {
                item[method]();
            }
        }

        if (clear)
        {
            list.length = 0;
        }
    }
}

function trackWrapper (renderer, idx, wrapper)
{
    renderer[WRAPPER_KEYS[idx]].push(wrapper);

    return wrapper;
}

function makeCreator (Ctor, idx)
{
    return function (a, b)
    {
        return trackWrapper(this, idx, new Ctor(this.gl, a, b));
    };
}

function makeDeleter (idx)
{
    return function (item)
    {
        if (item)
        {
            ArrayRemove(this[WRAPPER_KEYS[idx]], item);
            item.destroy();
        }

        return this;
    };
}

function detachContextListeners (canvas, lostFn, restoredFn)
{
    if (canvas && typeof canvas.removeEventListener === 'function')
    {
        if (lostFn && lostFn !== NOOP)
        {
            canvas.removeEventListener(CTX_LOST, lostFn, false);
        }

        if (restoredFn && restoredFn !== NOOP)
        {
            canvas.removeEventListener(CTX_RESTORED, restoredFn, false);
        }
    }
}

function preventDefault (event)
{
    if (event && typeof event.preventDefault === 'function')
    {
        event.preventDefault();
    }
}

function safeOff (emitter, eventName, fn, ctx)
{
    if (emitter && typeof emitter.off === 'function')
    {
        emitter.off(eventName, fn, ctx);
    }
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
    }
    catch (_restoreErr)
    {
        // Preserve original render error.
    }
    finally
    {
        renderer.currentScissor = scissor;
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
        this.canvas = game.canvas;
        this.blendModes = [];
        this.textureIndexes = [];
        this.glFramebufferWrappers = [];
        this.fboStack = [];
        this.scissorStack = [];
        this.maskStack = [];
        this.extensions = {};
        this.compression = { IMG: true };
        this.currentMask = { mask: null, camera: null };
        this.currentCameraMask = { mask: null, camera: null };
        this.defaultScissor = [ 0, 0, 0, 0 ];
        this.currentType = '';
        this.currentBlendMode = Infinity;

        for (var w = 0; w < WRAPPER_KEYS.length; w++)
        {
            this[WRAPPER_KEYS[w]] = [];
        }

        this.width = this.height = this.maxTextures = this.drawingBufferHeight =
            this.maskCount = this.projectionWidth = this.projectionHeight = 0;

        this.contextLost = this.currentScissorEnabled = this.newType =
            this.nextTypeMatch = this.finalType = this.isBooted = false;

        this.contextLostHandler = this.contextRestoredHandler =
            this.previousContextLostHandler = this.previousContextRestoredHandler = NOOP;

        this.pipelines = this.currentFramebuffer = this.currentProgram = this.currentScissor =
            this.gl = this.supportedExtensions = this.instancedArraysExtension = this.vaoExtension =
            this.blankTexture = this.normalTexture = this.whiteTexture = this.mipmapFilter =
            this.renderTarget = this.projectionMatrix = this.maskSource = this.maskTarget = null;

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

        var bm = this.blendModes;
        var inv = gl.ONE_MINUS_SRC_ALPHA;

        for (var i = 0; i <= 27; i++)
        {
            bm.push({ func: [ gl.ONE, inv ], equation: gl.FUNC_ADD });
        }

        //  ADD / MULTIPLY / SCREEN / ERASE
        bm[1].func = [ gl.ONE, gl.DST_ALPHA ];
        bm[2].func = [ gl.DST_COLOR, inv ];
        bm[3].func = [ gl.ONE, gl.ONE_MINUS_SRC_COLOR ];
        bm[17] = { func: [ gl.ZERO, inv ], equation: gl.FUNC_REVERSE_SUBTRACT };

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
        this.isBooted = true;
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

        var lost = (typeof contextLost === 'function' ? contextLost : this.dispatchContextLost).bind(this);
        var restored = (typeof contextRestored === 'function' ? contextRestored : this.dispatchContextRestored).bind(this);

        detachContextListeners(canvas, this.previousContextLostHandler, this.previousContextRestoredHandler);

        this.contextLostHandler = this.previousContextLostHandler = NOOP;
        this.contextRestoredHandler = this.previousContextRestoredHandler = NOOP;

        canvas.addEventListener(CTX_LOST, lost, false);
        this.contextLostHandler = this.previousContextLostHandler = lost;

        canvas.addEventListener(CTX_RESTORED, restored, false);
        this.contextRestoredHandler = this.previousContextRestoredHandler = restored;
    },

    dispatchContextLost: function (event)
    {
        this.contextLost = true;

        if (console)
        {
            console.warn('WebGL Context lost. Renderer disabled');
        }

        this.emit(Events.LOSE_WEBGL, this);

        preventDefault(event);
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
        this.currentProgram = this.currentFramebuffer = null;
        this.currentBlendMode = Infinity;

        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);

        runWrappers(this, 'createResource', false);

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

        preventDefault(event);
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
            unsupported('createTextureFromSource(compressed)');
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

        return trackWrapper(this, 0, new WebGLTextureWrapper(this.gl, mipLevel, minFilter, magFilter, wrapT, wrapS, format, pixels, width, height, pma, forceSize, flipY));
    },

    createProgram: makeCreator(WebGLProgramWrapper, 2),

    createVertexBuffer: function (initialDataOrSize, bufferUsage)
    {
        var gl = this.gl;

        return trackWrapper(this, 1, new WebGLBufferWrapper(gl, initialDataOrSize, gl.ARRAY_BUFFER, bufferUsage));
    },

    createAttribLocation: makeCreator(WebGLAttribLocationWrapper, 3),

    createUniformLocation: makeCreator(WebGLUniformLocationWrapper, 4),

    deleteTexture: makeDeleter(0),

    deleteProgram: makeDeleter(2),

    deleteAttribLocation: makeDeleter(3),

    deleteUniformLocation: makeDeleter(4),

    deleteBuffer: makeDeleter(1),

    preRenderCamera: function (camera)
    {
        if (camera.mask)
        {
            unsupported('preRenderCamera(mask)');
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
                unsupported('postRenderCamera(mask)');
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

        try
        {
            if (childCount > 0)
            {
                this.currentType = '';

                for (var i = 0; i < childCount; i++)
                {
                    this.finalType = (i === childCount - 1);

                    var child = children[i];

                    if (child.mask)
                    {
                        unsupported('render(mask)');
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

                    this.nextTypeMatch = !this.finalType && (children[i + 1].type === this.currentType);

                    child.renderWebGL(this, child, camera);

                    this.newType = false;
                }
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
            safeOff(game.textures, TextureEvents.READY, this.boot, this);
            safeOff(game.scale, ScaleEvents.RESIZE, this.onResize, this);
        }

        detachContextListeners(this.canvas, this.contextLostHandler, this.contextRestoredHandler);

        this.contextLostHandler = this.contextRestoredHandler =
            this.previousContextLostHandler = this.previousContextRestoredHandler = NOOP;

        this.contextLost = true;

        var errState = { has: false, err: null };

        try
        {
            if (this.pipelines)
            {
                try
                {
                    this.pipelines.destroy();
                }
                catch (err)
                {
                    errState.has = true;
                    errState.err = err;
                }
            }

            runWrappers(this, 'destroy', true, errState);
        }
        finally
        {
            this.removeAllListeners();

            this.fboStack = [];
            this.maskStack = [];
            this.scissorStack = [];
            this.extensions = {};
            this.textureIndexes = [];

            this.gl = this.game = this.canvas = this.pipelines = this.projectionMatrix =
                this.blankTexture = this.normalTexture = this.whiteTexture = this.currentProgram =
                this.currentScissor = this.currentMask = this.currentCameraMask =
                this.supportedExtensions = this.vaoExtension = null;
            this.contextLost = true;
            this.isBooted = false;
        }

        if (errState.has)
        {
            throw errState.err;
        }
    }

});

slimUnsupported.attachPruned(
    WebGLRenderer.prototype,
    RENDERER_NAME,
    'captureFrame captureNextFrame getFps log startCapture stopCapture onCapture beginCapture endCapture getCompressedTextures getCompressedTextureName supportsCompressedTexture getAspectRatio hasExtension getExtension addBlendMode updateBlendMode removeBlendMode pushFramebuffer setFramebuffer popFramebuffer restoreFramebuffer resetProgram createFramebuffer beginBitmapMask drawBitmapMask createIndexBuffer deleteFramebuffer getCurrentStencilMask clearStencilMask restoreStencilMask snapshot snapshotArea snapshotPixel snapshotFramebuffer videoToTexture createVideoTexture updateVideoTexture'
);

module.exports = WebGLRenderer;
