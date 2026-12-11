/**
 * Slim Device.Audio capability stub for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Ashtide synthesizes all game audio via its standalone WebAudio engine (`src/audio/`)
 * with Phaser `FEATURE_SOUND=false`. Replacing stock `device/Audio.js` removes dead
 * audio codec probes and avoids creating a temporary `<audio>` element + 9 synchronous
 * `canPlayType()` probes on boot.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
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
};
