// Web Worker 入口：`new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })`
import { defineWorker } from '@webos/worker';
import { edaTasks } from './worker-tasks';

defineWorker({ handlers: edaTasks });
