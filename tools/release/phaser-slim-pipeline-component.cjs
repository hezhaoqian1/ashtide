/**
 * Slim GameObjects.Components.Pipeline for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `gameobjects/components/Pipeline.js`:
 * 1. Inlines the 4-line recursive `deepCopy` helper, eliminating stock `utils/object/DeepCopy.js`
 *    (exclusively required by this component in slim builds).
 * 2. Preserves 100% live fields & methods (`defaultPipeline`, `pipeline`, `pipelineData`,
 *    `initPipeline`, `setPipeline`, `setPipelineData`, `resetPipeline`, `getPipelineName`).
 * 3. Fixes stock upstream TypeError crashes when `setPipelineData()` is called while
 *    `pipelineData` is `null`, when `initPipeline()`/`setPipeline()` is called after `scene` is
 *    cleared, or when `getPipelineName()` is called with `pipeline === undefined`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function deepCopy (v)
{
    if (typeof v !== 'object' || !v) return v;

    var out = Array.isArray(v) ? [] : {};

    for (var k in v) out[k] = deepCopy(v[k]);

    return out;
}

module.exports = {

    defaultPipeline: null,
    pipeline: null,
    pipelineData: null,

    initPipeline (pipeline)
    {
        this.pipelineData = {};

        var p = this.scene?.sys?.renderer?.pipelines;
        var inst = p?.get(pipeline === undefined ? p.default : pipeline);

        if (inst)
        {
            this.defaultPipeline = this.pipeline = inst;

            return true;
        }

        return false;
    },

    setPipeline (pipeline, pipelineData, copyData)
    {
        var p = this.scene?.sys?.renderer?.pipelines;

        if (p)
        {
            var inst = p.get(pipeline);

            if (inst) this.pipeline = inst;
            if (pipelineData) this.pipelineData = copyData ? deepCopy(pipelineData) : pipelineData;
        }

        return this;
    },

    setPipelineData (key, value)
    {
        var d = this.pipelineData;

        if (value === undefined)
        {
            if (d) delete d[key];
        }
        else
        {
            (d || (this.pipelineData = {}))[key] = value;
        }

        return this;
    },

    resetPipeline (resetData = false)
    {
        this.pipeline = this.defaultPipeline;

        if (resetData) this.pipelineData = {};

        return this.pipeline !== null;
    },

    getPipelineName ()
    {
        return this.pipeline ? this.pipeline.name : null;
    }

};
