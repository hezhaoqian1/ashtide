import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const parsedPort = Number(process.env.PORT ?? 16782);
const port =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : 16782;

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const phaserSlimEntry = resolve(rootDir, 'src/phaser-slim.ts');

const phaserFeatureDefines: Record<string, string> = {
  'typeof CANVAS_RENDERER': JSON.stringify(true),
  'typeof WEBGL_RENDERER': JSON.stringify(true),
  'typeof WEBGL_DEBUG': JSON.stringify(false),
  'typeof EXPERIMENTAL': JSON.stringify(false),
  'typeof PLUGIN_3D': JSON.stringify(false),
  'typeof PLUGIN_CAMERA3D': JSON.stringify(false),
  'typeof PLUGIN_FBINSTANT': JSON.stringify(false),
  'typeof FEATURE_SOUND': JSON.stringify(false),
};

export default defineConfig(({ mode }) => {
  const isVitest = Boolean(process.env.VITEST) || mode === 'test';

  return {
    ...(isVitest
      ? {}
      : {
          define: phaserFeatureDefines,
          resolve: {
            alias: [
              {
                find: /^phaser$/,
                replacement: phaserSlimEntry,
              },
            ],
          },
          optimizeDeps: {
            rolldownOptions: {
              transform: {
                define: phaserFeatureDefines,
              },
            },
          },
        }),
    build: {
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
    },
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
