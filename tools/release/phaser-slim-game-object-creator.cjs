/**
 * Slim GameObjects.GameObjectCreator for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves `PluginCache` registration (`'GameObjectCreator'` -> `'make'`), static
 * `register(factoryType, factoryFunction)` & `remove(factoryType)`, and instance lifecycle
 * (`scene`, `systems`, `events`, `displayList`, `updateList`, `boot`, `start`, `shutdown`,
 * `destroy`) while making `boot`/`start`/`shutdown`/`destroy` idempotent and throw-safe.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var SceneEvents = require('phaser/src/scene/events/index.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');
var hasOwn = Object.hasOwn;

var GameObjectCreator = new Class({

    initialize:

    function GameObjectCreator (scene)
    {
        var s = this;
        var ev = scene.sys.events;

        s.scene = scene;
        s.systems = scene.sys;
        s.events = ev;
        s._booted = s._started = s._destroying = s._destroyed = false;

        ev.once(SceneEvents.BOOT, s.boot, s);
        ev.on(SceneEvents.START, s.start, s);
    },

    boot ()
    {
        var s = this;
        var ev = s.events;

        if (!s._booted && !s._destroyed && !s._destroying && ev)
        {
            s._booted = true;
            s.displayList = s.systems.displayList;
            s.updateList = s.systems.updateList;
            try { ev.once(SceneEvents.DESTROY, s.destroy, s); }
            catch (err) { s._booted = false; throw err; }
            if (s._destroyed || s._destroying) { s._booted = false; ev.off(SceneEvents.DESTROY, s.destroy, s); }
        }
    },

    start ()
    {
        var s = this;
        var ev = s.events;

        if (!s._started && !s._destroyed && !s._destroying && ev)
        {
            s._started = true;
            try { ev.once(SceneEvents.SHUTDOWN, s.shutdown, s); }
            catch (err) { s._started = false; throw err; }
            if (s._destroyed || s._destroying) { s._started = false; ev.off(SceneEvents.SHUTDOWN, s.shutdown, s); }
        }
    },

    shutdown ()
    {
        var s = this;

        if (s._destroyed) return;

        s._started = false;

        if (s.events)
        {
            var g = slimUnsupported.createGuard();

            g.off(s.events, SceneEvents.SHUTDOWN, s.shutdown, s);
            g.rethrow();
        }
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed || s._destroying) return;

        s._destroying = true;

        var ev = s.events;
        var g = slimUnsupported.createGuard();

        try
        {
            g.run(s.shutdown, s);
            g.off(ev, [ SceneEvents.BOOT, s.boot, SceneEvents.START, s.start, SceneEvents.SHUTDOWN, s.shutdown, SceneEvents.DESTROY, s.destroy ], s);
        }
        finally
        {
            s._destroyed = true;
            s._destroying = s._booted = s._started = false;
            s.scene = s.systems = s.events = s.displayList = s.updateList = null;
        }

        g.rethrow();
    }

});

GameObjectCreator.register = function (type, fn)
{
    if (!hasOwn(GameObjectCreator.prototype, type)) GameObjectCreator.prototype[type] = fn;
};

GameObjectCreator.remove = function (type)
{
    if (hasOwn(GameObjectCreator.prototype, type)) delete GameObjectCreator.prototype[type];
};

PluginCache.register('GameObjectCreator', GameObjectCreator, 'make');

module.exports = GameObjectCreator;
