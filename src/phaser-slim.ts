/**
 * Slim Phaser 3.90 runtime entry mapped via Vite `resolve.alias` (`/^phaser$/`).
 *
 * Keeps only the core systems, plugins, and GameObject factories required by Ashtide
 * (WebGL + Canvas renderers, Scale, Cameras.Scene2D, Input + Keyboard, Textures,
 * and Graphics / Image / Text GameObjects), omitting unused subsystems such as
 * Physics (Arcade/Matter), Tilemaps, Tweens, Sound, Loader FileTypes, Gamepad,
 * Curves, Actions, Time, and unused GameObjects.
 */

import CONST from 'phaser/src/const.js';
import Extend from 'phaser/src/utils/object/Extend.js';
import Class from 'phaser/src/utils/Class.js';
import GetFastValue from 'phaser/src/utils/object/GetFastValue.js';
import GetValue from 'phaser/src/utils/object/GetValue.js';
import ArrayRemove from 'phaser/src/utils/array/Remove.js';

import BlendModes from 'phaser/src/renderer/BlendModes.js';
import ScaleModes from 'phaser/src/renderer/ScaleModes.js';

// Core Game & Scene lifecycle
import Core from 'phaser/src/core/index.js';
import Game from 'phaser/src/core/Game.js';
import Scene from 'phaser/src/scene/Scene.js';
import Scenes from 'phaser/src/scene/index.js';

// Core Scene Plugins (register into PluginCache via side-effect imports)
import Events from 'phaser/src/events/index.js';
import CamerasScene2D from 'phaser/src/cameras/2d/index.js';
import DisplayList from 'phaser/src/gameobjects/DisplayList.js';
import UpdateList from 'phaser/src/gameobjects/UpdateList.js';
import GameObjectFactory from 'phaser/src/gameobjects/GameObjectFactory.js';
import GameObjectCreator from 'phaser/src/gameobjects/GameObjectCreator.js';
import Plugins from 'phaser/src/plugins/index.js';

// Scale & Textures
import Scale from 'phaser/src/scale/index.js';
import Textures from 'phaser/src/textures/index.js';

// Input (Mouse + Touch + Keyboard; Gamepad omitted)
import InputConst from 'phaser/src/input/const.js';
import InputEvents from 'phaser/src/input/events/index.js';
import InputManager from 'phaser/src/input/InputManager.js';
import InputPlugin from 'phaser/src/input/InputPlugin.js';
import InputPluginCache from 'phaser/src/input/InputPluginCache.js';
import Keyboard from 'phaser/src/input/keyboard/index.js';
import Mouse from 'phaser/src/input/mouse/index.js';
import Pointer from 'phaser/src/input/Pointer.js';
import Touch from 'phaser/src/input/touch/index.js';

// GameObjects actually created at runtime (Graphics, Image, Text) + their Factories
import GameObject from 'phaser/src/gameobjects/GameObject.js';
import Graphics from 'phaser/src/gameobjects/graphics/Graphics.js';
import Image from 'phaser/src/gameobjects/image/Image.js';
import Text from 'phaser/src/gameobjects/text/Text.js';
import 'phaser/src/gameobjects/graphics/GraphicsFactory.js';
import 'phaser/src/gameobjects/image/ImageFactory.js';
import 'phaser/src/gameobjects/text/TextFactory.js';

// Zero-overhead re-exports of Display / Math / Geom helpers already bundled by core systems
import CanvasPool from 'phaser/src/display/canvas/CanvasPool.js';
import Color from 'phaser/src/display/color/Color.js';
import Masks from 'phaser/src/display/mask/index.js';
import Clamp from 'phaser/src/math/Clamp.js';
import DegToRad from 'phaser/src/math/DegToRad.js';
import RadToDeg from 'phaser/src/math/RadToDeg.js';
import Vector2 from 'phaser/src/math/Vector2.js';
import Ellipse from 'phaser/src/geom/ellipse/Ellipse.js';
import Rectangle from 'phaser/src/geom/rectangle/Rectangle.js';

const Input = {
  ...InputConst,
  Events: InputEvents,
  InputManager,
  InputPlugin,
  InputPluginCache,
  Keyboard,
  Mouse,
  Pointer,
  Touch,
};

const PhaserSlim = {
  ...CONST,
  BlendModes,
  Cameras: {
    Scene2D: CamerasScene2D,
  },
  Class,
  Core,
  Display: {
    Canvas: {
      CanvasPool,
    },
    Color,
    Masks,
  },
  Events,
  Game,
  GameObjects: {
    DisplayList,
    GameObject,
    GameObjectCreator,
    GameObjectFactory,
    Graphics,
    Image,
    Text,
    UpdateList,
  },
  Geom: {
    Ellipse,
    Rectangle,
  },
  Input,
  Math: {
    Clamp,
    DegToRad,
    RadToDeg,
    Vector2,
  },
  Plugins,
  Scale,
  ScaleModes,
  Scene,
  Scenes,
  Textures,
  Utils: {
    Array: {
      Remove: ArrayRemove,
    },
    Object: {
      Extend,
      GetFastValue,
      GetValue,
    },
  },
};

export default PhaserSlim;
