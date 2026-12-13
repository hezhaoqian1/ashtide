/**
 * Lightweight AnimationManager stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * `core/Game.js` unconditionally instantiates `this.anims = new AnimationManager(this)`,
 * hooks `BOOT` / `DESTROY`, and `PluginManager` injects `game.anims` onto `scene.sys.anims`
 * and `scene.anims`. Ashtide uses procedural Graphics/Image/Text rendering and never creates
 * or plays Phaser Sprite frame animations.
 *
 * This stub preserves the full EventEmitter + Game/Scene lifecycle contract (`anims`, `mixes`,
 * `globalTimeScale`, `paused`, `name`, `boot()`, `destroy()`, safe read/cleanup methods) while
 * excluding `Animation.js`, `AnimationFrame.js`, and 13 animation helper modules, and failing
 * loudly if any animation creation or playback API is invoked in slim mode.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CustomMap = require('./phaser-slim-map.cjs');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var GameEvents = require('phaser/src/core/events/index.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var AnimationManager = new Class({

    Extends: EventEmitter,

    initialize:

    function AnimationManager (game)
    {
        EventEmitter.call(this);

        this.game = game;
        this.textureManager = null;
        this.globalTimeScale = 1;
        this.anims = new CustomMap();
        this.mixes = new CustomMap();
        this.paused = false;
        this.name = 'AnimationManager';

        if (game && game.events && typeof game.events.once === 'function')
        {
            game.events.once(GameEvents.BOOT, this.boot, this);
        }
    },

    boot: function ()
    {
        if (this.game)
        {
            this.textureManager = this.game.textures || null;

            if (this.game.events && typeof this.game.events.once === 'function')
            {
                this.game.events.once(GameEvents.DESTROY, this.destroy, this);
            }
        }
    },

    exists: function ()
    {
        return false;
    },

    get: function ()
    {
        return undefined;
    },

    getMix: function ()
    {
        return 0;
    },

    getAnimsFromTexture: function ()
    {
        return [];
    },

    remove: function ()
    {
        return undefined;
    },

    removeMix: function ()
    {
        return this;
    },

    pauseAll: function ()
    {
        this.paused = true;

        return this;
    },

    resumeAll: function ()
    {
        this.paused = false;

        return this;
    },

    toJSON: function ()
    {
        return {
            anims: [],
            globalTimeScale: this.globalTimeScale
        };
    },

    destroy: function ()
    {
        this.anims.clear();
        this.mixes.clear();
        this.removeAllListeners();

        this.textureManager = null;
        this.game = null;
    }

});

slimUnsupported.attachPruned(
    AnimationManager.prototype,
    'AnimationManager',
    'add addMix create createFromAseprite fromJSON generateFrameNames generateFrameNumbers play staggerPlay'
);

module.exports = AnimationManager;
