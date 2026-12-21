/**
 * Slim Input.Keyboard.KeyboardManager for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live keyboard behavior (`addCapture`, `removeCapture`, `clearCaptures`,
 * `postUpdate`, `startListeners`, `stopListeners`, `boot`, `destroy`) while unifying the
 * identical `onKeyDown`/`onKeyUp` handler bodies and fixing stock Phaser 3.90 leaks & crashes
 * (detaches `POST_STEP` + `POST_RENDER`, guards duplicate/re-entrant `boot()`/`startListeners()`/
 * `destroy()`, rolls back partial `addEventListener` throws, and isolates `removeEventListener`)
 * via the shared DOM lifecycle helper on `phaser-slim-mouse-manager.cjs`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var GameEvents = require('phaser/src/core/events/index.js');
var InputEvents = require('phaser/src/input/events/index.js');
var KeyCodes = require('phaser/src/input/keyboard/keys/KeyCodes.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var dom = require('./phaser-slim-mouse-manager.cjs')._dom;

function reset (s)
{
    s.onKeyDown = s.onKeyUp = NOOP;
    s._listenTarget = null;
}

function offStep (s, targetGe)
{
    var ge = targetGe || s._g;
    s._g = null;
    try { ge?.off?.(GameEvents.POST_STEP, s.postUpdate, s); } catch (_e) {}
}

function editCaptures (s, keycode, addMode)
{
    var c = s.captures;
    for (var k of (typeof keycode === 'string' ? keycode.split(',') : Array.isArray(keycode) ? keycode : [ keycode ]))
    {
        var code = (typeof k === 'string') ? KeyCodes[k.trim().toUpperCase()] : k;
        var idx = c.indexOf(code);
        if (addMode) { if (code !== undefined && idx < 0) c.push(code); }
        else if (idx >= 0) { c.splice(idx, 1); }
    }
    s.preventDefault = c.length > 0;
}

var KeyboardManager = new Class({

    initialize:

    function KeyboardManager (inputManager)
    {
        var s = this;
        s.queue = [];
        s.preventDefault = true;
        s.captures = [];
        s._g = null;
        dom.init(s, inputManager, reset);
    },

    boot ()
    {
        dom.boot(
            this,
            (s, c) => {
                s.enabled = c.inputKeyboard;
                s.target = c.inputKeyboardEventTarget || globalThis.window || null;
                s.addCapture(c.inputKeyboardCapture ?? []);
                if (s.enabled && s.target) s.startListeners();
                if (dom.dead(s) || !s.manager) return;
                var ge = s.manager.game?.events;
                if (ge?.on)
                {
                    s._g = ge;
                    ge.on(GameEvents.POST_STEP, s.postUpdate, s);
                    if (dom.dead(s)) offStep(s, ge);
                }
            },
            offStep
        );
    },

    startListeners ()
    {
        var s = this;
        dom.start(s, (on) => {
            var fn = (e) => {
                var mgr = s.manager;
                if (e.defaultPrevented || !s.enabled || !mgr) return;
                s.queue.push(e);
                mgr.events.emit(InputEvents.MANAGER_PROCESS);
                if (s.preventDefault && !(e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) && s.captures.includes(e.keyCode))
                {
                    e.preventDefault();
                }
            };
            s._listenTarget = s.target;
            s.onKeyDown = s.onKeyUp = fn;
            on('keydown', fn, false);
            on('keyup', fn, false);
        });
    },

    stopListeners: dom.stop,

    postUpdate ()
    {
        this.queue = [];
    },

    addCapture (keycode)
    {
        editCaptures(this, keycode, 1);
    },

    removeCapture (keycode)
    {
        editCaptures(this, keycode, 0);
    },

    clearCaptures ()
    {
        this.captures = [];
        this.preventDefault = false;
    },

    destroy ()
    {
        var s = this;
        var ge = s._g || s.manager?.game?.events;
        dom.destroy(
            s,
            (g) => {
                g.run(s.clearCaptures, s);
                s.queue = [];
                g.off(ge, [ GameEvents.POST_STEP, s.postUpdate, GameEvents.POST_RENDER, s.postUpdate ], s);
            },
            () => {
                s.captures = [];
                s.queue = [];
                s.preventDefault = false;
                s._g = null;
            }
        );
    }

});

module.exports = KeyboardManager;
