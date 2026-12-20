/**
 * Slim GameObjects.Components.Origin mixin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 fields (`_originComponent`, `originX`, `originY`,
 * `_displayOriginX`, `_displayOriginY`), enumerable/configurable object-literal accessors
 * (`displayOriginX`, `displayOriginY`), and all methods (`setOrigin`, `setOriginFromFrame`,
 * `setDisplayOrigin`, `updateDisplayOrigin`) using concise ES2022 syntax.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {

    _originComponent: true,
    originX: 0.5,
    originY: 0.5,
    _displayOriginX: 0,
    _displayOriginY: 0,

    displayOriginX: {

        get ()
        {
            return this._displayOriginX;
        },

        set (value)
        {
            this.originX = (this._displayOriginX = value) / this.width;
        }

    },

    displayOriginY: {

        get ()
        {
            return this._displayOriginY;
        },

        set (value)
        {
            this.originY = (this._displayOriginY = value) / this.height;
        }

    },

    setOrigin (x, y)
    {
        if (x === undefined) x = 0.5;
        if (y === undefined) y = x;

        this.originX = x;
        this.originY = y;

        return this.updateDisplayOrigin();
    },

    setOriginFromFrame ()
    {
        var frame = this.frame;

        if (!frame || !frame.customPivot)
        {
            return this.setOrigin();
        }

        this.originX = frame.pivotX;
        this.originY = frame.pivotY;

        return this.updateDisplayOrigin();
    },

    setDisplayOrigin (x, y)
    {
        if (x === undefined) x = 0;
        if (y === undefined) y = x;

        this.displayOriginX = x;
        this.displayOriginY = y;

        return this;
    },

    updateDisplayOrigin ()
    {
        this._displayOriginX = this.originX * this.width;
        this._displayOriginY = this.originY * this.height;

        return this;
    }

};
