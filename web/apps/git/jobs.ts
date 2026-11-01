// 背景任務（clone／fetch／pull／push）的追蹤：訂閱 job 事件，並以輪詢作為事件遺失時的備援。
import { jobsApi } from '../../src/api';
import { isJobDone } from './model';
import type { JobUpdate } from './types';
import type { Events } from './events';

export interface TrackedJob {
  id: string;
  label: string;
  update: JobUpdate;
}

export class Jobs {
  readonly active = new Map<string, TrackedJob>();
  onChange: () => void = () => {};
  private waiters = new Map<string, (u: JobUpdate) => void>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    events: Events,
    private poll: (id: string) => Promise<JobUpdate> = (id) => jobsApi.get(id) as Promise<JobUpdate>,
    private pollMs = 2000,
  ) {
    events.on('job', (u) => this.apply(u));
  }

  /** 追蹤一個任務，完成（成功、失敗或取消）時 resolve。 */
  track(id: string, label: string): Promise<JobUpdate> {
    const first: JobUpdate = { id, state: 'queued', progress: 0 };
    this.active.set(id, { id, label, update: first });
    this.onChange();
    this.ensureTimer();
    return new Promise((resolve) => this.waiters.set(id, resolve));
  }

  apply(u: JobUpdate) {
    const t = this.active.get(u.id);
    if (!t) return;
    t.update = u;
    if (isJobDone(u.state)) {
      this.active.delete(u.id);
      const w = this.waiters.get(u.id);
      this.waiters.delete(u.id);
      w?.(u);
    }
    this.onChange();
  }

  private ensureTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.active.size === 0) {
        clearInterval(this.timer);
        this.timer = undefined;
        return;
      }
      for (const id of [...this.active.keys()]) {
        this.poll(id).then(
          (u) => this.apply(u),
          () => undefined,
        );
      }
    }, this.pollMs);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
