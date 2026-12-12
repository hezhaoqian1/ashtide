/**
 * Fail-loudly KeyCombo stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * `input/keyboard/KeyboardPlugin.js` statically imports `KeyCombo.js` for `createCombo()`,
 * pulling in `KeyCombo.js`, `ProcessKeyCombo.js`, `AdvanceKeyCombo.js`, and `ResetKeyCombo.js`.
 * Ashtide binds direct keyboard keys (`KeyCodes` / `addKey`) and never uses `KeyCombo`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = function KeyCombo ()
{
    throw new Error(
        'Input.Keyboard.KeyCombo is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable Phaser KeyCombo.'
    );
};
