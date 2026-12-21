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

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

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

    if (parent && !Object.hasOwn(parent, 'sys') && this.events && typeof this.events.once === 'function')
    {
        this.events.once('destroy', this.destroy, this);
    }
}

DataManager.prototype = {

    constructor: DataManager,

    get (key)
    {
        return Array.isArray(key) ? new Array(key.length).fill(undefined) : undefined;
    },

    getAll () { return {}; },

    query (_search) { return {}; },

    has (_key) { return false; },

    each (_callback, _context) { return this; },

    setFreeze (value)
    {
        this._frozen = Boolean(value);

        return this;
    },

    reset ()
    {
        this.list = {};
        this.values = {};
        this._frozen = false;

        return this;
    },

    destroy ()
    {
        var ev = this.events;

        this.parent = this.events = null;
        this.reset();

        if (ev && typeof ev.off === 'function')
        {
            ev.off('changedata');
            ev.off('setdata');
            ev.off('removedata');
            ev.off('destroy', this.destroy, this);
        }
    }

};

slimUnsupported.attachPruned(
    DataManager.prototype,
    'Data.DataManager',
    'set inc toggle merge pop remove'
);

Object.defineProperties(DataManager.prototype, {
    freeze: {
        enumerable: true,
        configurable: true,
        get () { return this._frozen; },
        set (value) { this._frozen = Boolean(value); }
    },
    count: {
        enumerable: true,
        configurable: true,
        get () { return 0; }
    }
});

module.exports = DataManager;
