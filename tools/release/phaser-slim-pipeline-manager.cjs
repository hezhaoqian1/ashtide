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
        get ()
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

        set (value)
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
        var s = this;

        s.game = renderer.game;
        s.renderer = renderer;

        s.classes = new CustomMap([
            [ CONST.MULTI_PIPELINE, MultiPipeline ],
            [ CONST.MOBILE_PIPELINE, MobilePipeline ]
        ]);

        s.postPipelineClasses = new CustomMap();
        s.pipelines = new CustomMap();
        s.postPipelineInstances = [];
        s.renderTargets = [];

        s.default = s.current = s.previous = s._activeBootRollback =
            s._multiPipeline = s._mobilePipeline = s.BITMAPMASK_PIPELINE =
            s.UTILITY_PIPELINE = s.FX_PIPELINE = s.fullFrame1 = s.fullFrame2 =
            s.halfFrame1 = s.halfFrame2 = s._materializingBuiltIn = null;

        s._booted = s._booting = s._multiPipelineExplicit = s._mobilePipelineExplicit = false;

        s.maxDimension = s.targetIndex = 0;
        s.frameInc = 32;

        s._lazyBuiltIns = Object.create(null);
        s._lazyBuiltIns[CONST.MULTI_PIPELINE] = s._lazyBuiltIns[CONST.MOBILE_PIPELINE] = true;
    },

    MULTI_PIPELINE: makeBuiltInAccessor(CONST.MULTI_PIPELINE, '_multiPipeline', '_multiPipelineExplicit'),

    MOBILE_PIPELINE: makeBuiltInAccessor(CONST.MOBILE_PIPELINE, '_mobilePipeline', '_mobilePipelineExplicit'),

    _ensureBuiltIn (pipelineName)
    {
        var s = this;

        if (!s.pipelines)
        {
            return undefined;
        }

        var existing = s.pipelines.get(pipelineName);

        if (existing)
        {
            if (existing.hasBooted)
            {
                syncBuiltInCache(s, pipelineName, existing);
            }

            return existing;
        }

        if (!s._lazyBuiltIns || !s._lazyBuiltIns[pipelineName])
        {
            return undefined;
        }

        var PipelineClass = s.classes.get(pipelineName);

        if (!PipelineClass)
        {
            return undefined;
        }

        var instance = new PipelineClass({ game: s.game });
        var prevMaterializing = s._materializingBuiltIn;

        s._materializingBuiltIn = pipelineName;

        try
        {
            var added = s.add(pipelineName, instance);

            if (s._activeBootRollback && s._activeBootRollback.builtIns.indexOf(pipelineName) === -1)
            {
                s._activeBootRollback.builtIns.push(pipelineName);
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
            s._materializingBuiltIn = prevMaterializing;
        }
    },

    _registerConfigPipeline (pipelineName, pipelineClass, rollbackLog)
    {
        if (typeof pipelineClass !== 'function')
        {
            return;
        }

        var s = this;
        var instance = new pipelineClass(s.game);
        var resolvedName = pipelineName || instance.name || pipelineClass.name;

        if (resolvedName)
        {
            instance.name = resolvedName;
        }

        if (instance.isPostFX)
        {
            if (resolvedName && !s.postPipelineClasses.has(resolvedName))
            {
                s.postPipelineClasses.set(resolvedName, pipelineClass);

                if (rollbackLog)
                {
                    rollbackLog.postClasses.push(resolvedName);
                }
            }

            safeDestroy(instance, false);
        }
        else if (resolvedName && !s.pipelines.has(resolvedName) && !(s._lazyBuiltIns && s._lazyBuiltIns[resolvedName]))
        {
            try
            {
                var hadPrevClass = s.classes.has(resolvedName);
                var prevClass = hadPrevClass ? s.classes.get(resolvedName) : undefined;

                s.add(resolvedName, instance);
                s.classes.set(resolvedName, pipelineClass);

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

    boot (pipelineConfig, defaultPipeline, autoMobilePipeline)
    {
        var s = this;
        var prevFrameInc = s.frameInc;
        var rollbackLog = {
            pipelines: [],
            builtIns: [],
            classes: [],
            postClasses: []
        };

        s._booting = true;
        s._activeBootRollback = rollbackLog;

        try
        {
            if (Array.isArray(pipelineConfig))
            {
                for (var entry of pipelineConfig)
                {
                    if (typeof entry === 'function')
                    {
                        s._registerConfigPipeline(undefined, entry, rollbackLog);
                    }
                    else if (entry && typeof entry === 'object' && typeof entry.pipeline === 'function')
                    {
                        s._registerConfigPipeline(entry.name, entry.pipeline, rollbackLog);
                    }
                }
            }
            else if (pipelineConfig && typeof pipelineConfig === 'object')
            {
                var cfgFrameInc = pipelineConfig.frameInc;

                if (Number.isFinite(cfgFrameInc) && cfgFrameInc >= 1)
                {
                    s.frameInc = Math.floor(cfgFrameInc);
                }

                for (var pipelineName of Object.keys(pipelineConfig))
                {
                    s._registerConfigPipeline(pipelineName, pipelineConfig[pipelineName], rollbackLog);
                }
            }

            var targetName = (autoMobilePipeline && !Device.os.desktop)
                ? CONST.MOBILE_PIPELINE
                : ((defaultPipeline == null || defaultPipeline === '')
                    ? CONST.MULTI_PIPELINE
                    : defaultPipeline);
            var resolvedDefault = (targetName === CONST.MULTI_PIPELINE || targetName === CONST.MOBILE_PIPELINE)
                ? s._ensureBuiltIn(targetName)
                : s.get(targetName);

            if (!resolvedDefault)
            {
                slimUnsupported.unsupported('PipelineManager.boot: defaultPipeline "' + String(defaultPipeline) + '"');
            }

            s.default = resolvedDefault;
            s._booted = true;
        }
        catch (err)
        {
            rollbackPipelines(s, rollbackLog.pipelines, false);
            rollbackPipelines(s, rollbackLog.builtIns, true);

            for (var c = rollbackLog.classes.length - 1; c >= 0; c--)
            {
                var clsEntry = rollbackLog.classes[c];

                if (clsEntry.hadPrev)
                {
                    s.classes.set(clsEntry.name, clsEntry.prev);
                }
                else
                {
                    s.classes.delete(clsEntry.name);
                }
            }

            for (var postName of rollbackLog.postClasses)
            {
                s.postPipelineClasses.delete(postName);
            }

            s.frameInc = prevFrameInc;
            s._booted = false;
            s.default = null;
            throw err;
        }
        finally
        {
            s._booting = false;
            s._activeBootRollback = null;
        }
    },

    setDefaultPipeline (pipeline)
    {
        var instance = this.get(pipeline);

        if (instance)
        {
            this.default = instance;
        }

        return instance;
    },

    add (name, pipeline)
    {
        if (pipeline.isPostFX)
        {
            console.warn(name + ' is a Post Pipeline. Use `addPostPipeline` instead');
            return;
        }

        var s = this;
        var pipelines = s.pipelines;
        var renderer = s.renderer;
        var wasLazy = Boolean(s._lazyBuiltIns && s._lazyBuiltIns[name]);
        var isLazyExisting = Boolean((s._booted || s._booting) && wasLazy && s._materializingBuiltIn !== name);
        var isNew = !pipelines.has(name) && !isLazyExisting;

        if (isNew)
        {
            pipeline.name = name;
            pipeline.manager = s;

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
                clearPipelineRefs(s, pipeline);

                if (s._lazyBuiltIns && wasLazy)
                {
                    s._lazyBuiltIns[name] = true;
                }
            }

            throw err;
        }

        if (isNew)
        {
            if (s._lazyBuiltIns)
            {
                delete s._lazyBuiltIns[name];
            }

            syncBuiltInCache(s, name, pipeline);
        }

        return pipeline;
    },

    addPostPipeline (name, pipeline)
    {
        if (!this.postPipelineClasses.has(name))
        {
            this.postPipelineClasses.set(name, pipeline);
        }
    },

    flush ()
    {
        if (this.current && (!this.renderer || !this.renderer.contextLost))
        {
            this.current.flush();
        }
    },

    has (pipeline)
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

        return Boolean(pipelines.contains(pipeline));
    },

    get (pipeline)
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

    getPostPipeline (pipeline, gameObject, config)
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

    removePostPipeline (pipeline)
    {
        ArrayRemove(this.postPipelineInstances, pipeline);
    },

    remove (name, removeClass, removePostPipelineClass)
    {
        if (removeClass === undefined) { removeClass = true; }
        if (removePostPipelineClass === undefined) { removePostPipelineClass = true; }

        var s = this;

        s.pipelines.delete(name);

        if (removeClass)
        {
            s.classes.delete(name);
        }

        if (removePostPipelineClass)
        {
            s.postPipelineClasses.delete(name);
        }

        if (s._lazyBuiltIns)
        {
            delete s._lazyBuiltIns[name];
        }

        if (name === CONST.MULTI_PIPELINE)
        {
            s._multiPipeline = null;
            s._multiPipelineExplicit = false;
        }
        else if (name === CONST.MOBILE_PIPELINE)
        {
            s._mobilePipeline = null;
            s._mobilePipelineExplicit = false;
        }
    },

    set (pipeline, gameObject, currentShader)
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

    preBatch (gameObject)
    {
        runPostBatch(this, gameObject, false);
    },

    postBatch (gameObject)
    {
        runPostBatch(this, gameObject, true);
    },

    preBatchCamera (camera)
    {
        runPostBatch(this, camera, false);
    },

    postBatchCamera (camera)
    {
        runPostBatch(this, camera, true);
    },

    isCurrent (pipeline, currentShader)
    {
        var renderer = this.renderer;
        var current = this.current;

        if (current && !currentShader)
        {
            currentShader = current.currentShader;
        }

        return !(current !== pipeline || !currentShader || currentShader.program !== renderer.currentProgram);
    },

    forceZero ()
    {
        return Boolean(this.current && this.current.forceZero);
    },

    setMulti ()
    {
        return this.set(this.MULTI_PIPELINE);
    },

    restoreContext ()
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

    rebind (pipeline)
    {
        if (pipeline === undefined) { pipeline = this.previous; }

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
            if (Object.hasOwn(entries, key))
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

    clear ()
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

    destroy ()
    {
        var s = this;

        if (!s.pipelines)
        {
            return;
        }

        var g = slimUnsupported.createGuard();

        g.run(s.flush, s);

        var toDestroy = [];

        s.pipelines.each(function (_, pipeline)
        {
            toDestroy.push(pipeline);
        });

        if (s.postPipelineInstances)
        {
            toDestroy.push(...s.postPipelineInstances);
        }

        if (s.classes) { s.classes.clear(); }
        if (s.postPipelineClasses) { s.postPipelineClasses.clear(); }
        s.pipelines.clear();

        s.postPipelineInstances = [];
        s.renderTargets = [];

        s._booted = s._booting = s._multiPipelineExplicit = s._mobilePipelineExplicit = false;
        s._activeBootRollback = s._lazyBuiltIns = s._materializingBuiltIn =
            s.default = s.current = s.previous = s._multiPipeline = s._mobilePipeline = null;

        try
        {
            for (var item of toDestroy)
            {
                if (item)
                {
                    g.run(item.destroy, item);
                }
            }
        }
        finally
        {
            s.renderer = s.game = s.classes = s.postPipelineClasses =
                s.pipelines = s.BITMAPMASK_PIPELINE = s.UTILITY_PIPELINE = s.FX_PIPELINE = null;
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    PipelineManager.prototype,
    'PipelineManager',
    'copyFrame copyToGame drawFrame blendFrames blendFramesAdditive clearFrame blitFrame copyFrameRect setUtility setFX getRenderTarget getSwapRenderTarget getAltSwapRenderTarget'
);

module.exports = PipelineManager;
