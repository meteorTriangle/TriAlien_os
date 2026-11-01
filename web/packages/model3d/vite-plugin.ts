// 讓 occt-import-js 能在嚴格 CSP 下執行（Gateway 的 script-src 沒有 'unsafe-eval'）。
// 它的 Emscripten embind 在兩處用 `Function(...)` 動態產生呼叫包裝（函式 invoker、emval method caller）；
// 這個外掛在建置時把它們換成行為相同、不需要 eval 的閉包版本。WASM 本身只需要 'wasm-unsafe-eval'。
// 另外：convert.worker.ts 有動態 import（occt 懶載入），Worker 輸出必須是 ES 格式，並且 Worker 的建置也要套用這個外掛。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

/** 取代 craftInvokerFunction 裡的 `newFunc(Function,args)(...closureArgs)`。 */
export const NO_EVAL_INVOKER_SRC = `function __webosNoEvalInvoker(argTypes,isClassMethodFunc,returns,isAsync){
var needsDestructorStack=usesDestructorStack(argTypes);
var argCount=argTypes.length-2;
var dtorIdx=[];
if(!needsDestructorStack){for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){if(argTypes[i].destructorFunction!==null)dtorIdx.push(i)}}
return function(humanName,throwBindingError,invoker,fn,runDestructors,retType,classParam){
var rest=Array.prototype.slice.call(arguments,7);
var argTypesC=rest.slice(0,argCount);
var dtors=rest.slice(argCount);
return function(){
var destructors=needsDestructorStack?[]:null;
var thisWired;
var wired=[fn];
if(isClassMethodFunc){thisWired=classParam["toWireType"](destructors,this);wired.push(thisWired)}
var argWired=[];
for(var i=0;i<argCount;++i){var w=argTypesC[i]["toWireType"](destructors,arguments[i]);argWired.push(w);wired.push(w)}
var rv=invoker.apply(undefined,wired);
if(needsDestructorStack){runDestructors(destructors)}
else{for(var k=0;k<dtorIdx.length;++k){var idx=dtorIdx[k];dtors[k](idx===1?thisWired:argWired[idx-2])}}
if(returns){return retType["fromWireType"](rv)}
}}}
`;

/** 取代 __emval_get_method_caller 裡的 `newFunc(Function,params)(...args)`。 */
export const NO_EVAL_METHOD_CALLER_SRC = `function __webosNoEvalMethodCaller(retType,types,kind,emval_returnValue){
return function(obj,func,destructorsRef,args){
var a=[];var offset=0;
for(var i=0;i<types.length;++i){a.push(types[i].readValueFromPointer(args+offset));offset+=types[i].argPackAdvance}
var rv;
if(kind===0)rv=func.call(obj,...a);
else if(kind===1)rv=new func(...a);
else rv=func.call(...a);
if(!retType.isVoid){return emval_returnValue(retType,destructorsRef,rv)}
}}
`;

export const INVOKER_EVAL_SITE = 'var invokerFn=newFunc(Function,args)(...closureArgs);';
export const METHOD_CALLER_EVAL_SITE = 'var invokerFunction=newFunc(Function,params)(...args);';
export const HELPER_ANCHOR = 'function newFunc(constructor,argumentList){';
const INVOKER_REPLACEMENT = 'var invokerFn=__webosNoEvalInvoker(argTypes,isClassMethodFunc,returns,isAsync)(...closureArgs);';
const METHOD_CALLER_REPLACEMENT = 'var invokerFunction=__webosNoEvalMethodCaller(retType,types,kind,emval_returnValue);';

const once = (code: string, s: string) => code.split(s).length === 2;

/** 修補 occt-import-js.js；找不到預期的程式片段（套件升級）時丟出錯誤，避免默默回到需要 eval 的版本。 */
export function patchOcctGlue(code: string): string {
  for (const site of [INVOKER_EVAL_SITE, METHOD_CALLER_EVAL_SITE, HELPER_ANCHOR]) {
    if (!once(code, site)) throw new Error('occt-import-js: an embind eval site was not found exactly once; update packages/model3d/vite-plugin.ts');
  }
  return code.replace(HELPER_ANCHOR, () => NO_EVAL_INVOKER_SRC + NO_EVAL_METHOD_CALLER_SRC + HELPER_ANCHOR).replace(INVOKER_EVAL_SITE, () => INVOKER_REPLACEMENT).replace(METHOD_CALLER_EVAL_SITE, () => METHOD_CALLER_REPLACEMENT);
}

const GLUE_ID = /occt-import-js[\\/]dist[\\/]occt-import-js\.js(\?|$)/;

/** 只有 occt 的修補（不改 Vite 設定）；一般請用 `model3d()`。 */
export function occtNoEval(): Plugin {
  return {
    name: 'webos-occt-no-eval',
    transform(code, id) {
      if (!GLUE_ID.test(id)) return null;
      return { code: patchOcctGlue(code), map: null };
    },
    // 建置時若輸出仍含 occt 的 eval 呼叫（外掛沒套用到 Worker 建置），直接失敗。
    renderChunk(code, chunk) {
      if (code.includes('newFunc(Function,')) throw new Error(`occt-import-js eval site survived in ${chunk.fileName}; the model3d plugin must also run in the worker build (worker.plugins)`);
      return null;
    },
  };
}

/** LGPL／MIT 授權全文隨建置輸出一起提供（dist/vendor/licenses/）；只在輸出含有 occt .wasm 時才發出。 */
export function licenseFiles(): Array<{ fileName: string; source: string }> {
  const req = createRequire(import.meta.url);
  // three 的 exports 不含 package.json，所以由入口檔路徑回推套件目錄。
  const dir = (pkg: string) => {
    const m = new RegExp(`^(.*[\\\\/]node_modules[\\\\/]${pkg}[\\\\/])`).exec(req.resolve(pkg));
    if (!m) throw new Error(`cannot locate package directory of ${pkg}`);
    return m[1]!;
  };
  const occt = dir('occt-import-js');
  return [
    { fileName: 'vendor/licenses/occt-import-js.LGPL-2.1.txt', source: readFileSync(`${occt}dist/license.occt-import-js.txt`, 'utf8') },
    { fileName: 'vendor/licenses/opencascade.LGPL-2.1.txt', source: readFileSync(`${occt}dist/license.occt.txt`, 'utf8') },
    { fileName: 'vendor/licenses/three.MIT.txt', source: readFileSync(`${dir('three')}LICENSE`, 'utf8') },
  ];
}

/**
 * 在 vite.config.ts：`plugins: [model3d()]`。除了套用 occt 修補，也設定 Worker 建置：
 * `worker.format = 'es'`（Worker 內有動態 import）與 `worker.plugins`（Worker 的建置不會自動沿用主要外掛），
 * 並在輸出含有 occt .wasm 時附上第三方授權全文。
 */
export function model3d(): Plugin[] {
  return [
    occtNoEval(),
    {
      name: 'webos-model3d-config',
      config() {
        return { worker: { format: 'es' as const, plugins: () => [occtNoEval()] } };
      },
      generateBundle(_options, bundle) {
        if (!Object.keys(bundle).some((f) => /occt-import-js-[^/]*\.wasm$/.test(f))) return;
        for (const f of licenseFiles()) this.emitFile({ type: 'asset', fileName: f.fileName, source: f.source });
      },
    },
  ];
}
