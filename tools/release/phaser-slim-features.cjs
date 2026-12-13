/**
 * Slim Device.Features for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `device/Features.js`, this:
 * 1. Preserves exact `Features.webGL` (real `getContext('webgl')` probe so `Phaser.AUTO`
 *    falls back reliably to Canvas2D when WebGL is disabled/blocklisted, with guaranteed
 *    `try/finally` `CanvasPool.remove(canvas)` cleanup) and `Features.canvas`.
 * 2. Eliminates stock Phaser's cold-boot throwaway Canvas2D allocation + `ctx2D.createImageData(1, 1)`
 *    check (modern ES2022 browsers always back `ImageData.data` with `Uint8ClampedArray`).
 * 3. Eliminates side-effectful global mutations of `navigator.getUserMedia`, `navigator.vibrate`,
 *    and `window.URL`, while keeping all 13 `Phaser.Device.Features` flags populated read-only.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CanvasPool = require('phaser/src/display/canvas/CanvasPool.js');

var Features = {
    canvas: false,
    canvasBitBltShift: null,
    file: false,
    fileSystem: false,
    getUserMedia: false,
    littleEndian: false,
    localStorage: false,
    pointerLock: false,
    stableSort: false,
    support32bit: false,
    vibration: false,
    webGL: false,
    worker: false
};

function checkIsLittleEndian ()
{
    var a = new ArrayBuffer(4);
    var b = new Uint8Array(a);
    var c = new Uint32Array(a);

    b[0] = 0xa1;
    b[1] = 0xb2;
    b[2] = 0xc3;
    b[3] = 0xd4;

    if (c[0] === 0xd4c3b2a1)
    {
        return true;
    }

    if (c[0] === 0xa1b2c3d4)
    {
        return false;
    }

    return null;
}

function init ()
{
    if (typeof window === 'undefined' || typeof importScripts === 'function')
    {
        return Features;
    }

    Features.canvas = !!window.CanvasRenderingContext2D;

    try
    {
        Features.localStorage = !!window.localStorage && !!window.localStorage.getItem;
    }
    catch (_err)
    {
        Features.localStorage = false;
    }

    Features.file = !!window.File && !!window.FileReader && !!window.FileList && !!window.Blob;
    Features.fileSystem = !!window.requestFileSystem;

    if (window.WebGLRenderingContext)
    {
        var canvas = null;
        try
        {
            canvas = CanvasPool.createWebGL(Features);
            var ctx = canvas && (canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
            Features.webGL = !!ctx;
        }
        catch (_webglErr)
        {
            Features.webGL = false;
        }
        finally
        {
            if (canvas)
            {
                CanvasPool.remove(canvas);
            }
        }
    }

    Features.worker = !!window.Worker;
    Features.pointerLock = typeof document !== 'undefined' && (
        'pointerLockElement' in document ||
        'mozPointerLockElement' in document ||
        'webkitPointerLockElement' in document
    );

    var nav = typeof navigator !== 'undefined' ? navigator : null;
    var hasGetUserMedia = !!(nav && (nav.getUserMedia || nav.webkitGetUserMedia || nav.mozGetUserMedia));
    var hasUrl = !!(window.URL || window.webkitURL);
    Features.getUserMedia = hasGetUserMedia && hasUrl;
    Features.vibration = !!(nav && (nav.vibrate || nav.webkitVibrate || nav.mozVibrate));

    var ua = nav && typeof nav.userAgent === 'string' ? nav.userAgent : '';
    var isIOS = /iP[ao]d|iPhone/i.test(ua);
    if (!isIOS && /(Chrome|Firefox|MSIE|Trident)/i.test(ua))
    {
        Features.canvasBitBltShift = true;
    }
    else if (/Safari/i.test(ua))
    {
        Features.canvasBitBltShift = false;
    }

    if (typeof ArrayBuffer !== 'undefined' && typeof Uint8Array !== 'undefined' && typeof Uint32Array !== 'undefined')
    {
        Features.littleEndian = checkIsLittleEndian();
    }

    Features.support32bit = (
        typeof ArrayBuffer !== 'undefined' &&
        typeof Uint8ClampedArray !== 'undefined' &&
        typeof Int32Array !== 'undefined' &&
        Features.littleEndian !== null
    );

    return Features;
}

module.exports = init();
