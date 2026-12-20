/**
 * Slim Scene base class for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 `Scene` `Class` shape, constructor metadata (`Scene.name`,
 * `Scene.length === 1`), `this.sys = new Systems(this, config)` initialization, `instanceof` /
 * subclassing behavior, and `Scene.prototype.update () {}` while dropping the 22 dead JSDoc-only
 * `this.<plugin>;` property-read statements that stock Phaser retains in its constructor.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var Systems = require('phaser/src/scene/Systems.js');

var Scene = new Class({

    initialize:

    function Scene (config)
    {
        this.sys = new Systems(this, config);
    },

    update ()
    {
    }

});

module.exports = Scene;
