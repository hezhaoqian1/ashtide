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

        if (raf._gen !== gen || !raf.isRunning || raf._destroyed)
        {
            if (id != null) cancelId(isTo, id);
            return null;
        }

        raf.timeOutID = id;
        return id;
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
        this.isRunning = false;
        this.callback = NOOP;
        this.isSetTimeOut = false;
        this.timeOutID = null;
        this.delay = 0;
        this._destroyed = false;
        this._gen = 0;

        var _this = this;

        this.step = function step (time)
        {
            if (!_this.isRunning || _this._destroyed) return;
            var gen = _this._gen;
            _this.timeOutID = null;

            try { _this.callback(time); }
            catch (err)
            {
                if (_this._gen === gen && _this.timeOutID === null) _this.isRunning = false;
                throw err;
            }

            if (_this._gen === gen && _this.isRunning && !_this._destroyed && _this.timeOutID === null)
            {
                schedule(_this, step);
            }
        };

        this.stepTimeout = function stepTimeout ()
        {
            if (!_this.isRunning || _this._destroyed) return;
            var gen = _this._gen;
            var id = schedule(_this, stepTimeout, _this.delay);
            if (_this._gen !== gen || !_this.isRunning || _this._destroyed) return;

            try { _this.callback(window.performance.now()); }
            catch (err)
            {
                if (_this._gen === gen && _this.timeOutID === id) { try { _this.stop(); } catch (_e) {} }
                throw err;
            }
            finally { if (_this._gen === gen && (!_this.isRunning || _this._destroyed) && _this.timeOutID === id) _this.stop(); }
        };
    },

    start: function (callback, forceSetTimeOut, delay)
    {
        if (this.isRunning || this._destroyed) return;

        this._gen++;
        this.callback = callback;
        this.isSetTimeOut = !!forceSetTimeOut;
        this.delay = delay;
        this.isRunning = true;
        schedule(this, this.isSetTimeOut ? this.stepTimeout : this.step, 0);
    },

    stop: function ()
    {
        this._gen++;
        this.isRunning = false;
        var id = this.timeOutID;

        if (id != null)
        {
            this.timeOutID = null;
            cancelId(this.isSetTimeOut, id);
        }
    },

    destroy: function ()
    {
        this._gen++;
        this._destroyed = true;

        try { this.stop(); }
        finally { this.callback = NOOP; }
    }

});

module.exports = RequestAnimationFrame;
