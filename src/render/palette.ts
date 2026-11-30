import type { EnemyArchetype } from './contracts';

export interface EnemyPaletteEntry {
  readonly core: string;
  readonly shell: string;
  readonly rim: string;
  readonly accent: string;
  readonly shield: string;
}

export const PALETTE = {
  road: {
    void: '#181A1D',
    shoulder: '#1E2126',
    asphalt: '#25282D',
    crack: '#2E3238',
    curb: '#3D424A',
    marking: '#6C6658',
  },
  turret: {
    recess: '#2B3038',
    base: '#4A525D',
    steel: '#7E8896',
    trim: '#D9CBB5',
    sight: '#F4EFE6',
  },
  heat: {
    cool: '#6FA8DC',
    warm: '#E89B3C',
    hot: '#F25C2A',
    overheat: '#FF3B1F',
  },
  enemies: {
    crawler: {
      core: '#34383F',
      shell: '#52565E',
      rim: '#A9AEB5',
      accent: '#D4B46A',
      shield: '#7AA6B8',
    },
    rusher: {
      core: '#2D3138',
      shell: '#464B54',
      rim: '#D8DCE2',
      accent: '#E87A3E',
      shield: '#7AA6B8',
    },
    armored: {
      core: '#262A31',
      shell: '#393E47',
      rim: '#8B95A3',
      accent: '#8B95A3',
      shield: '#7AA6B8',
    },
    splitter: {
      core: '#36313A',
      shell: '#5A545E',
      rim: '#A9AEB5',
      accent: '#E09F5A',
      shield: '#7AA6B8',
    },
    spitter: {
      core: '#2C322F',
      shell: '#4A524E',
      rim: '#8B95A3',
      accent: '#C7D67C',
      shield: '#7AA6B8',
    },
    boss: {
      core: '#1C1F24',
      shell: '#2A2D34',
      rim: '#E6E8EC',
      accent: '#FF6B2B',
      shield: '#7AA6B8',
    },
  } satisfies Record<EnemyArchetype, EnemyPaletteEntry>,
  projectile: {
    core: '#FFF7E6',
    ember: '#F2A649',
    overPen: '#D8F3FF',
  },
  feedback: {
    hitFlash: '#FFFDF7',
    nonFlashSoftCue: '#E6E8EC',
    nonFlashHardCue: '#9FD4E8',
    ashRingOuter: '#D9CBB5',
    ashRingInner: '#6C6658',
    shellShardFill: '#8D8980',
    shellShardRim: '#D9CBB5',
  },
  damageNumber: {
    normal: '#F7F2E8',
    armored: '#9FB0C2',
    armoredTick: '#7AA6B8',
    crit: '#FFF5C0',
    critGold: '#FFE066',
    critAccent: '#FF6B2B',
    critPlateBg: '#120D0A',
    critStroke: '#260A02',
    stroke: '#0E1116',
    critShadow: '#1A1008',
  },
  hud: {
    panelBg: 'rgba(16, 18, 22, 0.90)',
    panelBorder: '#6A7380',
    textPrimary: '#F4EFE6',
    textMuted: '#9FB0C2',
    hpFill: '#D9CBB5',
    hpLow: '#F25C2A',
    shieldFill: '#7AA6B8',
  },
} as const;

export type Palette = typeof PALETTE;
