/**
 * Slim Core.TimeStep for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% of live fields, math, and 60 FPS zero-GC `step`/`stepLimitFPS`/`smoothDelta`
 * hot paths while deduplicating step execution and fixing stock Phaser 3.90 teardown crashes:
 * 1. Stock `destroy()` nulls `this.raf = null`, causing repeat `destroy()` or post-destroy
 *    `stop()`/`sleep()`/`wake()`/`start()`/`tick()`/`step()` calls to throw `TypeError`.
 * 2. Slim guards `_destroyed` and `if (this.raf)` across lifecycle methods, runs `stop()` +
 *    `raf.destroy()` through `slimUnsupported.createGuard()` with `try/finally` field nulling,
 *    and rolls back state if `raf.start()` throws in `start()` or `wake()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var GetValue = require('phaser/src/utils/object/GetValue.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var RequestAnimationFrame = require('./phaser-slim-raf.cjs');
var slimUnsupported = require('./phaser-slim-unsupported.cjs');

function startRaf (ts)
{
    ts.raf.start((ts.hasFpsLimit ? ts.stepLimitFPS : ts.step).bind(ts), ts.forceSetTimeOut, ts._target);
}

function runStep (ts, time, limited)
{
    if (ts._destroyed) return;

    ts.now = time;
    var delta = Math.max(0, time - ts.lastTime);
    ts.rawDelta = delta;
    ts.time += delta;

    if (ts.smoothStep) delta = ts.smoothDelta(delta);

    ts.delta = limited ? ts.delta + delta : delta;

    if (time >= ts.nextFpsUpdate) ts.updateFPS(time);
    ts.framesThisSecond++;

    if (!limited || ts.delta >= ts._limitRate)
    {
        if (ts.callback) ts.callback(time, ts.delta);
        if (limited) ts.delta = 0;
    }

    ts.lastTime = time;
    ts.frame++;
}

var TimeStep = new Class({

    initialize:

    function TimeStep (game, config)
    {
        this.game = game;
        this.raf = new RequestAnimationFrame();
        this.started = this.running = this._destroyed = false;
        this.minFps = GetValue(config, 'min', 5);
        this.targetFps = GetValue(config, 'target', 60);
        this.fpsLimit = GetValue(config, 'limit', 0);
        this.hasFpsLimit = this.fpsLimit > 0;
        this._limitRate = this.hasFpsLimit ? 1000 / this.fpsLimit : 0;
        this._min = 1000 / this.minFps;
        this._target = 1000 / this.targetFps;
        this.actualFps = this.targetFps;
        this.callback = NOOP;
        this.forceSetTimeOut = GetValue(config, 'forceSetTimeOut', false);
        this.nextFpsUpdate = this.framesThisSecond = this.time = this.startTime = this.lastTime =
            this.frame = this.pauseDuration = this._pauseTime = this._coolDown = this.delta =
            this.deltaIndex = this.rawDelta = this.now = 0;
        this.inFocus = true;
        this.deltaHistory = [];
        this.deltaSmoothingMax = GetValue(config, 'deltaHistory', 10);
        this.panicMax = GetValue(config, 'panicMax', 120);
        this.smoothStep = GetValue(config, 'smoothStep', true);
    },

    blur: function ()
    {
        this.inFocus = false;
    },

    focus: function ()
    {
        this.inFocus = true;
        this.resetDelta();
    },

    pause: function ()
    {
        this._pauseTime = window.performance.now();
    },

    resume: function ()
    {
        this.resetDelta();
        this.pauseDuration = this.time - this._pauseTime;
        this.startTime += this.pauseDuration;
    },

    resetDelta: function ()
    {
        var now = window.performance.now();
        this.time = this.lastTime = now;
        this.nextFpsUpdate = now + 1000;
        this.framesThisSecond = this.delta = this.deltaIndex = 0;

        for (var i = 0; i < this.deltaSmoothingMax; i++)
        {
            this.deltaHistory[i] = Math.min(this._target, this.deltaHistory[i]);
        }

        this._coolDown = this.panicMax;
    },

    start: function (callback)
    {
        if (this.started || this._destroyed || !this.raf) return this;

        this.started = this.running = true;

        for (var i = 0; i < this.deltaSmoothingMax; i++)
        {
            this.deltaHistory[i] = this._target;
        }

        this.resetDelta();
        this.startTime = window.performance.now();
        this.callback = callback;

        try { startRaf(this); }
        catch (err) { this.started = this.running = false; this.callback = NOOP; throw err; }
    },

    smoothDelta: function (delta)
    {
        var idx = this.deltaIndex;
        var history = this.deltaHistory;
        var max = this.deltaSmoothingMax;

        if (this._coolDown > 0 || !this.inFocus)
        {
            this._coolDown--;
            delta = Math.min(delta, this._target);
        }

        if (delta > this._min) delta = Math.min(history[idx], this._min);

        history[idx] = delta;
        if (++this.deltaIndex >= max) this.deltaIndex = 0;

        for (var i = 0, avg = 0; i < max; i++) avg += history[i];
        return avg / max;
    },

    updateFPS: function (time)
    {
        this.actualFps = 0.25 * this.framesThisSecond + 0.75 * this.actualFps;
        this.nextFpsUpdate = time + 1000;
        this.framesThisSecond = 0;
    },

    stepLimitFPS: function (time)
    {
        runStep(this, time, 1);
    },

    step: function (time)
    {
        runStep(this, time, 0);
    },

    tick: function ()
    {
        if (this._destroyed) return;
        var now = window.performance.now();
        if (this.hasFpsLimit) this.stepLimitFPS(now);
        else this.step(now);
    },

    sleep: function ()
    {
        if (this._destroyed || !this.running) return;
        this.running = false;
        if (this.raf) this.raf.stop();
    },

    wake: function (seamless)
    {
        if (this._destroyed || this.running || !this.raf) return;

        var now = window.performance.now();
        var prevStart = this.startTime;
        if (seamless) this.startTime += -this.lastTime + (this.lastTime + now);

        try { startRaf(this); }
        catch (err) { this.startTime = prevStart; throw err; }

        if (this._destroyed || !this.raf || !this.raf.isRunning) return;

        this.running = true;
        this.nextFpsUpdate = now + 1000;
        this.framesThisSecond = 0;
        this.fpsLimitTriggered = false;
        this.tick();
    },

    getDuration: function ()
    {
        return this.getDurationMS() / 1000;
    },

    getDurationMS: function ()
    {
        return Math.round(this.lastTime - this.startTime);
    },

    stop: function ()
    {
        this.running = this.started = false;
        if (this.raf) this.raf.stop();
        return this;
    },

    destroy: function ()
    {
        if (this._destroyed) return;
        this._destroyed = true;

        var raf = this.raf;
        var guard = slimUnsupported.createGuard();

        try
        {
            guard.run(this.stop, this);
            if (raf) guard.run(raf.destroy, raf);
        }
        finally
        {
            this.running = this.started = false;
            this.raf = this.game = this.callback = null;
        }

        guard.rethrow();
    }

});

module.exports = TimeStep;
