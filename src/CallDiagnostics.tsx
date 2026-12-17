import { useEffect, useRef, useState } from "react";

type TestState = "idle" | "starting" | "connected" | "failed";

export default function CallDiagnostics() {
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const localPeer = useRef<RTCPeerConnection | null>(null);
  const remotePeer = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [state, setState] = useState<TestState>("idle");
  const [status, setStatus] = useState("Not tested yet.");
  const [error, setError] = useState("");

  function stopTest() {
    localPeer.current?.close();
    remotePeer.current?.close();
    localPeer.current = null;
    remotePeer.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (localVideo.current) localVideo.current.srcObject = null;
    if (remoteVideo.current) remoteVideo.current.srcObject = null;
    setState("idle");
    setStatus("Test stopped.");
  }

  useEffect(() => () => {
    localPeer.current?.close();
    remotePeer.current?.close();
    streamRef.current?.getTracks().forEach(track => track.stop());
  }, []);

  async function runTest() {
    if (state === "starting" || state === "connected") return;
    setError("");
    setState("starting");
    setStatus("Requesting camera and microphone permission…");

    try {
      if (!navigator.mediaDevices?.getUserMedia || !("RTCPeerConnection" in window)) {
        throw new Error("This browser does not support camera access and WebRTC. Open the site in Chrome over HTTPS.");
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }
      });
      streamRef.current = stream;
      if (localVideo.current) {
        localVideo.current.srcObject = stream;
        await localVideo.current.play();
      }

      setStatus("Creating two local WebRTC peers and negotiating audio/video…");
      const first = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      const second = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      localPeer.current = first;
      remotePeer.current = second;

      const firstCandidates: RTCIceCandidateInit[] = [];
      const secondCandidates: RTCIceCandidateInit[] = [];
      let firstReady = false;
      let secondReady = false;

      first.onicecandidate = event => {
        if (!event.candidate) return;
        if (second.remoteDescription) {
          void second.addIceCandidate(event.candidate).catch(reason => console.warn("Local ICE candidate rejected", reason));
        } else firstCandidates.push(event.candidate.toJSON());
      };
      second.onicecandidate = event => {
        if (!event.candidate) return;
        if (first.remoteDescription) {
          void first.addIceCandidate(event.candidate).catch(reason => console.warn("Local ICE candidate rejected", reason));
        } else secondCandidates.push(event.candidate.toJSON());
      };
      first.onconnectionstatechange = () => {
        if (first.connectionState === "connected") {
          setState("connected");
          setStatus("PASS — browser camera, microphone and local WebRTC media negotiation are working.");
        } else if (first.connectionState === "failed" || second.connectionState === "failed") {
          setState("failed");
          setStatus("WebRTC test failed. Check browser permissions and network restrictions.");
        }
      };
      second.ontrack = event => {
        if (remoteVideo.current) {
          remoteVideo.current.srcObject = event.streams[0] ?? new MediaStream([event.track]);
          void remoteVideo.current.play().catch(() => undefined);
        }
      };

      stream.getTracks().forEach(track => first.addTrack(track, stream));
      const offer = await first.createOffer();
      await first.setLocalDescription(offer);
      await second.setRemoteDescription(offer);
      secondReady = true;
      for (const candidate of secondCandidates.splice(0)) {
        await second.addIceCandidate(candidate);
      }

      const answer = await second.createAnswer();
      await second.setLocalDescription(answer);
      await first.setRemoteDescription(answer);
      firstReady = true;
      for (const candidate of firstCandidates.splice(0)) {
        await second.addIceCandidate(candidate);
      }
      // Candidates gathered after remote descriptions are installed are exchanged by the handlers above.
      if (firstReady && secondReady) {
        setStatus("Offer and answer exchanged. Waiting for the local media path to connect…");
      }
    } catch (reason) {
      stopTest();
      setState("failed");
      const message = reason instanceof Error ? reason.message : "Camera/WebRTC test failed.";
      setError(message);
      setStatus("Test failed.");
    }
  }

  return (
    <section className="portal-card" aria-labelledby="call-diagnostics-title">
      <p className="portal-eyebrow">VIDEO CALL CONNECTION TEST</p>
      <h2 id="call-diagnostics-title">Test your camera and WebRTC</h2>
      <p className="portal-muted">
        This safe local test connects two WebRTC peers inside this browser. It checks camera,
        microphone and browser media negotiation without signing in or exposing a public call room.
        It does not yet test a call between two different devices.
      </p>
      <div className="camera-preview-stage call-diagnostics-grid">
        <div><span className="portal-eyebrow">CAMERA INPUT</span><video ref={localVideo} autoPlay muted playsInline /></div>
        <div><span className="portal-eyebrow">WEBRTC RECEIVED VIDEO</span><video ref={remoteVideo} autoPlay playsInline /></div>
      </div>
      <div className="portal-message" role="status">{status}</div>
      {error && <div className="portal-error">{error}</div>}
      <div className="camera-controls">
        <button className="portal-primary" type="button" onClick={() => void runTest()} disabled={state === "starting" || state === "connected"}>
          {state === "starting" ? "Testing…" : "Run video call test"}
        </button>
        <button className="portal-outline" type="button" onClick={stopTest} disabled={state === "idle"}>
          Stop test
        </button>
      </div>
      <p className="portal-muted">A successful local test confirms this browser can capture and exchange media locally. Remote calls still require two authenticated participants and working TURN connectivity.</p>
    </section>
  );
}
