"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Mic, MicOff, Phone, Video, VideoOff, Loader2, AlertTriangle, Volume2, VolumeX, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";

// Lazy-loaded only when the user actually opens the video page.
type AgoraRtc = typeof import("agora-rtc-sdk-ng").default;
type IAgoraRTCClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type IMicrophoneAudioTrack = import("agora-rtc-sdk-ng").IMicrophoneAudioTrack;
type ICameraVideoTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;
type IRemoteVideoTrack = import("agora-rtc-sdk-ng").IRemoteVideoTrack;
type IRemoteAudioTrack = import("agora-rtc-sdk-ng").IRemoteAudioTrack;

type Props = {
  appointmentId: string;
  fallbackPeerName?: string;
  fallbackPeerImage?: string | null;
  afterLeaveHref?: string;
  afterLeaveLabel?: string;
};

type Phase =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; appId: string; channel: string; token: string; uid: string; remoteName: string }
  | { kind: "joining" }
  | { kind: "in-call"; remoteJoined: boolean; remoteName: string; isMock?: boolean }
  | { kind: "ended" };

export function VideoRoom({ appointmentId, fallbackPeerName, fallbackPeerImage, afterLeaveHref, afterLeaveLabel }: Props) {
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>({ kind: "idle" });
  const [micOn, setMicOn] = React.useState(true);
  const [camOn, setCamOn] = React.useState(true);
  const [audioAutoplayBlocked, setAudioAutoplayBlocked] = React.useState(false);
  const [remoteSpeaking, setRemoteSpeaking] = React.useState(false);
  const localVideoRef = React.useRef<HTMLDivElement | null>(null);
  const remoteVideoRef = React.useRef<HTMLDivElement | null>(null);
  const clientRef = React.useRef<IAgoraRTCClient | null>(null);
  const localAudioRef = React.useRef<IMicrophoneAudioTrack | null>(null);
  const localVideoTrackRef = React.useRef<ICameraVideoTrack | null>(null);
  const mockStreamRef = React.useRef<MediaStream | null>(null);
  const agoraRef = React.useRef<AgoraRtc | null>(null);

  // ── Step 1: fetch token ─────────────────────────────────────
  React.useEffect(() => {
    let cancelled = false;
    async function fetchToken() {
      setPhase({ kind: "loading" });
      try {
        const resp = await fetch("/api/video/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appointmentId }),
        });
        const json = await resp.json();
        if (cancelled) return;
        if (!resp.ok || !json.ok) {
          setPhase({ kind: "error", message: json.error ?? "Couldn't get a token for this consultation." });
          return;
        }
        setPhase({
          kind: "ready",
          appId: json.data.appId,
          channel: json.data.channel,
          token: json.data.token,
          uid: json.data.uid,
          remoteName: json.data.remoteName ?? fallbackPeerName ?? "Participant",
        });
      } catch (e) {
        if (cancelled) return;
        setPhase({ kind: "error", message: "Network error. Please refresh." });
      }
    }
    void fetchToken();
    return () => {
      cancelled = true;
    };
  }, [appointmentId, fallbackPeerName]);

  // ── Step 2: join channel + publish ─────────────────────────
  const join = React.useCallback(async () => {
    if (phase.kind !== "ready") return;
    setPhase({ kind: "joining" });

    const isMock =
      !phase.appId ||
      phase.appId === "mock-app-id" ||
      phase.token.startsWith("mock_");

    if (isMock) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
        mockStreamRef.current = stream;

        if (localVideoRef.current) {
          localVideoRef.current.innerHTML = "";
          const v = document.createElement("video");
          v.srcObject = stream;
          v.autoplay = true;
          v.muted = true;
          v.playsInline = true;
          v.style.width = "100%";
          v.style.height = "100%";
          v.style.objectFit = "cover";
          localVideoRef.current.appendChild(v);
        }

        setPhase({
          kind: "in-call",
          remoteJoined: false,
          remoteName: phase.remoteName,
          isMock: true,
        });
        return;
      } catch (err) {
        console.error("[video] media error:", err);
        const msg = err instanceof Error ? err.message : "Couldn't connect.";
        setPhase({
          kind: "error",
          message:
            msg.includes("permission") ||
            msg.includes("Permission") ||
            msg.includes("NotAllowedError")
              ? "Camera/microphone access was blocked. Please allow permissions in your browser settings."
              : `Camera error: ${msg}`,
        });
        return;
      }
    }

    try {
      const Agora = (await import("agora-rtc-sdk-ng")).default;
      agoraRef.current = Agora;

      // Handle browser autoplay policy block globally
      Agora.onAutoplayFailed = () => {
        console.warn("[video] Agora onAutoplayFailed triggered. Showing unmute banner.");
        setAudioAutoplayBlocked(true);
      };

      const client = Agora.createClient({ mode: "rtc", codec: "vp8" });
      clientRef.current = client;

      // Subscribe to remote streams as they appear.
      client.on("user-published", async (user, mediaType) => {
        await client.subscribe(user, mediaType);
        if (mediaType === "video" && remoteVideoRef.current) {
          (user.videoTrack as IRemoteVideoTrack)?.play(remoteVideoRef.current);
        }
        if (mediaType === "audio") {
          const audioTrack = user.audioTrack as IRemoteAudioTrack;
          if (audioTrack) {
            audioTrack.setVolume(100);
            try {
              audioTrack.play();
            } catch (err) {
              console.warn("[video] Remote audio play failed:", err);
              setAudioAutoplayBlocked(true);
            }
          }
        }
        setPhase((p) => (p.kind === "in-call" ? { ...p, remoteJoined: true } : p));
      });

      client.on("user-unpublished", (user, mediaType) => {
        if (mediaType === "video") {
          setPhase((p) => (p.kind === "in-call" ? { ...p, remoteJoined: false } : p));
        }
      });
      client.on("user-left", () => {
        setPhase((p) => (p.kind === "in-call" ? { ...p, remoteJoined: false } : p));
      });

      // Volume indicator to visually verify speech/audio transmission
      client.enableAudioVolumeIndicator();
      client.on("volume-indicator", (volumes) => {
        const hasSpeaking = volumes.some((v) => v.level > 10);
        setRemoteSpeaking(hasSpeaking);
      });

      await client.join(phase.appId, phase.channel, phase.token, phase.uid);

      // Create mic with echo cancellation, noise suppression, and auto gain control
      const mic = await Agora.createMicrophoneAudioTrack({
        encoderConfig: "speech_standard",
        AEC: true,
        ANS: true,
        AGC: true,
      });
      mic.setVolume(100);

      const cam = await Agora.createCameraVideoTrack({
        encoderConfig: "720p_1",
      });

      localAudioRef.current = mic;
      localVideoTrackRef.current = cam;
      if (localVideoRef.current) cam.play(localVideoRef.current);
      await client.publish([mic, cam]);

      setPhase({ kind: "in-call", remoteJoined: false, remoteName: phase.remoteName });
    } catch (err) {
      console.error("[video] join failed:", err);
      const msg = err instanceof Error ? err.message : "Couldn't connect.";

      // Fallback to local media if Agora vendor key is invalid
      if (
        msg.includes("invalid vendor key") ||
        msg.includes("can not find appid") ||
        msg.includes("CAN_NOT_GET_GATEWAY_SERVER")
      ) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true,
          });
          mockStreamRef.current = stream;
          if (localVideoRef.current) {
            localVideoRef.current.innerHTML = "";
            const v = document.createElement("video");
            v.srcObject = stream;
            v.autoplay = true;
            v.muted = true;
            v.playsInline = true;
            v.style.width = "100%";
            v.style.height = "100%";
            v.style.objectFit = "cover";
            localVideoRef.current.appendChild(v);
          }
          setPhase({
            kind: "in-call",
            remoteJoined: false,
            remoteName: phase.remoteName,
            isMock: true,
          });
          return;
        } catch {
          // fall through
        }
      }

      setPhase({
        kind: "error",
        message: msg.includes("permission") || msg.includes("Permission")
          ? "Camera/microphone access blocked. Allow permissions in your browser and refresh."
          : `Couldn't join the call: ${msg}`,
      });
    }
  }, [phase]);

  // ── Step 3: leave + cleanup ─────────────────────────────────
  const cleanup = React.useCallback(async () => {
    try {
      if (mockStreamRef.current) {
        mockStreamRef.current.getTracks().forEach((t) => t.stop());
        mockStreamRef.current = null;
      }
      if (localVideoRef.current) {
        localVideoRef.current.innerHTML = "";
      }
      if (localAudioRef.current) {
        localAudioRef.current.stop();
        localAudioRef.current.close();
        localAudioRef.current = null;
      }
      if (localVideoTrackRef.current) {
        localVideoTrackRef.current.stop();
        localVideoTrackRef.current.close();
        localVideoTrackRef.current = null;
      }
      if (clientRef.current) {
        await clientRef.current.leave();
        clientRef.current.removeAllListeners();
        clientRef.current = null;
      }
    } catch (e) {
      console.error("[video] leave error:", e);
    }
  }, []);

  const leave = React.useCallback(async () => {
    await cleanup();
    setPhase({ kind: "ended" });
    if (afterLeaveHref) {
      router.push(afterLeaveHref);
      router.refresh();
    }
  }, [cleanup, afterLeaveHref, router]);

  // Auto-cleanup on unmount
  React.useEffect(() => {
    return () => {
      void cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Toggle mic ──────────────────────────────────────────────
  async function toggleMic() {
    if (mockStreamRef.current) {
      const next = !micOn;
      mockStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = next));
      setMicOn(next);
      return;
    }
    if (localAudioRef.current) {
      const next = !micOn;
      try {
        await localAudioRef.current.setMuted(!next);
        setMicOn(next);
      } catch (e) {
        console.warn("[video] toggleMic error:", e);
      }
    }
  }

  const resumeAudio = React.useCallback(async () => {
    try {
      if (clientRef.current) {
        for (const user of clientRef.current.remoteUsers) {
          if (user.audioTrack) {
            user.audioTrack.setVolume(100);
            try {
              user.audioTrack.play();
            } catch (err) {
              console.warn("[video] resume play error:", err);
            }
          }
        }
      }
      setAudioAutoplayBlocked(false);
    } catch (e) {
      console.warn("[video] resumeAudio error:", e);
    }
  }, []);

  function toggleCam() {
    if (mockStreamRef.current) {
      const next = !camOn;
      mockStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = next));
      setCamOn(next);
      return;
    }
    if (localVideoTrackRef.current) {
      const next = !camOn;
      void localVideoTrackRef.current.setEnabled(next);
      setCamOn(next);
    }
  }

  // ── Render ──────────────────────────────────────────────────
  if (phase.kind === "loading" || phase.kind === "idle") {
    return (
      <div className="flex h-[68vh] min-h-[460px] md:h-auto md:aspect-[16/9] items-center justify-center rounded-lg bg-ge-soft-bg">
        <Loader2 className="h-6 w-6 animate-spin text-ge-primary" />
      </div>
    );
  }
  if (phase.kind === "ended") {
    return (
      <div className="flex h-[68vh] min-h-[460px] md:h-auto md:aspect-[16/9] flex-col items-center justify-center gap-3 rounded-lg border border-ge-border bg-ge-soft-bg p-8 text-center">
        <CheckCircle2 className="h-9 w-9 text-ge-success" />
        <p className="text-[15px] font-semibold text-ge-ink">Consultation ended</p>
        <p className="text-[12.5px] text-ge-muted">
          {afterLeaveHref ? "Opening your consultation summary…" : "You have left the video room."}
        </p>
        {afterLeaveHref && (
          <Button asChild size="sm">
            <Link href={afterLeaveHref}>{afterLeaveLabel ?? "Continue"}</Link>
          </Button>
        )}
      </div>
    );
  }
  if (phase.kind === "error") {
    return (
      <div className="flex h-[68vh] min-h-[460px] md:h-auto md:aspect-[16/9] flex-col items-center justify-center gap-3 rounded-lg border border-ge-danger/40 bg-ge-danger/5 p-8 text-center">
        <AlertTriangle className="h-8 w-8 text-ge-danger" />
        <p className="text-[14px] font-medium text-ge-ink">{phase.message}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Remote video — main stage */}
      <div
        onClick={resumeAudio}
        className="relative h-[68vh] min-h-[460px] md:h-auto md:aspect-[16/9] overflow-hidden rounded-lg cursor-pointer"
        style={{ background: "linear-gradient(135deg,#062A4F 0%,#0B84FE 100%)" }}
      >
        <div ref={remoteVideoRef} className="absolute inset-0 [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />

        {/* Autoplay block alert banner */}
        {audioAutoplayBlocked && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void resumeAudio();
            }}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full bg-amber-500 px-4 py-1.5 text-white shadow-lg animate-bounce"
          >
            <VolumeX className="h-4 w-4" />
            <span className="text-[12px] font-bold">Audio blocked by browser. Click to enable sound 🔊</span>
          </button>
        )}

        {phase.kind === "in-call" && !phase.remoteJoined && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white">
            <Avatar src={fallbackPeerImage ?? null} name={phase.remoteName} size={88} className="bg-white/15" />
            <div className="text-[14px] font-medium">Waiting for {phase.remoteName} to join…</div>
          </div>
        )}
        {/* Live badge */}
        <span className="absolute left-3 top-3 rounded-full bg-black/40 px-2 py-1 text-[11px] font-medium text-white backdrop-blur">
          <span className="mr-1 text-[color:var(--ge-success)]">●</span>
          {phase.kind === "in-call" ? (phase.remoteJoined ? "Live" : phase.isMock ? "Demo consultation" : "Connected · waiting") : "Joining…"}
          {remoteSpeaking && (
            <span className="ml-2 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9.5px] font-bold text-white">
              Speaking 🎙️
            </span>
          )}
        </span>

        {/* Local video PiP */}
        <div className="absolute bottom-16 right-3 h-32 w-24 md:bottom-3 md:right-3 md:h-28 md:w-40 overflow-hidden rounded-lg border-2 border-white/30 bg-black shadow-lg">
          <div ref={localVideoRef} className="h-full w-full [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />
        </div>

        {/* Controls */}
        <div className="absolute bottom-3 left-3 right-3 md:right-auto flex items-center justify-center md:justify-start gap-2.5 z-20">
          {phase.kind === "ready" ? (
            <Button onClick={join} className="bg-ge-success hover:bg-ge-success/90">
              <Phone className="h-4 w-4" /> Join now
            </Button>
          ) : (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleMic();
                }}
                aria-pressed={!micOn}
                aria-label={micOn ? "Mute mic" : "Unmute mic"}
                className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur ${micOn ? "bg-white/15 text-white" : "bg-ge-danger text-white"}`}
              >
                {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCam();
                }}
                aria-pressed={!camOn}
                aria-label={camOn ? "Turn off camera" : "Turn on camera"}
                className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur ${camOn ? "bg-white/15 text-white" : "bg-ge-danger text-white"}`}
              >
                {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void resumeAudio();
                }}
                aria-label="Unmute audio"
                title="Click to unmute sound"
                className="flex h-9 w-9 items-center justify-center rounded-full backdrop-blur bg-white/15 text-white hover:bg-white/25 transition"
              >
                <Volume2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void leave();
                }}
                aria-label="Leave call"
                className="flex h-9 items-center gap-1.5 rounded-full bg-ge-danger px-3 text-white"
              >
                <Phone className="h-4 w-4 rotate-[135deg]" /> <span className="text-[12px] font-medium">Leave</span>
              </button>
            </>
          )}
        </div>
      </div>

      {phase.kind === "in-call" && phase.isMock && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-900">
          <strong>Demo Consultation:</strong> Connected with local camera & mic. To connect live video across two remote devices over the internet, add your free <strong>Agora App ID</strong> in Vercel settings.
        </div>
      )}

      <p className="text-[11.5px] text-ge-muted">
        Channel <code className="ge-mono">{phase.kind === "ready" || phase.kind === "in-call" ? "active" : "—"}</code> ·
        {phase.kind === "in-call" && phase.isMock ? " Local Media Stream" : " End-to-end via Agora (Stereo Audio · Echo Cancellation)"} · Token expires at end of appointment window.
      </p>
    </div>
  );
}
