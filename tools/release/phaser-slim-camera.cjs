/**
 * Slim Cameras.Scene2D.Camera for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Extends stock `BaseCamera` and mixes in `Components.PostPipeline` (slim stub), preserving exact
 * rendering (`preRender`, `worldView`, `midPoint`, `matrix`, `renderRoundPixels`, `useBounds`),
 * slim camera effect properties, `update`, `resetFX`, `stopFollow`, and `destroy`, while pruning
 * unused follow/deadzone/fade/flash/shake/pan/rotateTo/zoomTo orchestration with fail-loud guards.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var BaseCamera = require('phaser/src/cameras/2d/BaseCamera.js');
var Class = require('phaser/src/utils/Class.js');
var Components = require('./phaser-slim-components-index.cjs');
var Effects = require('./phaser-slim-camera-effects.cjs');
var Vector2 = require('./phaser-slim-vector2.cjs');

function unsupportedSlimCamera (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Cameras.Scene2D.Camera.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable Camera follow/FX methods.'
    );
}

var Camera = new Class({

    Extends: BaseCamera,

    Mixins: [
        Components.PostPipeline
    ],

    initialize:

    function Camera (x, y, width, height)
    {
        BaseCamera.call(this, x, y, width, height);

        this.initPostPipeline();

        this.inputEnabled = true;

        this.fadeEffect = new Effects.Fade(this);
        this.flashEffect = new Effects.Flash(this);
        this.shakeEffect = new Effects.Shake(this);
        this.panEffect = new Effects.Pan(this);
        this.rotateToEffect = new Effects.RotateTo(this);
        this.zoomEffect = new Effects.Zoom(this);

        this.lerp = new Vector2(1, 1);
        this.followOffset = new Vector2();
        this.deadzone = null;
        this._follow = null;
    },

    setDeadzone: function () { unsupportedSlimCamera('setDeadzone'); },
    fadeIn: function () { unsupportedSlimCamera('fadeIn'); },
    fadeOut: function () { unsupportedSlimCamera('fadeOut'); },
    fadeFrom: function () { unsupportedSlimCamera('fadeFrom'); },
    fade: function () { unsupportedSlimCamera('fade'); },
    flash: function () { unsupportedSlimCamera('flash'); },
    shake: function () { unsupportedSlimCamera('shake'); },
    pan: function () { unsupportedSlimCamera('pan'); },
    rotateTo: function () { unsupportedSlimCamera('rotateTo'); },
    zoomTo: function () { unsupportedSlimCamera('zoomTo'); },
    setLerp: function () { unsupportedSlimCamera('setLerp'); },
    setFollowOffset: function () { unsupportedSlimCamera('setFollowOffset'); },
    startFollow: function () { unsupportedSlimCamera('startFollow'); },

    stopFollow: function ()
    {
        this._follow = null;

        return this;
    },

    preRender: function ()
    {
        this.renderList.length = 0;

        var width = this.width;
        var height = this.height;
        var halfWidth = width * 0.5;
        var halfHeight = height * 0.5;
        var zoomX = this.zoomX;
        var zoomY = this.zoomY;
        var matrix = this.matrix;

        this.renderRoundPixels = (this.roundPixels && Number.isInteger(zoomX) && Number.isInteger(zoomY));

        var originX = width * this.originX;
        var originY = height * this.originY;

        var sx = this.scrollX;
        var sy = this.scrollY;

        if (this.roundPixels)
        {
            sx = Math.floor(sx);
            sy = Math.floor(sy);
        }

        if (this.useBounds)
        {
            sx = this.clampX(sx);
            sy = this.clampY(sy);
        }

        this.scrollX = sx;
        this.scrollY = sy;

        var midX = sx + halfWidth;
        var midY = sy + halfHeight;

        this.midPoint.set(midX, midY);

        var displayWidth = Math.floor((width / zoomX) + 0.5);
        var displayHeight = Math.floor((height / zoomY) + 0.5);

        var vwx = Math.floor((midX - (displayWidth / 2)) + 0.5);
        var vwy = Math.floor((midY - (displayHeight / 2)) + 0.5);

        this.worldView.setTo(vwx, vwy, displayWidth, displayHeight);

        matrix.applyITRS(
            Math.floor(this.x + originX + 0.5),
            Math.floor(this.y + originY + 0.5),
            this.rotation,
            zoomX, zoomY
        );

        matrix.translate(-originX, -originY);

        this.shakeEffect.preRender();
    },

    resetFX: function ()
    {
        this.rotateToEffect.reset();
        this.panEffect.reset();
        this.shakeEffect.reset();
        this.flashEffect.reset();
        this.fadeEffect.reset();

        return this;
    },

    update: function (time, delta)
    {
        if (this.visible)
        {
            this.rotateToEffect.update(time, delta);
            this.panEffect.update(time, delta);
            this.zoomEffect.update(time, delta);
            this.shakeEffect.update(time, delta);
            this.flashEffect.update(time, delta);
            this.fadeEffect.update(time, delta);
        }
    },

    destroy: function ()
    {
        this.resetFX();

        BaseCamera.prototype.destroy.call(this);

        this._follow = null;
        this.deadzone = null;
    }

});

module.exports = Camera;
