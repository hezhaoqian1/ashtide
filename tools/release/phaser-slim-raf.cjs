/**
 * Slim DOM.RequestAnimationFrame for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live fields & methods (`isRunning`, `callback`, `isSetTimeOut`, `timeOutID`,
 * `delay`, `step`, `stepTimeout`, `start`, `stop`, `destroy`) while fixing stock Phaser 3.90
 * timer/lifecycle bugs:
 * 1. `stop()` cancels `clearTimeout`/`cancelAnimationFrame` ONLY when `timeOutID != null`
 *    (handling ID `0` cleanly while avoiding spurious `cancelAnimationFrame(null)` on repeat
 *    `stop()`/`destroy()` or pre-`start()` teardown) and nulls `timeOutID` immediately.
 * 2. Guards `_destroyed` so a destroyed RAF cannot restart or execute stale ticks; rolls back
 *    `isRunning`/`timeOutID` if `requestAnimationFrame`/`setTimeout` throws in `start()`.
 * 3. `step` & `stepTimeout` prevent orphaned timers or duplicate concurrent loops when `callback`
 *    stops, destroys, restarts, or flips `isRunning = false` before returning or throwing.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var NOOP = require('phaser/src/utils/NOOP.js');

function live (raf)
{
    return raf.isRunning && !raf._destroyed;
}

function cancelId (isSetTimeOut, id)
{
    if (isSetTimeOut)
    {
        if (window.clearTimeout) window.clearTimeout(id);
        else clearTimeout(id);
    }
    else
    {
        window.cancelAnimationFrame(id);
    }
}

function schedule (raf, fn, delay)
{
    var isTo = raf.isSetTimeOut;
    var gen = raf._gen;

    try
    {
        var id = isTo ? window.setTimeout(fn, delay) : window.requestAnimationFrame(fn);

        if (raf._gen !== gen || !live(raf))
        {
            if (id != null) cancelId(isTo, id);
            return null;
        }

        return (raf.timeOutID = id);
    }
    catch (err)
    {
        if (raf._gen === gen)
        {
            raf.isRunning = false;
            raf.timeOutID = null;
        }
        throw err;
    }
}

var RequestAnimationFrame = new Class({

    initialize:

    function RequestAnimationFrame ()
    {
        var s = this;
        s.isRunning = s.isSetTimeOut = s._destroyed = false;
        s.callback = NOOP;
        s.timeOutID = null;
        s.delay = s._gen = 0;

        s.step = function step (time)
        {
            if (!live(s)) return;
            var gen = s._gen;
            s.timeOutID = null;

            try { s.callback(time); }
            catch (err)
            {
                if (s._gen === gen && s.timeOutID === null) s.isRunning = false;
                throw err;
            }

            if (s._gen === gen && live(s) && s.timeOutID === null)
            {
                schedule(s, step);
            }
        };

        s.stepTimeout = function stepTimeout ()
        {
            if (!live(s)) return;
            var gen = s._gen;
            var id = schedule(s, stepTimeout, s.delay);
            if (s._gen !== gen || !live(s)) return;

            try { s.callback(window.performance.now()); }
            catch (err)
            {
                if (s._gen === gen && s.timeOutID === id) { try { s.stop(); } catch (_e) {} }
                throw err;
            }
            finally
            {
                if (s._gen === gen && !live(s) && s.timeOutID === id) s.stop();
            }
        };
    },

    start (callback, forceSetTimeOut, delay)
    {
        var s = this;
        if (s.isRunning || s._destroyed) return;

        s._gen++;
        s.callback = callback;
        s.isSetTimeOut = !!forceSetTimeOut;
        s.delay = delay;
        s.isRunning = true;
        schedule(s, s.isSetTimeOut ? s.stepTimeout : s.step, 0);
    },

    stop ()
    {
        var s = this;
        s._gen++;
        s.isRunning = false;
        var id = s.timeOutID;

        if (id != null)
        {
            s.timeOutID = null;
            cancelId(s.isSetTimeOut, id);
        }
    },

    destroy ()
    {
        var s = this;
        s._gen++;
        s._destroyed = true;

        try { s.stop(); }
        finally { s.callback = NOOP; }
    }

});

module.exports = RequestAnimationFrame;
