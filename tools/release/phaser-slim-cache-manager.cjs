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

var CACHE_KEYS = [
    'binary',
    'bitmapFont',
    'json',
    'physics',
    'shader',
    'audio',
    'video',
    'text',
    'html',
    'obj',
    'tilemap',
    'xml'
];

function unsupportedCacheMethod (methodName)
{
    throw new Error(
        'Cache.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser CacheManager.'
    );
}

var EMPTY_ENTRIES_MAP = Object.freeze({
    entries: Object.freeze({}),
    size: 0,
    has: function () { return false; },
    get: function () { return undefined; },
    keys: function () { return []; },
    values: function () { return []; },
    clear: function () {}
});

var EMPTY_CACHE_EVENTS = Object.freeze({
    on: function () { return EMPTY_CACHE_EVENTS; },
    once: function () { return EMPTY_CACHE_EVENTS; },
    off: function () { return EMPTY_CACHE_EVENTS; },
    removeAllListeners: function () { return EMPTY_CACHE_EVENTS; }
});

var EMPTY_BASE_CACHE = Object.freeze({
    entries: EMPTY_ENTRIES_MAP,
    events: EMPTY_CACHE_EVENTS,
    has: function () { return false; },
    exists: function () { return false; },
    get: function () { return undefined; },
    getKeys: function () { return []; },
    add: function () { unsupportedCacheMethod('BaseCache.add'); },
    remove: function () { unsupportedCacheMethod('BaseCache.remove'); },
    destroy: function () {}
});

function CacheManager (game)
{
    this.game = game;

    for (var i = 0; i < CACHE_KEYS.length; i++)
    {
        this[CACHE_KEYS[i]] = EMPTY_BASE_CACHE;
    }

    this.custom = {};

    if (game && game.events && typeof game.events.once === 'function')
    {
        game.events.once('destroy', this.destroy, this);
    }
}

CacheManager.prototype.addCustom = function ()
{
    unsupportedCacheMethod('CacheManager.addCustom');
};

CacheManager.prototype.destroy = function ()
{
    if (this.game && this.game.events && typeof this.game.events.off === 'function')
    {
        this.game.events.off('destroy', this.destroy, this);
    }

    for (var i = 0; i < CACHE_KEYS.length; i++)
    {
        this[CACHE_KEYS[i]] = null;
    }

    this.custom = null;
    this.game = null;
};

module.exports = CacheManager;
