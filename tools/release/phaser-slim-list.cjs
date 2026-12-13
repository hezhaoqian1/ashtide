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

function unsupportedSlimList (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Structs.List.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser Structs.List.'
    );
}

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

var List = new Class({

    initialize:

    function List (parent)
    {
        this.parent = parent;
        this.list = [];
        this.position = 0;
        this.addCallback = NOOP;
        this.removeCallback = NOOP;
        this._sortKey = '';
    },

    add: function (child, skipCallback)
    {
        return addUnique(this.list, child, skipCallback ? null : this.addCallback, this);
    },

    addAt: function () { unsupportedSlimList('addAt'); },

    getAt: function (index)
    {
        return this.list[index];
    },

    getIndex: function (child)
    {
        return this.list.indexOf(child);
    },

    sort: function (property, handler)
    {
        if (!property)
        {
            return this;
        }

        if (handler === undefined)
        {
            handler = function (childA, childB)
            {
                return childA[property] - childB[property];
            };
        }

        StableSort(this.list, handler);

        return this;
    },

    getByName: function () { unsupportedSlimList('getByName'); },
    getRandom: function () { unsupportedSlimList('getRandom'); },
    getFirst: function () { unsupportedSlimList('getFirst'); },
    getAll: function () { unsupportedSlimList('getAll'); },
    count: function () { unsupportedSlimList('count'); },
    swap: function () { unsupportedSlimList('swap'); },
    moveTo: function () { unsupportedSlimList('moveTo'); },

    moveAbove: function (child1, child2)
    {
        return ArrayUtils.MoveAbove(this.list, child1, child2);
    },

    moveBelow: function (child1, child2)
    {
        return ArrayUtils.MoveBelow(this.list, child1, child2);
    },

    remove: function (child, skipCallback)
    {
        if (skipCallback)
        {
            return ArrayUtils.Remove(this.list, child);
        }

        return ArrayUtils.Remove(this.list, child, this.removeCallback, this);
    },

    removeAt: function () { unsupportedSlimList('removeAt'); },
    removeBetween: function () { unsupportedSlimList('removeBetween'); },

    removeAll: function (skipCallback)
    {
        var i = this.list.length;

        while (i--)
        {
            this.remove(this.list[i], skipCallback);
        }

        return this;
    },

    bringToTop: function (child)
    {
        return ArrayUtils.BringToTop(this.list, child);
    },

    sendToBack: function (child)
    {
        return ArrayUtils.SendToBack(this.list, child);
    },

    moveUp: function () { unsupportedSlimList('moveUp'); },
    moveDown: function () { unsupportedSlimList('moveDown'); },

    reverse: function ()
    {
        this.list.reverse();

        return this;
    },

    shuffle: function () { unsupportedSlimList('shuffle'); },
    replace: function () { unsupportedSlimList('replace'); },

    exists: function (child)
    {
        return (this.list.indexOf(child) > -1);
    },

    setAll: function () { unsupportedSlimList('setAll'); },

    each: function (callback, context)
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

    shutdown: function ()
    {
        this.removeAll();
        this.list = [];
    },

    destroy: function ()
    {
        this.removeAll();
        this.parent = null;
        this.addCallback = null;
        this.removeCallback = null;
    },

    length: {
        get: function () { return this.list.length; }
    },

    first: {
        get: function ()
        {
            this.position = 0;
            return this.list.length > 0 ? this.list[0] : null;
        }
    },

    last: {
        get: function ()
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
        get: function ()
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
        get: function ()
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

module.exports = List;
