/**
 * Slim Device.Input probe for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves exact 4-property object shape (`gamepads`, `mspointer`, `touch`, `wheelEvent`),
 * Web Worker `importScripts` early-return, `ontouchstart` / `maxTouchPoints >= 1`,
 * `msPointerEnabled` / `pointerEnabled`, `getGamepads`, and `'wheel'` / `'mousewheel'` /
 * `'DOMMouseScroll'` priority with `Browser.ie` & `Browser.firefox` while eliminating the
 * redundant `init()` closure and guarding `window`, `navigator`, and `document` independently.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Browser = require('phaser/src/device/Browser.js');

var live = typeof importScripts !== 'function';
var w = live && typeof window !== 'undefined' ? window : null;
var n = live && typeof navigator !== 'undefined' ? navigator : null;
var d = live && typeof document !== 'undefined' ? document?.documentElement : null;

module.exports = {
    gamepads: Boolean(n?.getGamepads),
    mspointer: Boolean(n && (n.msPointerEnabled || n.pointerEnabled)),
    touch: Boolean((d && 'ontouchstart' in d) || n?.maxTouchPoints >= 1),
    wheelEvent: !w ? null
        : ('onwheel' in w || (Browser.ie && 'WheelEvent' in w)) ? 'wheel'
        : ('onmousewheel' in w) ? 'mousewheel'
        : (Browser.firefox && 'MouseScrollEvent' in w) ? 'DOMMouseScroll'
        : null
};
