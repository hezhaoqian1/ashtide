/**
 * Slim Textures.Texture for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide creates single-source runtime textures (`__BASE` frames via `CanvasTexture`,
 * `TextureManager.addBase64`, `addImage`, `addUint8Array`) without multi-atlas frame queries,
 * normal/specular `dataSource` maps, per-frame removal, or runtime `setFilter` mutations.
 *
 * Compared to stock Phaser 3.90 `textures/Texture.js`, this:
 * 1. Drops unused `dataSource`, `customData`, and 8 multi-atlas/dataSource/filter methods.
 * 2. Preserves Phaser `Class` inheritance compatibility (`CanvasTexture` extends `Texture`,
 *    calling `Texture.call(this, ...)` and `Texture.prototype.destroy.call(this)`).
 * 3. Preserves `add`, `has`, `get`, `getSourceImage`, and idempotent/post-destroy-safe `destroy`.
 * 4. Fails loudly if pruned multi-atlas/dataSource/filter methods are invoked.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var Frame = require('phaser/src/textures/Frame.js');
var TextureSource = require('phaser/src/textures/TextureSource.js');

var PRUNED_METHODS = [
    'remove',
    'setDataSource',
    'getTextureSourceIndex',
    'getFramesFromTextureSource',
    'getFrameBounds',
    'getFrameNames',
    'getDataSourceImage',
    'setFilter'
];

function unsupportedSlimTexture (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Textures.Texture.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable multi-atlas queries, dataSource maps, or texture filter overrides.'
    );
}

var Texture = new Class({

    initialize:

    function Texture (manager, key, source, width, height)
    {
        if (!Array.isArray(source))
        {
            source = [ source ];
        }

        this.manager = manager;
        this.key = key;
        this.source = [];
        this.frames = Object.create(null);
        this.firstFrame = '__BASE';
        this.frameTotal = 0;

        for (var i = 0; i < source.length; i++)
        {
            this.source.push(new TextureSource(this, source[i], width, height));
        }
    },

    add: function (name, sourceIndex, x, y, width, height)
    {
        if (this.has(name))
        {
            return null;
        }

        var frame = new Frame(this, name, sourceIndex, x, y, width, height);

        this.frames[name] = frame;

        if (this.firstFrame === '__BASE' && name !== '__BASE')
        {
            this.firstFrame = name;
        }

        this.frameTotal++;

        return frame;
    },

    has: function (name)
    {
        return Object.prototype.hasOwnProperty.call(this.frames, name);
    },

    get: function (name)
    {
        // null, undefined, or empty string -> firstFrame; preserve numeric 0 frame index!
        if (name === undefined || name === null || name === '')
        {
            name = this.firstFrame;
        }

        var frame = Object.prototype.hasOwnProperty.call(this.frames, name)
            ? this.frames[name]
            : null;

        if (!frame)
        {
            frame = Object.prototype.hasOwnProperty.call(this.frames, this.firstFrame)
                ? this.frames[this.firstFrame]
                : undefined;
        }

        return frame;
    },

    getSourceImage: function (name)
    {
        if (name === undefined || name === null || this.frameTotal === 1)
        {
            name = '__BASE';
        }

        var frame = Object.prototype.hasOwnProperty.call(this.frames, name)
            ? this.frames[name]
            : this.frames['__BASE'];

        if (frame && frame.source)
        {
            return frame.source.image;
        }

        return this.source[0] ? this.source[0].image : null;
    },

    destroy: function ()
    {
        var source = this.source;
        var frames = this.frames;
        var manager = this.manager;
        var hasErr = false;
        var firstErr;

        this.source = [];
        this.frames = Object.create(null);
        this.frameTotal = 0;
        this.manager = null;

        if (source)
        {
            for (var i = 0; i < source.length; i++)
            {
                if (source[i])
                {
                    try
                    {
                        source[i].destroy();
                    }
                    catch (err)
                    {
                        if (!hasErr)
                        {
                            hasErr = true;
                            firstErr = err;
                        }
                    }
                }
            }
        }

        if (frames)
        {
            for (var frameName in frames)
            {
                if (Object.prototype.hasOwnProperty.call(frames, frameName))
                {
                    var frame = frames[frameName];

                    if (frame)
                    {
                        try
                        {
                            frame.destroy();
                        }
                        catch (err)
                        {
                            if (!hasErr)
                            {
                                hasErr = true;
                                firstErr = err;
                            }
                        }
                    }
                }
            }
        }

        if (manager)
        {
            try
            {
                manager.removeKey(this.key);
            }
            catch (err)
            {
                if (!hasErr)
                {
                    hasErr = true;
                    firstErr = err;
                }
            }
        }

        if (hasErr)
        {
            throw firstErr;
        }
    }

});

for (var p = 0; p < PRUNED_METHODS.length; p++)
{
    (function (name)
    {
        Texture.prototype[name] = function ()
        {
            unsupportedSlimTexture(name);
        };
    })(PRUNED_METHODS[p]);
}

module.exports = Texture;
