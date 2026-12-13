import type Phaser from 'phaser';

// Phaser 3.90 Graphics Commands enum (verified against node_modules/phaser/dist/phaser.js)
const CMD_ARC = 0;
const CMD_BEGIN_PATH = 1;
const CMD_CLOSE_PATH = 2;
const CMD_FILL_RECT = 3;
const CMD_LINE_TO = 4;
const CMD_MOVE_TO = 5;
const CMD_LINE_STYLE = 6;
const CMD_FILL_STYLE = 7;
const CMD_FILL_PATH = 8;
const CMD_STROKE_PATH = 9;
const CMD_FILL_TRIANGLE = 10;
const CMD_STROKE_TRIANGLE = 11;
const CMD_SAVE = 14;
const CMD_RESTORE = 15;
const CMD_TRANSLATE = 16;
const CMD_SCALE = 17;
const CMD_ROTATE = 18;
const CMD_GRADIENT_FILL_STYLE = 21;
const CMD_GRADIENT_LINE_STYLE = 22;

const SEG_FAST = 0;
const SEG_LEGACY = 1;
const SEG_ZERO_RECT = 2;

const STYLE_NONE = 0;
const STYLE_SOLID = 1;
const STYLE_GRADIENT = 2;

const INITIAL_TRI_CAPACITY = 256;
const INITIAL_RUN_CAPACITY = 64;
const INITIAL_SEG_CAPACITY = 16;

const MAX_TRI_CAPACITY = 1_048_576;
const MAX_RUN_CAPACITY = 1_048_576;
const MAX_SEG_CAPACITY = 262_144;

const SHRINK_HIGH_WATERMARK_TRIS = 16_384;
const SHRINK_LOW_USAGE_TRIS = 2_048;
const SHRINK_RESET_TRIS = 4_096;
const SHRINK_HIGH_WATERMARK_RUNS = 4_096;
const SHRINK_LOW_USAGE_RUNS = 512;
const SHRINK_RESET_RUNS = 1_024;
const SHRINK_HIGH_WATERMARK_SEGS = 1_024;
const SHRINK_LOW_USAGE_SEGS = 128;
const SHRINK_RESET_SEGS = 256;
const SHRINK_FRAME_THRESHOLD = 120;

const SMALL_MIXED_MIN_TRIS = 16;
const SMALL_MIXED_HIGH_SEG_MIN = 4;
const SMALL_MIXED_TRIS_PER_SEG = 6;

const FAST_RECT_MAX_COORD = 65_536;

const GL_TRIANGLES = 4;
const GL_UNSIGNED_BYTE = 5121;
const GL_FLOAT = 5126;

const TRI_KIND_NORMAL = 0;
const TRI_KIND_RECT_HEAD = 1;
const TRI_KIND_RECT_TAIL = 2;

const EMPTY_F64 = new Float64Array(0);
const EMPTY_F32 = new Float32Array(0);
const EMPTY_I32 = new Int32Array(0);
const EMPTY_U32 = new Uint32Array(0);
const EMPTY_U8 = new Uint8Array(0);

type GraphicsCommandToken = number | boolean;
type GraphicsCommandBuffer = GraphicsCommandToken[];

interface Matrix2DLike {
  readonly matrix?: ArrayLike<number>;
  readonly a?: number;
  readonly b?: number;
  readonly c?: number;
  readonly d?: number;
  readonly e?: number;
  readonly f?: number;
}

interface ScratchMatrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

interface FastPipelineBatch {
  start: number;
  count: number;
}

interface FastPipelineShaderAttribute {
  readonly name?: unknown;
  readonly size?: unknown;
  readonly type?: unknown;
  readonly normalized?: unknown;
  readonly offset?: unknown;
}

interface FastPipelineShader {
  readonly vertexComponentCount: number;
  readonly vertexSize?: unknown;
  readonly attributes?: unknown;
}

interface FastWebGLPipeline {
  readonly vertexViewF32: Float32Array;
  readonly vertexViewU32: Uint32Array;
  readonly currentShader: FastPipelineShader;
  readonly topology?: unknown;
  readonly vertexCapacity: number;
  vertexCount: number;
  currentBatch: FastPipelineBatch | null;
  readonly currentUnit: number;
  shouldFlush(amount?: number): boolean;
  flush(isPostFlush?: boolean): unknown;
  setTexture2D(texture?: unknown): number;
  readonly onBatch?: unknown;
}

interface WebGLRendererLike {
  readonly pipelines?: {
    set?(pipeline: unknown, gameObject?: unknown): unknown;
    preBatch?(gameObject: unknown): void;
    postBatch?(gameObject: unknown): void;
  };
}

interface CameraLike {
  readonly alpha: number;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly matrix?: Matrix2DLike | null;
  addToRenderList?(child: unknown): void;
}

interface ScratchLegacyCamera {
  alpha: number;
  scrollX: number;
  scrollY: number;
  matrix: Matrix2DLike | null | undefined;
  readonly addToRenderList: (child: unknown) => void;
}

type RenderWebGLFn = (
  this: unknown,
  renderer: unknown,
  src: unknown,
  camera: unknown,
  parentMatrix?: unknown,
) => void;

type RenderCanvasFn = (
  this: unknown,
  renderer: unknown,
  src: unknown,
  camera: unknown,
  parentMatrix?: unknown,
  renderTargetCtx?: unknown,
  allowClip?: boolean,
) => void;

type PreDestroyFn = (this: unknown) => void;

interface MutablePhaserGraphicsLike {
  commandBuffer: GraphicsCommandBuffer;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  scrollFactorX: number;
  scrollFactorY: number;
  alpha: number;
  pipeline: unknown;
  hasPostPipeline?: boolean;
  defaultFillColor: number;
  defaultFillAlpha: number;
  defaultStrokeWidth: number;
  defaultStrokeColor: number;
  defaultStrokeAlpha: number;
  _lineWidth: number;
  renderWebGL: RenderWebGLFn;
  renderCanvas?: RenderCanvasFn;
  preDestroy?: PreDestroyFn;
  clear: () => unknown;
  fillStyle: (color: number, alpha?: number) => unknown;
  fillGradientStyle?: (
    topLeft: number,
    topRight: number,
    bottomLeft: number,
    bottomRight: number,
    alphaTopLeft?: number,
    alphaTopRight?: number,
    alphaBottomLeft?: number,
    alphaBottomRight?: number,
  ) => unknown;
  lineStyle?: (lineWidth: number, color: number, alpha?: number) => unknown;
  lineGradientStyle?: (
    lineWidth: number,
    topLeft: number,
    topRight: number,
    bottomLeft: number,
    bottomRight: number,
    alpha?: number,
  ) => unknown;
  fillTriangle: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => unknown;
  fillRect: (x: number, y: number, width: number, height: number) => unknown;
  fillPoint?: (x: number, y: number, size?: number) => unknown;
  strokeTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => unknown;
  beginPath?: () => unknown;
  closePath?: () => unknown;
  fillPath?: () => unknown;
  fill?: () => unknown;
  strokePath?: () => unknown;
  stroke?: () => unknown;
  moveTo?: (x: number, y: number) => unknown;
  lineTo?: (x: number, y: number) => unknown;
  arc?: (
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
    overshoot?: number,
  ) => unknown;
  slice?: (
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
    overshoot?: number,
  ) => unknown;
  save?: () => unknown;
  restore?: () => unknown;
  translateCanvas?: (x: number, y: number) => unknown;
  scaleCanvas?: (x: number, y: number) => unknown;
  rotateCanvas?: (radians: number) => unknown;
}

interface FastBatchState {
  triCoords: Float32Array;
  triIsRectHead: Uint8Array;
  triCount: number;
  triCapacity: number;

  runTriEnd: Int32Array;
  runColor: Uint32Array;
  runAlpha: Float64Array;
  runHasRect: Uint8Array;
  runCount: number;
  runCapacity: number;

  segKind: Uint8Array;
  segStart: Int32Array;
  segEnd: Int32Array;
  segCount: number;
  nonZeroSegCount: number;
  lastWebGLSegKind: number;
  segCapacity: number;

  hasFastSeg: boolean;
  hasLegacySeg: boolean;
  activeFastRun: number;

  legacyCmds: GraphicsCommandBuffer;
  zeroRectCmds: number[];
  zeroRectLastColor: number;
  zeroRectLastAlpha: number;
  scratchLegacyBuf: GraphicsCommandBuffer;

  fillStyleKind: number;
  curFillColor: number;
  curFillAlpha: number;
  legacyFillDirty: boolean;

  gradFillAlphaTL: number;
  gradFillAlphaTR: number;
  gradFillAlphaBL: number;
  gradFillAlphaBR: number;
  gradFillColorTL: number;
  gradFillColorTR: number;
  gradFillColorBL: number;
  gradFillColorBR: number;

  lineStyleKind: number;
  curLineWidth: number;
  curLineColor: number;
  curLineAlpha: number;
  legacyLineDirty: boolean;

  gradLineWidth: number;
  gradLineAlpha: number;
  gradLineColorTL: number;
  gradLineColorTR: number;
  gradLineColorBL: number;
  gradLineColorBR: number;

  hasCanvasTransform: boolean;
  hasUnfinishedPath: boolean;
  hasLivePath: boolean;
  pathInterruptedByFast: boolean;
  mustMaterializeWebGL: boolean;
  canFastWrite: boolean;

  lowWatermarkFrames: number;
  lowRunWatermarkFrames: number;
  lowSegWatermarkFrames: number;
  destroyed: boolean;
  fillTriangleFn: MutablePhaserGraphicsLike['fillTriangle'] | null;

  readonly calcMat: ScratchMatrix;
  readonly legacyCamera: ScratchLegacyCamera;
}

export interface FastGraphicsBatchStats {
  readonly triCount: number;
  readonly triCapacity: number;
  readonly runCount: number;
  readonly runCapacity: number;
  readonly segCount: number;
  readonly segCapacity: number;
  readonly legacyCmdCount: number;
  readonly hasFastSeg: boolean;
  readonly hasLegacySeg: boolean;
  readonly hasCanvasTransform: boolean;
  readonly mustMaterializeWebGL: boolean;
}

const INSTALLED_STATES = new WeakMap<object, FastBatchState>();
const FAST_BATCH_STATE_SYM = Symbol('ashtideFastBatchState');
const NOOP_ON_BATCH_CACHE = new WeakMap<object, boolean>();
const STANDARD_SHOULD_FLUSH_CACHE = new WeakMap<object, boolean>();

const SCRATCH_CAM_MAT: ScratchMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const SCRATCH_SPRITE_MAT: ScratchMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const SCRATCH_PARENT_MAT: ScratchMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function noopAddToRenderList(_child: unknown): void {
  // No-op: prevents duplicate camera renderList entries across 2nd+ legacy segments
}

function createInitialState(): FastBatchState {
  return {
    triCoords: new Float32Array(INITIAL_TRI_CAPACITY * 6),
    triIsRectHead: new Uint8Array(INITIAL_TRI_CAPACITY),
    triCount: 0,
    triCapacity: INITIAL_TRI_CAPACITY,

    runTriEnd: new Int32Array(INITIAL_RUN_CAPACITY),
    runColor: new Uint32Array(INITIAL_RUN_CAPACITY),
    runAlpha: new Float64Array(INITIAL_RUN_CAPACITY),
    runHasRect: new Uint8Array(INITIAL_RUN_CAPACITY),
    runCount: 0,
    runCapacity: INITIAL_RUN_CAPACITY,

    segKind: new Uint8Array(INITIAL_SEG_CAPACITY),
    segStart: new Int32Array(INITIAL_SEG_CAPACITY),
    segEnd: new Int32Array(INITIAL_SEG_CAPACITY),
    segCount: 0,
    nonZeroSegCount: 0,
    lastWebGLSegKind: -1,
    segCapacity: INITIAL_SEG_CAPACITY,

    hasFastSeg: false,
    hasLegacySeg: false,
    activeFastRun: -1,

    legacyCmds: [],
    zeroRectCmds: [],
    zeroRectLastColor: 0,
    zeroRectLastAlpha: 0,
    scratchLegacyBuf: [],

    fillStyleKind: STYLE_NONE,
    curFillColor: 0,
    curFillAlpha: 0,
    legacyFillDirty: false,

    gradFillAlphaTL: 1,
    gradFillAlphaTR: 1,
    gradFillAlphaBL: 1,
    gradFillAlphaBR: 1,
    gradFillColorTL: 0xffffff,
    gradFillColorTR: 0xffffff,
    gradFillColorBL: 0xffffff,
    gradFillColorBR: 0xffffff,

    lineStyleKind: STYLE_NONE,
    curLineWidth: 1,
    curLineColor: 0,
    curLineAlpha: 0,
    legacyLineDirty: false,

    gradLineWidth: 1,
    gradLineAlpha: 1,
    gradLineColorTL: 0xffffff,
    gradLineColorTR: 0xffffff,
    gradLineColorBL: 0xffffff,
    gradLineColorBR: 0xffffff,

    hasCanvasTransform: false,
    hasUnfinishedPath: false,
    hasLivePath: false,
    pathInterruptedByFast: false,
    mustMaterializeWebGL: false,
    canFastWrite: false,

    lowWatermarkFrames: 0,
    lowRunWatermarkFrames: 0,
    lowSegWatermarkFrames: 0,
    destroyed: false,
    fillTriangleFn: null,

    calcMat: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    legacyCamera: {
      alpha: 1,
      scrollX: 0,
      scrollY: 0,
      matrix: null,
      addToRenderList: noopAddToRenderList,
    },
  };
}

function refreshCanFastWrite(state: FastBatchState): void {
  state.canFastWrite =
    !state.destroyed &&
    !state.hasCanvasTransform &&
    state.fillStyleKind === STYLE_SOLID &&
    !state.hasUnfinishedPath;
}

function growTriCoords(state: FastBatchState, neededTris: number): boolean {
  if (neededTris > MAX_TRI_CAPACITY) {
    return false;
  }
  let nextCap = state.triCapacity > 0 ? state.triCapacity : INITIAL_TRI_CAPACITY;
  while (nextCap < neededTris) {
    nextCap *= 2;
    if (nextCap > MAX_TRI_CAPACITY) {
      nextCap = MAX_TRI_CAPACITY;
      break;
    }
  }
  const next = new Float32Array(nextCap * 6);
  const nextIsRectHead = new Uint8Array(nextCap);
  if (state.triCount > 0) {
    next.set(state.triCoords.subarray(0, state.triCount * 6));
    nextIsRectHead.set(state.triIsRectHead.subarray(0, state.triCount));
  }
  state.triCoords = next;
  state.triIsRectHead = nextIsRectHead;
  state.triCapacity = nextCap;
  return true;
}

function growRuns(state: FastBatchState, neededRuns: number): boolean {
  if (neededRuns > MAX_RUN_CAPACITY) {
    return false;
  }
  let nextCap = state.runCapacity > 0 ? state.runCapacity : INITIAL_RUN_CAPACITY;
  while (nextCap < neededRuns) {
    nextCap *= 2;
    if (nextCap > MAX_RUN_CAPACITY) {
      nextCap = MAX_RUN_CAPACITY;
      break;
    }
  }
  const nextEnd = new Int32Array(nextCap);
  const nextColor = new Uint32Array(nextCap);
  const nextAlpha = new Float64Array(nextCap);
  const nextHasRect = new Uint8Array(nextCap);
  if (state.runCount > 0) {
    nextEnd.set(state.runTriEnd.subarray(0, state.runCount));
    nextColor.set(state.runColor.subarray(0, state.runCount));
    nextAlpha.set(state.runAlpha.subarray(0, state.runCount));
    nextHasRect.set(state.runHasRect.subarray(0, state.runCount));
  }
  state.runTriEnd = nextEnd;
  state.runColor = nextColor;
  state.runAlpha = nextAlpha;
  state.runHasRect = nextHasRect;
  state.runCapacity = nextCap;
  return true;
}

function growSegs(state: FastBatchState, neededSegs: number): boolean {
  if (neededSegs > MAX_SEG_CAPACITY) {
    return false;
  }
  let nextCap = state.segCapacity > 0 ? state.segCapacity : INITIAL_SEG_CAPACITY;
  while (nextCap < neededSegs) {
    nextCap *= 2;
    if (nextCap > MAX_SEG_CAPACITY) {
      nextCap = MAX_SEG_CAPACITY;
      break;
    }
  }
  const nextKind = new Uint8Array(nextCap);
  const nextStart = new Int32Array(nextCap);
  const nextEnd = new Int32Array(nextCap);
  if (state.segCount > 0) {
    nextKind.set(state.segKind.subarray(0, state.segCount));
    nextStart.set(state.segStart.subarray(0, state.segCount));
    nextEnd.set(state.segEnd.subarray(0, state.segCount));
  }
  state.segKind = nextKind;
  state.segStart = nextStart;
  state.segEnd = nextEnd;
  state.segCapacity = nextCap;
  return true;
}

function commitFastRunSlow(state: FastBatchState, nextTriCount: number): boolean {
  const segCount = state.segCount;
  const color = state.curFillColor;
  const alpha = state.curFillAlpha;

  if (segCount > 0 && state.segKind[segCount - 1] === SEG_FAST) {
    const lastRun = state.runCount - 1;
    if (lastRun >= 0 && state.runColor[lastRun] === color) {
      const prevAlpha = state.runAlpha[lastRun]!;
      if (alpha === prevAlpha || (alpha !== alpha && prevAlpha !== prevAlpha)) {
        state.runTriEnd[lastRun] = nextTriCount;
        state.activeFastRun = lastRun;
        return true;
      }
    }

    const r = state.runCount;
    if (r >= state.runCapacity && !growRuns(state, r + 1)) {
      return false;
    }
    state.runColor[r] = color;
    state.runAlpha[r] = alpha;
    state.runTriEnd[r] = nextTriCount;
    state.runHasRect[r] = 0;
    state.runCount = r + 1;
    state.segEnd[segCount - 1] = r + 1;
    state.activeFastRun = r;
    return true;
  }

  const r = state.runCount;
  if (r >= state.runCapacity && !growRuns(state, r + 1)) {
    return false;
  }
  if (segCount >= state.segCapacity && !growSegs(state, segCount + 1)) {
    return false;
  }
  state.runColor[r] = color;
  state.runAlpha[r] = alpha;
  state.runTriEnd[r] = nextTriCount;
  state.runHasRect[r] = 0;
  state.runCount = r + 1;

  state.segKind[segCount] = SEG_FAST;
  state.segStart[segCount] = r;
  state.segEnd[segCount] = r + 1;
  state.segCount = segCount + 1;
  if (state.lastWebGLSegKind !== SEG_FAST) {
    state.nonZeroSegCount += 1;
    state.lastWebGLSegKind = SEG_FAST;
  }
  state.hasFastSeg = true;
  state.activeFastRun = r;
  return true;
}

function recordZeroAreaFastRect(
  state: FastBatchState,
  x: number,
  y: number,
  width: number,
  height: number,
): boolean {
  const color = state.curFillColor;
  const alpha = state.curFillAlpha;
  const segCount = state.segCount;
  const zeroRectCmds = state.zeroRectCmds;
  if (segCount > 0 && state.segKind[segCount - 1] === SEG_ZERO_RECT) {
    const prevAlpha = state.zeroRectLastAlpha;
    if (
      state.zeroRectLastColor !== color ||
      !(alpha === prevAlpha || (alpha !== alpha && prevAlpha !== prevAlpha))
    ) {
      zeroRectCmds.push(CMD_FILL_STYLE, color, alpha);
      state.zeroRectLastColor = color;
      state.zeroRectLastAlpha = alpha;
    }
    zeroRectCmds.push(CMD_FILL_RECT, x, y, width, height);
    state.segEnd[segCount - 1] = zeroRectCmds.length;
    if (state.hasLivePath) {
      state.pathInterruptedByFast = true;
    }
    return true;
  }

  if (segCount >= state.segCapacity && !growSegs(state, segCount + 1)) {
    return false;
  }
  const cmdStart = zeroRectCmds.length;
  zeroRectCmds.push(CMD_FILL_STYLE, color, alpha, CMD_FILL_RECT, x, y, width, height);
  state.segKind[segCount] = SEG_ZERO_RECT;
  state.segStart[segCount] = cmdStart;
  state.segEnd[segCount] = zeroRectCmds.length;
  state.segCount = segCount + 1;
  state.activeFastRun = -1;
  state.zeroRectLastColor = color;
  state.zeroRectLastAlpha = alpha;
  if (state.hasLivePath) {
    state.pathInterruptedByFast = true;
  }
  return true;
}

function emitActiveLineStyle(state: FastBatchState): void {
  if (state.lineStyleKind === STYLE_SOLID) {
    state.legacyCmds.push(
      CMD_LINE_STYLE,
      state.curLineWidth,
      state.curLineColor,
      state.curLineAlpha,
    );
  } else if (state.lineStyleKind === STYLE_GRADIENT) {
    state.legacyCmds.push(
      CMD_GRADIENT_LINE_STYLE,
      state.gradLineWidth,
      state.gradLineAlpha,
      state.gradLineColorTL,
      state.gradLineColorTR,
      state.gradLineColorBL,
      state.gradLineColorBR,
    );
  }
}

function emitActiveFillStyle(state: FastBatchState): void {
  if (state.fillStyleKind === STYLE_SOLID) {
    state.legacyCmds.push(CMD_FILL_STYLE, state.curFillColor, state.curFillAlpha);
  } else if (state.fillStyleKind === STYLE_GRADIENT) {
    state.legacyCmds.push(
      CMD_GRADIENT_FILL_STYLE,
      state.gradFillAlphaTL,
      state.gradFillAlphaTR,
      state.gradFillAlphaBL,
      state.gradFillAlphaBR,
      state.gradFillColorTL,
      state.gradFillColorTR,
      state.gradFillColorBL,
      state.gradFillColorBR,
    );
  }
}

function ensureLegacySegmentOnly(state: FastBatchState): boolean {
  state.activeFastRun = -1;
  const segCount = state.segCount;
  if (segCount > 0 && state.segKind[segCount - 1] === SEG_LEGACY) {
    return true;
  }
  if (segCount >= state.segCapacity && !growSegs(state, segCount + 1)) {
    return false;
  }
  const cmdStart = state.legacyCmds.length;
  state.segKind[segCount] = SEG_LEGACY;
  state.segStart[segCount] = cmdStart;
  state.segEnd[segCount] = cmdStart;
  state.segCount = segCount + 1;
  if (state.lastWebGLSegKind !== SEG_LEGACY) {
    state.nonZeroSegCount += 1;
    state.lastWebGLSegKind = SEG_LEGACY;
  }
  state.hasLegacySeg = true;
  return true;
}

function beginLegacyCommand(state: FastBatchState): boolean {
  state.activeFastRun = -1;
  const segCount = state.segCount;
  const continuingLegacy = segCount > 0 && state.segKind[segCount - 1] === SEG_LEGACY;
  let needLine: boolean;
  let needFill: boolean;

  if (!continuingLegacy) {
    if (segCount >= state.segCapacity && !growSegs(state, segCount + 1)) {
      return false;
    }
    const cmdStart = state.legacyCmds.length;
    state.segKind[segCount] = SEG_LEGACY;
    state.segStart[segCount] = cmdStart;
    state.segEnd[segCount] = cmdStart;
    state.segCount = segCount + 1;
    if (state.lastWebGLSegKind !== SEG_LEGACY) {
      state.nonZeroSegCount += 1;
      state.lastWebGLSegKind = SEG_LEGACY;
    }
    state.hasLegacySeg = true;
    needLine = state.lineStyleKind !== STYLE_NONE;
    needFill = state.fillStyleKind !== STYLE_NONE;
  } else {
    needLine = state.legacyLineDirty && state.lineStyleKind !== STYLE_NONE;
    needFill = state.legacyFillDirty && state.fillStyleKind !== STYLE_NONE;
  }

  if (needLine) {
    emitActiveLineStyle(state);
    state.legacyLineDirty = false;
  }
  if (needFill) {
    emitActiveFillStyle(state);
    state.legacyFillDirty = false;
  }
  return true;
}

function endLegacyCommand(state: FastBatchState): void {
  if (state.segCount > 0) {
    state.segEnd[state.segCount - 1] = state.legacyCmds.length;
  }
}

function skipWsAndComments(source: string, start: number): number {
  const len = source.length;
  let i = start;
  while (i < len) {
    const ch = source.charCodeAt(i);
    if (
      ch === 32 ||
      ch === 9 ||
      ch === 10 ||
      ch === 13 ||
      ch === 11 ||
      ch === 12 ||
      ch === 160
    ) {
      i += 1;
      continue;
    }
    if (ch === 47 && i + 1 < len) {
      const next = source.charCodeAt(i + 1);
      if (next === 47) {
        i += 2;
        while (i < len) {
          const c = source.charCodeAt(i);
          i += 1;
          if (c === 10 || c === 13) {
            break;
          }
        }
        continue;
      }
      if (next === 42) {
        const end = source.indexOf('*/', i + 2);
        if (end === -1) {
          return -1;
        }
        i = end + 2;
        continue;
      }
    }
    break;
  }
  return i;
}

/**
 * Scans a parameter list starting at `openParenIdx` (`(`) and returns the matching `)` index
 * ONLY if the parameter list contains strictly side-effect-free simple identifiers (no default
 * initializers `=`, no object/array destructuring `{`/`[`, no nested calls `(`, and no string
 * or template literals). Any other construct fails closed and returns `-1`.
 */
function findSimpleParamsClosingParen(source: string, openParenIdx: number): number {
  const len = source.length;
  let i = openParenIdx + 1;
  while (i < len) {
    const ch = source.charCodeAt(i);
    if (ch === 47 && i + 1 < len) {
      const next = source.charCodeAt(i + 1);
      if (next === 47 || next === 42) {
        const skipped = skipWsAndComments(source, i);
        if (skipped === -1) {
          return -1;
        }
        i = skipped;
        continue;
      }
    }
    if (ch === 41) {
      return i;
    }
    // Fail closed on default parameter initializers (=), destructuring ({ / [),
    // nested expressions ((), or any string / template literal (', ", `)
    if (
      ch === 61 ||
      ch === 123 ||
      ch === 91 ||
      ch === 40 ||
      ch === 96 ||
      ch === 39 ||
      ch === 34 ||
      ch === 59 ||
      ch === 58 ||
      ch === 63
    ) {
      return -1;
    }
    i += 1;
  }
  return -1;
}

function isIdentPartCode(ch: number): boolean {
  return (
    (ch >= 48 && ch <= 57) ||
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    ch === 95 ||
    ch === 36
  );
}

function isNoopOnBatch(fn: unknown): boolean {
  if (fn === undefined || fn === null) {
    return true;
  }
  if (typeof fn !== 'function') {
    return false;
  }
  const cached = NOOP_ON_BATCH_CACHE.get(fn);
  if (cached !== undefined) {
    return cached;
  }
  let isNoop = false;
  try {
    const source = Function.prototype.toString.call(fn);
    const len = source.length;
    let i = skipWsAndComments(source, 0);
    let bodyOpenIdx = -1;

    // Reject async functions / async arrows (they allocate and return a Promise)
    if (
      i !== -1 &&
      i + 5 <= len &&
      source.startsWith('async', i) &&
      (i + 5 === len || !isIdentPartCode(source.charCodeAt(i + 5)))
    ) {
      const afterAsync = skipWsAndComments(source, i + 5);
      if (
        afterAsync === -1 ||
        afterAsync + 1 >= len ||
        source.charCodeAt(afterAsync) !== 61 ||
        source.charCodeAt(afterAsync + 1) !== 62
      ) {
        i = -1;
      }
    }

    while (i !== -1 && i < len) {
      const ch = source.charCodeAt(i);
      if (ch === 47 && i + 1 < len) {
        const next = source.charCodeAt(i + 1);
        if (next === 47 || next === 42) {
          i = skipWsAndComments(source, i);
          continue;
        }
      }
      if (ch === 40) {
        const closeParen = findSimpleParamsClosingParen(source, i);
        if (closeParen === -1) {
          break;
        }
        let afterParen = skipWsAndComments(source, closeParen + 1);
        if (afterParen === -1) {
          break;
        }
        if (
          afterParen + 1 < len &&
          source.charCodeAt(afterParen) === 61 &&
          source.charCodeAt(afterParen + 1) === 62
        ) {
          afterParen = skipWsAndComments(source, afterParen + 2);
          if (afterParen === -1) {
            break;
          }
        }
        if (afterParen < len && source.charCodeAt(afterParen) === 123) {
          bodyOpenIdx = afterParen;
        }
        break;
      }
      if (ch === 61 && i + 1 < len && source.charCodeAt(i + 1) === 62) {
        const afterArrow = skipWsAndComments(source, i + 2);
        if (afterArrow !== -1 && afterArrow < len && source.charCodeAt(afterArrow) === 123) {
          bodyOpenIdx = afterArrow;
        }
        break;
      }
      // Fail closed on computed names, generators (*), literals, blocks, or unexpected operators
      if (
        ch === 123 ||
        ch === 91 ||
        ch === 42 ||
        ch === 61 ||
        ch === 96 ||
        ch === 39 ||
        ch === 34 ||
        ch === 59
      ) {
        break;
      }
      i += 1;
    }

    if (bodyOpenIdx !== -1) {
      const afterBody = skipWsAndComments(source, bodyOpenIdx + 1);
      if (afterBody !== -1 && afterBody < len && source.charCodeAt(afterBody) === 125) {
        const afterClose = skipWsAndComments(source, afterBody + 1);
        isNoop = afterClose === len;
      }
    }
  } catch {
    isNoop = false;
  }
  NOOP_ON_BATCH_CACHE.set(fn, isNoop);
  return isNoop;
}

const STANDARD_SHOULD_FLUSH_MIN_RE =
  /^\s*(?:function(?:\s+[A-Za-z_$][A-Za-z0-9_$]*)?|shouldFlush)\s*\(\s*(?!undefined\b)([A-Za-z_$][A-Za-z0-9_$]*)\s*\)\s*\{\s*(?:return\s+(?:\1\s*===\s*(?:undefined|void\s+0|void\s*\(\s*0\s*\))|(?:undefined|void\s+0|void\s*\(\s*0\s*\))\s*===\s*\1)\s*&&\s*\(\s*\1\s*=\s*0\s*\)\s*,\s*|(?:\1\s*===\s*(?:undefined|void\s+0|void\s*\(\s*0\s*\))|(?:undefined|void\s+0|void\s*\(\s*0\s*\))\s*===\s*\1)\s*&&\s*\(\s*\1\s*=\s*0\s*\)\s*;\s*return\s+)(?:\(\s*this\.vertexCount\s*\+\s*\1\s*>\s*this\.vertexCapacity\s*\)|this\.vertexCount\s*\+\s*\1\s*>\s*this\.vertexCapacity)\s*;?\s*\}\s*$/;

const STANDARD_SHOULD_FLUSH_DEV_RE =
  /^\s*(?:function(?:\s+[A-Za-z_$][A-Za-z0-9_$]*)?|shouldFlush)\s*\(\s*(?!undefined\b)([A-Za-z_$][A-Za-z0-9_$]*)\s*\)\s*\{\s*if\s*\(\s*(?:\1\s*===\s*(?:undefined|void\s+0|void\s*\(\s*0\s*\))|(?:undefined|void\s+0|void\s*\(\s*0\s*\))\s*===\s*\1)\s*\)\s*(?:\{\s*\1\s*=\s*0\s*;?\s*\}|\1\s*=\s*0\s*;)\s*return(?:\s+this\.vertexCount\s*\+\s*\1\s*>\s*this\.vertexCapacity|\s*\(\s*this\.vertexCount\s*\+\s*\1\s*>\s*this\.vertexCapacity\s*\))\s*;?\s*\}\s*$/;

const STANDARD_SHOULD_FLUSH_SHORT_RE =
  /^\s*(?:function(?:\s+[A-Za-z_$][A-Za-z0-9_$]*)?|shouldFlush)\s*\(\s*(?!undefined\b)([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*=\s*0)?\s*\)\s*\{\s*return(?:\s+this\.vertexCount\s*\+\s*\1\s*>\s*this\.vertexCapacity|\s*\(\s*this\.vertexCount\s*\+\s*\1\s*>\s*this\.vertexCapacity\s*\))\s*;?\s*\}\s*$/;

function isStandardShouldFlush(fn: unknown): boolean {
  if (typeof fn !== 'function') {
    return false;
  }
  const cached = STANDARD_SHOULD_FLUSH_CACHE.get(fn);
  if (cached !== undefined) {
    return cached;
  }
  let standard = false;
  try {
    const source = Function.prototype.toString.call(fn);
    if (source.length <= 512) {
      standard =
        STANDARD_SHOULD_FLUSH_MIN_RE.test(source) ||
        STANDARD_SHOULD_FLUSH_DEV_RE.test(source) ||
        STANDARD_SHOULD_FLUSH_SHORT_RE.test(source);
    }
  } catch {
    standard = false;
  }
  STANDARD_SHOULD_FLUSH_CACHE.set(fn, standard);
  return standard;
}

function hasCompatibleMultiPipelineAttributes(shader: FastPipelineShader): boolean {
  if (shader.vertexSize !== undefined && shader.vertexSize !== 28) {
    return false;
  }
  const attrs = shader.attributes;
  if (attrs === undefined) {
    return true;
  }
  if (!Array.isArray(attrs) || attrs.length !== 5) {
    return false;
  }

  const a0 = attrs[0] as FastPipelineShaderAttribute | null | undefined;
  const a1 = attrs[1] as FastPipelineShaderAttribute | null | undefined;
  const a2 = attrs[2] as FastPipelineShaderAttribute | null | undefined;
  const a3 = attrs[3] as FastPipelineShaderAttribute | null | undefined;
  const a4 = attrs[4] as FastPipelineShaderAttribute | null | undefined;

  if (
    !a0 || typeof a0 !== 'object' ||
    !a1 || typeof a1 !== 'object' ||
    !a2 || typeof a2 !== 'object' ||
    !a3 || typeof a3 !== 'object' ||
    !a4 || typeof a4 !== 'object'
  ) {
    return false;
  }

  if (
    a0.name !== 'inPosition' ||
    (a0.size !== undefined && a0.size !== 2) ||
    (a0.type !== undefined && a0.type !== GL_FLOAT) ||
    (a0.offset !== undefined && a0.offset !== 0)
  ) {
    return false;
  }
  if (
    a1.name !== 'inTexCoord' ||
    (a1.size !== undefined && a1.size !== 2) ||
    (a1.type !== undefined && a1.type !== GL_FLOAT) ||
    (a1.offset !== undefined && a1.offset !== 8)
  ) {
    return false;
  }
  if (
    a2.name !== 'inTexId' ||
    (a2.size !== undefined && a2.size !== 1) ||
    (a2.type !== undefined && a2.type !== GL_FLOAT) ||
    (a2.offset !== undefined && a2.offset !== 16)
  ) {
    return false;
  }
  if (
    a3.name !== 'inTintEffect' ||
    (a3.size !== undefined && a3.size !== 1) ||
    (a3.type !== undefined && a3.type !== GL_FLOAT) ||
    (a3.offset !== undefined && a3.offset !== 20)
  ) {
    return false;
  }
  if (
    a4.name !== 'inTint' ||
    (a4.size !== undefined && a4.size !== 4 && a4.size !== 1) ||
    (a4.type !== undefined && a4.type !== GL_UNSIGNED_BYTE) ||
    (a4.normalized !== undefined && a4.normalized !== true) ||
    (a4.offset !== undefined && a4.offset !== 24)
  ) {
    return false;
  }

  return true;
}

function isCompatibleFastPipeline(pipeline: unknown): pipeline is FastWebGLPipeline {
  if (pipeline === null || typeof pipeline !== 'object') {
    return false;
  }
  const p = pipeline as Partial<FastWebGLPipeline>;
  if (
    !(p.vertexViewF32 instanceof Float32Array) ||
    !(p.vertexViewU32 instanceof Uint32Array)
  ) {
    return false;
  }
  if (p.topology !== undefined && p.topology !== GL_TRIANGLES) {
    return false;
  }
  const shader = p.currentShader;
  if (
    shader === null ||
    shader === undefined ||
    typeof shader !== 'object' ||
    shader.vertexComponentCount !== 7 ||
    !hasCompatibleMultiPipelineAttributes(shader)
  ) {
    return false;
  }
  const capacity = p.vertexCapacity;
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 3) {
    return false;
  }
  const minSlots = capacity * 7;
  if (p.vertexViewF32.length < minSlots || p.vertexViewU32.length < minSlots) {
    return false;
  }
  if (
    typeof p.vertexCount !== 'number' ||
    !Number.isInteger(p.vertexCount) ||
    p.vertexCount < 0 ||
    p.vertexCount > capacity
  ) {
    return false;
  }
  if (
    typeof p.shouldFlush !== 'function' ||
    typeof p.flush !== 'function' ||
    typeof p.setTexture2D !== 'function'
  ) {
    return false;
  }
  return isNoopOnBatch(p.onBatch);
}

/**
 * Matches Phaser `Utils.getTintAppendFloatAlpha(rgb, alpha)` across the valid `[0, 1]` range,
 * while clamping out-of-range (`< 0`, `> 1`, `NaN`) alpha inputs to `[0, 1]` to prevent
 * 8-bit unsigned wraparound overflow/underflow.
 */
function packTint(rgb: number, alpha: number): number {
  const clamped = alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
  const ua = ((clamped * 255) | 0) & 0xff;
  return (((ua << 24) | (rgb & 0xffffff)) >>> 0);
}

function copyMatrixLike(dst: ScratchMatrix, src: Matrix2DLike | null | undefined): void {
  if (!src) {
    dst.a = 1;
    dst.b = 0;
    dst.c = 0;
    dst.d = 1;
    dst.e = 0;
    dst.f = 0;
    return;
  }
  const raw = src.matrix;
  if (raw !== undefined && raw.length >= 6) {
    dst.a = raw[0] ?? 1;
    dst.b = raw[1] ?? 0;
    dst.c = raw[2] ?? 0;
    dst.d = raw[3] ?? 1;
    dst.e = raw[4] ?? 0;
    dst.f = raw[5] ?? 0;
    return;
  }
  dst.a = src.a ?? 1;
  dst.b = src.b ?? 0;
  dst.c = src.c ?? 0;
  dst.d = src.d ?? 1;
  dst.e = src.e ?? 0;
  dst.f = src.f ?? 0;
}

function computeCalcMatrix(
  src: MutablePhaserGraphicsLike,
  camera: CameraLike,
  parentMatrix: Matrix2DLike | null | undefined,
  out: ScratchMatrix,
): void {
  const spriteMat = SCRATCH_SPRITE_MAT;
  const camMat = SCRATCH_CAM_MAT;

  const sx = typeof src.scaleX === 'number' ? src.scaleX : 1;
  const sy = typeof src.scaleY === 'number' ? src.scaleY : 1;
  const rot = typeof src.rotation === 'number' ? src.rotation : 0;
  const posX = typeof src.x === 'number' ? src.x : 0;
  const posY = typeof src.y === 'number' ? src.y : 0;

  if (rot === 0) {
    spriteMat.a = sx;
    spriteMat.b = 0;
    spriteMat.c = 0;
    spriteMat.d = sy;
  } else {
    const sin = Math.sin(rot);
    const cos = Math.cos(rot);
    spriteMat.a = cos * sx;
    spriteMat.b = sin * sx;
    spriteMat.c = -sin * sy;
    spriteMat.d = cos * sy;
  }
  spriteMat.e = posX;
  spriteMat.f = posY;

  copyMatrixLike(camMat, camera.matrix);

  const scrollX = typeof camera.scrollX === 'number' ? camera.scrollX : 0;
  const scrollY = typeof camera.scrollY === 'number' ? camera.scrollY : 0;
  const factorX = typeof src.scrollFactorX === 'number' ? src.scrollFactorX : 1;
  const factorY = typeof src.scrollFactorY === 'number' ? src.scrollFactorY : 1;

  if (parentMatrix) {
    const offsetX = -scrollX * factorX;
    const offsetY = -scrollY * factorY;
    copyMatrixLike(SCRATCH_PARENT_MAT, parentMatrix);

    const a0 = camMat.a;
    const b0 = camMat.b;
    const c0 = camMat.c;
    const d0 = camMat.d;
    const tx0 = camMat.e;
    const ty0 = camMat.f;

    const pse = offsetX * a0 + offsetY * c0 + tx0;
    const psf = offsetX * b0 + offsetY * d0 + ty0;

    const a1 = SCRATCH_PARENT_MAT.a;
    const b1 = SCRATCH_PARENT_MAT.b;
    const c1 = SCRATCH_PARENT_MAT.c;
    const d1 = SCRATCH_PARENT_MAT.d;
    const tx1 = SCRATCH_PARENT_MAT.e;
    const ty1 = SCRATCH_PARENT_MAT.f;

    camMat.a = a1 * a0 + b1 * c0;
    camMat.b = a1 * b0 + b1 * d0;
    camMat.c = c1 * a0 + d1 * c0;
    camMat.d = c1 * b0 + d1 * d0;
    camMat.e = tx1 * a0 + ty1 * c0 + pse;
    camMat.f = tx1 * b0 + ty1 * d0 + psf;

    spriteMat.e = posX;
    spriteMat.f = posY;
  } else {
    spriteMat.e -= scrollX * factorX;
    spriteMat.f -= scrollY * factorY;
  }

  const localA = camMat.a;
  const localB = camMat.b;
  const localC = camMat.c;
  const localD = camMat.d;
  const localE = camMat.e;
  const localF = camMat.f;

  const sourceA = spriteMat.a;
  const sourceB = spriteMat.b;
  const sourceC = spriteMat.c;
  const sourceD = spriteMat.d;
  const sourceE = spriteMat.e;
  const sourceF = spriteMat.f;

  out.a = sourceA * localA + sourceB * localC;
  out.b = sourceA * localB + sourceB * localD;
  out.c = sourceC * localA + sourceD * localC;
  out.d = sourceC * localB + sourceD * localD;
  out.e = sourceE * localA + sourceF * localC + localE;
  out.f = sourceE * localB + sourceF * localD + localF;
}

function emitPureTrisIdentity(
  coords: Float32Array,
  f32: Float32Array,
  u32: Uint32Array,
  cOff: number,
  cEnd: number,
  vOff: number,
  unit: number,
  packedTint: number,
): void {
  while (cOff < cEnd) {
    f32[vOff] = coords[cOff]!;
    f32[vOff + 1] = coords[cOff + 1]!;
    f32[vOff + 2] = 0;
    f32[vOff + 3] = 0;
    f32[vOff + 4] = unit;
    f32[vOff + 5] = 2;
    u32[vOff + 6] = packedTint;

    f32[vOff + 7] = coords[cOff + 2]!;
    f32[vOff + 8] = coords[cOff + 3]!;
    f32[vOff + 9] = 0;
    f32[vOff + 10] = 1;
    f32[vOff + 11] = unit;
    f32[vOff + 12] = 2;
    u32[vOff + 13] = packedTint;

    f32[vOff + 14] = coords[cOff + 4]!;
    f32[vOff + 15] = coords[cOff + 5]!;
    f32[vOff + 16] = 1;
    f32[vOff + 17] = 1;
    f32[vOff + 18] = unit;
    f32[vOff + 19] = 2;
    u32[vOff + 20] = packedTint;

    cOff += 6;
    vOff += 21;
  }
}

function emitPureTrisAxisAligned(
  coords: Float32Array,
  f32: Float32Array,
  u32: Uint32Array,
  cOff: number,
  cEnd: number,
  vOff: number,
  unit: number,
  packedTint: number,
  a: number,
  d: number,
  e: number,
  f: number,
): void {
  while (cOff < cEnd) {
    f32[vOff] = coords[cOff]! * a + e;
    f32[vOff + 1] = coords[cOff + 1]! * d + f;
    f32[vOff + 2] = 0;
    f32[vOff + 3] = 0;
    f32[vOff + 4] = unit;
    f32[vOff + 5] = 2;
    u32[vOff + 6] = packedTint;

    f32[vOff + 7] = coords[cOff + 2]! * a + e;
    f32[vOff + 8] = coords[cOff + 3]! * d + f;
    f32[vOff + 9] = 0;
    f32[vOff + 10] = 1;
    f32[vOff + 11] = unit;
    f32[vOff + 12] = 2;
    u32[vOff + 13] = packedTint;

    f32[vOff + 14] = coords[cOff + 4]! * a + e;
    f32[vOff + 15] = coords[cOff + 5]! * d + f;
    f32[vOff + 16] = 1;
    f32[vOff + 17] = 1;
    f32[vOff + 18] = unit;
    f32[vOff + 19] = 2;
    u32[vOff + 20] = packedTint;

    cOff += 6;
    vOff += 21;
  }
}

function emitPureTrisAffine(
  coords: Float32Array,
  f32: Float32Array,
  u32: Uint32Array,
  cOff: number,
  cEnd: number,
  vOff: number,
  unit: number,
  packedTint: number,
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
): void {
  while (cOff < cEnd) {
    const x0 = coords[cOff]!;
    const y0 = coords[cOff + 1]!;
    const x1 = coords[cOff + 2]!;
    const y1 = coords[cOff + 3]!;
    const x2 = coords[cOff + 4]!;
    const y2 = coords[cOff + 5]!;
    cOff += 6;

    f32[vOff] = x0 * a + y0 * c + e;
    f32[vOff + 1] = x0 * b + y0 * d + f;
    f32[vOff + 2] = 0;
    f32[vOff + 3] = 0;
    f32[vOff + 4] = unit;
    f32[vOff + 5] = 2;
    u32[vOff + 6] = packedTint;

    f32[vOff + 7] = x1 * a + y1 * c + e;
    f32[vOff + 8] = x1 * b + y1 * d + f;
    f32[vOff + 9] = 0;
    f32[vOff + 10] = 1;
    f32[vOff + 11] = unit;
    f32[vOff + 12] = 2;
    u32[vOff + 13] = packedTint;

    f32[vOff + 14] = x2 * a + y2 * c + e;
    f32[vOff + 15] = x2 * b + y2 * d + f;
    f32[vOff + 16] = 1;
    f32[vOff + 17] = 1;
    f32[vOff + 18] = unit;
    f32[vOff + 19] = 2;
    u32[vOff + 20] = packedTint;

    vOff += 21;
  }
}

function emitRectMixedIdentity(
  coords: Float32Array,
  triKinds: Uint8Array,
  f32: Float32Array,
  u32: Uint32Array,
  tIdx: number,
  tEnd: number,
  cOff: number,
  vOff: number,
  unit: number,
  packedTint: number,
): void {
  while (tIdx < tEnd) {
    if (triKinds[tIdx] === TRI_KIND_RECT_HEAD && tIdx + 1 < tEnd) {
      const x0 = coords[cOff]!;
      const y0 = coords[cOff + 1]!;
      const x1 = coords[cOff + 4]!;
      const y1 = coords[cOff + 5]!;
      cOff += 12;
      tIdx += 2;

      f32[vOff] = x0;
      f32[vOff + 1] = y0;
      f32[vOff + 2] = 0;
      f32[vOff + 3] = 0;
      f32[vOff + 4] = unit;
      f32[vOff + 5] = 2;
      u32[vOff + 6] = packedTint;

      f32[vOff + 7] = x0;
      f32[vOff + 8] = y1;
      f32[vOff + 9] = 0;
      f32[vOff + 10] = 1;
      f32[vOff + 11] = unit;
      f32[vOff + 12] = 2;
      u32[vOff + 13] = packedTint;

      f32[vOff + 14] = x1;
      f32[vOff + 15] = y1;
      f32[vOff + 16] = 1;
      f32[vOff + 17] = 1;
      f32[vOff + 18] = unit;
      f32[vOff + 19] = 2;
      u32[vOff + 20] = packedTint;

      f32[vOff + 21] = x0;
      f32[vOff + 22] = y0;
      f32[vOff + 23] = 0;
      f32[vOff + 24] = 0;
      f32[vOff + 25] = unit;
      f32[vOff + 26] = 2;
      u32[vOff + 27] = packedTint;

      f32[vOff + 28] = x1;
      f32[vOff + 29] = y1;
      f32[vOff + 30] = 1;
      f32[vOff + 31] = 1;
      f32[vOff + 32] = unit;
      f32[vOff + 33] = 2;
      u32[vOff + 34] = packedTint;

      f32[vOff + 35] = x1;
      f32[vOff + 36] = y0;
      f32[vOff + 37] = 1;
      f32[vOff + 38] = 0;
      f32[vOff + 39] = unit;
      f32[vOff + 40] = 2;
      u32[vOff + 41] = packedTint;

      vOff += 42;
    } else {
      const isRectTail = triKinds[tIdx] === TRI_KIND_RECT_TAIL;
      tIdx += 1;

      f32[vOff] = coords[cOff]!;
      f32[vOff + 1] = coords[cOff + 1]!;
      f32[vOff + 2] = 0;
      f32[vOff + 3] = 0;
      f32[vOff + 4] = unit;
      f32[vOff + 5] = 2;
      u32[vOff + 6] = packedTint;

      f32[vOff + 7] = coords[cOff + 2]!;
      f32[vOff + 8] = coords[cOff + 3]!;
      f32[vOff + 9] = isRectTail ? 1 : 0;
      f32[vOff + 10] = 1;
      f32[vOff + 11] = unit;
      f32[vOff + 12] = 2;
      u32[vOff + 13] = packedTint;

      f32[vOff + 14] = coords[cOff + 4]!;
      f32[vOff + 15] = coords[cOff + 5]!;
      f32[vOff + 16] = 1;
      f32[vOff + 17] = isRectTail ? 0 : 1;
      f32[vOff + 18] = unit;
      f32[vOff + 19] = 2;
      u32[vOff + 20] = packedTint;

      cOff += 6;
      vOff += 21;
    }
  }
}

function emitRectMixedAxisAligned(
  coords: Float32Array,
  triKinds: Uint8Array,
  f32: Float32Array,
  u32: Uint32Array,
  tIdx: number,
  tEnd: number,
  cOff: number,
  vOff: number,
  unit: number,
  packedTint: number,
  a: number,
  d: number,
  e: number,
  f: number,
): void {
  while (tIdx < tEnd) {
    if (triKinds[tIdx] === TRI_KIND_RECT_HEAD && tIdx + 1 < tEnd) {
      const tx0 = coords[cOff]! * a + e;
      const ty0 = coords[cOff + 1]! * d + f;
      const tx1 = coords[cOff + 4]! * a + e;
      const ty1 = coords[cOff + 5]! * d + f;
      cOff += 12;
      tIdx += 2;

      f32[vOff] = tx0;
      f32[vOff + 1] = ty0;
      f32[vOff + 2] = 0;
      f32[vOff + 3] = 0;
      f32[vOff + 4] = unit;
      f32[vOff + 5] = 2;
      u32[vOff + 6] = packedTint;

      f32[vOff + 7] = tx0;
      f32[vOff + 8] = ty1;
      f32[vOff + 9] = 0;
      f32[vOff + 10] = 1;
      f32[vOff + 11] = unit;
      f32[vOff + 12] = 2;
      u32[vOff + 13] = packedTint;

      f32[vOff + 14] = tx1;
      f32[vOff + 15] = ty1;
      f32[vOff + 16] = 1;
      f32[vOff + 17] = 1;
      f32[vOff + 18] = unit;
      f32[vOff + 19] = 2;
      u32[vOff + 20] = packedTint;

      f32[vOff + 21] = tx0;
      f32[vOff + 22] = ty0;
      f32[vOff + 23] = 0;
      f32[vOff + 24] = 0;
      f32[vOff + 25] = unit;
      f32[vOff + 26] = 2;
      u32[vOff + 27] = packedTint;

      f32[vOff + 28] = tx1;
      f32[vOff + 29] = ty1;
      f32[vOff + 30] = 1;
      f32[vOff + 31] = 1;
      f32[vOff + 32] = unit;
      f32[vOff + 33] = 2;
      u32[vOff + 34] = packedTint;

      f32[vOff + 35] = tx1;
      f32[vOff + 36] = ty0;
      f32[vOff + 37] = 1;
      f32[vOff + 38] = 0;
      f32[vOff + 39] = unit;
      f32[vOff + 40] = 2;
      u32[vOff + 41] = packedTint;

      vOff += 42;
    } else {
      const x0 = coords[cOff]!;
      const y0 = coords[cOff + 1]!;
      const x1 = coords[cOff + 2]!;
      const y1 = coords[cOff + 3]!;
      const x2 = coords[cOff + 4]!;
      const y2 = coords[cOff + 5]!;
      cOff += 6;

      const isRectTail = triKinds[tIdx] === TRI_KIND_RECT_TAIL;
      tIdx += 1;

      f32[vOff] = x0 * a + e;
      f32[vOff + 1] = y0 * d + f;
      f32[vOff + 2] = 0;
      f32[vOff + 3] = 0;
      f32[vOff + 4] = unit;
      f32[vOff + 5] = 2;
      u32[vOff + 6] = packedTint;

      f32[vOff + 7] = x1 * a + e;
      f32[vOff + 8] = y1 * d + f;
      f32[vOff + 9] = isRectTail ? 1 : 0;
      f32[vOff + 10] = 1;
      f32[vOff + 11] = unit;
      f32[vOff + 12] = 2;
      u32[vOff + 13] = packedTint;

      f32[vOff + 14] = x2 * a + e;
      f32[vOff + 15] = y2 * d + f;
      f32[vOff + 16] = 1;
      f32[vOff + 17] = isRectTail ? 0 : 1;
      f32[vOff + 18] = unit;
      f32[vOff + 19] = 2;
      u32[vOff + 20] = packedTint;

      vOff += 21;
    }
  }
}

function emitRectMixedAffine(
  coords: Float32Array,
  triKinds: Uint8Array,
  f32: Float32Array,
  u32: Uint32Array,
  tIdx: number,
  tEnd: number,
  cOff: number,
  vOff: number,
  unit: number,
  packedTint: number,
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
): void {
  while (tIdx < tEnd) {
    if (triKinds[tIdx] === TRI_KIND_RECT_HEAD && tIdx + 1 < tEnd) {
      const x0 = coords[cOff]!;
      const y0 = coords[cOff + 1]!;
      const x1 = coords[cOff + 4]!;
      const y1 = coords[cOff + 5]!;
      cOff += 12;
      tIdx += 2;

      // Precompute only the 8 products and add in exact left-to-right ((x*a + y*c) + e)
      // / ((x*b + y*d) + f) order for IEEE-754 bit-exactness with single-tri emission.
      const x0a = x0 * a;
      const x0b = x0 * b;
      const x1a = x1 * a;
      const x1b = x1 * b;
      const y0c = y0 * c;
      const y0d = y0 * d;
      const y1c = y1 * c;
      const y1d = y1 * d;

      const px00 = x0a + y0c + e;
      const py00 = x0b + y0d + f;
      const px01 = x0a + y1c + e;
      const py01 = x0b + y1d + f;
      const px11 = x1a + y1c + e;
      const py11 = x1b + y1d + f;
      const px10 = x1a + y0c + e;
      const py10 = x1b + y0d + f;

      f32[vOff] = px00;
      f32[vOff + 1] = py00;
      f32[vOff + 2] = 0;
      f32[vOff + 3] = 0;
      f32[vOff + 4] = unit;
      f32[vOff + 5] = 2;
      u32[vOff + 6] = packedTint;

      f32[vOff + 7] = px01;
      f32[vOff + 8] = py01;
      f32[vOff + 9] = 0;
      f32[vOff + 10] = 1;
      f32[vOff + 11] = unit;
      f32[vOff + 12] = 2;
      u32[vOff + 13] = packedTint;

      f32[vOff + 14] = px11;
      f32[vOff + 15] = py11;
      f32[vOff + 16] = 1;
      f32[vOff + 17] = 1;
      f32[vOff + 18] = unit;
      f32[vOff + 19] = 2;
      u32[vOff + 20] = packedTint;

      f32[vOff + 21] = px00;
      f32[vOff + 22] = py00;
      f32[vOff + 23] = 0;
      f32[vOff + 24] = 0;
      f32[vOff + 25] = unit;
      f32[vOff + 26] = 2;
      u32[vOff + 27] = packedTint;

      f32[vOff + 28] = px11;
      f32[vOff + 29] = py11;
      f32[vOff + 30] = 1;
      f32[vOff + 31] = 1;
      f32[vOff + 32] = unit;
      f32[vOff + 33] = 2;
      u32[vOff + 34] = packedTint;

      f32[vOff + 35] = px10;
      f32[vOff + 36] = py10;
      f32[vOff + 37] = 1;
      f32[vOff + 38] = 0;
      f32[vOff + 39] = unit;
      f32[vOff + 40] = 2;
      u32[vOff + 41] = packedTint;

      vOff += 42;
    } else {
      const x0 = coords[cOff]!;
      const y0 = coords[cOff + 1]!;
      const x1 = coords[cOff + 2]!;
      const y1 = coords[cOff + 3]!;
      const x2 = coords[cOff + 4]!;
      const y2 = coords[cOff + 5]!;
      cOff += 6;

      const isRectTail = triKinds[tIdx] === TRI_KIND_RECT_TAIL;
      tIdx += 1;

      f32[vOff] = x0 * a + y0 * c + e;
      f32[vOff + 1] = x0 * b + y0 * d + f;
      f32[vOff + 2] = 0;
      f32[vOff + 3] = 0;
      f32[vOff + 4] = unit;
      f32[vOff + 5] = 2;
      u32[vOff + 6] = packedTint;

      f32[vOff + 7] = x1 * a + y1 * c + e;
      f32[vOff + 8] = x1 * b + y1 * d + f;
      f32[vOff + 9] = isRectTail ? 1 : 0;
      f32[vOff + 10] = 1;
      f32[vOff + 11] = unit;
      f32[vOff + 12] = 2;
      u32[vOff + 13] = packedTint;

      f32[vOff + 14] = x2 * a + y2 * c + e;
      f32[vOff + 15] = x2 * b + y2 * d + f;
      f32[vOff + 16] = 1;
      f32[vOff + 17] = isRectTail ? 0 : 1;
      f32[vOff + 18] = unit;
      f32[vOff + 19] = 2;
      u32[vOff + 20] = packedTint;

      vOff += 21;
    }
  }
}

function emitFastRunRange(
  pipeline: FastWebGLPipeline,
  state: FastBatchState,
  startRun: number,
  endRun: number,
  calcMat: ScratchMatrix,
  combinedAlpha: number,
): void {
  if (startRun >= endRun) {
    return;
  }

  const a = calcMat.a;
  const b = calcMat.b;
  const c = calcMat.c;
  const d = calcMat.d;
  const e = calcMat.e;
  const f = calcMat.f;
  const isAxisAligned = b === 0 && c === 0;
  const isIdentity = isAxisAligned && a === 1 && d === 1 && e === 0 && f === 0;

  const coords = state.triCoords;
  const triKinds = state.triIsRectHead;
  const runEnds = state.runTriEnd;
  const runColors = state.runColor;
  const runAlphas = state.runAlpha;
  const runHasRect = state.runHasRect;
  const capacity = pipeline.vertexCapacity;
  const standardShouldFlush = isStandardShouldFlush(pipeline.shouldFlush);

  let triCursor = startRun === 0 ? 0 : runEnds[startRun - 1]!;
  let vCount = pipeline.vertexCount;
  let batch = pipeline.currentBatch;
  let unit = batch ? pipeline.currentUnit : 0;
  let f32 = pipeline.vertexViewF32;
  let u32 = pipeline.vertexViewU32;
  let availTris = ((capacity - vCount) / 3) | 0;
  let dirty = false;

  for (let r = startRun; r < endRun; r += 1) {
    const runEnd = runEnds[r]!;
    if (triCursor >= runEnd) {
      continue;
    }

    const effAlpha = combinedAlpha === 1 ? runAlphas[r]! : runAlphas[r]! * combinedAlpha;
    const packedTint = packTint(runColors[r]!, effAlpha);
    const hasRect = runHasRect[r] !== 0;

    while (triCursor < runEnd) {
      if (standardShouldFlush) {
        if (availTris <= 0) {
          if (dirty) {
            pipeline.vertexCount = vCount;
            if (batch) {
              batch.count = vCount - batch.start;
            }
            dirty = false;
          }
          pipeline.flush();
          vCount = pipeline.vertexCount;
          batch = pipeline.currentBatch;
          if (batch) {
            unit = pipeline.currentUnit;
          }
          f32 = pipeline.vertexViewF32;
          u32 = pipeline.vertexViewU32;
          availTris = ((capacity - vCount) / 3) | 0;
        }
        if (!batch) {
          if (dirty) {
            pipeline.vertexCount = vCount;
            dirty = false;
          }
          unit = pipeline.setTexture2D(undefined);
          vCount = pipeline.vertexCount;
          batch = pipeline.currentBatch;
          f32 = pipeline.vertexViewF32;
          u32 = pipeline.vertexViewU32;
          availTris = ((capacity - vCount) / 3) | 0;
        }
        if (availTris <= 0) {
          return;
        }
      } else {
        if (dirty) {
          pipeline.vertexCount = vCount;
          if (batch) {
            batch.count = vCount - batch.start;
          }
          dirty = false;
        }
        if (pipeline.shouldFlush(3) || pipeline.vertexCount + 3 > capacity) {
          pipeline.flush();
        }
        batch = pipeline.currentBatch;
        if (!batch) {
          unit = pipeline.setTexture2D(undefined);
          batch = pipeline.currentBatch;
        } else {
          unit = pipeline.currentUnit;
        }
        vCount = pipeline.vertexCount;
        f32 = pipeline.vertexViewF32;
        u32 = pipeline.vertexViewU32;
        availTris = ((capacity - vCount) / 3) | 0;
        if (availTris <= 0) {
          return;
        }
      }

      const remaining = runEnd - triCursor;
      const chunkTris = remaining < availTris ? remaining : availTris;

      const cOff = triCursor * 6;
      const vOff = vCount * 7;

      if (!hasRect) {
        const cEnd = cOff + chunkTris * 6;
        if (isIdentity) {
          emitPureTrisIdentity(coords, f32, u32, cOff, cEnd, vOff, unit, packedTint);
        } else if (isAxisAligned) {
          emitPureTrisAxisAligned(coords, f32, u32, cOff, cEnd, vOff, unit, packedTint, a, d, e, f);
        } else {
          emitPureTrisAffine(coords, f32, u32, cOff, cEnd, vOff, unit, packedTint, a, b, c, d, e, f);
        }
      } else if (isIdentity) {
        emitRectMixedIdentity(coords, triKinds, f32, u32, triCursor, triCursor + chunkTris, cOff, vOff, unit, packedTint);
      } else if (isAxisAligned) {
        emitRectMixedAxisAligned(coords, triKinds, f32, u32, triCursor, triCursor + chunkTris, cOff, vOff, unit, packedTint, a, d, e, f);
      } else {
        emitRectMixedAffine(coords, triKinds, f32, u32, triCursor, triCursor + chunkTris, cOff, vOff, unit, packedTint, a, b, c, d, e, f);
      }

      vCount += chunkTris * 3;
      availTris -= chunkTris;
      dirty = true;
      triCursor += chunkTris;
    }
  }

  if (dirty) {
    pipeline.vertexCount = vCount;
    if (batch) {
      batch.count = vCount - batch.start;
    }
  }
}

function materializeSegmentRangeToBuffer(
  state: FastBatchState,
  startSeg: number,
  endSeg: number,
  outBuf: GraphicsCommandBuffer,
): void {
  outBuf.length = 0;

  const segKind = state.segKind;
  const segStart = state.segStart;
  const segEnd = state.segEnd;
  const runEnds = state.runTriEnd;
  const runColors = state.runColor;
  const runAlphas = state.runAlpha;
  const coords = state.triCoords;
  const triIsRectHead = state.triIsRectHead;
  const legacyCmds = state.legacyCmds;

  for (let s = startSeg; s < endSeg; s += 1) {
    const kind = segKind[s]!;
    const start = segStart[s]!;
    const end = segEnd[s]!;

    if (kind === SEG_FAST) {
      let triCursor = start === 0 ? 0 : runEnds[start - 1]!;
      for (let r = start; r < end; r += 1) {
        const triEnd = runEnds[r]!;
        if (triCursor >= triEnd) {
          continue;
        }
        outBuf.push(CMD_FILL_STYLE, runColors[r]!, runAlphas[r]!);
        let triIdx = triCursor;
        while (triIdx < triEnd) {
          const cOff = triIdx * 6;
          if (triIsRectHead[triIdx] === TRI_KIND_RECT_HEAD && triIdx + 1 < triEnd) {
            const x = coords[cOff]!;
            const y = coords[cOff + 1]!;
            const x1 = coords[cOff + 4]!;
            const y1 = coords[cOff + 5]!;
            outBuf.push(CMD_FILL_RECT, x, y, x1 - x, y1 - y);
            triIdx += 2;
          } else {
            outBuf.push(
              CMD_FILL_TRIANGLE,
              coords[cOff]!,
              coords[cOff + 1]!,
              coords[cOff + 2]!,
              coords[cOff + 3]!,
              coords[cOff + 4]!,
              coords[cOff + 5]!,
            );
            triIdx += 1;
          }
        }
        triCursor = triEnd;
      }
    } else if (kind === SEG_ZERO_RECT) {
      const zeroRectCmds = state.zeroRectCmds;
      for (let i = start; i < end; i += 1) {
        outBuf.push(zeroRectCmds[i]!);
      }
    } else {
      for (let i = start; i < end; i += 1) {
        outBuf.push(legacyCmds[i]!);
      }
    }
  }
}

function materializeAllToBuffer(
  state: FastBatchState,
  outBuf: GraphicsCommandBuffer,
): void {
  materializeSegmentRangeToBuffer(state, 0, state.segCount, outBuf);
}

function importExistingCommandBuffer(
  gfx: MutablePhaserGraphicsLike,
  state: FastBatchState,
): void {
  const existing = gfx.commandBuffer;
  const len = existing.length;
  if (len === 0) {
    return;
  }

  // First check whether the buffer only holds constructor/default style commands
  let styleOnly = true;
  let i = 0;
  while (i < len) {
    const cmd = existing[i];
    if (cmd === CMD_LINE_STYLE && i + 3 < len) {
      i += 4;
    } else if (cmd === CMD_FILL_STYLE && i + 2 < len) {
      i += 3;
    } else {
      styleOnly = false;
      break;
    }
  }

  if (styleOnly) {
    let idx = 0;
    while (idx < len) {
      const cmd = existing[idx];
      if (cmd === CMD_LINE_STYLE) {
        const lineWidth = Number(existing[idx + 1]);
        const color = (Number(existing[idx + 2]) >>> 0) & 0xffffff;
        const alpha = Number(existing[idx + 3]);
        state.lineStyleKind = STYLE_SOLID;
        state.curLineWidth = lineWidth;
        state.curLineColor = color;
        state.curLineAlpha = alpha;
        state.legacyLineDirty = true;
        gfx._lineWidth = lineWidth;
        idx += 4;
      } else {
        const color = (Number(existing[idx + 1]) >>> 0) & 0xffffff;
        const alpha = Number(existing[idx + 2]);
        state.fillStyleKind = STYLE_SOLID;
        state.curFillColor = color;
        state.curFillAlpha = alpha;
        state.legacyFillDirty = true;
        idx += 3;
      }
    }
    existing.length = 0;
    refreshCanFastWrite(state);
    return;
  }

  // General case: preserve arbitrary pre-existing commands verbatim as an initial LEGACY segment
  ensureLegacySegmentOnly(state);
  let idx = 0;
  while (idx < len) {
    const cmd = existing[idx];
    if (cmd === CMD_LINE_STYLE && idx + 3 < len) {
      const lineWidth = Number(existing[idx + 1]);
      const color = (Number(existing[idx + 2]) >>> 0) & 0xffffff;
      const alpha = Number(existing[idx + 3]);
      state.lineStyleKind = STYLE_SOLID;
      state.curLineWidth = lineWidth;
      state.curLineColor = color;
      state.curLineAlpha = alpha;
      state.legacyLineDirty = false;
      gfx._lineWidth = lineWidth;
      idx += 4;
    } else if (cmd === CMD_FILL_STYLE && idx + 2 < len) {
      const color = (Number(existing[idx + 1]) >>> 0) & 0xffffff;
      const alpha = Number(existing[idx + 2]);
      state.fillStyleKind = STYLE_SOLID;
      state.curFillColor = color;
      state.curFillAlpha = alpha;
      state.legacyFillDirty = false;
      idx += 3;
    } else if (cmd === CMD_GRADIENT_FILL_STYLE && idx + 8 < len) {
      state.fillStyleKind = STYLE_GRADIENT;
      state.gradFillAlphaTL = Number(existing[idx + 1]);
      state.gradFillAlphaTR = Number(existing[idx + 2]);
      state.gradFillAlphaBL = Number(existing[idx + 3]);
      state.gradFillAlphaBR = Number(existing[idx + 4]);
      state.gradFillColorTL = Number(existing[idx + 5]);
      state.gradFillColorTR = Number(existing[idx + 6]);
      state.gradFillColorBL = Number(existing[idx + 7]);
      state.gradFillColorBR = Number(existing[idx + 8]);
      state.legacyFillDirty = false;
      idx += 9;
    } else if (cmd === CMD_GRADIENT_LINE_STYLE && idx + 6 < len) {
      state.lineStyleKind = STYLE_GRADIENT;
      state.gradLineWidth = Number(existing[idx + 1]);
      state.gradLineAlpha = Number(existing[idx + 2]);
      state.gradLineColorTL = Number(existing[idx + 3]);
      state.gradLineColorTR = Number(existing[idx + 4]);
      state.gradLineColorBL = Number(existing[idx + 5]);
      state.gradLineColorBR = Number(existing[idx + 6]);
      state.legacyLineDirty = false;
      idx += 7;
    } else if (cmd === CMD_ARC) {
      state.hasLivePath = true;
      state.hasUnfinishedPath = true;
      idx += 8;
    } else if (cmd === CMD_BEGIN_PATH) {
      state.hasLivePath = true;
      state.pathInterruptedByFast = false;
      state.hasUnfinishedPath = true;
      idx += 1;
    } else if (cmd === CMD_CLOSE_PATH) {
      state.hasLivePath = true;
      state.hasUnfinishedPath = true;
      idx += 1;
    } else if (cmd === CMD_FILL_PATH || cmd === CMD_STROKE_PATH) {
      state.hasUnfinishedPath = false;
      idx += 1;
    } else if (cmd === CMD_FILL_RECT) {
      idx += 5;
    } else if (cmd === CMD_LINE_TO || cmd === CMD_MOVE_TO) {
      state.hasLivePath = true;
      state.hasUnfinishedPath = true;
      idx += 3;
    } else if (cmd === CMD_FILL_TRIANGLE || cmd === CMD_STROKE_TRIANGLE) {
      idx += 7;
    } else if (cmd === CMD_SAVE || cmd === CMD_RESTORE) {
      state.hasCanvasTransform = true;
      idx += 1;
    } else if (cmd === CMD_TRANSLATE || cmd === CMD_SCALE) {
      state.hasCanvasTransform = true;
      idx += 3;
    } else if (cmd === CMD_ROTATE) {
      state.hasCanvasTransform = true;
      idx += 2;
    } else {
      idx += 1;
    }
  }

  for (let k = 0; k < len; k += 1) {
    state.legacyCmds.push(existing[k]!);
  }
  endLegacyCommand(state);
  existing.length = 0;
  refreshCanFastWrite(state);
}

function isPatchableGraphics(candidate: unknown): candidate is MutablePhaserGraphicsLike {
  if (candidate === null || typeof candidate !== 'object') {
    return false;
  }
  const g = candidate as Partial<MutablePhaserGraphicsLike>;
  return (
    Array.isArray(g.commandBuffer) &&
    typeof g.renderWebGL === 'function' &&
    typeof g.clear === 'function' &&
    typeof g.fillStyle === 'function' &&
    typeof g.fillTriangle === 'function' &&
    typeof g.fillRect === 'function'
  );
}

/**
 * Installs a zero-GC segmented direct vertex-buffer batching engine onto a Phaser 3.90
 * WebGL Graphics instance.
 *
 * - Idempotent: repeated installation on the same Graphics instance returns `true`.
 * - Safe fallback: returns `false` without throwing for mock GraphicsLike objects or objects
 *   missing real Phaser `commandBuffer`/`renderWebGL`.
 */
export function installFastWebGLGraphicsBatch(gfx: Phaser.GameObjects.Graphics): boolean;
export function installFastWebGLGraphicsBatch(gfx: unknown): boolean;
export function installFastWebGLGraphicsBatch(gfx: unknown): boolean {
  if (!isPatchableGraphics(gfx)) {
    return false;
  }

  if (INSTALLED_STATES.has(gfx)) {
    return true;
  }

  const state = createInitialState();
  INSTALLED_STATES.set(gfx, state);
  Object.defineProperty(gfx, FAST_BATCH_STATE_SYM, {
    value: state,
    configurable: true,
  });

  const origRenderWebGL: RenderWebGLFn = gfx.renderWebGL;
  const origRenderCanvas: RenderCanvasFn | null =
    typeof gfx.renderCanvas === 'function' ? gfx.renderCanvas : null;
  const origPreDestroy: PreDestroyFn | null =
    typeof gfx.preDestroy === 'function' ? gfx.preDestroy : null;

  importExistingCommandBuffer(gfx, state);

  const recordFillRect = (
    x: number,
    y: number,
    width: number,
    height: number,
  ): MutablePhaserGraphicsLike => {
    if (state.destroyed) {
      return gfx;
    }

    if (
      state.canFastWrite &&
      typeof x === 'number' &&
      typeof y === 'number' &&
      typeof width === 'number' &&
      typeof height === 'number'
    ) {
      // Zero-area rects (width===0 or height===0) emit 0 pixels on WebGL; record in SEG_ZERO_RECT
      // so WebGL stays in pure FAST mode (0 batch splits, 0 small-mixed fallback) while Canvas2D
      // GeometryMask (allowClip=true) still materializes every zero-area rect in exact Z-order.
      if (width === 0 || height === 0) {
        if (
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          Number.isFinite(width) &&
          Number.isFinite(height) &&
          recordZeroAreaFastRect(state, x, y, width, height)
        ) {
          return gfx;
        }
      } else {
        const x1 = x + width;
        const y1 = y + height;
        if (
          Math.abs(x) <= FAST_RECT_MAX_COORD &&
          Math.abs(y) <= FAST_RECT_MAX_COORD &&
          Math.abs(width) <= FAST_RECT_MAX_COORD &&
          Math.abs(height) <= FAST_RECT_MAX_COORD &&
          Math.abs(x1) <= FAST_RECT_MAX_COORD &&
          Math.abs(y1) <= FAST_RECT_MAX_COORD &&
          (Math.abs(width) >= 0.01 || Math.fround(x1) !== Math.fround(x)) &&
          (Math.abs(height) >= 0.01 || Math.fround(y1) !== Math.fround(y))
        ) {
          const triIdx = state.triCount;
          const nextTriCount = triIdx + 2;
          const hasTriRoom =
            nextTriCount <= state.triCapacity || growTriCoords(state, nextTriCount);
          if (hasTriRoom) {
            const coords = state.triCoords;
            const off = triIdx * 6;

            // Matches MultiPipeline.batchQuad geometry: (x,y)-(x,y+h)-(x+w,y+h) and (x,y)-(x+w,y+h)-(x+w,y)
            coords[off] = x;
            coords[off + 1] = y;
            coords[off + 2] = x;
            coords[off + 3] = y1;
            coords[off + 4] = x1;
            coords[off + 5] = y1;

            coords[off + 6] = x;
            coords[off + 7] = y;
            coords[off + 8] = x1;
            coords[off + 9] = y1;
            coords[off + 10] = x1;
            coords[off + 11] = y;

            state.triIsRectHead[triIdx] = TRI_KIND_RECT_HEAD;
            state.triIsRectHead[triIdx + 1] = TRI_KIND_RECT_TAIL;

            if (state.activeFastRun >= 0) {
              state.triCount = nextTriCount;
              state.runTriEnd[state.activeFastRun] = nextTriCount;
              state.runHasRect[state.activeFastRun] = 1;
              if (state.hasLivePath) {
                state.pathInterruptedByFast = true;
              }
              return gfx;
            }
            if (commitFastRunSlow(state, nextTriCount)) {
              state.triCount = nextTriCount;
              state.runHasRect[state.activeFastRun] = 1;
              if (state.hasLivePath) {
                state.pathInterruptedByFast = true;
              }
              return gfx;
            }
          }
        }
      }
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_FILL_RECT, x, y, width, height);
      endLegacyCommand(state);
    }
    return gfx;
  };

  gfx.clear = function clearFast(): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (state.triCapacity > SHRINK_HIGH_WATERMARK_TRIS) {
      if (state.triCount < SHRINK_LOW_USAGE_TRIS) {
        state.lowWatermarkFrames += 1;
        if (state.lowWatermarkFrames >= SHRINK_FRAME_THRESHOLD) {
          state.triCoords = new Float32Array(SHRINK_RESET_TRIS * 6);
          state.triIsRectHead = new Uint8Array(SHRINK_RESET_TRIS);
          state.triCapacity = SHRINK_RESET_TRIS;
          state.lowWatermarkFrames = 0;
        }
      } else {
        state.lowWatermarkFrames = 0;
      }
    } else {
      state.lowWatermarkFrames = 0;
    }

    if (state.runCapacity > SHRINK_HIGH_WATERMARK_RUNS) {
      if (state.runCount < SHRINK_LOW_USAGE_RUNS) {
        state.lowRunWatermarkFrames += 1;
        if (state.lowRunWatermarkFrames >= SHRINK_FRAME_THRESHOLD) {
          state.runTriEnd = new Int32Array(SHRINK_RESET_RUNS);
          state.runColor = new Uint32Array(SHRINK_RESET_RUNS);
          state.runAlpha = new Float64Array(SHRINK_RESET_RUNS);
          state.runHasRect = new Uint8Array(SHRINK_RESET_RUNS);
          state.runCapacity = SHRINK_RESET_RUNS;
          state.lowRunWatermarkFrames = 0;
        }
      } else {
        state.lowRunWatermarkFrames = 0;
      }
    } else {
      state.lowRunWatermarkFrames = 0;
    }

    if (state.segCapacity > SHRINK_HIGH_WATERMARK_SEGS) {
      if (state.segCount < SHRINK_LOW_USAGE_SEGS) {
        state.lowSegWatermarkFrames += 1;
        if (state.lowSegWatermarkFrames >= SHRINK_FRAME_THRESHOLD) {
          state.segKind = new Uint8Array(SHRINK_RESET_SEGS);
          state.segStart = new Int32Array(SHRINK_RESET_SEGS);
          state.segEnd = new Int32Array(SHRINK_RESET_SEGS);
          state.segCapacity = SHRINK_RESET_SEGS;
          state.lowSegWatermarkFrames = 0;
        }
      } else {
        state.lowSegWatermarkFrames = 0;
      }
    } else {
      state.lowSegWatermarkFrames = 0;
    }

    state.triCount = 0;
    state.runCount = 0;
    state.segCount = 0;
    state.nonZeroSegCount = 0;
    state.lastWebGLSegKind = -1;
    state.hasFastSeg = false;
    state.hasLegacySeg = false;
    state.activeFastRun = -1;
    state.legacyCmds.length = 0;
    state.zeroRectCmds.length = 0;
    state.zeroRectLastColor = 0;
    state.zeroRectLastAlpha = 0;
    state.scratchLegacyBuf.length = 0;
    if (Array.isArray(gfx.commandBuffer)) {
      gfx.commandBuffer.length = 0;
    }
    state.hasCanvasTransform = false;
    state.hasUnfinishedPath = false;
    state.hasLivePath = false;
    state.pathInterruptedByFast = false;
    state.mustMaterializeWebGL = false;

    const defFillColor = gfx.defaultFillColor;
    if (typeof defFillColor === 'number' && defFillColor > -1) {
      const defFillAlpha =
        typeof gfx.defaultFillAlpha === 'number' ? gfx.defaultFillAlpha : 1;
      state.fillStyleKind = STYLE_SOLID;
      state.curFillColor = (defFillColor >>> 0) & 0xffffff;
      state.curFillAlpha = defFillAlpha;
      state.legacyFillDirty = true;
    } else {
      state.fillStyleKind = STYLE_NONE;
      state.curFillColor = 0;
      state.curFillAlpha = 0;
      state.legacyFillDirty = false;
    }

    const defStrokeColor = gfx.defaultStrokeColor;
    if (typeof defStrokeColor === 'number' && defStrokeColor > -1) {
      const defStrokeWidth =
        typeof gfx.defaultStrokeWidth === 'number' ? gfx.defaultStrokeWidth : 1;
      const defStrokeAlpha =
        typeof gfx.defaultStrokeAlpha === 'number' ? gfx.defaultStrokeAlpha : 1;
      state.lineStyleKind = STYLE_SOLID;
      state.curLineWidth = defStrokeWidth;
      state.curLineColor = (defStrokeColor >>> 0) & 0xffffff;
      state.curLineAlpha = defStrokeAlpha;
      state.legacyLineDirty = true;
      gfx._lineWidth = defStrokeWidth;
    } else {
      state.lineStyleKind = STYLE_NONE;
      state.legacyLineDirty = false;
    }

    refreshCanFastWrite(state);
    return gfx;
  };

  gfx.fillStyle = function fillStyleFast(
    color: number,
    alpha?: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    const a = alpha === undefined ? 1 : alpha;
    const c = (color >>> 0) & 0xffffff;

    if (state.hasCanvasTransform) {
      state.fillStyleKind = STYLE_SOLID;
      state.curFillColor = c;
      state.curFillAlpha = a;
      state.legacyFillDirty = false;
      if (ensureLegacySegmentOnly(state)) {
        state.legacyCmds.push(CMD_FILL_STYLE, c, a);
        endLegacyCommand(state);
      }
      return gfx;
    }

    const sameAlpha =
      state.curFillAlpha === a || (a !== a && state.curFillAlpha !== state.curFillAlpha);

    if (state.fillStyleKind === STYLE_SOLID && state.curFillColor === c && sameAlpha) {
      return gfx;
    }

    const prevKind = state.fillStyleKind;
    state.fillStyleKind = STYLE_SOLID;
    state.curFillColor = c;
    state.curFillAlpha = a;
    state.legacyFillDirty = true;
    state.activeFastRun = -1;

    if (prevKind !== STYLE_SOLID) {
      refreshCanFastWrite(state);
    }
    return gfx;
  };

  gfx.fillGradientStyle = function fillGradientStyleFast(
    topLeft: number,
    topRight: number,
    bottomLeft: number,
    bottomRight: number,
    alphaTopLeft?: number,
    alphaTopRight?: number,
    alphaBottomLeft?: number,
    alphaBottomRight?: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    const aTL = alphaTopLeft === undefined ? 1 : alphaTopLeft;
    const aTR = alphaTopRight === undefined ? aTL : alphaTopRight;
    const aBL = alphaBottomLeft === undefined ? aTL : alphaBottomLeft;
    const aBR = alphaBottomRight === undefined ? aTL : alphaBottomRight;

    state.fillStyleKind = STYLE_GRADIENT;
    state.gradFillAlphaTL = aTL;
    state.gradFillAlphaTR = aTR;
    state.gradFillAlphaBL = aBL;
    state.gradFillAlphaBR = aBR;
    state.gradFillColorTL = topLeft;
    state.gradFillColorTR = topRight;
    state.gradFillColorBL = bottomLeft;
    state.gradFillColorBR = bottomRight;
    state.activeFastRun = -1;
    state.canFastWrite = false;

    if (state.hasCanvasTransform) {
      state.legacyFillDirty = false;
      if (ensureLegacySegmentOnly(state)) {
        state.legacyCmds.push(
          CMD_GRADIENT_FILL_STYLE,
          aTL,
          aTR,
          aBL,
          aBR,
          topLeft,
          topRight,
          bottomLeft,
          bottomRight,
        );
        endLegacyCommand(state);
      }
      return gfx;
    }

    state.legacyFillDirty = true;
    return gfx;
  };

  gfx.lineStyle = function lineStyleFast(
    lineWidth: number,
    color: number,
    alpha?: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    const a = alpha === undefined ? 1 : alpha;
    const c = (color >>> 0) & 0xffffff;
    gfx._lineWidth = lineWidth;

    state.lineStyleKind = STYLE_SOLID;
    state.curLineWidth = lineWidth;
    state.curLineColor = c;
    state.curLineAlpha = a;

    if (state.hasCanvasTransform) {
      state.legacyLineDirty = false;
      if (ensureLegacySegmentOnly(state)) {
        state.legacyCmds.push(CMD_LINE_STYLE, lineWidth, c, a);
        endLegacyCommand(state);
      }
      return gfx;
    }

    state.legacyLineDirty = true;
    return gfx;
  };

  gfx.lineGradientStyle = function lineGradientStyleFast(
    lineWidth: number,
    topLeft: number,
    topRight: number,
    bottomLeft: number,
    bottomRight: number,
    alpha?: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    const a = alpha === undefined ? 1 : alpha;

    state.lineStyleKind = STYLE_GRADIENT;
    state.gradLineWidth = lineWidth;
    state.gradLineAlpha = a;
    state.gradLineColorTL = topLeft;
    state.gradLineColorTR = topRight;
    state.gradLineColorBL = bottomLeft;
    state.gradLineColorBR = bottomRight;

    if (state.hasCanvasTransform) {
      state.legacyLineDirty = false;
      if (ensureLegacySegmentOnly(state)) {
        state.legacyCmds.push(
          CMD_GRADIENT_LINE_STYLE,
          lineWidth,
          a,
          topLeft,
          topRight,
          bottomLeft,
          bottomRight,
        );
        endLegacyCommand(state);
      }
      return gfx;
    }

    state.legacyLineDirty = true;
    return gfx;
  };

  const fillTriangleFast = function fillTriangleFast(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (
      state.canFastWrite &&
      typeof x0 === 'number' &&
      typeof y0 === 'number' &&
      typeof x1 === 'number' &&
      typeof y1 === 'number' &&
      typeof x2 === 'number' &&
      typeof y2 === 'number' &&
      Math.abs(x0) <= FAST_RECT_MAX_COORD &&
      Math.abs(y0) <= FAST_RECT_MAX_COORD &&
      Math.abs(x1) <= FAST_RECT_MAX_COORD &&
      Math.abs(y1) <= FAST_RECT_MAX_COORD &&
      Math.abs(x2) <= FAST_RECT_MAX_COORD &&
      Math.abs(y2) <= FAST_RECT_MAX_COORD
    ) {
      const triIdx = state.triCount;
      const nextTriCount = triIdx + 1;
      const hasTriRoom =
        nextTriCount <= state.triCapacity || growTriCoords(state, nextTriCount);
      if (hasTriRoom) {
        const coords = state.triCoords;
        const off = triIdx * 6;
        coords[off] = x0;
        coords[off + 1] = y0;
        coords[off + 2] = x1;
        coords[off + 3] = y1;
        coords[off + 4] = x2;
        coords[off + 5] = y2;

        state.triIsRectHead[triIdx] = TRI_KIND_NORMAL;

        if (state.activeFastRun >= 0) {
          state.triCount = nextTriCount;
          state.runTriEnd[state.activeFastRun] = nextTriCount;
          if (state.hasLivePath) {
            state.pathInterruptedByFast = true;
          }
          return gfx;
        }
        if (commitFastRunSlow(state, nextTriCount)) {
          state.triCount = nextTriCount;
          if (state.hasLivePath) {
            state.pathInterruptedByFast = true;
          }
          return gfx;
        }
      }
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_FILL_TRIANGLE, x0, y0, x1, y1, x2, y2);
      endLegacyCommand(state);
    }
    return gfx;
  };
  gfx.fillTriangle = fillTriangleFast;
  state.fillTriangleFn = fillTriangleFast;

  gfx.fillRect = recordFillRect;

  gfx.fillPoint = function fillPointFast(
    x: number,
    y: number,
    size?: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    let s = size;
    let px = x;
    let py = y;
    if (!s || s < 1) {
      s = 1;
    } else {
      px -= s / 2;
      py -= s / 2;
    }
    return recordFillRect(px, py, s, s);
  };

  gfx.strokeTriangle = function strokeTriangleFast(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_STROKE_TRIANGLE, x0, y0, x1, y1, x2, y2);
      endLegacyCommand(state);
    }
    return gfx;
  };

  gfx.beginPath = function beginPathFast(): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_BEGIN_PATH);
      endLegacyCommand(state);
    }
    state.hasLivePath = true;
    state.pathInterruptedByFast = false;
    state.hasUnfinishedPath = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.closePath = function closePathFast(): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (state.pathInterruptedByFast) {
      state.mustMaterializeWebGL = true;
    }
    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_CLOSE_PATH);
      endLegacyCommand(state);
    }
    state.hasLivePath = true;
    state.hasUnfinishedPath = true;
    state.canFastWrite = false;
    return gfx;
  };

  const recordFillPath = function fillPathFast(): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (state.pathInterruptedByFast) {
      state.mustMaterializeWebGL = true;
    }
    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_FILL_PATH);
      endLegacyCommand(state);
    }
    state.hasUnfinishedPath = false;
    refreshCanFastWrite(state);
    return gfx;
  };

  gfx.fillPath = recordFillPath;
  gfx.fill = recordFillPath;

  const recordStrokePath = function strokePathFast(): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (state.pathInterruptedByFast) {
      state.mustMaterializeWebGL = true;
    }
    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_STROKE_PATH);
      endLegacyCommand(state);
    }
    state.hasUnfinishedPath = false;
    refreshCanFastWrite(state);
    return gfx;
  };

  gfx.strokePath = recordStrokePath;
  gfx.stroke = recordStrokePath;

  gfx.moveTo = function moveToFast(x: number, y: number): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (state.pathInterruptedByFast) {
      state.mustMaterializeWebGL = true;
    }
    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_MOVE_TO, x, y);
      endLegacyCommand(state);
    }
    state.hasLivePath = true;
    state.hasUnfinishedPath = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.lineTo = function lineToFast(x: number, y: number): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (state.pathInterruptedByFast) {
      state.mustMaterializeWebGL = true;
    }
    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_LINE_TO, x, y);
      endLegacyCommand(state);
    }
    state.hasLivePath = true;
    state.hasUnfinishedPath = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.arc = function arcFast(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
    overshoot?: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    const acw = anticlockwise === undefined ? false : anticlockwise;
    const ov = overshoot === undefined ? 0 : overshoot;
    if (state.pathInterruptedByFast) {
      state.mustMaterializeWebGL = true;
    }
    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_ARC, x, y, radius, startAngle, endAngle, acw, ov);
      endLegacyCommand(state);
    }
    state.hasLivePath = true;
    state.hasUnfinishedPath = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.slice = function sliceFast(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
    overshoot?: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    const acw = anticlockwise === undefined ? false : anticlockwise;
    const ov = overshoot === undefined ? 0 : overshoot;
    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(
        CMD_BEGIN_PATH,
        CMD_MOVE_TO,
        x,
        y,
        CMD_ARC,
        x,
        y,
        radius,
        startAngle,
        endAngle,
        acw,
        ov,
        CMD_CLOSE_PATH,
      );
      endLegacyCommand(state);
    }
    state.hasLivePath = true;
    state.pathInterruptedByFast = false;
    state.hasUnfinishedPath = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.save = function saveFast(): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_SAVE);
      endLegacyCommand(state);
    }
    state.hasCanvasTransform = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.restore = function restoreFast(): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_RESTORE);
      endLegacyCommand(state);
    }
    state.hasCanvasTransform = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.translateCanvas = function translateCanvasFast(
    x: number,
    y: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_TRANSLATE, x, y);
      endLegacyCommand(state);
    }
    state.hasCanvasTransform = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.scaleCanvas = function scaleCanvasFast(
    x: number,
    y: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_SCALE, x, y);
      endLegacyCommand(state);
    }
    state.hasCanvasTransform = true;
    state.canFastWrite = false;
    return gfx;
  };

  gfx.rotateCanvas = function rotateCanvasFast(
    radians: number,
  ): MutablePhaserGraphicsLike {
    if (state.destroyed) {
      return gfx;
    }

    if (beginLegacyCommand(state)) {
      state.legacyCmds.push(CMD_ROTATE, radians);
      endLegacyCommand(state);
    }
    state.hasCanvasTransform = true;
    state.canFastWrite = false;
    return gfx;
  };

  const materializeRangeAndInvokeWebGL = (
    startSeg: number,
    endSeg: number,
    renderer: unknown,
    camera: unknown,
    parentMatrix: unknown,
  ): void => {
    const prevBuf = gfx.commandBuffer;
    const usePrev = Array.isArray(prevBuf);
    const targetBuf = usePrev ? prevBuf : state.scratchLegacyBuf;
    materializeSegmentRangeToBuffer(state, startSeg, endSeg, targetBuf);
    if (!usePrev) {
      gfx.commandBuffer = targetBuf;
    }
    try {
      origRenderWebGL.call(gfx, renderer, gfx, camera, parentMatrix);
    } finally {
      targetBuf.length = 0;
      if (!usePrev) {
        gfx.commandBuffer = prevBuf;
      }
    }
  };

  const materializeAndInvokeWebGL = (
    renderer: unknown,
    camera: unknown,
    parentMatrix: unknown,
  ): void => {
    materializeRangeAndInvokeWebGL(0, state.segCount, renderer, camera, parentMatrix);
  };

  gfx.renderWebGL = function renderWebGLFast(
    renderer: unknown,
    src: unknown,
    camera: unknown,
    parentMatrix?: unknown,
  ): void {
    if (src !== gfx) {
      origRenderWebGL.call(this, renderer, src, camera, parentMatrix);
      return;
    }

    if (state.destroyed || state.segCount === 0) {
      return;
    }

    // Pure LEGACY or pure ZERO-RECT frame
    if (!state.hasFastSeg) {
      if (!state.hasLegacySeg) {
        return;
      }
      const prevBuf = gfx.commandBuffer;
      gfx.commandBuffer = state.legacyCmds;
      try {
        origRenderWebGL.call(gfx, renderer, gfx, camera, parentMatrix);
      } finally {
        gfx.commandBuffer = prevBuf;
      }
      return;
    }

    // Post-FX requires Phaser's single preBatch/postBatch bracket for both pure FAST and mixed frames
    if (gfx.hasPostPipeline) {
      materializeAndInvokeWebGL(renderer, camera, parentMatrix);
      return;
    }

    // Mixed FAST + LEGACY: fold into a single origRenderWebGL call when:
    // - Cross-FAST path reuse requires one continuous GraphicsWebGLRenderer invocation
    // - High-segment small-geometry mixed graphics (e.g. a11yPillsGfx) would pay net overhead
    //   for repeated pipelines.set / preBatch / postBatch switches
    if (state.hasLegacySeg) {
      const shouldFoldSmallMixed =
        state.triCount < SMALL_MIXED_MIN_TRIS ||
        (state.nonZeroSegCount >= SMALL_MIXED_HIGH_SEG_MIN &&
          state.triCount < state.nonZeroSegCount * SMALL_MIXED_TRIS_PER_SEG);
      if (state.mustMaterializeWebGL || shouldFoldSmallMixed) {
        materializeAndInvokeWebGL(renderer, camera, parentMatrix);
        return;
      }
    }

    const rLike = renderer as WebGLRendererLike | null | undefined;
    const pipelines = rLike?.pipelines;
    const camLike = camera as CameraLike | null | undefined;

    if (!pipelines || typeof pipelines.set !== 'function' || !camLike) {
      materializeAndInvokeWebGL(renderer, camera, parentMatrix);
      return;
    }

    // Pre-check gfx.pipeline BEFORE calling camera.addToRenderList() or pipelines.set()
    // so nullish or incompatible pipelines fall back to origRenderWebGL without triggering
    // a redundant outer pipelines.set() call in either pure FAST or mixed paths.
    if (!isCompatibleFastPipeline(gfx.pipeline)) {
      materializeAndInvokeWebGL(renderer, camera, parentMatrix);
      return;
    }

    const parentMat =
      parentMatrix !== null && parentMatrix !== undefined && typeof parentMatrix === 'object'
        ? (parentMatrix as Matrix2DLike)
        : null;
    const combinedAlpha =
      (typeof camLike.alpha === 'number' ? camLike.alpha : 1) *
      (typeof gfx.alpha === 'number' ? gfx.alpha : 1);

    // Pure FAST frame (hot path): match Phaser GraphicsWebGLRenderer.js:50-54 order:
    // camera.addToRenderList -> pipelines.set -> pipelines.preBatch -> batch -> pipelines.postBatch
    if (!state.hasLegacySeg) {
      if (typeof camLike.addToRenderList === 'function') {
        camLike.addToRenderList(gfx);
      }

      const activePipeline = pipelines.set(gfx.pipeline, gfx);
      if (!isCompatibleFastPipeline(activePipeline)) {
        const proxyCam = state.legacyCamera;
        proxyCam.alpha = camLike.alpha;
        proxyCam.scrollX = camLike.scrollX;
        proxyCam.scrollY = camLike.scrollY;
        proxyCam.matrix = camLike.matrix;
        try {
          materializeAndInvokeWebGL(renderer, proxyCam, parentMatrix);
        } finally {
          proxyCam.matrix = null;
        }
        return;
      }

      if (typeof pipelines.preBatch === 'function') {
        pipelines.preBatch(gfx);
      }
      try {
        computeCalcMatrix(gfx, camLike, parentMat, state.calcMat);
        emitFastRunRange(
          activePipeline,
          state,
          0,
          state.runCount,
          state.calcMat,
          combinedAlpha,
        );
      } finally {
        if (typeof pipelines.postBatch === 'function') {
          pipelines.postBatch(gfx);
        }
      }
      return;
    }

    // Mixed FAST + LEGACY frame: register gfx once on camera.renderList before segment replay
    // (aligning with Phaser GraphicsWebGLRenderer.js:50 so s=0 SEG_FAST flushes see gfx in renderList),
    // pass per-instance legacyCamProxy to every SEG_LEGACY, and re-acquire/re-verify the pipeline
    // before every SEG_FAST after a SEG_LEGACY so vertices are never written to an incompatible pipeline.
    if (typeof camLike.addToRenderList === 'function') {
      camLike.addToRenderList(gfx);
    }

    computeCalcMatrix(gfx, camLike, parentMat, state.calcMat);
    const prevBuf = gfx.commandBuffer;
    const scratch = state.scratchLegacyBuf;
    const legacyCamProxy = state.legacyCamera;
    const segCount = state.segCount;
    const segKind = state.segKind;
    const segStart = state.segStart;
    const segEnd = state.segEnd;
    const legacyCmds = state.legacyCmds;
    let activePipeline: FastWebGLPipeline | null = null;

    try {
      for (let s = 0; s < segCount; s += 1) {
        const kind = segKind[s]!;
        if (kind === SEG_ZERO_RECT) {
          continue;
        }
        const start = segStart[s]!;
        const end = segEnd[s]!;
        if (kind === SEG_FAST) {
          if (activePipeline === null) {
            if (!isCompatibleFastPipeline(gfx.pipeline)) {
              legacyCamProxy.alpha = camLike.alpha;
              legacyCamProxy.scrollX = camLike.scrollX;
              legacyCamProxy.scrollY = camLike.scrollY;
              legacyCamProxy.matrix = camLike.matrix;
              materializeRangeAndInvokeWebGL(s, segCount, renderer, legacyCamProxy, parentMatrix);
              break;
            }
            const nextPipeline = pipelines.set(gfx.pipeline, gfx);
            if (!isCompatibleFastPipeline(nextPipeline)) {
              legacyCamProxy.alpha = camLike.alpha;
              legacyCamProxy.scrollX = camLike.scrollX;
              legacyCamProxy.scrollY = camLike.scrollY;
              legacyCamProxy.matrix = camLike.matrix;
              materializeRangeAndInvokeWebGL(s, segCount, renderer, legacyCamProxy, parentMatrix);
              break;
            }
            if (typeof pipelines.preBatch === 'function') {
              pipelines.preBatch(gfx);
            }
            activePipeline = nextPipeline;
          }
          emitFastRunRange(
            activePipeline,
            state,
            start,
            end,
            state.calcMat,
            combinedAlpha,
          );
        } else {
          if (activePipeline !== null) {
            activePipeline = null;
            if (typeof pipelines.postBatch === 'function') {
              pipelines.postBatch(gfx);
            }
          }
          scratch.length = 0;
          let lastLegacySeg = s;
          for (let k = s; k < segCount; k += 1) {
            const kk = segKind[k]!;
            if (kk === SEG_ZERO_RECT) {
              continue;
            }
            if (kk !== SEG_LEGACY) {
              break;
            }
            const kStart = segStart[k]!;
            const kEnd = segEnd[k]!;
            for (let i = kStart; i < kEnd; i += 1) {
              scratch.push(legacyCmds[i]!);
            }
            lastLegacySeg = k;
          }
          s = lastLegacySeg;
          gfx.commandBuffer = scratch;
          legacyCamProxy.alpha = camLike.alpha;
          legacyCamProxy.scrollX = camLike.scrollX;
          legacyCamProxy.scrollY = camLike.scrollY;
          legacyCamProxy.matrix = camLike.matrix;
          origRenderWebGL.call(gfx, renderer, gfx, legacyCamProxy, parentMatrix);
          gfx.commandBuffer = prevBuf;
          activePipeline = null;
        }
      }
    } finally {
      if (activePipeline !== null) {
        activePipeline = null;
        if (typeof pipelines.postBatch === 'function') {
          pipelines.postBatch(gfx);
        }
      }
      legacyCamProxy.matrix = null;
      scratch.length = 0;
      gfx.commandBuffer = prevBuf;
    }
  };

  if (origRenderCanvas !== null) {
    gfx.renderCanvas = function renderCanvasFast(
      renderer: unknown,
      src: unknown,
      camera: unknown,
      parentMatrix?: unknown,
      renderTargetCtx?: unknown,
      allowClip?: boolean,
    ): void {
      if (src !== gfx) {
        origRenderCanvas.call(
          this,
          renderer,
          src,
          camera,
          parentMatrix,
          renderTargetCtx,
          allowClip,
        );
        return;
      }

      if (state.destroyed) {
        return;
      }

      if (state.segCount === 0) {
        if (allowClip !== true) {
          return;
        }
        const prevBuf = gfx.commandBuffer;
        const usePrev = Array.isArray(prevBuf);
        const targetBuf = usePrev ? prevBuf : state.scratchLegacyBuf;
        targetBuf.length = 0;
        if (!usePrev) {
          gfx.commandBuffer = targetBuf;
        }
        try {
          origRenderCanvas.call(
            gfx,
            renderer,
            gfx,
            camera,
            parentMatrix,
            renderTargetCtx,
            allowClip,
          );
        } finally {
          targetBuf.length = 0;
          if (!usePrev) {
            gfx.commandBuffer = prevBuf;
          }
        }
        return;
      }

      const prevBuf = gfx.commandBuffer;
      const usePrev = Array.isArray(prevBuf);
      const targetBuf = usePrev ? prevBuf : state.scratchLegacyBuf;
      materializeAllToBuffer(state, targetBuf);
      if (!usePrev) {
        gfx.commandBuffer = targetBuf;
      }
      try {
        origRenderCanvas.call(
          gfx,
          renderer,
          gfx,
          camera,
          parentMatrix,
          renderTargetCtx,
          allowClip,
        );
      } finally {
        targetBuf.length = 0;
        if (!usePrev) {
          gfx.commandBuffer = prevBuf;
        }
      }
    };
  }

  gfx.preDestroy = function preDestroyFast(): void {
    state.destroyed = true;

    state.triCoords = EMPTY_F32;
    state.triIsRectHead = EMPTY_U8;
    state.triCount = 0;
    state.triCapacity = 0;

    state.runTriEnd = EMPTY_I32;
    state.runColor = EMPTY_U32;
    state.runAlpha = EMPTY_F64;
    state.runHasRect = EMPTY_U8;
    state.runCount = 0;
    state.runCapacity = 0;
    state.fillTriangleFn = null;

    state.segKind = EMPTY_U8;
    state.segStart = EMPTY_I32;
    state.segEnd = EMPTY_I32;
    state.segCount = 0;
    state.nonZeroSegCount = 0;
    state.lastWebGLSegKind = -1;
    state.segCapacity = 0;

    state.hasFastSeg = false;
    state.hasLegacySeg = false;
    state.activeFastRun = -1;
    state.legacyCmds = [];
    state.zeroRectCmds = [];
    state.zeroRectLastColor = 0;
    state.zeroRectLastAlpha = 0;
    state.scratchLegacyBuf = [];

    state.fillStyleKind = STYLE_NONE;
    state.curFillColor = 0;
    state.curFillAlpha = 0;
    state.legacyFillDirty = false;
    state.gradFillAlphaTL = 1;
    state.gradFillAlphaTR = 1;
    state.gradFillAlphaBL = 1;
    state.gradFillAlphaBR = 1;
    state.gradFillColorTL = 0xffffff;
    state.gradFillColorTR = 0xffffff;
    state.gradFillColorBL = 0xffffff;
    state.gradFillColorBR = 0xffffff;

    state.lineStyleKind = STYLE_NONE;
    state.curLineWidth = 1;
    state.curLineColor = 0;
    state.curLineAlpha = 0;
    state.legacyLineDirty = false;
    state.gradLineWidth = 1;
    state.gradLineAlpha = 1;
    state.gradLineColorTL = 0xffffff;
    state.gradLineColorTR = 0xffffff;
    state.gradLineColorBL = 0xffffff;
    state.gradLineColorBR = 0xffffff;

    state.hasCanvasTransform = false;
    state.hasUnfinishedPath = false;
    state.hasLivePath = false;
    state.pathInterruptedByFast = false;
    state.mustMaterializeWebGL = false;
    state.canFastWrite = false;
    state.lowWatermarkFrames = 0;
    state.lowRunWatermarkFrames = 0;
    state.lowSegWatermarkFrames = 0;
    state.legacyCamera.matrix = null;

    if (origPreDestroy !== null) {
      origPreDestroy.call(gfx);
    }
  };

  return true;
}

/**
 * Returns a read-only diagnostic snapshot of an installed fast batch state, or `null` if
 * `installFastWebGLGraphicsBatch` has not been installed on `gfx`.
 */
export function getFastWebGLGraphicsBatchStats(gfx: unknown): FastGraphicsBatchStats | null {
  if (gfx === null || typeof gfx !== 'object') {
    return null;
  }
  const state = INSTALLED_STATES.get(gfx);
  if (!state) {
    return null;
  }
  return {
    triCount: state.triCount,
    triCapacity: state.triCapacity,
    runCount: state.runCount,
    runCapacity: state.runCapacity,
    segCount: state.segCount,
    segCapacity: state.segCapacity,
    legacyCmdCount: state.legacyCmds.length,
    hasFastSeg: state.hasFastSeg,
    hasLegacySeg: state.hasLegacySeg,
    hasCanvasTransform: state.hasCanvasTransform,
    mustMaterializeWebGL: state.mustMaterializeWebGL,
  };
}

function resolveDirectFastBatchState(gfx: unknown): FastBatchState | null {
  if (gfx === null || typeof gfx !== 'object') {
    return null;
  }
  const candidate = gfx as {
    readonly [FAST_BATCH_STATE_SYM]?: FastBatchState;
    readonly fillTriangle?: unknown;
  };
  const state = candidate[FAST_BATCH_STATE_SYM];
  if (
    !state ||
    state.destroyed ||
    !state.canFastWrite ||
    candidate.fillTriangle !== state.fillTriangleFn
  ) {
    return null;
  }
  return state;
}

/**
 * Direct zero-GC fast-batch emitter for a 4-vertex quad split into triangles
 * `(x0,y0,x1,y1,x2,y2)` and `(x0,y0,x2,y2,x3,y3)`.
 * Returns `false` (leaving state untouched) on non-fast, spied, destroyed, non-finite, or
 * out-of-range inputs so callers fall back cleanly to standard `g.fillTriangle(...)`.
 */
export function tryFillQuadFastBatch(
  gfx: unknown,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): boolean {
  const state = resolveDirectFastBatchState(gfx);
  if (
    state === null ||
    typeof x0 !== 'number' ||
    typeof y0 !== 'number' ||
    typeof x1 !== 'number' ||
    typeof y1 !== 'number' ||
    typeof x2 !== 'number' ||
    typeof y2 !== 'number' ||
    typeof x3 !== 'number' ||
    typeof y3 !== 'number' ||
    !(Math.abs(x0) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y0) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(x1) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y1) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(x2) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y2) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(x3) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y3) <= FAST_RECT_MAX_COORD)
  ) {
    return false;
  }
  const triIdx = state.triCount;
  const nextTriCount = triIdx + 2;
  if (nextTriCount > state.triCapacity && !growTriCoords(state, nextTriCount)) {
    return false;
  }
  const coords = state.triCoords;
  const off = triIdx * 6;
  coords[off] = x0;
  coords[off + 1] = y0;
  coords[off + 2] = x1;
  coords[off + 3] = y1;
  coords[off + 4] = x2;
  coords[off + 5] = y2;
  coords[off + 6] = x0;
  coords[off + 7] = y0;
  coords[off + 8] = x2;
  coords[off + 9] = y2;
  coords[off + 10] = x3;
  coords[off + 11] = y3;
  state.triIsRectHead[triIdx] = TRI_KIND_NORMAL;
  state.triIsRectHead[triIdx + 1] = TRI_KIND_NORMAL;
  if (state.activeFastRun >= 0) {
    state.triCount = nextTriCount;
    state.runTriEnd[state.activeFastRun] = nextTriCount;
  } else {
    if (!commitFastRunSlow(state, nextTriCount)) {
      return false;
    }
    state.triCount = nextTriCount;
  }
  if (state.hasLivePath) {
    state.pathInterruptedByFast = true;
  }
  return true;
}

/**
 * Direct zero-GC fast-batch emitter for a 5-vertex convex polygon fanned from `(x0, y0)` into
 * 3 triangles `(0,1,2)`, `(0,2,3)`, `(0,3,4)` (e.g., `swarm_lod` directional grunt wedges).
 * Returns `false` (leaving state untouched) on non-fast, spied, destroyed, non-finite, or
 * out-of-range inputs so callers fall back cleanly to standard `g.fillTriangle(...)`.
 */
export function tryFillPentagonFanFastBatch(
  gfx: unknown,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  x4: number,
  y4: number,
): boolean {
  const state = resolveDirectFastBatchState(gfx);
  if (
    state === null ||
    typeof x0 !== 'number' ||
    typeof y0 !== 'number' ||
    typeof x1 !== 'number' ||
    typeof y1 !== 'number' ||
    typeof x2 !== 'number' ||
    typeof y2 !== 'number' ||
    typeof x3 !== 'number' ||
    typeof y3 !== 'number' ||
    typeof x4 !== 'number' ||
    typeof y4 !== 'number' ||
    !(Math.abs(x0) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y0) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(x1) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y1) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(x2) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y2) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(x3) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y3) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(x4) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(y4) <= FAST_RECT_MAX_COORD)
  ) {
    return false;
  }
  const triIdx = state.triCount;
  const nextTriCount = triIdx + 3;
  if (nextTriCount > state.triCapacity && !growTriCoords(state, nextTriCount)) {
    return false;
  }
  const coords = state.triCoords;
  const off = triIdx * 6;
  coords[off] = x0;
  coords[off + 1] = y0;
  coords[off + 2] = x1;
  coords[off + 3] = y1;
  coords[off + 4] = x2;
  coords[off + 5] = y2;
  coords[off + 6] = x0;
  coords[off + 7] = y0;
  coords[off + 8] = x2;
  coords[off + 9] = y2;
  coords[off + 10] = x3;
  coords[off + 11] = y3;
  coords[off + 12] = x0;
  coords[off + 13] = y0;
  coords[off + 14] = x3;
  coords[off + 15] = y3;
  coords[off + 16] = x4;
  coords[off + 17] = y4;
  const kinds = state.triIsRectHead;
  kinds[triIdx] = TRI_KIND_NORMAL;
  kinds[triIdx + 1] = TRI_KIND_NORMAL;
  kinds[triIdx + 2] = TRI_KIND_NORMAL;
  if (state.activeFastRun >= 0) {
    state.triCount = nextTriCount;
    state.runTriEnd[state.activeFastRun] = nextTriCount;
  } else {
    if (!commitFastRunSlow(state, nextTriCount)) {
      return false;
    }
    state.triCount = nextTriCount;
  }
  if (state.hasLivePath) {
    state.pathInterruptedByFast = true;
  }
  return true;
}

/**
 * Direct zero-GC fast-batch emitter for an N-vertex convex polygon fanned from `(verts[0], verts[1])`.
 * Emits bit-for-bit identical triangles to `for (i = 1; i < count - 1; i++) g.fillTriangle(...)`.
 */
export function tryFillConvexPolyFanFastBatch(
  gfx: unknown,
  verts: ArrayLike<number>,
  count: number,
): boolean {
  const state = resolveDirectFastBatchState(gfx);
  if (
    state === null ||
    !verts ||
    typeof verts !== 'object' ||
    !Number.isInteger(count) ||
    count < 3 ||
    !(verts.length >= count * 2)
  ) {
    return false;
  }
  const coordCount = count * 2;
  for (let i = 0; i < coordCount; i += 1) {
    const v = verts[i]!;
    if (typeof v !== 'number' || !(Math.abs(v) <= FAST_RECT_MAX_COORD)) {
      return false;
    }
  }
  const triIdx = state.triCount;
  const nextTriCount = triIdx + (count - 2);
  if (nextTriCount > state.triCapacity && !growTriCoords(state, nextTriCount)) {
    return false;
  }
  const coords = state.triCoords;
  const kinds = state.triIsRectHead;
  const x0 = verts[0]!;
  const y0 = verts[1]!;
  let off = triIdx * 6;
  let k = triIdx;
  const vEnd = coordCount - 2;
  for (let vi = 2; vi < vEnd; vi += 2) {
    coords[off] = x0;
    coords[off + 1] = y0;
    coords[off + 2] = verts[vi]!;
    coords[off + 3] = verts[vi + 1]!;
    coords[off + 4] = verts[vi + 2]!;
    coords[off + 5] = verts[vi + 3]!;
    kinds[k] = TRI_KIND_NORMAL;
    off += 6;
    k += 1;
  }
  if (state.activeFastRun >= 0) {
    state.triCount = nextTriCount;
    state.runTriEnd[state.activeFastRun] = nextTriCount;
  } else {
    if (!commitFastRunSlow(state, nextTriCount)) {
      return false;
    }
    state.triCount = nextTriCount;
  }
  if (state.hasLivePath) {
    state.pathInterruptedByFast = true;
  }
  return true;
}

/**
 * Direct zero-GC fast-batch emitter for an N-vertex star polygon fanned around `(cx, cy)`.
 * Emits bit-for-bit identical triangles to looping `g.fillTriangle(cx, cy, prev, next)` around the ring.
 */
export function tryFillStarPolyFastBatch(
  gfx: unknown,
  cx: number,
  cy: number,
  verts: ArrayLike<number>,
  count: number,
): boolean {
  const state = resolveDirectFastBatchState(gfx);
  if (
    state === null ||
    !verts ||
    typeof verts !== 'object' ||
    !Number.isInteger(count) ||
    count < 3 ||
    !(verts.length >= count * 2) ||
    typeof cx !== 'number' ||
    typeof cy !== 'number' ||
    !(Math.abs(cx) <= FAST_RECT_MAX_COORD) ||
    !(Math.abs(cy) <= FAST_RECT_MAX_COORD)
  ) {
    return false;
  }
  const coordCount = count * 2;
  for (let i = 0; i < coordCount; i += 1) {
    const v = verts[i]!;
    if (typeof v !== 'number' || !(Math.abs(v) <= FAST_RECT_MAX_COORD)) {
      return false;
    }
  }
  const triIdx = state.triCount;
  const nextTriCount = triIdx + count;
  if (nextTriCount > state.triCapacity && !growTriCoords(state, nextTriCount)) {
    return false;
  }
  const coords = state.triCoords;
  const kinds = state.triIsRectHead;
  const firstX = verts[0]!;
  const firstY = verts[1]!;
  let px = firstX;
  let py = firstY;
  let off = triIdx * 6;
  let k = triIdx;
  for (let vi = 2; vi < coordCount; vi += 2) {
    const nx = verts[vi]!;
    const ny = verts[vi + 1]!;
    coords[off] = cx;
    coords[off + 1] = cy;
    coords[off + 2] = px;
    coords[off + 3] = py;
    coords[off + 4] = nx;
    coords[off + 5] = ny;
    kinds[k] = TRI_KIND_NORMAL;
    px = nx;
    py = ny;
    off += 6;
    k += 1;
  }
  coords[off] = cx;
  coords[off + 1] = cy;
  coords[off + 2] = px;
  coords[off + 3] = py;
  coords[off + 4] = firstX;
  coords[off + 5] = firstY;
  kinds[k] = TRI_KIND_NORMAL;

  if (state.activeFastRun >= 0) {
    state.triCount = nextTriCount;
    state.runTriEnd[state.activeFastRun] = nextTriCount;
  } else {
    if (!commitFastRunSlow(state, nextTriCount)) {
      return false;
    }
    state.triCount = nextTriCount;
  }
  if (state.hasLivePath) {
    state.pathInterruptedByFast = true;
  }
  return true;
}
