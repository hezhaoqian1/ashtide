/**
 * Slim GameObjects.Components.Flip mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`flipX`, `flipY`) and all six methods
 * (`toggleFlipX`, `toggleFlipY`, `setFlipX`, `setFlipY`, `setFlip`, `resetFlip`)
 * using concise ES2022 method syntax.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {

    flipX: false,
    flipY: false,

    toggleFlipX ()
    {
        this.flipX = !this.flipX;

        return this;
    },

    toggleFlipY ()
    {
        this.flipY = !this.flipY;

        return this;
    },

    setFlipX (value)
    {
        this.flipX = value;

        return this;
    },

    setFlipY (value)
    {
        this.flipY = value;

        return this;
    },

    setFlip (x, y)
    {
        this.flipX = x;
        this.flipY = y;

        return this;
    },

    resetFlip ()
    {
        this.flipX = false;
        this.flipY = false;

        return this;
    }

};
