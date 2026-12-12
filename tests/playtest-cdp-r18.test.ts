import { afterEach, describe, expect, it } from 'vitest';
import { CdpClient } from '../tools/playtest/cdp.ts';

class FakeWebSocket {
  public static readonly CONNECTING = 0;
  public static readonly OPEN = 1;
  public static readonly CLOSING = 2;
  public static readonly CLOSED = 3;

  public readyState = FakeWebSocket.CONNECTING;
  public closedCount = 0;
  public readonly url: string;
  private readonly listeners = new Map<string, Set<(ev: Event) => void>>();

  public constructor(url: string) {
    this.url = url;
    FakeWebSocket.lastInstance = this;
  }

  public static lastInstance: FakeWebSocket | null = null;

  public addEventListener(type: string, fn: (ev: Event) => void): void {
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  public removeEventListener(type: string, fn: (ev: Event) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  public emit(type: string, ev: Event = {} as Event): void {
    const set = this.listeners.get(type);
    if (set === undefined) {
      return;
    }
    for (const fn of [...set]) {
      fn(ev);
    }
  }

  public close(): void {
    this.closedCount += 1;
    this.readyState = FakeWebSocket.CLOSED;
  }

  public send(): void {
    // no-op
  }
}

describe('[R18-AUD-4] CdpClient handshake close() lifecycle', () => {
  const OriginalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    globalThis.WebSocket = OriginalWebSocket;
    FakeWebSocket.lastInstance = null;
  });

  it('closes connecting WebSocket and rejects connect() when close() is called mid-handshake', async () => {
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

    const cdp = new CdpClient();
    const connectPromise = cdp.connect('ws://127.0.0.1:9222/devtools/page/r18', 5_000);
    const ws = FakeWebSocket.lastInstance;
    expect(ws).not.toBeNull();

    cdp.close();

    // Even if a late 'open' event arrives on the fake socket, connect() must have rejected and closed the socket.
    ws!.emit('open');

    await expect(connectPromise).rejects.toThrow(/closed/i);
    expect(ws!.closedCount, '[R18-AUD-4] connecting socket must be closed on close()').toBe(1);
    expect(ws!.readyState).toBe(FakeWebSocket.CLOSED);
    await expect(cdp.send('Runtime.evaluate', { expression: '1' })).rejects.toThrow(/not open/i);
  });

  it('[RedTeam P1] stale close/error/message events from a closed socket never corrupt a subsequent reconnect', async () => {
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

    const cdp = new CdpClient();
    const p1 = cdp.connect('ws://127.0.0.1:9222/devtools/page/first', 5_000);
    const ws1 = FakeWebSocket.lastInstance!;
    cdp.close();
    await expect(p1).rejects.toThrow(/closed/i);

    // Start a fresh reconnect before ws1's async 'close' event arrives
    const p2 = cdp.connect('ws://127.0.0.1:9222/devtools/page/second', 5_000);
    const ws2 = FakeWebSocket.lastInstance!;
    expect(ws2).not.toBe(ws1);

    // Delayed events from ws1 must be ignored completely
    ws1.emit('error', { message: 'stale ws1 err' } as unknown as Event);
    ws1.emit('close');

    ws2.readyState = FakeWebSocket.OPEN;
    ws2.emit('open');
    await expect(p2).resolves.toBeUndefined();
    expect(ws2.closedCount).toBe(0);
    expect(ws2.readyState).toBe(FakeWebSocket.OPEN);

    // Even after ws2 opens, late ws1 close must not tear down ws2 or fire close listeners
    let closeEvents = 0;
    cdp.onClose(() => {
      closeEvents += 1;
    });
    ws1.emit('close');
    expect(closeEvents).toBe(0);
    expect(ws2.closedCount).toBe(0);

    cdp.close();
    expect(ws2.closedCount).toBe(1);
  });
});
