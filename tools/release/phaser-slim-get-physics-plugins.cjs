/**
 * Slim Scenes.GetPhysicsPlugins stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide runs deterministic simulation without Phaser Arcade/Matter physics.
 * Matches stock Phaser 3.90 `scene/GetPhysicsPlugins.js` verbatim when no physics systems are
 * configured: returns `undefined` when both `defaultPhysicsSystem` and `settings.physics` are
 * falsy, returns `[]` when `settings.physics` is an empty object `{}` (the default produced by
 * `Settings.create()`), and fails loudly if any physics system is configured.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function GetPhysicsPlugins (sys)
{
    var defaultSystem = sys && sys.game && sys.game.config && sys.game.config.defaultPhysicsSystem;
    var sceneSystems = sys && sys.settings && sys.settings.physics;

    if (!defaultSystem)
    {
        if (!sceneSystems)
        {
            return;
        }

        var hasScenePhysics = false;
        for (var key in sceneSystems)
        {
            hasScenePhysics = true;
            break;
        }

        if (!hasScenePhysics)
        {
            return [];
        }
    }

    throw new Error(
        '[Ashtide Phaser Slim] Scenes.GetPhysicsPlugins is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser physics plugins.'
    );
};
