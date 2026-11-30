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
  room_status?: "active" | "ended" | "expired" | null;
};
type CallHistoryItem = {
  room_id: string;
  status: "active" | "ended" | "expired";
  created_at: string;
  started_at?: string | null;
  ended_at?: string | null;
  expires_at: string;
  peer_account_id: string;
  recording_consent_count: number;
};
type ActiveCall = { invitationId: string; roomId: string; peerAccountId: string; isCaller: boolean };
type ProcessingJob = { id: string; source_media_id: string; identity_id: string; mode: "photo" | "face" | "body" | "movement" | "full"; status: "queued" | "processing" | "completed" | "failed" | "cancelled"; progress: number; stage: string; error_code?: string | null; created_at: string; updated_at: string };

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "https://speedy-live-api-staging-v2.jkhygccjii.workers.dev").replace(/\/$/, "");

// Public staging preview: uses a local demo identity only. No customer API or private data is accessed.
// Preview remains enabled unless the staging build explicitly opts into the authenticated API.
// This prevents a missing Pages environment variable from exposing customer actions.
const PREVIEW_MODE = import.meta.env.VITE_PREVIEW_MODE !== "false";
// Calling stays fail-closed until the API, owned TURN relay and cross-network tests are ready.
const CALLING_ENABLED = !PREVIEW_MODE && import.meta.env.VITE_LIVE_CALLING_ENABLED === "true";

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
  const [processingJobs, setProcessingJobs] = useState<ProcessingJob[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [selectedIdentityId, setSelectedIdentityId] = useState("");
  const [selectedSwapMode, setSelectedSwapMode] = useState<ProcessingJob["mode"]>("photo");
  const [processingBusy, setProcessingBusy] = useState(false);
  const [processingMessage, setProcessingMessage] = useState("");
  const [processingError, setProcessingError] = useState("");
  const [identityConsent, setIdentityConsent] = useState(false);
  const [callTargetId, setCallTargetId] = useState("");
  const [callInvitations, setCallInvitations] = useState<CallInvitation[]>([]);
  const [callHistory, setCallHistory] = useState<CallHistoryItem[]>([]);
  const [recordingConsent, setRecordingConsent] = useState<Record<string, boolean>>({});
  const [bothRecordingConsented, setBothRecordingConsented] = useState(false);
  const [localRecordingActive, setLocalRecordingActive] = useState(false);
  const [localRecordingUrl, setLocalRecordingUrl] = useState("");
  const [localRecordingError, setLocalRecordingError] = useState("");
  const [callBusy, setCallBusy] = useState(false);
  const [callMessage, setCallMessage] = useState("");
  const [callError, setCallError] = useState("");
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [callStatus, setCallStatus] = useState("");
  const [localCallStream, setLocalCallStream] = useState<MediaStream | null>(null);
  const [remoteCallStream, setRemoteCallStream] = useState<MediaStream | null>(null);
  const callSocketRef = useRef<WebSocket | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localCallStreamRef = useRef<MediaStream | null>(null);
  const activeCallRef = useRef<ActiveCall | null>(null);
  const localCallVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteCallVideoRef = useRef<HTMLVideoElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingFrameRef = useRef<number | null>(null);
  const recordingCleanupRef = useRef<(() => void) | null>(null);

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
    let inFlight = false;
    const refreshCapabilities = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`${API_BASE}/engine/capabilities`, {
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error(`Capability check failed (${response.status})`);
        const data = await response.json();
        if (active && data && typeof data === "object") setEngineCapabilities(data);
      } catch {
        if (active) setEngineCapabilities(null);
      } finally {
        inFlight = false;
      }
    };
    void refreshCapabilities();
    const timer = window.setInterval(() => { void refreshCapabilities(); }, 15000);
    return () => { active = false; window.clearInterval(timer); };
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
        await refreshProcessingJobs(accessToken);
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

  async function refreshProcessingJobs(accessToken = token) {
    try {
      const result = await api("/processing/jobs", {}, accessToken);
      setProcessingJobs((result.items ?? []) as ProcessingJob[]);
      setProcessingError("");
    } catch (err) {
      // Processing history is an optional dashboard panel; its failure must not
      // undo a successful customer login or hide the rest of the workspace.
      setProcessingError(err instanceof Error ? err.message : "Processing history is temporarily unavailable.");
    }
  }

  async function submitProcessingJob(event: FormEvent) {
    event.preventDefault();
    if (!selectedSourceId || !selectedIdentityId) return;
    setProcessingBusy(true); setProcessingError(""); setProcessingMessage("");
    try {
      const result = await api("/processing/jobs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media_id: selectedSourceId, identity_id: selectedIdentityId, mode: selectedSwapMode }),
      }, token);
      setProcessingMessage(result.message ?? "Processing request accepted.");
      await refreshProcessingJobs();
    } catch (err) {
      setProcessingError(err instanceof Error ? err.message : "Unable to submit processing request.");
    } finally { setProcessingBusy(false); }
  }

  async function cancelProcessingJob(jobId: string) {
    setProcessingBusy(true); setProcessingError(""); setProcessingMessage("");
    try {
      const result = await api(`/processing/jobs/${jobId}`, { method: "DELETE" }, token);
      setProcessingMessage(result.message ?? "Cancellation requested.");
      await refreshProcessingJobs();
    } catch (err) {
      setProcessingError(err instanceof Error ? err.message : "Unable to cancel processing.");
    } finally { setProcessingBusy(false); }
  }

  async function downloadProcessingResult(jobId: string) {
    setProcessingError("");
    try {
      const response = await fetch(`${API_BASE}/processing/jobs/${jobId}/result`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail ?? `Result download failed (${response.status})`);
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `speedy-live-${jobId.slice(0, 8)}.png`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setProcessingMessage("Your private result download has started.");
    } catch (err) {
      setProcessingError(err instanceof Error ? err.message : "Unable to download processing result.");
    }
  }

  useEffect(() => {
    if (!token || PREVIEW_MODE) return;
    let active = true;
    const poll = async () => {
      try {
        const result = await api("/processing/jobs", {}, token);
        if (active) setProcessingJobs((result.items ?? []) as ProcessingJob[]);
      } catch { /* preserve last known state during temporary API outages */ }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token]);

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
    if (localCallVideoRef.current) localCallVideoRef.current.srcObject = localCallStream;
  }, [localCallStream]);

  useEffect(() => {
    if (remoteCallVideoRef.current) remoteCallVideoRef.current.srcObject = remoteCallStream;
  }, [remoteCallStream]);

  useEffect(() => () => {
    if (localRecordingUrl) URL.revokeObjectURL(localRecordingUrl);
  }, [localRecordingUrl]);

  useEffect(() => () => {
    callSocketRef.current?.close();
    peerConnectionRef.current?.close();
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    else recordingCleanupRef.current?.();
    localCallStreamRef.current?.getTracks().forEach(track => track.stop());
  }, []);

  useEffect(() => {
    if (!token || PREVIEW_MODE || !CALLING_ENABLED) {
      setCallInvitations([]);
      setCallHistory([]);
      return;
    }
    let active = true;
    const loadInvitations = async () => {
      try {
        const [result, history] = await Promise.all([
          api("/calls/invitations", {}, token),
          api("/calls/history", {}, token),
        ]);
        if (active) {
          setCallInvitations((result.items ?? []) as CallInvitation[]);
          setCallHistory((history.items ?? []) as CallHistoryItem[]);
        }
      } catch (err) {
        if (active) setCallError(err instanceof Error ? err.message : "Unable to refresh call invitations.");
      }
    };
    void loadInvitations();
    const timer = window.setInterval(() => { void loadInvitations(); }, 6000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token]);

  useEffect(() => {
    if (!activeCall || !token || PREVIEW_MODE || !CALLING_ENABLED) {
      setBothRecordingConsented(false);
      return;
    }
    let active = true;
    const refreshConsent = async () => {
      try {
        const state = await api(
          `/calls/rooms/${activeCall.roomId}/recording-consent`,
          {},
          token,
        );
        if (!active) return;
        const both = state.both_participants_consented === true;
        setBothRecordingConsented(both);
        const own = state.participants?.[account?.id ?? ""];
        if (typeof own === "boolean") {
          setRecordingConsent(current => ({ ...current, [activeCall.roomId]: own }));
        }
        if (!both && recorderRef.current?.state === "recording") {
          recorderRef.current.stop();
          setLocalRecordingError("Recording stopped because a participant's consent is no longer active.");
        }
      } catch {
        if (active && recorderRef.current?.state === "recording") {
          recorderRef.current.stop();
          setLocalRecordingError("Recording stopped because consent status could not be verified.");
        }
      }
    };
    void refreshConsent();
    const timer = window.setInterval(() => { void refreshConsent(); }, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [activeCall?.roomId, token]);

  function finishCall(sendHangup: boolean, status = "Call ended.") {
    const call = activeCallRef.current;
    const socket = callSocketRef.current;
    if (sendHangup && call && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "hangup", to: call.peerAccountId, payload: {} }));
    }
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    callSocketRef.current = null;
    peerConnectionRef.current?.close();
    peerConnectionRef.current = null;
    localCallStreamRef.current?.getTracks().forEach(track => track.stop());
    localCallStreamRef.current = null;
    socket?.close();
    activeCallRef.current = null;
    setActiveCall(null);
    setLocalCallStream(null);
    setRemoteCallStream(null);
    setCallStatus(status);
    void Promise.all([
      api("/calls/invitations", {}, token),
      api("/calls/history", {}, token),
    ]).then(([result, history]) => {
      setCallInvitations((result.items ?? []) as CallInvitation[]);
      setCallHistory((history.items ?? []) as CallHistoryItem[]);
    }).catch(() => undefined);
  }

  async function joinCall(invitation: CallInvitation) {
    if (!CALLING_ENABLED || PREVIEW_MODE || !token || !invitation.room_id || activeCallRef.current) return;
    const isCaller = invitation.caller_account_id === account?.id;
    const peerAccountId = isCaller ? invitation.callee_account_id : invitation.caller_account_id;
    const active: ActiveCall = {
      invitationId: invitation.id,
      roomId: invitation.room_id,
      peerAccountId,
      isCaller,
    };
    setCallBusy(true); setCallError(""); setCallMessage(""); setCallStatus("Requesting camera and microphone permission…");
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera and microphone access requires HTTPS and a supported browser.");
      }
      if (cameraStream) stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      localCallStreamRef.current = stream;
      setLocalCallStream(stream);
      activeCallRef.current = active;
      setActiveCall(active);
      try {
        const consentState = await api(`/calls/rooms/${invitation.room_id}/recording-consent`, {}, token);
        const ownConsent = consentState.participants?.[account?.id ?? ""];
        if (typeof ownConsent === "boolean") {
          setRecordingConsent(current => ({ ...current, [invitation.room_id!]: ownConsent }));
        }
      } catch {
        setRecordingConsent(current => ({ ...current, [invitation.room_id!]: false }));
      }

      const iceConfig = await api("/calls/ice-config", {}, token);
      const iceServers = Array.isArray(iceConfig.ice_servers) ? iceConfig.ice_servers as RTCIceServer[] : [];
      const peer = new RTCPeerConnection({ iceServers });
      peerConnectionRef.current = peer;
      stream.getTracks().forEach(track => peer.addTrack(track, stream));
      peer.ontrack = event => {
        if (event.streams[0]) setRemoteCallStream(event.streams[0]);
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "connected") setCallStatus("Media transport connected. Checking network route…");
        else if (peer.connectionState === "failed") {
          setCallStatus("Media connection failed. This network may require a TURN relay.");
        } else if (peer.connectionState === "disconnected") {
          setCallStatus("Media connection interrupted. Waiting for the network…");
        } else if (peer.connectionState === "connecting") {
          setCallStatus("Negotiating audio and video…");
        }
      };
      peer.oniceconnectionstatechange = async () => {
        if (peer.iceConnectionState === "failed") {
          setCallStatus("ICE connectivity failed. Check TURN relay and network firewall settings.");
          return;
        }
        if (peer.iceConnectionState === "disconnected") {
          setCallStatus("Network route interrupted. Attempting to recover…");
          return;
        }
        if (peer.iceConnectionState !== "connected" && peer.iceConnectionState !== "completed") return;
        try {
          const stats = await peer.getStats();
          let selectedPair: any = null;
          stats.forEach((stat: any) => {
            if (stat.type === "transport" && stat.selectedCandidatePairId) {
              selectedPair = stats.get(stat.selectedCandidatePairId) ?? selectedPair;
            } else if (stat.type === "candidate-pair" && stat.state === "succeeded" && stat.nominated) {
              selectedPair = stat;
            }
          });
          if (selectedPair) {
            const local = stats.get(selectedPair.localCandidateId) as any;
            const remote = stats.get(selectedPair.remoteCandidateId) as any;
            const route = [local?.candidateType, remote?.candidateType].filter(Boolean).join(" ↔ ");
            setCallStatus(route
              ? `Audio/video connected · ICE route: ${route}`
              : "Audio/video connected. Network route selected.");
          } else {
            setCallStatus("Audio/video connected. Network route selected.");
          }
        } catch {
          setCallStatus("Audio/video connected.");
        }
      };

      const ticketData = await api(`/calls/rooms/${invitation.room_id}/ticket`, {}, token);
      const socketUrl = new URL(ticketData.websocket_path, API_BASE);
      socketUrl.protocol = socketUrl.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(socketUrl.toString());
      callSocketRef.current = socket;
      let signalingReady = false;
      const pendingLocalCandidates: RTCIceCandidateInit[] = [];
      const pendingRemoteCandidates: RTCIceCandidateInit[] = [];
      const sendSignal = (type: "offer" | "answer" | "ice" | "hangup", payload: Record<string, unknown>) => {
        const message = { type, to: peerAccountId, payload };
        if (!signalingReady || socket.readyState !== WebSocket.OPEN) {
          if (type === "ice" && payload.candidate) pendingLocalCandidates.push(payload.candidate as RTCIceCandidateInit);
          return;
        }
        socket.send(JSON.stringify(message));
      };
      const flushRemoteCandidates = async () => {
        while (pendingRemoteCandidates.length && peer.remoteDescription) {
          const candidate = pendingRemoteCandidates.shift();
          if (candidate) await peer.addIceCandidate(new RTCIceCandidate(candidate));
        }
      };
      peer.onicecandidate = event => {
        if (event.candidate) sendSignal("ice", { candidate: event.candidate.toJSON() });
      };

      socket.onopen = () => {
        socket.send(JSON.stringify(ticketData.auth_message));
      };
      socket.onmessage = async event => {
        try {
          const signal = JSON.parse(String(event.data));
          if (signal.type === "auth_required") return;
          if (signal.type === "error") {
            setCallError(signal.code === "peer_offline_queue_full"
              ? "The other participant has not joined and the signaling queue is full. Ask them to join, then retry."
              : "The signaling service reported a call error.");
            return;
          }
          if (signal.type === "ready") {
            signalingReady = true;
            setCallStatus("Secure signaling connected. Negotiating media…");
            if (isCaller) {
              const offer = await peer.createOffer();
              await peer.setLocalDescription(offer);
              sendSignal("offer", { sdp: peer.localDescription });
            }
            while (pendingLocalCandidates.length) {
              const candidate = pendingLocalCandidates.shift();
              if (candidate) socket.send(JSON.stringify({ type: "ice", to: peerAccountId, payload: { candidate } }));
            }
            return;
          }
          if (signal.type === "offer" && signal.from === peerAccountId) {
            await peer.setRemoteDescription(new RTCSessionDescription(signal.payload.sdp));
            await flushRemoteCandidates();
            const answer = await peer.createAnswer();
            await peer.setLocalDescription(answer);
            sendSignal("answer", { sdp: peer.localDescription });
            return;
          }
          if (signal.type === "answer" && signal.from === peerAccountId) {
            await peer.setRemoteDescription(new RTCSessionDescription(signal.payload.sdp));
            await flushRemoteCandidates();
            return;
          }
          if (signal.type === "ice" && signal.from === peerAccountId) {
            const candidate = signal.payload?.candidate as RTCIceCandidateInit | undefined;
            if (candidate) {
              if (peer.remoteDescription) await peer.addIceCandidate(new RTCIceCandidate(candidate));
              else pendingRemoteCandidates.push(candidate);
            }
            return;
          }
          if (signal.type === "hangup") finishCall(false, "The other customer ended the call.");
        } catch (err) {
          setCallError(err instanceof Error ? err.message : "Unable to process the live call signal.");
          finishCall(false, "Call closed because signaling failed.");
        }
      };
      socket.onerror = () => setCallError("The secure call signaling connection encountered an error.");
      socket.onclose = () => {
        if (callSocketRef.current === socket) finishCall(false, "Call signaling disconnected.");
      };
      setCallStatus(iceConfig.turn_configured
        ? "Opening secure call connection with TURN relay…"
        : iceConfig.stun_configured
          ? "Opening secure call connection with STUN. Some networks may still require TURN."
          : "No STUN/TURN servers are configured; attempting a direct connection on compatible networks.");
    } catch (err) {
      finishCall(false, "Call could not be started.");
      setCallError(err instanceof Error ? err.message : "Unable to start the live call.");
    } finally { setCallBusy(false); }
  }

  function startLocalCallRecording() {
    if (!activeCall || !bothRecordingConsented || !localCallStream || !remoteCallStream) {
      setLocalRecordingError("Both participants must consent and both video streams must be connected.");
      return;
    }
    if (!("MediaRecorder" in window) || !HTMLCanvasElement.prototype.captureStream) {
      setLocalRecordingError("This browser does not support local call recording.");
      return;
    }
    try {
      setLocalRecordingError("");
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Unable to create the recording canvas.");
      const draw = () => {
        context.fillStyle = "#07131d";
        context.fillRect(0, 0, canvas.width, canvas.height);
        const left = localCallVideoRef.current;
        const right = remoteCallVideoRef.current;
        if (left && left.readyState >= 2) context.drawImage(left, 0, 0, 640, 720);
        if (right && right.readyState >= 2) context.drawImage(right, 640, 0, 640, 720);
        recordingFrameRef.current = requestAnimationFrame(draw);
      };
      draw();

      const audioContext = new AudioContext();
      const audioDestination = audioContext.createMediaStreamDestination();
      if (localCallStream.getAudioTracks().length) {
        audioContext.createMediaStreamSource(localCallStream).connect(audioDestination);
      }
      if (remoteCallStream.getAudioTracks().length) {
        audioContext.createMediaStreamSource(remoteCallStream).connect(audioDestination);
      }
      const videoStream = canvas.captureStream(24);
      const recordingStream = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...audioDestination.stream.getAudioTracks(),
      ]);
      const mimeType = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ].find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error("This browser has no supported WebM recording format.");
      const recorder = new MediaRecorder(recordingStream, { mimeType });
      recordingChunksRef.current = [];
      recorder.ondataavailable = event => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || "video/webm" });
        if (blob.size > 0) {
          setLocalRecordingUrl(current => {
            if (current) URL.revokeObjectURL(current);
            return URL.createObjectURL(blob);
          });
        }
        setLocalRecordingActive(false);
        recordingCleanupRef.current?.();
        recordingCleanupRef.current = null;
        recorderRef.current = null;
      };
      recordingCleanupRef.current = () => {
        if (recordingFrameRef.current !== null) cancelAnimationFrame(recordingFrameRef.current);
        recordingFrameRef.current = null;
        recordingStream.getTracks().forEach(track => track.stop());
        void audioContext.close().catch(() => undefined);
      };
      recorderRef.current = recorder;
      recorder.start(1000);
      setLocalRecordingActive(true);
      setCallMessage("Local recording started. It will be saved only on this device.");
    } catch (err) {
      recordingCleanupRef.current?.();
      recordingCleanupRef.current = null;
      setLocalRecordingError(err instanceof Error ? err.message : "Unable to start local recording.");
    }
  }

  function stopLocalCallRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  async function saveRecordingConsent(consented: boolean) {
    if (!activeCall || !token) return;
    setCallBusy(true); setCallError(""); setCallMessage("");
    try {
      await api(`/calls/rooms/${activeCall.roomId}/recording-consent`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consented }),
      }, token);
      setRecordingConsent(current => ({ ...current, [activeCall.roomId]: consented }));
      setCallMessage(consented
        ? "Your consent preference is saved. Recording is not currently available."
        : "Your preference not to be recorded is saved. Recording is not currently available.");
    } catch (err) {
      setCallError(err instanceof Error ? err.message : "Unable to save recording preference.");
    } finally { setCallBusy(false); }
  }

  function hangUpCall() {
    finishCall(true, "You ended the call.");
  }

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
        setCallMessage(`Invitation accepted. Signaling room: ${result.room_id}. Join when ready; some networks may require STUN/TURN. Recording is not available.`);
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

  function modeQualification(modeName: ProcessingJob["mode"]): string {
    if (!engineCapabilities) return "STATUS UNAVAILABLE";
    const supported = engineCapabilities.supported_modes;
    return Array.isArray(supported) && supported.includes(modeName) && engineCapabilities.qualified === true
      ? "QUALIFIED"
      : "IN DEVELOPMENT";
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
        <p className="portal-muted">Invite another verified SPEEDY LIVE customer, then join an accepted room using peer-to-peer WebRTC. No TURN relay or recording service is configured yet, so some networks may not establish a media connection.</p>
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
          <div className="portal-config-warning">ICE server settings are supplied by the authenticated API. An owned TURN relay must be configured for reliable calls across mobile and office networks; long-lived TURN credentials are never placed in frontend build variables.</div>
          {activeCall && <div className="active-call-panel">
            <div className="portal-section-title"><div><p className="portal-eyebrow">LIVE SESSION</p><h3>Call in progress</h3></div><span>{callStatus}</span></div>
            <div className="active-call-videos">
              <div><video ref={localCallVideoRef} autoPlay muted playsInline /><span>You</span></div>
              <div><video ref={remoteCallVideoRef} autoPlay playsInline /><span>Other participant</span></div>
            </div>
            <div className="call-session-footer">
              <span>Room {activeCall.roomId.slice(0, 10)}… · {callStatus || "Connecting…"}</span>
              <button type="button" className="portal-delete" onClick={hangUpCall}>Hang up</button>
            </div>
            <div className="call-recording-consent">
              <strong>Recording consent preference</strong>
              <span>Both participants must consent before local recording is enabled. Local recordings are downloaded on this device only; they are not uploaded to SPEEDY LIVE.</span>
              <small>{bothRecordingConsented ? "Both participants have consented." : "Waiting for both participants to consent."}</small>
              <div className="call-invitation-actions">
                {!localRecordingActive
                  ? <button type="button" className="portal-primary" disabled={!bothRecordingConsented || !remoteCallStream || !localCallStream} onClick={startLocalCallRecording}>Start local recording</button>
                  : <button type="button" className="portal-delete" onClick={stopLocalCallRecording}>Stop recording</button>}
                {localRecordingUrl && <a className="portal-outline" href={localRecordingUrl} download={`speedy-live-call-${activeCall.roomId.slice(0, 8)}.webm`}>Download recording</a>}
              </div>
              {localRecordingError && <div className="portal-error" role="alert">{localRecordingError}</div>}
              <div className="call-invitation-actions">
                <button type="button" className="portal-primary" disabled={callBusy || recordingConsent[activeCall.roomId] === true} onClick={() => saveRecordingConsent(true)}>I consent to future recording</button>
                <button type="button" className="portal-outline" disabled={callBusy || recordingConsent[activeCall.roomId] === false} onClick={() => saveRecordingConsent(false)}>I do not consent</button>
              </div>
              <small>Your saved preference: {recordingConsent[activeCall.roomId] === true ? "Consent given" : recordingConsent[activeCall.roomId] === false ? "Consent declined" : "Not set"}</small>
            </div>
          </div>}
          {localRecordingUrl && !activeCall && <div className="portal-message" role="status">
            Your local call recording is ready. <a href={localRecordingUrl} download="speedy-live-call-recording.webm">Download recording</a>
          </div>}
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
                  {invitation.status === "accepted" && invitation.room_status === "active" && invitation.room_id && <>
                    {activeCall?.invitationId === invitation.id
                      ? <span className="call-room-status">Call open</span>
                      : <button className="portal-primary" disabled={callBusy || !!activeCall} onClick={() => joinCall(invitation)}>Join call</button>}
                  </>}
                  {invitation.status === "accepted" && invitation.room_status !== "active" && <span className="call-room-status">Call room {invitation.room_status ?? "unavailable"}</span>}
                </div>
              </article>;
            })}
          </div>
          <div className="call-invitation-list">
            <div className="portal-section-title"><div><p className="portal-eyebrow">CALL HISTORY</p><h3>Previous calls</h3></div><span>{callHistory.length} call(s)</span></div>
            {callHistory.length === 0 ? <p className="portal-muted">Completed and active calls will appear here.</p> : callHistory.map(item => (
              <article className="call-invitation-row" key={item.room_id}>
                <div className="call-invitation-info">
                  <strong>{item.status === "active" ? "Active call room" : item.status === "ended" ? "Completed call" : "Expired call"}</strong>
                  <span>Other participant: {item.peer_account_id}</span>
                  <span>Started: {item.started_at ? new Date(item.started_at).toLocaleString() : new Date(item.created_at).toLocaleString()}</span>
                  <span>{item.ended_at ? `Ended: ${new Date(item.ended_at).toLocaleString()}` : item.status === "active" ? "Still active" : "End time not recorded"}</span>
                  <span>Local recording consent: {item.recording_consent_count}/2 · Files stay on participants’ devices</span>
                </div>
                <span className="call-room-status">{item.status.toUpperCase()}</span>
              </article>
            ))}
          </div>
        </>}
      </section>
      <section className="portal-card">
        <p className="portal-eyebrow">YOUR SWAP STUDIO</p>
        <h2>Choose a swapping mode</h2>
        <p className="portal-muted">All five modes belong here in Customer Space. They are shown separately so you can see what each mode is designed to do. Processing stays locked until its real inference model passes testing.</p>
        <div className="portal-message" role="status">{engineCapabilities ? `Engine status: ${String(engineCapabilities.status ?? "unknown")} · Available: ${String(engineCapabilities.available ?? false)} · Qualified: ${String(engineCapabilities.qualified ?? false)}` : "Engine capability status is currently unavailable."}</div>
        <div className="swap-mode-grid">
          <article className="swap-mode-card"><span className="swap-mode-icon">▧</span><h3>Photo Swap</h3><p>Animate a selected still photo with supported source motion.</p><span className="swap-mode-status">{modeQualification("photo")}</span></article>
          <article className="swap-mode-card"><span className="swap-mode-icon">◉</span><h3>Face Swap</h3><p>Transfer a consented face identity while preserving natural expressions.</p><span className="swap-mode-status">{modeQualification("face")}</span></article>
          <article className="swap-mode-card"><span className="swap-mode-icon">▣</span><h3>Body Swap</h3><p>Transfer full-body appearance and proportions with realistic motion.</p><span className="swap-mode-status">{modeQualification("body")}</span></article>
          <article className="swap-mode-card"><span className="swap-mode-icon">↗</span><h3>Movement Swap</h3><p>Drive the selected identity with another person's movement.</p><span className="swap-mode-status">{modeQualification("movement")}</span></article>
          <article className="swap-mode-card swap-mode-card-featured"><span className="swap-mode-icon">✦</span><h3>Full Swap</h3><p>Combine face, body, appearance and movement in one complete swap.</p><span className="swap-mode-status">{modeQualification("full")}</span></article>
        </div>
        <p className="portal-muted">No mode currently generates a finished swap. This status is controlled by the backend engine qualification checks, not by a visual demo.</p>
        <label className="portal-consent"><input type="checkbox" disabled={PREVIEW_MODE} checked={identityConsent} onChange={e => setIdentityConsent(e.target.checked)} /> I explicitly authorize preparing my selected photograph as my identity for Photo Swap, Face Swap, Body Swap, Movement Swap and Full Swap. I understand this does not start animation or train a model.</label>
        <div className="portal-section-title"><div><p className="portal-eyebrow">REGISTERED IDENTITIES</p><h3>Your prepared photo identities</h3></div><span>{identities.length} identity(s)</span></div>
        {identities.length === 0 ? <p className="portal-muted">No identities prepared yet. Choose a saved photo below after granting consent.</p> : <div className="portal-gallery">{identities.map(identity => <article className="portal-photo" key={identity.identity_id}><div className="portal-photo-info"><strong>Identity {identity.identity_id.slice(0, 8)}</strong><span>{identity.photo_count} photo(s) · {identity.requested_modes.join(", ")} · {identity.engine_status}</span><button className="portal-delete" disabled={PREVIEW_MODE || busy} onClick={() => deleteIdentity(identity.identity_id)}>Delete identity</button></div></article>)}</div>}
      </section>
      <section className="portal-card">
        <p className="portal-eyebrow">PROCESSING STUDIO</p><h2>Submit and track a swap</h2>
        <p className="portal-muted">Requests use the authenticated API and private processing queue. Submission is enabled only for a mode the backend has qualified.</p>
        <form className="portal-upload" onSubmit={submitProcessingJob}>
          <label>Source photo<select value={selectedSourceId} onChange={e => setSelectedSourceId(e.target.value)} required disabled={PREVIEW_MODE || processingBusy}>
            <option value="">Choose a saved source photo</option>{assets.filter(a => a.consent_active).map(a => <option key={a.id} value={a.id}>{a.original_filename}</option>)}
          </select></label>
          <label>Identity<select value={selectedIdentityId} onChange={e => setSelectedIdentityId(e.target.value)} required disabled={PREVIEW_MODE || processingBusy}>
            <option value="">Choose a prepared identity</option>{identities.map(i => <option key={i.identity_id} value={i.identity_id}>Identity {i.identity_id.slice(0,8)}</option>)}
          </select></label>
          <label>Mode<select value={selectedSwapMode} onChange={e => setSelectedSwapMode(e.target.value as ProcessingJob["mode"])} disabled={PREVIEW_MODE || processingBusy}>
            <option value="photo">Photo</option><option value="face">Face</option><option value="body">Body</option><option value="movement">Movement</option><option value="full">Full</option>
          </select></label>
          <button className="portal-primary" disabled={PREVIEW_MODE || processingBusy || !selectedSourceId || !selectedIdentityId || engineCapabilities?.available !== true || engineCapabilities?.qualified !== true || !Array.isArray(engineCapabilities?.supported_modes) || !(engineCapabilities.supported_modes as string[]).includes(selectedSwapMode)}>
            {processingBusy ? "Please wait…" : "Submit swap request"}
          </button>
        </form>
        {PREVIEW_MODE && <p className="portal-muted">Requests are disabled in public preview.</p>}
        {processingMessage && <div className="portal-message" role="status">{processingMessage}</div>}
        {processingError && <div className="portal-error" role="alert">{processingError}</div>}
        {engineCapabilities?.available !== true && <div className="call-disabled-state"><strong>Engine not yet qualified</strong><span>The API reports no qualified model. Submission stays disabled until real inference passes evaluation.</span></div>}
        <div className="portal-section-title"><div><p className="portal-eyebrow">PROCESSING HISTORY</p><h3>Your jobs</h3></div><span>{processingJobs.length} job(s) · refreshes every 4 seconds</span></div>
        {processingJobs.length === 0 ? <p className="portal-muted">No processing requests yet.</p> : processingJobs.map(job => <article className="call-invitation-row" key={job.id}>
          <div className="call-invitation-info"><strong>{job.mode.toUpperCase()} · {job.status.toUpperCase()}</strong><span>Progress: {Math.max(0,Math.min(100,job.progress))}% · {job.stage}</span><span>Created: {new Date(job.created_at).toLocaleString()}</span>{job.error_code && <span>Reason: {job.error_code}</span>}</div>
          <div className="call-invitation-actions">
            {(job.status === "queued" || job.status === "processing") && <button type="button" className="portal-delete" disabled={processingBusy} onClick={() => cancelProcessingJob(job.id)}>Cancel</button>}
            {job.status === "completed" && <button type="button" className="portal-primary" onClick={() => downloadProcessingResult(job.id)}>Download result</button>}
          </div>
        </article>)}
      </section>
      <section className="portal-card"><div className="portal-section-title"><div><p className="portal-eyebrow">YOUR LIBRARY</p><h2>Saved photos</h2></div><span>{assets.length} photo(s)</span></div>
        {assets.length === 0 ? <p className="portal-muted">No photos uploaded yet.</p> : <div className="portal-gallery">{assets.map(asset => <article className="portal-photo" key={asset.id}>{imageUrls[asset.id] ? <img src={imageUrls[asset.id]} alt="Your private upload" /> : <div className="portal-photo-placeholder">Private photo</div>}<div className="portal-photo-info"><strong>{asset.original_filename}</strong><span>{Math.ceil(asset.byte_size / 1024)} KB · {asset.consent_active ? "Consent active" : "Consent withdrawn"}</span><button className="portal-primary" disabled={PREVIEW_MODE || busy || !identityConsent || !asset.consent_active} onClick={() => prepareIdentity(asset)}>Prepare swap identity</button><button className="portal-delete" disabled={PREVIEW_MODE || busy} onClick={() => deletePhoto(asset.id)}>Delete photo</button></div></article>)}</div>}
      </section>
      <p className="portal-footnote">{PREVIEW_MODE ? "PUBLIC STAGING PREVIEW · SAMPLE CONTENT ONLY · CUSTOMER AUTHENTICATION NOT YET CONNECTED" : "STAGING SERVICE · Photo animation and network-qualified calling are not yet available. Local consent-gated call recordings stay on each device."}</p>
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
