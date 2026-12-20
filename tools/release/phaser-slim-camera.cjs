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
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var EFFECT_KEYS = 'rotateToEffect panEffect zoomEffect shakeEffect flashEffect fadeEffect'.split(' ');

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
        this.deadzone = this._follow = null;
    },

    stopFollow ()
    {
        this._follow = null;

        return this;
    },

    preRender ()
    {
        if (this._destroyed || this._destroying)
        {
            return;
        }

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

        if (this.shakeEffect)
        {
            this.shakeEffect.preRender();
        }
    },

    resetFX ()
    {
        for (var k of EFFECT_KEYS)
        {
            if (this[k]) { this[k].reset(); }
        }

        return this;
    },

    update (time, delta)
    {
        if (this.visible && !this._destroyed && !this._destroying)
        {
            this.rotateToEffect.update(time, delta);
            this.panEffect.update(time, delta);
            this.zoomEffect.update(time, delta);
            this.shakeEffect.update(time, delta);
            this.flashEffect.update(time, delta);
            this.fadeEffect.update(time, delta);
        }
    },

    destroy ()
    {
        var s = this;

        if (s._destroyed || s._destroying)
        {
            return;
        }

        var g = slimUnsupported.createGuard();

        try
        {
            s._destroying = true;

            for (var k0 of EFFECT_KEYS)
            {
                var fx0 = s[k0];

                if (fx0) { g.run(fx0.reset, fx0); }
            }

            s._destroying = false;
            g.run(BaseCamera.prototype.destroy, s);

            s._destroyed = false;
            s._destroying = true;

            for (var k of EFFECT_KEYS)
            {
                var fx = s[k];

                if (fx) { g.run(fx.destroy, fx); }
            }

            if (s.postFX)
            {
                g.run(s.postFX.destroy, s.postFX);
            }

            if (s.postPipelines)
            {
                g.run(s.resetPostPipeline, s, true);
            }

            if (s.preFX)
            {
                g.run(s.preFX.destroy, s.preFX);
            }
        }
        finally
        {
            for (var k2 of EFFECT_KEYS)
            {
                s[k2] = null;
            }

            s.postFX = s.preFX = s._follow = s.deadzone = null;
            s._destroyed = true;
            s._destroying = false;
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    Camera.prototype,
    'Cameras.Scene2D.Camera',
    'setDeadzone fadeIn fadeOut fadeFrom fade flash shake pan rotateTo zoomTo setLerp setFollowOffset startFollow'
);

module.exports = Camera;
