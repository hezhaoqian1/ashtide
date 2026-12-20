import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_WEBGL_PROGRAM_WRAPPER,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface MockShaderHandle {
  readonly kind: 'shader';
  readonly id: number;
  readonly type: number;
  source: string | null;
  compiled: boolean;
  deleteFlagged: boolean;
}

interface MockProgramHandle {
  readonly kind: 'program';
  readonly id: number;
  linked: boolean;
  readonly attached: Set<MockShaderHandle>;
  deleted: boolean;
}

interface MockWebGLProgramWrapperInstance {
  webGLProgram: MockProgramHandle | null;
  gl: MockWebGLContext | null;
  vertexSource: string;
  fragmentSource: string;
  createResource(): void;
  destroy(): void;
}

interface MockWebGLProgramWrapperCtor {
  new (
    gl: MockWebGLContext | null,
    vertexSource: string,
    fragmentSource: string,
  ): MockWebGLProgramWrapperInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: {
    constructor: unknown;
    createResource: () => void;
    destroy: () => void;
  };
}

type GlMethodName =
  | 'isContextLost'
  | 'createProgram'
  | 'createShader'
  | 'shaderSource'
  | 'compileShader'
  | 'getShaderParameter'
  | 'getShaderInfoLog'
  | 'attachShader'
  | 'detachShader'
  | 'linkProgram'
  | 'getProgramParameter'
  | 'getProgramInfoLog'
  | 'useProgram'
  | 'deleteShader'
  | 'deleteProgram'
  | 'isProgram';

interface MockGlOptions {
  contextLost?: boolean;
  vertexCompileOk?: boolean;
  fragmentCompileOk?: boolean;
  linkOk?: boolean;
  vertexInfoLog?: string;
  fragmentInfoLog?: string;
  programInfoLog?: string;
  omitDetachShader?: boolean;
  omitIsProgram?: boolean;
  returnNullProgram?: boolean;
  returnNullShaderOnCall?: number;
  hooks?: Partial<Record<GlMethodName, (callCount: number, args: readonly unknown[]) => void>>;
}

interface MockWebGLContext {
  readonly VERTEX_SHADER: number;
  readonly FRAGMENT_SHADER: number;
  readonly COMPILE_STATUS: number;
  readonly LINK_STATUS: number;
  isContextLost(): boolean;
  createProgram(): MockProgramHandle | null;
  createShader(type: number): MockShaderHandle | null;
  shaderSource(shader: MockShaderHandle | null, source: string): void;
  compileShader(shader: MockShaderHandle | null): void;
  getShaderParameter(shader: MockShaderHandle | null, pname: number): boolean | null;
  getShaderInfoLog(shader: MockShaderHandle | null): string | null;
  attachShader(program: MockProgramHandle | null, shader: MockShaderHandle | null): void;
  detachShader?: (program: MockProgramHandle | null, shader: MockShaderHandle | null) => void;
  linkProgram(program: MockProgramHandle | null): void;
  getProgramParameter(program: MockProgramHandle | null, pname: number): boolean | null;
  getProgramInfoLog(program: MockProgramHandle | null): string | null;
  useProgram(program: MockProgramHandle | null): void;
  deleteShader(shader: MockShaderHandle | null): void;
  deleteProgram(program: MockProgramHandle | null): void;
  isProgram?: (program: MockProgramHandle | null) => boolean;
}

interface MockGlHarness {
  readonly gl: MockWebGLContext;
  contextLost: boolean;
  readonly calls: string[];
  readonly methodCounts: Record<GlMethodName, number>;
  readonly createdPrograms: MockProgramHandle[];
  readonly createdShaders: MockShaderHandle[];
  readonly deletedPrograms: MockProgramHandle[];
  readonly deletedShaders: MockShaderHandle[];
  readonly detachedPairs: Array<{ program: MockProgramHandle; shader: MockShaderHandle }>;
  readonly usedPrograms: Array<MockProgramHandle | null>;
  /** Programs created and not yet deleted. */
  livePrograms(): number;
  /**
   * Shaders still alive in driver memory per WebGL / OpenGL ES 2.0 refcount rules:
   * a shader remains live until BOTH `deleteShader(s)` has been called AND it is no
   * longer attached to any live program.
   */
  liveShaders(): number;
  /** Total shader attachments across all currently live programs. */
  attachedShaders(): number;
  /** Simulates WebGL context loss invalidating all prior handles (browser wipes GL object table). */
  simulateContextLoss(): void;
  /** Simulates WebGL context restoration ready for `createResource()`. */
  simulateContextRestore(): void;
}

function loadCjsModule(absPath: string, cache = new Map<string, unknown>()): unknown {
  const candidates = [absPath, `${absPath}.js`, `${absPath}.cjs`, join(absPath, 'index.js')];
  const resolvedPath = candidates.find((p) => existsSync(p) && statSync(p).isFile());
  if (!resolvedPath) {
    throw new Error(`Unable to resolve CJS module: ${absPath}`);
  }
  if (cache.has(resolvedPath)) {
    return cache.get(resolvedPath);
  }
  const mod: { exports: unknown } = { exports: {} };
  cache.set(resolvedPath, mod.exports);
  const code = readFileSync(resolvedPath, 'utf8');
  const dir = dirname(resolvedPath);
  const req = (spec: string): unknown => {
    if (spec.startsWith('.')) {
      return loadCjsModule(resolve(dir, spec), cache);
    }
    throw new Error(`Unexpected non-relative require "${spec}" from ${resolvedPath}`);
  };
  const wrapperFn = runInContext(
    `(function(exports, require, module, __filename, __dirname) {\n${code}\n})`,
    createContext({ Error, TypeError, Object, Array, Boolean, Set }),
  ) as (
    exports: unknown,
    require: (spec: string) => unknown,
    module: { exports: unknown },
    filename: string,
    dirname: string,
  ) => void;
  wrapperFn(mod.exports, req, mod, resolvedPath, dir);
  cache.set(resolvedPath, mod.exports);
  return mod.exports;
}

const STOCK_WRAPPER_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js',
);
const StockWebGLProgramWrapper = loadCjsModule(STOCK_WRAPPER_PATH) as MockWebGLProgramWrapperCtor;
const SlimWebGLProgramWrapper = loadCjsModule(
  PHASER_SLIM_WEBGL_PROGRAM_WRAPPER,
) as MockWebGLProgramWrapperCtor;

const VERT_SRC = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';
const FRAG_SRC = 'precision mediump float; void main() { gl_FragColor = vec4(1.0); }';

function createMockGl(options: MockGlOptions = {}): MockGlHarness {
  let nextProgramId = 1;
  let nextShaderId = 1;
  const liveProgramSet = new Set<MockProgramHandle>();
  const allShaders = new Set<MockShaderHandle>();
  const createdPrograms: MockProgramHandle[] = [];
  const createdShaders: MockShaderHandle[] = [];
  const deletedPrograms: MockProgramHandle[] = [];
  const deletedShaders: MockShaderHandle[] = [];
  const detachedPairs: Array<{ program: MockProgramHandle; shader: MockShaderHandle }> = [];
  const usedPrograms: Array<MockProgramHandle | null> = [];
  const calls: string[] = [];
  const methodCounts: Record<GlMethodName, number> = {
    isContextLost: 0,
    createProgram: 0,
    createShader: 0,
    shaderSource: 0,
    compileShader: 0,
    getShaderParameter: 0,
    getShaderInfoLog: 0,
    attachShader: 0,
    detachShader: 0,
    linkProgram: 0,
    getProgramParameter: 0,
    getProgramInfoLog: 0,
    useProgram: 0,
    deleteShader: 0,
    deleteProgram: 0,
    isProgram: 0,
  };

  const state = {
    contextLost: options.contextLost ?? false,
  };

  const assertBoundThis = (receiver: unknown, method: GlMethodName): void => {
    if (receiver !== gl) {
      throw new TypeError(`Illegal invocation of gl.${method} (unbound this)`);
    }
  };

  const track = (receiver: unknown, method: GlMethodName, args: readonly unknown[]): number => {
    assertBoundThis(receiver, method);
    const count = ++methodCounts[method];
    calls.push(method);
    options.hooks?.[method]?.(count, args);
    return count;
  };

  const gl: MockWebGLContext = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,

    isContextLost() {
      track(this, 'isContextLost', []);
      return state.contextLost;
    },

    createProgram() {
      track(this, 'createProgram', []);
      if (state.contextLost || options.returnNullProgram) {
        return null;
      }
      const prog: MockProgramHandle = {
        kind: 'program',
        id: nextProgramId++,
        linked: false,
        attached: new Set<MockShaderHandle>(),
        deleted: false,
      };
      liveProgramSet.add(prog);
      createdPrograms.push(prog);
      return prog;
    },

    createShader(type: number) {
      const count = track(this, 'createShader', [type]);
      if (state.contextLost || options.returnNullShaderOnCall === count) {
        return null;
      }
      const shader: MockShaderHandle = {
        kind: 'shader',
        id: nextShaderId++,
        type,
        source: null,
        compiled: false,
        deleteFlagged: false,
      };
      allShaders.add(shader);
      createdShaders.push(shader);
      return shader;
    },

    shaderSource(shader: MockShaderHandle | null, source: string) {
      track(this, 'shaderSource', [shader, source]);
      if (shader && !state.contextLost) {
        shader.source = source;
      }
    },

    compileShader(shader: MockShaderHandle | null) {
      track(this, 'compileShader', [shader]);
      if (shader && !state.contextLost) {
        shader.compiled = true;
      }
    },

    getShaderParameter(shader: MockShaderHandle | null, pname: number) {
      track(this, 'getShaderParameter', [shader, pname]);
      if (state.contextLost || !shader || pname !== gl.COMPILE_STATUS) {
        return null;
      }
      if (shader.type === gl.VERTEX_SHADER) {
        return options.vertexCompileOk ?? true;
      }
      if (shader.type === gl.FRAGMENT_SHADER) {
        return options.fragmentCompileOk ?? true;
      }
      return false;
    },

    getShaderInfoLog(shader: MockShaderHandle | null) {
      track(this, 'getShaderInfoLog', [shader]);
      if (state.contextLost || !shader) {
        return null;
      }
      if (shader.type === gl.VERTEX_SHADER) {
        return options.vertexInfoLog ?? 'ERROR: 0:1: vertex syntax error';
      }
      return options.fragmentInfoLog ?? 'ERROR: 0:4: fragment precision error';
    },

    attachShader(program: MockProgramHandle | null, shader: MockShaderHandle | null) {
      track(this, 'attachShader', [program, shader]);
      if (!state.contextLost && program && shader && liveProgramSet.has(program)) {
        program.attached.add(shader);
      }
    },

    linkProgram(program: MockProgramHandle | null) {
      track(this, 'linkProgram', [program]);
      if (!state.contextLost && program && liveProgramSet.has(program)) {
        program.linked = options.linkOk ?? true;
      }
    },

    getProgramParameter(program: MockProgramHandle | null, pname: number) {
      track(this, 'getProgramParameter', [program, pname]);
      if (state.contextLost || !program || pname !== gl.LINK_STATUS) {
        return null;
      }
      return program.linked;
    },

    getProgramInfoLog(program: MockProgramHandle | null) {
      track(this, 'getProgramInfoLog', [program]);
      if (state.contextLost || !program) {
        return null;
      }
      return options.programInfoLog ?? 'ERROR: varying mismatch between VS and FS';
    },

    useProgram(program: MockProgramHandle | null) {
      track(this, 'useProgram', [program]);
      if (!state.contextLost) {
        usedPrograms.push(program);
      }
    },

    deleteShader(shader: MockShaderHandle | null) {
      track(this, 'deleteShader', [shader]);
      if (!state.contextLost && shader) {
        shader.deleteFlagged = true;
        deletedShaders.push(shader);
      }
    },

    deleteProgram(program: MockProgramHandle | null) {
      track(this, 'deleteProgram', [program]);
      if (!state.contextLost && program) {
        program.deleted = true;
        program.attached.clear();
        liveProgramSet.delete(program);
        deletedPrograms.push(program);
      }
    },
  };

  if (!options.omitDetachShader) {
    gl.detachShader = function detachShader(
      program: MockProgramHandle | null,
      shader: MockShaderHandle | null,
    ) {
      track(this, 'detachShader', [program, shader]);
      if (!state.contextLost && program && shader) {
        if (!program.attached.has(shader)) {
          throw new Error(`Invalid detachShader on unattached shader #${shader.id}`);
        }
        program.attached.delete(shader);
        detachedPairs.push({ program, shader });
      }
    };
  }

  if (!options.omitIsProgram) {
    gl.isProgram = function isProgram(program: MockProgramHandle | null): boolean {
      track(this, 'isProgram', [program]);
      return !state.contextLost && Boolean(program && liveProgramSet.has(program));
    };
  }

  return {
    gl,
    get contextLost() {
      return state.contextLost;
    },
    set contextLost(value: boolean) {
      state.contextLost = value;
    },
    calls,
    methodCounts,
    createdPrograms,
    createdShaders,
    deletedPrograms,
    deletedShaders,
    detachedPairs,
    usedPrograms,
    livePrograms() {
      return liveProgramSet.size;
    },
    liveShaders() {
      let count = 0;
      for (const sh of allShaders) {
        let stillAttached = false;
        for (const prog of liveProgramSet) {
          if (prog.attached.has(sh)) {
            stillAttached = true;
            break;
          }
        }
        if (!sh.deleteFlagged || stillAttached) {
          count += 1;
        }
      }
      return count;
    },
    attachedShaders() {
      let count = 0;
      for (const prog of liveProgramSet) {
        count += prog.attached.size;
      }
      return count;
    },
    simulateContextLoss() {
      state.contextLost = true;
      liveProgramSet.clear();
      allShaders.clear();
    },
    simulateContextRestore() {
      state.contextLost = false;
    },
  };
}

function captureThrow(fn: () => void): Error {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(Error);
    return err as Error;
  }
  throw new Error('Expected function to throw');
}

describe('phaser-slim-webgl-program-wrapper.cjs (R180-A GPU shader/program leak closure)', () => {
  describe('differential parity against stock Phaser 3.90 WebGLProgramWrapper.js', () => {
    it('matches constructor metadata, prototype shape, own properties, and normal compile/link/useProgram flow', () => {
      expect(typeof SlimWebGLProgramWrapper).toBe('function');
      expect(SlimWebGLProgramWrapper.name).toBe(StockWebGLProgramWrapper.name);
      expect(SlimWebGLProgramWrapper.length).toBe(StockWebGLProgramWrapper.length);
      expect(SlimWebGLProgramWrapper.prototype.constructor).toBe(SlimWebGLProgramWrapper);
      expect(
        Object.getOwnPropertyDescriptor(SlimWebGLProgramWrapper.prototype, 'constructor')
          ?.enumerable,
      ).toBe(
        Object.getOwnPropertyDescriptor(StockWebGLProgramWrapper.prototype, 'constructor')
          ?.enumerable,
      );

      const stockGl = createMockGl();
      const slimGl = createMockGl();
      const stock = new StockWebGLProgramWrapper(stockGl.gl, VERT_SRC, FRAG_SRC);
      const slim = new SlimWebGLProgramWrapper(slimGl.gl, VERT_SRC, FRAG_SRC);

      expect(slim instanceof SlimWebGLProgramWrapper).toBe(true);
      expect(Object.keys(slim)).toEqual(Object.keys(stock));
      expect(slim.gl).toBe(slimGl.gl);
      expect(slim.vertexSource).toBe(stock.vertexSource);
      expect(slim.fragmentSource).toBe(stock.fragmentSource);
      expect(slim.webGLProgram).toBe(slimGl.createdPrograms[0]);
      expect(stock.webGLProgram).toBe(stockGl.createdPrograms[0]);
      expect(slimGl.usedPrograms).toEqual([slim.webGLProgram]);
      expect(stockGl.usedPrograms).toEqual([stock.webGLProgram]);
      expect(slimGl.createdShaders.map((s) => s.source)).toEqual(
        stockGl.createdShaders.map((s) => s.source),
      );
      expect(slimGl.createdShaders.map((s) => s.type)).toEqual(
        stockGl.createdShaders.map((s) => s.type),
      );
    });

    it('matches exact stock Phaser error messages for vertex compile, fragment compile, and link failures', () => {
      const cases: ReadonlyArray<{ readonly label: string; readonly opts: MockGlOptions }> = [
        {
          label: 'vertex compile failure',
          opts: { vertexCompileOk: false, vertexInfoLog: 'VS_ERR: undeclared identifier uBad' },
        },
        {
          label: 'fragment compile failure',
          opts: { fragmentCompileOk: false, fragmentInfoLog: 'FS_ERR: invalid swizzle .xyzwq' },
        },
        {
          label: 'link failure',
          opts: { linkOk: false, programInfoLog: 'LINK_ERR: varying vTint type mismatch' },
        },
      ];

      for (const testCase of cases) {
        const stockErr = captureThrow(
          () => new StockWebGLProgramWrapper(createMockGl(testCase.opts).gl, VERT_SRC, FRAG_SRC),
        );
        const slimGl = createMockGl(testCase.opts);
        const slimErr = captureThrow(
          () => new SlimWebGLProgramWrapper(slimGl.gl, VERT_SRC, FRAG_SRC),
        );
        expect(slimErr.message, testCase.label).toBe(stockErr.message);
        expect(slimGl.livePrograms(), `${testCase.label}: livePrograms`).toBe(0);
        expect(slimGl.liveShaders(), `${testCase.label}: liveShaders`).toBe(0);
      }
    });

    it('matches stock context-lost skip, later context-restore createResource(), and live/lost destroy()', () => {
      // 1. Created while context is lost -> skips creation, then restores cleanly
      const stockLostGl = createMockGl({ contextLost: true });
      const slimLostGl = createMockGl({ contextLost: true });
      const stockDeferred = new StockWebGLProgramWrapper(stockLostGl.gl, VERT_SRC, FRAG_SRC);
      const slimDeferred = new SlimWebGLProgramWrapper(slimLostGl.gl, VERT_SRC, FRAG_SRC);

      expect(slimDeferred.webGLProgram).toBeNull();
      expect(stockDeferred.webGLProgram).toBeNull();
      expect(slimLostGl.methodCounts.createProgram).toBe(0);
      expect(stockLostGl.methodCounts.createProgram).toBe(0);

      stockLostGl.simulateContextRestore();
      slimLostGl.simulateContextRestore();
      stockDeferred.createResource();
      slimDeferred.createResource();

      expect(slimDeferred.webGLProgram).toBe(slimLostGl.createdPrograms[0]);
      expect(stockDeferred.webGLProgram).toBe(stockLostGl.createdPrograms[0]);
      expect(slimLostGl.livePrograms()).toBe(1);
      expect(slimLostGl.liveShaders()).toBe(0);

      // 2. Live program -> context lost -> context restored -> createResource() recreates without deleting stale handle
      const prevSlimProgram = slimDeferred.webGLProgram;
      stockLostGl.simulateContextLoss();
      slimLostGl.simulateContextLoss();
      stockLostGl.simulateContextRestore();
      slimLostGl.simulateContextRestore();

      stockDeferred.createResource();
      slimDeferred.createResource();

      expect(slimDeferred.webGLProgram).not.toBe(prevSlimProgram);
      expect(slimDeferred.webGLProgram).toBe(slimLostGl.createdPrograms[1]);
      expect(slimLostGl.methodCounts.deleteProgram).toBe(stockLostGl.methodCounts.deleteProgram);
      expect(slimLostGl.methodCounts.deleteProgram).toBe(0);
      expect(slimLostGl.livePrograms()).toBe(1);
      expect(slimLostGl.liveShaders()).toBe(0);

      // 3. destroy() while context is live
      stockDeferred.destroy();
      slimDeferred.destroy();
      expect(slimDeferred.webGLProgram).toBeNull();
      expect(slimDeferred.gl).toBeNull();
      expect(stockDeferred.webGLProgram).toBeNull();
      expect(stockDeferred.gl).toBeNull();
      expect(slimLostGl.methodCounts.deleteProgram).toBe(1);
      expect(stockLostGl.methodCounts.deleteProgram).toBe(1);
      expect(slimLostGl.livePrograms()).toBe(0);
      expect(slimLostGl.liveShaders()).toBe(0);

      // Repeat destroy() is an idempotent no-op
      expect(() => stockDeferred.destroy()).not.toThrow();
      expect(() => slimDeferred.destroy()).not.toThrow();
      expect(slimLostGl.methodCounts.deleteProgram).toBe(1);

      // 4. destroy() while context is lost skips deleteProgram and clears handles
      const stockLossDestroyGl = createMockGl();
      const slimLossDestroyGl = createMockGl();
      const stockObj = new StockWebGLProgramWrapper(stockLossDestroyGl.gl, VERT_SRC, FRAG_SRC);
      const slimObj = new SlimWebGLProgramWrapper(slimLossDestroyGl.gl, VERT_SRC, FRAG_SRC);
      stockLossDestroyGl.simulateContextLoss();
      slimLossDestroyGl.simulateContextLoss();

      stockObj.destroy();
      slimObj.destroy();
      expect(slimLossDestroyGl.methodCounts.deleteProgram).toBe(0);
      expect(stockLossDestroyGl.methodCounts.deleteProgram).toBe(0);
      expect(slimObj.webGLProgram).toBeNull();
      expect(slimObj.gl).toBeNull();
    });
  });

  describe('live GPU shader & program handle leak prevention', () => {
    it('detaches & deletes VS/FS immediately after linkProgram succeeds (glLiveShaders: 2 -> 0 vs stock)', () => {
      const stockGl = createMockGl();
      const slimGl = createMockGl();

      const stock = new StockWebGLProgramWrapper(stockGl.gl, VERT_SRC, FRAG_SRC);
      const slim = new SlimWebGLProgramWrapper(slimGl.gl, VERT_SRC, FRAG_SRC);

      // Stock Phaser leaks both attached shader handles for the entire program lifetime
      expect(stockGl.livePrograms()).toBe(1);
      expect(stockGl.liveShaders()).toBe(2);
      expect(stockGl.attachedShaders()).toBe(2);

      // Slim detaches & deletes both shaders immediately after link succeeds
      expect(slimGl.livePrograms()).toBe(1);
      expect(slimGl.liveShaders()).toBe(0);
      expect(slimGl.attachedShaders()).toBe(0);
      expect(slimGl.detachedPairs).toHaveLength(2);
      expect(slimGl.deletedShaders).toHaveLength(2);
      expect(slimGl.detachedPairs.map((p) => p.shader)).toEqual(slimGl.createdShaders);
      expect(slimGl.deletedShaders).toEqual(slimGl.createdShaders);

      // Order check: detach & delete happen after linkProgram/getProgramParameter and before useProgram
      const linkParamIdx = slimGl.calls.indexOf('getProgramParameter');
      const useProgIdx = slimGl.calls.indexOf('useProgram');
      const firstDetachIdx = slimGl.calls.indexOf('detachShader');
      const lastDeleteShaderIdx = slimGl.calls.lastIndexOf('deleteShader');
      expect(firstDetachIdx).toBeGreaterThan(linkParamIdx);
      expect(lastDeleteShaderIdx).toBeLessThan(useProgIdx);

      // Destroy leaves 0 live programs & 0 live shaders
      slim.destroy();
      expect(slimGl.livePrograms()).toBe(0);
      expect(slimGl.liveShaders()).toBe(0);
      expect(slim.webGLProgram).toBeNull();
      expect(slim.gl).toBeNull();

      stock.destroy();
    });

    it('gracefully deletes VS/FS when gl.detachShader is absent', () => {
      const harness = createMockGl({ omitDetachShader: true });
      const wrapper = new SlimWebGLProgramWrapper(harness.gl, VERT_SRC, FRAG_SRC);

      expect(wrapper.webGLProgram).toBe(harness.createdPrograms[0]);
      expect(harness.methodCounts.detachShader).toBe(0);
      expect(harness.deletedShaders).toEqual(harness.createdShaders);
      expect(harness.livePrograms()).toBe(1);

      wrapper.destroy();
      expect(harness.livePrograms()).toBe(0);
      expect(harness.liveShaders()).toBe(0);
    });

    it('cleans up all created handles with zero leaks across compile, link, and mid-step throw failures', () => {
      const scenarios: ReadonlyArray<{
        readonly name: string;
        readonly opts: MockGlOptions;
        readonly expectedError: RegExp;
        readonly expectedDetaches: number;
      }> = [
        {
          name: 'vertex compile failure',
          opts: { vertexCompileOk: false, vertexInfoLog: 'bad vertex' },
          expectedError: /^Vertex Shader failed:\nbad vertex$/,
          expectedDetaches: 0,
        },
        {
          name: 'fragment compile failure',
          opts: { fragmentCompileOk: false, fragmentInfoLog: 'bad fragment' },
          expectedError: /^Fragment Shader failed:\nbad fragment$/,
          expectedDetaches: 0,
        },
        {
          name: 'link failure',
          opts: { linkOk: false, programInfoLog: 'bad link' },
          expectedError: /^Link Shader failed:\nbad link$/,
          expectedDetaches: 2,
        },
        {
          name: 'gl.createProgram() throws',
          opts: {
            hooks: {
              createProgram() {
                throw new Error('boom-createProgram');
              },
            },
          },
          expectedError: /^boom-createProgram$/,
          expectedDetaches: 0,
        },
        {
          name: 'gl.createShader() throws on fragment shader (2nd call)',
          opts: {
            hooks: {
              createShader(callCount) {
                if (callCount === 2) {
                  throw new Error('boom-createShader-fs');
                }
              },
            },
          },
          expectedError: /^boom-createShader-fs$/,
          expectedDetaches: 0,
        },
        {
          name: 'gl.shaderSource() throws',
          opts: {
            hooks: {
              shaderSource(callCount) {
                if (callCount === 2) {
                  throw new Error('boom-shaderSource');
                }
              },
            },
          },
          expectedError: /^boom-shaderSource$/,
          expectedDetaches: 0,
        },
        {
          name: 'gl.compileShader() throws',
          opts: {
            hooks: {
              compileShader(callCount) {
                if (callCount === 1) {
                  throw new Error('boom-compileShader');
                }
              },
            },
          },
          expectedError: /^boom-compileShader$/,
          expectedDetaches: 0,
        },
        {
          name: 'gl.attachShader() throws on VS (1st call)',
          opts: {
            hooks: {
              attachShader(callCount) {
                if (callCount === 1) {
                  throw new Error('boom-attach-vs');
                }
              },
            },
          },
          expectedError: /^boom-attach-vs$/,
          expectedDetaches: 0,
        },
        {
          name: 'gl.attachShader() throws on FS (2nd call) — detaches VS only',
          opts: {
            hooks: {
              attachShader(callCount) {
                if (callCount === 2) {
                  throw new Error('boom-attach-fs');
                }
              },
            },
          },
          expectedError: /^boom-attach-fs$/,
          expectedDetaches: 1,
        },
        {
          name: 'gl.linkProgram() throws — detaches both VS & FS',
          opts: {
            hooks: {
              linkProgram() {
                throw new Error('boom-linkProgram');
              },
            },
          },
          expectedError: /^boom-linkProgram$/,
          expectedDetaches: 2,
        },
        {
          name: 'gl.useProgram() throws — deletes program without double-deleting shaders',
          opts: {
            hooks: {
              useProgram() {
                throw new Error('boom-useProgram');
              },
            },
          },
          expectedError: /^boom-useProgram$/,
          expectedDetaches: 2,
        },
      ];

      for (const scenario of scenarios) {
        const harness = createMockGl(scenario.opts);
        const err = captureThrow(
          () => new SlimWebGLProgramWrapper(harness.gl, VERT_SRC, FRAG_SRC),
        );
        expect(err.message, scenario.name).toMatch(scenario.expectedError);
        expect(harness.livePrograms(), `${scenario.name}: livePrograms`).toBe(0);
        expect(harness.liveShaders(), `${scenario.name}: liveShaders`).toBe(0);
        expect(harness.attachedShaders(), `${scenario.name}: attachedShaders`).toBe(0);
        expect(harness.detachedPairs.length, `${scenario.name}: detachedPairs`).toBe(
          scenario.expectedDetaches,
        );
        // Never double-delete shaders (important for useProgram throw case)
        expect(harness.deletedShaders.length, `${scenario.name}: no double deleteShader`).toBe(
          harness.createdShaders.length,
        );
        expect(harness.deletedPrograms.length, `${scenario.name}: exact deleteProgram`).toBe(
          harness.createdPrograms.length,
        );
      }
    });

    it('never masks the original compile/link error if cleanup GL calls throw, and still finishes remaining cleanup', () => {
      const harness = createMockGl({
        linkOk: false,
        programInfoLog: 'PRIMARY_LINK_ERROR',
        hooks: {
          detachShader(callCount) {
            if (callCount === 1) {
              throw new Error('secondary-detach-error');
            }
          },
          deleteShader(callCount) {
            if (callCount === 1) {
              throw new Error('secondary-deleteShader-error');
            }
          },
          deleteProgram() {
            throw new Error('secondary-deleteProgram-error');
          },
        },
      });

      const err = captureThrow(() => new SlimWebGLProgramWrapper(harness.gl, VERT_SRC, FRAG_SRC));
      expect(err.message).toBe('Link Shader failed:\nPRIMARY_LINK_ERROR');
      // Even though VS detach & VS delete threw, FS detach, FS delete, and program delete were still attempted!
      expect(harness.methodCounts.detachShader).toBe(2);
      expect(harness.methodCounts.deleteShader).toBe(2);
      expect(harness.methodCounts.deleteProgram).toBe(1);
    });

    it('preserves existing webGLProgram when a manual createResource() retry fails, while cleaning up the failed handles', () => {
      let failNextUseProgram = false;
      const harness = createMockGl({
        hooks: {
          useProgram() {
            if (failNextUseProgram) {
              throw new Error('retry-useProgram-boom');
            }
          },
        },
      });

      const wrapper = new SlimWebGLProgramWrapper(harness.gl, VERT_SRC, FRAG_SRC);
      const originalProgram = wrapper.webGLProgram;
      expect(originalProgram).not.toBeNull();
      expect(harness.livePrograms()).toBe(1);
      expect(harness.liveShaders()).toBe(0);

      failNextUseProgram = true;
      const err = captureThrow(() => wrapper.createResource());
      expect(err.message).toBe('retry-useProgram-boom');
      expect(wrapper.webGLProgram).toBe(originalProgram);
      expect(harness.livePrograms()).toBe(1);
      expect(harness.liveShaders()).toBe(0);

      wrapper.destroy();
      expect(harness.livePrograms()).toBe(0);
      expect(harness.liveShaders()).toBe(0);
    });

    it('[R221-5 P2] deletes the prior live WebGLProgram on repeat createResource() and handles re-entrant destroy() inside deleteProgram(prev)', () => {
      for (const omitIsProgram of [false, true]) {
        const harness = createMockGl({ omitIsProgram });
        const wrapper = new SlimWebGLProgramWrapper(harness.gl, VERT_SRC, FRAG_SRC);
        const firstProgram = wrapper.webGLProgram;
        expect(firstProgram).not.toBeNull();
        expect(harness.livePrograms()).toBe(1);

        // Repeat live-context createResource() MUST delete firstProgram -> 1 live, 0 leaked
        wrapper.createResource();
        expect(wrapper.webGLProgram).not.toBe(firstProgram);
        expect(wrapper.webGLProgram).toBe(harness.createdPrograms[1]);
        expect(harness.createdPrograms).toHaveLength(2);
        expect(harness.deletedPrograms).toEqual([firstProgram]);
        expect(harness.livePrograms()).toBe(1);
        expect(harness.liveShaders()).toBe(0);

        wrapper.destroy();
        expect(harness.livePrograms()).toBe(0);
        expect(harness.deletedPrograms).toHaveLength(2);
      }

      // Re-entrant destroy() triggered inside gl.deleteProgram(prev) must leave 0 live programs with zero double-deletes
      let wrapperRef: MockWebGLProgramWrapperInstance | null = null;
      const reentrant = createMockGl({
        hooks: {
          deleteProgram(callCount) {
            if (callCount === 1) {
              wrapperRef?.destroy();
            }
          },
        },
      });
      wrapperRef = new SlimWebGLProgramWrapper(reentrant.gl, VERT_SRC, FRAG_SRC);
      wrapperRef.createResource();
      expect(wrapperRef.webGLProgram).toBeNull();
      expect(wrapperRef.gl).toBeNull();
      expect(reentrant.livePrograms()).toBe(0);
      expect(reentrant.deletedPrograms).toHaveLength(2);
    });

    it('skips cleanup GL calls if context is lost mid-compile and handles null createProgram safely', () => {
      const midLoss = createMockGl({
        hooks: {
          compileShader(callCount) {
            if (callCount === 2) {
              midLoss.contextLost = true;
            }
          },
        },
      });
      const lossErr = captureThrow(
        () => new SlimWebGLProgramWrapper(midLoss.gl, VERT_SRC, FRAG_SRC),
      );
      expect(lossErr.message).toBe('Vertex Shader failed:\nnull');
      expect(midLoss.methodCounts.detachShader).toBe(0);
      expect(midLoss.methodCounts.deleteShader).toBe(0);
      expect(midLoss.methodCounts.deleteProgram).toBe(0);

      const nullProg = createMockGl({ returnNullProgram: true });
      const nullProgErr = captureThrow(
        () => new SlimWebGLProgramWrapper(nullProg.gl, VERT_SRC, FRAG_SRC),
      );
      expect(nullProgErr.message).toBe('Link Shader failed:\nnull');
      expect(nullProg.methodCounts.detachShader).toBe(0);
      expect(nullProg.methodCounts.deleteProgram).toBe(0);
      expect(nullProg.liveShaders()).toBe(0);

      // [R182-A #3] Null gl.createShader() returns on VS (1st call) and FS (2nd call) clean up sibling shader + program with zero leaks
      const nullVs = createMockGl({ returnNullShaderOnCall: 1 });
      const nullVsErr = captureThrow(
        () => new SlimWebGLProgramWrapper(nullVs.gl, VERT_SRC, FRAG_SRC),
      );
      expect(nullVsErr.message).toBe('Vertex Shader failed:\nnull');
      expect(nullVs.livePrograms()).toBe(0);
      expect(nullVs.liveShaders()).toBe(0);
      expect(nullVs.deletedPrograms).toHaveLength(1);
      expect(nullVs.deletedShaders).toHaveLength(1);

      const nullFs = createMockGl({ returnNullShaderOnCall: 2 });
      const nullFsErr = captureThrow(
        () => new SlimWebGLProgramWrapper(nullFs.gl, VERT_SRC, FRAG_SRC),
      );
      expect(nullFsErr.message).toBe('Fragment Shader failed:\nnull');
      expect(nullFs.livePrograms()).toBe(0);
      expect(nullFs.liveShaders()).toBe(0);
      expect(nullFs.deletedPrograms).toHaveLength(1);
      expect(nullFs.deletedShaders).toHaveLength(1);

      // [R182-A #3] Throwing gl.isContextLost() during failure cleanup MUST NOT mask the original compile/link error
      let isLostShouldThrow = false;
      const cleanupLostThrow = createMockGl({
        linkOk: false,
        programInfoLog: 'ORIG_LINK_FAIL',
        hooks: {
          linkProgram() {
            isLostShouldThrow = true;
          },
          isContextLost() {
            if (isLostShouldThrow) {
              throw new Error('secondary-isContextLost-boom');
            }
          },
        },
      });
      const origLinkErr = captureThrow(
        () => new SlimWebGLProgramWrapper(cleanupLostThrow.gl, VERT_SRC, FRAG_SRC),
      );
      expect(origLinkErr.message).toBe('Link Shader failed:\nORIG_LINK_FAIL');
      expect(cleanupLostThrow.methodCounts.detachShader).toBe(0);
      expect(cleanupLostThrow.methodCounts.deleteShader).toBe(0);
      expect(cleanupLostThrow.methodCounts.deleteProgram).toBe(0);
    });
  });

  describe('hardened destroy() and post-destroy safety', () => {
    it('nulls this.gl even when webGLProgram is null (created during lost context)', () => {
      const stockGl = createMockGl({ contextLost: true });
      const slimGl = createMockGl({ contextLost: true });

      const stock = new StockWebGLProgramWrapper(stockGl.gl, VERT_SRC, FRAG_SRC);
      const slim = new SlimWebGLProgramWrapper(slimGl.gl, VERT_SRC, FRAG_SRC);

      stock.destroy();
      slim.destroy();

      // Stock Phaser returned early and leaked this.gl; slim always clears both references
      expect(stock.gl).toBe(stockGl.gl);
      expect(slim.webGLProgram).toBeNull();
      expect(slim.gl).toBeNull();
      expect(slimGl.methodCounts.deleteProgram).toBe(0);
    });

    it('nulls webGLProgram and gl in finally even when gl.deleteProgram or gl.isContextLost throws', () => {
      const delThrowGl = createMockGl({
        hooks: {
          deleteProgram() {
            throw new Error('deleteProgram-boom');
          },
        },
      });
      const wrapper1 = new SlimWebGLProgramWrapper(delThrowGl.gl, VERT_SRC, FRAG_SRC);
      expect(wrapper1.webGLProgram).not.toBeNull();

      const err1 = captureThrow(() => wrapper1.destroy());
      expect(err1.message).toBe('deleteProgram-boom');
      expect(wrapper1.webGLProgram).toBeNull();
      expect(wrapper1.gl).toBeNull();
      // Subsequent destroy is now a safe no-op and does not re-throw
      expect(() => wrapper1.destroy()).not.toThrow();
      expect(delThrowGl.methodCounts.deleteProgram).toBe(1);

      let throwOnIsLost = false;
      const lostThrowGl = createMockGl({
        hooks: {
          isContextLost() {
            if (throwOnIsLost) {
              throw new Error('isContextLost-boom');
            }
          },
        },
      });
      const wrapper2 = new SlimWebGLProgramWrapper(lostThrowGl.gl, VERT_SRC, FRAG_SRC);
      throwOnIsLost = true;

      const err2 = captureThrow(() => wrapper2.destroy());
      expect(err2.message).toBe('isContextLost-boom');
      expect(wrapper2.webGLProgram).toBeNull();
      expect(wrapper2.gl).toBeNull();
      expect(() => wrapper2.destroy()).not.toThrow();
    });

    it('treats post-destroy createResource() and null-gl construction as safe no-ops', () => {
      const harness = createMockGl();
      const wrapper = new SlimWebGLProgramWrapper(harness.gl, VERT_SRC, FRAG_SRC);
      wrapper.destroy();
      const callsBefore = harness.calls.length;

      expect(() => wrapper.createResource()).not.toThrow();
      expect(wrapper.webGLProgram).toBeNull();
      expect(wrapper.gl).toBeNull();
      expect(harness.calls.length).toBe(callsBefore);

      const nullGlWrapper = new SlimWebGLProgramWrapper(null, VERT_SRC, FRAG_SRC);
      expect(nullGlWrapper.webGLProgram).toBeNull();
      expect(nullGlWrapper.gl).toBeNull();
      expect(() => nullGlWrapper.createResource()).not.toThrow();
      expect(() => nullGlWrapper.destroy()).not.toThrow();
    });

    it('[R182-A #1] blocks re-entrant destroy() and createResource() triggered during destroy() without double-delete or GPU program leak', () => {
      let wrapperRef: MockWebGLProgramWrapperInstance | null = null;
      const reDestroyGl = createMockGl({
        hooks: {
          deleteProgram() {
            // Re-entrant destroy() inside gl.deleteProgram MUST be a no-op (no double delete or recursion)
            wrapperRef?.destroy();
          },
        },
      });
      wrapperRef = new SlimWebGLProgramWrapper(reDestroyGl.gl, VERT_SRC, FRAG_SRC);
      expect(() => wrapperRef!.destroy()).not.toThrow();
      expect(reDestroyGl.methodCounts.deleteProgram).toBe(1);
      expect(reDestroyGl.livePrograms()).toBe(0);
      expect(reDestroyGl.liveShaders()).toBe(0);
      expect(wrapperRef.webGLProgram).toBeNull();
      expect(wrapperRef.gl).toBeNull();

      let wrapperCreateRef: MockWebGLProgramWrapperInstance | null = null;
      const reCreateGl = createMockGl({
        hooks: {
          deleteProgram() {
            // Re-entrant createResource() inside gl.deleteProgram MUST be a no-op (must NOT link & leak a new GPU program)
            wrapperCreateRef?.createResource();
          },
        },
      });
      wrapperCreateRef = new SlimWebGLProgramWrapper(reCreateGl.gl, VERT_SRC, FRAG_SRC);
      expect(() => wrapperCreateRef!.destroy()).not.toThrow();
      expect(reCreateGl.createdPrograms).toHaveLength(1);
      expect(reCreateGl.methodCounts.deleteProgram).toBe(1);
      expect(reCreateGl.livePrograms()).toBe(0);
      expect(reCreateGl.liveShaders()).toBe(0);
      expect(wrapperCreateRef.webGLProgram).toBeNull();
      expect(wrapperCreateRef.gl).toBeNull();
    });

    it('[R182-A #2] cleans up and refuses to commit webGLProgram if destroy() runs mid-createResource() (before or during useProgram)', () => {
      // Case A: destroy() triggered during linkProgram() (before useProgram) -> skips useProgram, deletes program in finally
      let destroyDuringLink = false;
      let linkWrapper: MockWebGLProgramWrapperInstance | null = null;
      const linkGl = createMockGl({
        hooks: {
          linkProgram() {
            if (destroyDuringLink) {
              linkWrapper?.destroy();
            }
          },
        },
      });
      linkWrapper = new SlimWebGLProgramWrapper(linkGl.gl, VERT_SRC, FRAG_SRC);
      const useCountAfterInit = linkGl.methodCounts.useProgram;
      destroyDuringLink = true;
      expect(() => linkWrapper!.createResource()).not.toThrow();
      expect(linkGl.methodCounts.useProgram).toBe(useCountAfterInit);
      expect(linkWrapper.webGLProgram).toBeNull();
      expect(linkWrapper.gl).toBeNull();
      expect(linkGl.livePrograms()).toBe(0);
      expect(linkGl.liveShaders()).toBe(0);

      // Case B: destroy() triggered inside useProgram() -> does NOT commit zombie webGLProgram, deletes it in finally
      let destroyDuringUse = false;
      let useWrapper: MockWebGLProgramWrapperInstance | null = null;
      const useGl = createMockGl({
        hooks: {
          useProgram() {
            if (destroyDuringUse) {
              useWrapper?.destroy();
            }
          },
        },
      });
      useWrapper = new SlimWebGLProgramWrapper(useGl.gl, VERT_SRC, FRAG_SRC);
      destroyDuringUse = true;
      expect(() => useWrapper!.createResource()).not.toThrow();
      expect(useWrapper.webGLProgram).toBeNull();
      expect(useWrapper.gl).toBeNull();
      expect(useGl.livePrograms()).toBe(0);
      expect(useGl.liveShaders()).toBe(0);
    });
  });

  describe('Vite slim-vs-full interception wiring', () => {
    it('intercepts WebGLProgramWrapper.js only in slim mode (build & optimizeDeps) and leaves full mode untouched', async () => {
      expect(PHASER_SLIM_WEBGL_PROGRAM_WRAPPER).toBe(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-webgl-program-wrapper.cjs'),
      );
      expect(existsSync(PHASER_SLIM_WEBGL_PROGRAM_WRAPPER)).toBe(true);

      const expectedNormalized = PHASER_SLIM_WEBGL_PROGRAM_WRAPPER.replace(/\\/g, '/');

      const invokeResolveId = async (
        plugin: Plugin,
        source: string,
        importer?: string,
      ): Promise<unknown> => {
        const hook = plugin.resolveId;
        const fn = typeof hook === 'function' ? hook : hook?.handler;
        expect(typeof fn).toBe('function');
        return await (
          fn as (source: string, importer?: string) => Promise<unknown> | unknown
        )(source, importer);
      };

      const directPlugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
      expect(
        await invokeResolveId(
          directPlugin,
          'phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js',
        ),
      ).toBe(expectedNormalized);
      expect(
        await invokeResolveId(
          directPlugin,
          'phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper',
        ),
      ).toBe(expectedNormalized);
      expect(
        await invokeResolveId(
          directPlugin,
          '/repo/node_modules/phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js',
        ),
      ).toBe(expectedNormalized);
      expect(
        await invokeResolveId(
          directPlugin,
          './WebGLProgramWrapper',
          '/repo/node_modules/phaser/src/renderer/webgl/wrappers/index.js',
        ),
      ).toBe(expectedNormalized);
      expect(
        await invokeResolveId(
          directPlugin,
          './wrappers/WebGLProgramWrapper',
          '/repo/node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
        ),
      ).toBe(expectedNormalized);

      // Must NOT intercept unrelated files or Vite ?raw asset queries
      expect(
        await invokeResolveId(directPlugin, './WebGLProgramWrapper', '/repo/src/custom/index.ts'),
      ).toBeNull();
      expect(
        await invokeResolveId(
          directPlugin,
          'phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js?raw',
        ),
      ).toBeNull();

      // Slim Vite config installs the plugin in BOTH build plugins and optimizeDeps.rolldownOptions.plugins
      const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });
      const buildSlimPlugin = (slimCfg.plugins ?? []).find(
        (p): p is Plugin =>
          Boolean(
            p &&
              typeof p === 'object' &&
              !Array.isArray(p) &&
              'name' in p &&
              p.name === 'ashtide-phaser-slim-internals',
          ),
      );
      expect(buildSlimPlugin).toBeDefined();
      expect(buildSlimPlugin!.apply).toBe('build');
      expect(
        await invokeResolveId(
          buildSlimPlugin!,
          'phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js',
        ),
      ).toBe(expectedNormalized);

      const rawOptPlugins = slimCfg.optimizeDeps?.rolldownOptions?.plugins;
      const optPlugins = Array.isArray(rawOptPlugins)
        ? rawOptPlugins
        : rawOptPlugins
          ? [rawOptPlugins]
          : [];
      const optSlimPlugin = optPlugins.find(
        (p): p is Plugin =>
          Boolean(
            p &&
              typeof p === 'object' &&
              !Array.isArray(p) &&
              'name' in p &&
              p.name === 'ashtide-phaser-slim-internals',
          ),
      );
      expect(optSlimPlugin).toBeDefined();
      expect(optSlimPlugin!.apply).toBeUndefined();
      expect(
        await invokeResolveId(
          optSlimPlugin!,
          'phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js',
        ),
      ).toBe(expectedNormalized);

      // Full mode must omit the slim internals plugin everywhere so stock Phaser 3.90 is untouched
      const fullCfg = createAshtideViteConfig({
        projectRoot: CONFIG_ROOT,
        env: { ASHTIDE_PHASER_MODE: 'full' },
      });
      const fullPluginNames = (fullCfg.plugins ?? []).map((p) =>
        p && typeof p === 'object' && !Array.isArray(p) && 'name' in p ? p.name : undefined,
      );
      expect(fullPluginNames).not.toContain('ashtide-phaser-slim-internals');
      expect(fullCfg.optimizeDeps).toBeUndefined();

      // Verify phaser-slim-webgl-renderer.cjs requires the exact intercepted specifier
      const slimRendererSource = readFileSync(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-webgl-renderer.cjs'),
        'utf8',
      );
      expect(slimRendererSource).toContain(
        "require('phaser/src/renderer/webgl/wrappers/WebGLProgramWrapper.js')",
      );

      // phaser-engine codeSplitting group regex routes the slim wrapper into phaser-engine chunk
      const output = slimCfg.build?.rolldownOptions?.output;
      const groups =
        output && !Array.isArray(output) && typeof output.codeSplitting === 'object'
          ? output.codeSplitting.groups
          : undefined;
      const phaserGroup = groups?.find((g) => g.name === 'phaser-engine');
      expect(phaserGroup?.test instanceof RegExp).toBe(true);
      if (phaserGroup?.test instanceof RegExp) {
        expect(phaserGroup.test.test(expectedNormalized)).toBe(true);
        expect(
          phaserGroup.test.test(
            'D:\\repo\\tools\\release\\phaser-slim-webgl-program-wrapper.cjs',
          ),
        ).toBe(true);
        expect(
          phaserGroup.test.test(
            '/repo/tools/release/phaser-slim-webgl-program-wrapper.cjs?commonjs-proxy',
          ),
        ).toBe(true);
      }
    });

    it('[R232-1 P1] WebGLProgramWrapper.destroy() skips gl.deleteProgram on stale pre-loss handles via gl.isProgram after context restore', () => {
      // Case A: context loss + restore without createResource() -> destroy() must NOT call gl.deleteProgram on stale pre-loss handle
      const hA = createMockGl();
      const wA = new SlimWebGLProgramWrapper(hA.gl, 'void main(){}', 'void main(){}');
      expect(wA.webGLProgram).not.toBeNull();
      hA.simulateContextLoss();
      hA.simulateContextRestore();

      wA.destroy();
      expect(hA.methodCounts.deleteProgram).toBe(0);
      expect(wA.webGLProgram).toBeNull();
      expect(wA.gl).toBeNull();

      // Case B: live destroy() (without context loss, isProgram === true) still deletes the program
      const hB = createMockGl();
      const wB = new SlimWebGLProgramWrapper(hB.gl, 'void main(){}', 'void main(){}');
      wB.destroy();
      expect(hB.methodCounts.deleteProgram).toBe(1);
      expect(hB.livePrograms()).toBe(0);
    });
  });
});
