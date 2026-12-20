/**
 * Slim Input.InputPluginCache for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 static API (`register`, `getPlugin`, `install`, `remove`),
 * including `GetValue(settings, settingsKey, config[configKey])` gating and target instantiation.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var GetValue = require('phaser/src/utils/object/GetValue.js');

var inputPlugins = {};

module.exports = {
    register (key, plugin, mapping, settingsKey, configKey)
    {
        inputPlugins[key] = { plugin, mapping, settingsKey, configKey };
    },

    getPlugin: (key) => inputPlugins[key],

    install (target)
    {
        var sys = target.scene.sys;
        var settings = sys.settings.input;
        var config = sys.game.config;

        for (var key in inputPlugins)
        {
            var entry = inputPlugins[key];

            if (GetValue(settings, entry.settingsKey, config[entry.configKey]))
            {
                target[entry.mapping] = new entry.plugin(target);
            }
        }
    },

    remove (key)
    {
        delete inputPlugins[key];
    }
};
