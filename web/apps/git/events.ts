// 事件來源：在殼層內以 SDK（postMessage）接收 job／git.sync；獨立開啟（開發、mock）時自己連 /ws。
import { EventStream, wsURL } from '../../src/events';
import type { WebOS } from '../../src/sdk/client';
import type { JobUpdate, SyncUpdate } from './types';

export interface EventMap {
  job: JobUpdate;
  'git.sync': SyncUpdate;
}

type Listener<K extends keyof EventMap> = (data: EventMap[K]) => void;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export class Events {
  private listeners: { [K in keyof EventMap]: Set<Listener<K>> } = { job: new Set(), 'git.sync': new Set() };
  private stream: EventStream | null = null;
  private offs: (() => void)[] = [];

  constructor(private webos: WebOS) {}

  /** 開始接收事件（重複呼叫無效）。 */
  start() {
    if (this.stream || this.offs.length) return;
    if (this.webos.embedded) {
      this.offs.push(this.webos.on('job', (d) => this.emit('job', d)));
      this.offs.push(this.webos.on('git.sync', (d) => this.emit('git.sync', d)));
      return;
    }
    this.stream = new EventStream({
      url: wsURL(location),
      onEvent: (topic, data) => {
        if (topic === 'job' || topic === 'git.sync') this.emit(topic, data);
      },
      onAuthExpired: () => {},
    });
    this.stream.start();
  }

  stop() {
    this.stream?.stop();
    this.stream = null;
    for (const off of this.offs) off();
    this.offs = [];
  }

  on<K extends keyof EventMap>(topic: K, fn: Listener<K>): () => void {
    (this.listeners[topic] as Set<Listener<K>>).add(fn);
    return () => (this.listeners[topic] as Set<Listener<K>>).delete(fn);
  }

  private emit(topic: keyof EventMap, data: unknown) {
    if (!isObj(data) || typeof data.id !== 'string') return;
    for (const fn of this.listeners[topic] as Set<(d: unknown) => void>) fn(data);
  }
}
