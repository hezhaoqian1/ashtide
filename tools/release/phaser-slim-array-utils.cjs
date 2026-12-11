/**
 * Slim Utils.Array barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Within Ashtide's slim module graph, `phaser/src/utils/array/index.js` is required
 * exclusively by `structs/List.js` and `gameobjects/components/Depth.js`.
 * Stock `utils/array/index.js` statically pulls in all 12 `utils/array/matrix/*` modules
 * plus 13 unused helpers (`FindClosestInSorted`, `Flatten`, `NumberArray`, `NumberArrayStep`,
 * `QuickSelect`, `Range`, `RemoveRandomElement`, `RotateLeft`, `RotateRight`, `SortByDigits`,
 * etc.).
 *
 * This barrel preserves the exact 20 array helpers referenced by `List.js` and `Depth.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
    Add: require('phaser/src/utils/array/Add.js'),
    AddAt: require('phaser/src/utils/array/AddAt.js'),
    BringToTop: require('phaser/src/utils/array/BringToTop.js'),
    CountAllMatching: require('phaser/src/utils/array/CountAllMatching.js'),
    GetAll: require('phaser/src/utils/array/GetAll.js'),
    GetFirst: require('phaser/src/utils/array/GetFirst.js'),
    GetRandom: require('phaser/src/utils/array/GetRandom.js'),
    MoveAbove: require('phaser/src/utils/array/MoveAbove.js'),
    MoveBelow: require('phaser/src/utils/array/MoveBelow.js'),
    MoveDown: require('phaser/src/utils/array/MoveDown.js'),
    MoveTo: require('phaser/src/utils/array/MoveTo.js'),
    MoveUp: require('phaser/src/utils/array/MoveUp.js'),
    Remove: require('phaser/src/utils/array/Remove.js'),
    RemoveAt: require('phaser/src/utils/array/RemoveAt.js'),
    RemoveBetween: require('phaser/src/utils/array/RemoveBetween.js'),
    Replace: require('phaser/src/utils/array/Replace.js'),
    SendToBack: require('phaser/src/utils/array/SendToBack.js'),
    SetAll: require('phaser/src/utils/array/SetAll.js'),
    Shuffle: require('phaser/src/utils/array/Shuffle.js'),
    Swap: require('phaser/src/utils/array/Swap.js')
};
