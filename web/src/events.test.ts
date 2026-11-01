import { describe, expect, it, vi } from 'vitest';
import { CLOSE_AUTH_EXPIRED, CLOSE_TRY_AGAIN, EventStream, wsURL, type WSLike } from './events';

class FakeWS implements WSLike {
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  closed = false;
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.({} as Event);
  }
  msg(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
  drop(code: number) {
    this.onclose?.({ code } as CloseEvent);
  }
}

function setup() {
  const sockets: FakeWS[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const events: [string, unknown][] = [];
  const onAuthExpired = vi.fn();
  const s = new EventStream({
    url: 'ws://x/ws',
    onEvent: (t, d) => events.push([t, d]),
    onAuthExpired,
    factory: () => {
      const w = new FakeWS();
      sockets.push(w);
      return w;
    },
    schedule: (fn, ms) => timers.push({ fn, ms }),
  });
  return { s, sockets, timers, events, onAuthExpired };
}

describe('EventStream', () => {
  it('dispatches typed messages and ignores junk', () => {
    const { s, sockets, events } = setup();
    s.start();
    const w = sockets[0];
    w.open();
    w.msg(JSON.stringify({ type: 'fs', event: { path: 'user:/a' } }));
    w.msg(JSON.stringify({ type: 'job', job: { id: '1' } }));
    w.msg(JSON.stringify({ type: 'sys', sys: { cpu_percent: 1 } }));
    w.msg(JSON.stringify({ type: 'git.sync', sync: { id: 's1', state: 'idle', new_commits: 2 } }));
    w.msg(JSON.stringify({ type: 'git.sync', git_sync: { id: 's2' } }));
    w.msg(JSON.stringify({ type: 'other' }));
    w.msg('not json');
    w.msg('null');
    w.msg(new ArrayBuffer(4));
    expect(events).toEqual([
      ['fs', { path: 'user:/a' }],
      ['job', { id: '1' }],
      ['sys', { cpu_percent: 1 }],
      ['git.sync', { id: 's1', state: 'idle', new_commits: 2 }],
      ['git.sync', { id: 's2' }],
    ]);
  });

  it('reconnects with exponential backoff, reset after a successful open', () => {
    const { s, sockets, timers } = setup();
    s.start();
    sockets[0].drop(1006);
    expect(timers.at(-1)!.ms).toBe(1000);
    timers.at(-1)!.fn();
    sockets[1].drop(1006);
    expect(timers.at(-1)!.ms).toBe(2000);
    timers.at(-1)!.fn();
    sockets[2].drop(1006);
    expect(timers.at(-1)!.ms).toBe(4000);
    timers.at(-1)!.fn();
    sockets[3].open();
    expect(s.retryDelay).toBe(1000);
    for (let i = 0; i < 20; i++) {
      sockets.at(-1)!.drop(1006);
      timers.at(-1)!.fn();
    }
    expect(s.retryDelay).toBe(30000);
  });

  it('reconnects immediately on 1013 and stops on 4001', () => {
    const { s, sockets, timers, onAuthExpired } = setup();
    s.start();
    sockets[0].drop(CLOSE_TRY_AGAIN);
    expect(timers.at(-1)!.ms).toBe(0);
    timers.at(-1)!.fn();
    sockets[1].drop(CLOSE_AUTH_EXPIRED);
    expect(onAuthExpired).toHaveBeenCalledOnce();
    expect(timers).toHaveLength(1);
  });

  it('stop closes the socket and prevents reconnects', () => {
    const { s, sockets, timers } = setup();
    s.start();
    s.stop();
    expect(sockets[0].closed).toBe(true);
    sockets[0].drop(1000);
    expect(timers).toHaveLength(0);
  });
});

describe('wsURL', () => {
  it('maps the page scheme', () => {
    expect(wsURL({ protocol: 'http:', host: 'pi:8080' })).toBe('ws://pi:8080/ws');
    expect(wsURL({ protocol: 'https:', host: 'pi' }, '/ws/term')).toBe('wss://pi/ws/term');
  });
});
