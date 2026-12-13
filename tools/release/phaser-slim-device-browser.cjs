/**
 * Slim Device.Browser probe for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Replaces stock Phaser 3.90 `device/Browser.js` (~4.1 kB source / ~1.2 kB min). Ashtide
 * targets ES2022 browsers only (`vite.config.ts` `build.target: 'es2022'`). Keeps the exact
 * 15-key object shape with modern browser detection (`edge`, `opera`, `chrome`/`chromeVersion`,
 * `firefox`/`firefoxVersion`, `mobileSafari`, `safari`/`safariVersion`, `es2019: true`) while
 * eliminating legacy MSIE/Trident/Silk regexes and deprecated `RegExp.$1` usage at cold boot.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var OS = require('phaser/src/device/OS.js');

var Browser = {
    chrome: false,
    chromeVersion: 0,
    edge: false,
    firefox: false,
    firefoxVersion: 0,
    ie: false,
    ieVersion: 0,
    mobileSafari: false,
    opera: false,
    safari: false,
    safariVersion: 0,
    silk: false,
    trident: false,
    tridentVersion: 0,
    es2019: true
};

function init ()
{
    if (typeof navigator === 'undefined')
    {
        return Browser;
    }

    var ua = navigator.userAgent || '';
    var match;

    if (/Edg\/\d+/.test(ua))
    {
        Browser.edge = true;
    }
    else if (/OPR/.test(ua))
    {
        Browser.opera = true;
    }
    else if ((match = /Chrome\/(\d+)/.exec(ua)))
    {
        Browser.chrome = true;
        Browser.chromeVersion = parseInt(match[1], 10);
    }
    else if ((match = /Firefox\D+(\d+)/.exec(ua)))
    {
        Browser.firefox = true;
        Browser.firefoxVersion = parseInt(match[1], 10);
    }
    else if (/AppleWebKit\/(?!.*CriOS)/.test(ua) && OS.iOS)
    {
        Browser.mobileSafari = true;
    }
    else if ((match = /Version\/(\d+\.\d+(?:\.\d+)?) Safari/.exec(ua)))
    {
        Browser.safari = true;
        Browser.safariVersion = parseInt(match[1], 10);
    }

    return Browser;
}

module.exports = init();
