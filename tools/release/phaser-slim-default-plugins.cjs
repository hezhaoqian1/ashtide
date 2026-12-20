/**
 * Slim Plugins.DefaultPlugins for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Exports exact stock `{ Global, CoreScene, DefaultScene }` mutable arrays matching
 * `plugins/DefaultPlugins.js` (with `PLUGIN_CAMERA3D` and `PLUGIN_FBINSTANT` disabled)
 * in compact space-delimited form.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

module.exports = {
    Global: 'game anims cache plugins registry scale sound textures renderer'.split(' '),
    CoreScene: 'EventEmitter CameraManager GameObjectCreator GameObjectFactory ScenePlugin DisplayList UpdateList'.split(' '),
    DefaultScene: 'Clock DataManagerPlugin InputPlugin Loader TweenManager LightsPlugin'.split(' ')
};
