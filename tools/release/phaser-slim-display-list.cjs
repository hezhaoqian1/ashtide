/**
 * Slim GameObjects.DisplayList for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live fields, `Extends: List`, `PluginCache` registration, zero-GC
 * `depthSort()`/`sortByDepth()`, and child add/remove callbacks while fixing real upstream
 * Phaser 3.90 lifecycle & teardown bugs:
 * 1. Stock `boot()`/`start()` can stack duplicate `DESTROY`/`SHUTDOWN` listeners if invoked
 *    repeatedly or after teardown.
 * 2. Stock `shutdown()` aborts immediately if any child `destroy(true)` throws, leaking
 *    remaining display objects, leaving `list` populated, and leaking the `SHUTDOWN` listener.
 * 3. Stock `destroy()` crashes on repeat calls (`this.events` is `null`) and leaves `START`
 *    listener/references intact if `shutdown()` throws.
 * 4. Slim guards `_destroying || _destroyed` and `_booted`/`_started`, isolates child
 *    `destroy(true)` and listener detach via `slimUnsupported.createGuard()` + `try/finally`,
 *    always empties `this.list`, and nulls all external references (`scene`, `systems`,
 *    `events`, `parent`, `addCallback`, `removeCallback`) in `finally`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var GameObjectEvents = require('phaser/src/gameobjects/events/index.js');
var List = require('./phaser-slim-list.cjs');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var SceneEvents = require('phaser/src/scene/events/index.js');
var StableSort = require('./phaser-slim-stable-sort.cjs');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var DisplayList = new Class({

    Extends: List,

    initialize:

    function DisplayList (scene)
    {
        var s = this;
        var ev = scene.sys.events;

        List.call(s, scene);

        s.sortChildrenFlag = s._booted = s._started = s._shuttingDown = s._destroying = s._destroyed = false;
        s.scene = scene;
        s.systems = scene.sys;
        s.events = ev;
        s.addCallback = s.addChildCallback;
        s.removeCallback = s.removeChildCallback;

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

    addChildCallback (go)
    {
        if (go.displayList && go.displayList !== this) go.removeFromDisplayList();
        if (go.parentContainer) go.parentContainer.remove(go);

        if (!go.displayList)
        {
            this.sortChildrenFlag = true;
            go.displayList = this;
            go.emit(GameObjectEvents.ADDED_TO_SCENE, go, this.scene);
            if (this.events) this.events.emit(SceneEvents.ADDED_TO_SCENE, go, this.scene);
        }
    },

    removeChildCallback (go)
    {
        this.sortChildrenFlag = true;
        go.displayList = null;
        go.emit(GameObjectEvents.REMOVED_FROM_SCENE, go, this.scene);
        if (this.events) this.events.emit(SceneEvents.REMOVED_FROM_SCENE, go, this.scene);
    },

    queueDepthSort () { this.sortChildrenFlag = true; },

    depthSort ()
    {
        if (this.sortChildrenFlag)
        {
            StableSort(this.list, this.sortByDepth);
            this.sortChildrenFlag = false;
        }
    },

    sortByDepth (a, b) { return a._depth - b._depth; },

    getChildren () { return this.list; },

    shutdown ()
    {
        var s = this;

        if (s._destroyed || s._shuttingDown) return;

        s._shuttingDown = true;

        var ev = s.events;
        var list = s.list;
        var items = list ? list.slice() : null;
        var g = slimUnsupported.createGuard();

        try
        {
            if (items)
            {
                for (var i = items.length; i--;)
                {
                    var child = items[i];

                    if (child && typeof child.destroy === 'function') g.run(child.destroy, child, true);
                }
            }
        }
        finally
        {
            s._shuttingDown = s._started = s.sortChildrenFlag = false;
            if (s.list) s.list.length = 0;
            g.off(ev, SceneEvents.SHUTDOWN, s.shutdown, s);
        }

        g.rethrow();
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
            s.scene = s.systems = s.events = s.parent = s.addCallback = s.removeCallback = null;
        }

        g.rethrow();
    }

});

PluginCache.register('DisplayList', DisplayList, 'displayList');

module.exports = DisplayList;
