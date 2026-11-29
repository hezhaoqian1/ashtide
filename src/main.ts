import Phaser from 'phaser';
import { AshtideScene } from './game/AshtideScene.ts';
import { WORLD_HEIGHT, WORLD_WIDTH } from './sim/index.ts';

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'app',
  width: WORLD_WIDTH,
  height: WORLD_HEIGHT,
  backgroundColor: '#14161a',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [AshtideScene],
};

new Phaser.Game(config);
