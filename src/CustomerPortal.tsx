import { FormEvent, useEffect, useRef, useState } from "react";
import "./customer-portal.css";

type Account = { id: string; email: string; role: "customer"; is_verified: boolean };
type Media = { id: string; original_filename: string; mime_type: string; byte_size: number; created_at: string; consent_active: boolean };
type Identity = { identity_id: string; created_at: string; photo_count: number; requested_modes: string[]; engine_status: string };
type AuthMode = "login" | "register" | "verify";
type CallInvitation = {
  id: string;
  caller_account_id: string;
  callee_account_id: string;
  status: "pending" | "accepted" | "rejected" | "cancelled" | "expired";
  created_at: string;
  expires_at: string;
  room_id?: string | null;
  room_expires_at?: string | null;
};

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "https://speedy-live-api-staging-v2.jkhygccjii.workers.dev").replace(/\/$/, "");

// Public staging preview: uses a local demo identity only. No customer API or private data is accessed.
const PREVIEW_MODE = true;
const CALLING_ENABLED = import.meta.env.VITE_LIVE_CALLING_ENABLED === "true";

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
  const [account, setAccount] = useState<Account | null>(PREVIEW_MODE ? { id: "staging-preview", email: "Preview workspace (sample only)", role: "customer", is_verified: true } : null);
  const [assets, setAssets] = useState<Media[]>([]);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState("");
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState("");
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [engineCapabilities, setEngineCapabilities] = useState<Record<string, unknown> | null>(null);
  const [identityConsent, setIdentityConsent] = useState(false);
  const [callTargetId, setCallTargetId] = useState("");
  const [callInvitations, setCallInvitations] = useState<CallInvitation[]>([]);
  const [callBusy, setCallBusy] = useState(false);
  const [callMessage, setCallMessage] = useState("");
  const [callError, setCallError] = useState("");

  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
  }

  function selectLocalPhoto(selected: File | null) {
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

  useEffect(() => {
    if (!token || PREVIEW_MODE || !CALLING_ENABLED) {
      setCallInvitations([]);
      return;
    }
    let active = true;
    const loadInvitations = async () => {
      try {
        const result = await api("/calls/invitations", {}, token);
        if (active) setCallInvitations((result.items ?? []) as CallInvitation[]);
      } catch (err) {
        if (active) setCallError(err instanceof Error ? err.message : "Unable to refresh call invitations.");
      }
    };
    void loadInvitations();
    const timer = window.setInterval(() => { void loadInvitations(); }, 6000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token]);

  async function copyCustomerAccountId() {
    try {
      await navigator.clipboard.writeText(account?.id ?? "");
      setCallMessage("Your customer account ID has been copied. Share it only with people you want to receive call invitations from.");
    } catch {
      setCallError("Clipboard access is unavailable. You can copy your account ID from the account details shown below.");
    }
  }

  async function sendCallInvitation(event: FormEvent) {
    event.preventDefault();
    if (!CALLING_ENABLED || PREVIEW_MODE || !callTargetId.trim()) return;
    setCallBusy(true); setCallError(""); setCallMessage("");
    try {
      const result = await api("/calls/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callee_account_id: callTargetId.trim() }),
      }, token);
      setCallTargetId("");
      setCallMessage(`Call invitation sent. Invitation ID: ${result.invitation.id}`);
      const refreshed = await api("/calls/invitations", {}, token);
      setCallInvitations((refreshed.items ?? []) as CallInvitation[]);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : "Unable to send call invitation.");
    } finally { setCallBusy(false); }
  }

  async function answerCallInvitation(invitationId: string, answer: "accept" | "reject") {
    setCallBusy(true); setCallError(""); setCallMessage("");
    try {
      const result = await api(`/calls/invitations/${invitationId}/${answer}`, { method: "POST" }, token);
      if (answer === "accept") {
        setCallMessage(`Invitation accepted. Signaling room: ${result.room_id}. Video and audio media are not enabled yet.`);
      } else {
        setCallMessage("Call invitation declined.");
      }
      const refreshed = await api("/calls/invitations", {}, token);
      setCallInvitations((refreshed.items ?? []) as CallInvitation[]);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : "Unable to respond to the call invitation.");
    } finally { setCallBusy(false); }
  }

  async function cancelCallInvitation(invitationId: string) {
    setCallBusy(true); setCallError(""); setCallMessage("");
    try {
      await api(`/calls/invitations/${invitationId}`, { method: "DELETE" }, token);
      setCallMessage("Call invitation cancelled.");
      const refreshed = await api("/calls/invitations", {}, token);
      setCallInvitations((refreshed.items ?? []) as CallInvitation[]);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : "Unable to cancel the call invitation.");
    } finally { setCallBusy(false); }
  }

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
      setMessage("Your photo has been stored privately in the staging service.");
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
    setToken(""); setAccount(null); setAssets([]); setIdentities([]); setImageUrls({});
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
      <section className="portal-card call-invitations-card">
        <p className="portal-eyebrow">LIVE CALLING</p>
        <h2>Call invitations</h2>
        <p className="portal-muted">Invite another verified SPEEDY LIVE customer. Accepted invitations create a secure signaling room. Camera, microphone, ICE/TURN media connection and recording are still being completed.</p>
        {PREVIEW_MODE || !CALLING_ENABLED ? (
          <div className="call-disabled-state">
            <strong>{PREVIEW_MODE ? "Preview mode — calling controls are disabled." : "Calling controls are not enabled yet."}</strong>
            <span>{PREVIEW_MODE ? "This public sample workspace cannot create real customer invitations." : "The backend call workflow must be deployed and the VITE_LIVE_CALLING_ENABLED feature flag enabled before customer invitations can be used."}</span>
          </div>
        ) : <>
          <div className="call-account-id">
            <span>Your customer account ID</span>
            <code>{account.id}</code>
            <button type="button" className="portal-outline" onClick={copyCustomerAccountId}>Copy my ID</button>
          </div>
          <form className="call-invite-form" onSubmit={sendCallInvitation}>
            <label htmlFor="call-target-id">Recipient customer account ID</label>
            <input id="call-target-id" value={callTargetId} onChange={event => setCallTargetId(event.target.value)} placeholder="Paste the other customer's account ID" maxLength={80} required />
            <button className="portal-primary" disabled={callBusy || !callTargetId.trim()}>{callBusy ? "Please wait…" : "Send call invitation"}</button>
          </form>
          {callMessage && <div className="portal-message" role="status">{callMessage}</div>}
          {callError && <div className="portal-error" role="alert">{callError}</div>}
          <div className="call-invitation-list">
            <div className="portal-section-title"><div><p className="portal-eyebrow">CALL ACTIVITY</p><h3>Your invitations</h3></div><span>{callInvitations.length} record(s) · refreshes every 6 seconds</span></div>
            {callInvitations.length === 0 ? <p className="portal-muted">No call invitations yet.</p> : callInvitations.map(invitation => {
              const incoming = invitation.callee_account_id === account?.id;
              const otherAccount = incoming ? invitation.caller_account_id : invitation.callee_account_id;
              return <article className="call-invitation-row" key={invitation.id}>
                <div className="call-invitation-info">
                  <strong>{incoming ? "Incoming call invitation" : "Outgoing call invitation"}</strong>
                  <span>Customer: {otherAccount}</span>
                  <span>Status: {invitation.status.toUpperCase()} · Expires: {new Date(invitation.expires_at).toLocaleTimeString()}</span>
                  {invitation.room_id && <span>Signaling room: {invitation.room_id}</span>}
                </div>
                <div className="call-invitation-actions">
                  {invitation.status === "pending" && incoming && <>
                    <button className="portal-primary" disabled={callBusy} onClick={() => answerCallInvitation(invitation.id, "accept")}>Accept</button>
                    <button className="portal-delete" disabled={callBusy} onClick={() => answerCallInvitation(invitation.id, "reject")}>Decline</button>
                  </>}
                  {invitation.status === "pending" && !incoming && <button className="portal-delete" disabled={callBusy} onClick={() => cancelCallInvitation(invitation.id)}>Cancel invitation</button>}
                  {invitation.status === "accepted" && <span className="call-room-status">Room created · media not ready</span>}
                </div>
              </article>;
            })}
          </div>
        </>}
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
