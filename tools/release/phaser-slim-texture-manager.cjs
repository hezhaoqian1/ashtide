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

function unsupportedSlimTextureManager (methodName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Textures.TextureManager.' +
            methodName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable atlases, spritesheets, DynamicTexture, or pixel readbacks.'
    );
}

var TextureManager = new Class({

    Extends: EventEmitter,

    initialize:

    function TextureManager (game)
    {
        EventEmitter.call(this);

        this.game = game;
        this.name = 'TextureManager';
        this.list = Object.create(null);
        this._tempCanvas = null;
        this._tempContext = null;
        this._pending = 0;
        this.stamp = null;
        this.stampCrop = null;
        this.silentWarnings = false;
        this._destroyed = false;

        game.events.once(GameEvents.BOOT, this.boot, this);
    },

    boot: function ()
    {
        if (this._destroyed || !this.game)
        {
            return;
        }

        var config = this.game.config;
        var pending = 0;

        if (config.defaultImage != null) { pending++; }
        if (config.missingImage != null) { pending++; }
        if (config.whiteImage != null) { pending++; }

        this._pending = pending;

        if (pending > 0)
        {
            this.on(Events.LOAD, this.updatePending, this);
            this.on(Events.ERROR, this.updatePending, this);

            if (config.defaultImage != null)
            {
                this.addBase64('__DEFAULT', config.defaultImage);
            }

            if (config.missingImage != null)
            {
                this.addBase64('__MISSING', config.missingImage);
            }

            if (config.whiteImage != null)
            {
                this.addBase64('__WHITE', config.whiteImage);
            }
        }

        if (this.game.renderer && this.game.renderer.gl)
        {
            this.addUint8Array('__NORMAL', new Uint8Array([ 127, 127, 255, 255 ]), 1, 1);
        }

        this.game.events.once(GameEvents.DESTROY, this.destroy, this);

        if (pending === 0)
        {
            this.emit(Events.READY);
        }
    },

    updatePending: function ()
    {
        this._pending--;

        if (this._pending === 0)
        {
            this.off(Events.LOAD, this.updatePending, this);
            this.off(Events.ERROR, this.updatePending, this);

            this.emit(Events.READY);
        }
    },

    checkKey: function (key)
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

    remove: function (key)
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

        if (Object.prototype.hasOwnProperty.call(this.list, textureKey))
        {
            key.destroy();

            this.emit(Events.REMOVE, textureKey);
            this.emit(Events.REMOVE_KEY + textureKey);
        }

        return this;
    },

    removeKey: function (key)
    {
        if (Object.prototype.hasOwnProperty.call(this.list, key))
        {
            delete this.list[key];
        }

        return this;
    },

    addBase64: function (key, data)
    {
        if (this._destroyed)
        {
            return this;
        }

        if (this.checkKey(key))
        {
            var _this = this;
            var image = new Image();

            image.onerror = function ()
            {
                if (_this._destroyed)
                {
                    return;
                }

                _this.emit(Events.ERROR, key);
            };

            image.onload = function ()
            {
                if (_this._destroyed)
                {
                    return;
                }

                var texture = _this.create(key, image);

                if (!texture)
                {
                    return;
                }

                var source = texture.source[0];
                texture.add('__BASE', 0, 0, 0, source.width, source.height);

                _this.emit(Events.ADD, key, texture);
                _this.emit(Events.ADD_KEY + key, texture);
                _this.emit(Events.LOAD, key, texture);
            };

            image.src = data;
        }

        return this;
    },

    addImage: function (key, source, dataSource)
    {
        var texture = null;

        if (this.checkKey(key))
        {
            texture = this.create(key, source);

            var texSource = texture.source[0];
            texture.add('__BASE', 0, 0, 0, texSource.width, texSource.height);

            if (dataSource)
            {
                texture.setDataSource(dataSource);
            }

            this.emit(Events.ADD, key, texture);
            this.emit(Events.ADD_KEY + key, texture);
        }

        return texture;
    },

    createCanvas: function (key, width, height)
    {
        if (width === undefined) { width = 256; }
        if (height === undefined) { height = 256; }

        if (this.checkKey(key))
        {
            var canvas = CanvasPool.create(this, width, height, CONST.CANVAS, true);

            return this.addCanvas(key, canvas);
        }

        return null;
    },

    addCanvas: function (key, source, skipCache)
    {
        if (!source)
        {
            return null;
        }

        if (skipCache === undefined) { skipCache = false; }

        var texture = null;

        if (skipCache)
        {
            texture = new CanvasTexture(this, key, source, source.width, source.height);
        }
        else if (this.checkKey(key))
        {
            texture = new CanvasTexture(this, key, source, source.width, source.height);

            this.list[key] = texture;

            this.emit(Events.ADD, key, texture);
            this.emit(Events.ADD_KEY + key, texture);
        }

        return texture;
    },

    addUint8Array: function (key, data, width, height)
    {
        if (!data || typeof data.length !== 'number' || !this.checkKey(key) || data.length / 4 !== width * height)
        {
            return null;
        }

        var texture = this.create(key, data, width, height);

        texture.add('__BASE', 0, 0, 0, width, height);

        this.emit(Events.ADD, key, texture);
        this.emit(Events.ADD_KEY + key, texture);

        return texture;
    },

    create: function (key, source, width, height)
    {
        var texture = null;

        if (this.checkKey(key))
        {
            texture = new Texture(this, key, source, width, height);

            this.list[key] = texture;
        }

        return texture;
    },

    exists: function (key)
    {
        return Object.prototype.hasOwnProperty.call(this.list, key);
    },

    get: function (key)
    {
        if (key === undefined) { key = '__DEFAULT'; }

        if (Object.prototype.hasOwnProperty.call(this.list, key))
        {
            return this.list[key];
        }
        else if (key instanceof Texture)
        {
            return key;
        }
        else if (key instanceof Frame)
        {
            return key.texture;
        }
        else
        {
            return this.list['__MISSING'];
        }
    },

    cloneFrame: function (key, frame)
    {
        if (Object.prototype.hasOwnProperty.call(this.list, key))
        {
            return this.list[key].get(frame).clone();
        }
    },

    getFrame: function (key, frame)
    {
        if (Object.prototype.hasOwnProperty.call(this.list, key))
        {
            return this.list[key].get(frame);
        }
    },

    getTextureKeys: function ()
    {
        var output = [];

        for (var key in this.list)
        {
            if (
                Object.prototype.hasOwnProperty.call(this.list, key) &&
                key !== '__DEFAULT' &&
                key !== '__MISSING' &&
                key !== '__WHITE' &&
                key !== '__NORMAL'
            )
            {
                output.push(key);
            }
        }

        return output;
    },

    setTexture: function (gameObject, key, frame)
    {
        if (Object.prototype.hasOwnProperty.call(this.list, key))
        {
            gameObject.texture = this.list[key];
            gameObject.frame = gameObject.texture.get(frame);
        }

        return gameObject;
    },

    renameTexture: function (currentKey, newKey)
    {
        if (
            typeof newKey !== 'string' ||
            newKey.length === 0 ||
            newKey === '__proto__' ||
            currentKey === newKey ||
            this.exists(newKey) ||
            !Object.prototype.hasOwnProperty.call(this.list, currentKey)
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

    each: function (callback, scope)
    {
        var args = [ null ];

        for (var i = 1; i < arguments.length; i++)
        {
            args.push(arguments[i]);
        }

        for (var texture in this.list)
        {
            if (Object.prototype.hasOwnProperty.call(this.list, texture))
            {
                args[0] = this.list[texture];
                callback.apply(scope, args);
            }
        }
    },

    getBase64: function () { unsupportedSlimTextureManager('getBase64'); },
    addGLTexture: function () { unsupportedSlimTextureManager('addGLTexture'); },
    addCompressedTexture: function () { unsupportedSlimTextureManager('addCompressedTexture'); },
    addRenderTexture: function () { unsupportedSlimTextureManager('addRenderTexture'); },
    generate: function () { unsupportedSlimTextureManager('generate'); },
    addDynamicTexture: function () { unsupportedSlimTextureManager('addDynamicTexture'); },
    addAtlas: function () { unsupportedSlimTextureManager('addAtlas'); },
    addAtlasJSONArray: function () { unsupportedSlimTextureManager('addAtlasJSONArray'); },
    addAtlasJSONHash: function () { unsupportedSlimTextureManager('addAtlasJSONHash'); },
    addAtlasXML: function () { unsupportedSlimTextureManager('addAtlasXML'); },
    addUnityAtlas: function () { unsupportedSlimTextureManager('addUnityAtlas'); },
    addSpriteSheet: function () { unsupportedSlimTextureManager('addSpriteSheet'); },
    addSpriteSheetFromAtlas: function () { unsupportedSlimTextureManager('addSpriteSheetFromAtlas'); },
    parseFrame: function () { unsupportedSlimTextureManager('parseFrame'); },
    getPixel: function () { unsupportedSlimTextureManager('getPixel'); },
    getPixelAlpha: function () { unsupportedSlimTextureManager('getPixelAlpha'); },
    resetStamp: function () { unsupportedSlimTextureManager('resetStamp'); },

    destroy: function ()
    {
        if (this._destroyed)
        {
            return;
        }

        this._destroyed = true;

        for (var texture in this.list)
        {
            if (Object.prototype.hasOwnProperty.call(this.list, texture) && this.list[texture])
            {
                this.list[texture].destroy();
            }
        }

        this.list = Object.create(null);

        if (this.game && this.game.events)
        {
            this.game.events.off(GameEvents.BOOT, this.boot, this);
            this.game.events.off(GameEvents.DESTROY, this.destroy, this);
        }

        this.removeAllListeners();

        this.game = null;
        this.stamp = null;
    }

});

module.exports = TextureManager;
