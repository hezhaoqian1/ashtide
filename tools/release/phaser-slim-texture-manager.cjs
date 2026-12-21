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

function isDead (mgr)
{
    return mgr._destroyed || mgr._destroying || !mgr.game;
}

function removePooledCanvas (canvas)
{
    if (canvas && CanvasPool && typeof CanvasPool.remove === 'function')
    {
        slimUnsupported.createGuard().run(CanvasPool.remove, CanvasPool, canvas);
    }
}

function rollbackTexture (mgr, key, texture, origList)
{
    if (!texture)
    {
        return;
    }

    var alreadyDestroyedByMgr = (
        origList &&
        mgr.list !== origList &&
        mgr._destroyed &&
        hasOwn(origList, key) &&
        origList[key] === texture
    );

    var list = mgr.list;
    var curKey = texture.key;
    var displaced;
    var hasDisplaced = false;

    if (list)
    {
        if (hasOwn(list, key) && list[key] === texture)
        {
            delete list[key];
        }

        if (typeof curKey === 'string' && hasOwn(list, curKey))
        {
            if (list[curKey] === texture)
            {
                delete list[curKey];
            }
            else
            {
                displaced = list[curKey];
                hasDisplaced = true;
                delete list[curKey];
            }
        }
    }

    try
    {
        if (!alreadyDestroyedByMgr && !texture._destroyed && texture.manager !== null)
        {
            slimUnsupported.createGuard().run(texture.destroy, texture);
        }
    }
    finally
    {
        if (hasDisplaced && mgr.list === list && !hasOwn(list, curKey))
        {
            list[curKey] = displaced;
        }
    }
}

function emitAdd (mgr, key, texture)
{
    mgr.emit(Events.ADD, key, texture);

    if (!isDead(mgr))
    {
        mgr.emit(Events.ADD_KEY + key, texture);
    }

    return isDead(mgr) ? null : texture;
}

function commitBaseTexture (mgr, key, texture, origList, width, height)
{
    try
    {
        if (width === undefined)
        {
            var src = texture.source[0];
            width = src.width;
            height = src.height;
        }

        texture.add('__BASE', 0, 0, 0, width, height);

        return emitAdd(mgr, key, texture);
    }
    catch (err)
    {
        rollbackTexture(mgr, key, texture, origList);
        throw err;
    }
}

function enqueueBase64 (s, key, data, bootGen, ensureListeners)
{
    if (isDead(s) || !s.checkKey(key))
    {
        return false;
    }

    if (bootGen)
    {
        if (ensureListeners)
        {
            ensureListeners();
        }

        if (isDead(s))
        {
            return false;
        }
    }

    var image = new Image();

    function runCallback (fn)
    {
        if (isDead(s) || (bootGen && s._bootGen !== bootGen))
        {
            return;
        }

        var prevTok = s._bootSettleTok;
        var tok = bootGen ? { done: false } : null;

        s._bootSettleTok = tok;

        try
        {
            fn();
        }
        finally
        {
            s._bootSettleTok = prevTok;

            if (tok && !tok.done && s._bootGen === bootGen && !isDead(s))
            {
                s.updatePending();
            }
        }
    }

    image.onerror = function ()
    {
        runCallback(function ()
        {
            s.emit(Events.ERROR, key);
        });
    };

    image.onload = function ()
    {
        runCallback(function ()
        {
            var origList = s.list;
            var texture = s.create(key, image);

            if (texture && commitBaseTexture(s, key, texture, origList) && !isDead(s))
            {
                s.emit(Events.LOAD, key, texture);
            }
        });
    };

    if (bootGen)
    {
        s._pending++;
    }

    image.src = data;

    return true;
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
        s._tempCanvas = s._tempContext = s.stamp = s.stampCrop = s._poolTok = s._bootSettleTok = null;
        s._pending = s._bootGen = 0;
        s.silentWarnings = s._booted = s._booting = s._destroying = s._destroyed = false;

        if (game && game.events)
        {
            game.events.once(GameEvents.BOOT, s.boot, s);
        }
    },

    boot ()
    {
        var s = this;

        if (s._booted || s._booting || isDead(s))
        {
            return;
        }

        s._booting = true;

        var game = s.game;
        var config = game.config;
        var bootGen = ++s._bootGen;
        var pairs = [
            [ '__DEFAULT', config && config.defaultImage ],
            [ '__MISSING', config && config.missingImage ],
            [ '__WHITE', config && config.whiteImage ]
        ];
        var preKeys = [ '__DEFAULT', '__MISSING', '__WHITE', '__NORMAL' ];
        var preExist = [
            s.exists('__DEFAULT'),
            s.exists('__MISSING'),
            s.exists('__WHITE'),
            s.exists('__NORMAL')
        ];
        var shouldFinish = false;
        var g;

        function rollback ()
        {
            var rg = slimUnsupported.createGuard();

            s._bootGen++;
            s._pending = 0;
            s._booted = false;

            rg.off(s, [
                Events.LOAD, s.updatePending,
                Events.ERROR, s.updatePending
            ], s);
            rg.off(game && game.events, GameEvents.DESTROY, s.destroy, s);

            if (!isDead(s) && s.list)
            {
                for (var i = 0; i < preKeys.length; i++)
                {
                    var k = preKeys[i];

                    if (!preExist[i] && hasOwn(s.list, k))
                    {
                        var t = s.list[k];
                        delete s.list[k];
                        rg.run(t && t.destroy, t);
                    }
                }
            }

            return rg;
        }

        try
        {
            if (game.events)
            {
                game.events.once(GameEvents.DESTROY, s.destroy, s);
            }

            if (!isDead(s))
            {
                s._pending = 1;

                var listening = false;
                var ensureListeners = function ()
                {
                    if (!listening)
                    {
                        listening = true;
                        s.on(Events.LOAD, s.updatePending, s);
                        s.on(Events.ERROR, s.updatePending, s);
                    }
                };

                for (var i = 0; i < pairs.length; i++)
                {
                    var pair = pairs[i];

                    if (pair[1] == null)
                    {
                        continue;
                    }

                    enqueueBase64(s, pair[0], pair[1], bootGen, ensureListeners);

                    if (isDead(s))
                    {
                        break;
                    }
                }
            }

            if (!isDead(s) && game.renderer && game.renderer.gl)
            {
                s.addUint8Array('__NORMAL', new Uint8Array([ 127, 127, 255, 255 ]), 1, 1);
            }

            if (isDead(s))
            {
                g = rollback();
            }
            else
            {
                s._booted = true;
                shouldFinish = true;
            }
        }
        catch (err)
        {
            rollback();
            throw err;
        }
        finally
        {
            s._booting = false;
        }

        if (g)
        {
            g.rethrow();
        }

        if (shouldFinish && !isDead(s) && s._bootGen === bootGen)
        {
            s.updatePending();
        }
    },

    updatePending ()
    {
        if (isDead(this) || this._pending <= 0)
        {
            return;
        }

        if (this._bootSettleTok)
        {
            this._bootSettleTok.done = true;
        }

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
        if (isDead(this))
        {
            return this;
        }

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

        if (hasOwn(this.list, textureKey) && this.list[textureKey] === key)
        {
            key.destroy();

            if (!isDead(this))
            {
                this.emit(Events.REMOVE, textureKey);
            }

            if (!isDead(this))
            {
                this.emit(Events.REMOVE_KEY + textureKey);
            }
        }

        return this;
    },

    removeKey (key)
    {
        if (this.list && hasOwn(this.list, key))
        {
            delete this.list[key];
        }

        return this;
    },

    addBase64 (key, data)
    {
        enqueueBase64(this, key, data, 0, null);

        return this;
    },

    addImage (key, source, dataSource)
    {
        if (isDead(this) || !this.checkKey(key))
        {
            return null;
        }

        if (dataSource)
        {
            slimUnsupported.unsupported('Textures.Texture.setDataSource');
        }

        var origList = this.list;
        var texture = this.create(key, source);

        return texture ? commitBaseTexture(this, key, texture, origList) : null;
    },

    createCanvas (key, width, height)
    {
        if (width === undefined) { width = 256; }
        if (height === undefined) { height = 256; }

        if (isDead(this) || !this.checkKey(key))
        {
            return null;
        }

        var canvas = CanvasPool.create(this, width, height, CONST.CANVAS, true);

        if (!canvas)
        {
            return null;
        }

        var prevTok = this._poolTok;
        var tok = { c: canvas, owned: false };

        this._poolTok = tok;

        try
        {
            var texture = this.addCanvas(key, canvas);

            if (!texture && !tok.owned)
            {
                removePooledCanvas(canvas);
            }

            return texture;
        }
        catch (err)
        {
            if (!tok.owned)
            {
                removePooledCanvas(canvas);
            }

            throw err;
        }
        finally
        {
            this._poolTok = prevTok;
        }
    },

    addCanvas (key, source, skipCache)
    {
        if (skipCache === undefined) { skipCache = false; }

        if (isDead(this) || !source)
        {
            return null;
        }

        if (skipCache)
        {
            var uncached = new CanvasTexture(this, key, source, source.width, source.height);

            if (this._poolTok && this._poolTok.c === source)
            {
                this._poolTok.owned = true;
            }

            if (isDead(this))
            {
                rollbackTexture(this, key, uncached, null);

                return null;
            }

            return uncached;
        }

        if (!this.checkKey(key))
        {
            return null;
        }

        var origList = this.list;
        var texture = new CanvasTexture(this, key, source, source.width, source.height);

        if (this._poolTok && this._poolTok.c === source)
        {
            this._poolTok.owned = true;
        }

        if (isDead(this) || hasOwn(this.list, key))
        {
            rollbackTexture(this, key, texture, null);

            return null;
        }

        this.list[key] = texture;

        try
        {
            return emitAdd(this, key, texture);
        }
        catch (err)
        {
            rollbackTexture(this, key, texture, origList);
            throw err;
        }
    },

    addUint8Array (key, data, width, height)
    {
        if (isDead(this) || !data || typeof data.length !== 'number' || !this.checkKey(key) || data.length / 4 !== width * height)
        {
            return null;
        }

        var origList = this.list;
        var texture = this.create(key, data, width, height);

        return texture ? commitBaseTexture(this, key, texture, origList, width, height) : null;
    },

    create (key, source, width, height)
    {
        if (isDead(this) || !this.checkKey(key))
        {
            return null;
        }

        var texture = new Texture(this, key, source, width, height);

        if (isDead(this) || hasOwn(this.list, key))
        {
            rollbackTexture(this, key, texture, null);

            return null;
        }

        this.list[key] = texture;

        return texture;
    },

    exists (key)
    {
        return !!(this.list && hasOwn(this.list, key));
    },

    get (key)
    {
        if (key === undefined) { key = '__DEFAULT'; }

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
            isDead(this) ||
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
        if (isDead(this))
        {
            return;
        }

        var args = [ null ];

        for (var i = 1; i < arguments.length; i++)
        {
            args.push(arguments[i]);
        }

        var list = this.list;

        for (var key in list)
        {
            if (isDead(this))
            {
                break;
            }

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

        if (s._destroyed || s._destroying)
        {
            return;
        }

        s._destroying = true;

        var list = s.list;
        var game = s.game;
        var g = slimUnsupported.createGuard();

        try
        {
            s.list = Object.create(null);
            s._pending = 0;
            s._bootGen++;

            g.off(game && game.events, [
                GameEvents.BOOT, s.boot,
                GameEvents.DESTROY, s.destroy
            ], s);

            g.run(s.removeAllListeners, s);

            if (list)
            {
                for (var key of Object.keys(list))
                {
                    if (list[key])
                    {
                        g.run(list[key].destroy, list[key]);
                    }
                }
            }
        }
        finally
        {
            s._destroyed = true;
            s._destroying = s._booted = false;
            s.list = Object.create(null);
            s._pending = 0;
            s.game = s.stamp = null;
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
