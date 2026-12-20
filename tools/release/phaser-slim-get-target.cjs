/**
 * Slim DOM.GetTarget helper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 element lookup semantics (non-empty string via
 * `document.getElementById(element)`, DOM Element via `element.nodeType === 1`, otherwise
 * fallback to `document.body`) while safely returning `undefined` when `document` is absent.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var GetTarget = (element) =>
{
    var doc = typeof document !== 'undefined' ? document : null;

    return (element && (typeof element === 'string' ? doc?.getElementById(element) : element.nodeType === 1 && element)) || doc?.body;
};

module.exports = GetTarget;
