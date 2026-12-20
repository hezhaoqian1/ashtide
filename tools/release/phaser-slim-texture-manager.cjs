/**
 * Slim Textures.TextureManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide generates all runtime textures via `CanvasTexture` (`createCanvas` / `addCanvas`),
 * `Graphics.generateTexture`, and Phaser's built-in `__DEFAULT`/`__MISSING`/`__WHITE`/`__NORMAL`
 * boot textures without texture atlases, spritesheets, compressed textures, DynamicTexture stamps,
 * `GenerateTexture` pixel-art, or `getPixel`/`getPixelAlpha` readbacks.
 *
 * Compared to stock Phaser 3.90 `textures/TextureManager.js` (~15.7 kB unminified), this:
 * 1. Eliminates cold-boot throwaway `_tempCanvas` Canvas2D creation (`getContext('2d')`)
 *    and idle `stamp` `ImageGameObject` creation on `GameEvents.SYSTEM_READY`.
 * 2. Drops 17 unused atlas/spritesheet/compressed/DynamicTexture/getPixel/stamp methods
 *    and unused `GenerateTexture`/`Color`/`GetValue`/`IsPlainObject`/`ImageGameObject`/`Parser` deps.
 * 3. Preserves exact `boot`, `updatePending`, `checkKey`, `remove`, `removeKey`, `addBase64`
 *    (with post-destroy async callback guard), `addImage`, `createCanvas`, `addCanvas`,
 *    `addUint8Array`, `create`, `exists`, `get`, `cloneFrame`, `getFrame`, `getTextureKeys`,
 *    `setTexture`, `renameTexture`, `each`, and idempotent `destroy()`.
 * 4. Fails loudly if pruned atlas/spritesheet/compressed/DynamicTexture/getPixel APIs are called.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var CanvasPool = require('phaser/src/display/canvas/CanvasPool.js');
var CanvasTexture = require('phaser/src/textures/CanvasTexture.js');
var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/const.js');
var EventEmitter = require('phaser/src/events/EventEmitter.js');
var Events = require('phaser/src/textures/events/index.js');
var Frame = require('phaser/src/textures/Frame.js');
var GameEvents = require('phaser/src/core/events/index.js');
var Texture = require('phaser/src/textures/Texture.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');
var hasOwn = Object.hasOwn;

function emitAdd (mgr, key, texture)
{
    mgr.emit(Events.ADD, key, texture);
    mgr.emit(Events.ADD_KEY + key, texture);
}

var TextureManager = new Class({

    Extends: EventEmitter,

    initialize:

    function TextureManager (game)
    {
        var s = this;

        EventEmitter.call(s);

        s.game = game;
        s.name = 'TextureManager';
        s.list = Object.create(null);
        s._tempCanvas = s._tempContext = s.stamp = s.stampCrop = null;
        s._pending = 0;
        s.silentWarnings = s._destroyed = false;

        game.events.once(GameEvents.BOOT, s.boot, s);
    },

    boot ()
    {
        var s = this;

        if (s._destroyed || !s.game)
        {
            return;
        }

        s.game.events.once(GameEvents.DESTROY, s.destroy, s);

        var config = s.game.config;
        var pairs = [
            [ '__DEFAULT', config.defaultImage ],
            [ '__MISSING', config.missingImage ],
            [ '__WHITE', config.whiteImage ]
        ];
        var pending = 0;

        for (var p of pairs)
        {
            if (p[1] != null) { pending++; }
        }

        s._pending = pending;

        if (pending > 0)
        {
            s.on(Events.LOAD, s.updatePending, s);
            s.on(Events.ERROR, s.updatePending, s);

            for (var q of pairs)
            {
                if (q[1] != null)
                {
                    s.addBase64(q[0], q[1]);
                    if (s._destroyed || !s.game) { return; }
                }
            }
        }

        if (s._destroyed || !s.game)
        {
            return;
        }

        if (s.game.renderer && s.game.renderer.gl)
        {
            s.addUint8Array('__NORMAL', new Uint8Array([ 127, 127, 255, 255 ]), 1, 1);
        }

        if (s._destroyed || !s.game)
        {
            return;
        }

        if (pending === 0)
        {
            s.emit(Events.READY);
        }
    },

    updatePending ()
    {
        this._pending--;

        if (this._pending === 0)
        {
            this.off(Events.LOAD, this.updatePending, this);
            this.off(Events.ERROR, this.updatePending, this);
            this.emit(Events.READY);
        }
    },

    checkKey (key)
    {
        if (!key || typeof key !== 'string' || key === '__proto__' || this.exists(key))
        {
            if (!this.silentWarnings)
            {
                // eslint-disable-next-line no-console
                console.error('Texture key already in use: ' + key);
            }

            return false;
        }

        return true;
    },

    remove (key)
    {
        if (typeof key === 'string')
        {
            if (this.exists(key))
            {
                key = this.get(key);
            }
            else
            {
                if (!this.silentWarnings)
                {
                    console.warn('No texture found matching key: ' + key);
                }

                return this;
            }
        }

        if (!key)
        {
            return this;
        }

        var textureKey = key.key;

        if (hasOwn(this.list, textureKey))
        {
            key.destroy();

            this.emit(Events.REMOVE, textureKey);
            this.emit(Events.REMOVE_KEY + textureKey);
        }

        return this;
    },

    removeKey (key)
    {
        if (hasOwn(this.list, key))
        {
            delete this.list[key];
        }

        return this;
    },

    addBase64 (key, data)
    {
        var s = this;

        if (s._destroyed)
        {
            return s;
        }

        if (s.checkKey(key))
        {
            var image = new Image();

            image.onerror = function ()
            {
                if (!s._destroyed)
                {
                    s.emit(Events.ERROR, key);
                }
            };

            image.onload = function ()
            {
                if (s._destroyed)
                {
                    return;
                }

                var texture = s.create(key, image);

                if (!texture)
                {
                    return;
                }

                var source = texture.source[0];
                texture.add('__BASE', 0, 0, 0, source.width, source.height);

                emitAdd(s, key, texture);
                s.emit(Events.LOAD, key, texture);
            };

            image.src = data;
        }

        return s;
    },

    addImage (key, source, dataSource)
    {
        var texture = null;

        if (this.checkKey(key))
        {
            if (dataSource)
            {
                slimUnsupported.unsupported('Textures.Texture.setDataSource');
            }

            texture = this.create(key, source);

            var texSource = texture.source[0];
            texture.add('__BASE', 0, 0, 0, texSource.width, texSource.height);

            emitAdd(this, key, texture);
        }

        return texture;
    },

    createCanvas (key, width = 256, height = 256)
    {
        return this.checkKey(key)
            ? this.addCanvas(key, CanvasPool.create(this, width, height, CONST.CANVAS, true))
            : null;
    },

    addCanvas (key, source, skipCache = false)
    {
        if (!source)
        {
            return null;
        }

        var texture = null;

        if (skipCache)
        {
            texture = new CanvasTexture(this, key, source, source.width, source.height);
        }
        else if (this.checkKey(key))
        {
            texture = new CanvasTexture(this, key, source, source.width, source.height);
            this.list[key] = texture;
            emitAdd(this, key, texture);
        }

        return texture;
    },

    addUint8Array (key, data, width, height)
    {
        if (!data || typeof data.length !== 'number' || !this.checkKey(key) || data.length / 4 !== width * height)
        {
            return null;
        }

        var texture = this.create(key, data, width, height);

        texture.add('__BASE', 0, 0, 0, width, height);
        emitAdd(this, key, texture);

        return texture;
    },

    create (key, source, width, height)
    {
        var texture = null;

        if (this.checkKey(key))
        {
            texture = new Texture(this, key, source, width, height);
            this.list[key] = texture;
        }

        return texture;
    },

    exists (key)
    {
        return hasOwn(this.list, key);
    },

    get (key = '__DEFAULT')
    {
        if (hasOwn(this.list, key))
        {
            return this.list[key];
        }

        if (key instanceof Texture)
        {
            return key;
        }

        if (key instanceof Frame)
        {
            return key.texture;
        }

        return this.list.__MISSING;
    },

    cloneFrame (key, frame)
    {
        if (hasOwn(this.list, key))
        {
            return this.list[key].get(frame).clone();
        }
    },

    getFrame (key, frame)
    {
        if (hasOwn(this.list, key))
        {
            return this.list[key].get(frame);
        }
    },

    getTextureKeys ()
    {
        return Object.keys(this.list).filter(function (k)
        {
            return k !== '__DEFAULT' && k !== '__MISSING' && k !== '__WHITE' && k !== '__NORMAL';
        });
    },

    setTexture (gameObject, key, frame)
    {
        if (hasOwn(this.list, key))
        {
            gameObject.texture = this.list[key];
            gameObject.frame = gameObject.texture.get(frame);
        }

        return gameObject;
    },

    renameTexture (currentKey, newKey)
    {
        if (
            typeof newKey !== 'string' ||
            newKey.length === 0 ||
            newKey === '__proto__' ||
            currentKey === newKey ||
            this.exists(newKey) ||
            !hasOwn(this.list, currentKey)
        )
        {
            return false;
        }

        var texture = this.list[currentKey];

        if (texture)
        {
            texture.key = newKey;
            this.list[newKey] = texture;
            delete this.list[currentKey];

            return true;
        }

        return false;
    },

    each (callback, scope)
    {
        var args = [ null ];

        for (var i = 1; i < arguments.length; i++)
        {
            args.push(arguments[i]);
        }

        var list = this.list;

        for (var key in list)
        {
            if (hasOwn(list, key))
            {
                args[0] = list[key];
                callback.apply(scope, args);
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

        s._destroyed = true;

        var list = s.list;
        var game = s.game;

        s.list = Object.create(null);
        s._pending = 0;
        s.game = s.stamp = null;

        var g = slimUnsupported.createGuard();

        g.off(game && game.events, [
            GameEvents.BOOT, s.boot,
            GameEvents.DESTROY, s.destroy
        ], s);

        g.run(s.removeAllListeners, s);

        for (var key of Object.keys(list))
        {
            if (list[key])
            {
                g.run(list[key].destroy, list[key]);
            }
        }

        g.rethrow();
    }

});

slimUnsupported.attachPruned(
    TextureManager.prototype,
    'Textures.TextureManager',
    'getBase64 addGLTexture addCompressedTexture addRenderTexture generate addDynamicTexture addAtlas addAtlasJSONArray addAtlasJSONHash addAtlasXML addUnityAtlas addSpriteSheet addSpriteSheetFromAtlas parseFrame getPixel getPixelAlpha resetStamp'
);

module.exports = TextureManager;
