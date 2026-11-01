// occt-import-js 沒有型別宣告；實際介面見 step.ts 的 OcctModule。
declare module 'occt-import-js' {
  const factory: (moduleOverrides?: Record<string, unknown>) => Promise<{
    ReadStepFile(content: Uint8Array, params: object | null): any;
  }>;
  export default factory;
}
