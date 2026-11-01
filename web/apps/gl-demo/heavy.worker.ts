// 背景工作：在 Worker 內計算線段相交對數。
import { defineWorker, withTransfer } from '@webos/worker';
import { countAllPairs } from './compute';

const yieldToLoop = () => new Promise<void>((r) => setTimeout(r, 0));

defineWorker({
  handlers: {
    pairs: async (payload: { coords: Float64Array }, ctx) => {
      const r = await countAllPairs(payload.coords, {
        signal: ctx.signal,
        onBatch: async (fraction) => {
          ctx.progress(fraction);
          await yieldToLoop(); // 讓 Worker 有機會收到取消訊息
        },
      });
      return withTransfer(r, []);
    },
  },
});
