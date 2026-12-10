/**
 * Slim WebGL PipelineManager replacement for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide renders exclusively via Graphics, Image, and Text using MultiPipeline (desktop) /
 * MobilePipeline (mobile) / SinglePipeline without PreFX, PostFX, Lights, Rope, BitmapMask,
 * or UtilityPipeline shaders.
 *
 * Compared to stock Phaser 3.90 PipelineManager.js, this:
 * 1. Excludes 14 PostFX pipelines + FX shaders, FXPipeline, UtilityPipeline (5 shaders),
 *    LightPipeline, PointLightPipeline, RopePipeline, and BitmapMaskPipeline from the bundle.
 * 2. Eliminates 55 idle WebGL framebuffer/render-target allocations on WebGL boot
 *    (51 PreFX RenderTargets + 4 UtilityPipeline RenderTargets) and 9 unused shader compiles.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/renderer/webgl/pipelines/const.js');
var CustomMap = require('phaser/src/structs/Map.js');
var Device = require('phaser/src/device/index.js');
var MobilePipeline = require('phaser/src/renderer/webgl/pipelines/MobilePipeline.js');
var MultiPipeline = require('phaser/src/renderer/webgl/pipelines/MultiPipeline.js');
var SinglePipeline = require('phaser/src/renderer/webgl/pipelines/SinglePipeline.js');
var ArrayEach = require('phaser/src/utils/array/Each.js');
var ArrayRemove = require('phaser/src/utils/array/Remove.js');

function unsupportedSlimPipelineMethod (methodName)
{
    throw new Error(
        'PipelineManager.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser FX/Utility pipelines.'
    );
}

var PipelineManager = new Class({

    initialize:

    function PipelineManager (renderer)
    {
        this.game = renderer.game;
        this.renderer = renderer;

        this.classes = new CustomMap([
            [ CONST.MULTI_PIPELINE, MultiPipeline ],
            [ CONST.SINGLE_PIPELINE, SinglePipeline ],
            [ CONST.MOBILE_PIPELINE, MobilePipeline ]
        ]);

        this.postPipelineClasses = new CustomMap();
        this.pipelines = new CustomMap();
        this.postPipelineInstances = [];

        this.default = null;
        this.current = null;
        this.previous = null;

        this.MULTI_PIPELINE = null;
        this.BITMAPMASK_PIPELINE = null;
        this.UTILITY_PIPELINE = null;
        this.MOBILE_PIPELINE = null;
        this.FX_PIPELINE = null;

        this.fullFrame1 = null;
        this.fullFrame2 = null;
        this.halfFrame1 = null;
        this.halfFrame2 = null;

        this.renderTargets = [];
        this.maxDimension = 0;
        this.frameInc = 32;
        this.targetIndex = 0;
    },

    boot: function (pipelineConfig, defaultPipeline, autoMobilePipeline)
    {
        var _this = this;
        var game = this.game;

        this.classes.each(function (pipelineName, PipelineClass)
        {
            _this.add(pipelineName, new PipelineClass({ game: game }));
        });

        this.MULTI_PIPELINE = this.get(CONST.MULTI_PIPELINE);
        this.MOBILE_PIPELINE = this.get(CONST.MOBILE_PIPELINE);

        if (pipelineConfig && typeof pipelineConfig === 'object')
        {
            for (var pipelineName in pipelineConfig)
            {
                if (!Object.prototype.hasOwnProperty.call(pipelineConfig, pipelineName))
                {
                    continue;
                }

                var pipelineClass = pipelineConfig[pipelineName];

                if (typeof pipelineClass !== 'function')
                {
                    continue;
                }

                var instance = new pipelineClass(game);
                instance.name = pipelineName;

                if (instance.isPostFX)
                {
                    this.postPipelineClasses.set(pipelineName, pipelineClass);
                }
                else if (!this.has(pipelineName))
                {
                    this.classes.set(pipelineName, pipelineClass);
                    this.add(pipelineName, instance);
                }
            }
        }

        if (defaultPipeline === undefined)
        {
            this.default = this.MULTI_PIPELINE;
        }
        else
        {
            this.default = this.get(defaultPipeline);

            if (!this.default)
            {
                throw new Error(
                    'PipelineManager.boot: defaultPipeline "' + String(defaultPipeline) +
                    '" is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable pruned Phaser pipelines.'
                );
            }
        }

        if (autoMobilePipeline && !Device.os.desktop)
        {
            this.default = this.MOBILE_PIPELINE;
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

        if (!pipelines.has(name))
        {
            pipeline.name = name;
            pipeline.manager = this;

            pipelines.set(name, pipeline);
        }
        else
        {
            console.warn('Pipeline exists: ' + name);
        }

        if (!pipeline.hasBooted)
        {
            pipeline.boot();
        }

        if (renderer.width !== 0 && renderer.height !== 0 && !pipeline.isPreFX)
        {
            pipeline.resize(renderer.width, renderer.height);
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
        if (this.current)
        {
            this.current.flush();
        }
    },

    has: function (pipeline)
    {
        var pipelines = this.pipelines;

        if (typeof pipeline === 'string')
        {
            return pipelines.has(pipeline);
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

        if (typeof pipeline === 'string')
        {
            return pipelines.get(pipeline);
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

    copyFrame: function ()
    {
        unsupportedSlimPipelineMethod('copyFrame');
    },

    copyToGame: function ()
    {
        unsupportedSlimPipelineMethod('copyToGame');
    },

    drawFrame: function ()
    {
        unsupportedSlimPipelineMethod('drawFrame');
    },

    blendFrames: function ()
    {
        unsupportedSlimPipelineMethod('blendFrames');
    },

    blendFramesAdditive: function ()
    {
        unsupportedSlimPipelineMethod('blendFramesAdditive');
    },

    clearFrame: function ()
    {
        unsupportedSlimPipelineMethod('clearFrame');
    },

    blitFrame: function ()
    {
        unsupportedSlimPipelineMethod('blitFrame');
    },

    copyFrameRect: function ()
    {
        unsupportedSlimPipelineMethod('copyFrameRect');
    },

    forceZero: function ()
    {
        return Boolean(this.current && this.current.forceZero);
    },

    setMulti: function ()
    {
        return this.set(this.MULTI_PIPELINE);
    },

    setUtility: function ()
    {
        unsupportedSlimPipelineMethod('setUtility');
    },

    setFX: function ()
    {
        unsupportedSlimPipelineMethod('setFX');
    },

    restoreContext: function ()
    {
        this.rebind();

        this.pipelines.each(function (_, pipeline)
        {
            pipeline.restoreContext();
        });

        ArrayEach(this.postPipelineInstances, function (pipeline)
        {
            pipeline.restoreContext();
        });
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

    getRenderTarget: function ()
    {
        unsupportedSlimPipelineMethod('getRenderTarget');
    },

    getSwapRenderTarget: function ()
    {
        unsupportedSlimPipelineMethod('getSwapRenderTarget');
    },

    getAltSwapRenderTarget: function ()
    {
        unsupportedSlimPipelineMethod('getAltSwapRenderTarget');
    },

    destroy: function ()
    {
        this.flush();

        if (this.classes)
        {
            this.classes.clear();
        }
        if (this.postPipelineClasses)
        {
            this.postPipelineClasses.clear();
        }
        if (this.pipelines)
        {
            this.pipelines.clear();
        }

        this.postPipelineInstances = [];
        this.renderTargets = [];

        this.renderer = null;
        this.game = null;
        this.classes = null;
        this.postPipelineClasses = null;
        this.pipelines = null;
        this.default = null;
        this.current = null;
        this.previous = null;
        this.MULTI_PIPELINE = null;
        this.BITMAPMASK_PIPELINE = null;
        this.UTILITY_PIPELINE = null;
        this.MOBILE_PIPELINE = null;
        this.FX_PIPELINE = null;
    }

});

module.exports = PipelineManager;
