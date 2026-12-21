/**
 * No-op DebugHeader stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Suppresses the console banner formatting helper and drops the sole remaining
 * internal reference to `game.device.audio` in slim builds.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function DebugHeader (_game)
{
    // Intentional no-op in ASHTIDE_PHASER_MODE=slim.
};
