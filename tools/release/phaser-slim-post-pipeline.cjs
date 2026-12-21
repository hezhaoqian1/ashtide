/**
 * Slim GameObjects.Components.PostPipeline mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves the exact GameObject and Camera construction/teardown contract
 * (`hasPostPipeline`, `postPipelines`, `postPipelineData`, `preFX`, `postFX`,
 * `initPostPipeline`, `setPostPipelineData`, `getPostPipeline`, `resetPostPipeline`,
 * `removePostPipeline`, `clearFX`) while failing loudly if `setPostPipeline` is invoked
 * in slim mode (where Phaser PostFX pipelines are pruned).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var FX = require('./phaser-slim-fx-stub.cjs');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var PostPipeline = {

    hasPostPipeline: false,
    postPipelines: null,
    postPipelineData: null,
    preFX: null,
    postFX: null,

    initPostPipeline (preFX)
    {
        this.postPipelines = [];
        this.postPipelineData = {};
        this.postFX = new FX(this, true);

        if (preFX)
        {
            this.preFX = new FX(this, false);
        }
    },

    setPostPipelineData (key, value)
    {
        if (!this.postPipelineData)
        {
            this.postPipelineData = {};
        }

        if (value === undefined)
        {
            delete this.postPipelineData[key];
        }
        else
        {
            this.postPipelineData[key] = value;
        }

        return this;
    },

    getPostPipeline (_pipeline) { return []; },

    resetPostPipeline (resetData)
    {
        var pipelines = Array.isArray(this.postPipelines) ? this.postPipelines.slice() : null;
        var g = slimUnsupported.createGuard();

        this.postPipelines = [];
        this.hasPostPipeline = false;

        if (resetData)
        {
            this.postPipelineData = {};
        }

        if (pipelines)
        {
            for (var p of pipelines)
            {
                if (p && typeof p.destroy === 'function')
                {
                    g.run(p.destroy, p);
                }
            }
        }

        g.rethrow();
    },

    removePostPipeline (_pipeline) { return this; },

    clearFX ()
    {
        var g = slimUnsupported.createGuard();

        if (this.preFX) { g.run(this.preFX.clear, this.preFX); }
        if (this.postFX) { g.run(this.postFX.clear, this.postFX); }

        g.rethrow();

        return this;
    }

};

slimUnsupported.attachPruned(PostPipeline, 'GameObjects.Components.PostPipeline', 'setPostPipeline');

module.exports = PostPipeline;
