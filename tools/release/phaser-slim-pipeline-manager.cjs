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

function safeDestroy (instance, detach)
{
    if (detach && instance)
    {
        instance.manager = null;
    }

    if (instance && typeof instance.destroy === 'function')
    {
        try
        {
            instance.destroy();
        }
        catch (_err)
        {
            // Preserve original error if secondary cleanup throws.
        }
    }
}

function clearPipelineRefs (mgr, inst)
{
    if (mgr._multiPipeline === inst) { mgr._multiPipeline = null; }
    if (mgr._mobilePipeline === inst) { mgr._mobilePipeline = null; }
    if (mgr.current === inst) { mgr.current = null; }
    if (mgr.previous === inst) { mgr.previous = null; }
}

function syncBuiltInCache (mgr, name, inst)
{
    if (name === CONST.MULTI_PIPELINE && !mgr._multiPipelineExplicit)
    {
        mgr._multiPipeline = inst;
    }
    else if (name === CONST.MOBILE_PIPELINE && !mgr._mobilePipelineExplicit)
    {
        mgr._mobilePipeline = inst;
    }
}

function makeBuiltInAccessor (constName, cacheProp, explicitProp)
{
    return {
        get: function ()
        {
            if (this[explicitProp] || this[cacheProp])
            {
                return this[cacheProp];
            }

            if ((this._booted || this._booting) && this.pipelines && this._lazyBuiltIns && this._lazyBuiltIns[constName])
            {
                return this._ensureBuiltIn(constName) || null;
            }

            return null;
        },

        set: function (value)
        {
            this[cacheProp] = value;
            this[explicitProp] = true;
        }
    };
}

function rollbackPipelines (mgr, names, restoreLazy)
{
    for (var i = names.length - 1; i >= 0; i--)
    {
        var name = names[i];
        var inst = mgr.pipelines.get(name);

        mgr.pipelines.delete(name);

        if (inst)
        {
            clearPipelineRefs(mgr, inst);
            safeDestroy(inst, true);
        }

        if (restoreLazy && mgr._lazyBuiltIns)
        {
            mgr._lazyBuiltIns[name] = true;
        }
    }
}

function runPostBatch (mgr, target, isPost)
{
    if (target && target.hasPostPipeline)
    {
        mgr.flush();

        var pipelines = target.postPipelines;
        var i;
        var pipeline;

        if (isPost)
        {
            for (i = 0; i < pipelines.length; i++)
            {
                pipeline = pipelines[i];

                if (pipeline && pipeline.active)
                {
                    pipeline.postBatch(target);
                }
            }
        }
        else
        {
            for (i = pipelines.length - 1; i >= 0; i--)
            {
                pipeline = pipelines[i];

                if (pipeline && pipeline.active)
                {
                    pipeline.preBatch(target);
                }
            }
        }
    }
}

function resetRendererBindings (renderer)
{
    renderer.currentProgram = null;
    renderer.setBlendMode(0, true);

    var vao = renderer.vaoExtension;

    if (vao)
    {
        vao.bindVertexArrayOES(null);
    }
}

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
        this.renderTargets = [];

        this.default = this.current = this.previous = this._activeBootRollback =
            this._multiPipeline = this._mobilePipeline = this.BITMAPMASK_PIPELINE =
            this.UTILITY_PIPELINE = this.FX_PIPELINE = this.fullFrame1 = this.fullFrame2 =
            this.halfFrame1 = this.halfFrame2 = this._materializingBuiltIn = null;

        this._booted = this._booting = this._multiPipelineExplicit = this._mobilePipelineExplicit = false;

        this.maxDimension = this.targetIndex = 0;
        this.frameInc = 32;

        this._lazyBuiltIns = Object.create(null);
        this._lazyBuiltIns[CONST.MULTI_PIPELINE] = true;
        this._lazyBuiltIns[CONST.MOBILE_PIPELINE] = true;
    },

    MULTI_PIPELINE: makeBuiltInAccessor(CONST.MULTI_PIPELINE, '_multiPipeline', '_multiPipelineExplicit'),

    MOBILE_PIPELINE: makeBuiltInAccessor(CONST.MOBILE_PIPELINE, '_mobilePipeline', '_mobilePipelineExplicit'),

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
                syncBuiltInCache(this, pipelineName, existing);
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
            safeDestroy(instance, true);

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

            safeDestroy(instance, false);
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
                safeDestroy(instance, true);

                throw err;
            }
        }
        else
        {
            safeDestroy(instance, false);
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
                var cfgFrameInc = pipelineConfig.frameInc;

                if (typeof cfgFrameInc === 'number' && Number.isFinite(cfgFrameInc) && cfgFrameInc >= 1)
                {
                    this.frameInc = Math.floor(cfgFrameInc);
                }

                for (var pipelineName in pipelineConfig)
                {
                    if (Object.prototype.hasOwnProperty.call(pipelineConfig, pipelineName))
                    {
                        this._registerConfigPipeline(pipelineName, pipelineConfig[pipelineName], rollbackLog);
                    }
                }
            }

            var targetName = (autoMobilePipeline && !Device.os.desktop)
                ? CONST.MOBILE_PIPELINE
                : ((defaultPipeline === undefined || defaultPipeline === null || defaultPipeline === '')
                    ? CONST.MULTI_PIPELINE
                    : defaultPipeline);
            var resolvedDefault = (targetName === CONST.MULTI_PIPELINE || targetName === CONST.MOBILE_PIPELINE)
                ? this._ensureBuiltIn(targetName)
                : this.get(targetName);

            if (!resolvedDefault)
            {
                slimUnsupported.unsupported('PipelineManager.boot: defaultPipeline "' + String(defaultPipeline) + '"');
            }

            this.default = resolvedDefault;
            this._booted = true;
        }
        catch (err)
        {
            rollbackPipelines(this, rollbackLog.pipelines, false);
            rollbackPipelines(this, rollbackLog.builtIns, true);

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
                clearPipelineRefs(this, pipeline);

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

            syncBuiltInCache(this, name, pipeline);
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
        runPostBatch(this, gameObject, false);
    },

    postBatch: function (gameObject)
    {
        runPostBatch(this, gameObject, true);
    },

    preBatchCamera: function (camera)
    {
        runPostBatch(this, camera, false);
    },

    postBatchCamera: function (camera)
    {
        runPostBatch(this, camera, true);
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

        resetRendererBindings(renderer);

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

        resetRendererBindings(renderer);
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

        var postInsts = this.postPipelineInstances;

        if (postInsts)
        {
            for (var j = 0; j < postInsts.length; j++)
            {
                toDestroy.push(postInsts[j]);
            }
        }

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

        this._booted = this._booting = this._multiPipelineExplicit = this._mobilePipelineExplicit = false;
        this._activeBootRollback = this._lazyBuiltIns = this._materializingBuiltIn =
            this.default = this.current = this.previous = this._multiPipeline = this._mobilePipeline = null;

        try
        {
            for (var i = 0; i < toDestroy.length; i++)
            {
                var item = toDestroy[i];

                if (item && typeof item.destroy === 'function')
                {
                    try
                    {
                        item.destroy();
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
            this.renderer = this.game = this.classes = this.postPipelineClasses =
                this.pipelines = this.BITMAPMASK_PIPELINE = this.UTILITY_PIPELINE = this.FX_PIPELINE = null;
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
