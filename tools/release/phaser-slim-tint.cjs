/**
 * Slim GameObjects.Components.Tint mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`tintTopLeft`, `tintTopRight`, `tintBottomLeft`,
 * `tintBottomRight`, `tintFill`), enumerable/configurable object-literal accessors (`tint`,
 * read-only `isTinted`), and all methods (`clearTint`, `setTint`, `setTintFill`) while
 * sharing the `0xffffff` constant and using concise ES2022 syntax.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var WHITE = 0xffffff;

module.exports = {

    tintTopLeft: WHITE,
    tintTopRight: WHITE,
    tintBottomLeft: WHITE,
    tintBottomRight: WHITE,
    tintFill: false,

    clearTint ()
    {
        return this.setTint(WHITE);
    },

    setTint (topLeft, topRight, bottomLeft, bottomRight)
    {
        if (topLeft === undefined) topLeft = WHITE;

        if (topRight === undefined)
        {
            topRight = bottomLeft = bottomRight = topLeft;
        }

        this.tintTopLeft = topLeft;
        this.tintTopRight = topRight;
        this.tintBottomLeft = bottomLeft;
        this.tintBottomRight = bottomRight;
        this.tintFill = false;

        return this;
    },

    setTintFill (topLeft, topRight, bottomLeft, bottomRight)
    {
        this.setTint(topLeft, topRight, bottomLeft, bottomRight);
        this.tintFill = true;

        return this;
    },

    tint: {

        get ()
        {
            return this.tintTopLeft;
        },

        set (value)
        {
            this.setTint(value, value, value, value);
        }

    },

    isTinted: {

        get ()
        {
            return (
                this.tintFill ||
                this.tintTopLeft !== WHITE ||
                this.tintTopRight !== WHITE ||
                this.tintBottomLeft !== WHITE ||
                this.tintBottomRight !== WHITE
            );
        }

    }

};
