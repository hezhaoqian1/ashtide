/**
 * Slim Utils.Array barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Within Ashtide's slim module graph, `phaser/src/utils/array/index.js` is required only
 * by `gameobjects/components/Depth.js` and `phaser-slim-list.cjs`.
 * Preserves exact stock Phaser 3.90 semantics for BringToTop, SendToBack, MoveAbove, MoveBelow,
 * and Remove while pruning unused array/matrix helpers.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Remove = require('phaser/src/utils/array/Remove.js');

function BringToTop (array, item)
{
    var currentIndex = array.indexOf(item);

    if (currentIndex !== -1 && currentIndex < array.length)
    {
        array.splice(currentIndex, 1);
        array.push(item);
    }

    return item;
}

function SendToBack (array, item)
{
    var currentIndex = array.indexOf(item);

    if (currentIndex !== -1 && currentIndex > 0)
    {
        array.splice(currentIndex, 1);
        array.unshift(item);
    }

    return item;
}

function MoveAbove (array, item1, item2)
{
    if (item1 === item2)
    {
        return array;
    }

    var currentIndex = array.indexOf(item1);
    var baseIndex = array.indexOf(item2);

    if (currentIndex < 0 || baseIndex < 0)
    {
        throw new Error('Supplied items must be elements of the same array');
    }

    if (currentIndex > baseIndex)
    {
        return array;
    }

    array.splice(currentIndex, 1);
    baseIndex = array.indexOf(item2);
    array.splice(baseIndex + 1, 0, item1);

    return array;
}

function MoveBelow (array, item1, item2)
{
    if (item1 === item2)
    {
        return array;
    }

    var currentIndex = array.indexOf(item1);
    var baseIndex = array.indexOf(item2);

    if (currentIndex < 0 || baseIndex < 0)
    {
        throw new Error('Supplied items must be elements of the same array');
    }

    if (currentIndex < baseIndex)
    {
        return array;
    }

    array.splice(currentIndex, 1);

    if (baseIndex === 0)
    {
        array.unshift(item1);
    }
    else
    {
        array.splice(baseIndex, 0, item1);
    }

    return array;
}

module.exports = {
    BringToTop: BringToTop,
    MoveAbove: MoveAbove,
    MoveBelow: MoveBelow,
    Remove: Remove,
    SendToBack: SendToBack
};
