/**
 * Slim GameObjects.Components.Depth mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`_depth`), enumerable/configurable object-literal
 * accessor (`depth`), and all methods (`setDepth`, `setToTop`, `setToBack`, `setAbove`,
 * `setBelow`) while guarding detached/destroyed `displayList` / `getDisplayList` calls and
 * sharing the display-list reorder wrapper.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var ArrayUtils = require('./phaser-slim-array-utils.cjs');

function reorder (fn, needTarget)
{
    return needTarget
        ? function (gameObject)
        {
            var list = this.getDisplayList?.();

            if (list && gameObject) fn(list, this, gameObject);

            return this;
        }
        : function ()
        {
            var list = this.getDisplayList?.();

            if (list) fn(list, this);

            return this;
        };
}

module.exports = {

    _depth: 0,

    depth: {

        get ()
        {
            return this._depth;
        },

        set (value)
        {
            this.displayList?.queueDepthSort?.();
            this._depth = value;
        }

    },

    setDepth (value)
    {
        this.depth = value === undefined ? 0 : value;

        return this;
    },

    setToTop: reorder(ArrayUtils.BringToTop),
    setToBack: reorder(ArrayUtils.SendToBack),
    setAbove: reorder(ArrayUtils.MoveAbove, 1),
    setBelow: reorder(ArrayUtils.MoveBelow, 1)

};
