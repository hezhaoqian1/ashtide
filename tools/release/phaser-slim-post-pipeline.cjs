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

var PostPipeline = {

    hasPostPipeline: false,
    postPipelines: null,
    postPipelineData: null,
    preFX: null,
    postFX: null,

    initPostPipeline: function (preFX)
    {
        this.postPipelines = [];
        this.postPipelineData = {};
        this.postFX = new FX(this, true);

        if (preFX)
        {
            this.preFX = new FX(this, false);
        }
    },

    setPostPipeline: function ()
    {
        throw new Error(
            'GameObjects.Components.PostPipeline.setPostPipeline is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser PostFX pipelines.'
        );
    },

    setPostPipelineData: function (key, value)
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

    getPostPipeline: function ()
    {
        return [];
    },

    resetPostPipeline: function (resetData)
    {
        var pipelines = this.postPipelines;

        if (Array.isArray(pipelines))
        {
            for (var i = 0; i < pipelines.length; i++)
            {
                if (pipelines[i] && typeof pipelines[i].destroy === 'function')
                {
                    pipelines[i].destroy();
                }
            }
        }

        this.postPipelines = [];
        this.hasPostPipeline = false;

        if (resetData)
        {
            this.postPipelineData = {};
        }
    },

    removePostPipeline: function ()
    {
        return this;
    },

    clearFX: function ()
    {
        if (this.preFX)
        {
            this.preFX.clear();
        }

        if (this.postFX)
        {
            this.postFX.clear();
        }

        return this;
    }

};

module.exports = PostPipeline;
