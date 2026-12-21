/**
 * Slim Device barrel for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves the exact 8-property `Phaser.Device` shape (`os`, `browser`, `features`, `input`,
 * `audio`, `video`, `fullscreen`, `canvasFeatures`) while inlining the 4 pure-data slim stubs
 * (`audio`, `video`, `fullscreen`, `canvasFeatures`) directly to eliminate 4 CJS module wrappers
 * from `phaser-engine`. Live runtime probes (`OS`, `Browser`, `Features`, `Input`) continue to
 * resolve through `phaser/src/device/*`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var isBrowser = typeof importScripts !== 'function' && typeof document !== 'undefined';

module.exports = {
    os: require('phaser/src/device/OS.js'),
    browser: require('phaser/src/device/Browser.js'),
    features: require('phaser/src/device/Features.js'),
    input: require('phaser/src/device/Input.js'),
    audio: {
        flac: false,
        aac: false,
        audioData: false,
        dolby: false,
        m4a: false,
        mp3: false,
        ogg: false,
        opus: false,
        wav: false,
        webAudio: false,
        webm: false
    },
    video: {
        h264: false,
        hls: false,
        mp4: false,
        m4v: false,
        ogg: false,
        vp9: false,
        webm: false,
        hasRequestVideoFrame: false,
        getVideoURL: function (_urls)
        {
            return null;
        }
    },
    fullscreen: {
        available: false,
        active: false,
        cancel: '',
        keyboard: false,
        request: ''
    },
    canvasFeatures: {
        supportInverseAlpha: isBrowser,
        supportNewBlendModes: isBrowser
    }
};
