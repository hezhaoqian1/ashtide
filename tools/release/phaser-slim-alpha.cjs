/**
 * Slim GameObjects.Components.Alpha mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`_alpha`, `_alphaTL`, `_alphaTR`, `_alphaBL`,
 * `_alphaBR`), methods (`clearAlpha`, `setAlpha`), enumerable/configurable object-literal
 * accessors (`alpha`, `alphaTopLeft`, `alphaTopRight`, `alphaBottomLeft`, `alphaBottomRight`),
 * exact `Clamp(v, 0, 1)` semantics (including `NaN`/`0`/`<0`/`>1`), and `renderFlags` bit `2`
 * masking while deduplicating the four corner accessors and clamp calls.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Clamp = require('phaser/src/math/Clamp.js');

function cornerAlpha (key)
{
    return {

        get ()
        {
            return this[key];
        },

        set (value)
        {
            if ((this[key] = Clamp(value, 0, 1)) !== 0)
            {
                this.renderFlags |= 2;
            }
        }

    };
}

module.exports = {

    _alpha: 1,
    _alphaTL: 1,
    _alphaTR: 1,
    _alphaBL: 1,
    _alphaBR: 1,

    clearAlpha ()
    {
        return this.setAlpha(1);
    },

    setAlpha (topLeft, topRight, bottomLeft, bottomRight)
    {
        if (topLeft === undefined) topLeft = 1;

        if (topRight === undefined)
        {
            this.alpha = topLeft;
        }
        else
        {
            this._alphaTL = Clamp(topLeft, 0, 1);
            this._alphaTR = Clamp(topRight, 0, 1);
            this._alphaBL = Clamp(bottomLeft, 0, 1);
            this._alphaBR = Clamp(bottomRight, 0, 1);
        }

        return this;
    },

    alpha: {

        get ()
        {
            return this._alpha;
        },

        set (value)
        {
            var v = Clamp(value, 0, 1);

            this._alpha = this._alphaTL = this._alphaTR = this._alphaBL = this._alphaBR = v;

            if (v === 0)
            {
                this.renderFlags &= ~2;
            }
            else
            {
                this.renderFlags |= 2;
            }
        }

    },

    alphaTopLeft: cornerAlpha('_alphaTL'),
    alphaTopRight: cornerAlpha('_alphaTR'),
    alphaBottomLeft: cornerAlpha('_alphaBL'),
    alphaBottomRight: cornerAlpha('_alphaBR')

};
