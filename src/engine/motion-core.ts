/**
 * SPEEDY LIVE Motion Core
 * Versioned, renderer-independent motion frame contract.
 *
 * This module owns frame validation and temporal smoothing. It does not
 * claim to perform AI inference or reconstruct a person's identity.
 */

export const MOTION_ENGINE_VERSION = "0.1.0";

export type MotionLandmark = {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
};

export type MotionFrame = {
  schemaVersion: 1;
  sequence: number;
  capturedAtMs: number;
  processedAtMs: number;
  face: {
    detected: boolean;
    yaw: number;
    pitch: number;
    roll: number;
    blendshapes: Record<string, number>;
    landmarks: MotionLandmark[];
  };
  body: {
    detected: boolean;
    landmarks: MotionLandmark[];
  };
  hands: {
    detected: boolean;
    count: number;
  };
  diagnostics: {
    trackingDurationMs: number;
    captureToProcessMs: number;
  };
};

export type RawMotionFrame = Omit<MotionFrame, "schemaVersion">;

const finite = (value: number, fallback = 0) =>
  Number.isFinite(value) ? value : fallback;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Rejects malformed coordinates and bounds model output before rendering. */
export function validateMotionFrame(input: RawMotionFrame): MotionFrame {
  const landmarks = Array.isArray(input.body?.landmarks)
    ? input.body.landmarks.slice(0, 256).map((point) => ({
        x: clamp(finite(point.x), -2, 2),
        y: clamp(finite(point.y), -2, 2),
        z: clamp(finite(point.z ?? 0), -2, 2),
        visibility: clamp(finite(point.visibility ?? 1), 0, 1)
      }))
    : [];

  const blendshapes: Record<string, number> = {};
  for (const [name, value] of Object.entries(input.face?.blendshapes ?? {}).slice(0, 128)) {
    if (/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name)) {
      blendshapes[name] = clamp(finite(value), 0, 1);
    }
  }

  const capturedAtMs = Math.max(0, finite(input.capturedAtMs));
  const processedAtMs = Math.max(capturedAtMs, finite(input.processedAtMs, capturedAtMs));

  return {
    schemaVersion: 1,
    sequence: Math.max(0, Math.floor(finite(input.sequence))),
    capturedAtMs,
    processedAtMs,
    face: {
      detected: Boolean(input.face?.detected),
      yaw: clamp(finite(input.face?.yaw), -180, 180),
      pitch: clamp(finite(input.face?.pitch), -180, 180),
      roll: clamp(finite(input.face?.roll), -180, 180),
      blendshapes,
      landmarks: Array.isArray(input.face?.landmarks)
        ? input.face.landmarks.slice(0, 468).map((point) => ({
            x: clamp(finite(point.x), -2, 2),
            y: clamp(finite(point.y), -2, 2),
            z: clamp(finite(point.z ?? 0), -2, 2),
            visibility: clamp(finite(point.visibility ?? 1), 0, 1)
          }))
        : []
    },
    body: { detected: Boolean(input.body?.detected), landmarks },
    hands: {
      detected: Boolean(input.hands?.detected),
      count: Math.floor(clamp(finite(input.hands?.count), 0, 2))
    },
    diagnostics: {
      trackingDurationMs: clamp(finite(input.diagnostics?.trackingDurationMs), 0, 60000),
      captureToProcessMs: clamp(processedAtMs - capturedAtMs, 0, 60000)
    }
  };
}

/**
 * Frame-rate-independent exponential smoothing for stable avatar motion.
 * Lower time constants feel more immediate; higher values are smoother.
 */
export class MotionSmoother {
  private previous: MotionFrame | null = null;

  constructor(private readonly timeConstantMs = 45) {}

  reset() {
    this.previous = null;
  }

  push(next: MotionFrame, renderAtMs = performance.now()): MotionFrame {
    const previous = this.previous;
    if (!previous || next.sequence <= previous.sequence) {
      this.previous = next;
      return next;
    }

    const dt = Math.max(0, renderAtMs - (previous.processedAtMs || renderAtMs));
    const alpha = 1 - Math.exp(-dt / Math.max(1, this.timeConstantMs));
    const blend = (a: number, b: number) => a + (b - a) * alpha;
    const count = Math.min(previous.body.landmarks.length, next.body.landmarks.length);

    const landmarks = next.body.landmarks.map((point, index) => {
      const old = previous.body.landmarks[index];
      if (!old || index >= count) return point;
      return {
        x: blend(old.x, point.x),
        y: blend(old.y, point.y),
        z: blend(old.z ?? 0, point.z ?? 0),
        visibility: point.visibility
      };
    });

    const result: MotionFrame = {
      ...next,
      face: {
        ...next.face,
        yaw: blend(previous.face.yaw, next.face.yaw),
        pitch: blend(previous.face.pitch, next.face.pitch),
        roll: blend(previous.face.roll, next.face.roll)
      },
      body: { ...next.body, landmarks }
    };
    this.previous = result;
    return result;
  }
}
