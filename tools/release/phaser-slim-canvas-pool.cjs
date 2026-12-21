/**
 * Slim Display.Canvas.CanvasPool for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live singleton API (`create`, `create2D`, `createWebGL`, `first`,
 * `remove`, `total`, `free`, `disableSmoothing`, `enableSmoothing`, `pool`) while fixing
 * real upstream Phaser 3.90 bugs & removing unnecessary closure/module overhead:
 * 1. Stock `remove(parent)` runs bare `parent instanceof HTMLCanvasElement`, throwing
 *    `ReferenceError` in Node/VM environments where `HTMLCanvasElement` is undefined.
 * 2. Stock `remove(null)` / `remove(undefined)` matches every already-free container where
 *    `container.parent === null`, unnecessarily resizing every free canvas to 1x1.
 * 3. Stock `remove()` and `total()` allocate a fresh `.forEach(fn)` closure on every call;
 *    slim uses zero-GC `for` loops.
 * 4. Inlines standard `imageSmoothingEnabled` disable (dropping the legacy vendor-prefix
 *    `display/canvas/Smoothing.js` module when nothing else in slim requires it).
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CONST = require('phaser/src/const.js');

var pool = [];
var noSmooth = false;

function first (type)
{
    if (type === undefined) { type = CONST.CANVAS; }

    if (type !== CONST.WEBGL)
    {
        for (var c of pool)
        {
            if (!c.parent && c.type === type) return c;
        }
    }

    return null;
}

function create (parent, width, height, type, selfParent)
{
    if (width === undefined) { width = 1; }
    if (height === undefined) { height = 1; }
    if (type === undefined) { type = CONST.CANVAS; }

    var entry = first(type);

    if (entry === null)
    {
        entry = { parent: parent, canvas: document.createElement('canvas'), type: type };
        if (type === CONST.CANVAS) pool.push(entry);
    }
    else
    {
        entry.parent = parent;
    }

    var canvas = entry.canvas;

    if (selfParent) entry.parent = canvas;

    canvas.width = width;
    canvas.height = height;

    if (noSmooth && type === CONST.CANVAS)
    {
        var ctx = canvas.getContext('2d', { willReadFrequently: false });

        if (ctx && 'imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
    }

    return canvas;
}

function remove (parent)
{
    if (parent == null) return;

    var isCanvas = typeof HTMLCanvasElement === 'function' && parent instanceof HTMLCanvasElement;

    for (var c of pool)
    {
        if (c.canvas === parent || (!isCanvas && c.parent === parent))
        {
            c.parent = null;
            c.canvas.width = c.canvas.height = 1;
        }
    }
}

function total ()
{
    var n = 0;

    for (var c of pool) if (c.parent) n++;

    return n;
}

module.exports = {
    create,
    create2D (p, w, h) { return create(p, w, h, CONST.CANVAS); },
    createWebGL (p, w, h) { return create(p, w, h, CONST.WEBGL); },
    first,
    remove,
    total,
    free () { return pool.length - total(); },
    disableSmoothing () { noSmooth = true; },
    enableSmoothing () { noSmooth = false; },
    pool
};
