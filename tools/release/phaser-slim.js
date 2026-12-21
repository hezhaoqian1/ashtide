/**
 * Custom build-time slim entrypoint for Phaser 3.90 tailored to Ashtide's exact runtime API surface.
 *
 * Preserves:
 * - Both WebGL and Canvas2D renderers (Phaser.AUTO / WEBGL / CANVAS fallback)
 * - Graphics (including Graphics.generateTexture), Image, Text + their GameObjectFactories
 * - Scene, Scale (FIT / NO_CENTER / RESIZE), Cameras.Scene2D, Textures (incl. createCanvas/remove)
 * - Input (MultiTouch Pointer, Mouse, Touch, Keyboard KeyCodes/Key/KeyboardPlugin)
 * - Core.Events, Scenes.Events, Input.Events, Scale.Events
 *
 * Excludes unused heavy subsystems (zero runtime usage across src/):
 * - Arcade & Matter Physics, Tilemaps, Loader, Tweens, Sound, Particles, Lights,
 *   Gamepad, Actions, Curves, Create, FX namespace, Time/Clock, DataManagerPlugin,
 *   Sprite, Layer, Container, BitmapText, DOMElement, Mesh, NineSlice, Rope, Shader, Shapes, Video, Zone.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock full Phaser 3.90 without editing src/.
 */

import CONST from 'phaser/src/const.js';
import Extend from 'phaser/src/utils/object/Extend.js';

// Core managers & lifecycle
import Game from 'phaser/src/core/Game.js';
import CoreEvents from 'phaser/src/core/events/index.js';
import Scene from 'phaser/src/scene/Scene.js';
import SceneEvents from 'phaser/src/scene/events/index.js';

// Core scene plugins (importing registers each into PluginCache)
import EventEmitter from 'phaser/src/events/EventEmitter.js';
import Camera from 'phaser/src/cameras/2d/Camera.js';
import BaseCamera from 'phaser/src/cameras/2d/BaseCamera.js';
import CameraManager from 'phaser/src/cameras/2d/CameraManager.js';
import CameraEvents from 'phaser/src/cameras/2d/events/index.js';
import GameObjectFactory from 'phaser/src/gameobjects/GameObjectFactory.js';
import GameObjectCreator from 'phaser/src/gameobjects/GameObjectCreator.js';
import DisplayList from 'phaser/src/gameobjects/DisplayList.js';
import UpdateList from 'phaser/src/gameobjects/UpdateList.js';
import ScenePlugin from 'phaser/src/scene/ScenePlugin.js';

// Default scene plugins actually used by Ashtide (Input + Keyboard; Gamepad/Loader/Tweens/Clock/Lights/Physics omitted)
import InputEvents from 'phaser/src/input/events/index.js';
import InputManager from 'phaser/src/input/InputManager.js';
import InputPlugin from 'phaser/src/input/InputPlugin.js';
import Pointer from 'phaser/src/input/Pointer.js';
import Key from 'phaser/src/input/keyboard/keys/Key.js';
import KeyCodes from 'phaser/src/input/keyboard/keys/KeyCodes.js';
import KeyboardPlugin from 'phaser/src/input/keyboard/KeyboardPlugin.js';

// GameObjects & inlined factories actually used by Ashtide (Graphics, Image, Text)
import Graphics from 'phaser/src/gameobjects/graphics/Graphics.js';
import Image from 'phaser/src/gameobjects/image/Image.js';
import Text from 'phaser/src/gameobjects/text/Text.js';

// Scale & Textures barrels (BlendModes & ScaleModes are exposed directly via CONST)
import Scale from 'phaser/src/scale/index.js';
import Textures from 'phaser/src/textures/index.js';

// Inline the 3 one-line stock GameObjectFactory registrations (exact stock arities: 1, 4, 4)
const registerFactory = (type, Ctor, singleArg) =>
  GameObjectFactory.register(
    type,
    singleArg
      ? function (config) {
          return this.displayList.add(new Ctor(this.scene, config));
        }
      : function (x, y, a, b) {
          return this.displayList.add(new Ctor(this.scene, x, y, a, b));
        },
  );
registerFactory('graphics', Graphics, 1);
registerFactory('image', Image);
registerFactory('text', Text);

// Reference side-effect plugin imports so strict tree-shaking retains their registrations
void [ScenePlugin, KeyboardPlugin];

const Phaser = Extend(
  false,
  {
    Cameras: {
      Scene2D: {
        BaseCamera,
        Camera,
        CameraManager,
        Events: CameraEvents,
      },
    },
    Core: {
      Events: CoreEvents,
    },
    Events: {
      EventEmitter,
    },
    Game,
    GameObjects: {
      DisplayList,
      GameObjectCreator,
      GameObjectFactory,
      Graphics,
      Image,
      Text,
      UpdateList,
    },
    Input: {
      Events: InputEvents,
      InputManager,
      InputPlugin,
      Keyboard: {
        Key,
        KeyCodes,
      },
      Pointer,
    },
    Scale,
    Scene,
    Scenes: {
      Events: SceneEvents,
    },
    Textures,
  },
  CONST,
);

export default Phaser;
