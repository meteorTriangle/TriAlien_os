import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { HELPER_ANCHOR, INVOKER_EVAL_SITE, METHOD_CALLER_EVAL_SITE, licenseFiles, model3d, occtNoEval, patchOcctGlue } from './vite-plugin';

const req = createRequire(import.meta.url);
const gluePath = req.resolve('occt-import-js');
const glue = readFileSync(gluePath, 'utf8');
const box = new Uint8Array(readFileSync(new URL('./fixtures/box.step', import.meta.url)));

/** 在禁止 eval／new Function 的 vm context 載入 glue（等同 CSP 沒有 'unsafe-eval'）。 */
async function loadInNoEvalContext(code: string) {
  const mod = { exports: {} };
  const sandbox: Record<string, unknown> = {
    require: req,
    process: (globalThis as { process?: unknown }).process,
    module: mod,
    exports: mod.exports,
    __dirname: gluePath.replace(/[\\/][^\\/]*$/, ''),
    __filename: gluePath,
    console,
    setTimeout,
    clearTimeout,
    URL,
    TextDecoder,
    TextEncoder,
    performance,
  };
  const ctx = createContext(sandbox, { codeGeneration: { strings: false, wasm: true } });
  runInContext(code, ctx, { filename: 'occt-import-js.js' });
  const factory = mod.exports as () => Promise<{ ReadStepFile(b: unknown, p: unknown): unknown }>;
  const occt = await factory();
  const U8 = runInContext('Uint8Array', ctx) as Uint8ArrayConstructor;
  return () => JSON.stringify(occt.ReadStepFile(new U8(box), null));
}

describe('occt no-eval patch', () => {
  it('the upstream glue needs eval (without the patch it fails under a no-eval context)', async () => {
    const read = await loadInNoEvalContext(glue).catch((e: unknown) => e);
    const outcome = typeof read === 'function' ? (() => { try { read(); return 'ok'; } catch (e) { return e; } })() : read;
    expect((outcome as Error).name).toBe('EvalError');
    expect(String((outcome as Error).message)).toMatch(/code generation from strings disallowed/i);
  });

  it('the patched glue runs without eval and gives identical results to the original', async () => {
    const patched = patchOcctGlue(glue);
    expect(patched).not.toContain('newFunc(Function,');
    const readPatched = await loadInNoEvalContext(patched);
    const a = readPatched();
    expect(JSON.parse(a as string).success).toBe(true);

    // 原版在可以 eval 的環境（一般 Node）的結果
    const occt = await (req('occt-import-js') as () => Promise<{ ReadStepFile(b: unknown, p: unknown): unknown }>)();
    expect(a).toBe(JSON.stringify(occt.ReadStepFile(box, null)));
  }, 60_000);

  it('fails loudly when upstream changes (sites missing or duplicated)', () => {
    for (const site of [INVOKER_EVAL_SITE, METHOD_CALLER_EVAL_SITE, HELPER_ANCHOR]) {
      expect(() => patchOcctGlue(glue.replace(site, 'x'))).toThrow(/update packages\/model3d\/vite-plugin/);
      expect(() => patchOcctGlue(glue + site)).toThrow(/update packages\/model3d\/vite-plugin/);
    }
  });

  it('plugin transform only touches the occt glue file and renderChunk rejects survivors', () => {
    const p = occtNoEval() as unknown as { transform(code: string, id: string): { code: string } | null; renderChunk(code: string, chunk: { fileName: string }): unknown };
    expect(p.transform('anything', '/x/other.js')).toBeNull();
    expect(p.transform(glue, '/x/node_modules/occt-import-js/dist/occt-import-js.js?v=1')!.code).toContain('__webosNoEvalInvoker');
    expect(() => p.transform('broken', '/x/node_modules/occt-import-js/dist/occt-import-js.js')).toThrow();
    expect(p.renderChunk('clean', { fileName: 'a.js' })).toBeNull();
    expect(() => p.renderChunk('x newFunc(Function,args) y', { fileName: 'a.js' })).toThrow(/worker/);
  });

  it('model3d() configures the worker build (es format + plugins)', () => {
    const cfg = (model3d()[1] as unknown as { config(): { worker: { format: string; plugins: () => unknown[] } } }).config();
    expect(cfg.worker.format).toBe('es');
    expect(cfg.worker.plugins()).toHaveLength(1);
  });

  it('emits the LGPL/MIT license texts only when the occt wasm is in the bundle', () => {
    const files = licenseFiles();
    expect(files.map((f) => f.fileName)).toEqual(['vendor/licenses/occt-import-js.LGPL-2.1.txt', 'vendor/licenses/opencascade.LGPL-2.1.txt', 'vendor/licenses/three.MIT.txt']);
    expect(files[0]!.source).toMatch(/GNU LESSER GENERAL PUBLIC LICENSE/);
    expect(files[2]!.source).toMatch(/Permission is hereby granted/);
    const gen = (model3d()[1] as unknown as { generateBundle(this: { emitFile(f: { fileName: string }): void }, o: unknown, b: Record<string, unknown>): void }).generateBundle;
    const emitted: string[] = [];
    const ctx = { emitFile: (f: { fileName: string }) => void emitted.push(f.fileName) };
    gen.call(ctx, {}, { 'assets/index-abc.js': {} });
    expect(emitted).toEqual([]);
    gen.call(ctx, {}, { 'assets/occt-import-js-BhHfLpto.wasm': {} });
    expect(emitted).toHaveLength(3);
  });
});
