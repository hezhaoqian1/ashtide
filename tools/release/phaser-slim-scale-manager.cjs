/**
 * Slim Scale.ScaleManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide runs with `Phaser.Scale.FIT` + `NO_CENTER` + `autoRound: true` and manages
 * responsive HiDPI backing resize via `setGameSize`, `getParentBounds`, `refresh`, and
 * `Phaser.Scale.Events.RESIZE` without Phaser's Fullscreen API, `EXPAND` mode,
 * `MAX_ZOOM`, `lockOrientation`, `getViewPort`, or `domContainer` CSS transforms.
 *
 * Compared to stock Phaser 3.90 `scale/ScaleManager.js` (~21.7 kB unminified), this:
 * 1. Preserves exact `preBoot`, `boot`, `parseConfig`, `getParent`, `getParentBounds`,
 *    `setParentSize`, `setGameSize`, `resize`, `setZoom`, `setSnap`, `refresh`,
 *    `updateOrientation`, `updateScale` (NONE / RESIZE / FIT & aspect modes),
 *    `updateCenter`, `updateBounds`, `transformX`, `transformY`, `startListeners`,
 *    `step`, `stopListeners`, idempotent `destroy()`, and all 7 size/orientation getters.
 * 2. Eliminates dead Fullscreen API handlers, 8 vendor `removeEventListener` calls on
 *    teardown, `domContainer` layout code, and unused `Clamp`/`SnapFloor`/`Camera` deps.
 * 3. Fails loudly if pruned Fullscreen / `EXPAND` / `MAX_ZOOM` / `lockOrientation` /
 *    `getViewPort` APIs are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CONST = require('phaser/src/scale/const/index.js');
var Class = require('phaser/src/utils/Class.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/scale/events/index.js');
var GameEvents = require('phaser/src/core/events/index.js');
var GetInnerHeight = require('phaser/src/dom/GetInnerHeight.js');
var GetTarget = require('phaser/src/dom/GetTarget.js');
var GetScreenOrientation = require('phaser/src/dom/GetScreenOrientation.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var Rectangle = require('./phaser-slim-geom-rectangle.cjs');
var Size = require('phaser/src/structs/Size.js');
var Vector2 = require('./phaser-slim-vector2.cjs');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var ScaleManager = new Class({

    Extends: EventEmitter,

    initialize:

    function ScaleManager (game)
    {
        EventEmitter.call(this);

        this.game = game;
        this.canvas = undefined;
        this.canvasBounds = new Rectangle();
        this.parent = null;
        this.parentIsWindow = false;
        this.parentSize = new Size();
        this.gameSize = new Size();
        this.baseSize = new Size();
        this.displaySize = new Size();
        this.scaleMode = CONST.SCALE_MODE.NONE;
        this.zoom = 1;
        this._resetZoom = false;
        this.displayScale = new Vector2(1, 1);
        this.autoRound = false;
        this.autoCenter = CONST.CENTER.NO_CENTER;
        this.orientation = CONST.ORIENTATION.LANDSCAPE;
        this.fullscreen = undefined;
        this.fullscreenTarget = null;
        this._createdFullscreenTarget = false;
        this.dirty = false;
        this.resizeInterval = 500;
        this._lastCheck = 0;
        this._checkOrientation = false;
        this._booted = false;
        this._orientationTarget = null;
        this.domlisteners = {
            orientationChange: NOOP,
            windowResize: NOOP,
            fullScreenChange: NOOP,
            fullScreenError: NOOP
        };
    },

    preBoot: function ()
    {
        this.parseConfig(this.game.config);

        this.game.events.once(GameEvents.BOOT, this.boot, this);
    },

    boot: function ()
    {
        if (this._booted || !this.game)
        {
            return;
        }

        var scaleMode = this.scaleMode;

        if (scaleMode === CONST.SCALE_MODE.EXPAND)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.EXPAND');
        }

        this._booted = true;

        var game = this.game;

        try
        {
            this.canvas = game.canvas;
            this.fullscreen = game.device.fullscreen;

            if (scaleMode !== CONST.SCALE_MODE.RESIZE)
            {
                this.displaySize.setAspectMode(scaleMode);
            }

            if (scaleMode === CONST.SCALE_MODE.NONE)
            {
                this.resize(this.width, this.height);
            }
            else
            {
                this.getParentBounds();

                if (this.parentSize.width > 0 && this.parentSize.height > 0)
                {
                    this.displaySize.setParent(this.parentSize);
                }

                this.refresh();
            }

            if (this.game)
            {
                game.events.on(GameEvents.PRE_STEP, this.step, this);
                game.events.once(GameEvents.READY, this.refresh, this);
                game.events.once(GameEvents.DESTROY, this.destroy, this);

                this.startListeners();
            }
        }
        catch (err)
        {
            this._booted = false;

            var g = slimUnsupported.createGuard();

            g.off(game && game.events, [
                GameEvents.PRE_STEP, this.step,
                GameEvents.READY, this.refresh,
                GameEvents.DESTROY, this.destroy
            ], this);

            g.run(this.stopListeners, this);

            throw err;
        }
    },

    parseConfig: function (config)
    {
        this.getParent(config);
        this.getParentBounds();

        var width = config.width;
        var height = config.height;
        var scaleMode = config.scaleMode;
        var zoom = config.zoom;
        var autoRound = config.autoRound;

        if (scaleMode === CONST.SCALE_MODE.EXPAND)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.EXPAND');
        }

        if (typeof width === 'string')
        {
            if (width.slice(-1) !== '%')
            {
                width = parseInt(width, 10);
            }
            else
            {
                var parentWidth = this.parentSize.width || window.innerWidth;
                width = Math.floor(parentWidth * (parseInt(width, 10) / 100));
            }
        }

        if (typeof height === 'string')
        {
            if (height.slice(-1) !== '%')
            {
                height = parseInt(height, 10);
            }
            else
            {
                var parentHeight = this.parentSize.height || window.innerHeight;
                height = Math.floor(parentHeight * (parseInt(height, 10) / 100));
            }
        }

        this.scaleMode = scaleMode;
        this.autoRound = autoRound;
        this.autoCenter = config.autoCenter;
        this.resizeInterval = config.resizeInterval;

        if (autoRound)
        {
            width = Math.floor(width);
            height = Math.floor(height);
        }

        this.gameSize.setSize(width, height);

        if (zoom === CONST.ZOOM.MAX_ZOOM)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.getMaxZoom');
        }

        this.zoom = zoom;

        if (zoom !== 1)
        {
            this._resetZoom = true;
        }

        this.baseSize.setSize(width, height);

        if (autoRound)
        {
            this.baseSize.width = Math.floor(this.baseSize.width);
            this.baseSize.height = Math.floor(this.baseSize.height);
        }

        if (config.minWidth > 0)
        {
            this.displaySize.setMin(config.minWidth * zoom, config.minHeight * zoom);
        }

        if (config.maxWidth > 0)
        {
            this.displaySize.setMax(config.maxWidth * zoom, config.maxHeight * zoom);
        }

        this.displaySize.setSize(width, height);

        if (config.snapWidth > 0 || config.snapHeight > 0)
        {
            this.displaySize.setSnap(config.snapWidth, config.snapHeight);
        }

        this.orientation = GetScreenOrientation(width, height);
    },

    getParent: function (config)
    {
        var parent = config.parent;

        if (parent === null)
        {
            return;
        }

        this.parent = GetTarget(parent);
        this.parentIsWindow = (this.parent === document.body);

        if (config.expandParent && config.scaleMode !== CONST.SCALE_MODE.NONE)
        {
            var DOMRect = this.parent.getBoundingClientRect();

            if (this.parentIsWindow || DOMRect.height === 0)
            {
                document.documentElement.style.height = '100%';
                document.body.style.height = '100%';

                DOMRect = this.parent.getBoundingClientRect();

                if (!this.parentIsWindow && DOMRect.height === 0)
                {
                    this.parent.style.overflow = 'hidden';
                    this.parent.style.width = '100%';
                    this.parent.style.height = '100%';
                }
            }
        }
    },

    getParentBounds: function ()
    {
        if (!this.parent)
        {
            return false;
        }

        var parentSize = this.parentSize;
        var DOMRect = this.parent.getBoundingClientRect();
        var newWidth = DOMRect.width;
        var newHeight = (this.parentIsWindow && this.game && this.game.device.os.iOS)
            ? GetInnerHeight(true)
            : DOMRect.height;

        if (parentSize.width !== newWidth || parentSize.height !== newHeight)
        {
            parentSize.setSize(newWidth, newHeight);

            return true;
        }
        else if (this.canvas && this.canvasBounds)
        {
            var canvasBounds = this.canvasBounds;
            var canvasRect = this.canvas.getBoundingClientRect();
            var scrollX = (typeof window !== 'undefined' && window.pageXOffset) ? window.pageXOffset : 0;
            var scrollY = (typeof window !== 'undefined' && window.pageYOffset) ? window.pageYOffset : 0;
            var docEl = (typeof document !== 'undefined') ? document.documentElement : null;
            var clientLeft = (docEl && docEl.clientLeft) ? docEl.clientLeft : 0;
            var clientTop = (docEl && docEl.clientTop) ? docEl.clientTop : 0;
            var rectX = canvasRect.left + scrollX - clientLeft;
            var rectY = canvasRect.top + scrollY - clientTop;

            if (rectX !== canvasBounds.x || rectY !== canvasBounds.y)
            {
                return true;
            }
        }

        return false;
    },

    setParentSize: function (width, height)
    {
        this.parentSize.setSize(width, height);

        return this.refresh();
    },

    setGameSize: function (width, height)
    {
        if (!Number.isFinite(width) || !Number.isFinite(height))
        {
            return this;
        }

        var autoRound = this.autoRound;

        if (autoRound)
        {
            width = Math.floor(width);
            height = Math.floor(height);
        }

        if (width <= 0 || height <= 0)
        {
            return this;
        }

        var aspectRatio = width / height;

        if (!Number.isFinite(aspectRatio) || aspectRatio <= 0)
        {
            return this;
        }

        var previousWidth = this.width;
        var previousHeight = this.height;

        this.gameSize.resize(width, height);
        this.baseSize.resize(width, height);

        if (autoRound)
        {
            this.baseSize.width = Math.floor(this.baseSize.width);
            this.baseSize.height = Math.floor(this.baseSize.height);
        }

        this.displaySize.setAspectRatio(aspectRatio);

        if (this.canvas)
        {
            this.canvas.width = this.baseSize.width;
            this.canvas.height = this.baseSize.height;
        }

        return this.refresh(previousWidth, previousHeight);
    },

    resize: function (width, height)
    {
        var zoom = this.zoom;
        var autoRound = this.autoRound;

        if (autoRound)
        {
            width = Math.floor(width);
            height = Math.floor(height);
        }

        var previousWidth = this.width;
        var previousHeight = this.height;

        this.gameSize.resize(width, height);
        this.baseSize.resize(width, height);

        if (autoRound)
        {
            this.baseSize.width = Math.floor(this.baseSize.width);
            this.baseSize.height = Math.floor(this.baseSize.height);
        }

        this.displaySize.setSize(width * zoom, height * zoom);

        if (this.canvas)
        {
            this.canvas.width = this.baseSize.width;
            this.canvas.height = this.baseSize.height;

            var styleWidth = width * zoom;
            var styleHeight = height * zoom;

            if (autoRound)
            {
                styleWidth = Math.floor(styleWidth);
                styleHeight = Math.floor(styleHeight);
            }

            if (styleWidth !== width || styleHeight !== height)
            {
                var style = this.canvas.style;
                style.width = styleWidth + 'px';
                style.height = styleHeight + 'px';
            }
        }

        return this.refresh(previousWidth, previousHeight);
    },

    setZoom: function (value)
    {
        this.zoom = value;
        this._resetZoom = true;

        return this.refresh();
    },

    setSnap: function (snapWidth, snapHeight)
    {
        if (snapWidth === undefined) { snapWidth = 0; }
        if (snapHeight === undefined) { snapHeight = snapWidth; }

        this.displaySize.setSnap(snapWidth, snapHeight);

        return this.refresh();
    },

    refresh: function (previousWidth, previousHeight)
    {
        if (previousWidth === undefined) { previousWidth = this.width; }
        if (previousHeight === undefined) { previousHeight = this.height; }

        if (!this.canvasBounds || !this.displayScale)
        {
            return this;
        }

        this.updateScale();
        this.updateBounds();
        this.updateOrientation();

        if (!this.game || !this.canvasBounds || !this.displayScale)
        {
            return this;
        }

        var scaleX = (this.canvasBounds.width > 0) ? (this.baseSize.width / this.canvasBounds.width) : 1;
        var scaleY = (this.canvasBounds.height > 0) ? (this.baseSize.height / this.canvasBounds.height) : 1;

        this.displayScale.set(scaleX, scaleY);

        this.emit(Events.RESIZE, this.gameSize, this.baseSize, this.displaySize, previousWidth, previousHeight);

        return this;
    },

    updateOrientation: function ()
    {
        if (this._checkOrientation)
        {
            this._checkOrientation = false;

            var newOrientation = GetScreenOrientation(this.width, this.height);

            if (newOrientation !== this.orientation)
            {
                this.orientation = newOrientation;

                this.emit(Events.ORIENTATION_CHANGE, newOrientation);
            }
        }
    },

    updateScale: function ()
    {
        var style = this.canvas ? this.canvas.style : null;
        var width = this.gameSize.width;
        var height = this.gameSize.height;
        var styleWidth;
        var styleHeight;
        var zoom = this.zoom;
        var autoRound = this.autoRound;

        if (this.scaleMode === CONST.SCALE_MODE.NONE)
        {
            this.displaySize.setSize(width * zoom, height * zoom);

            styleWidth = this.displaySize.width;
            styleHeight = this.displaySize.height;

            if (autoRound)
            {
                styleWidth = Math.floor(styleWidth);
                styleHeight = Math.floor(styleHeight);
            }

            if (this._resetZoom)
            {
                if (style)
                {
                    style.width = styleWidth + 'px';
                    style.height = styleHeight + 'px';
                }
                this._resetZoom = false;
            }
        }
        else if (this.scaleMode === CONST.SCALE_MODE.RESIZE)
        {
            this.displaySize.setSize(this.parentSize.width, this.parentSize.height);
            this.gameSize.setSize(this.displaySize.width, this.displaySize.height);
            this.baseSize.setSize(this.displaySize.width, this.displaySize.height);

            styleWidth = this.displaySize.width;
            styleHeight = this.displaySize.height;

            if (autoRound)
            {
                styleWidth = Math.floor(styleWidth);
                styleHeight = Math.floor(styleHeight);
            }

            if (this.canvas)
            {
                this.canvas.width = styleWidth;
                this.canvas.height = styleHeight;
            }
        }
        else if (this.scaleMode === CONST.SCALE_MODE.EXPAND)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.EXPAND');
        }
        else
        {
            this.displaySize.setSize(this.parentSize.width, this.parentSize.height);

            styleWidth = this.displaySize.width;
            styleHeight = this.displaySize.height;

            if (autoRound)
            {
                styleWidth = Math.floor(styleWidth);
                styleHeight = Math.floor(styleHeight);
            }

            if (style)
            {
                style.width = styleWidth + 'px';
                style.height = styleHeight + 'px';
            }
        }

        this.getParentBounds();
        this.updateCenter();
    },

    updateCenter: function ()
    {
        var autoCenter = this.autoCenter;

        if (autoCenter === CONST.CENTER.NO_CENTER || !this.canvas)
        {
            return;
        }

        var canvas = this.canvas;
        var style = canvas.style;
        var bounds = canvas.getBoundingClientRect();
        var offsetX = Math.floor((this.parentSize.width - bounds.width) / 2);
        var offsetY = Math.floor((this.parentSize.height - bounds.height) / 2);

        if (autoCenter === CONST.CENTER.CENTER_HORIZONTALLY)
        {
            offsetY = 0;
        }
        else if (autoCenter === CONST.CENTER.CENTER_VERTICALLY)
        {
            offsetX = 0;
        }

        style.marginLeft = offsetX + 'px';
        style.marginTop = offsetY + 'px';
    },

    updateBounds: function ()
    {
        if (!this.canvas || !this.canvasBounds)
        {
            return;
        }

        var bounds = this.canvasBounds;
        var clientRect = this.canvas.getBoundingClientRect();
        var scrollX = (typeof window !== 'undefined' && window.pageXOffset) ? window.pageXOffset : 0;
        var scrollY = (typeof window !== 'undefined' && window.pageYOffset) ? window.pageYOffset : 0;
        var docEl = (typeof document !== 'undefined') ? document.documentElement : null;
        var clientLeft = (docEl && docEl.clientLeft) ? docEl.clientLeft : 0;
        var clientTop = (docEl && docEl.clientTop) ? docEl.clientTop : 0;

        bounds.x = clientRect.left + scrollX - clientLeft;
        bounds.y = clientRect.top + scrollY - clientTop;
        bounds.width = clientRect.width;
        bounds.height = clientRect.height;
    },

    transformX: function (pageX)
    {
        if (!this.canvasBounds || !this.displayScale)
        {
            return 0;
        }

        return (pageX - this.canvasBounds.left) * this.displayScale.x;
    },

    transformY: function (pageY)
    {
        if (!this.canvasBounds || !this.displayScale)
        {
            return 0;
        }

        return (pageY - this.canvasBounds.top) * this.displayScale.y;
    },

    startListeners: function ()
    {
        if (!this.game)
        {
            return;
        }

        this.stopListeners();

        var _this = this;
        var listeners = this.domlisteners;

        var onOrientationChange = function ()
        {
            _this.getParentBounds();
            _this._checkOrientation = true;
            _this.dirty = true;
            _this.refresh();
        };

        var onWindowResize = function ()
        {
            _this.updateBounds();
            _this.dirty = true;
        };

        var ori = typeof screen !== 'undefined' && screen.orientation;
        var win = typeof window !== 'undefined' ? window : null;

        try
        {
            if (ori && ori.addEventListener && ori.removeEventListener)
            {
                ori.addEventListener('change', onOrientationChange, false);
                listeners.orientationChange = onOrientationChange;
                this._orientationTarget = ori;
            }
            else if (win && win.addEventListener)
            {
                win.addEventListener('orientationchange', onOrientationChange, false);
                listeners.orientationChange = onOrientationChange;
                this._orientationTarget = win;
            }

            if (win && win.addEventListener)
            {
                win.addEventListener('resize', onWindowResize, false);
                listeners.windowResize = onWindowResize;
            }
        }
        catch (err)
        {
            try
            {
                this.stopListeners();
            }
            catch (_e)
            {
                // Preserve original addEventListener error.
            }

            throw err;
        }
    },

    step: function (time, delta)
    {
        if (!this.parent)
        {
            return;
        }

        this._lastCheck += delta;

        if (this.dirty || this._lastCheck > this.resizeInterval)
        {
            if (this.getParentBounds())
            {
                this.refresh();
            }

            this.dirty = false;
            this._lastCheck = 0;
        }
    },

    stopListeners: function ()
    {
        var listeners = this.domlisteners;
        var target = this._orientationTarget;
        var win = typeof window !== 'undefined' ? window : null;
        var g = slimUnsupported.createGuard();

        try
        {
            if (target && listeners.orientationChange !== NOOP && target.removeEventListener)
            {
                g.run(target.removeEventListener, target, target === win ? 'orientationchange' : 'change', listeners.orientationChange, false);
            }

            if (listeners.windowResize !== NOOP && win && win.removeEventListener)
            {
                g.run(win.removeEventListener, win, 'resize', listeners.windowResize, false);
            }
        }
        finally
        {
            listeners.orientationChange = NOOP;
            listeners.windowResize = NOOP;
            this._orientationTarget = null;
        }

        g.rethrow();
    },

    destroy: function ()
    {
        if (!this.game)
        {
            return;
        }

        this.removeAllListeners();
        this.stopListeners();

        if (this.game.events)
        {
            this.game.events.off(GameEvents.BOOT, this.boot, this);
            this.game.events.off(GameEvents.PRE_STEP, this.step, this);
            this.game.events.off(GameEvents.READY, this.refresh, this);
            this.game.events.off(GameEvents.DESTROY, this.destroy, this);
        }

        this._booted = false;
        this.game = null;
        this.canvas = null;
        this.canvasBounds = null;
        this.parent = null;
        this.fullscreenTarget = null;

        this.parentSize.destroy();
        this.gameSize.destroy();
        this.baseSize.destroy();
        this.displaySize.destroy();
    },

    isFullscreen: {
        get: function ()
        {
            return Boolean(this.fullscreen && this.fullscreen.active);
        }
    },

    width: {
        get: function ()
        {
            return this.gameSize.width;
        }
    },

    height: {
        get: function ()
        {
            return this.gameSize.height;
        }
    },

    isPortrait: {
        get: function ()
        {
            return this.orientation === CONST.ORIENTATION.PORTRAIT;
        }
    },

    isLandscape: {
        get: function ()
        {
            return this.orientation === CONST.ORIENTATION.LANDSCAPE;
        }
    },

    isGamePortrait: {
        get: function ()
        {
            return this.height > this.width;
        }
    },

    isGameLandscape: {
        get: function ()
        {
            return this.width > this.height;
        }
    }

});

slimUnsupported.attachPruned(
    ScaleManager.prototype,
    'Scale.ScaleManager',
    'lockOrientation setMaxZoom getMaxZoom startFullscreen fullscreenSuccessHandler fullscreenErrorHandler getFullscreenTarget removeFullscreenTarget stopFullscreen leaveFullScreenSuccessHandler toggleFullscreen onFullScreenChange onFullScreenError getViewPort'
);

module.exports = ScaleManager;
