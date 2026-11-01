export { writeGlb, validateGlb, parseGlbContainer, looksLikeGlb } from './glb';
export type { GlbWriteOptions, GlbInfo } from './glb';
export { DEFAULT_MATERIAL, modelStats } from './mesh';
export type { Material3D, Mat4, MeshPart, Model3D, ModelStats, SceneNode, Vec3 } from './mesh';
export { parseWrl, WrlError, DEFAULT_WRL_LIMITS } from './wrl';
export type { WrlLimits, WrlOptions, WrlResult } from './wrl';
export { convertStepToModel, occtToModel, StepError, STEP_CONVERTER_VERSION } from './step';
export type { OcctLoader, OcctModule, StepOptions, StepQuality } from './step';
export { convertToGlb, converterVersion, WRL_CONVERTER_VERSION } from './convert-core';
export type { ConvertOptions, ConvertProgress, ConvertResult, ConvertStage, ConvertTimings, SourceKind } from './convert-core';
export { mergeByMaterial } from './merge';
export { ModelConverter } from './converter';
export type { ConvertCall, Converter, ModelConverterOptions } from './converter';
export { createVfsCacheStorage } from './vfs-storage';
export type { VfsLike } from './vfs-storage';
export { GlbCache, MemoryCacheStorage, sha256Hex, stableOptions } from './cache';
export type { CacheOutcome, CacheStorage, GetOrConvertCall, GlbCacheOptions } from './cache';
export {
  boundsOfPositions, clipPlane, closestPointOnSegment, distance, isClipped, kicadModelMatrix, measure, multiply, niceGridStep, planeDistance, snapToTriangle, transformPoint,
} from './math';
export type { Axis, Box, ClipPlane, Measurement, ModelPlacement, Snap, SnapKind } from './math';
export { Viewer3D } from './viewer';
export type { ClipSpec, LoadedModelInfo, MaterialRule, MeasurePoint, PickResult, RenderCounters, ViewerEvents, ViewerOptions, ViewerTheme, ViewPreset } from './viewer';
