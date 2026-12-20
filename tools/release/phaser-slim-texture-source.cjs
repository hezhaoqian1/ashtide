/**
 * Slim Textures.TextureSource for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `textures/TextureSource.js`, this preserves 100% live fields
 * (`renderer`, `texture`, `source`, `image`, `compressionAlgorithm`, `resolution`, `width`,
 * `height`, `scaleMode`, `isCanvas`, `isVideo`, `isRenderTexture`, `isGLTexture`, `isPowerOf2`,
 * `glTexture`, `flipY`) and methods (`init`, `setFilter`, `setFlipY`, `update`, `destroy`) while
 * fixing real upstream Phaser 3.90 bugs/leaks:
 * 1. Fixes stock `if (typeof WEBGL_DEBUG)` bug (`typeof undeclared` is `'undefined'`, always truthy,
 *    allocating `{ textureKey }` on every texture in un-defined builds) while keeping Vite/Rolldown
 *    `'typeof WEBGL_DEBUG': 'false'` dead-code elimination 100% ReferenceError-free.
 * 2. Guards `init`, `setFilter`, `setFlipY`, and `update` against `_destroyed`, null `renderer`,
 *    and null `glTexture` (preventing null-renderer crashes and preventing `update()` from leaking
 *    an unowned GPU texture via `updateCanvasTexture(image, null, flipY)`).
 * 3. Hardens `destroy()` with `_destroying`/`_destroyed`, `slimUnsupported.createGuard()`, and
 *    `try/finally` so `CanvasPool.remove(img)` and reference nulling ALWAYS execute even when
 *    `renderer.deleteTexture` throws, rethrowing the first captured error and making repeat/
 *    re-entrant `destroy()` a strict no-op.
 * 4. Safely guards `HTMLCanvasElement` and `window`/`HTMLVideoElement` checks in Node/VM runtimes.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CanvasPool = require('phaser/src/display/canvas/CanvasPool.js');
var Class = require('phaser/src/utils/Class.js');
var IsSizePowerOfTwo = require('phaser/src/math/pow2/IsSizePowerOfTwo.js');
var WebGLTextureWrapper = require('phaser/src/renderer/webgl/wrappers/WebGLTextureWrapper.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function isInst (v, C)
{
    return typeof C === 'function' && v instanceof C;
}

function isDead (s)
{
    return s._destroying || s._destroyed;
}

var TextureSource = new Class({

    initialize:

    function TextureSource (texture, source, width, height, flipY)
    {
        if (flipY === undefined) { flipY = false; }

        var s = this;
        var game = texture?.manager?.game;
        var comp = source?.compressed;
        var type = source?.type;
        var g = globalThis;
        var win = g.window;

        s.renderer = game?.renderer || null;
        s.texture = texture;
        s.source = source;
        s.image = comp ? null : source;
        s.compressionAlgorithm = comp ? source.format : null;
        s.resolution = 1;
        s.width = width || source?.naturalWidth || source?.videoWidth || source?.width || 0;
        s.height = height || source?.naturalHeight || source?.videoHeight || source?.height || 0;
        s.scaleMode = 0;
        s.isCanvas = isInst(source, g.HTMLCanvasElement);
        s.isVideo = isInst(source, win && (g.HTMLVideoElement || win.HTMLVideoElement));
        s.isRenderTexture = type === 'RenderTexture' || type === 'DynamicTexture';
        s.isGLTexture = isInst(source, WebGLTextureWrapper);
        s.isPowerOf2 = IsSizePowerOfTwo(s.width, s.height);
        s.glTexture = null;
        s.flipY = flipY;

        s.init(game);
    },

    init (game)
    {
        var s = this;

        if (isDead(s))
        {
            return;
        }

        var r = s.renderer;
        var src = s.source;
        var rt = s.isRenderTexture;
        var tex = null;
        var owned = false;

        if (r)
        {
            if (r.gl)
            {
                var comp = !rt && s.compressionAlgorithm;
                var img = s.image;
                var w = s.width;
                var h = s.height;
                var sm = s.scaleMode;

                owned = !(!rt && s.isGLTexture);
                tex = s.isCanvas
                    ? r.createCanvasTexture(img, false, s.flipY)
                    : s.isVideo
                        ? r.createVideoTexture(img, false, s.flipY)
                        : !owned
                            ? src
                            : (!rt && !comp && src instanceof Uint8Array)
                                ? r.createUint8ArrayTexture(src, w, h, sm)
                                : r.createTextureFromSource(rt ? null : (comp ? src : img), comp ? undefined : w, comp ? undefined : h, sm);

                if (isDead(s))
                {
                    if (owned && tex)
                    {
                        slimUnsupported.createGuard().run(r.deleteTexture, r, tex);
                    }

                    return;
                }

                s.glTexture = tex;
            }
            else if (rt && src)
            {
                s.image = src.canvas;
            }
        }

        try
        {
            if (r?.gl && (typeof WEBGL_DEBUG === true || (typeof WEBGL_DEBUG && typeof WEBGL_DEBUG !== 'undefined' && WEBGL_DEBUG)) && s.glTexture)
            {
                s.glTexture.spectorMetadata = { textureKey: s.texture ? s.texture.key : '' };
            }

            if (game?.config && !game.config.antialias)
            {
                s.setFilter(1);
            }
        }
        catch (err)
        {
            if (owned && tex && s.glTexture === tex)
            {
                s.glTexture = null;
                slimUnsupported.createGuard().run(r.deleteTexture, r, tex);
            }

            throw err;
        }
    },

    setFilter (filterMode)
    {
        var s = this;

        if (isDead(s))
        {
            return;
        }

        var r = s.renderer;
        var tex = s.glTexture;

        if (r?.gl && tex)
        {
            r.setTextureFilter(tex, filterMode);
        }

        s.scaleMode = filterMode;
    },

    setFlipY (value)
    {
        var s = this;

        if (value === undefined) { value = true; }

        if (!isDead(s) && value !== s.flipY)
        {
            s.flipY = value;
            s.update();
        }

        return s;
    },

    update ()
    {
        var s = this;
        var r = s.renderer;
        var tex = s.glTexture;
        var img = s.image;

        if (isDead(s) || !r?.gl || !tex || !img)
        {
            return;
        }

        if (s.isCanvas)
        {
            r.updateCanvasTexture(img, tex, s.flipY);
        }
        else if (s.isVideo)
        {
            r.updateVideoTexture(img, tex, s.flipY);
        }
    },

    destroy ()
    {
        var s = this;

        if (isDead(s))
        {
            return;
        }

        s._destroying = true;

        var r = s.renderer;
        var tex = s.glTexture;
        var img = s.isCanvas ? s.image : null;
        var g = slimUnsupported.createGuard();

        s.renderer = s.texture = s.source = s.image = s.glTexture = null;

        try
        {
            if (tex)
            {
                g.run(r?.deleteTexture, r, tex);
            }

            if (img)
            {
                g.run(CanvasPool.remove, CanvasPool, img);
            }
        }
        finally
        {
            s.renderer = s.texture = s.source = s.image = s.glTexture = null;
            s._destroying = false;
            s._destroyed = true;
        }

        g.rethrow();
    }

});

module.exports = TextureSource;
