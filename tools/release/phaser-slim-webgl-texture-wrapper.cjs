/**
 * Slim Renderer.WebGL.Wrappers.WebGLTextureWrapper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `renderer/webgl/wrappers/WebGLTextureWrapper.js`, this preserves
 * 100% live fields, upload paths (`null`, compressed mipmaps, `Uint8Array`, Canvas/Image/Video,
 * `forceSize`, power-of-2 mipmaps, `spectorMetadata` descriptor), and context-restore parity while
 * fixing real upstream Phaser 3.90 GPU/memory leaks & crashes:
 * 1. `destroy()` clears `pixels`, `webGLTexture`, `gl`, and marks `_destroyed = true` even when
 *    `webGLTexture === null` (stock early-returned, leaking `pixels` and `gl` on context-lost
 *    teardown), guards repeat/re-entrant `destroy()`, and never deletes borrowed
 *    `WebGLTextureWrapper` handles.
 * 2. `createResource()` guards `_destroyed` / `!gl` / `gl.isContextLost()`, deletes any prior owned
 *    `webGLTexture` before reallocating so repeated calls cannot leak GPU textures, guards
 *    `gl.createTexture()` returning `null`, and cleans up newly allocated GPU textures if
 *    `_processTexture()` throws.
 * 3. `_processTexture()` restores `currentTexture` binding inside `try/finally` even on upload throw.
 * 4. `spectorMetadata` setter guards `!gl || gl.isContextLost() || !webGLTexture` and `update()`
 *    guards `_destroyed || !gl` so post-destroy / context-lost calls never throw.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var IsSizePowerOfTwo = require('phaser/src/math/pow2/IsSizePowerOfTwo.js');

function isLost (gl)
{
    return !gl || Boolean(gl.isContextLost?.());
}

function deleteOwned (gl, tex)
{
    try
    {
        if (!isLost(gl) && (!gl.isTexture || gl.isTexture(tex)))
        {
            gl.deleteTexture?.(tex);
        }
    }
    catch (_e) {}
}

function setProps (s, pixels, w, h, flipY, wrapS, wrapT, minF, magF, fmt)
{
    s.minFilter = minF;
    s.magFilter = magF;
    s.wrapT = wrapT;
    s.wrapS = wrapS;
    s.format = fmt;
    s.pixels = pixels;
    s.width = w;
    s.height = h;
    s.flipY = flipY;
}

var WebGLTextureWrapper = new Class({

    initialize:

    function WebGLTextureWrapper (gl, mipLevel, minFilter, magFilter, wrapT, wrapS, format, pixels, width, height, pma, forceSize, flipY)
    {
        var s = this;

        s.webGLTexture = null;
        s.isRenderTexture = false;
        s.gl = gl;
        s.mipLevel = mipLevel;
        setProps(s, pixels, width, height, !!flipY, wrapS, wrapT, minFilter, magFilter, format);
        s.pma = pma ?? true;
        s.forceSize = !!forceSize;
        // eslint-disable-next-line camelcase
        s.__SPECTOR_Metadata = {};

        s.createResource();
    },

    createResource ()
    {
        var s = this;
        var gl = s.gl;

        if (s._destroyed || isLost(gl))
        {
            return;
        }

        var prev = s.webGLTexture;

        s.webGLTexture = null;

        if (prev && !s._b)
        {
            deleteOwned(gl, prev);

            if (s.gl !== gl || isLost(gl))
            {
                return;
            }
        }

        if ((s._b = s.pixels instanceof WebGLTextureWrapper))
        {
            s.webGLTexture = s.pixels.webGLTexture;
            return;
        }

        var tex = gl.createTexture();

        if (!tex)
        {
            return;
        }

        if (s.gl !== gl)
        {
            return deleteOwned(gl, tex);
        }

        // eslint-disable-next-line camelcase
        tex.__SPECTOR_Metadata = s.__SPECTOR_Metadata;
        s.webGLTexture = tex;

        try
        {
            s._processTexture();
        }
        catch (err)
        {
            if (s.webGLTexture === tex)
            {
                s.webGLTexture = null;
                deleteOwned(gl, tex);
            }

            throw err;
        }
    },

    update (source, width, height, flipY, wrapS, wrapT, minFilter, magFilter, format)
    {
        var s = this;
        var gl = s.gl;

        if (s._destroyed || !gl || width === 0 || height === 0)
        {
            return;
        }

        setProps(s, source, width, height, flipY, wrapS, wrapT, minFilter, magFilter, format);

        if (!isLost(gl))
        {
            s._processTexture();
        }
    },

    _processTexture ()
    {
        var s = this;
        var gl = s.gl;

        if (!gl || !s.webGLTexture)
        {
            return;
        }

        var target = gl.TEXTURE_2D;

        gl.activeTexture(gl.TEXTURE0);

        var cur = gl.getParameter(gl.TEXTURE_BINDING_2D);

        try
        {
            gl.bindTexture(target, s.webGLTexture);

            gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, s.minFilter);
            gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, s.magFilter);
            gl.texParameteri(target, gl.TEXTURE_WRAP_S, s.wrapS);
            gl.texParameteri(target, gl.TEXTURE_WRAP_T, s.wrapT);

            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, s.pma);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, s.flipY);

            var pixels = s.pixels;
            var lvl = s.mipLevel;
            var w = s.width;
            var h = s.height;
            var fmt = s.format;
            var ub = gl.UNSIGNED_BYTE;
            var mip;

            if (pixels?.compressed)
            {
                mip = pixels.generateMipmap;

                var i = 0;

                for (var m of pixels.mipmaps)
                {
                    gl.compressedTexImage2D(target, i++, pixels.internalFormat, m.width, m.height, 0, m.data);
                }
            }
            else
            {
                if (pixels == null || pixels instanceof Uint8Array)
                {
                    gl.texImage2D(target, lvl, fmt, w, h, 0, fmt, ub, pixels || null);
                }
                else
                {
                    if (!s.forceSize)
                    {
                        w = pixels.width;
                        h = pixels.height;
                    }

                    gl.texImage2D(target, lvl, fmt, fmt, ub, pixels);
                }

                mip = IsSizePowerOfTwo(w, h);
            }

            if (mip)
            {
                gl.generateMipmap(target);
            }
        }
        finally
        {
            try
            {
                gl.bindTexture(target, cur || null);
            }
            catch (_e) {}
        }
    },

    spectorMetadata: {

        get ()
        {
            return this.__SPECTOR_Metadata;
        },

        set (value)
        {
            var s = this;

            // eslint-disable-next-line camelcase
            s.__SPECTOR_Metadata = value;

            if (!isLost(s.gl) && s.webGLTexture)
            {
                // eslint-disable-next-line camelcase
                s.webGLTexture.__SPECTOR_Metadata = value;
            }
        }

    },

    destroy ()
    {
        var s = this;

        if (s._destroyed)
        {
            return;
        }

        var gl = s.gl;
        var tex = s.webGLTexture;
        var borrowed = Boolean(s._b);

        s._destroyed = true;
        s.pixels = s.webGLTexture = s.gl = null;

        if (tex && !borrowed && !isLost(gl) && (!gl.isTexture || gl.isTexture(tex)))
        {
            gl.deleteTexture?.(tex);
        }
    }

});

module.exports = WebGLTextureWrapper;
