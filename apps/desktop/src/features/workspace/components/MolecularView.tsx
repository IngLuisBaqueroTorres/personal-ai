import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getElectronCount } from "../molecularParticles";
import "./MolecularView.css";

type MolecularViewProps = {
  color: string;
  electronDensity: number;
  onBackToMain: () => void;
  onError: (message: string) => void;
};

type Vec3 = { x: number; y: number; z: number };

type NeuronNode = {
  base: Vec3;
  phase: number;
  speed: number;
  size: number;
  coreBias: number;
};

type SynapseEdge = {
  from: number;
  to: number;
  curveOffset: Vec3;
  weight: number;
};

type NeuralImpulse = {
  edgeIndex: number;
  progress: number;
  speed: number;
  direction: 1 | -1;
  size: number;
  bright: boolean;
};

type CloudMistPuff = {
  x: number;
  y: number;
  z: number;
  radius: number;
  alpha: number;
  phase: number;
};

type RandomArc = {
  radius: number;
  bandSpread: number; // separación para dar volumen/doble banda
  arcSpan: number;
  startAngle: number;
  spinSpeed: number;
  yaw: number;
  pitch: number;
  roll: number;
  bornAt: number;
  duration: number;
  volumeWidth: number; // grosor volumétrico de la banda
  hasTicks: boolean;
};

const VIEW_SIZE = 270;
const CENTER = VIEW_SIZE / 2;
const FOV = 350;

function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const NEURON_NODES: NeuronNode[] = Array.from({ length: 195 }, (_, index) => {
  const u = seededUnit(index * 3 + 1) * 2 - 1;
  const theta = seededUnit(index * 3 + 2) * Math.PI * 2;
  const radialFactor = Math.pow(seededUnit(index * 3 + 3), 0.72);
  const maxR = 130;
  const r = 10 + radialFactor * (maxR - 10);
  const s = Math.sqrt(Math.max(0, 1 - u * u));

  return {
    base: {
      x: s * Math.cos(theta) * r,
      y: u * r * 0.94,
      z: s * Math.sin(theta) * r,
    },
    phase: seededUnit(index + 500) * Math.PI * 2,
    speed: 0.7 + seededUnit(index + 700) * 1.4,
    size: 0.95 + (1 - radialFactor) * 1.3,
    coreBias: 1 - radialFactor,
  };
});

const SYNAPSE_EDGES: SynapseEdge[] = (() => {
  const edges: SynapseEdge[] = [];
  const seen = new Set<string>();
  const maxDist = 100;

  for (let i = 0; i < NEURON_NODES.length; i++) {
    const a = NEURON_NODES[i].base;
    const neighbors = NEURON_NODES.map((node, j) => {
      if (j === i) return null;
      const b = node.base;
      const d2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
      return { j, d2 };
    })
      .filter((item): item is { j: number; d2: number } => item !== null && item.d2 < maxDist * maxDist)
      .sort((left, right) => left.d2 - right.d2)
      .slice(0, 15);

    for (const { j, d2 } of neighbors) {
      const minIdx = Math.min(i, j);
      const maxIdx = Math.max(i, j);
      const key = `${minIdx}-${maxIdx}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const seed = minIdx * 131 + maxIdx * 17;
      edges.push({
        from: minIdx,
        to: maxIdx,
        curveOffset: {
          x: (seededUnit(seed + 1) - 0.5) * 20,
          y: (seededUnit(seed + 2) - 0.5) * 20,
          z: (seededUnit(seed + 3) - 0.5) * 20,
        },
        weight: Math.max(0.28, 1 - Math.sqrt(d2) / maxDist),
      });
    }
  }

  return edges;
})();

const CLOUD_MIST_PUFFS: CloudMistPuff[] = Array.from({ length: 16 }, (_, index) => {
  const u = seededUnit(index + 901) * 2 - 1;
  const theta = seededUnit(index + 931) * Math.PI * 2;
  const r = 4 + seededUnit(index + 961) * 40;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  return {
    x: s * Math.cos(theta) * r,
    y: u * r,
    z: s * Math.sin(theta) * r,
    radius: 24 + seededUnit(index + 991) * 28,
    alpha: 0.04 + seededUnit(index + 1021) * 0.045,
    phase: seededUnit(index + 1051) * Math.PI * 2,
  };
});

function randomizeArc(slotIndex: number, nowSec: number, staggerInitial = false): RandomArc {
  const s1 = seededUnit(slotIndex * 41 + Math.floor(nowSec * 97) + 1);
  const s2 = seededUnit(slotIndex * 53 + Math.floor(nowSec * 89) + 2);
  const s3 = seededUnit(slotIndex * 67 + Math.floor(nowSec * 73) + 3);
  const s4 = seededUnit(slotIndex * 83 + Math.floor(nowSec * 61) + 4);
  const s5 = seededUnit(slotIndex * 97 + Math.floor(nowSec * 47) + 5);

  const duration = 3.7 + s1 * 2.7;
  const delay = staggerInitial ? s2 * 35.2 : 0.12 + s2 * 2.25;

  return {
    radius: 66 + s1 * 68,
    bandSpread: 4 + s5 * 9,
    arcSpan: Math.PI * (0.48 + s2 * 0.78),
    startAngle: s3 * Math.PI * 2,
    spinSpeed: (s4 - 0.5) * 1.8,
    yaw: s1 * Math.PI * 2,
    pitch: (s3 - 0.5) * Math.PI * 0.9,
    roll: s4 * Math.PI * 20,
    bornAt: nowSec + delay,
    duration,
    volumeWidth: 1.2 + s5 * 1.8,
    hasTicks: s5 > 0.45,
  };
}

function getArcPoint3D(
  arc: RandomArc,
  localAngle: number,
  elapsed: number,
  radialOffset = 0,
): Vec3 {
  const angle = arc.startAngle + localAngle + arc.spinSpeed * Math.max(0, elapsed - arc.bornAt);
  const r = arc.radius + radialOffset;
  const px = r * Math.cos(angle);
  const py = r * Math.sin(angle);

  const cosP = Math.cos(arc.pitch);
  const sinP = Math.sin(arc.pitch);
  const y1 = py * cosP;
  const z1 = py * sinP;

  const cosR = Math.cos(arc.roll);
  const sinR = Math.sin(arc.roll);
  const x2 = px * cosR - y1 * sinR;
  const y2 = px * sinR + y1 * cosR;

  const cosY = Math.cos(arc.yaw);
  const sinY = Math.sin(arc.yaw);

  return {
    x: x2 * cosY - z1 * sinY,
    y: y2,
    z: x2 * sinY + z1 * cosY,
  };
}

function createGlowSprite(r: number, g: number, b: number): HTMLCanvasElement {
  const size = 64;
  const half = size / 2;
  const sprite = document.createElement("canvas");
  sprite.width = size;
  sprite.height = size;
  const sctx = sprite.getContext("2d");
  if (sctx) {
    const grad = sctx.createRadialGradient(half, half, 1, half, half, half);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.85)`);
    grad.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, 0.35)`);
    grad.addColorStop(0.7, `rgba(${r}, ${g}, ${b}, 0.09)`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, size, size);
  }
  return sprite;
}

function createImpulses(electronDensity: number): NeuralImpulse[] {
  const edgeCount = Math.max(SYNAPSE_EDGES.length, 1);
  const count = getElectronCount(electronDensity*5);

  return Array.from({ length: count }, (_, index) => ({
    edgeIndex: index % edgeCount,
    progress: seededUnit(index * 87 + 3),
    speed: 0.38 + (index % 19) * 0.045,
    direction: index % 2 === 0 ? 1 : -1,
    size: 0.8 + (index % 4) * 0.25,
    bright: index % 4 === 0,
  }));
}

function project3D(x: number, y: number, z: number) {
  const scale = FOV / (FOV - z);
  return {
    x: CENTER + x * scale,
    y: CENTER + y * scale,
    scale,
  };
}

function evalQuadratic3D(p0: Vec3, ctrl: Vec3, p1: Vec3, t: number): Vec3 {
  const inv = 1 - t;
  const w0 = inv * inv;
  const w1 = 2 * inv * t;
  const w2 = t * t;
  return {
    x: w0 * p0.x + w1 * ctrl.x + w2 * p1.x,
    y: w0 * p0.y + w1 * ctrl.y + w2 * p1.y,
    z: w0 * p0.z + w1 * ctrl.z + w2 * p1.z,
  };
}

function parseColorRgb(input: string): { r: number; g: number; b: number } {
  const hex = input.trim().replace("#", "");
  if (hex.length === 3) {
    return {
      r: parseInt(hex[0] + hex[0], 16),
      g: parseInt(hex[1] + hex[1], 16),
      b: parseInt(hex[2] + hex[2], 16),
    };
  }
  if (hex.length === 6) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }
  return { r: 255, g: 168, b: 76 };
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toLightModeRgb(raw: { r: number; g: number; b: number }) {
  const maxCh = Math.max(raw.r, raw.g, raw.b, 1);
  const normR = raw.r / maxCh;
  const normG = raw.g / maxCh;
  const normB = raw.b / maxCh;

  const r = clampChannel(96 * normR + 24);
  const g = clampChannel(52 * normG + 8);
  const b = clampChannel(12 * normB + 2);

  return {
    r,
    g,
    b,
    accentR: clampChannel(r * 0.62),
    accentG: clampChannel(g * 0.55),
    accentB: clampChannel(b * 0.45),
    peakColor: `rgb(${clampChannel(r * 0.36)}, ${clampChannel(g * 0.32)}, ${clampChannel(b * 0.25)})`,
  };
}

function detectLightSurface(element: HTMLElement | null): boolean {
  let current: HTMLElement | null = element;
  while (current) {
    const bg = window.getComputedStyle(current).backgroundColor;
    if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") {
      const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
      if (match) {
        const alpha = match[4] !== undefined ? parseFloat(match[4]) : 1;
        if (alpha > 0.15) {
          const r = parseInt(match[1], 10);
          const g = parseInt(match[2], 10);
          const b = parseInt(match[3], 10);
          const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          return luminance > 150;
        }
      }
    }
    current = current.parentElement;
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ?? false;
}

export default function MolecularView({
  color,
  electronDensity,
  onBackToMain,
  onError,
}: MolecularViewProps) {
  const [isGreetingOpen, setIsGreetingOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const colorRef = useRef(color);
  const impulsesRef = useRef<NeuralImpulse[]>(createImpulses(electronDensity));
  const centerHoldTimerRef = useRef<number | null>(null);
  const suppressGreetingClickRef = useRef(false);

  colorRef.current = color;

  useEffect(() => {
    impulsesRef.current = createImpulses(electronDensity);
  }, [electronDensity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = VIEW_SIZE * dpr;
    canvas.height = VIEW_SIZE * dpr;

    const arcSlots: RandomArc[] = Array.from({ length: 10 }, (_, idx) =>
      randomizeArc(idx, 0, true),
    );

    let cachedPaletteKey = "";
    let glowSprite: HTMLCanvasElement | null = null;

    let animationFrameId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const render = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      const isLightBg = detectLightSurface(canvas);
      const rawRgb = parseColorRgb(colorRef.current);
      const lightPalette = toLightModeRgb(rawRgb);

      const r = isLightBg ? lightPalette.r : clampChannel(rawRgb.r);
      const g = isLightBg ? lightPalette.g : clampChannel(rawRgb.g);
      const b = isLightBg ? lightPalette.b : clampChannel(rawRgb.b);

      const accentR = isLightBg ? lightPalette.accentR : clampChannel(r + 75);
      const accentG = isLightBg ? lightPalette.accentG : clampChannel(g + 75);
      const accentB = isLightBg ? lightPalette.accentB : clampChannel(b + 75);

      const paletteKey = `${accentR},${accentG},${accentB}`;
      if (paletteKey !== cachedPaletteKey || !glowSprite) {
        cachedPaletteKey = paletteKey;
        glowSprite = createGlowSprite(accentR, accentG, accentB);
      }

      const baseColor = `rgb(${r}, ${g}, ${b})`;
      const accentColor = `rgb(${accentR}, ${accentG}, ${accentB})`;
      const peakColor = isLightBg ? lightPalette.peakColor : "#fffaf0";

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, VIEW_SIZE, VIEW_SIZE);

      const shellRadius = 50;
      const shellGradient = ctx.createRadialGradient(
        CENTER - 66,
        CENTER - 72,
        2,
        CENTER,
        CENTER,
        shellRadius,
      );
      shellGradient.addColorStop(
        0,
        `rgba(${accentR}, ${accentG}, ${accentB}, ${isLightBg ? 0.018 : 0.03})`,
      );
      shellGradient.addColorStop(
        0.7,
        `rgba(${r}, ${g}, ${b}, ${isLightBg ? 0.008 : 0.014})`,
      );
      shellGradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = shellGradient;
      ctx.beginPath();
      ctx.arc(CENTER, CENTER, shellRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(${accentR}, ${accentG}, ${accentB}, ${isLightBg ? 0.035 : 0.06})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(CENTER, CENTER, shellRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(${accentR}, ${accentG}, ${accentB}, ${isLightBg ? 0.018 : 0.032})`;
      ctx.beginPath();
      ctx.ellipse(
        CENTER,
        CENTER,
        shellRadius * 0.38,
        shellRadius * 0.98,
        elapsed * 0.08,
        0,
        Math.PI * 2,
      );
      ctx.ellipse(
        CENTER,
        CENTER,
        shellRadius * 0.98,
        shellRadius * 0.27,
        Math.sin(elapsed * 0.12) * 0.06,
        0,
        Math.PI * 2,
      );
      ctx.stroke();

      const sphereRadius = 46;
      const sphereGradient = ctx.createRadialGradient(
        CENTER - 16,
        CENTER - 18,
        2,
        CENTER,
        CENTER,
        sphereRadius,
      );
      sphereGradient.addColorStop(
        0,
        `rgba(${accentR}, ${accentG}, ${accentB}, ${isLightBg ? 0.035 : 0.06})`,
      );
      sphereGradient.addColorStop(
        0.55,
        `rgba(${r}, ${g}, ${b}, ${isLightBg ? 0.018 : 0.032})`,
      );
      sphereGradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = sphereGradient;
      ctx.beginPath();
      ctx.arc(CENTER, CENTER, sphereRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(${accentR}, ${accentG}, ${accentB}, ${isLightBg ? 0.04 : 0.075})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(CENTER, CENTER, sphereRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(${accentR}, ${accentG}, ${accentB}, ${isLightBg ? 0.022 : 0.04})`;
      ctx.beginPath();
      ctx.ellipse(
        CENTER,
        CENTER,
        sphereRadius * 0.3,
        sphereRadius * 0.96,
        elapsed * 0.12,
        0,
        Math.PI * 2,
      );
      ctx.ellipse(
        CENTER,
        CENTER,
        sphereRadius * 0.96,
        sphereRadius * 0.28,
        Math.sin(elapsed * 0.16) * 0.08,
        0,
        Math.PI * 2,
      );
      ctx.stroke();

      const rotY = elapsed * 0.16;
      const rotX = Math.sin(elapsed * 0.25) * 0.22;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      const rotatePoint = (p: Vec3): Vec3 => {
        const x1 = p.x * cosY - p.z * sinY;
        const z1 = p.x * sinY + p.z * cosY;
        const y2 = p.y * cosX - z1 * sinX;
        const z2 = p.y * sinX + z1 * cosX;
        return { x: x1, y: y2, z: z2 };
      };

      // 1. Bruma suave central
      ctx.globalCompositeOperation = isLightBg ? "source-over" : "lighter";
      for (const puff of CLOUD_MIST_PUFFS) {
        const rot = rotatePoint({
          x: puff.x + Math.sin(elapsed * 0.5 + puff.phase) * 4,
          y: puff.y + Math.cos(elapsed * 0.4 + puff.phase) * 4,
          z: puff.z,
        });
        const proj = project3D(rot.x, rot.y, rot.z);
        const rad = puff.radius * (isLightBg ? 0.9 : 1.25) * proj.scale;
        const grad = ctx.createRadialGradient(proj.x, proj.y, 1, proj.x, proj.y, rad);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${puff.alpha * (isLightBg ? 1.1 : 1.3)})`);
        grad.addColorStop(0.65, `rgba(${r}, ${g}, ${b}, ${puff.alpha * 0.35})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Semicírculos con volumen y blur suave
      ctx.globalCompositeOperation = isLightBg ? "source-over" : "lighter";
      const steps = 26;
      for (let i = 0; i < arcSlots.length; i++) {
        let arc = arcSlots[i];
        const age = elapsed - arc.bornAt;

        if (age >= arc.duration) {
          arc = randomizeArc(i, elapsed, false);
          arcSlots[i] = arc;
          continue;
        }
        if (age < 0) continue;

        const lifeRatio = age / arc.duration;
        const envelope = Math.sin(lifeRatio * Math.PI);
        const baseAlpha = envelope * (isLightBg ? 0.48 : 0.36);

        const traceArcLayer = (radialOffset: number, lineWidth: number, strokeAlpha: number) => {
          ctx.lineWidth = lineWidth;
          ctx.strokeStyle = `rgba(${accentR}, ${accentG}, ${accentB}, ${strokeAlpha})`;
          ctx.beginPath();
          for (let s = 0; s <= steps; s++) {
            const localAngle = (s / steps) * arc.arcSpan;
            const ptRaw = getArcPoint3D(arc, localAngle, elapsed, radialOffset);
            const ptRot = rotatePoint(ptRaw);
            const proj = project3D(ptRot.x, ptRot.y, ptRot.z);
            if (s === 0) ctx.moveTo(proj.x, proj.y);
            else ctx.lineTo(proj.x, proj.y);
          }
          ctx.stroke();
        };

        // Capa de volumen / blur suave externa
        traceArcLayer(0, arc.volumeWidth * 2.4, baseAlpha * 0.28);
        // Cuerpo volumétrico principal
        traceArcLayer(0, arc.volumeWidth, baseAlpha * 0.75);
        // Banda paralela secundaria para mayor volumen multicapa
        traceArcLayer(arc.bandSpread, Math.max(1.1, arc.volumeWidth * 0.65), baseAlpha * 0.55);

        // Resplandor difuso y destellos en extremos y centro del semicírculo
        if (arc.hasTicks) {
          for (const tFrac of [0, 0.5, 1]) {
            const ptRaw = getArcPoint3D(arc, tFrac * arc.arcSpan, elapsed, 0);
            const ptRot = rotatePoint(ptRaw);
            const proj = project3D(ptRot.x, ptRot.y, ptRot.z);

            if (glowSprite) {
              const glowSize = 18 * proj.scale;
              ctx.globalAlpha = Math.min(1, envelope * 0.75);
              ctx.drawImage(
                glowSprite,
                proj.x - glowSize / 2,
                proj.y - glowSize / 2,
                glowSize,
                glowSize,
              );
            }

            ctx.globalAlpha = Math.min(1, envelope * (isLightBg ? 0.9 : 0.85));
            ctx.fillStyle = isLightBg ? baseColor : peakColor;
            ctx.beginPath();
            ctx.arc(proj.x, proj.y, (isLightBg ? 1.5 : 1.25) * proj.scale, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Calcular posiciones 3D actuales de cada neurona/nodo
      const liveNodes3D = NEURON_NODES.map((node) => {
        const jitter = 2.6;
        const dx = Math.sin(elapsed * node.speed + node.phase) * jitter;
        const dy = Math.cos(elapsed * node.speed * 0.9 + node.phase) * jitter;
        const dz = Math.sin(elapsed * node.speed * 0.7 + node.phase * 1.3) * jitter;
        return rotatePoint({
          x: node.base.x + dx,
          y: node.base.y + dy,
          z: node.base.z + dz,
        });
      });

      // 3. Filamentos sinápticos curvos entre nodos
      ctx.globalCompositeOperation = "source-over";
      for (const edge of SYNAPSE_EDGES) {
        const a3 = liveNodes3D[edge.from];
        const b3 = liveNodes3D[edge.to];
        const midBase: Vec3 = {
          x: (a3.x + b3.x) * 0.5 + edge.curveOffset.x,
          y: (a3.y + b3.y) * 0.5 + edge.curveOffset.y,
          z: (a3.z + b3.z) * 0.5 + edge.curveOffset.z,
        };

        const pA = project3D(a3.x, a3.y, a3.z);
        const pCtrl = project3D(midBase.x, midBase.y, midBase.z);
        const pB = project3D(b3.x, b3.y, b3.z);

        const depthNorm = Math.max(0, Math.min(1, ((a3.z + b3.z) * 0.5 + 135) / 270));
        const pulse = 0.75 + 0.25 * Math.sin(elapsed * 2.4 + edge.from);
        const alpha =
          (isLightBg ? 0.13 : 0.065) +
          depthNorm * edge.weight * pulse * (isLightBg ? 0.36 : 0.24);

        ctx.lineWidth = (isLightBg ? 0.85 : 0.65) + edge.weight * 0.4;
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.quadraticCurveTo(pCtrl.x, pCtrl.y, pB.x, pB.y);
        ctx.stroke();
      }

      // 4. Nodos neuronales
      ctx.globalCompositeOperation = isLightBg ? "source-over" : "lighter";
      for (let i = 0; i < NEURON_NODES.length; i++) {
        const node = NEURON_NODES[i];
        const pt3 = liveNodes3D[i];
        const proj = project3D(pt3.x, pt3.y, pt3.z);
        const depthNorm = Math.max(0, Math.min(1, (pt3.z + 135) / 270));
        const firing = 0.65 + 0.35 * Math.sin(elapsed * 2.2 + node.phase);

        ctx.globalAlpha = Math.min(
          1,
          ((isLightBg ? 0.38 : 0.22) + depthNorm * (isLightBg ? 0.55 : 0.65)) * firing,
        );
        ctx.fillStyle = node.coreBias > 0.65 && depthNorm > 0.45 ? peakColor : accentColor;
        ctx.beginPath();
        ctx.arc(
          proj.x,
          proj.y,
          node.size * (0.7 + depthNorm * 0.45) * (isLightBg ? 1.15 : 1),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }

      // 5. Impulsos viajando por las sinapsis
      const impulses = impulsesRef.current;
      for (let i = 0; i < impulses.length; i++) {
        const imp = impulses[i];
        imp.progress += imp.speed * imp.direction * dt;
        if (imp.progress > 1) imp.progress -= 1;
        if (imp.progress < 0) imp.progress += 1;

        const edge = SYNAPSE_EDGES[imp.edgeIndex % SYNAPSE_EDGES.length];
        const a3 = liveNodes3D[edge.from];
        const b3 = liveNodes3D[edge.to];
        const ctrl3: Vec3 = {
          x: (a3.x + b3.x) * 0.5 + edge.curveOffset.x,
          y: (a3.y + b3.y) * 0.5 + edge.curveOffset.y,
          z: (a3.z + b3.z) * 0.5 + edge.curveOffset.z,
        };

        const pos3 = evalQuadratic3D(a3, ctrl3, b3, imp.progress);
        const proj = project3D(pos3.x, pos3.y, pos3.z);
        const depthNorm = Math.max(0, Math.min(1, (pos3.z + 135) / 270));

        const alpha = isLightBg
          ? (imp.bright ? 0.72 : 0.48) + depthNorm * 0.28
          : (imp.bright ? 0.42 : 0.18) + depthNorm * 0.55;

        ctx.globalAlpha = Math.min(1, alpha);
        ctx.fillStyle =
          imp.bright && depthNorm > 0.5 ? peakColor : isLightBg ? baseColor : accentColor;
        ctx.beginPath();
        ctx.arc(
          proj.x,
          proj.y,
          imp.size * (0.72 + depthNorm * 0.35) * (isLightBg ? 1.2 : 1),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }

      ctx.restore();
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animationFrameId);
  }, []);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (isGreetingOpen) {
        setIsGreetingOpen(false);
      } else {
        onBackToMain();
      }
    }

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isGreetingOpen, onBackToMain]);

  useEffect(() => () => {
    if (centerHoldTimerRef.current !== null) {
      window.clearTimeout(centerHoldTimerRef.current);
    }
  }, []);

  function cancelCenterHold() {
    if (centerHoldTimerRef.current !== null) {
      window.clearTimeout(centerHoldTimerRef.current);
      centerHoldTimerRef.current = null;
    }
  }

  function startDragging() {
    void invoke("start_window_dragging").catch((error: unknown) => {
      onError(`No se pudo mover la ventana: ${String(error)}`);
    });
  }

  const molecularStyle = {
    "--molecular-color": color,
  } as CSSProperties;

  return (
    <main className="molecular-view">
      <button
        className="molecular-drag-handle"
        type="button"
        aria-label="Mantén y arrastra para mover la molécula"
        title="Arrastra para mover"
        onPointerDown={(event) => {
          if (event.button === 0) startDragging();
        }}
      >
        <span />
      </button>

      <div className="molecular-art" aria-hidden="true" style={molecularStyle}>
        <canvas ref={canvasRef} className="molecular-canvas" />
      </div>

      <button
        type="button"
        className="molecular-center-button"
        aria-label="Clic para abrir el saludo; mantén pulsado para mover la ventana"
        title="Clic para abrir; mantén pulsado para mover"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          suppressGreetingClickRef.current = false;
          centerHoldTimerRef.current = window.setTimeout(() => {
            centerHoldTimerRef.current = null;
            suppressGreetingClickRef.current = true;
            startDragging();
          }, 250);
        }}
        onPointerUp={cancelCenterHold}
        onPointerCancel={cancelCenterHold}
        onClick={() => {
          if (suppressGreetingClickRef.current) {
            suppressGreetingClickRef.current = false;
            return;
          }
          setIsGreetingOpen(true);
        }}
      />

      {isGreetingOpen && (
        <div
          className="greeting-backdrop"
          role="presentation"
          onClick={() => setIsGreetingOpen(false)}
        >
          <section
            className="greeting-popup"
            role="dialog"
            aria-modal="true"
            aria-labelledby="greeting-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="greeting-close"
              type="button"
              aria-label="Cerrar saludo"
              onClick={() => setIsGreetingOpen(false)}
            >
              ×
            </button>
            <span className="greeting-spark">✦</span>
            <h1 id="greeting-title">Hola mundo</h1>
            <p>Tu asistente personal está aquí.</p>
            <button
              className="greeting-home"
              type="button"
              onClick={onBackToMain}
            >
              Volver a Principal
            </button>
          </section>
        </div>
      )}
    </main>
  );
}