/**
 * Slim Renderer.WebGL data-type constants for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compactly generates all 7 stock `{ enum, size }` descriptors (`BYTE` 0x1400 through
 * `FLOAT` 0x1406) with 100% key-for-key and value-for-value parity with stock
 * `renderer/webgl/const.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var WEBGL_CONST = {};

'BYTE UNSIGNED_BYTE SHORT UNSIGNED_SHORT INT UNSIGNED_INT FLOAT'.split(' ').forEach((key, i) =>
{
    WEBGL_CONST[key] = { enum: 0x1400 + i, size: i < 2 ? 1 : (i < 4 ? 2 : 4) };
});

module.exports = WEBGL_CONST;
