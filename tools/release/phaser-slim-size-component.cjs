/**
 * Slim GameObjects.Components.Size mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Intercepts `gameobjects/components/Size.js` (NOT `structs/Size.js`, handled by
 * `phaser-slim-size.cjs`). Reuses `width`, `height`, `setSize`, and `setDisplaySize` from
 * `phaser-slim-computed-size.cjs` while preserving 100% stock Phaser 3.90 `_sizeComponent`,
 * enumerable/configurable frame-based `Math.abs` accessors (`displayWidth`, `displayHeight`),
 * and `setSizeToFrame` (including `input.hitArea` sync when `!input.customHitArea`).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var ComputedSize = require('./phaser-slim-computed-size.cjs');

function frameDim (scaleKey, frameKey)
{
    return {

        get ()
        {
            return Math.abs(this[scaleKey] * this.frame[frameKey]);
        },

        set (value)
        {
            this[scaleKey] = value / this.frame[frameKey];
        }

    };
}

module.exports = Object.assign({}, ComputedSize, {

    _sizeComponent: true,

    displayWidth: frameDim('scaleX', 'realWidth'),
    displayHeight: frameDim('scaleY', 'realHeight'),

    setSizeToFrame (frame)
    {
        frame ||= this.frame;

        this.width = frame.realWidth;
        this.height = frame.realHeight;

        var input = this.input;

        if (input && !input.customHitArea)
        {
            input.hitArea.width = this.width;
            input.hitArea.height = this.height;
        }

        return this;
    }

});
