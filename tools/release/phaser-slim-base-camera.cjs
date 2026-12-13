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

function unsupportedSlimBaseCamera (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Cameras.Scene2D.BaseCamera.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable camera bounds, culling, masks, ignore filters, or JSON export.'
    );
}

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

        EventEmitter.call(this);

        this.scene = undefined;
        this.sceneManager = undefined;
        this.scaleManager = undefined;
        this.cameraManager = undefined;
        this.id = 0;
        this.name = '';
        this.roundPixels = false;
        this.useBounds = false;
        this.worldView = new Rectangle();
        this.dirty = true;
        this._x = x;
        this._y = y;
        this._width = width;
        this._height = height;
        this._bounds = new Rectangle();
        this._scrollX = 0;
        this._scrollY = 0;
        this._zoomX = 1;
        this._zoomY = 1;
        this._rotation = 0;
        this.matrix = new TransformMatrix();
        this.transparent = true;
        this.backgroundColor = ValueToColor('rgba(0,0,0,0)');
        this.disableCull = false;
        this.culledObjects = [];
        this.midPoint = new Vector2(width / 2, height / 2);
        this.originX = 0.5;
        this.originY = 0.5;
        this._customViewport = false;
        this.mask = null;
        this._maskCamera = null;
        this.renderList = [];
        this.isSceneCamera = true;
        this.renderRoundPixels = true;
        this._destroyed = false;
    },

    addToRenderList: function (child)
    {
        this.renderList.push(child);
    },

    setOrigin: function (x, y)
    {
        if (x === undefined) { x = 0.5; }
        if (y === undefined) { y = x; }

        this.originX = x;
        this.originY = y;

        return this;
    },

    getWorldPoint: function (x, y, output)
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

    setAngle: function (value)
    {
        if (value === undefined) { value = 0; }

        this.rotation = DegToRad(value);

        return this;
    },

    setBackgroundColor: function (color)
    {
        if (color === undefined) { color = 'rgba(0,0,0,0)'; }

        this.backgroundColor = ValueToColor(color);
        this.transparent = (this.backgroundColor.alpha === 0);

        return this;
    },

    setName: function (value)
    {
        if (value === undefined) { value = ''; }

        this.name = value;

        return this;
    },

    setPosition: function (x, y)
    {
        if (y === undefined) { y = x; }

        this.x = x;
        this.y = y;

        return this;
    },

    setRotation: function (value)
    {
        if (value === undefined) { value = 0; }

        this.rotation = value;

        return this;
    },

    setRoundPixels: function (value)
    {
        this.roundPixels = value;

        return this;
    },

    setScene: function (scene, isSceneCamera)
    {
        if (isSceneCamera === undefined) { isSceneCamera = true; }

        if (this.scene && this._customViewport && this.sceneManager)
        {
            this.sceneManager.customViewports--;
            this._customViewport = false;
        }

        this.scene = scene;
        this.isSceneCamera = isSceneCamera;

        var sys = scene.sys;

        this.sceneManager = sys.game.scene;
        this.scaleManager = sys.scale;
        this.cameraManager = sys.cameras;

        this.updateSystem();

        return this;
    },

    setScroll: function (x, y)
    {
        if (y === undefined) { y = x; }

        this.scrollX = x;
        this.scrollY = y;

        return this;
    },

    setSize: function (width, height)
    {
        if (height === undefined) { height = width; }

        this._width = width;
        this._height = height;
        this.updateSystem();

        return this;
    },

    setViewport: function (x, y, width, height)
    {
        this._x = x;
        this._y = y;
        this._width = width;
        this._height = height;
        this.updateSystem();

        return this;
    },

    setZoom: function (x, y)
    {
        if (x === undefined) { x = 1; }
        if (y === undefined) { y = x; }

        if (x === 0) { x = 0.001; }
        if (y === 0) { y = 0.001; }

        this.zoomX = x;
        this.zoomY = y;

        return this;
    },

    update: function () {},

    setIsSceneCamera: function (value)
    {
        this.isSceneCamera = value;

        return this;
    },

    updateSystem: function ()
    {
        if (!this.scaleManager || !this.isSceneCamera)
        {
            return;
        }

        var custom = (
            this._x !== 0 ||
            this._y !== 0 ||
            this.scaleManager.width !== this._width ||
            this.scaleManager.height !== this._height
        );

        var sceneManager = this.sceneManager;

        if (custom && !this._customViewport)
        {
            sceneManager.customViewports++;
        }
        else if (!custom && this._customViewport)
        {
            sceneManager.customViewports--;
        }

        this.dirty = true;
        this._customViewport = custom;
    },

    getScroll: function () { unsupportedSlimBaseCamera('getScroll'); },
    centerOnX: function () { unsupportedSlimBaseCamera('centerOnX'); },
    centerOnY: function () { unsupportedSlimBaseCamera('centerOnY'); },
    centerOn: function () { unsupportedSlimBaseCamera('centerOn'); },
    centerToBounds: function () { unsupportedSlimBaseCamera('centerToBounds'); },
    centerToSize: function () { unsupportedSlimBaseCamera('centerToSize'); },
    cull: function () { unsupportedSlimBaseCamera('cull'); },
    ignore: function () { unsupportedSlimBaseCamera('ignore'); },
    clampX: function () { unsupportedSlimBaseCamera('clampX'); },
    clampY: function () { unsupportedSlimBaseCamera('clampY'); },
    removeBounds: function () { unsupportedSlimBaseCamera('removeBounds'); },
    setBounds: function () { unsupportedSlimBaseCamera('setBounds'); },
    getBounds: function () { unsupportedSlimBaseCamera('getBounds'); },
    setMask: function () { unsupportedSlimBaseCamera('setMask'); },
    clearMask: function () { unsupportedSlimBaseCamera('clearMask'); },
    toJSON: function () { unsupportedSlimBaseCamera('toJSON'); },

    destroy: function ()
    {
        if (this._destroyed)
        {
            return;
        }

        this._destroyed = true;

        this.emit(Events.DESTROY, this);
        this.removeAllListeners();

        if (this.matrix)
        {
            this.matrix.destroy();
        }

        this.culledObjects = [];

        if (this._customViewport && this.sceneManager)
        {
            this.sceneManager.customViewports--;
            this._customViewport = false;
        }

        this.renderList = [];
        this._bounds = null;
        this.scene = null;
        this.scaleManager = null;
        this.sceneManager = null;
        this.cameraManager = null;
    },

    x: {
        get: function () { return this._x; },
        set: function (value) { this._x = value; this.updateSystem(); }
    },

    y: {
        get: function () { return this._y; },
        set: function (value) { this._y = value; this.updateSystem(); }
    },

    width: {
        get: function () { return this._width; },
        set: function (value) { this._width = value; this.updateSystem(); }
    },

    height: {
        get: function () { return this._height; },
        set: function (value) { this._height = value; this.updateSystem(); }
    },

    scrollX: {
        get: function () { return this._scrollX; },
        set: function (value)
        {
            if (value !== this._scrollX)
            {
                this._scrollX = value;
                this.dirty = true;
            }
        }
    },

    scrollY: {
        get: function () { return this._scrollY; },
        set: function (value)
        {
            if (value !== this._scrollY)
            {
                this._scrollY = value;
                this.dirty = true;
            }
        }
    },

    zoom: {
        get: function () { return (this._zoomX + this._zoomY) / 2; },
        set: function (value)
        {
            this._zoomX = value;
            this._zoomY = value;
            this.dirty = true;
        }
    },

    zoomX: {
        get: function () { return this._zoomX; },
        set: function (value)
        {
            this._zoomX = value;
            this.dirty = true;
        }
    },

    zoomY: {
        get: function () { return this._zoomY; },
        set: function (value)
        {
            this._zoomY = value;
            this.dirty = true;
        }
    },

    rotation: {
        get: function () { return this._rotation; },
        set: function (value)
        {
            this._rotation = value;
            this.dirty = true;
        }
    },

    centerX: {
        get: function () { return this.x + (0.5 * this.width); }
    },

    centerY: {
        get: function () { return this.y + (0.5 * this.height); }
    },

    displayWidth: {
        get: function () { return this.width / this.zoomX; }
    },

    displayHeight: {
        get: function () { return this.height / this.zoomY; }
    }

});

module.exports = BaseCamera;
