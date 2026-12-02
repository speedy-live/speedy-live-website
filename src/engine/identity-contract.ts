/**
 * SPEEDY LIVE Photorealistic Swap Engine — identity contract.
 *
 * This is the boundary between customer photo assets, live motion capture,
 * and a future photo-conditioned neural renderer. It deliberately contains
 * no fake renderer or "success" response: the engine remains unavailable
 * until a qualified inference implementation is connected.
 */

export const SWAP_ENGINE_CONTRACT_VERSION = "1.0.0";

export type SwapMode = "photo" | "face" | "body" | "movement" | "full";

export type IdentityPhoto = {
  mediaId: string;
  width: number;
  height: number;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  sha256: string;
  capturedAt?: string;
};

export type IdentityManifest = {
  contractVersion: typeof SWAP_ENGINE_CONTRACT_VERSION;
  identityId: string;
  ownerAccountId: string;
  photos: IdentityPhoto[];
  consent: {
    granted: true;
    purpose: "photorealistic-live-swap";
    consentVersion: string;
    grantedAt: string;
  };
  requestedModes: SwapMode[];
  createdAt: string;
};

export type EngineCapability = {
  available: boolean;
  qualified: boolean;
  reason:
    | "engine-not-installed"
    | "model-not-qualified"
    | "runtime-unavailable"
    | "ready";
  supportedModes: SwapMode[];
  maxInputPhotos: number;
  targetFramesPerSecond: number;
};

export type SwapSessionConfig = {
  sessionId: string;
  identityId: string;
  mode: SwapMode;
  inputWidth: number;
  inputHeight: number;
  targetFramesPerSecond: number;
  audioLipSync: boolean;
};

export type SwapFrameInput = {
  sequence: number;
  capturedAtMs: number;
  cameraFrame: VideoFrame;
  motion: import("./motion-core").MotionFrame;
};

export type SwapFrameOutput = {
  sequence: number;
  capturedAtMs: number;
  renderedAtMs: number;
  frame: VideoFrame;
  diagnostics: {
    inferenceMs: number;
    renderMs: number;
    dropped: boolean;
  };
};

/**
 * Implementations must be photo-conditioned and identity-preserving.
 * A generic mannequin, cartoon, static image, or landmark overlay does not
 * satisfy this interface's product requirement.
 */
export interface PhotorealisticSwapEngine {
  getCapability(): Promise<EngineCapability>;
  prepareIdentity(manifest: IdentityManifest): Promise<void>;
  startSession(config: SwapSessionConfig): Promise<void>;
  processFrame(input: SwapFrameInput): Promise<SwapFrameOutput>;
  stopSession(sessionId: string): Promise<void>;
  dispose(): Promise<void>;
}

const MODES = new Set<SwapMode>(["photo", "face", "body", "movement", "full"]);
const MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function validateIdentityManifest(
  input: IdentityManifest
): IdentityManifest {
  if (input.contractVersion !== SWAP_ENGINE_CONTRACT_VERSION) {
    throw new Error("Unsupported identity manifest version.");
  }
  if (!input.identityId || !input.ownerAccountId) {
    throw new Error("An identity and owner account are required.");
  }
  if (!input.consent?.granted ||
      input.consent.purpose !== "photorealistic-live-swap" ||
      !input.consent.consentVersion ||
      !input.consent.grantedAt) {
    throw new Error("Explicit photo-swap consent is required.");
  }
  if (!Array.isArray(input.photos) || input.photos.length < 1 ||
      input.photos.length > 8) {
    throw new Error("An identity must contain between 1 and 8 photos.");
  }
  for (const photo of input.photos) {
    if (!photo.mediaId || !MIME_TYPES.has(photo.mimeType) ||
        !Number.isInteger(photo.width) || photo.width < 1 ||
        !Number.isInteger(photo.height) || photo.height < 1 ||
        !/^[a-f0-9]{64}$/i.test(photo.sha256)) {
      throw new Error("An identity photo has invalid metadata.");
    }
  }
  if (!Array.isArray(input.requestedModes) || input.requestedModes.length < 1 ||
      input.requestedModes.some((mode) => !MODES.has(mode))) {
    throw new Error("Select at least one supported swap mode.");
  }
  return input;
}
