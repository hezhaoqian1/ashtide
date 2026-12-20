/**
 * Slim GameObjects.Components.BlendMode mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`_blendMode` defaulting to `BlendModes.NORMAL` = 0),
 * enumerable/configurable object-literal accessor (`blendMode`), exact string-key lookup via
 * `BlendModes[value]`, `| 0` integer coercion, `>= -1` (`SKIP_CHECK`) guard, and `setBlendMode`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var BlendModes = require('phaser/src/renderer/BlendModes.js');

module.exports = {

    _blendMode: 0,

    blendMode: {

        get ()
        {
            return this._blendMode;
        },

        set (value)
        {
            if ((value = (typeof value === 'string' ? BlendModes[value] : value) | 0) >= -1)
            {
                this._blendMode = value;
            }
        }

    },

    setBlendMode (value)
    {
        this.blendMode = value;

        return this;
    }

};
