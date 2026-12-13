/**
 * Slim GameObjects.Components.ToJSON for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide never serializes Phaser GameObjects via `gameObject.toJSON()`.
 * Fails loudly if invoked in slim mode.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function ToJSON ()
{
    throw new Error(
        '[Ashtide Phaser Slim] GameObjects.Components.ToJSON is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable GameObject.toJSON() serialization.'
    );
};
