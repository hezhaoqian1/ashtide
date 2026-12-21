/**
 * Slim Input.Touch.TouchManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live mobile touch behavior (`capture`, `passive`/`nonPassive`, `autoFocus`,
 * `isTop`, all 7 `onTouch*` handlers, `boot()`, `disableContextMenu()`, `startListeners()`,
 * `stopListeners()`, `destroy()`) and fixes stock Phaser 3.90 leaks & crashes (`'contextmenu'`
 * leak, double/pre-boot `destroy()` & `startListeners()`, `window.top` rollback, and throwing
 * `removeEventListener`) via the shared DOM lifecycle helper on `phaser-slim-mouse-manager.cjs`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var dom = require('./phaser-slim-mouse-manager.cjs')._dom;

function reset (s)
{
    s.onTouchStart = s.onTouchStartWindow = s.onTouchMove = s.onTouchEnd =
        s.onTouchEndWindow = s.onTouchCancel = s.onTouchCancelWindow = NOOP;
    s._windowTarget = null;
}

var TouchManager = new Class({

    initialize:

    function TouchManager (inputManager)
    {
        this.capture = true;
        dom.init(this, inputManager, reset, 1);
    },

    boot ()
    {
        dom.bootPtr(this, (s, c) => {
            s.enabled = c.inputTouch;
            s.capture = c.inputTouchCapture;
            return c.inputTouchEventTarget;
        });
    },

    disableContextMenu: dom.disableContextMenu,

    startListeners ()
    {
        var s = this;
        dom.start(s, (on, mgr, canvas, win, focus, ok, onWin) => {
            var mkT = (m, f, c) => (e) => {
                if (f) win.focus();
                if (ok(e)) { mgr[m](e); if (s.capture && (c === 2 || (e.cancelable && (!c || e.target === canvas)))) e.preventDefault(); }
            };
            var mkW = (m, out) => (e) => { if (ok(e) && (!out || e.target !== canvas)) mgr[m](e); };
            var np = { passive: false };
            var opt = s.capture ? np : { passive: true };
            on('touchstart', s.onTouchStart = mkT('onTouchStart', focus, 1), opt);
            on('touchmove', s.onTouchMove = mkT('onTouchMove'), opt);
            on('touchend', s.onTouchEnd = mkT('onTouchEnd', 0, 1), opt);
            on('touchcancel', s.onTouchCancel = mkT('onTouchCancel', 0, 2), opt);
            onWin([
                'touchstart', s.onTouchStartWindow = mkW('onTouchStart', 1),
                'touchend', s.onTouchEndWindow = mkW('onTouchEnd', 1),
                'touchcancel', s.onTouchCancelWindow = mkW('onTouchCancel')
            ], np);
        });
    },

    stopListeners: dom.stop,

    destroy ()
    {
        dom.destroy(this);
    }

});

module.exports = TouchManager;
