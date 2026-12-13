/**
 * Slim Device.OS probe for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Replaces stock Phaser 3.90 `device/OS.js` (~5.4 kB source / ~1.7 kB min), keeping exact
 * exported 20-key shape and accurate modern platform detection (`desktop`, `windows`, `macOS`,
 * `linux`, `chromeOS`, `android`, `iOS`, `iOSVersion`, `iPad`, `iPhone`, `webApp`, `cordova`,
 * `pixelRatio`) while dropping legacy Kindle/Silk/Windows Phone/IEMobile/Crosswalk/Ejecta/
 * NodeWebkit/Electron regexes and deprecated `RegExp.$1` usage at cold boot.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var OS = {
    android: false,
    chromeOS: false,
    cordova: false,
    crosswalk: false,
    desktop: false,
    ejecta: false,
    electron: false,
    iOS: false,
    iOSVersion: 0,
    iPad: false,
    iPhone: false,
    kindle: false,
    linux: false,
    macOS: false,
    node: false,
    nodeWebkit: false,
    pixelRatio: 1,
    webApp: false,
    windows: false,
    windowsPhone: false
};

function init ()
{
    if (typeof importScripts === 'function')
    {
        return OS;
    }

    if (typeof process !== 'undefined' && process.versions && process.versions.node)
    {
        OS.node = true;
        OS.electron = !!process.versions.electron;
    }

    if (typeof navigator === 'undefined')
    {
        return OS;
    }

    var ua = navigator.userAgent || '';
    var appVer = navigator.appVersion || ua;
    var match;

    if (/Windows/.test(ua))
    {
        OS.windows = true;
    }
    else if (/Mac OS/.test(ua) && !/like Mac OS/.test(ua))
    {
        if (navigator.maxTouchPoints && navigator.maxTouchPoints > 2)
        {
            OS.iOS = true;
            OS.iPad = true;

            match = /Version\/(\d+)/.exec(appVer);

            if (match)
            {
                OS.iOSVersion = parseInt(match[1], 10);
            }
        }
        else
        {
            OS.macOS = true;
        }
    }
    else if (/Android/.test(ua))
    {
        OS.android = true;
    }
    else if (/Linux/.test(ua))
    {
        OS.linux = true;
    }
    else if (/iP[ao]d|iPhone/i.test(ua))
    {
        OS.iOS = true;
        OS.iPhone = /iPhone/i.test(ua);
        OS.iPad = /iPad/i.test(ua);

        match = /OS (\d+)/.exec(appVer);

        if (match)
        {
            OS.iOSVersion = parseInt(match[1], 10);
        }
    }
    else if (/CrOS/.test(ua))
    {
        OS.chromeOS = true;
    }

    if (OS.windows || OS.macOS || OS.linux || OS.chromeOS)
    {
        OS.desktop = true;
    }

    if (navigator.standalone)
    {
        OS.webApp = true;
    }

    if (typeof window !== 'undefined')
    {
        if (window.cordova !== undefined)
        {
            OS.cordova = true;
        }

        OS.pixelRatio = window.devicePixelRatio || 1;
    }

    return OS;
}

module.exports = init();
