/**
 * Slim Utils.Objects.GetFastValue for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 top-level lookup semantics (`Function.length === 3`,
 * `name === 'GetFastValue'`, falsy/number/string rejection, inherited-property rejection,
 * `undefined` fallback to `defaultValue`, falsy-value retention) while using `Object.hasOwn`
 * for `Object.create(null)` safety in a smaller footprint.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var GetFastValue = function (source, key, defaultValue)
{
    return source && typeof source !== 'string' && Object.hasOwn(source, key) && source[key] !== undefined ? source[key] : defaultValue;
};

module.exports = GetFastValue;
