// node:worker_threads 版的 Worker 入口（開發／效能量測用）：把 parentPort 包成 defineWorker 需要的 scope。
import { parentPort } from 'node:worker_threads';
import { defineWorker } from '@webos/worker';
import { edaTasks } from '../worker-tasks.ts';

defineWorker({
  handlers: edaTasks,
  scope: {
    addEventListener: (_type, fn) => parentPort.on('message', (data) => fn({ data })),
    postMessage: (m, transfer) => parentPort.postMessage(m, transfer),
  },
});
