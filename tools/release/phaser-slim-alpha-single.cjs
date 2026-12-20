/**
 * Slim GameObjects.Components.AlphaSingle mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`_alpha`), methods (`clearAlpha`, `setAlpha`),
 * enumerable/configurable object-literal accessor (`alpha`), exact `Clamp(v, 0, 1)` semantics
 * (including `NaN`/`0`/`<0`/`>1`), and `renderFlags` bit `2` masking.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Clamp = require('phaser/src/math/Clamp.js');

module.exports = {

    _alpha: 1,

    clearAlpha ()
    {
        return this.setAlpha(1);
    },

    setAlpha (value)
    {
        this.alpha = value === undefined ? 1 : value;

        return this;
    },

    alpha: {

        get ()
        {
            return this._alpha;
        },

        set (value)
        {
            if ((this._alpha = Clamp(value, 0, 1)) === 0)
            {
                this.renderFlags &= ~2;
            }
            else
            {
                this.renderFlags |= 2;
            }
        }

    }

};
