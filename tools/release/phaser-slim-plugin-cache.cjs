/**
 * Slim Plugins.PluginCache for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 static API (all 11 methods: `register`, `registerCustom`,
 * `hasCore`, `hasCustom`, `getCore`, `getCustom`, `getCustomClass`, `remove`, `removeCustom`,
 * `destroyCorePlugins`, `destroyCustomPlugins`), default `custom = false`, `null` return for
 * missing custom classes, and prototype-safe own-property checks.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var core = {};
var custom = {};
var has = Object.hasOwn;

module.exports = {
    register (key, plugin, mapping, isCustom)
    {
        core[key] = { plugin, mapping, custom: isCustom === undefined ? false : isCustom };
    },

    registerCustom (key, plugin, mapping, data)
    {
        custom[key] = { plugin, mapping, data };
    },

    hasCore: (key) => has(core, key),
    hasCustom: (key) => has(custom, key),
    getCore: (key) => core[key],
    getCustom: (key) => custom[key],
    getCustomClass: (key) => (has(custom, key) ? custom[key].plugin : null),

    remove (key)
    {
        delete core[key];
    },

    removeCustom (key)
    {
        delete custom[key];
    },

    destroyCorePlugins ()
    {
        core = {};
    },

    destroyCustomPlugins ()
    {
        custom = {};
    }
};
