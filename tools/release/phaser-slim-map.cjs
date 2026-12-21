/**
 * Slim Structs.Map implementation for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Replaces stock `phaser/src/structs/Map.js` (used solely by slim PipelineManager and
 * AnimationManager) while preserving the full `entries`, `size`, `setAll`, `set`, `get`,
 * `has`, `delete`, `clear`, `keys`, `values`, `getArray`, `each`, `contains`, and `merge`
 * contract (with null-prototype `entries` to prevent `__proto__` corruption), while failing
 * loudly on pruned `dump()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var hasOwn = Object.hasOwn;

function SlimMap (elements)
{
    this.entries = Object.create(null);
    this.size = 0;
    this.setAll(elements);
}

SlimMap.prototype = {

    constructor: SlimMap,

    setAll (elements)
    {
        if (Array.isArray(elements))
        {
            for (var i = 0; i < elements.length; i++)
            {
                this.set(elements[i][0], elements[i][1]);
            }
        }

        return this;
    },

    set (key, value)
    {
        if (!this.has(key))
        {
            this.size++;
        }

        this.entries[key] = value;

        return this;
    },

    get (key)
    {
        if (this.has(key))
        {
            return this.entries[key];
        }
    },

    has (key)
    {
        return hasOwn(this.entries, key);
    },

    delete (key)
    {
        if (this.has(key))
        {
            delete this.entries[key];
            this.size--;
        }

        return this;
    },

    clear ()
    {
        var entries = this.entries;

        for (var key of Object.keys(entries))
        {
            delete entries[key];
        }

        this.size = 0;

        return this;
    },

    keys ()
    {
        return Object.keys(this.entries);
    },

    values ()
    {
        return Object.values(this.entries);
    },

    getArray ()
    {
        return this.values();
    },

    each (callback)
    {
        var entries = this.entries;

        for (var key in entries)
        {
            if (hasOwn(entries, key) && callback(key, entries[key]) === false)
            {
                break;
            }
        }

        return this;
    },

    contains (value)
    {
        var entries = this.entries;

        for (var key in entries)
        {
            if (hasOwn(entries, key) && entries[key] === value)
            {
                return true;
            }
        }

        return false;
    },

    merge (map, override)
    {
        if (override === undefined) { override = false; }

        if (!map || !map.entries)
        {
            return this;
        }

        var source = map.entries;

        for (var key in source)
        {
            if (hasOwn(source, key) && (override || !this.has(key)))
            {
                this.set(key, source[key]);
            }
        }

        return this;
    },

    dump: slimUnsupported.makePruned('Structs.Map.dump')

};

module.exports = SlimMap;
