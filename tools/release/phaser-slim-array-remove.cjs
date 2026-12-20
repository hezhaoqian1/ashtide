/**
 * Slim Utils.Array.Remove helper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 semantics for both the single-item fast path (returns removed
 * `item` or `null`, defaults `context = array` only when `context === undefined`) and the
 * array-of-items reverse walk (`item.length - 1` down to `0`, returns `removed` array, invokes
 * `callback.call(context, entry)` after each in-place removal) while sharing a zero-GC in-place
 * shift helper that eliminates the single-caller `SpliceOne.js` CommonJS wrapper.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function removeOne (array, entry, callback, context)
{
    var index = array.indexOf(entry);

    if (!~index)
    {
        return 0;
    }

    var len = array.length - 1;

    while (index < len)
    {
        array[index] = array[++index];
    }

    array.length = len;

    if (callback)
    {
        callback.call(context, entry);
    }

    return 1;
}

var Remove = (array, item, callback, context) =>
{
    if (context === undefined)
    {
        context = array;
    }

    if (!Array.isArray(item))
    {
        return removeOne(array, item, callback, context) ? item : null;
    }

    var i = item.length;
    var removed = [];

    while (i--)
    {
        var entry = item[i];

        if (removeOne(array, entry, callback, context))
        {
            removed.push(entry);
        }
    }

    return removed;
};

module.exports = Remove;
