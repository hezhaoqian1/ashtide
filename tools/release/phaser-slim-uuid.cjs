/**
 * Slim Utils.String.UUID for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Generates RFC4122 version 4 compliant UUIDs (`xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`,
 * version nibble `4` and variant nibble `[89ab]`) using `Math.random()` with exact
 * `Function.length === 0` and `name === 'UUID'` in a smaller footprint.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var UUID = function ()
{
    return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
        (c ^ Math.random() * 16 >> c / 4).toString(16)
    );
};

module.exports = UUID;
