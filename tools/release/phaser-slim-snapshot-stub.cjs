/**
 * Fail-loudly Renderer Snapshot stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Both `WebGLRenderer.js` and `CanvasRenderer.js` statically import `WebGLSnapshot.js` /
 * `CanvasSnapshot.js`, only invoking them inside `postRender()` when `snapshotState.callback`
 * is explicitly set. Ashtide never uses `renderer.snapshot*()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function RendererSnapshot ()
{
    throw new Error(
        'Renderer.Snapshot is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser renderer snapshots.'
    );
};
