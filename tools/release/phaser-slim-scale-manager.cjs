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

function parseDim (val, parentDim, winProp)
{
    if (typeof val !== 'string')
    {
        return val;
    }

    var n = parseInt(val, 10);

    return val.slice(-1) !== '%' ? n : Math.floor((parentDim || window[winProp]) * (n / 100));
}

function floorBase (s)
{
    if (s.autoRound)
    {
        s.baseSize.width = Math.floor(s.baseSize.width);
        s.baseSize.height = Math.floor(s.baseSize.height);
    }
}

function readCanvasBounds (canvas, bounds, checkOnly)
{
    var rect = canvas.getBoundingClientRect();
    var win = typeof window !== 'undefined' && window;
    var docEl = typeof document !== 'undefined' && document.documentElement;
    var x = rect.left + (win && win.pageXOffset || 0) - (docEl && docEl.clientLeft || 0);
    var y = rect.top + (win && win.pageYOffset || 0) - (docEl && docEl.clientTop || 0);

    if (checkOnly)
    {
        return x !== bounds.x || y !== bounds.y;
    }

    bounds.x = x;
    bounds.y = y;
    bounds.width = rect.width;
    bounds.height = rect.height;
}

var ScaleManager = new Class({

    Extends: EventEmitter,

    initialize:

    function ScaleManager (game)
    {
        EventEmitter.call(this);

        var s = this;

        s.game = game;
        s.canvas = s.fullscreen = undefined;
        s.canvasBounds = new Rectangle();
        s.parent = s.fullscreenTarget = s._orientationTarget = null;
        s.parentSize = new Size();
        s.gameSize = new Size();
        s.baseSize = new Size();
        s.displaySize = new Size();
        s.scaleMode = CONST.SCALE_MODE.NONE;
        s.zoom = 1;
        s.displayScale = new Vector2(1, 1);
        s.autoCenter = CONST.CENTER.NO_CENTER;
        s.orientation = CONST.ORIENTATION.LANDSCAPE;
        s.resizeInterval = 500;
        s._lastCheck = 0;
        s.parentIsWindow = s._resetZoom = s.autoRound = s._createdFullscreenTarget = s.dirty = s._checkOrientation = s._booted = s._destroying = s._destroyed = false;
        s.domlisteners = {
            orientationChange: NOOP,
            windowResize: NOOP,
            fullScreenChange: NOOP,
            fullScreenError: NOOP
        };
    },

    preBoot ()
    {
        this.parseConfig(this.game.config);
        this.game.events.once(GameEvents.BOOT, this.boot, this);
    },

    boot ()
    {
        var s = this;

        if (s._booted || s._destroyed || s._destroying || !s.game)
        {
            return;
        }

        var scaleMode = s.scaleMode;

        if (scaleMode === CONST.SCALE_MODE.EXPAND)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.EXPAND');
        }

        s._booted = true;

        var game = s.game;

        try
        {
            s.canvas = game.canvas;
            s.fullscreen = game.device.fullscreen;

            if (scaleMode !== CONST.SCALE_MODE.RESIZE)
            {
                s.displaySize.setAspectMode(scaleMode);
            }

            if (scaleMode === CONST.SCALE_MODE.NONE)
            {
                s.resize(s.width, s.height);
            }
            else
            {
                s.getParentBounds();

                if (s.parentSize.width > 0 && s.parentSize.height > 0)
                {
                    s.displaySize.setParent(s.parentSize);
                }

                s.refresh();
            }

            if (s.game)
            {
                game.events.on(GameEvents.PRE_STEP, s.step, s);
                game.events.once(GameEvents.READY, s.refresh, s);
                game.events.once(GameEvents.DESTROY, s.destroy, s);

                s.startListeners();
            }
        }
        catch (err)
        {
            s._booted = false;

            var g = slimUnsupported.createGuard();

            g.off(game && game.events, [
                GameEvents.PRE_STEP, s.step,
                GameEvents.READY, s.refresh,
                GameEvents.DESTROY, s.destroy
            ], s);

            g.run(s.stopListeners, s);

            throw err;
        }
    },

    parseConfig (config)
    {
        var s = this;

        s.getParent(config);
        s.getParentBounds();

        var scaleMode = config.scaleMode;
        var zoom = config.zoom;
        var autoRound = config.autoRound;

        if (scaleMode === CONST.SCALE_MODE.EXPAND)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.EXPAND');
        }

        var width = parseDim(config.width, s.parentSize.width, 'innerWidth');
        var height = parseDim(config.height, s.parentSize.height, 'innerHeight');

        s.scaleMode = scaleMode;
        s.autoRound = autoRound;
        s.autoCenter = config.autoCenter;
        s.resizeInterval = config.resizeInterval;

        if (autoRound)
        {
            width = Math.floor(width);
            height = Math.floor(height);
        }

        s.gameSize.setSize(width, height);

        if (zoom === CONST.ZOOM.MAX_ZOOM)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.getMaxZoom');
        }

        s.zoom = zoom;

        if (zoom !== 1)
        {
            s._resetZoom = true;
        }

        s.baseSize.setSize(width, height);
        floorBase(s);

        if (config.minWidth > 0)
        {
            s.displaySize.setMin(config.minWidth * zoom, config.minHeight * zoom);
        }

        if (config.maxWidth > 0)
        {
            s.displaySize.setMax(config.maxWidth * zoom, config.maxHeight * zoom);
        }

        s.displaySize.setSize(width, height);

        if (config.snapWidth > 0 || config.snapHeight > 0)
        {
            s.displaySize.setSnap(config.snapWidth, config.snapHeight);
        }

        s.orientation = GetScreenOrientation(width, height);
    },

    getParent (config)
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
                document.documentElement.style.height = document.body.style.height = '100%';

                DOMRect = this.parent.getBoundingClientRect();

                if (!this.parentIsWindow && DOMRect.height === 0)
                {
                    var st = this.parent.style;
                    st.overflow = 'hidden';
                    st.width = st.height = '100%';
                }
            }
        }
    },

    getParentBounds ()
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
            return readCanvasBounds(this.canvas, this.canvasBounds, true);
        }

        return false;
    },

    setParentSize (width, height)
    {
        this.parentSize.setSize(width, height);

        return this.refresh();
    },

    setGameSize (width, height)
    {
        var s = this;

        if (!Number.isFinite(width) || !Number.isFinite(height))
        {
            return s;
        }

        if (s.autoRound)
        {
            width = Math.floor(width);
            height = Math.floor(height);
        }

        var aspectRatio = width / height;

        if (width <= 0 || height <= 0 || !Number.isFinite(aspectRatio) || aspectRatio <= 0)
        {
            return s;
        }

        var previousWidth = s.width;
        var previousHeight = s.height;

        s.gameSize.resize(width, height);
        s.baseSize.resize(width, height);
        floorBase(s);

        s.displaySize.setAspectRatio(aspectRatio);

        if (s.canvas)
        {
            s.canvas.width = s.baseSize.width;
            s.canvas.height = s.baseSize.height;
        }

        return s.refresh(previousWidth, previousHeight);
    },

    resize (width, height)
    {
        var s = this;
        var zoom = s.zoom;
        var autoRound = s.autoRound;

        if (autoRound)
        {
            width = Math.floor(width);
            height = Math.floor(height);
        }

        var previousWidth = s.width;
        var previousHeight = s.height;

        s.gameSize.resize(width, height);
        s.baseSize.resize(width, height);
        floorBase(s);

        s.displaySize.setSize(width * zoom, height * zoom);

        if (s.canvas)
        {
            s.canvas.width = s.baseSize.width;
            s.canvas.height = s.baseSize.height;

            var styleWidth = width * zoom;
            var styleHeight = height * zoom;

            if (autoRound)
            {
                styleWidth = Math.floor(styleWidth);
                styleHeight = Math.floor(styleHeight);
            }

            if (styleWidth !== width || styleHeight !== height)
            {
                var style = s.canvas.style;
                style.width = styleWidth + 'px';
                style.height = styleHeight + 'px';
            }
        }

        return s.refresh(previousWidth, previousHeight);
    },

    setZoom (value)
    {
        this.zoom = value;
        this._resetZoom = true;

        return this.refresh();
    },

    setSnap (snapWidth, snapHeight)
    {
        if (snapWidth === undefined) { snapWidth = 0; }
        if (snapHeight === undefined) { snapHeight = snapWidth; }

        this.displaySize.setSnap(snapWidth, snapHeight);

        return this.refresh();
    },

    refresh (previousWidth, previousHeight)
    {
        var s = this;

        if (previousWidth === undefined) { previousWidth = s.width; }
        if (previousHeight === undefined) { previousHeight = s.height; }

        if (!s.canvasBounds || !s.displayScale)
        {
            return s;
        }

        s.updateScale();
        s.updateBounds();
        s.updateOrientation();

        if (!s.game || !s.canvasBounds || !s.displayScale)
        {
            return s;
        }

        s.displayScale.set(
            s.canvasBounds.width > 0 ? s.baseSize.width / s.canvasBounds.width : 1,
            s.canvasBounds.height > 0 ? s.baseSize.height / s.canvasBounds.height : 1
        );

        s.emit(Events.RESIZE, s.gameSize, s.baseSize, s.displaySize, previousWidth, previousHeight);

        return s;
    },

    updateOrientation ()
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

    updateScale ()
    {
        var s = this;
        var mode = s.scaleMode;
        var style = s.canvas ? s.canvas.style : null;
        var ds = s.displaySize;

        if (mode === CONST.SCALE_MODE.EXPAND)
        {
            slimUnsupported.unsupported('Scale.ScaleManager.EXPAND');
        }

        if (mode === CONST.SCALE_MODE.NONE)
        {
            ds.setSize(s.gameSize.width * s.zoom, s.gameSize.height * s.zoom);
        }
        else
        {
            ds.setSize(s.parentSize.width, s.parentSize.height);

            if (mode === CONST.SCALE_MODE.RESIZE)
            {
                s.gameSize.setSize(ds.width, ds.height);
                s.baseSize.setSize(ds.width, ds.height);
            }
        }

        var styleWidth = ds.width;
        var styleHeight = ds.height;

        if (s.autoRound)
        {
            styleWidth = Math.floor(styleWidth);
            styleHeight = Math.floor(styleHeight);
        }

        if (mode === CONST.SCALE_MODE.RESIZE)
        {
            if (s.canvas)
            {
                s.canvas.width = styleWidth;
                s.canvas.height = styleHeight;
            }
        }
        else if (mode !== CONST.SCALE_MODE.NONE || s._resetZoom)
        {
            if (style)
            {
                style.width = styleWidth + 'px';
                style.height = styleHeight + 'px';
            }

            if (mode === CONST.SCALE_MODE.NONE)
            {
                s._resetZoom = false;
            }
        }

        s.getParentBounds();
        s.updateCenter();
    },

    updateCenter ()
    {
        var autoCenter = this.autoCenter;

        if (autoCenter === CONST.CENTER.NO_CENTER || !this.canvas)
        {
            return;
        }

        var canvas = this.canvas;
        var style = canvas.style;
        var bounds = canvas.getBoundingClientRect();
        var offsetX = autoCenter === CONST.CENTER.CENTER_VERTICALLY ? 0 : Math.floor((this.parentSize.width - bounds.width) / 2);
        var offsetY = autoCenter === CONST.CENTER.CENTER_HORIZONTALLY ? 0 : Math.floor((this.parentSize.height - bounds.height) / 2);

        style.marginLeft = offsetX + 'px';
        style.marginTop = offsetY + 'px';
    },

    updateBounds ()
    {
        if (this.canvas && this.canvasBounds)
        {
            readCanvasBounds(this.canvas, this.canvasBounds, false);
        }
    },

    transformX (pageX)
    {
        return (this.canvasBounds && this.displayScale) ? (pageX - this.canvasBounds.left) * this.displayScale.x : 0;
    },

    transformY (pageY)
    {
        return (this.canvasBounds && this.displayScale) ? (pageY - this.canvasBounds.top) * this.displayScale.y : 0;
    },

    startListeners ()
    {
        var s = this;

        if (!s.game || s._destroyed || s._destroying)
        {
            return;
        }

        s.stopListeners();

        var listeners = s.domlisteners;

        var onOrientationChange = function ()
        {
            s.getParentBounds();
            s._checkOrientation = s.dirty = true;
            s.refresh();
        };

        var onWindowResize = function ()
        {
            s.updateBounds();
            s.dirty = true;
        };

        var ori = typeof screen !== 'undefined' && screen.orientation;
        var win = typeof window !== 'undefined' ? window : null;

        try
        {
            if (ori && ori.addEventListener && ori.removeEventListener)
            {
                ori.addEventListener('change', onOrientationChange, false);
                listeners.orientationChange = onOrientationChange;
                s._orientationTarget = ori;
            }
            else if (win && win.addEventListener)
            {
                win.addEventListener('orientationchange', onOrientationChange, false);
                listeners.orientationChange = onOrientationChange;
                s._orientationTarget = win;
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
                s.stopListeners();
            }
            catch (_e)
            {
                // Preserve original addEventListener error.
            }

            throw err;
        }
    },

    step (time, delta)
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

    stopListeners ()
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
            listeners.orientationChange = listeners.windowResize = NOOP;
            this._orientationTarget = null;
        }

        g.rethrow();
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed || s._destroying || !s.game)
        {
            return;
        }

        s._destroying = true;

        var game = s.game;
        var ev = game.events;
        var g = slimUnsupported.createGuard();

        try
        {
            g.run(s.removeAllListeners, s);
            g.run(s.stopListeners, s);
            g.off(ev, [
                GameEvents.BOOT, s.boot,
                GameEvents.PRE_STEP, s.step,
                GameEvents.READY, s.refresh,
                GameEvents.DESTROY, s.destroy
            ], s);

            for (var size of [ s.parentSize, s.gameSize, s.baseSize, s.displaySize ])
            {
                if (size) { g.run(size.destroy, size); }
            }
        }
        finally
        {
            s._destroyed = true;
            s._destroying = false;
            s._booted = false;
            s.game = s.canvas = s.canvasBounds = s.parent = s.fullscreenTarget = null;
        }

        g.rethrow();
    },

    isFullscreen: {
        get () { return Boolean(this.fullscreen && this.fullscreen.active); }
    },

    width: {
        get () { return this.gameSize.width; }
    },

    height: {
        get () { return this.gameSize.height; }
    },

    isPortrait: {
        get () { return this.orientation === CONST.ORIENTATION.PORTRAIT; }
    },

    isLandscape: {
        get () { return this.orientation === CONST.ORIENTATION.LANDSCAPE; }
    },

    isGamePortrait: {
        get () { return this.height > this.width; }
    },

    isGameLandscape: {
        get () { return this.width > this.height; }
    }

});

slimUnsupported.attachPruned(
    ScaleManager.prototype,
    'Scale.ScaleManager',
    'lockOrientation setMaxZoom getMaxZoom startFullscreen fullscreenSuccessHandler fullscreenErrorHandler getFullscreenTarget removeFullscreenTarget stopFullscreen leaveFullScreenSuccessHandler toggleFullscreen onFullScreenChange onFullScreenError getViewPort'
);

module.exports = ScaleManager;
