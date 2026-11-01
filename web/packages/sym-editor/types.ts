import type { PinElectricalType, PinGraphicStyle, SymFillKind, Vec2 } from '@webos/eda-core';

export type { PinElectricalType, PinGraphicStyle, SymFillKind, Vec2 };

export const PIN_TYPES: readonly PinElectricalType[] = ['input', 'output', 'bidirectional', 'tri_state', 'passive', 'free', 'unspecified', 'power_in', 'power_out', 'open_collector', 'open_emitter', 'no_connect'];
export const PIN_STYLES: readonly PinGraphicStyle[] = ['line', 'inverted', 'clock', 'inverted_clock', 'input_low', 'clock_low', 'output_low', 'edge_clock_high', 'non_logic'];
export const STROKE_TYPES = ['default', 'solid', 'dash', 'dot', 'dash_dot', 'dash_dot_dot'] as const;
export type StrokeType = (typeof STROKE_TYPES)[number];

/** 腳位朝向用「腳在符號的哪一側」表示（KiCad 的 angle：左 0、右 180、上 270、下 90）。 */
export type Side = 'left' | 'right' | 'top' | 'bottom';
export const SIDE_ANGLE: Record<Side, number> = { left: 0, right: 180, top: 270, bottom: 90 };

/** 單元與 body style。unit 0／bodyStyle 0 表示所有單元／所有 body style 共用。 */
export interface Placement {
  unit: number;
  bodyStyle: number;
}

/** 單元內項目的穩定參照：符號名稱＋子符號（unit/bodyStyle）＋在子符號中的位置。復原／重做後仍然有效。 */
export interface ItemRef extends Placement {
  symbol: string;
  index: number;
}

export interface StrokeSpec {
  width?: number;
  type?: StrokeType;
  color?: [number, number, number, number];
}

interface GraphicCommon {
  stroke?: StrokeSpec;
  fill?: SymFillKind;
}

export type GraphicSpec =
  | ({ kind: 'line'; from: Vec2; to: Vec2 } & GraphicCommon)
  | ({ kind: 'polyline'; points: Vec2[] } & GraphicCommon)
  | ({ kind: 'rectangle'; start: Vec2; end: Vec2 } & GraphicCommon)
  | ({ kind: 'circle'; center: Vec2; radius: number } & GraphicCommon)
  | ({ kind: 'arc'; start: Vec2; mid: Vec2; end: Vec2 } & GraphicCommon)
  /** 三次 Bezier：[起點, 控制點 1, 控制點 2, 終點]。 */
  | ({ kind: 'bezier'; points: [Vec2, Vec2, Vec2, Vec2] } & GraphicCommon)
  | ({ kind: 'text'; text: string; at: Vec2; angle?: number; size?: number; bold?: boolean; italic?: boolean; justify?: string[]; hidden?: boolean } & GraphicCommon);

export type GraphicKind = GraphicSpec['kind'];

/** 對既有圖形的局部修改（只改有給的欄位；未知欄位原樣保留）。 */
export interface GraphicPatch {
  points?: Vec2[];
  start?: Vec2;
  mid?: Vec2;
  end?: Vec2;
  center?: Vec2;
  radius?: number;
  text?: string;
  at?: Vec2;
  angle?: number;
  size?: number;
  stroke?: StrokeSpec;
  fill?: SymFillKind;
}

export interface PinAlternate {
  name: string;
  type: PinElectricalType;
  style?: PinGraphicStyle;
}

export interface PinPatch {
  number?: string;
  name?: string;
  type?: PinElectricalType;
  style?: PinGraphicStyle;
  at?: Vec2;
  angle?: number;
  length?: number;
  hidden?: boolean;
  alternates?: PinAlternate[];
  nameSize?: number;
  numberSize?: number;
}

export interface FieldInfo {
  name: string;
  value: string;
  hidden: boolean;
  at: Vec2;
  angle: number;
  size: number;
  justify: string[];
  showName: boolean;
}

export interface FieldPatch {
  value?: string;
  hidden?: boolean;
  at?: Vec2;
  angle?: number;
  size?: number;
  justify?: string[];
  showName?: boolean;
}

export type PowerKind = 'none' | 'local' | 'global';

export interface SymbolFlags {
  inBom?: boolean;
  onBoard?: boolean;
  inPosFiles?: boolean;
  excludeFromSim?: boolean;
  duplicatePinNumbersAreJumpers?: boolean;
}

export type LintSeverity = 'error' | 'warning' | 'info';

export interface LintIssue {
  severity: LintSeverity;
  code: string;
  message: string;
  symbol: string;
  unit?: number;
  bodyStyle?: number;
  pin?: string;
  at?: Vec2;
}

/** 必備欄位（不可刪除或更名）。 */
export const MANDATORY_FIELDS = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'] as const;
