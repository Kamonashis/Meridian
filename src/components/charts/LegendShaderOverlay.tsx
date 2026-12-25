import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { ECharts } from 'echarts';
import {
  buildCapsuleVertices,
  computeFocusEase,
  extractLegendSeriesGeometry,
  type RgbColor,
} from './legendHighlight';

export interface LegendShaderOverlayHandle {
  highlightSeries: (instance: ECharts, seriesName: string) => void;
  clearHighlight: () => void;
  refresh: () => void;
}

const LINE_VERTEX_SRC = `
attribute vec2 aP0;
attribute vec2 aP1;
attribute float aU;
attribute float aV;
attribute float aT0;
attribute float aT1;

uniform vec2 uResolution;
uniform mediump float uRadius;

varying vec2 vLocal;
varying float vSegLen;
varying float vT;

void main() {
  vec2 delta = aP1 - aP0;
  float segLen = max(length(delta), 0.001);
  vec2 dir = delta / segLen;
  vec2 perp = vec2(-dir.y, dir.x);
  float uExt = (aU * 2.0 - 1.0) * uRadius;
  vec2 pos = mix(aP0, aP1, aU) + dir * uExt + perp * (aV * uRadius);
  vec2 clip = (pos / uResolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  float localX = aU * segLen + uExt;
  vLocal = vec2(localX, aV * uRadius);
  vSegLen = segLen;
  vT = mix(aT0, aT1, clamp(localX / segLen, 0.0, 1.0));
}
`;

const LINE_FRAGMENT_SRC = `
precision mediump float;

uniform vec3 uColor;
uniform float uRadius;
uniform float uFocus;
uniform float uTime;
uniform float uReducedMotion;
uniform float uIsDark;

varying vec2 vLocal;
varying float vSegLen;
varying float vT;

void main() {
  float projX = clamp(vLocal.x, 0.0, vSegLen);
  float d = length(vec2(vLocal.x - projX, vLocal.y));
  if (d > uRadius) discard;

  float halo = exp(-(d * d) / (2.9 * 2.9));
  float core = exp(-(d * d) / (1.05 * 1.05));
  float pulse = mix(1.0, 0.86 + 0.14 * sin(vT * 10.0 - uTime * 3.4), 1.0 - uReducedMotion);
  float haloWeight = mix(0.20, 0.34, uIsDark);
  float coreWeight = mix(0.46, 0.56, uIsDark);
  float alpha = clamp((halo * haloWeight + core * coreWeight) * uFocus * pulse, 0.0, 0.78);
  vec3 coreLift = mix(uColor, vec3(1.0), mix(0.08, 0.42, uIsDark));
  vec3 rgb = mix(uColor, coreLift, core);
  gl_FragColor = vec4(rgb * alpha, alpha);
}
`;

const POINT_VERTEX_SRC = `
attribute vec2 aPos;

uniform vec2 uResolution;
uniform float uPointSize;
uniform mediump float uFocus;

void main() {
  vec2 clip = (aPos / uResolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = uPointSize * (0.72 + 0.28 * uFocus);
}
`;

const POINT_FRAGMENT_SRC = `
precision mediump float;

uniform vec3 uColor;
uniform float uFocus;
uniform float uTime;
uniform float uReducedMotion;

void main() {
  float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
  if (d > 1.0) discard;
  float glow = exp(-d * d * 4.2);
  float pulse = mix(1.0, 0.88 + 0.12 * sin(uTime * 4.2), 1.0 - uReducedMotion);
  float alpha = clamp(glow * 0.65 * uFocus * pulse, 0.0, 0.82);
  vec3 rgb = mix(uColor, vec3(1.0), glow * 0.35);
  gl_FragColor = vec4(rgb * alpha, alpha);
}
`;

interface GlResources {
  gl: WebGLRenderingContext;
  maxExt: { MAX_EXT: number } | null;
  lineProgram: WebGLProgram;
  pointProgram: WebGLProgram;
  lineBuffer: WebGLBuffer;
  pointBuffer: WebGLBuffer;
  lineLoc: {
    aP0: number;
    aP1: number;
    aU: number;
    aV: number;
    aT0: number;
    aT1: number;
    uResolution: WebGLUniformLocation | null;
    uRadius: WebGLUniformLocation | null;
    uColor: WebGLUniformLocation | null;
    uFocus: WebGLUniformLocation | null;
    uTime: WebGLUniformLocation | null;
    uReducedMotion: WebGLUniformLocation | null;
    uIsDark: WebGLUniformLocation | null;
  };
  pointLoc: {
    aPos: number;
    uResolution: WebGLUniformLocation | null;
    uPointSize: WebGLUniformLocation | null;
    uFocus: WebGLUniformLocation | null;
    uColor: WebGLUniformLocation | null;
    uTime: WebGLUniformLocation | null;
    uReducedMotion: WebGLUniformLocation | null;
  };
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(prog, vert);
  gl.attachShader(prog, frag);
  gl.linkProgram(prog);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function initGlResources(canvas: HTMLCanvasElement): GlResources | null {
  const attrs: WebGLContextAttributes = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  };
  const gl =
    (canvas.getContext('webgl', attrs) as WebGLRenderingContext | null) ??
    (canvas.getContext('experimental-webgl', attrs) as WebGLRenderingContext | null);
  if (!gl) return null;

  const lineProgram = createProgram(gl, LINE_VERTEX_SRC, LINE_FRAGMENT_SRC);
  const pointProgram = createProgram(gl, POINT_VERTEX_SRC, POINT_FRAGMENT_SRC);
  const lineBuffer = gl.createBuffer();
  const pointBuffer = gl.createBuffer();

  if (!lineProgram || !pointProgram || !lineBuffer || !pointBuffer) {
    if (lineProgram) gl.deleteProgram(lineProgram);
    if (pointProgram) gl.deleteProgram(pointProgram);
    if (lineBuffer) gl.deleteBuffer(lineBuffer);
    if (pointBuffer) gl.deleteBuffer(pointBuffer);
    return null;
  }

  gl.enable(gl.BLEND);
  const maxExt = gl.getExtension('EXT_blend_minmax') as { MAX_EXT: number } | null;
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  return {
    gl,
    maxExt,
    lineProgram,
    pointProgram,
    lineBuffer,
    pointBuffer,
    lineLoc: {
      aP0: gl.getAttribLocation(lineProgram, 'aP0'),
      aP1: gl.getAttribLocation(lineProgram, 'aP1'),
      aU: gl.getAttribLocation(lineProgram, 'aU'),
      aV: gl.getAttribLocation(lineProgram, 'aV'),
      aT0: gl.getAttribLocation(lineProgram, 'aT0'),
      aT1: gl.getAttribLocation(lineProgram, 'aT1'),
      uResolution: gl.getUniformLocation(lineProgram, 'uResolution'),
      uRadius: gl.getUniformLocation(lineProgram, 'uRadius'),
      uColor: gl.getUniformLocation(lineProgram, 'uColor'),
      uFocus: gl.getUniformLocation(lineProgram, 'uFocus'),
      uTime: gl.getUniformLocation(lineProgram, 'uTime'),
      uReducedMotion: gl.getUniformLocation(lineProgram, 'uReducedMotion'),
      uIsDark: gl.getUniformLocation(lineProgram, 'uIsDark'),
    },
    pointLoc: {
      aPos: gl.getAttribLocation(pointProgram, 'aPos'),
      uResolution: gl.getUniformLocation(pointProgram, 'uResolution'),
      uPointSize: gl.getUniformLocation(pointProgram, 'uPointSize'),
      uFocus: gl.getUniformLocation(pointProgram, 'uFocus'),
      uColor: gl.getUniformLocation(pointProgram, 'uColor'),
      uTime: gl.getUniformLocation(pointProgram, 'uTime'),
      uReducedMotion: gl.getUniformLocation(pointProgram, 'uReducedMotion'),
    },
  };
}

/**
 * Zero-dependency WebGL GLSL shader overlay rendered cleanly above an ECharts
 * canvas. Renders GPU-accelerated Gaussian glow ribbons for line series and
 * soft radial halos for scatter/bar series on legend hover, with zero idle
 * rAF cost when `uFocus === 0`.
 */
export const LegendShaderOverlay = forwardRef<LegendShaderOverlayHandle>(
  function LegendShaderOverlay(_props, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const resourcesRef = useRef<GlResources | null>(null);
    const stateRef = useRef<{
      activeInstance: ECharts | null;
      activeSeriesName: string;
      kind: 'line' | 'points' | null;
      vertexCount: number;
      color: RgbColor;
      focus: number;
      targetFocus: number;
      cssWidth: number;
      cssHeight: number;
      dpr: number;
      rafId: number | null;
      lastTs: number;
      startTs: number;
      reducedMotion: boolean;
      unavailable: boolean;
    }>({
      activeInstance: null,
      activeSeriesName: '',
      kind: null,
      vertexCount: 0,
      color: [0.22, 0.74, 0.97],
      focus: 0,
      targetFocus: 0,
      cssWidth: 1,
      cssHeight: 1,
      dpr: 1,
      rafId: null,
      lastTs: 0,
      startTs: 0,
      reducedMotion: false,
      unavailable: false,
    });

    const syncDataset = (status: 'idle' | 'active' | 'unavailable', seriesName = '') => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.dataset.webglShader = status;
      canvas.dataset.legendHoverSeries = seriesName;
    };

    const syncCanvasSize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const st = stateRef.current;
      st.cssWidth = w;
      st.cssHeight = h;
      st.dpr = dpr;

      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      const res = resourcesRef.current;
      if (res) {
        res.gl.viewport(0, 0, bw, bh);
      }
    };

    const clearCanvas = () => {
      const res = resourcesRef.current;
      if (!res) return;
      res.gl.clear(res.gl.COLOR_BUFFER_BIT);
    };

    const drawFrame = (nowMs: number) => {
      const res = resourcesRef.current;
      const st = stateRef.current;
      if (!res || st.unavailable) return;

      const { gl } = res;
      gl.viewport(0, 0, Math.round(st.cssWidth * st.dpr), Math.round(st.cssHeight * st.dpr));
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (st.focus <= 0.001 || st.vertexCount === 0 || !st.kind) {
        return;
      }

      const elapsedSec = (nowMs - st.startTs) / 1000;
      const rmFlag = st.reducedMotion ? 1.0 : 0.0;

      if (st.kind === 'line') {
        if (res.maxExt) {
          gl.blendEquation(res.maxExt.MAX_EXT);
          gl.blendFunc(gl.ONE, gl.ONE);
        } else {
          gl.blendEquation(gl.FUNC_ADD);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }

        const isDark =
          typeof document !== 'undefined' &&
          document.documentElement.classList.contains('dark')
            ? 1.0
            : 0.0;

        gl.useProgram(res.lineProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, res.lineBuffer);
        const stride = 8 * 4;
        if (res.lineLoc.aP0 >= 0) {
          gl.enableVertexAttribArray(res.lineLoc.aP0);
          gl.vertexAttribPointer(res.lineLoc.aP0, 2, gl.FLOAT, false, stride, 0);
        }
        if (res.lineLoc.aP1 >= 0) {
          gl.enableVertexAttribArray(res.lineLoc.aP1);
          gl.vertexAttribPointer(res.lineLoc.aP1, 2, gl.FLOAT, false, stride, 8);
        }
        if (res.lineLoc.aU >= 0) {
          gl.enableVertexAttribArray(res.lineLoc.aU);
          gl.vertexAttribPointer(res.lineLoc.aU, 1, gl.FLOAT, false, stride, 16);
        }
        if (res.lineLoc.aV >= 0) {
          gl.enableVertexAttribArray(res.lineLoc.aV);
          gl.vertexAttribPointer(res.lineLoc.aV, 1, gl.FLOAT, false, stride, 20);
        }
        if (res.lineLoc.aT0 >= 0) {
          gl.enableVertexAttribArray(res.lineLoc.aT0);
          gl.vertexAttribPointer(res.lineLoc.aT0, 1, gl.FLOAT, false, stride, 24);
        }
        if (res.lineLoc.aT1 >= 0) {
          gl.enableVertexAttribArray(res.lineLoc.aT1);
          gl.vertexAttribPointer(res.lineLoc.aT1, 1, gl.FLOAT, false, stride, 28);
        }

        gl.uniform2f(res.lineLoc.uResolution, st.cssWidth, st.cssHeight);
        gl.uniform1f(res.lineLoc.uRadius, 5.2);
        gl.uniform3f(res.lineLoc.uColor, st.color[0], st.color[1], st.color[2]);
        gl.uniform1f(res.lineLoc.uFocus, st.focus);
        gl.uniform1f(res.lineLoc.uTime, elapsedSec);
        gl.uniform1f(res.lineLoc.uReducedMotion, rmFlag);
        gl.uniform1f(res.lineLoc.uIsDark, isDark);

        gl.drawArrays(gl.TRIANGLES, 0, st.vertexCount);
      } else {
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(res.pointProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, res.pointBuffer);
        if (res.pointLoc.aPos >= 0) {
          gl.enableVertexAttribArray(res.pointLoc.aPos);
          gl.vertexAttribPointer(res.pointLoc.aPos, 2, gl.FLOAT, false, 0, 0);
        }

        gl.uniform2f(res.pointLoc.uResolution, st.cssWidth, st.cssHeight);
        gl.uniform1f(res.pointLoc.uPointSize, 22.0 * st.dpr);
        gl.uniform1f(res.pointLoc.uFocus, st.focus);
        gl.uniform3f(res.pointLoc.uColor, st.color[0], st.color[1], st.color[2]);
        gl.uniform1f(res.pointLoc.uTime, elapsedSec);
        gl.uniform1f(res.pointLoc.uReducedMotion, rmFlag);

        gl.drawArrays(gl.POINTS, 0, st.vertexCount);
      }
    };

    const tick = (nowMs: number) => {
      const st = stateRef.current;
      st.rafId = null;

      if (!resourcesRef.current || st.unavailable) return;

      const dtSec = st.lastTs > 0 ? Math.min((nowMs - st.lastTs) / 1000, 0.064) : 0.016;
      st.lastTs = nowMs;

      st.focus = computeFocusEase(st.focus, st.targetFocus, dtSec, st.targetFocus > 0 ? 0.2 : 0.24);
      drawFrame(nowMs);

      const fading = Math.abs(st.focus - st.targetFocus) > 0.002;
      const animatingPulse = st.targetFocus > 0 && st.focus > 0.001 && !st.reducedMotion;

      if (fading || animatingPulse) {
        st.rafId = requestAnimationFrame(tick);
      } else if (st.targetFocus === 0 && st.focus <= 0.002) {
        st.focus = 0;
        st.vertexCount = 0;
        st.kind = null;
        st.activeSeriesName = '';
        st.activeInstance = null;
        clearCanvas();
        syncDataset('idle', '');
      }
    };

    const ensureLoop = () => {
      const st = stateRef.current;
      if (st.rafId !== null || st.unavailable || !resourcesRef.current) return;
      st.lastTs = performance.now();
      st.rafId = requestAnimationFrame(tick);
    };

    const uploadGeometry = (instance: ECharts, seriesName: string): boolean => {
      const res = resourcesRef.current;
      const st = stateRef.current;
      if (!res || st.unavailable) return false;

      const geom = extractLegendSeriesGeometry(instance, seriesName);
      if (!geom) return false;

      const { gl } = res;
      if (geom.kind === 'line') {
        const verts = buildCapsuleVertices(geom.segments);
        const vertCount = Math.floor(verts.length / 8);
        if (vertCount < 6) return false;
        gl.bindBuffer(gl.ARRAY_BUFFER, res.lineBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
        st.kind = 'line';
        st.vertexCount = vertCount;
      } else {
        const pts = new Float32Array(geom.points.length * 2);
        for (let i = 0; i < geom.points.length; i++) {
          pts[i * 2] = geom.points[i].x;
          pts[i * 2 + 1] = geom.points[i].y;
        }
        if (geom.points.length === 0) return false;
        gl.bindBuffer(gl.ARRAY_BUFFER, res.pointBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, pts, gl.DYNAMIC_DRAW);
        st.kind = 'points';
        st.vertexCount = geom.points.length;
      }

      st.color = geom.color;
      st.activeInstance = instance;
      st.activeSeriesName = seriesName;
      return true;
    };

    useImperativeHandle(ref, () => ({
      highlightSeries(instance: ECharts, seriesName: string) {
        const st = stateRef.current;
        if (st.unavailable || !resourcesRef.current) return;
        syncCanvasSize();
        const ok = uploadGeometry(instance, seriesName);
        if (!ok) {
          st.targetFocus = 0;
          if (st.focus > 0.001) ensureLoop();
          return;
        }
        if (st.focus <= 0.001) {
          st.startTs = performance.now();
        }
        st.targetFocus = 1;
        syncDataset('active', seriesName);
        ensureLoop();
      },
      clearHighlight() {
        const st = stateRef.current;
        st.targetFocus = 0;
        if (st.unavailable || !resourcesRef.current) {
          syncDataset(st.unavailable ? 'unavailable' : 'idle', '');
          return;
        }
        if (st.focus > 0.001) {
          ensureLoop();
        } else {
          st.activeSeriesName = '';
          st.activeInstance = null;
          st.vertexCount = 0;
          st.kind = null;
          clearCanvas();
          syncDataset('idle', '');
        }
      },
      refresh() {
        const st = stateRef.current;
        if (st.unavailable || !resourcesRef.current) return;
        if (st.targetFocus > 0 && st.activeInstance && st.activeSeriesName) {
          syncCanvasSize();
          if (uploadGeometry(st.activeInstance, st.activeSeriesName)) {
            drawFrame(performance.now());
          }
        }
      },
    }));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const st = stateRef.current;

      const mediaQuery =
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-reduced-motion: reduce)')
          : null;
      st.reducedMotion = Boolean(mediaQuery?.matches);
      const handleMotionChange = (e: MediaQueryListEvent) => {
        st.reducedMotion = e.matches;
      };
      mediaQuery?.addEventListener?.('change', handleMotionChange);

      const initialize = () => {
        const res = initGlResources(canvas);
        if (!res) {
          st.unavailable = true;
          resourcesRef.current = null;
          syncDataset('unavailable', '');
          return;
        }
        st.unavailable = false;
        resourcesRef.current = res;
        syncCanvasSize();
        syncDataset('idle', '');
      };

      initialize();

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        if (st.rafId !== null) {
          cancelAnimationFrame(st.rafId);
          st.rafId = null;
        }
        st.unavailable = true;
        resourcesRef.current = null;
        syncDataset('unavailable', '');
      };

      const handleContextRestored = () => {
        initialize();
      };

      canvas.addEventListener('webglcontextlost', handleContextLost);
      canvas.addEventListener('webglcontextrestored', handleContextRestored);

      const ro = new ResizeObserver(() => {
        syncCanvasSize();
        if (st.targetFocus > 0 && st.activeInstance && st.activeSeriesName) {
          if (uploadGeometry(st.activeInstance, st.activeSeriesName)) {
            drawFrame(performance.now());
          }
        }
      });
      ro.observe(canvas);

      return () => {
        if (st.rafId !== null) {
          cancelAnimationFrame(st.rafId);
          st.rafId = null;
        }
        ro.disconnect();
        mediaQuery?.removeEventListener?.('change', handleMotionChange);
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
        const res = resourcesRef.current;
        if (res) {
          try {
            res.gl.deleteBuffer(res.lineBuffer);
            res.gl.deleteBuffer(res.pointBuffer);
            res.gl.deleteProgram(res.lineProgram);
            res.gl.deleteProgram(res.pointProgram);
          } catch {
            // Safe cleanup
          }
          resourcesRef.current = null;
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-webgl-shader="idle"
        data-legend-hover-series=""
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
    );
  },
);
