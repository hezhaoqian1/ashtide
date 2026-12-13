/// <reference path="./node-env.d.ts" />
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const MIN_VALID_SCREENSHOT_BYTES = 5_000;

interface CdpProtocolError {
  readonly code?: number;
  readonly message?: string;
}

interface CdpResponseMessage {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: CdpProtocolError;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

interface PendingRequest {
  readonly resolve: (value: unknown) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly method: string;
}

export type CdpEventListener = (params: Record<string, unknown>) => void;
export type CdpCloseListener = (reason: Error) => void;

export interface WaitForPageTargetOptions {
  readonly isProcessAlive?: () => boolean;
  readonly signal?: AbortSignal;
}

export interface ChromeTargetInfo {
  readonly id?: string;
  readonly type?: string;
  readonly url?: string;
  readonly webSocketDebuggerUrl?: string;
}

function createAbortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  return new Error(typeof reason === 'string' && reason.length > 0 ? reason : 'Operation aborted');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal ? createAbortError(signal) : new Error('Operation aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const MAX_CDP_TIMEOUT_MS = 2_147_483_647;

function sanitizeCdpTimeoutMs(timeoutMs: number, fallbackMs: number): number {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return fallbackMs;
  }
  return Math.min(MAX_CDP_TIMEOUT_MS, Math.max(1, Math.trunc(timeoutMs)));
}

function buildFetchSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(sanitizeCdpTimeoutMs(timeoutMs, 2_000));
  if (externalSignal === undefined) {
    return timeoutSignal;
  }
  return AbortSignal.any([timeoutSignal, externalSignal]);
}

export async function waitForPageTarget(
  debugPort: number,
  timeoutMs = 15_000,
  options?: WaitForPageTargetOptions,
): Promise<ChromeTargetInfo> {
  const safeTimeoutMs = sanitizeCdpTimeoutMs(timeoutMs, 15_000);
  const deadline = Date.now() + safeTimeoutMs;
  const listUrl = `http://127.0.0.1:${debugPort}/json/list`;
  let lastError = 'no page target found';

  while (Date.now() < deadline) {
    if (options?.signal?.aborted) {
      throw createAbortError(options.signal);
    }
    if (options?.isProcessAlive !== undefined && !options.isProcessAlive()) {
      throw new Error(
        `Chrome process exited before DevTools page target became ready on port ${debugPort} (${lastError})`,
      );
    }
    try {
      const remainingMs = Math.max(
        Math.min(200, safeTimeoutMs),
        Math.min(2_000, deadline - Date.now()),
      );
      const response = await fetch(listUrl, {
        signal: buildFetchSignal(remainingMs, options?.signal),
      });
      if (response.ok) {
        const targets = (await response.json()) as unknown;
        if (Array.isArray(targets)) {
          for (let i = 0; i < targets.length; i += 1) {
            const candidate = targets[i] as ChromeTargetInfo | undefined;
            if (
              candidate &&
              candidate.type === 'page' &&
              typeof candidate.webSocketDebuggerUrl === 'string' &&
              candidate.webSocketDebuggerUrl.length > 0
            ) {
              return candidate;
            }
          }
          lastError = `found ${targets.length} targets, none of type "page" with webSocketDebuggerUrl`;
        }
      } else {
        lastError = `HTTP ${response.status} from ${listUrl}`;
      }
    } catch (err) {
      if (options?.signal?.aborted) {
        throw createAbortError(options.signal);
      }
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (options?.signal?.aborted) {
      throw createAbortError(options.signal);
    }
    const sleepMs = Math.min(100, Math.max(0, deadline - Date.now()));
    if (sleepMs > 0) {
      await sleep(sleepMs, options?.signal);
    }
  }

  throw new Error(
    `Timed out waiting for Chrome DevTools page target on port ${debugPort}: ${lastError}`,
  );
}

/**
 * Minimal Chrome DevTools Protocol client built on Node 26's native WebSocket.
 */
export class CdpClient {
  private ws: WebSocket | null = null;
  private connectingWs: WebSocket | null = null;
  private detachWsListeners: (() => void) | null = null;
  private abortPendingConnect: (() => void) | null = null;
  private connectionEpoch = 0;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly listeners = new Map<string, Set<CdpEventListener>>();
  private readonly closeListeners = new Set<CdpCloseListener>();
  private closed = false;
  private closingIntentionally = false;

  public async connect(
    wsUrl: string,
    timeoutMs = 10_000,
    signal?: AbortSignal,
  ): Promise<void> {
    if (this.ws !== null || this.connectingWs !== null || this.abortPendingConnect !== null) {
      throw new Error('CdpClient is already connected');
    }
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const safeTimeoutMs = sanitizeCdpTimeoutMs(timeoutMs, 10_000);
    const epoch = this.connectionEpoch + 1;
    this.connectionEpoch = epoch;
    this.closed = false;
    this.closingIntentionally = false;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.connectingWs = ws;
      let settled = false;
      let opened = false;
      let lastErrorMessage: string | null = null;

      const detachListeners = (): void => {
        ws.removeEventListener('open', handleOpen);
        ws.removeEventListener('error', handleError);
        ws.removeEventListener('close', handleClose);
        ws.removeEventListener('message', handleMessage);
        if (this.detachWsListeners === detachListeners) {
          this.detachWsListeners = null;
        }
      };

      const closeSocketSafely = (): void => {
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close();
          }
        } catch {
          // Ignore close errors during teardown
        }
      };

      const cleanupHandshake = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', handleAbort);
        if (this.connectingWs === ws) {
          this.connectingWs = null;
        }
        if (this.abortPendingConnect === handleCloseDuringConnect) {
          this.abortPendingConnect = null;
        }
      };

      const failHandshake = (err: Error, intentional: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupHandshake();
        detachListeners();
        if (this.connectionEpoch === epoch) {
          if (intentional) {
            this.closingIntentionally = true;
          }
          this.closed = true;
          if (this.ws === ws) {
            this.ws = null;
          }
        }
        closeSocketSafely();
        reject(err);
      };

      const handleCloseDuringConnect = (): void => {
        failHandshake(new Error('CDP client closed'), true);
      };

      const handleAbort = (): void => {
        failHandshake(
          signal ? createAbortError(signal) : new Error('CDP connection aborted'),
          true,
        );
      };

      const timer = setTimeout(() => {
        failHandshake(new Error(`Timed out connecting to CDP WebSocket ${wsUrl}`), true);
      }, safeTimeoutMs);

      const handleOpen = (): void => {
        if (settled || this.connectingWs !== ws) {
          return;
        }
        if (signal?.aborted) {
          handleAbort();
          return;
        }
        if (this.connectionEpoch !== epoch || this.closed || this.closingIntentionally) {
          failHandshake(new Error('CDP client closed'), false);
          return;
        }
        settled = true;
        opened = true;
        cleanupHandshake();
        this.ws = ws;
        this.detachWsListeners = detachListeners;
        resolve();
      };

      const handleError = (ev: Event): void => {
        if (this.ws !== ws && this.connectingWs !== ws) {
          return;
        }
        const errMsg =
          'message' in ev && typeof (ev as { readonly message?: unknown }).message === 'string'
            ? (ev as { readonly message: string }).message
            : 'WebSocket connection error';
        lastErrorMessage = errMsg;
        if (!settled) {
          failHandshake(new Error(`CDP WebSocket error (${wsUrl}): ${errMsg}`), false);
          return;
        }
        // [R74-5] Ignore late errors from previously closed/replaced sockets.
        if (this.ws !== ws) {
          return;
        }
        this.rejectAllPending(new Error(`CDP WebSocket error: ${errMsg}`));
      };

      const handleClose = (): void => {
        if (this.ws !== ws && this.connectingWs !== ws) {
          return;
        }
        if (!settled) {
          failHandshake(new Error(`CDP WebSocket closed before opening (${wsUrl})`), false);
          return;
        }
        // [R74-5] Ignore late close events from previously closed/replaced sockets.
        if (this.ws !== ws) {
          return;
        }
        const wasIntentional = this.closingIntentionally;
        detachListeners();
        this.ws = null;
        this.closed = true;
        const closeErr = new Error(
          lastErrorMessage !== null
            ? `CDP WebSocket closed (${lastErrorMessage})`
            : 'CDP WebSocket closed unexpectedly',
        );
        this.rejectAllPending(closeErr);
        if (!wasIntentional && opened) {
          this.notifyCloseListeners(closeErr);
        }
      };

      const handleMessage = (ev: MessageEvent): void => {
        if (this.ws !== ws) {
          return;
        }
        this.handleRawMessage(ev.data);
      };

      this.abortPendingConnect = handleCloseDuringConnect;
      this.detachWsListeners = detachListeners;
      signal?.addEventListener('abort', handleAbort, { once: true });
      ws.addEventListener('open', handleOpen);
      ws.addEventListener('error', handleError);
      ws.addEventListener('close', handleClose);
      ws.addEventListener('message', handleMessage);
    });
  }

  public onClose(listener: CdpCloseListener): () => void {
    this.closeListeners.add(listener);
    return () => {
      this.closeListeners.delete(listener);
    };
  }

  public on(eventMethod: string, listener: CdpEventListener): void {
    let set = this.listeners.get(eventMethod);
    if (set === undefined) {
      set = new Set<CdpEventListener>();
      this.listeners.set(eventMethod, set);
    }
    set.add(listener);
  }

  public off(eventMethod: string, listener: CdpEventListener): void {
    const set = this.listeners.get(eventMethod);
    if (set !== undefined) {
      set.delete(listener);
      if (set.size === 0) {
        this.listeners.delete(eventMethod);
      }
    }
  }

  public send<TResult = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<TResult> {
    const ws = this.ws;
    if (this.closed || ws === null || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`Cannot send CDP command "${method}": socket not open`));
    }
    const safeTimeoutMs = sanitizeCdpTimeoutMs(timeoutMs, 30_000);
    const id = this.nextId;
    this.nextId += 1;

    return new Promise<TResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command "${method}" timed out after ${safeTimeoutMs}ms`));
      }, safeTimeoutMs);

      this.pending.set(id, {
        resolve: (value) => resolve(value as TResult),
        reject,
        timer,
        method,
      });

      const payload = params === undefined ? { id, method } : { id, method, params };
      try {
        ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async evaluate<T>(
    expression: string,
    awaitPromise = false,
    timeoutMs = 30_000,
  ): Promise<T> {
    interface EvalResponse {
      readonly result?: { readonly value?: unknown; readonly description?: string };
      readonly exceptionDetails?: {
        readonly text?: string;
        readonly exception?: { readonly description?: string };
      };
    }

    const res = await this.send<EvalResponse>(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise,
      },
      timeoutMs,
    );

    if (res.exceptionDetails !== undefined) {
      const desc =
        res.exceptionDetails.exception?.description ??
        res.exceptionDetails.text ??
        'Unknown Runtime.evaluate exception';
      throw new Error(`Runtime.evaluate failed: ${desc}`);
    }
    return res.result?.value as T;
  }

  public async captureScreenshot(outPath: string): Promise<{ readonly bytes: number }> {
    const res = await this.send<{ readonly data?: string }>('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
    });
    if (typeof res.data !== 'string' || res.data.length === 0) {
      throw new Error(`Page.captureScreenshot returned empty image data for ${outPath}`);
    }
    const buf = Buffer.from(res.data, 'base64');
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, buf);
    return { bytes: buf.byteLength };
  }

  public close(): void {
    this.connectionEpoch += 1;
    this.closingIntentionally = true;
    this.closed = true;
    const cancelConnect = this.abortPendingConnect;
    this.abortPendingConnect = null;
    const detach = this.detachWsListeners;
    this.detachWsListeners = null;
    const connectingWs = this.connectingWs;
    this.connectingWs = null;
    const ws = this.ws;
    this.ws = null;
    this.rejectAllPending(new Error('CDP client closed'));
    if (detach !== null) {
      detach();
    }
    if (cancelConnect !== null) {
      cancelConnect();
    } else if (connectingWs !== null) {
      try {
        if (
          connectingWs.readyState === WebSocket.OPEN ||
          connectingWs.readyState === WebSocket.CONNECTING
        ) {
          connectingWs.close();
        }
      } catch {
        // Ignore close errors
      }
    }
    if (ws !== null) {
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // Ignore close errors
      }
    }
  }

  private handleRawMessage(rawData: unknown): void {
    const text = typeof rawData === 'string' ? rawData : String(rawData);
    let parsed: CdpResponseMessage;
    try {
      parsed = JSON.parse(text) as CdpResponseMessage;
    } catch {
      return;
    }

    if (typeof parsed.id === 'number') {
      const entry = this.pending.get(parsed.id);
      if (entry === undefined) {
        return;
      }
      this.pending.delete(parsed.id);
      clearTimeout(entry.timer);
      if (parsed.error !== undefined) {
        const msg = parsed.error.message ?? 'Unknown CDP error';
        const code = parsed.error.code !== undefined ? ` (code ${parsed.error.code})` : '';
        entry.reject(new Error(`CDP error for "${entry.method}"${code}: ${msg}`));
      } else {
        entry.resolve(parsed.result ?? {});
      }
      return;
    }

    if (typeof parsed.method === 'string') {
      const listeners = this.listeners.get(parsed.method);
      if (listeners === undefined || listeners.size === 0) {
        return;
      }
      const params = parsed.params ?? {};
      for (const listener of listeners) {
        try {
          listener(params);
        } catch {
          // Listener errors must not break the CDP dispatch loop
        }
      }
    }
  }

  private notifyCloseListeners(err: Error): void {
    for (const listener of this.closeListeners) {
      try {
        listener(err);
      } catch {
        // Listener errors must not break WebSocket teardown
      }
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(err);
    }
  }
}
