/**
 * Slim Input.Mouse.MouseManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Prunes unused PointerLock API (`requestPointerLock`, `releasePointerLock`) and the 3 unused
 * `document` `pointerlockchange` listeners, preserves 100% of live mouse/wheel/window behavior,
 * and fixes stock Phaser 3.90 leaks & crashes (`'wheel'` & `'contextmenu'` leaks, double/pre-boot
 * `destroy()` & `startListeners()`, `window.top` rollback, and throwing `removeEventListener`).
 *
 * Exposes a non-enumerable internal `_dom` lifecycle helper reused by `phaser-slim-touch-manager.cjs`
 * and `phaser-slim-keyboard-manager.cjs` so all three DOM input managers share identical zero-leak
 * listener tracking, throw rollback, and re-entrancy guards without duplicating code in the bundle.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var InputEvents = require('phaser/src/input/events/index.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

var dead = (s) => s._destroying || s._destroyed;

function reset (s)
{
    s.onMouseMove = s.onMouseDown = s.onMouseUp = s.onMouseDownWindow =
        s.onMouseUpWindow = s.onMouseOver = s.onMouseOut = s.onMouseWheel = NOOP;
    s._windowTarget = null;
}

function off (g, t, ev, fn)
{
    if (t && t.removeEventListener)
    {
        if (g) g.run(t.removeEventListener, t, ev, fn, false);
        else { try { t.removeEventListener(ev, fn, false); } catch (_e) {} }
    }
}

function clear (g, l)
{
    for (var i = 0; i < l.length; i += 3) off(g, l[i], l[i + 1], l[i + 2]);
    l.length = 0;
}

function add (s, l, t, ev, fn, opt)
{
    if (dead(s)) return;
    l.push(t, ev, fn);
    try
    {
        if (opt !== undefined) t.addEventListener(ev, fn, opt);
        else t.addEventListener(ev, fn);
    }
    catch (err)
    {
        off(0, t, ev, fn);
        throw err;
    }
    if (dead(s)) off(0, t, ev, fn);
}

function offCtx (g, s)
{
    if (s._onContextMenu) off(g, s._c || s.target, 'contextmenu', s._onContextMenu);
}

function detach (s, ctx)
{
    var g = slimUnsupported.createGuard();
    try
    {
        clear(g, s._l);
        if (ctx) offCtx(g, s);
    }
    finally
    {
        s._l.length = 0;
        s._r(s);
        s.enabled = false;
        if (ctx && s._onContextMenu) s._c = s._onContextMenu = null;
    }
    g.rethrow();
}

function init (s, inputManager, resetFn, isPtr)
{
    s.manager = inputManager;
    s.enabled = s._booted = s._b = s._destroying = s._destroyed = false;
    s.target = null;
    s._l = [];
    s._r = resetFn;
    if (isPtr)
    {
        s.isTop = true;
        s._windowTarget = s._c = s._onContextMenu = null;
    }
    resetFn(s);
    if (inputManager && inputManager.events)
    {
        inputManager.events.once(InputEvents.MANAGER_BOOT, s.boot, s);
    }
}

function boot (s, body, onRollback)
{
    if (s._booted || s._b || dead(s) || !s.manager) return;
    s._b = true;
    try
    {
        body(s, s.manager.config);
        if (!dead(s)) s._booted = true;
    }
    catch (err)
    {
        try { detach(s, 1); } catch (_e) {}
        if (onRollback) { try { onRollback(s); } catch (_e2) {} }
        throw err;
    }
    finally
    {
        s._b = false;
    }
}

function bootPtr (s, applyConfig)
{
    boot(s, (s, c) => {
        var t = applyConfig(s, c);
        s.target = !t
            ? (s.manager.game && s.manager.game.canvas)
            : (typeof t === 'string' ? (typeof document !== 'undefined' ? document.getElementById(t) : null) : t);
        if (c.disableContextMenu) s.disableContextMenu();
        if (!dead(s) && s.enabled && s.target) s.startListeners();
    });
}

function disableContextMenu ()
{
    var s = this;
    var t = s.target;
    if (dead(s) || !t || !t.addEventListener || (s._onContextMenu && s._c === t)) return s;
    var prev = s._onContextMenu;
    var prevT = s._c;
    s._c = s._onContextMenu = null;
    if (prev) off(0, prevT, 'contextmenu', prev);
    var fn = (e) => (e.preventDefault(), false);
    add(s, [], t, 'contextmenu', fn);
    if (!dead(s)) { s._onContextMenu = fn; s._c = t; }
    return s;
}

function start (s, bindBody)
{
    if (dead(s) || !s.manager) return;
    detach(s, 0);
    var t = s.target;
    if (!t || !t.addEventListener) return;
    var mgr = s.manager;
    var canvas = mgr.canvas;
    var win = (typeof window !== 'undefined') ? window : null;
    var gcfg = mgr.game && mgr.game.config;
    var focus = Boolean(win && win.focus && gcfg && gcfg.autoFocus);
    var ok = (e) => !e.defaultPrevented && s.enabled && mgr && mgr.enabled;
    var l = s._l;
    var on = (ev, fn, opt) => add(s, l, t, ev, fn, opt);
    var onWin = (pairs, opt) => {
        if (!win || !gcfg || !gcfg.inputWindowEvents || dead(s)) return;
        var bind = (out, wt) => {
            for (var i = 0; i < pairs.length; i += 2) add(s, out, wt, pairs[i], pairs[i + 1], opt);
        };
        var tl = [];
        try
        {
            var tw = win.top;
            bind(tl, tw);
            if (dead(s)) clear(0, tl);
            else { l.push(...tl); s._windowTarget = tw; s.isTop = true; }
        }
        catch (_e)
        {
            clear(0, tl);
            if (!dead(s)) { s.isTop = false; s._windowTarget = win; bind(l, win); }
        }
    };
    try
    {
        bindBody(on, mgr, canvas, win, focus, ok, onWin);
        if (dead(s)) { try { detach(s, 0); } catch (_e) {} return; }
        s.enabled = true;
    }
    catch (err)
    {
        try { detach(s, 0); } catch (_e) {}
        throw err;
    }
}

function stop ()
{
    detach(this, 0);
}

function destroy (s, onTry, onFinally)
{
    if (dead(s)) return;
    s._destroying = true;
    var mgr = s.manager;
    var g = slimUnsupported.createGuard();
    try
    {
        g.off(mgr && mgr.events, InputEvents.MANAGER_BOOT, s.boot, s);
        g.run(s.stopListeners, s);
        if (s._l.length) clear(g, s._l);
        if (onTry) onTry(g, mgr);
        else offCtx(g, s);
    }
    finally
    {
        s._l.length = 0;
        s._r(s);
        s.target = s.manager = null;
        s.enabled = s._booted = s._b = s._destroying = false;
        s._destroyed = true;
        if (onFinally) onFinally();
        else s._c = s._onContextMenu = null;
    }
    g.rethrow();
}

var dom = { dead, init, boot, bootPtr, disableContextMenu, start, stop, destroy };

var MouseManager = new Class({

    initialize:

    function MouseManager (inputManager)
    {
        var s = this;
        s.preventDefaultDown = s.preventDefaultUp = s.preventDefaultMove = true;
        s.preventDefaultWheel = s.locked = false;
        init(s, inputManager, reset, 1);
    },

    boot ()
    {
        bootPtr(this, (s, c) => {
            s.enabled = c.inputMouse;
            s.passive = c.inputMousePassive;
            for (var k of [ 'Down', 'Up', 'Move', 'Wheel' ])
            {
                s['preventDefault' + k] = c['inputMousePreventDefault' + k];
            }
            return c.inputMouseEventTarget;
        });
    },

    disableContextMenu,

    startListeners ()
    {
        var s = this;
        start(s, (on, mgr, canvas, win, focus, ok, onWin) => {
            var btn = (m, p, f) => (e) => {
                if (f) win.focus();
                if (ok(e)) { mgr[m](e); if (s[p] && e.target === canvas) e.preventDefault(); }
            };
            var onW = (m) => (e) => {
                if (!(e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) && ok(e) && e.target !== canvas) mgr[m](e);
            };
            s.onMouseMove = (e) => { if (ok(e)) { mgr.onMouseMove(e); if (s.preventDefaultMove) e.preventDefault(); } };
            s.onMouseDown = btn('onMouseDown', 'preventDefaultDown', focus);
            s.onMouseUp = btn('onMouseUp', 'preventDefaultUp');
            s.onMouseDownWindow = onW('onMouseDown');
            s.onMouseUpWindow = onW('onMouseUp');
            s.onMouseOver = (e) => { if (ok(e)) mgr.setCanvasOver(e); };
            s.onMouseOut = (e) => { if (ok(e)) mgr.setCanvasOut(e); };
            s.onMouseWheel = (e) => {
                if (ok(e)) mgr.onMouseWheel(e);
                if (s.preventDefaultWheel && e.target === canvas) e.preventDefault();
            };
            var p = { passive: true };
            on('mousemove', s.onMouseMove);
            on('mousedown', s.onMouseDown);
            on('mouseup', s.onMouseUp);
            on('mouseover', s.onMouseOver, p);
            on('mouseout', s.onMouseOut, p);
            on('wheel', s.onMouseWheel, s.preventDefaultWheel ? { passive: false } : p);
            onWin([ 'mousedown', s.onMouseDownWindow, 'mouseup', s.onMouseUpWindow ], p);
        });
    },

    stopListeners: stop,

    destroy ()
    {
        destroy(this);
    }

});

slimUnsupported.attachPruned(
    MouseManager.prototype,
    'Input.Mouse.MouseManager',
    'requestPointerLock releasePointerLock'
);

Object.defineProperty(MouseManager, '_dom', { value: dom });

module.exports = MouseManager;
