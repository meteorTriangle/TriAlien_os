// 轉檔 Worker：STEP 的 occt WASM 在第一次轉 STEP 時才動態載入（dynamic import ＋ 同源 .wasm）。
import { defineWorker, withTransfer } from '@webos/worker';
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';
import { convertToGlb, type ConvertOptions, type SourceKind } from './convert-core';
import type { OcctLoader, OcctModule } from './step';

/** 超過這個大小的 STEP 轉完後就丟掉 WASM 實例（WASM 記憶體只增不減），下次再載入。 */
const RELEASE_ABOVE_BYTES = 16 * 1024 * 1024;

let occt: Promise<OcctModule> | undefined;

const loadOcct: OcctLoader = () => {
  occt ??= (async () => {
    const [mod, res] = await Promise.all([import('occt-import-js'), fetch(wasmUrl)]);
    if (!res.ok) throw new Error(`failed to load occt wasm: HTTP ${res.status}`);
    const wasmBinary = await res.arrayBuffer();
    const factory = (mod as { default?: typeof mod.default }).default ?? (mod as unknown as typeof mod.default);
    return factory({ wasmBinary });
  })().catch((e) => {
    occt = undefined;
    throw e;
  });
  return occt;
};

interface Payload {
  kind: SourceKind;
  bytes: Uint8Array;
  options?: ConvertOptions;
}

defineWorker({
  handlers: {
    async convert(payload: Payload, ctx) {
      try {
        const r = await convertToGlb(payload.bytes, payload.kind, payload.options ?? {}, {
          stepLoader: loadOcct,
          signal: ctx.signal,
          progress: (p) => ctx.progress(p),
        });
        return withTransfer(r, [r.glb.buffer]);
      } catch (e) {
        // WASM 執行期錯誤之後實例可能已損壞，丟掉重載。
        if (payload.kind === 'step') occt = undefined;
        throw e;
      } finally {
        if (payload.kind === 'step' && payload.bytes.byteLength > RELEASE_ABOVE_BYTES) occt = undefined;
      }
    },
  },
});
