/**
 * Slim Core.VisibilityHandler for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live document visibility & window blur/focus event behavior while closing
 * stock Phaser 3.90's leaked global DOM listeners on `GameEvents.DESTROY`:
 * 1. Detaches `document.removeEventListener(hiddenVar, onChange, false)` on `DESTROY`.
 * 2. Clears `window.onblur` / `window.onfocus` on `DESTROY` ONLY when still owned by this
 *    handler (preserving any third-party or sibling-game handler installed later, while
 *    releasing this handler's closure over `game.events`).
 * 3. Fixes stock's broken vendor fallback (reads `doc[prefix + 'Hidden']` directly instead of
 *    assigning a truthy function to `document.hidden`), guards missing `document`/`window`,
 *    and rolls back partial setup on throw or synchronous `DESTROY` during `window.focus()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Events = require('phaser/src/core/events/index.js');

function VisibilityHandler (game)
{
    var ev = game && game.events;
    if (!ev) return;

    var doc = typeof document !== 'undefined' && document;
    var win = typeof window !== 'undefined' && window;
    var hiddenVar;
    var hiddenProp;

    if (doc)
    {
        for (var p of [ '', 'webkit', 'moz', 'ms' ])
        {
            var k = p ? p + 'Hidden' : 'hidden';

            if (doc[k] !== undefined)
            {
                hiddenProp = k;
                hiddenVar = p + 'visibilitychange';
                break;
            }
        }
    }

    var origEv = ev;
    var origDoc = doc;
    var origWin = win;
    var autoFocus = Boolean(game.config && game.config.autoFocus);
    var cleaned = false;
    var added = false;
    var emit = (name) => { if (!cleaned && ev) ev.emit(name); };
    var onChange = (e) => emit((doc && doc[hiddenProp]) || (e && e.type === 'pause') ? Events.HIDDEN : Events.VISIBLE);
    var onBlur = () => emit(Events.BLUR);
    var onFocus = () => emit(Events.FOCUS);

    var detachDoc = () => {
        if (hiddenVar && origDoc && origDoc.removeEventListener)
        {
            try { origDoc.removeEventListener(hiddenVar, onChange, false); } catch (_e) {}
        }
    };

    var clearWinProp = (prop, fn) => {
        if (origWin)
        {
            try { if (origWin[prop] === fn) origWin[prop] = null; } catch (_e) {}
        }
    };

    var cleanup = () => {
        if (cleaned) return;
        cleaned = true;

        var e = ev;
        ev = doc = win = game = null;

        try { if (e && e.off) e.off(Events.DESTROY, cleanup); } catch (_e) {}

        if (added)
        {
            added = false;
            detachDoc();
        }

        clearWinProp('onblur', onBlur);
        clearWinProp('onfocus', onFocus);
    };

    try
    {
        if (origEv.once) origEv.once(Events.DESTROY, cleanup);
        if (cleaned)
        {
            try { if (origEv.off) origEv.off(Events.DESTROY, cleanup); } catch (_e) {}
            return;
        }

        if (hiddenVar && origDoc && origDoc.addEventListener)
        {
            added = true;
            origDoc.addEventListener(hiddenVar, onChange, false);
            if (cleaned)
            {
                added = false;
                detachDoc();
                return;
            }
        }

        if (origWin)
        {
            if (cleaned) return;
            origWin.onblur = onBlur;
            if (cleaned)
            {
                clearWinProp('onblur', onBlur);
                return;
            }

            origWin.onfocus = onFocus;
            if (cleaned)
            {
                clearWinProp('onfocus', onFocus);
                return;
            }

            if (origWin.focus && autoFocus)
            {
                origWin.focus();
            }
        }
    }
    catch (err)
    {
        cleanup();
        throw err;
    }

    return cleaned ? undefined : cleanup;
}

module.exports = VisibilityHandler;
