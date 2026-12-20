/**
 * Slim CacheManager stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Stock `cache/CacheManager.js` allocates 12 idle `BaseCache` instances (each allocating a
 * `Structs.Map` and `EventEmitter`) during `new Phaser.Game()` boot even when Phaser's Loader
 * is unused. Ashtide generates all procedural textures and WebAudio buffers without Phaser Loader
 * or `game.cache`.
 *
 * This stub eliminates all 12 idle `BaseCache` boot allocations and prunes `BaseCache.js` +
 * `cache/events/*` (5 files) while preserving the exact slot layout, read-only queries,
 * `GameEvents.DESTROY` teardown, and fail-loudly write/custom-cache guards.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var CACHE_KEYS = 'binary bitmapFont json physics shader audio video text html obj tilemap xml'.split(' ');

function noop () {}
function returnFalse () { return false; }
function returnEmpty () { return []; }
function returnEvents () { return EMPTY_CACHE_EVENTS; }

var EMPTY_ENTRIES_MAP = Object.freeze({
    entries: Object.freeze({}),
    size: 0,
    has: returnFalse,
    get: noop,
    keys: returnEmpty,
    values: returnEmpty,
    clear: noop
});

var EMPTY_CACHE_EVENTS = Object.freeze({
    on: returnEvents,
    once: returnEvents,
    off: returnEvents,
    removeAllListeners: returnEvents
});

var EMPTY_BASE_CACHE = Object.freeze(slimUnsupported.attachPruned({
    entries: EMPTY_ENTRIES_MAP,
    events: EMPTY_CACHE_EVENTS,
    has: returnFalse,
    exists: returnFalse,
    get: noop,
    getKeys: returnEmpty,
    destroy: noop
}, 'Cache.BaseCache', 'add remove'));

function CacheManager (game)
{
    this.game = game;

    for (var k of CACHE_KEYS)
    {
        this[k] = EMPTY_BASE_CACHE;
    }

    this.custom = {};

    if (game && game.events && typeof game.events.once === 'function')
    {
        game.events.once('destroy', this.destroy, this);
    }
}

slimUnsupported.attachPruned(CacheManager.prototype, 'Cache.CacheManager', 'addCustom');

CacheManager.prototype.destroy = function ()
{
    if (this.game && this.game.events && typeof this.game.events.off === 'function')
    {
        this.game.events.off('destroy', this.destroy, this);
    }

    for (var k of CACHE_KEYS)
    {
        this[k] = null;
    }

    this.custom = this.game = null;
};

module.exports = CacheManager;
