/**
 * Slim Utils.Objects.GetValue for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 lookup semantics: null/undefined/number guards,
 * top-level `source` then `altSource` precedence, dot-path traversal preserving falsy
 * leaf values (`0`, `''`, `false`, `null`, `undefined`, `NaN`), `altSource` fallback
 * when `source` misses at any depth, and `Object.create(null)`-safe own-property checks.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var has = Object.hasOwn;
var MISS = {};

function walk (obj, keys)
{
    for (var k of keys)
    {
        if (!obj || !has(obj, k))
        {
            return MISS;
        }

        obj = obj[k];
    }

    return obj;
}

function GetValue (source, key, defaultValue, altSource)
{
    if ((!source && !altSource) || typeof source === 'number')
    {
        return defaultValue;
    }

    if (source && has(source, key))
    {
        return source[key];
    }

    if (altSource && has(altSource, key))
    {
        return altSource[key];
    }

    if (key.includes('.'))
    {
        var keys = key.split('.');
        var val = walk(source, keys);

        return val !== MISS ? val : (val = walk(altSource, keys)) !== MISS ? val : defaultValue;
    }

    return defaultValue;
}

module.exports = GetValue;
