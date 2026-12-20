/**
 * Slim Structs.List for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Required by `gameobjects/DisplayList.js`. Preserves all DisplayList-used operations
 * (`add`, `getAt`, `getIndex`, `sort`, `remove`, `removeAll`, `bringToTop`, `sendToBack`,
 * `moveAbove`, `moveBelow`, `reverse`, `exists`, `each`, `shutdown`, `destroy`, and
 * `length`/`first`/`last`/`next`/`previous` accessors) while failing loudly on pruned helpers.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var ArrayUtils = require('./phaser-slim-array-utils.cjs');
var Class = require('phaser/src/utils/Class.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var StableSort = require('./phaser-slim-stable-sort.cjs');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function addUnique (array, item, callback, context)
{
    if (!Array.isArray(item))
    {
        if (array.indexOf(item) === -1)
        {
            array.push(item);

            if (callback)
            {
                callback.call(context, item);
            }

            return item;
        }

        return null;
    }

    var itemLength = item.length - 1;

    while (itemLength >= 0)
    {
        if (array.indexOf(item[itemLength]) !== -1)
        {
            item.splice(itemLength, 1);
        }

        itemLength--;
    }

    itemLength = item.length;

    if (itemLength === 0)
    {
        return null;
    }

    for (var i = 0; i < itemLength; i++)
    {
        var entry = item[i];

        if (array.indexOf(entry) === -1)
        {
            array.push(entry);

            if (callback)
            {
                callback.call(context, entry);
            }
        }
    }

    return item;
}

function teardown (self, isDestroy)
{
    try
    {
        self.removeAll();
    }
    finally
    {
        if (self.list)
        {
            self.list.length = 0;
        }

        if (isDestroy)
        {
            self.parent = self.addCallback = self.removeCallback = null;
        }
        else
        {
            self.list = [];
        }
    }
}

var List = new Class({

    initialize:

    function List (parent)
    {
        this.parent = parent;
        this.list = [];
        this.position = 0;
        this.addCallback = this.removeCallback = NOOP;
        this._sortKey = '';
    },

    add (child, skipCallback)
    {
        return addUnique(this.list, child, skipCallback ? null : this.addCallback, this);
    },

    getAt (index)
    {
        return this.list[index];
    },

    getIndex (child)
    {
        return this.list.indexOf(child);
    },

    sort (property, handler)
    {
        if (property)
        {
            StableSort(this.list, handler || ((childA, childB) => childA[property] - childB[property]));
        }

        return this;
    },

    moveAbove (child1, child2)
    {
        return ArrayUtils.MoveAbove(this.list, child1, child2);
    },

    moveBelow (child1, child2)
    {
        return ArrayUtils.MoveBelow(this.list, child1, child2);
    },

    remove (child, skipCallback)
    {
        return skipCallback
            ? ArrayUtils.Remove(this.list, child)
            : ArrayUtils.Remove(this.list, child, this.removeCallback, this);
    },

    removeAll (skipCallback)
    {
        var s = this;

        if (!s.list)
        {
            return s;
        }

        var hasErr = false;
        var firstErr;
        var i = s.list.length;

        while (i--)
        {
            if (s.list && i < s.list.length)
            {
                try
                {
                    s.remove(s.list[i], skipCallback);
                }
                catch (err)
                {
                    if (!hasErr)
                    {
                        hasErr = true;
                        firstErr = err;
                    }
                }
            }
        }

        if (hasErr)
        {
            throw firstErr;
        }

        return s;
    },

    bringToTop (child)
    {
        return ArrayUtils.BringToTop(this.list, child);
    },

    sendToBack (child)
    {
        return ArrayUtils.SendToBack(this.list, child);
    },

    reverse ()
    {
        this.list.reverse();

        return this;
    },

    exists (child)
    {
        return this.list.indexOf(child) > -1;
    },

    each (callback, context)
    {
        var args = [ null ];

        for (var i = 2; i < arguments.length; i++)
        {
            args.push(arguments[i]);
        }

        for (i = 0; i < this.list.length; i++)
        {
            args[0] = this.list[i];
            callback.apply(context, args);
        }
    },

    shutdown ()
    {
        teardown(this, false);
    },

    destroy ()
    {
        teardown(this, true);
    },

    length: {
        get () { return this.list.length; }
    },

    first: {
        get ()
        {
            this.position = 0;
            return this.list.length > 0 ? this.list[0] : null;
        }
    },

    last: {
        get ()
        {
            if (this.list.length > 0)
            {
                this.position = this.list.length - 1;
                return this.list[this.position];
            }
            return null;
        }
    },

    next: {
        get ()
        {
            if (this.position < this.list.length)
            {
                this.position++;
                return this.list[this.position];
            }
            return null;
        }
    },

    previous: {
        get ()
        {
            if (this.position > 0)
            {
                this.position--;
                return this.list[this.position];
            }
            return null;
        }
    }

});

slimUnsupported.attachPruned(
    List.prototype,
    'Structs.List',
    'addAt getByName getRandom getFirst getAll count swap moveTo removeAt removeBetween moveUp moveDown shuffle replace setAll'
);

module.exports = List;
