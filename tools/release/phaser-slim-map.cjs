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

var hasOwn = Object.prototype.hasOwnProperty;

function SlimMap (elements)
{
    this.entries = Object.create(null);
    this.size = 0;
    this.setAll(elements);
}

SlimMap.prototype = {

    constructor: SlimMap,

    setAll: function (elements)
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

    set: function (key, value)
    {
        if (!this.has(key))
        {
            this.size++;
        }

        this.entries[key] = value;

        return this;
    },

    get: function (key)
    {
        if (this.has(key))
        {
            return this.entries[key];
        }
    },

    has: function (key)
    {
        return hasOwn.call(this.entries, key);
    },

    delete: function (key)
    {
        if (this.has(key))
        {
            delete this.entries[key];
            this.size--;
        }

        return this;
    },

    clear: function ()
    {
        var entries = this.entries;

        for (var key in entries)
        {
            if (hasOwn.call(entries, key))
            {
                delete entries[key];
            }
        }

        this.size = 0;

        return this;
    },

    keys: function ()
    {
        return Object.keys(this.entries);
    },

    values: function ()
    {
        var output = [];
        var entries = this.entries;

        for (var key in entries)
        {
            if (hasOwn.call(entries, key))
            {
                output.push(entries[key]);
            }
        }

        return output;
    },

    getArray: function ()
    {
        return this.values();
    },

    each: function (callback)
    {
        var entries = this.entries;

        for (var key in entries)
        {
            if (hasOwn.call(entries, key) && callback(key, entries[key]) === false)
            {
                break;
            }
        }

        return this;
    },

    contains: function (value)
    {
        var entries = this.entries;

        for (var key in entries)
        {
            if (hasOwn.call(entries, key) && entries[key] === value)
            {
                return true;
            }
        }

        return false;
    },

    merge: function (map, override)
    {
        if (override === undefined) { override = false; }

        if (!map || !map.entries)
        {
            return this;
        }

        var source = map.entries;

        for (var key in source)
        {
            if (hasOwn.call(source, key) && (override || !this.has(key)))
            {
                this.set(key, source[key]);
            }
        }

        return this;
    },

    dump: function ()
    {
        throw new Error(
            'Structs.Map.dump is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser Structs.Map.'
        );
    }

};

module.exports = SlimMap;
