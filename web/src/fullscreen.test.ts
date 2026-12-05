import { describe, expect, it, vi } from 'vitest';
import { EdaFullscreen, keyboardLockApi, type FullscreenDoc, type KeyboardLockApi } from './fullscreen';
import type { WindowState } from './sdk/protocol';

/** 模擬 document 的全螢幕狀態。 */
function fakeDoc() {
  const fns = new Set<() => void>();
  const doc = {
    fullscreenElement: null as Element | null,
    exitFullscreen: vi.fn(async () => {
      doc.fullscreenElement = null;
      for (const f of fns) f();
    }),
    addEventListener: (_t: string, f: () => void) => fns.add(f),
    removeEventListener: (_t: string, f: () => void) => fns.delete(f),
  };
  const el = (name: string) => {
    const e = {
      name,
      requestFullscreen: vi.fn(async () => {
        doc.fullscreenElement = e as unknown as Element;
        for (const f of fns) f();
      }),
    };
    return e as unknown as Element & { requestFullscreen: () => Promise<void> };
  };
  // 使用者按住 Esc 離開
  const userExit = () => {
    doc.fullscreenElement = null;
    for (const f of fns) f();
  };
  return { doc: doc as FullscreenDoc & typeof doc, el, userExit };
}

function setup(keyboard?: KeyboardLockApi) {
  const f = fakeDoc();
  const changes: [string, WindowState][] = [];
  const fs = new EdaFullscreen({ doc: f.doc, keyboard, onChange: (id, st) => changes.push([id, st]) });
  return { ...f, fs, changes };
}

describe('EDA fullscreen + Keyboard Lock (PARITY §3.3)', () => {
  it('locks the keyboard while the window is fullscreen and unlocks when the user leaves', async () => {
    const kb = { lock: vi.fn(async () => undefined), unlock: vi.fn() };
    const { fs, el, changes, userExit } = setup(kb);
    const a = el('a');
    expect(await fs.enter('w1', a)).toEqual({ fullscreen: true, keyboardLocked: true });
    expect(kb.lock).toHaveBeenCalledWith();
    expect(fs.active()).toBe('w1');
    expect(fs.state('w2')).toEqual({ fullscreen: false, keyboardLocked: false });
    userExit();
    expect(kb.unlock).toHaveBeenCalledTimes(1);
    expect(fs.active()).toBeNull();
    expect(changes).toEqual([
      ['w1', { fullscreen: true, keyboardLocked: true }],
      ['w1', { fullscreen: false, keyboardLocked: false }],
    ]);
  });

  it('stays fullscreen without a lock when the browser has no Keyboard Lock (Firefox) or refuses it', async () => {
    const { fs, el } = setup();
    expect(await fs.enter('w1', el('a'))).toEqual({ fullscreen: true, keyboardLocked: false });
    const refused = setup({ lock: vi.fn(async () => Promise.reject(new Error('NotAllowed'))), unlock: vi.fn() });
    expect(await refused.fs.enter('w1', refused.el('a'))).toEqual({ fullscreen: true, keyboardLocked: false });
  });

  it('switching windows exits the previous one first; closing the window exits', async () => {
    const kb = { lock: vi.fn(async () => undefined), unlock: vi.fn() };
    const { fs, el, doc, changes } = setup(kb);
    await fs.enter('w1', el('a'));
    await fs.enter('w2', el('b'));
    expect(changes.map(([id, s]) => `${id}:${s.fullscreen}`)).toEqual(['w1:true', 'w1:false', 'w2:true']);
    fs.closing('w1'); // 不是全螢幕的視窗：不影響
    expect(fs.active()).toBe('w2');
    fs.closing('w2');
    await Promise.resolve();
    expect(doc.exitFullscreen).toHaveBeenCalledTimes(2);
    expect(fs.active()).toBeNull();
    expect(kb.unlock).toHaveBeenCalledTimes(2);
  });

  it('a refused fullscreen request (no user activation) rejects and changes nothing', async () => {
    const { fs, changes } = setup();
    const bad = { requestFullscreen: vi.fn(async () => Promise.reject(new TypeError('Permissions check failed'))) } as unknown as Element & { requestFullscreen: () => Promise<void> };
    await expect(fs.enter('w1', bad)).rejects.toThrow('Permissions');
    expect(fs.active()).toBeNull();
    expect(changes).toEqual([]);
  });

  it('detects the Keyboard Lock API', () => {
    expect(keyboardLockApi({ keyboard: { lock: async () => undefined, unlock: () => undefined } } as unknown as Navigator)).toBeDefined();
    expect(keyboardLockApi({} as Navigator)).toBeUndefined();
  });
});
