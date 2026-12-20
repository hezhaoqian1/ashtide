/**
 * Slim GameObjects.Components.Visible mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`_visible: true`), enumerable/configurable
 * object-literal accessor (`visible`) toggling bit `1` on `this.renderFlags` with truthy/falsy
 * boolean coercion, and `setVisible(value)` returning `this`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {

    _visible: true,

    visible: {

        get ()
        {
            return this._visible;
        },

        set (value)
        {
            if ((this._visible = !!value))
            {
                this.renderFlags |= 1;
            }
            else
            {
                this.renderFlags &= ~1;
            }
        }

    },

    setVisible (value)
    {
        this.visible = value;

        return this;
    }

};
