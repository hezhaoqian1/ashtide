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
var slimUnsupported = require('./phaser-slim-unsupported.cjs');
var hasOwn = Object.hasOwn;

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

        try
        {
            for (var i = 0; i < source.length; i++)
            {
                this.source.push(new TextureSource(this, source[i], width, height));
            }
        }
        catch (err)
        {
            var created = this.source;
            var g = slimUnsupported.createGuard();

            g.capture(err);
            this.source = [];

            for (var j = 0; j < created.length; j++)
            {
                if (created[j]) { g.run(created[j].destroy, created[j]); }
            }

            g.rethrow();
        }
    },

    add (name, sourceIndex, x, y, width, height)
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

    has (name)
    {
        return hasOwn(this.frames, name);
    },

    get (name)
    {
        // null, undefined, or empty string -> firstFrame; preserve numeric 0 frame index!
        if (name == null || name === '')
        {
            name = this.firstFrame;
        }

        var frame = hasOwn(this.frames, name) ? this.frames[name] : null;

        if (!frame)
        {
            frame = hasOwn(this.frames, this.firstFrame) ? this.frames[this.firstFrame] : undefined;
        }

        return frame;
    },

    getSourceImage (name)
    {
        if (name == null || this.frameTotal === 1)
        {
            name = '__BASE';
        }

        var frame = hasOwn(this.frames, name) ? this.frames[name] : this.frames.__BASE;

        if (frame && frame.source)
        {
            return frame.source.image;
        }

        return this.source[0] ? this.source[0].image : null;
    },

    destroy ()
    {
        var source = this.source;
        var frames = this.frames;
        var manager = this.manager;
        var g = slimUnsupported.createGuard();

        this.source = [];
        this.frames = Object.create(null);
        this.frameTotal = 0;
        this.manager = null;

        if (source)
        {
            for (var src of source)
            {
                if (src) { g.run(src.destroy, src); }
            }
        }

        if (frames)
        {
            for (var frameName of Object.keys(frames))
            {
                if (frames[frameName]) { g.run(frames[frameName].destroy, frames[frameName]); }
            }
        }

        if (manager && (!manager.list || (hasOwn(manager.list, this.key) && manager.list[this.key] === this)))
        {
            g.run(manager.removeKey, manager, this.key);
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    Texture.prototype,
    'Textures.Texture',
    'remove setDataSource getTextureSourceIndex getFramesFromTextureSource getFrameBounds getFrameNames getDataSourceImage setFilter'
);

module.exports = Texture;
