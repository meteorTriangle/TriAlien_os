// Web Worker 入口：DRC（含選擇性的重新填充覆銅），見 worker-task.ts。
import { defineWorker } from '@webos/worker';
import { drcTasks } from './worker-task';

defineWorker({ handlers: drcTasks });
