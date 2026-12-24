import { useEffect, useRef, useState } from "react";
import type { MotionFrame } from "./engine/motion-core";
import "./photo-studio.css";

type MotionPose = {
  yaw: number;
  pitch: number;
  roll: number;
  bodyX: number;
  bodyY: number;
  active: boolean;
};

const REST_POSE: MotionPose = {
  yaw: 0,
  pitch: 0,
  roll: 0,
  bodyX: 0,
  bodyY: 0,
  active: false
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0));

export default function PhotoStudio({ initialImage = null }: { initialImage?: File | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const imageUrlRef = useRef<string | null>(null);
  const lastMotionUpdateRef = useRef(0);

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState("");
  const [error, setError] = useState("");
  const [motion, setMotion] = useState<MotionPose>(REST_POSE);

  useEffect(() => {
    const handleMotion = (event: Event) => {
      const frame = (event as CustomEvent<MotionFrame>).detail;
      if (!frame || frame.schemaVersion !== 1) return;

      const now = performance.now();
      if (now - lastMotionUpdateRef.current < 33) return;
      lastMotionUpdateRef.current = now;

      const leftShoulder = frame.body.landmarks[11];
      const rightShoulder = frame.body.landmarks[12];
      const hasShoulders = Boolean(
        frame.body.detected &&
        leftShoulder &&
        rightShoulder &&
        (leftShoulder.visibility ?? 1) > 0.35 &&
        (rightShoulder.visibility ?? 1) > 0.35
      );

      setMotion({
        yaw: frame.face.detected ? clamp(frame.face.yaw, -30, 30) : 0,
        pitch: frame.face.detected ? clamp(frame.face.pitch, -25, 25) : 0,
        roll: frame.face.detected ? clamp(frame.face.roll, -25, 25) : 0,
        bodyX: hasShoulders
          ? clamp(((leftShoulder.x + rightShoulder.x) / 2 - 0.5) * 34, -16, 16)
          : 0,
        bodyY: hasShoulders
          ? clamp(((leftShoulder.y + rightShoulder.y) / 2 - 0.42) * 24, -12, 12)
          : 0,
        active: frame.face.detected || frame.body.detected
      });
    };

    window.addEventListener("speedy-live-motion-frame", handleMotion);
    return () => window.removeEventListener("speedy-live-motion-frame", handleMotion);
  }, []);

  useEffect(() => {
    return () => {
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = null;
    if (!initialImage) {
      setImageUrl(null);
      setImageName("");
      return;
    }
    const nextUrl = URL.createObjectURL(initialImage);
    imageUrlRef.current = nextUrl;
    setImageUrl(nextUrl);
    setImageName(initialImage.name);
    setError("");
    return () => {
      if (imageUrlRef.current === nextUrl) {
        URL.revokeObjectURL(nextUrl);
        imageUrlRef.current = null;
      }
    };
  }, [initialImage]);

  function chooseImage() {
    setError("");
    inputRef.current?.click();
  }

  function handleImageChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Please select a JPEG, PNG or WebP image.");
      event.target.value = "";
      return;
    }

    if (file.size < 1 || file.size > 12 * 1024 * 1024) {
      setError("Please choose an image smaller than 12 MB.");
      event.target.value = "";
      return;
    }

    const newUrl = URL.createObjectURL(file);
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = newUrl;

    setImageUrl(newUrl);
    setImageName(file.name);
    setError("");
    event.target.value = "";
  }

  function removeImage() {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = null;
    setImageUrl(null);
    setImageName("");
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  }

  async function openFullscreen() {
    const stage = document.getElementById("speedy-live-photo-stage");
    if (!stage) return;

    try {
      if (!document.fullscreenElement) await stage.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      setError("Full screen is not available in this browser.");
    }
  }

  const imageTransform = [
    "perspective(900px)",
    `rotateX(${clamp(-motion.pitch * 0.22, -7, 7)}deg)`,
    `rotateY(${clamp(motion.yaw * 0.24, -8, 8)}deg)`,
    `rotateZ(${clamp(motion.roll * 0.32, -9, 9)}deg)`,
    `translate3d(${motion.bodyX}px, ${motion.bodyY}px, 0)`
  ].join(" ");

  return (
    <section className="photo-studio">
      <div className="photo-studio-heading">
        <div>
          <p className="eyebrow">YOUR DIGITAL APPEARANCE</p>
          <h2>Choose your human image</h2>
          <p>
            Upload a photograph you own or have permission to use.
            Start camera tracking in the Movement Lab to drive this experimental preview.
          </p>
        </div>
        <span className="photo-status">
          {motion.active ? "MOTION LINKED" : imageUrl ? "IMAGE SELECTED" : "NO IMAGE SELECTED"}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={handleImageChange}
      />

      <div id="speedy-live-photo-stage" className="photo-stage">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt="Your selected human image"
            className="selected-human-image"
            style={{ transform: imageTransform }}
          />
        ) : (
          <div className="photo-empty">
            <div className="photo-empty-icon">＋</div>
            <h3>No photograph selected</h3>
            <p>Upload a human photograph to prepare your motion preview.</p>
            <button className="photo-primary-button" onClick={chooseImage}>
              Upload Image
            </button>
          </div>
        )}
      </div>

      {imageUrl && (
        <>
          <div className="photo-file-name">Selected image: {imageName}</div>
          <div className="photo-actions">
            <button className="photo-primary-button" onClick={chooseImage}>Replace Image</button>
            <button className="photo-secondary-button" onClick={removeImage}>Remove Image</button>
            <button className="photo-secondary-button" onClick={openFullscreen}>Full Screen</button>
          </div>
        </>
      )}

      {error && <p className="photo-error">{error}</p>}

      <div className="photo-information">
        <strong>{motion.active ? "Live movement detected" : "Motion preview"}</strong>
        <p>
          {motion.active
            ? "Your head direction and upper-body position are driving a lightweight 2.5D photo preview."
            : "This experimental preview moves the photo plane using camera tracking. It is not yet photorealistic face animation, body reconstruction or an AI-generated swap."}
        </p>
      </div>
    </section>
  );
}
