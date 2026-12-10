import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const parsedPort = Number(process.env.PORT ?? 16782);
const port =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : 16782;

const rootDir = fileURLToPath(new URL('.', import.meta.url));

export const PHASER_FEATURE_DEFINES: Readonly<Record<string, string>> = Object.freeze({
  'typeof CANVAS_RENDERER': JSON.stringify(true),
  'typeof WEBGL_RENDERER': JSON.stringify(true),
  'typeof WEBGL_DEBUG': JSON.stringify(false),
  'typeof EXPERIMENTAL': JSON.stringify(false),
  'typeof PLUGIN_3D': JSON.stringify(false),
  'typeof PLUGIN_CAMERA3D': JSON.stringify(false),
  'typeof PLUGIN_FBINSTANT': JSON.stringify(false),
  'typeof FEATURE_SOUND': JSON.stringify(false),
});

export interface PhaserSlimViteOptions {
  readonly define: Record<string, string>;
  readonly resolve: {
    readonly alias: Array<{
      readonly find: RegExp;
      readonly replacement: string;
    }>;
  };
  readonly optimizeDeps: {
    readonly rolldownOptions: {
      readonly transform: {
        readonly define: Record<string, string>;
      };
    };
  };
}

export function createPhaserSlimViteOptions(projectRoot: string = rootDir): PhaserSlimViteOptions {
  return {
    define: { ...PHASER_FEATURE_DEFINES },
    resolve: {
      alias: [
        {
          find: /^phaser$/,
          replacement: resolve(projectRoot, 'src/phaser-slim.ts'),
        },
      ],
    },
    optimizeDeps: {
      rolldownOptions: {
        transform: {
          define: { ...PHASER_FEATURE_DEFINES },
        },
      },
    },
  };
}

export interface PhaserSlimBuildOptions {
  readonly rolldownOptions: {
    readonly output: {
      readonly codeSplitting: {
        readonly groups: Array<{
          readonly name: string;
          readonly test: RegExp;
          readonly priority: number;
        }>;
      };
    };
  };
}

export function createPhaserSlimBuildOptions(): PhaserSlimBuildOptions {
  return {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'phaser',
              test: /[\\/]node_modules[\\/](?:phaser|eventemitter3)[\\/]|[\\/]src[\\/]phaser-slim\.ts$/,
              priority: 30,
            },
            {
              name: 'sim-data',
              test: /[\\/]src[\\/](?:sim|data)[\\/]/,
              priority: 20,
            },
            {
              name: 'render-audio',
              test: /[\\/]src[\\/](?:render|audio|meta)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const isVitest = Boolean(process.env.VITEST) || mode === 'test';

  return {
    ...(isVitest ? {} : createPhaserSlimViteOptions(rootDir)),
    build: createPhaserSlimBuildOptions(),
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
    },
    preview: {
      host: '127.0.0.1',
      port,
      strictPort: true,
    },
  };
});
