/**
 * Slim Cameras.Scene2D.BaseCamera for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide runs a single main Scene camera using `setViewport`, `setOrigin`, `setZoom`,
 * `setScroll`, `setBackgroundColor`, `setSize`, `getWorldPoint` (Input/Pointer), and
 * standard render-list & transform-matrix lifecycle without camera bounds clamping,
 * camera culling, object ignoring, camera masks, or JSON serialization.
 *
 * Compared to stock Phaser 3.90 `cameras/2d/BaseCamera.js` (~13.2 kB unminified), this:
 * 1. Drops 16 unused camera bounds/culling/ignore/mask/toJSON methods (~560 lines).
 * 2. Preserves exact `AlphaSingle` + `Visible` mixins, `getWorldPoint` affine inverse,
 *    `setBackgroundColor`, `setScene`/`updateSystem` custom-viewport reference counting,
 *    idempotent `destroy()`, and all 14 viewport/scroll/zoom/rotation getters & setters.
 * 3. Fails loudly if pruned bounds/culling/ignore/mask/toJSON APIs are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var Components = require('./phaser-slim-components-index.cjs');
var DegToRad = require('phaser/src/math/DegToRad.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/cameras/2d/events/index.js');
var Rectangle = require('./phaser-slim-geom-rectangle.cjs');
var TransformMatrix = require('phaser/src/gameobjects/components/TransformMatrix.js');
var ValueToColor = require('./phaser-slim-value-to-color.cjs');
var Vector2 = require('./phaser-slim-vector2.cjs');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var BaseCamera = new Class({

    Extends: EventEmitter,

    Mixins: [
        Components.AlphaSingle,
        Components.Visible
    ],

    initialize:

    function BaseCamera (x, y, width, height)
    {
        if (x === undefined) { x = 0; }
        if (y === undefined) { y = 0; }
        if (width === undefined) { width = 0; }
        if (height === undefined) { height = 0; }

        var s = this;

        EventEmitter.call(s);

        s.scene = s.sceneManager = s.scaleManager = s.cameraManager = undefined;
        s.id = s._scrollX = s._scrollY = s._rotation = 0;
        s.name = '';
        s.roundPixels = s.useBounds = s.disableCull = s._customViewport = s._destroying = s._destroyed = false;
        s.dirty = s.transparent = s.isSceneCamera = s.renderRoundPixels = true;
        s.worldView = new Rectangle();
        s._x = x;
        s._y = y;
        s._width = width;
        s._height = height;
        s._bounds = new Rectangle();
        s._zoomX = s._zoomY = 1;
        s.matrix = new TransformMatrix();
        s.backgroundColor = ValueToColor('rgba(0,0,0,0)');
        s.culledObjects = [];
        s.midPoint = new Vector2(width / 2, height / 2);
        s.originX = s.originY = 0.5;
        s.mask = s._maskCamera = null;
        s.renderList = [];
    },

    addToRenderList (child)
    {
        this.renderList.push(child);
    },

    setOrigin (x, y)
    {
        if (x === undefined) { x = 0.5; }
        if (y === undefined) { y = x; }

        this.originX = x;
        this.originY = y;

        return this;
    },

    getWorldPoint (x, y, output)
    {
        if (output === undefined) { output = new Vector2(); }

        var cameraMatrix = this.matrix.matrix;
        var mva = cameraMatrix[0];
        var mvb = cameraMatrix[1];
        var mvc = cameraMatrix[2];
        var mvd = cameraMatrix[3];
        var mve = cameraMatrix[4];
        var mvf = cameraMatrix[5];

        var determinant = (mva * mvd) - (mvb * mvc);

        if (!determinant)
        {
            output.x = x;
            output.y = y;

            return output;
        }

        determinant = 1 / determinant;

        var ima = mvd * determinant;
        var imb = -mvb * determinant;
        var imc = -mvc * determinant;
        var imd = mva * determinant;
        var ime = (mvc * mvf - mvd * mve) * determinant;
        var imf = (mvb * mve - mva * mvf) * determinant;

        var c = Math.cos(this.rotation);
        var s = Math.sin(this.rotation);

        var sx = x + ((this.scrollX * c - this.scrollY * s) * this.zoomX);
        var sy = y + ((this.scrollX * s + this.scrollY * c) * this.zoomY);

        output.x = (sx * ima + sy * imc) + ime;
        output.y = (sx * imb + sy * imd) + imf;

        return output;
    },

    setAngle (value)
    {
        if (value === undefined) { value = 0; }

        this.rotation = DegToRad(value);

        return this;
    },

    setBackgroundColor (color)
    {
        if (color === undefined) { color = 'rgba(0,0,0,0)'; }

        this.backgroundColor = ValueToColor(color);
        this.transparent = (this.backgroundColor.alpha === 0);

        return this;
    },

    setName (value)
    {
        if (value === undefined) { value = ''; }

        this.name = value;

        return this;
    },

    setPosition (x, y)
    {
        if (y === undefined) { y = x; }

        this.x = x;
        this.y = y;

        return this;
    },

    setRotation (value)
    {
        if (value === undefined) { value = 0; }

        this.rotation = value;

        return this;
    },

    setRoundPixels (value)
    {
        this.roundPixels = value;

        return this;
    },

    setScene (scene, isSceneCamera)
    {
        if (isSceneCamera === undefined) { isSceneCamera = true; }

        var s = this;

        if (s.scene && s._customViewport && s.sceneManager)
        {
            s.sceneManager.customViewports--;
            s._customViewport = false;
        }

        s.scene = scene;
        s.isSceneCamera = isSceneCamera;

        var sys = scene.sys;

        s.sceneManager = sys.game.scene;
        s.scaleManager = sys.scale;
        s.cameraManager = sys.cameras;

        s.updateSystem();

        return s;
    },

    setScroll (x, y)
    {
        if (y === undefined) { y = x; }

        this.scrollX = x;
        this.scrollY = y;

        return this;
    },

    setSize (width, height)
    {
        if (height === undefined) { height = width; }

        this._width = width;
        this._height = height;
        this.updateSystem();

        return this;
    },

    setViewport (x, y, width, height)
    {
        this._x = x;
        this._y = y;
        this._width = width;
        this._height = height;
        this.updateSystem();

        return this;
    },

    setZoom (x, y)
    {
        if (x === undefined) { x = 1; }
        if (y === undefined) { y = x; }

        this.zoomX = x === 0 ? 0.001 : x;
        this.zoomY = y === 0 ? 0.001 : y;

        return this;
    },

    update () {},

    setIsSceneCamera (value)
    {
        this.isSceneCamera = value;

        return this;
    },

    updateSystem ()
    {
        var s = this;

        if (!s.scaleManager || !s.sceneManager || !s.isSceneCamera)
        {
            return;
        }

        var custom = (
            s._x !== 0 ||
            s._y !== 0 ||
            s.scaleManager.width !== s._width ||
            s.scaleManager.height !== s._height
        );

        if (custom !== s._customViewport)
        {
            s.sceneManager.customViewports += custom ? 1 : -1;
        }

        s.dirty = true;
        s._customViewport = custom;
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed || s._destroying)
        {
            return;
        }

        s._destroying = true;

        var g = slimUnsupported.createGuard();

        try
        {
            g.run(s.emit, s, Events.DESTROY, s);
            g.run(s.removeAllListeners, s);

            if (s.matrix)
            {
                g.run(s.matrix.destroy, s.matrix);
            }
        }
        finally
        {
            if (s._customViewport)
            {
                s._customViewport = false;

                if (s.sceneManager)
                {
                    s.sceneManager.customViewports--;
                }
            }

            s.culledObjects = [];
            s.renderList = [];
            s._bounds = s.scene = s.scaleManager = s.sceneManager = s.cameraManager = s.mask = s._maskCamera = null;
            s._destroyed = true;
            s._destroying = false;
        }

        g.rethrow();
    },

    x: {
        get () { return this._x; },
        set (value) { this._x = value; this.updateSystem(); }
    },

    y: {
        get () { return this._y; },
        set (value) { this._y = value; this.updateSystem(); }
    },

    width: {
        get () { return this._width; },
        set (value) { this._width = value; this.updateSystem(); }
    },

    height: {
        get () { return this._height; },
        set (value) { this._height = value; this.updateSystem(); }
    },

    scrollX: {
        get () { return this._scrollX; },
        set (value)
        {
            if (value !== this._scrollX)
            {
                this._scrollX = value;
                this.dirty = true;
            }
        }
    },

    scrollY: {
        get () { return this._scrollY; },
        set (value)
        {
            if (value !== this._scrollY)
            {
                this._scrollY = value;
                this.dirty = true;
            }
        }
    },

    zoom: {
        get () { return (this._zoomX + this._zoomY) / 2; },
        set (value)
        {
            this._zoomX = this._zoomY = value;
            this.dirty = true;
        }
    },

    zoomX: {
        get () { return this._zoomX; },
        set (value)
        {
            this._zoomX = value;
            this.dirty = true;
        }
    },

    zoomY: {
        get () { return this._zoomY; },
        set (value)
        {
            this._zoomY = value;
            this.dirty = true;
        }
    },

    rotation: {
        get () { return this._rotation; },
        set (value)
        {
            this._rotation = value;
            this.dirty = true;
        }
    },

    centerX: {
        get () { return this.x + (0.5 * this.width); }
    },

    centerY: {
        get () { return this.y + (0.5 * this.height); }
    },

    displayWidth: {
        get () { return this.width / this.zoomX; }
    },

    displayHeight: {
        get () { return this.height / this.zoomY; }
    }

});

slimUnsupported.attachPruned(
    BaseCamera.prototype,
    'Cameras.Scene2D.BaseCamera',
    'getScroll centerOnX centerOnY centerOn centerToBounds centerToSize cull ignore clampX clampY removeBounds setBounds getBounds setMask clearMask toJSON'
);

module.exports = BaseCamera;
