import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EMVAL_EVAL_SITE, EVAL_SITE, NO_EVAL_EMVAL_SRC, NO_EVAL_INVOKER_SRC, clipperNoEval, patchClipperGlue } from './vite-plugin';

describe('clipper no-eval patch', () => {
  const glue = readFileSync(new URL('../../node_modules/clipper2-wasm/dist/es/clipper2z.js', import.meta.url), 'utf8');

  it('removes the embind eval site from the real glue and keeps the rest intact', () => {
    expect(glue.split(EVAL_SITE)).toHaveLength(2);
    expect(glue.split(EMVAL_EVAL_SITE)).toHaveLength(2);
    const patched = patchClipperGlue(glue);
    expect(patched).not.toContain(EVAL_SITE);
    expect(patched).not.toContain(EMVAL_EVAL_SITE);
    expect(patched).not.toMatch(/new Function|[^.\w]Function\(|eval\(/);
    expect(patched).toContain('__webosNoEvalInvoker(argTypes');
    expect(patched.length).toBeGreaterThan(glue.length);
  });

  it('fails loudly when the expected code is missing or duplicated', () => {
    expect(() => patchClipperGlue('function x(){}')).toThrow('update packages/geom/vite-plugin.ts');
    expect(() => patchClipperGlue(`${EVAL_SITE};${EVAL_SITE};${EMVAL_EVAL_SITE}`)).toThrow();
    expect(() => patchClipperGlue(EVAL_SITE)).toThrow(); // 缺少 emval 那一處
  });

  it('the plugin only touches the ES glue file', () => {
    const t = clipperNoEval().transform as (code: string, id: string) => { code: string } | null;
    expect(t.call({}, 'x', '/a/node_modules/other/index.js')).toBeNull();
    expect(t.call({}, 'x', '/a/node_modules/clipper2-wasm/dist/umd/clipper2z.js')).toBeNull();
    expect(t.call({}, glue, '/a/node_modules/clipper2-wasm/dist/es/clipper2z.js')?.code).toContain('__webosNoEvalInvoker');
    expect(t.call({}, glue, 'C:\\a\\node_modules\\clipper2-wasm\\dist\\es\\clipper2z.js?v=1')?.code).toContain('__webosNoEvalInvoker');
  });
});

/** embind 原版（用 new Function 的模板，逐字取自 clipper2z.js 的 createJsInvoker）。 */
function referenceInvoker(argTypes: { destructorFunction?: unknown }[], isClassMethodFunc: boolean, returns: boolean, isAsync: boolean) {
  const usesDestructorStack = () => {
    for (let i = 1; i < argTypes.length; ++i) if (argTypes[i] !== null && argTypes[i].destructorFunction === undefined) return true;
    return false;
  };
  const needsDestructorStack = usesDestructorStack();
  const argCount = argTypes.length - 2;
  let argsList: string[] | string = [];
  let argsListWired: string[] | string = ['fn'];
  if (isClassMethodFunc) argsListWired.push('thisWired');
  for (let i = 0; i < argCount; ++i) {
    argsList.push(`arg${i}`);
    argsListWired.push(`arg${i}Wired`);
  }
  argsList = argsList.join(',');
  argsListWired = argsListWired.join(',');
  let body = `return function (${argsList}) {\n`;
  if (needsDestructorStack) body += 'var destructors = [];\n';
  const dtorStack = needsDestructorStack ? 'destructors' : 'null';
  const args1 = ['humanName', 'throwBindingError', 'invoker', 'fn', 'runDestructors', 'fromRetWire', 'toClassParamWire'];
  if (isClassMethodFunc) body += `var thisWired = toClassParamWire(${dtorStack}, this);\n`;
  for (let i = 0; i < argCount; ++i) {
    const argName = `toArg${i}Wire`;
    body += `var arg${i}Wired = ${argName}(${dtorStack}, arg${i});\n`;
    args1.push(argName);
  }
  body += (returns || isAsync ? 'var rv = ' : '') + `invoker(${argsListWired});\n`;
  if (needsDestructorStack) body += 'runDestructors(destructors);\n';
  else {
    for (let i = isClassMethodFunc ? 1 : 2; i < argTypes.length; ++i) {
      const paramName = i === 1 ? 'thisWired' : 'arg' + (i - 2) + 'Wired';
      if (argTypes[i].destructorFunction !== null) {
        body += `${paramName}_dtor(${paramName});\n`;
        args1.push(`${paramName}_dtor`);
      }
    }
  }
  if (returns) body += 'var ret = fromRetWire(rv);\nreturn ret;\n';
  body += '}\n';
  return new Function(...args1, body) as (...a: unknown[]) => (...a: unknown[]) => unknown;
}

describe('no-eval invoker behaves exactly like the embind original', () => {
  const noEval = new Function(`${NO_EVAL_INVOKER_SRC}; return __webosNoEvalInvoker;`)() as (a: unknown, b: boolean, c: boolean, d: boolean) => (...x: unknown[]) => (...a: unknown[]) => unknown;
  // usesDestructorStack 為 true 的情況：argTypes[1..] 中有 destructorFunction === undefined 的項目
  const cases: { name: string; types: { destructorFunction?: unknown }[]; cls: boolean; returns: boolean }[] = [];
  for (const cls of [false, true]) {
    for (const returns of [false, true]) {
      for (const nargs of [0, 1, 3]) {
        for (const stack of [true, false]) {
          const types: { destructorFunction?: unknown }[] = [{}, cls ? { destructorFunction: stack ? undefined : null } : (null as never)];
          for (let i = 0; i < nargs; i++) types.push({ destructorFunction: stack && i === 0 ? undefined : i % 2 === 0 ? null : (() => {}) });
          cases.push({ name: `cls=${cls} returns=${returns} nargs=${nargs} stack=${stack}`, types, cls, returns });
        }
      }
    }
  }

  it.each(cases)('$name', ({ types, cls, returns }) => {
    const run = (factory: (...a: unknown[]) => (...a: unknown[]) => unknown) => {
      const log: unknown[] = [];
      const dtor = (tag: string) => (v: unknown) => void log.push(['dtor', tag, v]);
      const nargs = types.length - 2;
      const wires = Array.from({ length: nargs }, (_, i) => (stack: unknown, v: unknown) => (log.push(['wire', i, stack === null ? 'null' : 'stack', v]), `w${i}:${String(v)}`));
      const dtors: unknown[] = [];
      const needsStack = types.slice(1).some((t) => t !== null && t.destructorFunction === undefined);
      if (!needsStack) for (let i = cls ? 1 : 2; i < types.length; i++) if (types[i].destructorFunction !== null) dtors.push(dtor(i === 1 ? 'this' : `arg${i - 2}`));
      const inv = factory('name', () => { throw new Error('bind'); }, (...a: unknown[]) => (log.push(['invoke', ...a]), 'rv'), 'FN', (s: unknown) => void log.push(['runDtors', s]), (rv: unknown) => `ret(${String(rv)})`, (stack: unknown, self: unknown) => (log.push(['this', stack === null ? 'null' : 'stack', self]), 'thisW'), ...wires, ...dtors);
      const obj = { tag: 'obj' };
      const result = inv.apply(cls ? obj : undefined, Array.from({ length: nargs }, (_, i) => `a${i}`));
      return { log: JSON.parse(JSON.stringify(log, (_k, v) => (v === obj ? 'OBJ' : v))), result };
    };
    const ref = run(referenceInvoker(types, cls, returns, false) as never);
    const mine = run(noEval(types, cls, returns, types.slice(1).some((t) => t !== null && t.destructorFunction === undefined)) as never);
    expect(mine).toEqual(ref);
  });
});

/** embind emval method caller 的原版模板（取自 clipper2z.js 的 __emval_create_invoker）。 */
function referenceEmval(kind: number, argCount: number, retIsVoid: boolean) {
  const captures: Record<string, unknown> = {};
  const args = Array.from({ length: argCount }, (_, i) => `argFromPtr${i}(args${i ? '+' + i * 8 : ''})`);
  let body = '';
  if (kind === 0) body = 'toValue(handle)';
  else if (kind === 2) body = 'new (toValue(handle))';
  else if (kind === 1) body = 'toValue(handle)[getStringOrSymbol(methodName)]';
  body += `(${args})`;
  if (!retIsVoid) body = `return emval_returnValue(toReturnWire, destructorsRef, ${body})`;
  body = `return function (handle, methodName, destructorsRef, args) {\n  ${body}\n  }`;
  return { body, names: ['toValue', 'getStringOrSymbol', 'toReturnWire', 'emval_returnValue', ...Array.from({ length: argCount }, (_, i) => `argFromPtr${i}`)], captures };
}

describe('no-eval emval method caller behaves exactly like the embind original', () => {
  const noEval = new Function(`${NO_EVAL_EMVAL_SRC}; return __webosNoEvalEmval;`)() as (...a: unknown[]) => (...x: unknown[]) => unknown;

  it.each([
    [0, 0, false],
    [0, 2, false],
    [0, 3, true],
    [1, 0, false],
    [1, 2, true],
    [2, 1, false],
    [2, 3, false],
    [3, 2, false],
  ])('kind %i, %i args, void=%s', (kind, argCount, isVoid) => {
    const run = (build: (env: Record<string, unknown>) => (...x: unknown[]) => unknown) => {
      const log: unknown[] = [];
      class Target {
        constructor(...a: unknown[]) {
          log.push(['construct', ...a]);
        }
        method(this: unknown, ...a: unknown[]) {
          log.push(['method', this instanceof Target ? 'self' : String(this), ...a]);
          return 'm-result';
        }
      }
      const fn = function (this: unknown, ...a: unknown[]) {
        log.push(['call', this === undefined ? 'undefined-this' : 'has-this', ...a]);
        return 'f-result';
      };
      const target = kind === 2 ? Target : kind === 1 ? new Target() : fn;
      const env: Record<string, unknown> = {
        toValue: (h: unknown) => (log.push(['toValue', h]), target),
        getStringOrSymbol: (m: unknown) => (log.push(['name', m]), 'method'),
        toReturnWire: 'RW',
        emval_returnValue: (rw: unknown, d: unknown, v: unknown) => (log.push(['return', rw, d, v instanceof Target ? 'Target' : v]), 'wire'),
      };
      for (let i = 0; i < argCount; i++) env[`argFromPtr${i}`] = (p: unknown) => (log.push(['arg', i, p]), `v${i}`);
      const caller = build(env);
      const out = caller('H', 'M', 'D', 1000);
      return { out, log };
    };
    const ref = referenceEmval(kind, argCount, isVoid);
    const refRun = run((env) => new Function(...ref.names, ref.body)(...ref.names.map((n) => env[n])) as (...x: unknown[]) => unknown);
    const mineRun = run((env) => noEval(kind, Array.from({ length: argCount }, (_, i) => env[`argFromPtr${i}`]), env.toReturnWire, isVoid, env.toValue, env.getStringOrSymbol, env.emval_returnValue));
    expect(mineRun).toEqual(refRun);
  });
});
