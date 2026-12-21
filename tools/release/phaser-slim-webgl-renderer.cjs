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

var RENDERER_NAME = 'Renderer.WebGL.WebGLRenderer';
var CTX_LOST = 'webglcontextlost';
var CTX_RESTORED = 'webglcontextrestored';
var CTX_MSG = 'WebGL Context ';
var NULL_KEYS = 'gl pipelines projectionMatrix blankTexture normalTexture whiteTexture currentProgram currentScissor supportedExtensions vaoExtension';
var EMPTY_ARR_KEYS = 'fboStack maskStack scissorStack textureIndexes tempTextures';
var WRAPPER_NAMES = 'Texture Buffer Program AttribLocation UniformLocation'.split(' ');
var WRAPPER_KEYS = WRAPPER_NAMES.map(function (n) { return 'gl' + n + 'Wrappers'; });

function unsupported (suffix)
{
    slimUnsupported.unsupported(RENDERER_NAME + '.' + suffix);
}

function setFields (target, keys, val)
{
    for (var k of keys.split(' '))
    {
        target[k] = val;
    }
}

function initArrays (target, keys)
{
    for (var k of keys.split(' '))
    {
        target[k] = [];
    }
}

function pick (dst, src, keys)
{
    for (var k of keys.split(' '))
    {
        dst[k] = src[k];
    }

    return dst;
}

function resolveTexParams (renderer, width, height, noRepeat, allowLinear)
{
    var gl = renderer.gl;
    var pow = IsSizePowerOfTwo(width, height);
    var minF = gl.NEAREST;
    var magF = gl.NEAREST;

    if (allowLinear && renderer.config.antialias)
    {
        minF = (pow && renderer.mipmapFilter) ? renderer.mipmapFilter : gl.LINEAR;
        magF = gl.LINEAR;
    }

    return [ minF, magF, (pow && !noRepeat) ? gl.REPEAT : gl.CLAMP_TO_EDGE ];
}

function runWrappers (renderer, method, clear, guard)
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

            if (guard)
            {
                guard.run(item[method], item);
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
        if (item && typeof item.destroy === 'function')
        {
            if (idx === 2 && this.currentProgram === item)
            {
                this.currentProgram = null;
            }

            ArrayRemove(this[WRAPPER_KEYS[idx]], item);
            item.destroy();
        }

        return this;
    };
}

function deleteTemporaryTextures (renderer, g)
{
    var list = renderer.tempTextures;

    if (!list || !list.length)
    {
        return;
    }

    var textures = list.splice(0);
    var gl = renderer.gl;

    if (!gl || (typeof gl.isContextLost === 'function' && gl.isContextLost()) || typeof gl.deleteTexture !== 'function')
    {
        return;
    }

    for (var tex of textures)
    {
        if (!tex || (typeof gl.isTexture === 'function' && !gl.isTexture(tex))) { continue; }
        if (g) { g.run(gl.deleteTexture, gl, tex); }
        else { try { gl.deleteTexture(tex); } catch (_err) {} }
    }
}

function detachContextListeners (canvas, lostFn, restoredFn, g)
{
    if (!canvas || typeof canvas.removeEventListener !== 'function')
    {
        return;
    }

    var pairs = [ CTX_LOST, lostFn, CTX_RESTORED, restoredFn ];

    for (var i = 0; i < 4; i += 2)
    {
        var fn = pairs[i + 1];

        if (fn && fn !== NOOP)
        {
            if (g) { g.run(canvas.removeEventListener, canvas, pairs[i], fn, false); }
            else { canvas.removeEventListener(pairs[i], fn, false); }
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

        var s = this;
        var gc = game.config;

        var contextCreationConfig = pick({
            alpha: gc.transparent,
            depth: true,
            antialias: gc.antialiasGL,
            stencil: true,
            willReadFrequently: false
        }, gc, 'desynchronized premultipliedAlpha failIfMajorPerformanceCaveat powerPreference preserveDrawingBuffer');

        s.config = pick({
            contextCreation: contextCreationConfig
        }, gc, 'clearBeforeRender antialias backgroundColor roundPixels maxTextures maxTextureSize batchSize maxLights mipmapFilter');

        s.game = game;
        s.type = CONST.WEBGL;
        s.canvas = game.canvas;
        s.blendModes = [];
        s.glFramebufferWrappers = [];
        s.extensions = {};
        s.compression = { IMG: true };
        s.currentMask = { mask: null, camera: null };
        s.currentCameraMask = { mask: null, camera: null };
        s.defaultScissor = [ 0, 0, 0, 0 ];
        s.currentType = '';
        s.currentBlendMode = Infinity;

        initArrays(s, EMPTY_ARR_KEYS);

        for (var w = 0; w < WRAPPER_KEYS.length; w++)
        {
            s[WRAPPER_KEYS[w]] = [];
        }

        setFields(s, 'width height maxTextures drawingBufferHeight maskCount projectionWidth projectionHeight', 0);
        setFields(s, 'contextLost currentScissorEnabled newType nextTypeMatch finalType isBooted _booting _destroying _destroyed', false);
        setFields(s, 'contextLostHandler contextRestoredHandler previousContextLostHandler previousContextRestoredHandler', NOOP);
        setFields(s, NULL_KEYS, null);
        setFields(s, 'currentFramebuffer instancedArraysExtension mipmapFilter renderTarget maskSource maskTarget', null);

        s.init(s.config);
    },

    init (config)
    {
        var s = this;
        var gl;
        var game = s.game;
        var canvas = s.canvas;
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
            s.contextLost = true;

            throw new Error('WebGL unsupported');
        }

        s.gl = gl;

        var prevContext = game.context;
        var contextAssigned = false;

        try
        {
            s.setExtensions();

            s.setContextHandlers();

            game.context = gl;
            contextAssigned = true;

            var bm = s.blendModes;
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

            if (typeof config.mipmapFilter === 'string' && /^(NEAREST|LINEAR)(_MIPMAP_(NEAREST|LINEAR))?$/.test(config.mipmapFilter))
            {
                s.mipmapFilter = gl[config.mipmapFilter];
            }

            s.maxTextures = Utils.checkShaderMax(gl, config.maxTextures);

            s.createTemporaryTextures();

            s.pipelines = new PipelineManager(s);

            s.setBlendMode(CONST.BlendModes.NORMAL);

            s.projectionMatrix = new Matrix4().identity();

            game.textures.once(TextureEvents.READY, s.boot, s);
        }
        catch (err)
        {
            if (contextAssigned && game.context === gl)
            {
                game.context = prevContext;
            }

            try { s.destroy(); } catch (_e) {}

            throw err;
        }

        return s;
    },

    boot ()
    {
        var s = this;

        if (s._booting || s.isBooted || s._destroying || s._destroyed || !s.game)
        {
            return;
        }

        s._booting = true;

        try
        {
            var game = s.game;
            var baseSize = game.scale.baseSize;
            var width = baseSize.width;
            var height = baseSize.height;

            s.width = width;
            s.height = height;

            var config = game.config;

            s.pipelines.boot(config.pipeline, config.defaultPipeline, config.autoMobilePipeline);

            if (s._destroying || s._destroyed || !s.gl || !s.game)
            {
                return;
            }

            var tex = game.textures;

            s.blankTexture = tex.getFrame('__DEFAULT').glTexture;
            s.normalTexture = tex.getFrame('__NORMAL').glTexture;
            s.whiteTexture = tex.getFrame('__WHITE').glTexture;

            var gl = s.gl;

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.enable(gl.SCISSOR_TEST);

            game.scale.on(ScaleEvents.RESIZE, s.onResize, s);

            s.isBooted = true;
            s.resize(width, height);
        }
        finally
        {
            s._booting = false;
        }
    },

    setExtensions ()
    {
        var gl = this.gl;
        var exts = gl.getSupportedExtensions() || [];

        this.supportedExtensions = exts;

        var vaoString = 'OES_vertex_array_object';

        this.vaoExtension = (exts.indexOf(vaoString) > -1) ? gl.getExtension(vaoString) : null;
    },

    setContextHandlers (contextLost, contextRestored)
    {
        var s = this;
        var canvas = s.canvas;

        if (!canvas)
        {
            return;
        }

        var lost = (typeof contextLost === 'function' ? contextLost : s.dispatchContextLost).bind(s);
        var restored = (typeof contextRestored === 'function' ? contextRestored : s.dispatchContextRestored).bind(s);

        detachContextListeners(canvas, s.previousContextLostHandler, s.previousContextRestoredHandler);

        s.contextLostHandler = s.previousContextLostHandler = s.contextRestoredHandler = s.previousContextRestoredHandler = NOOP;

        canvas.addEventListener(CTX_LOST, lost, false);
        s.contextLostHandler = s.previousContextLostHandler = lost;

        canvas.addEventListener(CTX_RESTORED, restored, false);
        s.contextRestoredHandler = s.previousContextRestoredHandler = restored;
    },

    dispatchContextLost (event)
    {
        this.contextLost = true;

        if (console)
        {
            console.warn(CTX_MSG + 'lost. Renderer disabled');
        }

        this.emit(Events.LOSE_WEBGL, this);

        preventDefault(event);
    },

    dispatchContextRestored (event)
    {
        var s = this;
        var gl = s.gl;

        if (s._destroying || s._destroyed)
        {
            return;
        }

        if (!gl || gl.isContextLost())
        {
            if (console)
            {
                console.log(CTX_MSG + 'restored, but context is still lost');
            }

            return;
        }

        s.contextLost = true;
        s.currentProgram = s.currentFramebuffer = null;
        s.currentBlendMode = Infinity;

        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);

        runWrappers(s, 'createResource', false);
        if (s._destroying || s._destroyed || !s.gl) { return; }

        s.createTemporaryTextures();
        if (s._destroying || s._destroyed || !s.gl) { return; }

        s.setExtensions();
        if (s._destroying || s._destroyed || !s.gl) { return; }

        if (s.pipelines)
        {
            s.pipelines.restoreContext();
            if (s._destroying || s._destroyed || !s.gl) { return; }
        }

        s.setBlendMode(CONST.BlendModes.NORMAL, true);
        if (s._destroying || s._destroyed || !s.gl) { return; }

        if (s.game && s.game.scale)
        {
            s.resize(s.game.scale.baseSize.width, s.game.scale.baseSize.height);
            if (s._destroying || s._destroyed || !s.gl) { return; }
        }

        s.contextLost = false;

        if (console)
        {
            console.warn(CTX_MSG + 'restored. Renderer running again.');
        }

        s.emit(Events.RESTORE_WEBGL, s);

        preventDefault(event);
    },

    createTemporaryTextures ()
    {
        deleteTemporaryTextures(this);

        var gl = this.gl;
        var pixel = new Uint8Array([ 0, 0, 255, 255 ]);

        this.textureIndexes.length = 0;

        for (var index = 0; index < this.maxTextures; index++)
        {
            var tempTexture = gl.createTexture();

            if (tempTexture)
            {
                this.tempTextures.push(tempTexture);
            }

            gl.activeTexture(gl.TEXTURE0 + index);
            gl.bindTexture(gl.TEXTURE_2D, tempTexture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixel);

            this.textureIndexes.push(index);
        }
    },

    onResize (gameSize, baseSize)
    {
        if (!baseSize || this._destroying || this._destroyed || !this.gl || !this.projectionMatrix)
        {
            return;
        }

        if (baseSize.width !== this.width || baseSize.height !== this.height)
        {
            this.resize(baseSize.width, baseSize.height);
        }
    },

    resize (width, height)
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

    setProjectionMatrix (width, height)
    {
        if (width !== this.projectionWidth || height !== this.projectionHeight)
        {
            this.projectionWidth = width;
            this.projectionHeight = height;

            this.projectionMatrix.ortho(0, width, height, 0, -1000, 1000);
        }

        return this;
    },

    resetProjectionMatrix ()
    {
        return this.setProjectionMatrix(this.width, this.height);
    },

    flush ()
    {
        if (!this.contextLost && this.pipelines)
        {
            this.pipelines.flush();
        }
    },

    pushScissor (x, y, width, height, drawingBufferHeight)
    {
        if (drawingBufferHeight === undefined)
        {
            drawingBufferHeight = this.drawingBufferHeight;
        }

        var scissor = [ x, y, width, height ];

        this.scissorStack.push(scissor);

        this.setScissor(x, y, width, height, drawingBufferHeight);

        this.currentScissor = scissor;

        return scissor;
    },

    setScissor (x, y, width, height, drawingBufferHeight)
    {
        if (drawingBufferHeight === undefined)
        {
            drawingBufferHeight = this.drawingBufferHeight;
        }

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

    resetScissor ()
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

    popScissor ()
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

    hasActiveStencilMask ()
    {
        return false;
    },

    resetViewport ()
    {
        var gl = this.gl;

        gl.viewport(0, 0, this.width, this.height);

        this.drawingBufferHeight = gl.drawingBufferHeight;
    },

    setBlendMode (blendModeId, force)
    {
        if (force === undefined)
        {
            force = false;
        }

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

    setProgram (program)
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

    createTextureFromSource (source, width, height, scaleMode, forceClamp)
    {
        if (source && source.compressed)
        {
            unsupported('createTextureFromSource(compressed)');
        }

        width = source ? source.width : width;
        height = source ? source.height : height;

        var p = resolveTexParams(this, width, height, forceClamp, scaleMode === CONST.ScaleModes.LINEAR);
        var hasSize = !source && typeof width === 'number' && typeof height === 'number';

        return this.createTexture2D(
            0, p[0], p[1], p[2], p[2], this.gl.RGBA,
            hasSize ? null : source,
            hasSize ? width : undefined,
            hasSize ? height : undefined
        );
    },

    createTexture2D (mipLevel, minFilter, magFilter, wrapT, wrapS, format, pixels, width, height, pma, forceSize, flipY)
    {
        if (typeof width !== 'number') { width = pixels ? pixels.width : 1; }
        if (typeof height !== 'number') { height = pixels ? pixels.height : 1; }

        return trackWrapper(this, 0, new WebGLTextureWrapper(this.gl, mipLevel, minFilter, magFilter, wrapT, wrapS, format, pixels, width, height, pma, forceSize, flipY));
    },

    createVertexBuffer (initialDataOrSize, bufferUsage)
    {
        var gl = this.gl;

        return trackWrapper(this, 1, new WebGLBufferWrapper(gl, initialDataOrSize, gl.ARRAY_BUFFER, bufferUsage));
    },

    preRenderCamera (camera)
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

    postRenderCamera (camera)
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

    preRender ()
    {
        if (this.contextLost || this._destroying || this._destroyed || !this.gl)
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

    render (scene, children, camera)
    {
        if (this.contextLost || this._destroying || this._destroyed || !this.gl)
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

    postRender ()
    {
        if (this.contextLost || this._destroying || this._destroyed || !this.gl)
        {
            return;
        }

        this.flush();

        this.emit(Events.POST_RENDER);
    },

    canvasToTexture (srcCanvas, dstTexture, noRepeat, flipY)
    {
        if (flipY === undefined)
        {
            flipY = false;
        }

        var width = srcCanvas.width;
        var height = srcCanvas.height;
        var p = resolveTexParams(this, width, height, noRepeat, true);

        if (!dstTexture)
        {
            return this.createTexture2D(0, p[0], p[1], p[2], p[2], this.gl.RGBA, srcCanvas, width, height, true, false, flipY);
        }

        if (width > 0 && height > 0)
        {
            dstTexture.update(srcCanvas, width, height, flipY, p[2], p[2], p[0], p[1], dstTexture.format);
        }

        return dstTexture;
    },

    createCanvasTexture (srcCanvas, noRepeat, flipY)
    {
        return this.canvasToTexture(srcCanvas, null, noRepeat, flipY);
    },

    updateCanvasTexture (srcCanvas, dstTexture, flipY, noRepeat)
    {
        return this.canvasToTexture(srcCanvas, dstTexture, noRepeat, flipY);
    },

    createUint8ArrayTexture (data, width, height)
    {
        var gl = this.gl;
        var wrap = IsSizePowerOfTwo(width, height) ? gl.REPEAT : gl.CLAMP_TO_EDGE;

        return this.createTexture2D(0, gl.NEAREST, gl.NEAREST, wrap, wrap, gl.RGBA, data, width, height);
    },

    setTextureFilter (texture, filter)
    {
        var gl = this.gl;

        if (this._destroying || this._destroyed || !gl || gl.isContextLost?.() || !texture || !texture.webGLTexture)
        {
            return this;
        }

        var glFilter = (filter === 0) ? gl.LINEAR : gl.NEAREST;

        gl.activeTexture(gl.TEXTURE0);

        var currentTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);

        try
        {
            gl.bindTexture(gl.TEXTURE_2D, texture.webGLTexture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, glFilter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, glFilter);

            texture.minFilter = glFilter;
            texture.magFilter = glFilter;
        }
        finally
        {
            try
            {
                gl.bindTexture(gl.TEXTURE_2D, currentTexture || null);
            }
            catch (_e) {}
        }

        return this;
    },

    getMaxTextureSize ()
    {
        return this.config.maxTextureSize;
    },

    destroy ()
    {
        var s = this;

        if (s._destroying || s._destroyed)
        {
            return;
        }

        s._destroying = true;

        var game = s.game;
        var g = slimUnsupported.createGuard();

        try
        {
            if (game)
            {
                g.off(game.textures, TextureEvents.READY, s.boot, s);
                g.off(game.scale, ScaleEvents.RESIZE, s.onResize, s);
            }

            detachContextListeners(s.canvas, s.contextLostHandler, s.contextRestoredHandler, g);

            s.contextLostHandler = s.contextRestoredHandler = s.previousContextLostHandler = s.previousContextRestoredHandler = NOOP;
            s.contextLost = true;

            if (s.pipelines)
            {
                g.run(s.pipelines.destroy, s.pipelines);
            }

            runWrappers(s, 'destroy', true, g);

            deleteTemporaryTextures(s, g);
        }
        finally
        {
            g.run(s.removeAllListeners, s);

            initArrays(s, EMPTY_ARR_KEYS);
            s.extensions = {};

            setFields(s, NULL_KEYS, null);
            s.game = s.canvas = s.currentMask = s.currentCameraMask = null;
            s.contextLost = true;
            s.isBooted = s._booting = s._destroying = false;
            s._destroyed = true;
        }

        g.rethrow();
    }

});

var WRAPPER_CTORS = [ null, null, WebGLProgramWrapper, WebGLAttribLocationWrapper, WebGLUniformLocationWrapper ];

for (var wi = 0; wi < WRAPPER_NAMES.length; wi++)
{
    WebGLRenderer.prototype['delete' + WRAPPER_NAMES[wi]] = makeDeleter(wi);

    if (WRAPPER_CTORS[wi])
    {
        WebGLRenderer.prototype['create' + WRAPPER_NAMES[wi]] = makeCreator(WRAPPER_CTORS[wi], wi);
    }
}

slimUnsupported.attachPruned(
    WebGLRenderer.prototype,
    RENDERER_NAME,
    'captureFrame captureNextFrame getFps log startCapture stopCapture onCapture beginCapture endCapture getCompressedTextures getCompressedTextureName supportsCompressedTexture getAspectRatio hasExtension getExtension addBlendMode updateBlendMode removeBlendMode pushFramebuffer setFramebuffer popFramebuffer restoreFramebuffer resetProgram createFramebuffer beginBitmapMask drawBitmapMask createIndexBuffer deleteFramebuffer getCurrentStencilMask clearStencilMask restoreStencilMask snapshot snapshotArea snapshotPixel snapshotFramebuffer videoToTexture createVideoTexture updateVideoTexture'
);

module.exports = WebGLRenderer;
