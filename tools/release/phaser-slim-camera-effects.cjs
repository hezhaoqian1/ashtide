/**
 * Lightweight Camera2D Effects stubs for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * `cameras/2d/Camera.js` unconditionally instantiates Fade, Flash, Shake, Pan, RotateTo,
 * and Zoom effects and invokes `update()`, `shakeEffect.preRender()`, `reset()` (in `resetFX()`
 * and `destroy()`), `postRenderCanvas()` (Canvas2D every frame), and checks `isRunning` /
 * `isComplete` (WebGL `postRenderCamera`). Ashtide implements its own procedural camera shake
 * via `cameras.main.setScroll(...)` and never calls Phaser's built-in camera effect transitions.
 *
 * Preserving these zero-dependency lifecycle stubs drops all 6 stock effect classes and
 * (together with `phaser-slim-math.cjs`) 44 unused `math/easing/**` modules while failing
 * loudly if any camera effect `.start(...)` is invoked in slim mode.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function unsupportedSlimCameraEffect (effectName)
{
    throw new Error(
        'Cameras.Scene2D.Effects.' + effectName +
        '.start is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser Camera Effects.'
    );
}

function createSlimCameraEffectClass (effectName, extra)
{
    function SlimCameraEffect (camera)
    {
        this.camera = camera;
        this.isRunning = false;
        this.duration = 0;
        this.progress = 0;

        if (extra && extra.hasComplete)
        {
            this.isComplete = false;
        }
    }

    SlimCameraEffect.prototype.start = function ()
    {
        unsupportedSlimCameraEffect(effectName);
    };

    SlimCameraEffect.prototype.update = function ()
    {
    };

    SlimCameraEffect.prototype.reset = function ()
    {
        this.isRunning = false;

        if (extra && extra.hasComplete)
        {
            this.isComplete = false;
        }
    };

    SlimCameraEffect.prototype.destroy = function ()
    {
        this.reset();
        this.camera = null;
    };

    if (extra && extra.hasPostRender)
    {
        SlimCameraEffect.prototype.postRenderCanvas = function ()
        {
            return false;
        };

        SlimCameraEffect.prototype.postRenderWebGL = function ()
        {
            return false;
        };
    }

    if (extra && extra.hasPreRender)
    {
        SlimCameraEffect.prototype.preRender = function ()
        {
        };
    }

    return SlimCameraEffect;
}

module.exports = {
    Fade: createSlimCameraEffectClass('Fade', { hasComplete: true, hasPostRender: true }),
    Flash: createSlimCameraEffectClass('Flash', { hasPostRender: true }),
    Pan: createSlimCameraEffectClass('Pan'),
    Shake: createSlimCameraEffectClass('Shake', { hasPreRender: true }),
    RotateTo: createSlimCameraEffectClass('RotateTo'),
    Zoom: createSlimCameraEffectClass('Zoom')
};
