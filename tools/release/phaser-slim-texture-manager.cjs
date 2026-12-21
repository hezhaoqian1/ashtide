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
var guard = slimUnsupported.createGuard;
var BOOT_KEYS = [ '__DEFAULT', '__MISSING', '__WHITE', '__NORMAL' ];
var BOOT_CFG = [ 'defaultImage', 'missingImage', 'whiteImage' ];

function isDead (mgr)
{
    return mgr._destroyed || mgr._destroying || !mgr.game;
}

function badKey (mgr, key)
{
    return !key || typeof key !== 'string' || key === '__proto__' || mgr.exists(key);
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
    var hasDisplaced;

    if (list)
    {
        if (hasOwn(list, key) && list[key] === texture)
        {
            delete list[key];
        }

        if (typeof curKey === 'string' && hasOwn(list, curKey))
        {
            if (list[curKey] !== texture)
            {
                displaced = list[curKey];
                hasDisplaced = 1;
            }

            delete list[curKey];
        }
    }

    try
    {
        if (!alreadyDestroyedByMgr && !texture._destroyed && texture.manager !== null)
        {
            guard().run(texture.destroy, texture);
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

function commitTexture (mgr, key, texture, origList, addBase, width, height)
{
    try
    {
        if (addBase)
        {
            if (width === undefined)
            {
                var src = texture.source[0];
                width = src.width;
                height = src.height;
            }

            texture.add('__BASE', 0, 0, 0, width, height);
        }

        mgr.emit(Events.ADD, key, texture);

        if (!isDead(mgr))
        {
            mgr.emit(Events.ADD_KEY + key, texture);
        }

        return isDead(mgr) ? null : texture;
    }
    catch (err)
    {
        rollbackTexture(mgr, key, texture, origList);
        throw err;
    }
}

function createAndCommit (mgr, key, source, width, height)
{
    var origList = mgr.list;
    var texture = mgr.create(key, source, width, height);

    return texture ? commitTexture(mgr, key, texture, origList, 1, width, height) : null;
}

function enqueueBase64 (s, key, data, bootGen, ensureListeners)
{
    if (isDead(s) || !s.checkKey(key))
    {
        return false;
    }

    if (bootGen)
    {
        ensureListeners?.();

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

    image.onerror = () => runCallback(() => s.emit(Events.ERROR, key));

    image.onload = () => runCallback(() =>
    {
        var texture = createAndCommit(s, key, image);

        if (texture)
        {
            s.emit(Events.LOAD, key, texture);
        }
    });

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

        game?.events?.once(GameEvents.BOOT, s.boot, s);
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
        var preExist = BOOT_KEYS.map((k) => s.exists(k));
        var shouldFinish = false;
        var g;

        function rollback ()
        {
            var rg = guard();

            s._bootGen++;
            s._pending = 0;
            s._booted = false;

            rg.off(s, [
                Events.LOAD, s.updatePending,
                Events.ERROR, s.updatePending
            ], s);
            rg.off(game?.events, GameEvents.DESTROY, s.destroy, s);

            if (!isDead(s) && s.list)
            {
                for (var i = 0; i < 4; i++)
                {
                    var k = BOOT_KEYS[i];

                    if (!preExist[i] && hasOwn(s.list, k))
                    {
                        var t = s.list[k];
                        delete s.list[k];
                        rg.run(t?.destroy, t);
                    }
                }
            }

            return rg;
        }

        try
        {
            game.events?.once(GameEvents.DESTROY, s.destroy, s);

            if (!isDead(s))
            {
                s._pending = 1;

                var listening = false;
                var ensureListeners = () =>
                {
                    if (!listening)
                    {
                        listening = true;
                        s.on(Events.LOAD, s.updatePending, s);
                        s.on(Events.ERROR, s.updatePending, s);
                    }
                };

                for (var i = 0; i < 3; i++)
                {
                    var img = config?.[BOOT_CFG[i]];

                    if (img != null)
                    {
                        enqueueBase64(s, BOOT_KEYS[i], img, bootGen, ensureListeners);

                        if (isDead(s))
                        {
                            break;
                        }
                    }
                }
            }

            if (!isDead(s) && game.renderer?.gl)
            {
                s.addUint8Array(BOOT_KEYS[3], new Uint8Array([ 127, 127, 255, 255 ]), 1, 1);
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

        g?.rethrow();

        if (shouldFinish && !isDead(s) && s._bootGen === bootGen)
        {
            s.updatePending();
        }
    },

    updatePending ()
    {
        var s = this;

        if (isDead(s) || s._pending <= 0)
        {
            return;
        }

        if (s._bootSettleTok)
        {
            s._bootSettleTok.done = true;
        }

        if (--s._pending === 0)
        {
            s.off(Events.LOAD, s.updatePending, s);
            s.off(Events.ERROR, s.updatePending, s);
            s.emit(Events.READY);
        }
    },

    checkKey (key)
    {
        if (badKey(this, key))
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
        var s = this;

        if (isDead(s))
        {
            return s;
        }

        if (typeof key === 'string')
        {
            if (s.exists(key))
            {
                key = s.get(key);
            }
            else
            {
                if (!s.silentWarnings)
                {
                    console.warn('No texture found matching key: ' + key);
                }

                return s;
            }
        }

        if (key)
        {
            var textureKey = key.key;

            if (hasOwn(s.list, textureKey) && s.list[textureKey] === key)
            {
                key.destroy();

                if (!isDead(s))
                {
                    s.emit(Events.REMOVE, textureKey);
                }

                if (!isDead(s))
                {
                    s.emit(Events.REMOVE_KEY + textureKey);
                }
            }
        }

        return s;
    },

    removeKey (key)
    {
        if (this.exists(key))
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
        var s = this;

        if (isDead(s) || !s.checkKey(key))
        {
            return null;
        }

        if (dataSource)
        {
            slimUnsupported.unsupported('Textures.Texture.setDataSource');
        }

        return createAndCommit(s, key, source);
    },

    createCanvas (key, width, height)
    {
        if (width === undefined) { width = 256; }
        if (height === undefined) { height = 256; }

        var s = this;

        if (isDead(s) || !s.checkKey(key))
        {
            return null;
        }

        var canvas = CanvasPool.create(s, width, height, CONST.CANVAS, true);

        if (!canvas)
        {
            return null;
        }

        var prevTok = s._poolTok;
        var tok = { c: canvas, owned: false };
        var texture;

        s._poolTok = tok;

        try
        {
            texture = s.addCanvas(key, canvas);

            return texture;
        }
        finally
        {
            s._poolTok = prevTok;

            if (!texture && !tok.owned)
            {
                guard().run(CanvasPool?.remove, CanvasPool, canvas);
            }
        }
    },

    addCanvas (key, source, skipCache)
    {
        if (skipCache === undefined) { skipCache = false; }

        var s = this;

        if (isDead(s) || !source || (!skipCache && !s.checkKey(key)))
        {
            return null;
        }

        var origList = s.list;
        var texture = new CanvasTexture(s, key, source, source.width, source.height);

        if (s._poolTok?.c === source)
        {
            s._poolTok.owned = true;
        }

        if (isDead(s) || (!skipCache && hasOwn(s.list, key)))
        {
            rollbackTexture(s, key, texture, null);

            return null;
        }

        if (skipCache)
        {
            return texture;
        }

        s.list[key] = texture;

        return commitTexture(s, key, texture, origList);
    },

    addUint8Array (key, data, width, height)
    {
        var s = this;

        if (isDead(s) || !data || typeof data.length !== 'number' || !s.checkKey(key) || data.length / 4 !== width * height)
        {
            return null;
        }

        return createAndCommit(s, key, data, width, height);
    },

    create (key, source, width, height)
    {
        var s = this;

        if (isDead(s) || !s.checkKey(key))
        {
            return null;
        }

        var texture = new Texture(s, key, source, width, height);

        if (isDead(s) || hasOwn(s.list, key))
        {
            rollbackTexture(s, key, texture, null);

            return null;
        }

        s.list[key] = texture;

        return texture;
    },

    exists (key)
    {
        return !!(this.list && hasOwn(this.list, key));
    },

    get (key)
    {
        if (key === undefined) { key = BOOT_KEYS[0]; }

        var list = this.list;

        return hasOwn(list, key) ? list[key]
            : key instanceof Texture ? key
            : key instanceof Frame ? key.texture
            : list.__MISSING;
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
        return Object.keys(this.list).filter((k) => !BOOT_KEYS.includes(k));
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
        var s = this;
        var list = s.list;

        if (isDead(s) || badKey(s, newKey) || !hasOwn(list, currentKey))
        {
            return false;
        }

        var texture = list[currentKey];

        if (texture)
        {
            texture.key = newKey;
            list[newKey] = texture;
            delete list[currentKey];

            return true;
        }

        return false;
    },

    each (callback, scope)
    {
        var s = this;

        if (isDead(s))
        {
            return;
        }

        var args = [ null ];

        for (var i = 1; i < arguments.length; i++)
        {
            args[i] = arguments[i];
        }

        var list = s.list;

        for (var key in list)
        {
            if (isDead(s))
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
        var g = guard();

        try
        {
            s.list = Object.create(null);
            s._pending = 0;
            s._bootGen++;

            g.off(game?.events, [
                GameEvents.BOOT, s.boot,
                GameEvents.DESTROY, s.destroy
            ], s);

            g.run(s.removeAllListeners, s);

            if (list)
            {
                for (var t of Object.values(list))
                {
                    if (t)
                    {
                        g.run(t.destroy, t);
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
