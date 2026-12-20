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
        this._booted = false;
        this._destroyed = false;

        if (game && game.events && typeof game.events.once === 'function')
        {
            game.events.once(GameEvents.BOOT, this.boot, this);
        }
    },

    boot: function ()
    {
        var s = this;

        if (s._destroyed || s._booted || !s.game)
        {
            return;
        }

        s._booted = true;
        s.textureManager = s.game.textures || null;

        if (s.game.events && typeof s.game.events.once === 'function')
        {
            s.game.events.once(GameEvents.DESTROY, s.destroy, s);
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
        var s = this;

        if (s._destroyed)
        {
            return;
        }

        s._destroyed = true;

        var g = slimUnsupported.createGuard();

        try
        {
            g.off(s.game && s.game.events, [
                GameEvents.BOOT, s.boot,
                GameEvents.DESTROY, s.destroy
            ], s);

            g.run(s.anims && s.anims.clear, s.anims);
            g.run(s.mixes && s.mixes.clear, s.mixes);
            g.run(s.removeAllListeners, s);
        }
        finally
        {
            s.textureManager = s.game = null;
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    AnimationManager.prototype,
    'AnimationManager',
    'add addMix create createFromAseprite fromJSON generateFrameNames generateFrameNumbers play staggerPlay'
);

module.exports = AnimationManager;
