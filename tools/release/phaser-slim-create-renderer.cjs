/**
 * Slim Core.CreateRenderer for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live renderer negotiation (`customEnvironment`/`canvas` + `AUTO` throw,
 * `AUTO` -> `Features.webGL ? WEBGL : CANVAS`, capability checks & unknown type throw,
 * `!config.antialias` -> `CanvasPool.disableSmoothing()` + crisp CSS image-rendering,
 * `config.canvas` vs `CanvasPool.create()`, `config.canvasStyle`, `HEADLESS` early return,
 * `WebGLRenderer` vs `CanvasRenderer` + `game.context = game.renderer.gameContext`) while:
 * 1. Fixing stock Phaser 3.90's CanvasPool leak: if `WebGLRenderer`, `CanvasRenderer`, or
 *    post-allocation canvas setup throws and `CreateRenderer` allocated `game.canvas` from
 *    `CanvasPool` (`!config.canvas`), rolls back via `CanvasPool.remove(canvas)` and resets
 *    `game.canvas = null` before rethrowing.
 * 2. Dropping compile-time-impossible single-renderer branches (`WEBGL && !CANVAS`,
 *    `!WEBGL && CANVAS`) and inlining crisp interpolation without pulling dead
 *    `display/canvas/CanvasInterpolation.js` (`setBicubic` + `.forEach` closure).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CanvasPool = require('phaser/src/display/canvas/CanvasPool.js');
var CONST = require('phaser/src/const.js');
var Features = require('phaser/src/device/Features.js');

module.exports = function CreateRenderer (game)
{
    var c = game.config;
    var rt = c.renderType;
    var custom = c.customEnvironment || c.canvas;

    if (custom && rt === CONST.AUTO)
    {
        throw new Error('Must set explicit renderType in custom environment');
    }

    if (!custom && rt !== CONST.HEADLESS)
    {
        if (rt === CONST.AUTO) rt = c.renderType = Features.webGL ? CONST.WEBGL : CONST.CANVAS;

        var miss;
        if (rt === CONST.WEBGL) { if (!Features.webGL) miss = 'WebGL'; }
        else if (rt === CONST.CANVAS) { if (!Features.canvas) miss = 'Canvas'; }
        else throw new Error('Unknown value for renderer type: ' + rt);

        if (miss) throw new Error('Cannot create ' + miss + ' context, aborting.');
    }

    if (!c.antialias) CanvasPool.disableSmoothing();

    var sz = game.scale.baseSize;
    var pooled = !c.canvas;
    var canvas = game.canvas = pooled ? CanvasPool.create(game, sz.width, sz.height, rt) : c.canvas;

    if (!pooled)
    {
        canvas.width = sz.width;
        canvas.height = sz.height;
    }

    try
    {
        if (c.canvasStyle) canvas.style = c.canvasStyle;

        if (!c.antialias)
        {
            var st = canvas.style;
            for (var t of 'optimizeSpeed -moz-crisp-edges -o-crisp-edges -webkit-optimize-contrast optimize-contrast crisp-edges pixelated'.split(' '))
            {
                st['image-rendering'] = t;
            }
            st.msInterpolationMode = 'nearest-neighbor';
        }

        if (rt === CONST.HEADLESS) return;

        if (rt === CONST.WEBGL)
        {
            game.renderer = new (require('phaser/src/renderer/webgl/WebGLRenderer.js'))(game);
        }
        else
        {
            game.renderer = new (require('phaser/src/renderer/canvas/CanvasRenderer.js'))(game);
            game.context = game.renderer.gameContext;
        }
    }
    catch (err)
    {
        if (pooled)
        {
            CanvasPool.remove(canvas);
            game.canvas = null;
        }
        throw err;
    }
};
