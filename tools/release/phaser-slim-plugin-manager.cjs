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

        if (game.isBooted || game.config.renderType === CONST.HEADLESS)
        {
            this.boot();
        }
        else
        {
            game.events.once(GameEvents.BOOT, this.boot, this);
        }
    },

    boot: function ()
    {
        if (!this.game)
        {
            return;
        }

        var config = this.game.config;
        var globalList = (config.installGlobalPlugins || []).concat(this._pendingGlobal);

        if (globalList.length > 0)
        {
            slimUnsupported.unsupported('Plugins.PluginManager.install');
        }

        var sceneList = (config.installScenePlugins || []).concat(this._pendingScene);

        if (sceneList.length > 0)
        {
            slimUnsupported.unsupported('Plugins.PluginManager.installScenePlugin');
        }

        this._pendingGlobal = [];
        this._pendingScene = [];

        this.game.events.once(GameEvents.DESTROY, this.destroy, this);
    },

    addToScene: function (sys, globalPlugins, scenePlugins)
    {
        var i;
        var pluginKey;
        var pluginList;
        var game = this.game;
        var scene = sys.scene;
        var map = sys.settings.map;
        var isBooted = sys.settings.isBooted;

        for (i = 0; i < globalPlugins.length; i++)
        {
            pluginKey = globalPlugins[i];

            if (game[pluginKey])
            {
                sys[pluginKey] = game[pluginKey];

                if (Object.prototype.hasOwnProperty.call(map, pluginKey))
                {
                    scene[map[pluginKey]] = sys[pluginKey];
                }
            }
            else if (pluginKey === 'game' && Object.prototype.hasOwnProperty.call(map, pluginKey))
            {
                scene[map[pluginKey]] = game;
            }
        }

        for (var s = 0; s < scenePlugins.length; s++)
        {
            pluginList = scenePlugins[s];

            for (i = 0; i < pluginList.length; i++)
            {
                pluginKey = pluginList[i];

                if (!PluginCache.hasCore(pluginKey))
                {
                    continue;
                }

                var source = PluginCache.getCore(pluginKey);
                var mapKey = source.mapping;
                var plugin = new source.plugin(scene, this, mapKey);

                sys[mapKey] = plugin;

                if (source.custom)
                {
                    scene[mapKey] = plugin;
                }
                else if (Object.prototype.hasOwnProperty.call(map, mapKey))
                {
                    scene[map[mapKey]] = plugin;
                }

                if (isBooted && typeof plugin.boot === 'function')
                {
                    plugin.boot();
                }
            }
        }

        pluginList = this.plugins;

        for (i = 0; i < pluginList.length; i++)
        {
            var entry = pluginList[i];

            if (entry.mapping)
            {
                scene[entry.mapping] = entry.plugin;
            }
        }
    },

    getDefaultScenePlugins: function ()
    {
        return this.game.config.defaultPlugins.concat(this.scenePlugins);
    },

    destroy: function ()
    {
        var game = this.game;

        if (!game)
        {
            return;
        }

        var plugins = this.plugins;

        this.game = null;
        this.plugins = [];
        this.scenePlugins = [];
        this._pendingGlobal = [];
        this._pendingScene = [];

        var hasErr = false;
        var firstErr;
        var capture = function (err)
        {
            if (!hasErr)
            {
                hasErr = true;
                firstErr = err;
            }
        };

        if (game.events)
        {
            try
            {
                game.events.off(GameEvents.BOOT, this.boot, this);
                game.events.off(GameEvents.DESTROY, this.destroy, this);
            }
            catch (err)
            {
                capture(err);
            }
        }

        for (var i = 0; i < plugins.length; i++)
        {
            var entry = plugins[i];

            if (entry && entry.plugin && typeof entry.plugin.destroy === 'function')
            {
                try
                {
                    entry.plugin.destroy();
                }
                catch (err)
                {
                    capture(err);
                }
            }
        }

        try
        {
            PluginCache.destroyCustomPlugins();
        }
        catch (err)
        {
            capture(err);
        }

        if (game.noReturn)
        {
            try
            {
                PluginCache.destroyCorePlugins();
            }
            catch (err)
            {
                capture(err);
            }
        }

        try
        {
            this.removeAllListeners();
        }
        catch (err)
        {
            capture(err);
        }

        if (hasErr)
        {
            throw firstErr;
        }
    }

});

slimUnsupported.attachPruned(
    PluginManager.prototype,
    'Plugins.PluginManager',
    'installScenePlugin install getIndex getEntry isActive start stop get getClass removeGlobalPlugin removeScenePlugin registerGameObject removeGameObject registerFileType'
);

module.exports = PluginManager;
