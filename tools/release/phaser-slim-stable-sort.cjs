/**
 * Slim Utils.Array.StableSort for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide targets ES2022 where native `Array.prototype.sort` is guaranteed stable by spec
 * (ES2019+), avoiding stock Phaser's pre-ES2019 merge-sort fallback and `device` import.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function defaultCompare (a, b)
{
    return String(a).localeCompare(b);
}

var StableSort = function (array, compare)
{
    if (!array || array.length < 2)
    {
        return array;
    }

    return array.sort(compare === undefined ? defaultCompare : compare);
};

module.exports = StableSort;
