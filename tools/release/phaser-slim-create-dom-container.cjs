/**
 * Slim DOM.CreateDOMContainer stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide renders UI on Canvas/Phaser and never enables `dom.createContainer`. Returns `undefined`
 * identically to stock Phaser when disabled, and fails loudly if unexpectedly enabled.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function CreateDOMContainer (game)
{
    var config = game && game.config;

    if (!config || !config.parent || !config.domCreateContainer)
    {
        return;
    }

    throw new Error(
        '[Ashtide Phaser Slim] DOM.CreateDOMContainer is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser DOM containers.'
    );
};
