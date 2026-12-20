/**
 * Slim GameObjects.Components.ComputedSize mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`width`, `height`), enumerable/configurable
 * object-literal accessors (`displayWidth`, `displayHeight` without `Math.abs`), and methods
 * (`setSize`, `setDisplaySize`) while deduplicating the two dimension accessors.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function dim (scaleKey, sizeKey)
{
    return {

        get ()
        {
            return this[scaleKey] * this[sizeKey];
        },

        set (value)
        {
            this[scaleKey] = value / this[sizeKey];
        }

    };
}

module.exports = {

    width: 0,
    height: 0,

    displayWidth: dim('scaleX', 'width'),
    displayHeight: dim('scaleY', 'height'),

    setSize (width, height)
    {
        this.width = width;
        this.height = height;

        return this;
    },

    setDisplaySize (width, height)
    {
        this.displayWidth = width;
        this.displayHeight = height;

        return this;
    }

};
