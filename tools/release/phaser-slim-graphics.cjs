/**
 * Slim GameObjects.Graphics for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide draws all runtime vector visuals and baked highway/pill textures using
 * `lineStyle`, `fillStyle`, path primitives (`beginPath`/`closePath`/`moveTo`/`lineTo`/
 * `fillPath`/`strokePath`), `fillRect`, `strokeRect`, `fillTriangle`, `clear`, and
 * `generateTexture` without ellipses, arcs/slices, rounded rects, gradients, point/shape
 * wrappers, `setDefaultStyles`, or canvas-stack transforms.
 *
 * Compared to stock Phaser 3.90 `gameobjects/graphics/Graphics.js` (~45 kB source), this:
 * 1. Drops the `Ellipse` dependency (allowing `phaser-slim-geom-ellipse.cjs` to tree-shake
 *    completely out of `phaser-engine`), plus `GetFastValue`, `GetValue`, and `MATH_CONST`.
 * 2. Preserves all 10 stock mixins, initial `lineStyle(1, 0, 0)` + `fillStyle(0, 0)` command
 *    buffer state (required by `src/render/fastGraphicsBatch.ts`), all 14 live methods with
 *    exact `Commands.*` opcodes and arguments, idempotent `preDestroy`, and `Graphics.TargetCamera`.
 * 3. Fails loudly on all 33 pruned methods and on `options.fillStyle` / `options.lineStyle`
 *    passed to the constructor before mutating Scene state.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var BaseCamera = require('phaser/src/cameras/2d/BaseCamera.js');
var Class = require('phaser/src/utils/Class.js');
var Commands = require('phaser/src/gameobjects/graphics/Commands.js');
var Components = require('phaser/src/gameobjects/components/index.js');
var GameObject = require('phaser/src/gameobjects/GameObject.js');
var Render = require('phaser/src/gameobjects/graphics/GraphicsRender.js');

var PRUNED_METHODS = [
    'setDefaultStyles',
    'fillGradientStyle',
    'lineGradientStyle',
    'fill',
    'stroke',
    'fillPoint',
    'fillPointShape',
    'strokeTriangle',
    'strokeTriangleShape',
    'fillTriangleShape',
    'fillRectShape',
    'strokeRectShape',
    'fillRoundedRect',
    'strokeRoundedRect',
    'fillCircle',
    'strokeCircle',
    'fillCircleShape',
    'strokeCircleShape',
    'fillEllipse',
    'strokeEllipse',
    'fillEllipseShape',
    'strokeEllipseShape',
    'strokeLineShape',
    'lineBetween',
    'fillPoints',
    'strokePoints',
    'arc',
    'slice',
    'save',
    'restore',
    'translateCanvas',
    'scaleCanvas',
    'rotateCanvas'
];

function unsupportedSlimGraphics (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] GameObjects.Graphics.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable pruned Graphics shape/gradient/transform helpers.'
    );
}

var Graphics = new Class({

    Extends: GameObject,

    Mixins: [
        Components.AlphaSingle,
        Components.BlendMode,
        Components.Depth,
        Components.Mask,
        Components.Pipeline,
        Components.PostPipeline,
        Components.Transform,
        Components.Visible,
        Components.ScrollFactor,
        Render
    ],

    initialize:

    function Graphics (scene, options)
    {
        if (options && (options.fillStyle || options.lineStyle))
        {
            unsupportedSlimGraphics('setDefaultStyles');
        }

        var x = (options && options.x !== undefined) ? options.x : 0;
        var y = (options && options.y !== undefined) ? options.y : 0;

        GameObject.call(this, scene, 'Graphics');

        this.setPosition(x, y);
        this.initPipeline();
        this.initPostPipeline();

        this.displayOriginX = 0;
        this.displayOriginY = 0;

        this.commandBuffer = [];

        this.defaultFillColor = -1;
        this.defaultFillAlpha = 1;

        this.defaultStrokeWidth = 1;
        this.defaultStrokeColor = -1;
        this.defaultStrokeAlpha = 1;

        this._lineWidth = 1;

        this.lineStyle(1, 0, 0);
        this.fillStyle(0, 0);
    },

    lineStyle: function (lineWidth, color, alpha)
    {
        if (alpha === undefined) { alpha = 1; }

        this.commandBuffer.push(
            Commands.LINE_STYLE,
            lineWidth, color, alpha
        );

        this._lineWidth = lineWidth;

        return this;
    },

    fillStyle: function (color, alpha)
    {
        if (alpha === undefined) { alpha = 1; }

        this.commandBuffer.push(
            Commands.FILL_STYLE,
            color, alpha
        );

        return this;
    },

    beginPath: function ()
    {
        this.commandBuffer.push(
            Commands.BEGIN_PATH
        );

        return this;
    },

    closePath: function ()
    {
        this.commandBuffer.push(
            Commands.CLOSE_PATH
        );

        return this;
    },

    fillPath: function ()
    {
        this.commandBuffer.push(
            Commands.FILL_PATH
        );

        return this;
    },

    strokePath: function ()
    {
        this.commandBuffer.push(
            Commands.STROKE_PATH
        );

        return this;
    },

    fillRect: function (x, y, width, height)
    {
        this.commandBuffer.push(
            Commands.FILL_RECT,
            x, y, width, height
        );

        return this;
    },

    strokeRect: function (x, y, width, height)
    {
        var lineWidthHalf = this._lineWidth / 2;
        var minx = x - lineWidthHalf;
        var maxx = x + lineWidthHalf;

        this.beginPath();
        this.moveTo(x, y);
        this.lineTo(x, y + height);
        this.strokePath();

        this.beginPath();
        this.moveTo(x + width, y);
        this.lineTo(x + width, y + height);
        this.strokePath();

        this.beginPath();
        this.moveTo(minx, y);
        this.lineTo(maxx + width, y);
        this.strokePath();

        this.beginPath();
        this.moveTo(minx, y + height);
        this.lineTo(maxx + width, y + height);
        this.strokePath();

        return this;
    },

    fillTriangle: function (x0, y0, x1, y1, x2, y2)
    {
        this.commandBuffer.push(
            Commands.FILL_TRIANGLE,
            x0, y0, x1, y1, x2, y2
        );

        return this;
    },

    lineTo: function (x, y)
    {
        this.commandBuffer.push(
            Commands.LINE_TO,
            x, y
        );

        return this;
    },

    moveTo: function (x, y)
    {
        this.commandBuffer.push(
            Commands.MOVE_TO,
            x, y
        );

        return this;
    },

    clear: function ()
    {
        this.commandBuffer.length = 0;

        if (this.defaultFillColor > -1)
        {
            this.fillStyle(this.defaultFillColor, this.defaultFillAlpha);
        }

        if (this.defaultStrokeColor > -1)
        {
            this.lineStyle(this.defaultStrokeWidth, this.defaultStrokeColor, this.defaultStrokeAlpha);
        }

        return this;
    },

    generateTexture: function (key, width, height)
    {
        if (!this.scene || !this.scene.sys)
        {
            return this;
        }

        var sys = this.scene.sys;
        var renderer = sys.game.renderer;

        if (width === undefined) { width = sys.scale.width; }
        if (height === undefined) { height = sys.scale.height; }

        var cam = Graphics.TargetCamera;
        var texture = null;
        var createdKey = false;
        var ctx = null;
        var willRead = { willReadFrequently: true };

        try
        {
            cam.setScene(this.scene);
            cam.setViewport(0, 0, width, height);
            cam.scrollX = this.x;
            cam.scrollY = this.y;

            if (typeof key === 'string')
            {
                if (sys.textures.exists(key))
                {
                    texture = sys.textures.get(key);

                    var existingSrc = texture ? texture.getSourceImage() : null;

                    if (existingSrc && typeof existingSrc.getContext === 'function')
                    {
                        ctx = existingSrc.getContext('2d', willRead);
                    }
                }
                else
                {
                    texture = sys.textures.createCanvas(key, width, height);

                    if (texture)
                    {
                        createdKey = true;

                        var newSrc = texture.getSourceImage();

                        if (newSrc && typeof newSrc.getContext === 'function')
                        {
                            ctx = newSrc.getContext('2d', willRead);
                        }
                    }
                }
            }
            else if (key && typeof key.getContext === 'function')
            {
                ctx = key.getContext('2d', willRead);
            }

            if (ctx)
            {
                this.renderCanvas(renderer, this, cam, null, ctx, false);

                if (texture && typeof texture.refresh === 'function')
                {
                    texture.refresh();
                }
            }
            else if (createdKey && texture && typeof texture.destroy === 'function')
            {
                texture.destroy();
            }
        }
        catch (err)
        {
            if (createdKey && texture && typeof texture.destroy === 'function')
            {
                texture.destroy();
            }

            throw err;
        }
        finally
        {
            if (cam.renderList)
            {
                cam.renderList.length = 0;
            }
            cam.scene = null;
            cam.sceneManager = null;
            cam.scaleManager = null;
            cam.cameraManager = null;
        }

        return this;
    },

    preDestroy: function ()
    {
        this.commandBuffer = [];
    }

});

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (name)
    {
        Graphics.prototype[name] = function ()
        {
            unsupportedSlimGraphics(name);
        };
    })(PRUNED_METHODS[p]);
}

Graphics.TargetCamera = new BaseCamera(0, 0, 0, 0);

module.exports = Graphics;
