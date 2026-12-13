/**
 * Slim WebGL PipelineManager replacement for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide renders exclusively via Graphics, Image, and Text using MultiPipeline (desktop) or
 * MobilePipeline (mobile) without SinglePipeline, PreFX, PostFX, Lights, Rope, BitmapMask,
 * or UtilityPipeline shaders.
 *
 * Compared to stock Phaser 3.90 PipelineManager.js, this:
 * 1. Excludes 14 PostFX pipelines + FX shaders, FXPipeline, UtilityPipeline (5 shaders),
 *    LightPipeline, PointLightPipeline, RopePipeline, BitmapMaskPipeline, and SinglePipeline.
 * 2. Eliminates 55 idle WebGL framebuffer/render-target allocations on WebGL boot
 *    (51 PreFX RenderTargets + 4 UtilityPipeline RenderTargets) and boots ONLY the single
 *    platform-active built-in pipeline eagerly (`MultiPipeline` on desktop, `MobilePipeline`
 *    on mobile when `autoMobilePipeline` is enabled — cutting cold-boot WebGL shader compiles/
 *    links from 3 -> 1 and skipping ~1.5 MB of idle vertex ArrayBuffer/VBO allocations, while
 *    still instantiating the alternate built-in pipeline lazily on demand via `get()`/`setMulti()`).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/renderer/webgl/pipelines/const.js');
var CustomMap = require('./phaser-slim-map.cjs');
var Device = require('phaser/src/device/index.js');
var MobilePipeline = require('phaser/src/renderer/webgl/pipelines/MobilePipeline.js');
var MultiPipeline = require('phaser/src/renderer/webgl/pipelines/MultiPipeline.js');
var ArrayEach = require('phaser/src/utils/array/Each.js');
var ArrayRemove = require('phaser/src/utils/array/Remove.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var PipelineManager = new Class({

    initialize:

    function PipelineManager (renderer)
    {
        this.game = renderer.game;
        this.renderer = renderer;

        this.classes = new CustomMap([
            [ CONST.MULTI_PIPELINE, MultiPipeline ],
            [ CONST.MOBILE_PIPELINE, MobilePipeline ]
        ]);

        this.postPipelineClasses = new CustomMap();
        this.pipelines = new CustomMap();
        this.postPipelineInstances = [];

        this.default = null;
        this.current = null;
        this.previous = null;

        this._booted = false;
        this._booting = false;
        this._activeBootRollback = null;
        this._multiPipeline = null;
        this._mobilePipeline = null;
        this.BITMAPMASK_PIPELINE = null;
        this.UTILITY_PIPELINE = null;
        this.FX_PIPELINE = null;

        this.fullFrame1 = null;
        this.fullFrame2 = null;
        this.halfFrame1 = null;
        this.halfFrame2 = null;

        this.renderTargets = [];
        this.maxDimension = 0;
        this.frameInc = 32;
        this.targetIndex = 0;

        this._lazyBuiltIns = Object.create(null);
        this._lazyBuiltIns[CONST.MULTI_PIPELINE] = true;
        this._lazyBuiltIns[CONST.MOBILE_PIPELINE] = true;
        this._materializingBuiltIn = null;
        this._multiPipelineExplicit = false;
        this._mobilePipelineExplicit = false;
    },

    MULTI_PIPELINE: {

        get: function ()
        {
            if (this._multiPipelineExplicit)
            {
                return this._multiPipeline;
            }

            if (this._multiPipeline)
            {
                return this._multiPipeline;
            }

            if ((this._booted || this._booting) && this.pipelines && this._lazyBuiltIns && this._lazyBuiltIns[CONST.MULTI_PIPELINE])
            {
                return this._ensureBuiltIn(CONST.MULTI_PIPELINE) || null;
            }

            return null;
        },

        set: function (value)
        {
            this._multiPipeline = value;
            this._multiPipelineExplicit = true;
        }

    },

    MOBILE_PIPELINE: {

        get: function ()
        {
            if (this._mobilePipelineExplicit)
            {
                return this._mobilePipeline;
            }

            if (this._mobilePipeline)
            {
                return this._mobilePipeline;
            }

            if ((this._booted || this._booting) && this.pipelines && this._lazyBuiltIns && this._lazyBuiltIns[CONST.MOBILE_PIPELINE])
            {
                return this._ensureBuiltIn(CONST.MOBILE_PIPELINE) || null;
            }

            return null;
        },

        set: function (value)
        {
            this._mobilePipeline = value;
            this._mobilePipelineExplicit = true;
        }

    },

    _ensureBuiltIn: function (pipelineName)
    {
        if (!this.pipelines)
        {
            return undefined;
        }

        var existing = this.pipelines.get(pipelineName);

        if (existing)
        {
            if (existing.hasBooted)
            {
                if (pipelineName === CONST.MULTI_PIPELINE && !this._multiPipelineExplicit)
                {
                    this._multiPipeline = existing;
                }
                else if (pipelineName === CONST.MOBILE_PIPELINE && !this._mobilePipelineExplicit)
                {
                    this._mobilePipeline = existing;
                }
            }

            return existing;
        }

        if (!this._lazyBuiltIns || !this._lazyBuiltIns[pipelineName])
        {
            return undefined;
        }

        var PipelineClass = this.classes.get(pipelineName);

        if (!PipelineClass)
        {
            return undefined;
        }

        var instance = new PipelineClass({ game: this.game });
        var prevMaterializing = this._materializingBuiltIn;

        this._materializingBuiltIn = pipelineName;

        try
        {
            var added = this.add(pipelineName, instance);

            if (this._activeBootRollback && this._activeBootRollback.builtIns.indexOf(pipelineName) === -1)
            {
                this._activeBootRollback.builtIns.push(pipelineName);
            }

            return added;
        }
        catch (err)
        {
            instance.manager = null;

            if (typeof instance.destroy === 'function')
            {
                try
                {
                    instance.destroy();
                }
                catch (destroyErr)
                {
                    // Preserve original boot/resize failure if secondary cleanup throws.
                }
            }

            throw err;
        }
        finally
        {
            this._materializingBuiltIn = prevMaterializing;
        }
    },

    _registerConfigPipeline: function (pipelineName, pipelineClass, rollbackLog)
    {
        if (typeof pipelineClass !== 'function')
        {
            return;
        }

        var instance = new pipelineClass(this.game);
        var resolvedName = pipelineName || instance.name || pipelineClass.name;

        if (resolvedName)
        {
            instance.name = resolvedName;
        }

        if (instance.isPostFX)
        {
            if (resolvedName && !this.postPipelineClasses.has(resolvedName))
            {
                this.postPipelineClasses.set(resolvedName, pipelineClass);

                if (rollbackLog)
                {
                    rollbackLog.postClasses.push(resolvedName);
                }
            }

            if (typeof instance.destroy === 'function')
            {
                try
                {
                    instance.destroy();
                }
                catch (_probeCleanupErr)
                {
                    // Ignore destroy errors from unbooted PostFX probe instances.
                }
            }
        }
        else if (resolvedName && !this.pipelines.has(resolvedName) && !(this._lazyBuiltIns && this._lazyBuiltIns[resolvedName]))
        {
            try
            {
                var hadPrevClass = this.classes.has(resolvedName);
                var prevClass = hadPrevClass ? this.classes.get(resolvedName) : undefined;

                this.add(resolvedName, instance);
                this.classes.set(resolvedName, pipelineClass);

                if (rollbackLog)
                {
                    rollbackLog.pipelines.push(resolvedName);
                    rollbackLog.classes.push({
                        name: resolvedName,
                        hadPrev: hadPrevClass,
                        prev: prevClass
                    });
                }
            }
            catch (err)
            {
                instance.manager = null;

                if (typeof instance.destroy === 'function')
                {
                    try
                    {
                        instance.destroy();
                    }
                    catch (destroyErr)
                    {
                        // Preserve original registration failure if secondary cleanup throws.
                    }
                }

                throw err;
            }
        }
        else if (typeof instance.destroy === 'function')
        {
            try
            {
                instance.destroy();
            }
            catch (_dupProbeCleanupErr)
            {
                // Ignore destroy errors from unbooted duplicate/built-in probe instances.
            }
        }
    },

    boot: function (pipelineConfig, defaultPipeline, autoMobilePipeline)
    {
        var prevFrameInc = this.frameInc;
        var rollbackLog = {
            pipelines: [],
            builtIns: [],
            classes: [],
            postClasses: []
        };

        this._booting = true;
        this._activeBootRollback = rollbackLog;

        try
        {
            if (pipelineConfig && typeof pipelineConfig === 'object' && !Array.isArray(pipelineConfig))
            {
                var cfgFrameInc = pipelineConfig.frameInc;

                if (typeof cfgFrameInc === 'number' && Number.isFinite(cfgFrameInc) && cfgFrameInc >= 1)
                {
                    this.frameInc = Math.floor(cfgFrameInc);
                }
            }

            if (Array.isArray(pipelineConfig))
            {
                for (var i = 0; i < pipelineConfig.length; i++)
                {
                    var entry = pipelineConfig[i];

                    if (typeof entry === 'function')
                    {
                        this._registerConfigPipeline(undefined, entry, rollbackLog);
                    }
                    else if (entry && typeof entry === 'object' && typeof entry.pipeline === 'function')
                    {
                        this._registerConfigPipeline(entry.name, entry.pipeline, rollbackLog);
                    }
                }
            }
            else if (pipelineConfig && typeof pipelineConfig === 'object')
            {
                for (var pipelineName in pipelineConfig)
                {
                    if (!Object.prototype.hasOwnProperty.call(pipelineConfig, pipelineName))
                    {
                        continue;
                    }

                    this._registerConfigPipeline(pipelineName, pipelineConfig[pipelineName], rollbackLog);
                }
            }

            var useMobile = Boolean(autoMobilePipeline && !Device.os.desktop);
            var resolvedDefault = null;

            if (useMobile)
            {
                resolvedDefault = this._ensureBuiltIn(CONST.MOBILE_PIPELINE);
            }
            else if (defaultPipeline === undefined || defaultPipeline === null || defaultPipeline === '')
            {
                resolvedDefault = this._ensureBuiltIn(CONST.MULTI_PIPELINE);
            }
            else if (defaultPipeline === CONST.MULTI_PIPELINE || defaultPipeline === CONST.MOBILE_PIPELINE)
            {
                resolvedDefault = this._ensureBuiltIn(defaultPipeline);
            }
            else
            {
                resolvedDefault = this.get(defaultPipeline);
            }

            if (!resolvedDefault)
            {
                slimUnsupported.unsupported('PipelineManager.boot: defaultPipeline "' + String(defaultPipeline) + '"');
            }

            this.default = resolvedDefault;
            this._booted = true;
        }
        catch (err)
        {
            for (var r = rollbackLog.pipelines.length - 1; r >= 0; r--)
            {
                var addedName = rollbackLog.pipelines[r];
                var addedInst = this.pipelines.get(addedName);

                this.pipelines.delete(addedName);

                if (addedInst)
                {
                    if (this._multiPipeline === addedInst) { this._multiPipeline = null; }
                    if (this._mobilePipeline === addedInst) { this._mobilePipeline = null; }
                    if (this.current === addedInst) { this.current = null; }
                    if (this.previous === addedInst) { this.previous = null; }

                    addedInst.manager = null;

                    if (typeof addedInst.destroy === 'function')
                    {
                        try
                        {
                            addedInst.destroy();
                        }
                        catch (rollbackErr)
                        {
                            // Preserve original boot error if rollback cleanup throws.
                        }
                    }
                }
            }

            for (var b = rollbackLog.builtIns.length - 1; b >= 0; b--)
            {
                var builtInName = rollbackLog.builtIns[b];
                var builtInInst = this.pipelines.get(builtInName);

                this.pipelines.delete(builtInName);

                if (builtInInst)
                {
                    if (this._multiPipeline === builtInInst) { this._multiPipeline = null; }
                    if (this._mobilePipeline === builtInInst) { this._mobilePipeline = null; }
                    if (this.current === builtInInst) { this.current = null; }
                    if (this.previous === builtInInst) { this.previous = null; }

                    builtInInst.manager = null;

                    if (typeof builtInInst.destroy === 'function')
                    {
                        try
                        {
                            builtInInst.destroy();
                        }
                        catch (builtInRollbackErr)
                        {
                            // Preserve original boot error if built-in rollback cleanup throws.
                        }
                    }
                }

                if (this._lazyBuiltIns)
                {
                    this._lazyBuiltIns[builtInName] = true;
                }
            }

            for (var c = rollbackLog.classes.length - 1; c >= 0; c--)
            {
                var clsEntry = rollbackLog.classes[c];

                if (clsEntry.hadPrev)
                {
                    this.classes.set(clsEntry.name, clsEntry.prev);
                }
                else
                {
                    this.classes.delete(clsEntry.name);
                }
            }

            for (var p = 0; p < rollbackLog.postClasses.length; p++)
            {
                this.postPipelineClasses.delete(rollbackLog.postClasses[p]);
            }

            this.frameInc = prevFrameInc;
            this._booted = false;
            this.default = null;
            throw err;
        }
        finally
        {
            this._booting = false;
            this._activeBootRollback = null;
        }
    },

    setDefaultPipeline: function (pipeline)
    {
        var instance = this.get(pipeline);

        if (instance)
        {
            this.default = instance;
        }

        return instance;
    },

    add: function (name, pipeline)
    {
        if (pipeline.isPostFX)
        {
            console.warn(name + ' is a Post Pipeline. Use `addPostPipeline` instead');
            return;
        }

        var pipelines = this.pipelines;
        var renderer = this.renderer;
        var wasLazy = Boolean(this._lazyBuiltIns && this._lazyBuiltIns[name]);
        var isLazyExisting = Boolean((this._booted || this._booting) && wasLazy && this._materializingBuiltIn !== name);
        var isNew = !pipelines.has(name) && !isLazyExisting;

        if (isNew)
        {
            pipeline.name = name;
            pipeline.manager = this;

            pipelines.set(name, pipeline);
        }
        else
        {
            console.warn('Pipeline exists: ' + name);
        }

        try
        {
            if (!pipeline.hasBooted)
            {
                pipeline.boot();
            }

            if (renderer.width !== 0 && renderer.height !== 0 && !pipeline.isPreFX)
            {
                pipeline.resize(renderer.width, renderer.height);
            }
        }
        catch (err)
        {
            if (isNew)
            {
                pipelines.delete(name);
                pipeline.manager = null;

                if (this._multiPipeline === pipeline) { this._multiPipeline = null; }
                if (this._mobilePipeline === pipeline) { this._mobilePipeline = null; }
                if (this.current === pipeline) { this.current = null; }
                if (this.previous === pipeline) { this.previous = null; }

                if (this._lazyBuiltIns && wasLazy)
                {
                    this._lazyBuiltIns[name] = true;
                }
            }

            throw err;
        }

        if (isNew)
        {
            if (this._lazyBuiltIns)
            {
                delete this._lazyBuiltIns[name];
            }

            if (name === CONST.MULTI_PIPELINE && !this._multiPipelineExplicit)
            {
                this._multiPipeline = pipeline;
            }
            else if (name === CONST.MOBILE_PIPELINE && !this._mobilePipelineExplicit)
            {
                this._mobilePipeline = pipeline;
            }
        }

        return pipeline;
    },

    addPostPipeline: function (name, pipeline)
    {
        if (!this.postPipelineClasses.has(name))
        {
            this.postPipelineClasses.set(name, pipeline);
        }
    },

    flush: function ()
    {
        if (this.current && (!this.renderer || !this.renderer.contextLost))
        {
            this.current.flush();
        }
    },

    has: function (pipeline)
    {
        var pipelines = this.pipelines;

        if (!pipelines)
        {
            return false;
        }

        if (typeof pipeline === 'string')
        {
            return pipelines.has(pipeline) || Boolean((this._booted || this._booting) && this._lazyBuiltIns && this._lazyBuiltIns[pipeline]);
        }
        else if (pipelines.contains(pipeline))
        {
            return true;
        }

        return false;
    },

    get: function (pipeline)
    {
        var pipelines = this.pipelines;

        if (!pipelines)
        {
            return undefined;
        }

        if (typeof pipeline === 'string')
        {
            var found = pipelines.get(pipeline);

            if (found)
            {
                return found;
            }

            if ((this._booted || this._booting) && (pipeline === CONST.MULTI_PIPELINE || pipeline === CONST.MOBILE_PIPELINE))
            {
                return this._ensureBuiltIn(pipeline);
            }

            return undefined;
        }
        else if (pipelines.contains(pipeline))
        {
            return pipeline;
        }
    },

    getPostPipeline: function (pipeline, gameObject, config)
    {
        var pipelineClasses = this.postPipelineClasses;

        var instance;
        var pipelineName = '';
        var pipetype = typeof pipeline;

        if (pipetype === 'string' || pipetype === 'number')
        {
            instance = pipelineClasses.get(pipeline);
            pipelineName = pipeline;
        }
        else if (pipetype === 'function')
        {
            if (pipelineClasses.contains(pipeline))
            {
                instance = pipeline;
            }

            pipelineName = pipeline.name;
        }
        else if (pipetype === 'object' && pipeline !== null)
        {
            instance = pipelineClasses.get(pipeline.name);
            pipelineName = pipeline.name;
        }

        if (instance)
        {
            var newPipeline = new instance(this.game, config);

            newPipeline.name = pipelineName;

            if (gameObject)
            {
                newPipeline.gameObject = gameObject;
            }

            this.postPipelineInstances.push(newPipeline);

            return newPipeline;
        }
    },

    removePostPipeline: function (pipeline)
    {
        ArrayRemove(this.postPipelineInstances, pipeline);
    },

    remove: function (name, removeClass, removePostPipelineClass)
    {
        if (removeClass === undefined) { removeClass = true; }
        if (removePostPipelineClass === undefined) { removePostPipelineClass = true; }

        this.pipelines.delete(name);

        if (removeClass)
        {
            this.classes.delete(name);
        }

        if (removePostPipelineClass)
        {
            this.postPipelineClasses.delete(name);
        }

        if (this._lazyBuiltIns)
        {
            delete this._lazyBuiltIns[name];
        }

        if (name === CONST.MULTI_PIPELINE)
        {
            this._multiPipeline = null;
            this._multiPipelineExplicit = false;
        }
        else if (name === CONST.MOBILE_PIPELINE)
        {
            this._mobilePipeline = null;
            this._mobilePipelineExplicit = false;
        }
    },

    set: function (pipeline, gameObject, currentShader)
    {
        if (!pipeline || pipeline.isPostFX)
        {
            return;
        }

        if (!this.isCurrent(pipeline, currentShader))
        {
            this.flush();

            if (this.current)
            {
                this.current.unbind();
            }

            this.current = pipeline;

            pipeline.bind(currentShader);
        }

        pipeline.updateProjectionMatrix();
        pipeline.onBind(gameObject);

        return pipeline;
    },

    preBatch: function (gameObject)
    {
        if (gameObject && gameObject.hasPostPipeline)
        {
            this.flush();

            var pipelines = gameObject.postPipelines;

            for (var i = pipelines.length - 1; i >= 0; i--)
            {
                var pipeline = pipelines[i];

                if (pipeline.active)
                {
                    pipeline.preBatch(gameObject);
                }
            }
        }
    },

    postBatch: function (gameObject)
    {
        if (gameObject && gameObject.hasPostPipeline)
        {
            this.flush();

            var pipelines = gameObject.postPipelines;

            for (var i = 0; i < pipelines.length; i++)
            {
                var pipeline = pipelines[i];

                if (pipeline.active)
                {
                    pipeline.postBatch(gameObject);
                }
            }
        }
    },

    preBatchCamera: function (camera)
    {
        if (camera && camera.hasPostPipeline)
        {
            this.flush();

            var pipelines = camera.postPipelines;

            for (var i = pipelines.length - 1; i >= 0; i--)
            {
                var pipeline = pipelines[i];

                if (pipeline.active)
                {
                    pipeline.preBatch(camera);
                }
            }
        }
    },

    postBatchCamera: function (camera)
    {
        if (camera && camera.hasPostPipeline)
        {
            this.flush();

            var pipelines = camera.postPipelines;

            for (var i = 0; i < pipelines.length; i++)
            {
                var pipeline = pipelines[i];

                if (pipeline.active)
                {
                    pipeline.postBatch(camera);
                }
            }
        }
    },

    isCurrent: function (pipeline, currentShader)
    {
        var renderer = this.renderer;
        var current = this.current;

        if (current && !currentShader)
        {
            currentShader = current.currentShader;
        }

        return !(current !== pipeline || !currentShader || currentShader.program !== renderer.currentProgram);
    },

    forceZero: function ()
    {
        return Boolean(this.current && this.current.forceZero);
    },

    setMulti: function ()
    {
        return this.set(this.MULTI_PIPELINE);
    },

    restoreContext: function ()
    {
        var active = this.current || this.previous;

        this.pipelines.each(function (_, pipeline)
        {
            pipeline.restoreContext();
        });

        ArrayEach(this.postPipelineInstances, function (pipeline)
        {
            pipeline.restoreContext();
        });

        this.rebind(active);
    },

    rebind: function (pipeline)
    {
        if (pipeline === undefined && this.previous)
        {
            pipeline = this.previous;
        }

        var renderer = this.renderer;
        var gl = renderer.gl;

        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);

        if (renderer.hasActiveStencilMask())
        {
            gl.clear(gl.DEPTH_BUFFER_BIT);
        }
        else
        {
            gl.disable(gl.STENCIL_TEST);
            gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
        }

        gl.viewport(0, 0, renderer.width, renderer.height);

        renderer.currentProgram = null;

        renderer.setBlendMode(0, true);

        var vao = renderer.vaoExtension;

        if (vao)
        {
            vao.bindVertexArrayOES(null);
        }

        var entries = this.pipelines.entries;

        for (var key in entries)
        {
            if (Object.prototype.hasOwnProperty.call(entries, key))
            {
                entries[key].glReset = true;
            }
        }

        if (pipeline)
        {
            this.current = pipeline;

            pipeline.rebind();
        }
    },

    clear: function ()
    {
        var renderer = this.renderer;

        this.flush();

        if (this.current)
        {
            this.current.unbind();
            this.previous = this.current;
            this.current = null;
        }
        else
        {
            this.previous = null;
        }

        renderer.currentProgram = null;

        renderer.setBlendMode(0, true);

        var vao = renderer.vaoExtension;

        if (vao)
        {
            vao.bindVertexArrayOES(null);
        }
    },

    destroy: function ()
    {
        if (!this.pipelines)
        {
            return;
        }

        var firstError = null;
        var hasFirstError = false;

        try
        {
            this.flush();
        }
        catch (err)
        {
            firstError = err;
            hasFirstError = true;
        }

        var toDestroy = [];

        this.pipelines.each(function (_, pipeline)
        {
            toDestroy.push(pipeline);
        });

        var postToDestroy = this.postPipelineInstances ? this.postPipelineInstances.slice() : [];

        if (this.classes)
        {
            this.classes.clear();
        }
        if (this.postPipelineClasses)
        {
            this.postPipelineClasses.clear();
        }
        this.pipelines.clear();

        this.postPipelineInstances = [];
        this.renderTargets = [];

        this._booted = false;
        this._booting = false;
        this._activeBootRollback = null;
        this._lazyBuiltIns = null;
        this._materializingBuiltIn = null;
        this._multiPipelineExplicit = false;
        this._mobilePipelineExplicit = false;
        this.default = null;
        this.current = null;
        this.previous = null;
        this._multiPipeline = null;
        this._mobilePipeline = null;

        try
        {
            for (var i = 0; i < toDestroy.length; i++)
            {
                if (toDestroy[i] && typeof toDestroy[i].destroy === 'function')
                {
                    try
                    {
                        toDestroy[i].destroy();
                    }
                    catch (err)
                    {
                        if (!hasFirstError)
                        {
                            firstError = err;
                            hasFirstError = true;
                        }
                    }
                }
            }

            for (var j = 0; j < postToDestroy.length; j++)
            {
                if (postToDestroy[j] && typeof postToDestroy[j].destroy === 'function')
                {
                    try
                    {
                        postToDestroy[j].destroy();
                    }
                    catch (err)
                    {
                        if (!hasFirstError)
                        {
                            firstError = err;
                            hasFirstError = true;
                        }
                    }
                }
            }
        }
        finally
        {
            this.renderer = null;
            this.game = null;
            this.classes = null;
            this.postPipelineClasses = null;
            this.pipelines = null;
            this.BITMAPMASK_PIPELINE = null;
            this.UTILITY_PIPELINE = null;
            this.FX_PIPELINE = null;
        }

        if (hasFirstError)
        {
            throw firstError;
        }
    }

});

slimUnsupported.attachPruned(
    PipelineManager.prototype,
    'PipelineManager',
    'copyFrame copyToGame drawFrame blendFrames blendFramesAdditive clearFrame blitFrame copyFrameRect setUtility setFX getRenderTarget getSwapRenderTarget getAltSwapRenderTarget'
);

module.exports = PipelineManager;
