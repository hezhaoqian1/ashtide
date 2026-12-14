/**
 * Slim Input.InputPlugin for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide dispatches all pointer/touch/keyboard input at the Scene level (`this.input.on(...)`,
 * `this.input.keyboard`, `this.input.manager.pointers`) and never registers interactive GameObjects
 * (`setInteractive`, drag-and-drop, dropZones, pixel-perfect hit-testing, or input debug visuals).
 *
 * Compared to stock Phaser 3.90 `input/InputPlugin.js` (~38.5 kB unminified), this:
 * 1. Drops dead interactive-object modules (`CreateInteractiveObject`, `CreatePixelPerfectHandler`,
 *    and the last callers of `geom/{circle,ellipse,triangle}` stubs).
 * 2. Eliminates per-pointer-event hit-test scans, dropZone sorts, and `_temp`/`_tempZones`
 *    array allocations while preserving exact Scene-level pointer/touch/wheel/game-over/game-out
 *    event dispatch, `InputPluginCache` (`KeyboardPlugin`) lifecycle, and pointer getters.
 * 3. Fails loudly if pruned GameObject hit-test/drag/debug APIs are called.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/input/const.js');
var Events = require('phaser/src/input/events/index.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var InputPluginCache = require('phaser/src/input/InputPluginCache.js');
var PluginCache = require('phaser/src/plugins/PluginCache.js');
var SceneEvents = require('phaser/src/scene/events/index.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var InputPlugin = new Class({

    Extends: EventEmitter,

    initialize:

    function InputPlugin (scene)
    {
        EventEmitter.call(this);

        this.scene = scene;
        this.systems = scene.sys;
        this.settings = scene.sys.settings;
        this.manager = scene.sys.game.input;
        this.pluginEvents = new EventEmitter();
        this.enabled = true;
        this.displayList = undefined;
        this.cameras = undefined;

        // Installs registered input sub-plugins such as KeyboardPlugin (`this.keyboard`).
        InputPluginCache.install(this);

        this.mouse = this.manager.mouse;
        this.topOnly = true;
        this.pollRate = -1;
        this._pollTimer = 0;

        var _eventData = { cancelled: false };

        this._eventContainer = {
            stopPropagation: function ()
            {
                _eventData.cancelled = true;
            }
        };

        this._eventData = _eventData;
        this.dragDistanceThreshold = 0;
        this.dragTimeThreshold = 0;
        this._temp = [];
        this._tempZones = [];
        this._list = [];
        this._pendingInsertion = [];
        this._pendingRemoval = [];
        this._draggable = [];
        this._dragState = [];
        this._updatedThisFrame = false;
        this._shuttingDown = false;
        this._destroying = false;
        this._destroyed = false;

        scene.sys.events.once(SceneEvents.BOOT, this.boot, this);
        scene.sys.events.on(SceneEvents.START, this.start, this);
    },

    boot: function ()
    {
        if (this._destroyed || this._destroying || !this.systems)
        {
            return;
        }

        this.cameras = this.systems.cameras;
        this.displayList = this.systems.displayList;

        this.systems.events.once(SceneEvents.DESTROY, this.destroy, this);

        this.pluginEvents.emit(Events.BOOT);
    },

    start: function ()
    {
        if (this._destroyed || this._destroying || !this.systems || !this.manager)
        {
            return;
        }

        var eventEmitter = this.systems.events;

        eventEmitter.on(SceneEvents.PRE_UPDATE, this.preUpdate, this);
        eventEmitter.once(SceneEvents.SHUTDOWN, this.shutdown, this);

        this.manager.events.on(Events.GAME_OUT, this.onGameOut, this);
        this.manager.events.on(Events.GAME_OVER, this.onGameOver, this);

        this.enabled = true;

        this.pluginEvents.emit(Events.START);
    },

    onGameOver: function (event)
    {
        if (this.isActive())
        {
            this.emit(Events.GAME_OVER, event.timeStamp, event);
        }
    },

    onGameOut: function (event)
    {
        if (this.isActive())
        {
            this.emit(Events.GAME_OUT, event.timeStamp, event);
        }
    },

    preUpdate: function ()
    {
        this.pluginEvents.emit(Events.PRE_UPDATE);
    },

    isActive: function ()
    {
        return Boolean(
            this.manager &&
            this.manager.enabled &&
            this.enabled &&
            this.scene &&
            this.scene.sys &&
            this.scene.sys.canInput()
        );
    },

    resetCursor: function ()
    {
        var manager = this.manager;

        if (manager)
        {
            if (typeof manager.resetCursor === 'function')
            {
                manager.resetCursor(null, true);
            }
            else if (manager.canvas && manager.canvas.style)
            {
                manager.canvas.style.cursor = manager.defaultCursor;
            }
        }
    },

    updatePoll: function (time, delta)
    {
        if (!this.isActive())
        {
            return false;
        }

        this.pluginEvents.emit(Events.UPDATE, time, delta);

        if (!this.isActive())
        {
            return false;
        }

        if (this._updatedThisFrame)
        {
            this._updatedThisFrame = false;

            return false;
        }

        var pointers = this.manager.pointers;

        for (var i = 0; i < pointers.length; i++)
        {
            pointers[i].updateMotion();
        }

        return false;
    },

    update: function (type, pointers)
    {
        if (!this.isActive())
        {
            return false;
        }

        for (var i = 0; i < pointers.length; i++)
        {
            if (!this.isActive())
            {
                break;
            }

            var pointer = pointers[i];

            switch (type)
            {
                case CONST.MOUSE_DOWN:
                case CONST.TOUCH_START:
                    this.processDownEvents(pointer);
                    break;

                case CONST.MOUSE_UP:
                case CONST.TOUCH_END:
                case CONST.TOUCH_CANCEL:
                    this.processUpEvents(pointer);
                    break;

                case CONST.MOUSE_MOVE:
                case CONST.TOUCH_MOVE:
                    this.processMoveEvents(pointer);
                    break;

                case CONST.MOUSE_WHEEL:
                    this.processWheelEvent(pointer);
                    break;
            }
        }

        this._updatedThisFrame = true;

        return false;
    },

    processDownEvents: function (pointer)
    {
        this._eventData.cancelled = false;
        this._temp.length = 0;

        if (this.isActive())
        {
            if (pointer.downElement === this.manager.game.canvas)
            {
                this.emit(Events.POINTER_DOWN, pointer, this._temp);
            }
            else
            {
                this.emit(Events.POINTER_DOWN_OUTSIDE, pointer);
            }
        }

        return 0;
    },

    processMoveEvents: function (pointer)
    {
        this._eventData.cancelled = false;
        this._temp.length = 0;

        if (this.isActive())
        {
            this.emit(Events.POINTER_MOVE, pointer, this._temp);
        }

        return 0;
    },

    processUpEvents: function (pointer)
    {
        this._eventData.cancelled = false;
        this._temp.length = 0;

        if (this.isActive())
        {
            if (pointer.upElement === this.manager.game.canvas)
            {
                this.emit(Events.POINTER_UP, pointer, this._temp);
            }
            else
            {
                this.emit(Events.POINTER_UP_OUTSIDE, pointer);
            }
        }

        return 0;
    },

    processWheelEvent: function (pointer)
    {
        this._eventData.cancelled = false;
        this._temp.length = 0;

        if (this.isActive())
        {
            this.emit(Events.POINTER_WHEEL, pointer, this._temp, pointer.deltaX, pointer.deltaY, pointer.deltaZ);
        }

        return 0;
    },

    clear: function (gameObject)
    {
        if (gameObject && gameObject.input)
        {
            gameObject.input = null;
        }

        return gameObject;
    },

    getDragState: function ()
    {
        return 0;
    },

    setPollAlways: function ()
    {
        return this.setPollRate(0);
    },

    setPollOnMove: function ()
    {
        return this.setPollRate(-1);
    },

    setPollRate: function (value)
    {
        this.pollRate = value;
        this._pollTimer = 0;

        return this;
    },

    setGlobalTopOnly: function (value)
    {
        this.manager.globalTopOnly = value;

        return this;
    },

    setTopOnly: function (value)
    {
        this.topOnly = value;

        return this;
    },

    stopPropagation: function ()
    {
        if (this.manager)
        {
            this.manager._tempSkip = true;
        }

        return this;
    },

    addPointer: function (quantity)
    {
        return this.manager.addPointer(quantity);
    },

    setDefaultCursor: function (cursor)
    {
        this.manager.setDefaultCursor(cursor);

        return this;
    },

    resetPointers: function ()
    {
        var pointers = this.manager ? this.manager.pointers : null;

        if (!pointers)
        {
            return;
        }

        for (var i = 0; i < pointers.length; i++)
        {
            pointers[i].reset();
        }
    },

    transitionIn: function () {},
    transitionComplete: function () {},
    transitionOut: function () {},

    shutdown: function ()
    {
        if (this._destroyed || this._shuttingDown || !this.systems)
        {
            return;
        }

        this._shuttingDown = true;

        var systems = this.systems;
        var manager = this.manager;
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

        try
        {
            this.pluginEvents.emit(Events.SHUTDOWN);
        }
        catch (err)
        {
            capture(err);
        }
        finally
        {
            this._shuttingDown = false;
            this._temp.length = 0;

            try
            {
                this.removeAllListeners();
            }
            catch (err)
            {
                capture(err);
            }

            if (manager)
            {
                try
                {
                    if (typeof manager.resetCursor === 'function')
                    {
                        manager.resetCursor(null, true);
                    }
                    else if (manager.canvas && manager.canvas.style)
                    {
                        manager.canvas.style.cursor = manager.defaultCursor;
                    }
                }
                catch (err)
                {
                    capture(err);
                }
            }

            if (systems && systems.events)
            {
                try
                {
                    systems.events.off(SceneEvents.PRE_UPDATE, this.preUpdate, this);
                    systems.events.off(SceneEvents.SHUTDOWN, this.shutdown, this);
                }
                catch (err)
                {
                    capture(err);
                }
            }

            if (manager && manager.events)
            {
                try
                {
                    manager.events.off(Events.GAME_OUT, this.onGameOut, this);
                    manager.events.off(Events.GAME_OVER, this.onGameOver, this);
                }
                catch (err)
                {
                    capture(err);
                }
            }
        }

        if (hasErr)
        {
            throw firstErr;
        }
    },

    destroy: function ()
    {
        if (this._destroyed || this._destroying)
        {
            return;
        }

        this._destroying = true;

        var systems = this.systems;
        var manager = this.manager;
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

        try
        {
            try
            {
                this.shutdown();
            }
            catch (err)
            {
                capture(err);
            }

            this._destroyed = true;

            try
            {
                this.pluginEvents.emit(Events.DESTROY);
            }
            catch (err)
            {
                capture(err);
            }
        }
        finally
        {
            this._destroyed = true;
            this._destroying = false;

            try
            {
                this.pluginEvents.removeAllListeners();
            }
            catch (err)
            {
                capture(err);
            }

            if (systems && systems.events)
            {
                try
                {
                    systems.events.off(SceneEvents.BOOT, this.boot, this);
                    systems.events.off(SceneEvents.START, this.start, this);
                    systems.events.off(SceneEvents.PRE_UPDATE, this.preUpdate, this);
                    systems.events.off(SceneEvents.SHUTDOWN, this.shutdown, this);
                    systems.events.off(SceneEvents.DESTROY, this.destroy, this);
                }
                catch (err)
                {
                    capture(err);
                }
            }

            if (manager && manager.events)
            {
                try
                {
                    manager.events.off(Events.GAME_OUT, this.onGameOut, this);
                    manager.events.off(Events.GAME_OVER, this.onGameOver, this);
                }
                catch (err)
                {
                    capture(err);
                }
            }

            this.scene = null;
            this.systems = null;
            this.settings = null;
            this.cameras = null;
            this.displayList = null;
            this.manager = null;
            this.mouse = null;
        }

        if (hasErr)
        {
            throw firstErr;
        }
    },

    x: {
        get: function ()
        {
            return this.manager.activePointer.x;
        }
    },

    y: {
        get: function ()
        {
            return this.manager.activePointer.y;
        }
    },

    isOver: {
        get: function ()
        {
            return this.manager.isOver;
        }
    },

    mousePointer: {
        get: function ()
        {
            return this.manager.mousePointer;
        }
    },

    activePointer: {
        get: function ()
        {
            return this.manager.activePointer;
        }
    }

});

slimUnsupported.attachPruned(
    InputPlugin.prototype,
    'Input.InputPlugin',
    'setCursor disable enable hitTestPointer setDragState forceDownState forceUpState forceOverState forceOutState queueForInsertion queueForRemoval setDraggable makePixelPerfect setHitArea setHitAreaCircle setHitAreaEllipse setHitAreaFromTexture setHitAreaRectangle setHitAreaTriangle enableDebug removeDebug sortGameObjects sortDropZones'
);

for (var pointerIdx = 1; pointerIdx <= 10; pointerIdx++)
{
    (function (idx)
    {
        Object.defineProperty(InputPlugin.prototype, 'pointer' + idx, {
            get: function ()
            {
                return this.manager.pointers[idx];
            },
            enumerable: true,
            configurable: true
        });
    })(pointerIdx);
}

PluginCache.register('InputPlugin', InputPlugin, 'input');

module.exports = InputPlugin;
