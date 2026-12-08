// 讓 clipper2-wasm 能在嚴格 CSP 下執行（Gateway 的 script-src 沒有 'unsafe-eval'）。
// Emscripten 的 embind 用 `new Function` 產生兩種呼叫包裝（一般函式／類別方法的 invoker、emval 的 method caller）；
// 這個外掛在建置時把它們換成行為相同、不需要 eval 的閉包版本。WASM 本身只需要 'wasm-unsafe-eval'。
import type { Plugin } from 'vite';

/** 沒有 eval 的 createJsInvoker 替代品（原始碼字串，會被放進 clipper2z.js；測試中以原版逐一比對行為）。 */
export const NO_EVAL_INVOKER_SRC = `function __webosNoEvalInvoker(argTypes,isClassMethodFunc,returns,needsDestructorStack){
var argCount=argTypes.length-2;
var dtorIdx=[];
if(!needsDestructorStack){for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){if(argTypes[i].destructorFunction!==null)dtorIdx.push(i)}}
return function(humanName,throwBindingError,invoker,fn,runDestructors,fromRetWire,toClassParamWire){
var rest=Array.prototype.slice.call(arguments,7);
var toArgWire=rest.slice(0,argCount);
var dtors=rest.slice(argCount);
return function(){
var destructors=needsDestructorStack?[]:null;
var wired=[fn];
var thisWired;
if(isClassMethodFunc){thisWired=toClassParamWire(destructors,this);wired.push(thisWired)}
var argWired=[];
for(var i=0;i<argCount;++i){var w=toArgWire[i](destructors,arguments[i]);argWired.push(w);wired.push(w)}
var rv=invoker.apply(undefined,wired);
if(needsDestructorStack){runDestructors(destructors)}
else{for(var k=0;k<dtorIdx.length;++k){var idx=dtorIdx[k];dtors[k](idx===1?thisWired:argWired[idx-2])}}
if(returns){return fromRetWire(rv)}
}}}
`;

/** 沒有 eval 的 emval method caller（取代 __emval_create_invoker 裡的 new Function）。 */
export const NO_EVAL_EMVAL_SRC = `function __webosNoEvalEmval(kind,argFromPtr,toReturnWire,retIsVoid,toValue,getStringOrSymbol,emval_returnValue){
return function(handle,methodName,destructorsRef,args){
var v,a=[];
var readArgs=function(){for(var i=0;i<argFromPtr.length;i++)a.push(argFromPtr[i](i?args+i*8:args))};
if(kind===0){var f=toValue(handle);readArgs();v=f.apply(undefined,a)}
else if(kind===2){var C=toValue(handle);readArgs();v=Reflect.construct(C,a)}
else if(kind===3){readArgs();v=a[a.length-1]}
else if(kind===1){var o=toValue(handle);var m=o[getStringOrSymbol(methodName)];readArgs();v=m.apply(o,a)}
if(!retIsVoid){return emval_returnValue(toReturnWire,destructorsRef,v)}
}}
`;

export const EVAL_SITE = 'return new Function(args1,invokerFnBody)';
export const EMVAL_EVAL_SITE = 'var invokerFunction=new Function(Object.keys(captures),functionBody)(...Object.values(captures));';
const REPLACEMENT = 'return __webosNoEvalInvoker(argTypes,isClassMethodFunc,returns,needsDestructorStack)';
const EMVAL_REPLACEMENT = 'var invokerFunction=__webosNoEvalEmval(kind,argFromPtr,toReturnWire,retType.isVoid,Emval.toValue,getStringOrSymbol,emval_returnValue);';

/** 修補 clipper2z.js；找不到預期的程式片段（套件升級）時丟出錯誤，避免默默回到需要 eval 的版本。 */
export function patchClipperGlue(code: string): string {
  for (const site of [EVAL_SITE, EMVAL_EVAL_SITE]) {
    if (code.split(site).length !== 2) throw new Error('clipper2-wasm: an embind eval site was not found exactly once; update packages/geom/vite-plugin.ts');
  }
  return NO_EVAL_INVOKER_SRC + NO_EVAL_EMVAL_SRC + code.replace(EVAL_SITE, REPLACEMENT).replace(EMVAL_EVAL_SITE, EMVAL_REPLACEMENT);
}

export function clipperNoEval(): Plugin {
  return {
    name: 'webos-clipper-no-eval',
    transform(code, id) {
      if (!/clipper2-wasm[\\/]dist[\\/]es[\\/]clipper2z\.js(\?|$)/.test(id)) return null;
      return { code: patchClipperGlue(code), map: null };
    },
    // 輸出裡若還有 clipper2z 的 Function(…)（例如 Worker 的建置沒套用這個外掛：worker.plugins 不會沿用主要外掛），建置直接失敗。
    renderChunk(code, chunk) {
      if (!chunk.moduleIds.some((id) => /clipper2z\.js(\?|$)/.test(id))) return null;
      if (/[^\w.$]Function\(/.test(code)) throw new Error(`clipper2-wasm eval site survived in ${chunk.fileName}; clipperNoEval() must also run in the worker build (worker.plugins)`);
      return null;
    },
  };
}
