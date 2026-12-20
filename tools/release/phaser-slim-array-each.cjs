/**
 * Slim Utils.Array.Each helper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 semantics: arity 3, reusable `args = [ null, ...rest ]`
 * forwarding via `callback.apply(context, args)`, live `array.length` traversal, and returning
 * `array` while replacing the manual `arguments` copy loop with ES2022 rest parameters.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Each = (array, callback, context, ...rest) =>
{
    var args = [ null, ...rest ];

    for (var i = 0; i < array.length;)
    {
        args[0] = array[i++];
        callback.apply(context, args);
    }

    return array;
};

module.exports = Each;
