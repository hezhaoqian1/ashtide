/**
 * Slim Plugins.PluginManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide uses only Phaser's core built-in Scene/Global plugins registered in `PluginCache`
 * and never installs custom runtime plugins, custom GameObject types, or Loader file types.
 *
 * Compared to stock Phaser 3.90 `plugins/PluginManager.js` (~8.1 kB unminified), this:
 * 1. Drops `loader/FileTypesManager.js` and dynamic global/scene plugin installation bloat.
 * 2. Preserves exact `boot()`, `addToScene()`, `getDefaultScenePlugins()`, and idempotent
 *    `destroy()` contracts for core Game & Scene.Systems wiring.
 * 3. Fails loudly if custom plugin config arrays or dynamic plugin APIs are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var GameEvents = require('phaser/src/core/events/index.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var CONST = require('phaser/src/const.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');
var hasOwn = Object.hasOwn;

var PluginManager = new Class({

    Extends: EventEmitter,

    initialize:

    function PluginManager (game)
    {
        EventEmitter.call(this);

        this.game = game;
        this.plugins = [];
        this.scenePlugins = [];
        this._pendingGlobal = [];
        this._pendingScene = [];
        this._destroyed = false;

        if (game.isBooted || game.config.renderType === CONST.HEADLESS)
        {
            this.boot();
        }
        else
        {
            game.events.once(GameEvents.BOOT, this.boot, this);
        }
    },

    boot ()
    {
        if (this._destroyed || !this.game)
        {
            return;
        }

        var config = this.game.config;

        if ((config.installGlobalPlugins || []).concat(this._pendingGlobal).length > 0)
        {
            slimUnsupported.unsupported('Plugins.PluginManager.install');
        }

        if ((config.installScenePlugins || []).concat(this._pendingScene).length > 0)
        {
            slimUnsupported.unsupported('Plugins.PluginManager.installScenePlugin');
        }

        this._pendingGlobal = [];
        this._pendingScene = [];

        this.game.events.once(GameEvents.DESTROY, this.destroy, this);
    },

    addToScene (sys, globalPlugins, scenePlugins)
    {
        var game = this.game;
        var scene = sys.scene;
        var map = sys.settings.map;
        var isBooted = sys.settings.isBooted;

        for (var pluginKey of globalPlugins)
        {
            if (game[pluginKey])
            {
                sys[pluginKey] = game[pluginKey];

                if (hasOwn(map, pluginKey))
                {
                    scene[map[pluginKey]] = sys[pluginKey];
                }
            }
            else if (pluginKey === 'game' && hasOwn(map, pluginKey))
            {
                scene[map[pluginKey]] = game;
            }
        }

        for (var pluginList of scenePlugins)
        {
            for (var coreKey of pluginList)
            {
                if (!PluginCache.hasCore(coreKey))
                {
                    continue;
                }

                var source = PluginCache.getCore(coreKey);
                var mapKey = source.mapping;
                var plugin = new source.plugin(scene, this, mapKey);

                sys[mapKey] = plugin;

                if (source.custom)
                {
                    scene[mapKey] = plugin;
                }
                else if (hasOwn(map, mapKey))
                {
                    scene[map[mapKey]] = plugin;
                }

                if (isBooted && typeof plugin.boot === 'function')
                {
                    plugin.boot();
                }
            }
        }

        for (var entry of this.plugins)
        {
            if (entry.mapping)
            {
                scene[entry.mapping] = entry.plugin;
            }
        }
    },

    getDefaultScenePlugins ()
    {
        return this.game.config.defaultPlugins.concat(this.scenePlugins);
    },

    destroy ()
    {
        var s = this;
        var game = s.game;

        if (s._destroyed || !game)
        {
            return;
        }

        s._destroyed = true;

        var plugins = s.plugins ? s.plugins.slice() : [];
        var g = slimUnsupported.createGuard();

        try
        {
            g.off(game.events, [
                GameEvents.BOOT, s.boot,
                GameEvents.DESTROY, s.destroy
            ], s);

            for (var entry of plugins)
            {
                if (entry && entry.plugin)
                {
                    g.run(entry.plugin.destroy, entry.plugin);
                }
            }

            g.run(PluginCache.destroyCustomPlugins, PluginCache);

            if (game.noReturn)
            {
                g.run(PluginCache.destroyCorePlugins, PluginCache);
            }

            g.run(s.removeAllListeners, s);
        }
        finally
        {
            s.game = null;
            s.plugins = [];
            s.scenePlugins = [];
            s._pendingGlobal = [];
            s._pendingScene = [];
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    PluginManager.prototype,
    'Plugins.PluginManager',
    'installScenePlugin install getIndex getEntry isActive start stop get getClass removeGlobalPlugin removeScenePlugin registerGameObject removeGameObject registerFileType'
);

module.exports = PluginManager;
