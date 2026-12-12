/**
 * Slim DataManager stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Phaser's `Game` unconditionally instantiates `this.registry = new DataManager(this, new EventEmitter())`
 * and `GameObject` references `DataManager` lazily. Ashtide manages all game state and meta progression
 * in `src/sim/` and `src/meta/` without using `game.registry` or `GameObject.setData`.
 *
 * This stub preserves the exact `parent`, `events`, `list`, `values`, `_frozen`, `freeze`, `count`,
 * safe read/reset/destroy lifecycle while pruning `data/DataManager.js` + `data/events/*` (7 files)
 * and failing loudly on any write mutation.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function unsupportedDataManagerMethod (methodName)
{
    throw new Error(
        'Data.DataManager.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser DataManager mutations.'
    );
}

function DataManager (parent, eventEmitter)
{
    this.parent = parent;
    this.events = eventEmitter;

    if (!eventEmitter && parent)
    {
        this.events = (parent.events) ? parent.events : parent;
    }

    this.list = {};
    this.values = {};
    this._frozen = false;

    if (parent && !Object.prototype.hasOwnProperty.call(parent, 'sys') && this.events && typeof this.events.once === 'function')
    {
        this.events.once('destroy', this.destroy, this);
    }
}

DataManager.prototype.get = function (key)
{
    if (Array.isArray(key))
    {
        var out = [];

        for (var i = 0; i < key.length; i++)
        {
            out.push(undefined);
        }

        return out;
    }

    return undefined;
};

DataManager.prototype.getAll = function ()
{
    return {};
};

DataManager.prototype.query = function ()
{
    return {};
};

DataManager.prototype.has = function ()
{
    return false;
};

DataManager.prototype.each = function ()
{
    return this;
};

DataManager.prototype.set = function () { unsupportedDataManagerMethod('set'); };
DataManager.prototype.inc = function () { unsupportedDataManagerMethod('inc'); };
DataManager.prototype.toggle = function () { unsupportedDataManagerMethod('toggle'); };
DataManager.prototype.merge = function () { unsupportedDataManagerMethod('merge'); };
DataManager.prototype.pop = function () { unsupportedDataManagerMethod('pop'); };
DataManager.prototype.remove = function () { unsupportedDataManagerMethod('remove'); };

DataManager.prototype.setFreeze = function (value)
{
    this._frozen = Boolean(value);

    return this;
};

DataManager.prototype.reset = function ()
{
    this.list = {};
    this.values = {};
    this._frozen = false;

    return this;
};

DataManager.prototype.destroy = function ()
{
    this.reset();

    if (this.events && typeof this.events.off === 'function')
    {
        this.events.off('changedata');
        this.events.off('setdata');
        this.events.off('removedata');
        this.events.off('destroy', this.destroy, this);
    }

    this.parent = null;
};

Object.defineProperty(DataManager.prototype, 'freeze', {
    get: function ()
    {
        return this._frozen;
    },
    set: function (value)
    {
        this._frozen = Boolean(value);
    }
});

Object.defineProperty(DataManager.prototype, 'count', {
    get: function ()
    {
        return 0;
    }
});

module.exports = DataManager;
