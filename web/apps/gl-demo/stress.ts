// 復原／重做壓力測試：執行大量操作，再全部復原、全部重做，確認狀態逐步一致。
import { rng, type DemoModel } from './model';

export interface StressResult {
  ok: boolean;
  steps: number;
  ms: number;
  message: string;
}

/**
 * 在模型上執行 `steps` 個命令（移動與刪除交錯），
 * 然後復原到起點（指紋必須等於起始狀態）、再重做到終點（指紋必須等於執行後的狀態）。
 * 結束時狀態與執行後相同。
 */
export function runStress(model: DemoModel, steps = 1000, seed = 7): StressResult {
  const t0 = performance.now();
  const r = rng(seed);
  const store = model.store;
  const startDepth = model.history.undoDepth;
  const before = store.checksum();
  const liveBefore = store.liveCount;
  const alive = (): number[] => {
    const out: number[] = [];
    for (let i = 0; i < store.n; i++) if (store.alive[i]) out.push(i);
    return out;
  };
  const pool = alive();
  const trace: number[] = [before];
  let done = 0;
  for (let i = 0; i < steps; i++) {
    const pick = (k: number) => Array.from({ length: k }, () => pool[Math.floor(r() * pool.length)]).filter((id, j, a) => a.indexOf(id) === j && store.alive[id]);
    const ids = pick(1 + Math.floor(r() * 20)).sort((a, b) => a - b);
    // 3 次移動 : 1 次刪除；移動量是整數，Float64 精確
    const ok = i % 4 === 3 ? model.deleteIds(ids.slice(0, 3)) : model.moveSelected(Math.floor(r() * 21) - 10, Math.floor(r() * 21) - 10, ids);
    if (!ok) continue;
    done++;
    trace[model.history.undoDepth - startDepth] = store.checksum(); // 被合併的命令覆寫同一層
  }
  const after = store.checksum();
  const liveAfter = store.liveCount;
  // 不同的移動可能剛好合併（相同 ids）：以實際增加的深度為準
  const depth = model.history.undoDepth - startDepth;
  for (let i = depth - 1; i >= 0; i--) {
    model.history.undo();
    if (store.checksum() !== trace[i]) return fail(`復原到第 ${i} 步的狀態不一致`, steps, t0);
  }
  if (store.checksum() !== before || store.liveCount !== liveBefore) return fail('全部復原後與起始狀態不同', steps, t0);
  for (let i = 1; i <= depth; i++) {
    model.history.redo();
    if (store.checksum() !== trace[i]) return fail(`重做到第 ${i} 步的狀態不一致`, steps, t0);
  }
  if (store.checksum() !== after || store.liveCount !== liveAfter) return fail('全部重做後與執行後狀態不同', steps, t0);
  const ms = performance.now() - t0;
  return { ok: true, steps: done, ms, message: `${done} 步執行、${depth} 次復原、${depth} 次重做，每一步的狀態都一致（${ms.toFixed(0)} ms）` };
}

function fail(message: string, steps: number, t0: number): StressResult {
  return { ok: false, steps, ms: performance.now() - t0, message };
}
