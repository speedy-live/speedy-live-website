import { FormEvent, useEffect, useRef, useState } from "react";
import CallDiagnostics from "./CallDiagnostics";
import "./customer-portal.css";

type Account = { id: string; email: string; role: "customer"; is_verified: boolean };
type Media = { id: string; original_filename: string; mime_type: string; byte_size: number; created_at: string; consent_active: boolean };
type Identity = { identity_id: string; created_at: string; photo_count: number; requested_modes: string[]; engine_status: string };
type AuthMode = "login" | "register" | "verify";
type ProcessingJob = { id: string; source_media_id: string; identity_id: string; mode: string; status: string; progress: number; stage: string; error_code?: string | null; result_mime_type?: string | null; created_at: string; };
type CallInvitation = { id: string; caller_account_id: string; callee_account_id: string; status: string; created_at: string; expires_at: string; room_id?: string | null; room_status?: string | null; };

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "https://speedy-live-api-staging-v2.jkhygccjii.workers.dev").replace(/\/$/, "");

// Temporary public customer preview: bypass customer sign-in while the platform is being completed.
// Preview uses sample-only state; private customer APIs and account actions remain disabled.
const PREVIEW_MODE = true;

async function api(path: string, init: RequestInit = {}, token?: string) {
  if (!API_BASE) throw new Error("The staging API address has not been configured yet.");
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail ?? body.message ?? `Request failed (${response.status})`);
  return body;
}

export default function CustomerPortal() {
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [token, setToken] = useState("");
  const [account, setAccount] = useState<Account | null>(PREVIEW_MODE ? { id: "public-preview", email: "Preview mode", role: "customer", is_verified: true } : null);
  const [assets, setAssets] = useState<Media[]>([]);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const [selectedSource, setSelectedSource] = useState("");
  const [selectedIdentity, setSelectedIdentity] = useState("");
  const [selectedMode, setSelectedMode] = useState("photo");
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState("");
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState("");
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const callLocalVideoRef = useRef<HTMLVideoElement | null>(null);
  const callRemoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const callSocketRef = useRef<WebSocket | null>(null);
  const callStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [engineCapabilities, setEngineCapabilities] = useState<Record<string, unknown> | null>(null);
  const [identityConsent, setIdentityConsent] = useState(false);
  const [callInvitations, setCallInvitations] = useState<CallInvitation[]>([]);
  const [callTargetId, setCallTargetId] = useState("");
  const [callStatus, setCallStatus] = useState("No active call.");
  const [activeCallId, setActiveCallId] = useState("");

  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
  }

  function selectLocalPhoto(selected: File | null) {
    if (selected) {
      const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
      if (!allowedTypes.has(selected.type)) {
        setError("Choose a JPEG, PNG or WebP image.");
        return;
      }
      if (selected.size < 1 || selected.size > 12 * 1024 * 1024) {
        setError("Choose an image smaller than 12 MB.");
        return;
      }
    }
    setFile(selected);
    setLocalPreviewUrl(current => {
      if (current) URL.revokeObjectURL(current);
      return selected ? URL.createObjectURL(selected) : "";
    });
    setError("");
  }

  async function startCamera() {
    setCameraError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access requires HTTPS and a supported browser.");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      setCameraStream(stream);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : "Camera access failed. Check your browser permission.");
    }
  }

  function stopCamera() {
    cameraStream?.getTracks().forEach(track => track.stop());
    setCameraStream(null);
  }

  function captureCameraPhoto() {
    const video = cameraVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError("Wait until the camera preview is ready, then capture your photo.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) { setCameraError("Unable to capture a photo in this browser."); return; }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      if (!blob) { setCameraError("Camera photo capture failed. Please try again."); return; }
      selectLocalPhoto(new File([blob], `speedy-live-camera-${Date.now()}.jpg`, { type: "image/jpeg" }));
      setMessage("Camera photo captured. Review the preview before any upload.");
    }, "image/jpeg", 0.92);
  }

  useEffect(() => {
    if (cameraVideoRef.current && cameraStream) cameraVideoRef.current.srcObject = cameraStream;
  }, [cameraStream]);

  useEffect(() => () => {
    cameraStream?.getTracks().forEach(track => track.stop());
  }, [cameraStream]);

  useEffect(() => () => {
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
  }, [localPreviewUrl]);

  useEffect(() => {
    let active = true;
    fetch(`${API_BASE}/engine/capabilities`).then(response => response.ok ? response.json() : null)
      .then(data => { if (active && data) setEngineCapabilities(data); })
      .catch(() => { if (active) setEngineCapabilities(null); });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setMessage("");
    try {
      if (mode === "register") {
        const result = await api("/auth/register", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        setMessage(result.message ?? "Check your email for a verification link or code.");
        setMode("verify");
      } else if (mode === "verify") {
        const result = await api("/auth/verify-email", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: verificationToken.trim() }),
        });
        setMessage(result.message ?? "Email verified. You can now sign in.");
        setMode("login");
      } else {
        const result = await api("/auth/login", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        const accessToken = String(result.access_token ?? "");
        const identity = await api("/auth/me", {}, accessToken);
        setToken(accessToken);
        setAccount(identity as Account);
        setPassword("");
        await refreshMedia(accessToken);
        await refreshIdentities(accessToken);
        await refreshJobs(accessToken);
      }
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }


  async function resendVerification() {
    setBusy(true); setError(""); setMessage("");
    try {
      if (!email.trim() || !password) throw new Error("Enter your email and password to request another verification email.");
      const result = await api("/auth/resend-verification", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      setMessage(result.message ?? "If your account needs verification, another email will be sent.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function refreshMedia(accessToken = token) {
    const result = await api("/media", {}, accessToken);
    setAssets(result.items as Media[]);
  }

  async function refreshIdentities(accessToken = token) {
    const result = await api("/identities", {}, accessToken);
    setIdentities(result.items as Identity[]);
  }

  async function refreshJobs(accessToken = token) {
    const result = await api("/processing/jobs", {}, accessToken);
    setJobs(result.items as ProcessingJob[]);
  }

  async function refreshCalls(accessToken = token) {
    const result = await api("/calls/invitations?limit=50", {}, accessToken);
    setCallInvitations(result.items as CallInvitation[]);
  }

  async function sendCallInvitation(event: FormEvent) {
    event.preventDefault();
    const target = callTargetId.trim();
    if (!target) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api("/calls/invitations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callee_account_id: target }),
      }, token);
      setCallTargetId("");
      await refreshCalls();
      setMessage("Call invitation sent. It expires if it is not answered within one minute.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function acceptCallInvitation(invitationId: string) {
    setBusy(true); setError("");
    try {
      await api(`/calls/invitations/${invitationId}/accept`, { method: "POST" }, token);
      await refreshCalls();
      setCallStatus("Invitation accepted. Join the room to connect your camera and microphone.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function rejectCallInvitation(invitationId: string) {
    setBusy(true); setError("");
    try {
      await api(`/calls/invitations/${invitationId}/reject`, { method: "POST" }, token);
      await refreshCalls();
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  function stopActiveCall() {
    try { callSocketRef.current?.close(1000, "Call ended"); } catch { /* already closed */ }
    callSocketRef.current = null;
    peerConnectionRef.current?.close();
    peerConnectionRef.current = null;
    callStreamRef.current?.getTracks().forEach(track => track.stop());
    callStreamRef.current = null;
    if (callLocalVideoRef.current) callLocalVideoRef.current.srcObject = null;
    if (callRemoteVideoRef.current) callRemoteVideoRef.current.srcObject = null;
    pendingIceRef.current = [];
    setActiveCallId("");
    setCallStatus("Call ended.");
  }

  async function joinCall(invitation: CallInvitation) {
    if (!invitation.room_id) return;
    stopActiveCall();
    setActiveCallId(invitation.id);
    setError("");
    setCallStatus("Requesting camera, microphone and secure call access…");
    try {
      const [ticket, ice] = await Promise.all([
        api(`/calls/rooms/${invitation.room_id}/ticket`, {}, token),
        api("/calls/ice-config", {}, token),
      ]);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      callStreamRef.current = stream;
      if (callLocalVideoRef.current) callLocalVideoRef.current.srcObject = stream;
      const pc = new RTCPeerConnection({ iceServers: ice.ice_servers ?? [] });
      peerConnectionRef.current = pc;
      pc.onconnectionstatechange = () => {
        if (peerConnectionRef.current !== pc) return;
        if (pc.connectionState === "connected") {
          setCallStatus("Connected. Live audio/video is flowing between participants.");
        } else if (pc.connectionState === "connecting") {
          setCallStatus("Negotiation complete. Establishing the live media connection…");
        } else if (pc.connectionState === "disconnected") {
          setCallStatus("Media connection interrupted. Attempting to recover…");
        } else if (pc.connectionState === "failed") {
          setCallStatus("Media connection failed. A working TURN relay may be required on this network.");
        } else if (pc.connectionState === "closed") {
          setCallStatus("Media connection closed.");
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (peerConnectionRef.current !== pc) return;
        if (pc.iceConnectionState === "checking") {
          setCallStatus("Checking the network path between participants…");
        } else if (pc.iceConnectionState === "failed") {
          setCallStatus("Network path failed. Check TURN server configuration and connectivity.");
        }
      };
      stream.getTracks().forEach(track => pc.addTrack(track, stream));
      pc.ontrack = event => {
        if (callRemoteVideoRef.current) {
          callRemoteVideoRef.current.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        }
      };
      const peerId = invitation.caller_account_id === account?.id
        ? invitation.callee_account_id : invitation.caller_account_id;
      const wsUrl = `${API_BASE.replace(/^http/, "ws")}${ticket.websocket_path}`;
      const socket = new WebSocket(wsUrl);
      callSocketRef.current = socket;
      const sendSignal = (type: string, payload: unknown) => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type, to: peerId, payload }));
        }
      };
      pc.onicecandidate = event => {
        if (event.candidate) sendSignal("ice", event.candidate.toJSON());
      };
      socket.onopen = () => socket.send(JSON.stringify({ type: "auth", ticket: ticket.ticket }));
      socket.onmessage = async event => {
        let data: any;
        try { data = JSON.parse(String(event.data)); } catch { return; }
        if (data.type === "ready") {
          setCallStatus("Connected to secure signaling. Waiting for the other participant…");
          if (invitation.caller_account_id === account?.id) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            sendSignal("offer", { type: offer.type, sdp: offer.sdp });
          }
        } else if (data.type === "offer") {
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
          for (const candidate of pendingIceRef.current) await pc.addIceCandidate(candidate);
          pendingIceRef.current = [];
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendSignal("answer", { type: answer.type, sdp: answer.sdp });
        } else if (data.type === "answer") {
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
          for (const candidate of pendingIceRef.current) await pc.addIceCandidate(candidate);
          pendingIceRef.current = [];
          setCallStatus("Media negotiation completed. Establishing the live connection…");
        } else if (data.type === "ice") {
          if (pc.remoteDescription) await pc.addIceCandidate(data.payload);
          else pendingIceRef.current.push(data.payload as RTCIceCandidateInit);
        } else if (data.type === "hangup") {
          stopActiveCall();
        } else if (data.type === "error") {
          setCallStatus(`Call signaling error: ${String(data.code ?? "unknown")}`);
        }
      };
      socket.onerror = () => setCallStatus("Call signaling connection failed. Check the network and TURN configuration.");
      socket.onclose = () => {
        if (callSocketRef.current === socket) setCallStatus("Call signaling disconnected.");
      };
      setCallStatus("Camera and microphone are ready. Connecting to the call room…");
    } catch (err) {
      stopActiveCall();
      fail(err);
      setCallStatus("Unable to start the call. Check camera permissions and network configuration.");
    }
  }

  function hangUpCall() {
    const socket = callSocketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      const active = callInvitations.find(item => item.id === activeCallId && item.room_id);
      const peerId = active
        ? (active.caller_account_id === account?.id ? active.callee_account_id : active.caller_account_id)
        : "";
      if (peerId) socket.send(JSON.stringify({ type: "hangup", to: peerId, payload: {} }));
    }
    stopActiveCall();
  }

  useEffect(() => {
    if (!token) return;
    let active = true;
    const refresh = async () => {
      try { const result = await api("/calls/invitations?limit=50", {}, token); if (active) setCallInvitations(result.items as CallInvitation[]); }
      catch { /* retain the last known call list */ }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token]);

  useEffect(() => () => {
    try { callSocketRef.current?.close(); } catch { /* no-op */ }
    peerConnectionRef.current?.close();
    callStreamRef.current?.getTracks().forEach(track => track.stop());
  }, []);


  useEffect(() => {
    if (!token) return;
    let active = true;
    const refresh = async () => {
      try {
        const result = await api("/processing/jobs", {}, token);
        if (active) setJobs(result.items as ProcessingJob[]);
      } catch { /* Keep the last known list during network interruptions. */ }
    };
    const timer = window.setInterval(() => { void refresh(); }, 8000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token]);

  async function submitProcessingJob(event: FormEvent) {
    event.preventDefault();
    if (!selectedSource || !selectedIdentity || !selectedMode) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await api("/processing/jobs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media_id: selectedSource, identity_id: selectedIdentity, mode: selectedMode }),
      }, token);
      await refreshJobs();
      setMessage(result.message ?? "Your processing request was accepted.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function cancelProcessingJob(jobId: string) {
    setBusy(true); setError("");
    try {
      await api(`/processing/jobs/${jobId}`, { method: "DELETE" }, token);
      await refreshJobs();
      setMessage("Cancellation requested.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function downloadProcessingResult(job: ProcessingJob) {
    setError("");
    try {
      const response = await fetch(`${API_BASE}/processing/jobs/${job.id}/result`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail ?? `Download failed (${response.status})`);
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `speedy-live-${job.mode}-result.png`;
      document.body.appendChild(link); link.click(); link.remove();
      // Give the browser time to begin consuming the blob before releasing it.
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) { fail(err); }
  }

  useEffect(() => {
    let active = true;
    const created: string[] = [];
    async function loadImages() {
      if (!token || assets.length === 0) { setImageUrls({}); return; }
      const entries = await Promise.all(assets.map(async asset => {
        try {
          const response = await fetch(`${API_BASE}/media/${asset.id}/content`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) return [asset.id, ""] as const;
          const url = URL.createObjectURL(await response.blob());
          created.push(url);
          return [asset.id, url] as const;
        } catch { return [asset.id, ""] as const; }
      }));
      if (active) setImageUrls(Object.fromEntries(entries));
      else created.forEach(URL.revokeObjectURL);
    }
    void loadImages();
    return () => { active = false; created.forEach(URL.revokeObjectURL); };
  }, [token, assets]);

  async function uploadPhoto(event: FormEvent) {
    event.preventDefault();
    if (!file || !consent) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const data = new FormData();
      data.append("file", file);
      data.append("consent", "true");
      await api("/media", { method: "POST", body: data }, token);
      setFile(null); setConsent(false);
      const input = document.getElementById("customer-photo-file") as HTMLInputElement | null;
      if (input) input.value = "";
      await refreshMedia();
      setMessage("Your photo has been stored privately in your account.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function prepareIdentity(asset: Media) {
    if (!identityConsent) {
      setError("Please give separate consent before preparing a photo identity.");
      return;
    }
    if (!asset.consent_active) {
      setError("This photo's storage consent is inactive. Upload it again before use.");
      return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`${API_BASE}/media/${asset.id}/content`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error("Unable to retrieve your private photo.");
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);
      try {
        const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
        const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
        const result = await api("/identities", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            photos: [{ media_id: asset.id, mime_type: asset.mime_type, width: bitmap.width, height: bitmap.height, sha256 }],
            consent_granted: true,
            consent_purpose: "photorealistic-live-swap",
            consent_version: "live-swap-consent-v1",
            consented_at: new Date().toISOString(),
            requested_modes: ["photo", "face", "body", "movement", "full"],
            contract_version: "1.0.0",
          }),
        }, token);
        setIdentityConsent(false);
        await refreshIdentities();
        setMessage(`Photo identity ${result.identity_id} registered. ${result.message}`);
      } finally {
        bitmap.close();
      }
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function deleteIdentity(id: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      await api(`/identities/${id}`, { method: "DELETE" }, token);
      await refreshIdentities();
      setMessage("Photo identity deleted. Its identity manifest is no longer available for processing.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function deletePhoto(id: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      await api(`/media/${id}`, { method: "DELETE" }, token);
      await refreshMedia();
      setMessage("Photo deleted and processing consent withdrawn.");
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  }

  async function logout() {
    try { await api("/auth/logout", { method: "POST" }, token); } catch { /* clear local session regardless */ }
    setToken(""); setAccount(null); setAssets([]); setIdentities([]); setJobs([]); setImageUrls({});
    setPassword(""); setMessage("You have signed out.");
  }

  if (account) {
    return <main className="customer-portal">
      <div className="portal-header"><div className="portal-brand"><span>S</span><div>SPEEDY LIVE<small>CUSTOMER SPACE</small></div></div><button className="portal-outline" onClick={logout} disabled={PREVIEW_MODE}>{PREVIEW_MODE ? "Preview mode" : "Sign out"}</button></div>
      <section className="portal-hero"><p className="portal-eyebrow">{PREVIEW_MODE ? "STAGING DEMONSTRATION" : "YOUR PRIVATE WORKSPACE"}</p><h1>{PREVIEW_MODE ? "Explore the workspace." : "Welcome back."}</h1><p>{PREVIEW_MODE ? "This is a public visual preview using sample-only content. It is not a customer account and does not connect to private customer records." : `Signed in as ${account.email}. Your photos are private to your account.`}</p><div className="portal-status">{PREVIEW_MODE ? "● Public preview · sample content only" : "● Customer account verified"}</div></section>
      {PREVIEW_MODE && <div className="portal-preview-notice">PREVIEW ONLY — uploads, identity preparation, deletion and processing are disabled. Secure single sign-on with Speedy.net.ng will replace this preview before customer launch.</div>}
      {message && <div className="portal-message">{message}</div>}
      {error && <div className="portal-error">{error}</div>}
      <section className="portal-card">
        <p className="portal-eyebrow">PHOTO STUDIO</p><h2>Your private photos</h2>
        <p className="portal-muted">Upload a photo you own or have permission to use. It is not used to train AI models.</p>
        <form className="portal-upload" onSubmit={uploadPhoto}>
          <label className="portal-file-label" htmlFor="customer-photo-file">Choose a photo</label>
          <input id="customer-photo-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={e => selectLocalPhoto(e.target.files?.[0] ?? null)} />
          {file && <span className="portal-muted">Selected: {file.name}</span>}
          {localPreviewUrl && <div className="studio-preview-frame"><img src={localPreviewUrl} alt="Selected photo preview" /><div><strong>Photo preview</strong><span>This image is previewed locally on your device. It has not been uploaded.</span></div></div>}
          <label className="portal-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> I consent to storing this photo privately so I can request animation processing. I understand it will not be used for model training.</label>
          <button className="portal-primary" disabled={PREVIEW_MODE || busy || !file || !consent}>{busy ? "Please wait…" : "Upload photo securely"}</button>
        </form>
      </section>
      <section className="portal-card camera-studio-card">
        <p className="portal-eyebrow">LIVE CAMERA STUDIO</p><h2>Live camera preview</h2>
        <p className="portal-muted">Open your device camera and see the live feed here. This is a camera preview only; AI face transformation is not connected yet.</p>
        <div className="camera-preview-stage">{cameraStream ? <video ref={cameraVideoRef} autoPlay muted playsInline /> : <div className="camera-empty-state"><span>◉</span><strong>Your camera preview appears here</strong><small>Allow camera permission when your browser asks.</small></div>}</div>
        {cameraError && <div className="portal-error">{cameraError}</div>}
        <div className="camera-controls"><button type="button" className="portal-primary" onClick={startCamera} disabled={!!cameraStream}>Start camera</button><button type="button" className="portal-outline" onClick={captureCameraPhoto} disabled={!cameraStream}>Capture photo</button><button type="button" className="portal-outline" onClick={stopCamera} disabled={!cameraStream}>Stop camera</button></div>
      </section>
      <section className="portal-card">
        <p className="portal-eyebrow">YOUR SWAP STUDIO</p>
        <h2>Choose a swapping mode</h2>
        <p className="portal-muted">All five modes belong here in Customer Space. They are shown separately so you can see what each mode is designed to do. Processing stays locked until its real inference model passes testing.</p>
        <div className="portal-message" role="status">{engineCapabilities ? `Engine status: ${String(engineCapabilities.status ?? "unknown")} · Available: ${String(engineCapabilities.available ?? false)} · Qualified: ${String(engineCapabilities.qualified ?? false)}` : "Engine capability status is currently unavailable."}</div>
        <div className="swap-mode-grid">
          <article className="swap-mode-card"><span className="swap-mode-icon">▧</span><h3>Photo Swap</h3><p>Animate a selected still photo with supported source motion.</p><span className="swap-mode-status">IN DEVELOPMENT</span></article>
          <article className="swap-mode-card"><span className="swap-mode-icon">◉</span><h3>Face Swap</h3><p>Transfer a consented face identity while preserving natural expressions.</p><span className="swap-mode-status">IN DEVELOPMENT</span></article>
          <article className="swap-mode-card"><span className="swap-mode-icon">▣</span><h3>Body Swap</h3><p>Transfer full-body appearance and proportions with realistic motion.</p><span className="swap-mode-status">IN DEVELOPMENT</span></article>
          <article className="swap-mode-card"><span className="swap-mode-icon">↗</span><h3>Movement Swap</h3><p>Drive the selected identity with another person's movement.</p><span className="swap-mode-status">IN DEVELOPMENT</span></article>
          <article className="swap-mode-card swap-mode-card-featured"><span className="swap-mode-icon">✦</span><h3>Full Swap</h3><p>Combine face, body, appearance and movement in one complete swap.</p><span className="swap-mode-status">IN DEVELOPMENT</span></article>
        </div>
        <p className="portal-muted">No mode currently generates a finished swap. This status is controlled by the backend engine qualification checks, not by a visual demo.</p>
        <label className="portal-consent"><input type="checkbox" disabled={PREVIEW_MODE} checked={identityConsent} onChange={e => setIdentityConsent(e.target.checked)} /> I explicitly authorize preparing my selected photograph as my identity for Photo Swap, Face Swap, Body Swap, Movement Swap and Full Swap. I understand this does not start animation or train a model.</label>
        <div className="portal-section-title"><div><p className="portal-eyebrow">REGISTERED IDENTITIES</p><h3>Your prepared photo identities</h3></div><span>{identities.length} identity(s)</span></div>
        {identities.length === 0 ? <p className="portal-muted">No identities prepared yet. Choose a saved photo below after granting consent.</p> : <div className="portal-gallery">{identities.map(identity => <article className="portal-photo" key={identity.identity_id}><div className="portal-photo-info"><strong>Identity {identity.identity_id.slice(0, 8)}</strong><span>{identity.photo_count} photo(s) · {identity.requested_modes.join(", ")} · {identity.engine_status}</span><button className="portal-delete" disabled={PREVIEW_MODE || busy} onClick={() => deleteIdentity(identity.identity_id)}>Delete identity</button></div></article>)}</div>}
      </section>
      <CallDiagnostics />
      <section className="portal-card">
        <p className="portal-eyebrow">LIVE VIDEO CALLING</p><h2>Private video calls</h2>
         <p className="portal-muted">Invite another verified SPEEDY LIVE customer using their account ID. Calls use WebRTC media transport where configured. AI face and body transformation is not connected to calls yet.</p>
         <form className="portal-upload" onSubmit={sendCallInvitation}>
           <label>Recipient account ID<input value={callTargetId} onChange={e => setCallTargetId(e.target.value)} placeholder="Paste the customer's account ID" required /></label>
           <button className="portal-primary" disabled={busy || !callTargetId.trim()}>Send call invitation</button>
         </form>
         <div className="portal-message" role="status">{callStatus}</div>
         <div className="portal-job-list">{callInvitations.map(invitation => <article className="portal-job" key={invitation.id}>
           <div><strong>{invitation.caller_account_id === account?.id ? "Outgoing invitation" : "Incoming invitation"} · {invitation.status.toUpperCase()}</strong><span>Peer: {invitation.caller_account_id === account?.id ? invitation.callee_account_id : invitation.caller_account_id}</span><small>{new Date(invitation.created_at).toLocaleString()}</small></div>
           <div className="portal-job-actions">
             {invitation.status === "pending" && invitation.callee_account_id === account?.id && <><button className="portal-primary" disabled={busy} onClick={() => acceptCallInvitation(invitation.id)}>Accept</button><button className="portal-delete" disabled={busy} onClick={() => rejectCallInvitation(invitation.id)}>Decline</button></>}
             {invitation.status === "pending" && invitation.caller_account_id === account?.id && <span>Waiting for response</span>}
             {invitation.room_id && invitation.room_status === "active" && <button className="portal-primary" onClick={() => joinCall(invitation)}>Join call</button>}
           </div></article>)}
           {callInvitations.length === 0 && <p className="portal-muted">No call invitations yet.</p>}
         </div>
         <div className="camera-preview-stage"><div><span className="portal-eyebrow">YOU</span><video ref={callLocalVideoRef} autoPlay muted playsInline /></div><div><span className="portal-eyebrow">OTHER PARTICIPANT</span><video ref={callRemoteVideoRef} autoPlay playsInline /></div></div>
         <div className="camera-controls"><button className="portal-delete" type="button" onClick={hangUpCall} disabled={!activeCallId}>End call</button><button className="portal-outline" type="button" onClick={() => void refreshCalls()}>Refresh invitations</button></div>
       </section>
       <section className="portal-card">
         <p className="portal-eyebrow">PROCESSING WORKSPACE</p><h2>Create and track a swap</h2>
        <p className="portal-muted">Requests are accepted only when the backend reports a genuinely installed and qualified model for the selected mode. Until then, nothing is queued or charged.</p>
        <form className="portal-upload" onSubmit={submitProcessingJob}>
          <label>Source photo<select value={selectedSource} onChange={e => setSelectedSource(e.target.value)} required><option value="">Choose a saved photo</option>{assets.filter(a => a.consent_active).map(a => <option key={a.id} value={a.id}>{a.original_filename}</option>)}</select></label>
          <label>Identity photo<select value={selectedIdentity} onChange={e => setSelectedIdentity(e.target.value)} required><option value="">Choose a prepared identity</option>{identities.map(i => <option key={i.identity_id} value={i.identity_id}>Identity {i.identity_id.slice(0,8)} ({i.photo_count} photo(s))</option>)}</select></label>
          <label>Swap mode<select value={selectedMode} onChange={e => setSelectedMode(e.target.value)}>{["photo","face","body","movement","full"].map(m => <option key={m} value={m}>{m[0].toUpperCase()+m.slice(1)}{(engineCapabilities?.supported_modes as string[] | undefined)?.includes(m) ? " · available" : " · not qualified"}</option>)}</select></label>
          <button className="portal-primary" disabled={busy || !selectedSource || !selectedIdentity || !(engineCapabilities?.supported_modes as string[] | undefined)?.includes(selectedMode)}>{busy ? "Please wait…" : "Start swap processing"}</button>
        </form>
        <div className="portal-section-title"><div><p className="portal-eyebrow">RECENT REQUESTS</p><h3>Processing history</h3></div><span>{jobs.length} job(s)</span></div>
        {jobs.length === 0 ? <p className="portal-muted">No processing requests yet.</p> : <div className="portal-job-list">{jobs.map(job => <article className="portal-job" key={job.id}><div><strong>{job.mode.toUpperCase()} · {job.status.toUpperCase()}</strong><span>{job.stage} · {job.progress}% · {new Date(job.created_at).toLocaleString()}</span>{job.error_code && <small>{job.error_code.replace(/_/g," ")}</small>}</div><div className="portal-job-actions">{job.status === "completed" && <button className="portal-primary" onClick={() => downloadProcessingResult(job)}>Download result</button>}{["queued","processing"].includes(job.status) && <button className="portal-delete" disabled={busy} onClick={() => cancelProcessingJob(job.id)}>Cancel</button>}</div></article>)}</div>}
      </section>
      <section className="portal-card"><div className="portal-section-title"><div><p className="portal-eyebrow">YOUR LIBRARY</p><h2>Saved photos</h2></div><span>{assets.length} photo(s)</span></div>
        {assets.length === 0 ? <p className="portal-muted">No photos uploaded yet.</p> : <div className="portal-gallery">{assets.map(asset => <article className="portal-photo" key={asset.id}>{imageUrls[asset.id] ? <img src={imageUrls[asset.id]} alt="Your private upload" /> : <div className="portal-photo-placeholder">Private photo</div>}<div className="portal-photo-info"><strong>{asset.original_filename}</strong><span>{Math.ceil(asset.byte_size / 1024)} KB · {asset.consent_active ? "Consent active" : "Consent withdrawn"}</span><button className="portal-primary" disabled={PREVIEW_MODE || busy || !identityConsent || !asset.consent_active} onClick={() => prepareIdentity(asset)}>Prepare swap identity</button><button className="portal-delete" disabled={PREVIEW_MODE || busy} onClick={() => deletePhoto(asset.id)}>Delete photo</button></div></article>)}</div>}
      </section>
      <p className="portal-footnote">{PREVIEW_MODE ? "PUBLIC STAGING PREVIEW · SAMPLE CONTENT ONLY · CUSTOMER AUTHENTICATION NOT YET CONNECTED" : "STAGING SERVICE · Photo animation, live calling and recording are not yet available."}</p>
    </main>;
  }

  return <main className="customer-auth-shell">
    <section className="customer-auth-card">
      <div className="portal-brand"><span>S</span><div>SPEEDY LIVE<small>CUSTOMER SPACE</small></div></div>
      <p className="portal-eyebrow">YOUR PRIVATE WORKSPACE</p>
      <h1>{mode === "login" ? "Sign in to your account" : mode === "register" ? "Create your account" : "Verify your email"}</h1>
      <p className="portal-muted">{mode === "verify" ? "Paste the verification token sent to your email address." : "Your customer account is separate from the administrator dashboard."}</p>
      {message && <div className="portal-message">{message}</div>}
      {error && <div className="portal-error">{error}</div>}
      <form className="portal-auth-form" onSubmit={submit}>
        {mode !== "verify" ? <>
          <label>Email address<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
          <label>Password<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "register" ? 12 : 1} value={password} onChange={e => setPassword(e.target.value)} required /></label>
        </> : <>
          <label>Email address<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
          <label>Password (for resend requests)<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
          <label>Verification token<input value={verificationToken} onChange={e => setVerificationToken(e.target.value)} required /></label>
        </>}
        <button className="portal-primary" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : mode === "register" ? "Create account" : "Verify email"}</button>
      </form>
      {mode === "verify" && <button className="portal-resend" disabled={busy} onClick={resendVerification}>Resend verification email</button>}
      <div className="portal-auth-switch">{mode === "login" ? <><button onClick={() => { setMode("register"); setError(""); setMessage(""); }}>Create an account</button><button onClick={() => { setMode("verify"); setError(""); setMessage(""); }}>I need to verify my email</button></> : <button onClick={() => { setMode("login"); setError(""); setMessage(""); }}>Back to sign in</button>}</div>
      {!API_BASE && <div className="portal-config-warning">The staging API address has not been configured. Account actions will become available after the backend staging service is hosted and connected.</div>}
      <p className="portal-footnote">CUSTOMER INTERFACE · ADMIN ACCESS IS SEPARATE</p>
    </section>
  </main>;
}
