// GLSL ES 3.00 著色器。所有圖元都以「世界座標 − 視圖中心」再縮放的方式轉成裁剪座標，
// 每一幀只有視圖 uniform 會改變；實例資料只在內容改變時上傳。

const COMMON_UNIFORMS = `
uniform vec2 uCenter;   // 視圖中心（世界座標）
uniform vec2 uScale;    // 世界 → 裁剪座標的縮放
uniform vec2 uPx;       // x：1 CSS 像素對應的世界長度；y：1 裝置像素對應的世界長度
`;

export const LINE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 iSeg;    // x0, y0, x1, y1
layout(location = 1) in float iW;
layout(location = 2) in vec4 iColor;  // RGBA8，已正規化
${COMMON_UNIFORMS}
uniform float uWidthScreen;  // 1：線寬單位是螢幕像素
uniform float uRound;        // 1：圓頭；0：平頭
out vec2 vLocal;
out float vLen;
out float vHw;
out vec4 vColor;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  float w = uWidthScreen > 0.5 ? iW * uPx.x : iW;
  float hw = max(w * 0.5, 0.5 * uPx.y);
  vec2 d = iSeg.zw - iSeg.xy;
  float len = length(d);
  vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float ext = (uRound > 0.5 ? hw : 0.0) + uPx.y;
  float along = mix(-ext, len + ext, corner.x);
  float across = mix(-(hw + uPx.y), hw + uPx.y, corner.y);
  vec2 world = iSeg.xy + dir * along + nrm * across;
  gl_Position = vec4((world - uCenter) * uScale, 0.0, 1.0);
  vLocal = vec2(along, across);
  vLen = len;
  vHw = hw;
  vColor = iColor;
}
`;

export const LINE_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in float vLen;
in float vHw;
in vec4 vColor;
uniform vec2 uPx;
uniform float uRound;
uniform float uAlpha;
out vec4 outColor;
void main() {
  float d;
  if (uRound > 0.5) {
    float ax = max(max(-vLocal.x, vLocal.x - vLen), 0.0);
    d = length(vec2(ax, vLocal.y)) - vHw;
  } else {
    d = max(abs(vLocal.y) - vHw, max(-vLocal.x, vLocal.x - vLen));
  }
  float a = clamp(0.5 - d / uPx.y, 0.0, 1.0) * vColor.a * uAlpha;
  if (a <= 0.0) discard;
  outColor = vec4(vColor.rgb * a, a);
}
`;

export const CIRCLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 iCircle;  // cx, cy, rOuter, rInner
layout(location = 1) in vec4 iColor;
${COMMON_UNIFORMS}
out vec2 vLocal;
out vec2 vR;
out vec4 vColor;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float ext = iCircle.z + uPx.y;
  vec2 local = corner * ext;
  gl_Position = vec4((iCircle.xy + local - uCenter) * uScale, 0.0, 1.0);
  vLocal = local;
  vR = iCircle.zw;
  vColor = iColor;
}
`;

export const CIRCLE_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec2 vR;
in vec4 vColor;
uniform vec2 uPx;
uniform float uAlpha;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  float a = clamp(0.5 - (d - vR.x) / uPx.y, 0.0, 1.0);
  if (vR.y > 0.0) a *= clamp(0.5 + (d - vR.y) / uPx.y, 0.0, 1.0);
  a *= vColor.a * uAlpha;
  if (a <= 0.0) discard;
  outColor = vec4(vColor.rgb * a, a);
}
`;

export const ARC_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 iA;      // cx, cy, r
layout(location = 1) in vec3 iB;      // a0, sweep, width
layout(location = 2) in vec4 iColor;
${COMMON_UNIFORMS}
uniform float uWidthScreen;
out vec2 vLocal;
out vec4 vArc;   // r, a0, sweep, hw
out vec4 vColor;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float w = uWidthScreen > 0.5 ? iB.z * uPx.x : iB.z;
  float hw = max(w * 0.5, 0.5 * uPx.y);
  float ext = iA.z + hw + uPx.y;
  vec2 local = corner * ext;
  gl_Position = vec4((iA.xy + local - uCenter) * uScale, 0.0, 1.0);
  vLocal = local;
  vArc = vec4(iA.z, iB.x, iB.y, hw);
  vColor = iColor;
}
`;

export const ARC_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vArc;
in vec4 vColor;
uniform vec2 uPx;
uniform float uRound;
uniform float uAlpha;
out vec4 outColor;
const float TAU = 6.28318530718;
void main() {
  float r = vArc.x;
  float a0 = vArc.y;
  float sweep = vArc.z;
  float hw = vArc.w;
  float len = length(vLocal);
  float ang = atan(vLocal.y, vLocal.x);
  float sw = abs(sweep);
  float t = sweep >= 0.0 ? mod(ang - a0, TAU) : mod(a0 - ang, TAU);
  float dAng = t <= sw ? min(t, sw - t) : -min(t - sw, TAU - t);
  float dRing = abs(len - r) - hw;
  float d = dRing;
  float cover = 1.0;
  if (uRound > 0.5) {
    if (dAng < 0.0) {
      vec2 e0 = r * vec2(cos(a0), sin(a0));
      vec2 e1 = r * vec2(cos(a0 + sweep), sin(a0 + sweep));
      d = min(length(vLocal - e0), length(vLocal - e1)) - hw;
    }
  } else {
    cover = clamp(0.5 + dAng * len / uPx.y, 0.0, 1.0);
  }
  float a = clamp(0.5 - d / uPx.y, 0.0, 1.0) * cover * vColor.a * uAlpha;
  if (a <= 0.0) discard;
  outColor = vec4(vColor.rgb * a, a);
}
`;

export const TRI_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 iPos;
layout(location = 1) in vec4 iColor;
${COMMON_UNIFORMS}
out vec4 vColor;
void main() {
  gl_Position = vec4((iPos - uCenter) * uScale, 0.0, 1.0);
  vColor = iColor;
}
`;

export const TRI_FS = `#version 300 es
precision highp float;
in vec4 vColor;
uniform float uAlpha;
out vec4 outColor;
void main() {
  float a = vColor.a * uAlpha;
  outColor = vec4(vColor.rgb * a, a);
}
`;

export const TEXT_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 iAnchor;
layout(location = 1) in vec4 iRect;   // ox, oy, w, h（em）
layout(location = 2) in vec4 iUV;     // u0, v0, u1, v1
layout(location = 3) in float iSize;
layout(location = 4) in vec4 iColor;
${COMMON_UNIFORMS}
uniform float uSizeScreen;
out vec2 vUV;
out vec4 vColor;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  float size = uSizeScreen > 0.5 ? iSize * uPx.x : iSize;
  vec2 world = iAnchor + (iRect.xy + corner * iRect.zw) * size;
  gl_Position = vec4((world - uCenter) * uScale, 0.0, 1.0);
  vUV = mix(iUV.xy, iUV.zw, corner);
  vColor = iColor;
}
`;

export const TEXT_FS = `#version 300 es
precision highp float;
in vec2 vUV;
in vec4 vColor;
uniform sampler2D uAtlas;
uniform float uAlpha;
out vec4 outColor;
void main() {
  float d = texture(uAtlas, vUV).r;
  float w = max(fwidth(d) * 0.75, 0.01);
  float a = smoothstep(0.5 - w, 0.5 + w, d) * vColor.a * uAlpha;
  if (a <= 0.0) discard;
  outColor = vec4(vColor.rgb * a, a);
}
`;
