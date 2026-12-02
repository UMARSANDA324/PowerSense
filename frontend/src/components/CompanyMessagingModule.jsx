import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Send,
  Search,
  MessageSquare,
  Users,
  ChevronRight,
  ChevronLeft,
  X,
  Plus,
  Check,
  CheckCheck,
  Loader2,
  Megaphone,
  User,
  Clock,
  RefreshCw,
  Mic,
  Square,
  Play,
  Pause,
  Trash2,
  Volume2,
  AlertCircle,
  RotateCw,
  Download,
  Paperclip,
  Radio,
  Building2,
  ShieldAlert,
  ArrowLeft
} from "lucide-react";
import {
  sendMessage,
  sendVoiceMessage,
  getMessages,
  markAsRead,
  getUnreadCount,
  getContacts,
} from "../services/companyMessageService";
import socket from "../services/socket";
import { queryClient } from "../queryClient";

/* ─── Date & Time Formatting ─────────────────────────────────────── */
const formatTime = (dateStr) => {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  const now = new Date();
  const diffDays = Math.floor((now - d) / 86400000);
  if (diffDays === 0)
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7)
    return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
};

const formatDateSeparator = (dateStr) => {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  const now = new Date();
  const diffDays = Math.floor((now - d) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
};

const formatSeconds = (sec) => {
  if (isNaN(sec) || !sec || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
};

/* ─── Role Badge Component ───────────────────────────────────────── */
const RoleBadge = ({ role }) => {
  const map = {
    "super-admin": { label: "Super Admin", color: "bg-blue-500/15 text-blue-400 border-blue-500/30" },
    "company-super-admin": { label: "Super Admin", color: "bg-blue-500/15 text-blue-400 border-blue-500/30" },
    admin: { label: "Admin", color: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" },
    "regional-admin": { label: "Regional Admin", color: "bg-violet-500/15 text-violet-400 border-violet-500/30" },
    "platform-owner": { label: "Platform Owner", color: "bg-amber-500/15 text-amber-400 border-amber-500/30" },
  };
  const { label, color } = map[role] || { label: role || "User", color: "bg-slate-700/50 text-slate-300 border-slate-600/40" };
  return (
    <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${color}`}>
      {label}
    </span>
  );
};

/* ─── Voice Waveform Visualization Bars ───────────────────────────── */
const STATIC_WAVE_HEIGHTS = [
  25, 45, 70, 85, 60, 40, 75, 95, 80, 50, 30, 65, 85, 100, 75, 45, 60, 90, 80, 55, 35, 70, 85, 60, 40, 65, 50, 30
];

const WaveformVisualizer = ({ progress = 0, onSeek, isMine }) => {
  return (
    <div
      className="flex items-center gap-[2.5px] h-8 cursor-pointer select-none py-1 group"
      onClick={(e) => {
        if (!onSeek) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const ratio = Math.max(0, Math.min(1, clickX / rect.width));
        onSeek(ratio);
      }}
      title="Click to seek"
    >
      {STATIC_WAVE_HEIGHTS.map((heightPercent, idx) => {
        const barRatio = idx / STATIC_WAVE_HEIGHTS.length;
        const isPlayed = barRatio <= progress;
        return (
          <div
            key={idx}
            style={{ height: `${Math.max(15, heightPercent)}%` }}
            className={`w-[3px] rounded-full transition-all duration-100 ${
              isPlayed
                ? isMine
                  ? "bg-white"
                  : "bg-indigo-500"
                : isMine
                ? "bg-white/30 group-hover:bg-white/40"
                : "bg-slate-700 group-hover:bg-slate-600"
            }`}
          />
        );
      })}
    </div>
  );
};

/* ─── Voice Player Component ─────────────────────────────────────── */
const VoicePlayer = ({
  audioUrl,
  duration = 0,
  isMine,
  activeAudioId,
  setActiveAudioId,
  playerId
}) => {
  // Playback states: "idle" | "loading" | "playing" | "paused" | "completed" | "failed" | "retrying"
  const [playbackState, setPlaybackState] = useState("idle");
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(duration);
  const [hasError, setHasError] = useState(false);
  const audioRef = useRef(null);

  // Normalize API base URL cleanly to prevent double /api
  const getFullUrl = useCallback((url) => {
    if (!url) return "";
    const token = localStorage.getItem("token");
    let full = url;
    if (!url.startsWith("http")) {
      const rawApiUrl = import.meta.env.VITE_API_URL || "";
      if (rawApiUrl) {
        const cleanBase = rawApiUrl.trim().replace(/\/+$/, "");
        if (cleanBase.endsWith("/api") && url.startsWith("/api/")) {
          full = `${cleanBase}${url.slice(4)}`;
        } else {
          full = `${cleanBase}${url.startsWith("/") ? "" : "/"}${url}`;
        }
      } else {
        full = url;
      }
    }
    const separator = full.includes("?") ? "&" : "?";
    return token ? `${full}${separator}token=${encodeURIComponent(token)}` : full;
  }, []);

  // Multi-player mutual exclusion
  useEffect(() => {
    if (activeAudioId && activeAudioId !== playerId && audioRef.current && playbackState === "playing") {
      audioRef.current.pause();
      setPlaybackState("paused");
    }
  }, [activeAudioId, playerId, playbackState]);

  const togglePlay = () => {
    if (!audioRef.current || hasError) return;

    if (playbackState === "playing") {
      audioRef.current.pause();
      setPlaybackState("paused");
      if (setActiveAudioId) setActiveAudioId(null);
    } else {
      setPlaybackState("loading");
      if (setActiveAudioId) setActiveAudioId(playerId);

      audioRef.current
        .play()
        .then(() => {
          setPlaybackState("playing");
          setHasError(false);
        })
        .catch((err) => {
          console.warn("[VoicePlayer] Playback error:", err.message);
          setPlaybackState("failed");
          setHasError(true);
          if (setActiveAudioId) setActiveAudioId(null);
        });
    }
  };

  const handleSeek = (ratio) => {
    if (!audioRef.current || hasError) return;
    const dur = audioRef.current.duration || totalDuration || 1;
    const newTime = ratio * dur;
    audioRef.current.currentTime = newTime;
    setCurrentTime(newTime);
  };

  const handleRetry = () => {
    setHasError(false);
    setPlaybackState("retrying");
    if (audioRef.current) {
      audioRef.current.load();
      setTimeout(() => {
        setPlaybackState("idle");
      }, 300);
    }
  };

  const progressRatio = (totalDuration > 0 && currentTime > 0) ? Math.min(1, currentTime / totalDuration) : 0;
  const audioSrc = getFullUrl(audioUrl);

  // If audio fails to load, render the enterprise error card
  if (hasError || playbackState === "failed") {
    return (
      <div className={`p-3.5 rounded-2xl border text-xs space-y-2 min-w-[240px] max-w-[320px] ${
        isMine
          ? "bg-indigo-950/50 border-indigo-500/30 text-indigo-100"
          : "bg-slate-900 border-red-500/30 text-slate-200"
      }`}>
        <div className="flex items-center gap-2 text-red-400 font-bold">
          <AlertCircle size={15} className="shrink-0" />
          <span>Audio unavailable</span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          The voice note could not be loaded from storage.
        </p>
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleRetry}
            className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 text-[10px] font-bold flex items-center gap-1 transition-colors"
          >
            <RotateCw size={11} /> Retry
          </button>
          {audioSrc && (
            <a
              href={audioSrc}
              download="voice-note.webm"
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1 rounded-lg bg-indigo-900/50 text-indigo-300 hover:bg-indigo-800/50 text-[10px] font-bold flex items-center gap-1 transition-colors"
            >
              <Download size={11} /> Download
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex items-center gap-3 p-3 rounded-2xl min-w-[240px] max-w-[320px] border shadow-sm transition-all ${
        isMine
          ? "bg-indigo-600/90 border-indigo-400/30 text-white"
          : "bg-slate-900/95 border-slate-800 text-slate-100 hover:border-slate-700"
      }`}
    >
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="metadata"
        src={audioSrc}
        onLoadStart={() => {
          if (playbackState === "playing") setPlaybackState("loading");
        }}
        onWaiting={() => setPlaybackState("loading")}
        onCanPlay={() => {
          if (playbackState === "loading") setPlaybackState("playing");
        }}
        onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime || 0)}
        onLoadedMetadata={() => setTotalDuration(audioRef.current?.duration || duration)}
        onEnded={() => {
          setPlaybackState("completed");
          setCurrentTime(0);
          if (setActiveAudioId) setActiveAudioId(null);
        }}
        onError={(e) => {
          console.warn("[VoicePlayer] Media element error:", e);
          setHasError(true);
          setPlaybackState("failed");
          if (setActiveAudioId) setActiveAudioId(null);
        }}
      />

      {/* Tactile Play / Pause button */}
      <button
        type="button"
        onClick={togglePlay}
        disabled={playbackState === "loading"}
        className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform active:scale-95 shadow-md ${
          isMine
            ? "bg-white text-indigo-600 hover:bg-slate-100"
            : "bg-indigo-600 text-white hover:bg-indigo-500 shadow-indigo-600/20"
        }`}
        aria-label={playbackState === "playing" ? "Pause voice note" : "Play voice note"}
      >
        {playbackState === "loading" ? (
          <Loader2 size={16} className="animate-spin" />
        ) : playbackState === "playing" ? (
          <Pause size={16} />
        ) : (
          <Play size={16} className="ml-0.5" />
        )}
      </button>

      {/* Waveform & Timing */}
      <div className="flex-1 min-w-0 space-y-1">
        <WaveformVisualizer
          progress={progressRatio}
          onSeek={handleSeek}
          isMine={isMine}
        />
        <div className="flex justify-between items-center text-[10px] font-mono opacity-80">
          <span>{formatSeconds(currentTime)}</span>
          <div className="flex items-center gap-1.5">
            <span>{formatSeconds(totalDuration)}</span>
            {audioSrc && (
              <a
                href={audioSrc}
                download="voice-note.webm"
                target="_blank"
                rel="noreferrer"
                className="opacity-60 hover:opacity-100 transition-opacity"
                title="Download audio"
              >
                <Download size={11} />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/* ─── Inline / Modal Voice Recorder Component ─────────────────────── */
const VoiceRecorder = ({ onRecorded, onCancel }) => {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioBlob, setAudioBlob] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [permissionError, setPermissionError] = useState("");

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const timerRef = useRef(null);
  const previewAudioRef = useRef(null);

  const getSupportedMimeType = () => {
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/ogg",
      "audio/mp4",
      "audio/aac"
    ];
    for (const type of candidates) {
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return "";
  };

  const startRecording = async () => {
    setPermissionError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const selectedMime = getSupportedMimeType();
      const options = selectedMime ? { mimeType: selectedMime } : {};
      const recorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || selectedMime || "audio/webm";
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        const url = URL.createObjectURL(blob);
        setAudioBlob(blob);
        setAudioUrl(url);
        stream.getTracks().forEach((track) => track.stop());
      };

      recorder.start(100);
      setIsRecording(true);
      setRecordingTime(0);

      timerRef.current = setInterval(() => {
        setRecordingTime((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      console.error("[VoiceRecorder] Microphone access error:", err);
      setPermissionError("Could not access microphone. Please allow microphone permissions in your browser.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      clearInterval(timerRef.current);
      setAudioDuration(recordingTime);
    }
  };

  const handleReset = () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioBlob(null);
    setAudioUrl(null);
    setRecordingTime(0);
    setAudioDuration(0);
    setIsPlayingPreview(false);
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
      {permissionError && (
        <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs text-red-400 flex items-center gap-2">
          <AlertCircle size={15} className="shrink-0" />
          <span>{permissionError}</span>
        </div>
      )}

      {!audioBlob && !isRecording && (
        <div className="flex items-center justify-between">
          <span className="text-xs text-slate-400 font-medium">Record voice note for workspace</span>
          <button
            type="button"
            onClick={startRecording}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600/20 text-red-400 border border-red-500/30 hover:bg-red-600/30 transition-colors text-xs font-bold shadow-sm"
          >
            <Mic size={14} className="animate-pulse" /> Start Recording
          </button>
        </div>
      )}

      {isRecording && (
        <div className="flex items-center justify-between bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
          <div className="flex items-center gap-3 text-red-400 text-xs font-bold">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
            <span>Recording... {formatSeconds(recordingTime)}</span>
          </div>
          <button
            type="button"
            onClick={stopRecording}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-500 transition-colors text-xs font-bold shadow"
          >
            <Square size={13} /> Stop
          </button>
        </div>
      )}

      {audioBlob && (
        <div className="space-y-3">
          <div className="flex items-center justify-between bg-slate-950 rounded-xl p-3 border border-slate-800">
            <audio
              ref={previewAudioRef}
              src={audioUrl}
              onEnded={() => setIsPlayingPreview(false)}
              className="hidden"
            />
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (isPlayingPreview) {
                    previewAudioRef.current?.pause();
                    setIsPlayingPreview(false);
                  } else {
                    previewAudioRef.current?.play();
                    setIsPlayingPreview(true);
                  }
                }}
                className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center hover:bg-indigo-500 transition-colors shadow-sm"
              >
                {isPlayingPreview ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <div className="text-xs">
                <p className="font-bold text-slate-200">Voice Note Preview</p>
                <p className="text-[10px] text-slate-400 font-mono">{formatSeconds(audioDuration || recordingTime)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="p-1.5 text-slate-400 hover:text-red-400 transition-colors"
              title="Discard recording"
            >
              <Trash2 size={16} />
            </button>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="flex-1 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 transition-colors"
            >
              Re-record
            </button>
            <button
              type="button"
              onClick={() => onRecorded(audioBlob, audioDuration || recordingTime, audioBlob.type || "audio/webm")}
              className="flex-1 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-500 transition-colors flex items-center justify-center gap-1.5 shadow-md shadow-indigo-600/20"
            >
              <Check size={14} /> Confirm Audio
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/* ─── New Message Modal ─────────────────────────────────────────── */
const NewMessageModal = ({ currentUser, contacts = [], onClose, onSent }) => {
  const isPlatformOwner = currentUser?.role === "platform-owner";
  const [msgMode, setMsgMode] = useState("text"); // "text" | "voice"
  const [recipientType, setRecipientType] = useState(isPlatformOwner ? "all_super_admins" : "direct");
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [recipientId, setRecipientId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const availableCompanies = useMemo(() => {
    if (!isPlatformOwner) return [];
    const map = new Map();
    contacts.forEach((c) => {
      const comp = c.companyId;
      if (comp && typeof comp === "object" && comp._id) {
        map.set(comp._id.toString(), { _id: comp._id.toString(), name: comp.name || "Company", code: comp.code });
      } else if (comp) {
        const compId = comp.toString();
        map.set(compId, { _id: compId, name: c.companyName || "Company", code: "" });
      }
    });
    return Array.from(map.values());
  }, [contacts, isPlatformOwner]);

  const filteredContacts = useMemo(() => {
    if (!isPlatformOwner || !selectedCompanyId) return contacts;
    return contacts.filter((c) => {
      const cCompId = typeof c.companyId === "object" ? c.companyId?._id?.toString() : c.companyId?.toString();
      return cCompId === selectedCompanyId;
    });
  }, [contacts, isPlatformOwner, selectedCompanyId]);

  const handleSendText = async () => {
    if (!body.trim()) {
      setError("Message text is required");
      return;
    }
    setSending(true);
    setError("");
    try {
      await sendMessage({
        recipientId: recipientId || undefined,
        recipientType,
        subject,
        body,
      });
      onSent?.();
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const handleSendVoice = async (blob, duration, mimeType) => {
    setSending(true);
    setError("");
    try {
      await sendVoiceMessage({
        recipientId: recipientId || undefined,
        recipientType,
        subject,
        body: body?.trim() || "[Voice Message]",
        audioBlob: blob,
        audioDuration: duration,
        audioMimeType: mimeType
      });
      onSent?.();
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to send voice message");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between p-6 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <Plus size={18} />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-100">New Message</h3>
              <p className="text-[11px] text-slate-400">
                {isPlatformOwner ? "Platform Executive Broadcast / Direct" : "Secure internal organization communication"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Mode Selector */}
          <div className="flex bg-slate-950 p-1 rounded-2xl border border-slate-800">
            <button
              onClick={() => setMsgMode("text")}
              className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                msgMode === "text"
                  ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <MessageSquare size={13} /> Text Message
            </button>
            <button
              onClick={() => setMsgMode("voice")}
              className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                msgMode === "voice"
                  ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Mic size={13} /> Voice Message
            </button>
          </div>

          {/* Send To */}
          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 block">Recipient Type</label>
            {isPlatformOwner ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { setRecipientType("all_super_admins"); setRecipientId(""); setSelectedCompanyId(""); }}
                  className={`flex-1 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors ${
                    recipientType === "all_super_admins"
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-slate-850 text-slate-400 border-slate-800 hover:text-white"
                  }`}
                >
                  <Megaphone size={13} /> All Super Admins
                </button>
                <button
                  type="button"
                  onClick={() => { setRecipientType("direct"); setRecipientId(""); }}
                  className={`flex-1 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors ${
                    recipientType === "direct"
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-slate-850 text-slate-400 border-slate-800 hover:text-white"
                  }`}
                >
                  <User size={13} /> Specific Super Admin
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { setRecipientType("direct"); setRecipientId(""); }}
                  className={`flex-1 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors ${
                    recipientType === "direct"
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-slate-850 text-slate-400 border-slate-800 hover:text-white"
                  }`}
                >
                  <User size={13} /> Direct Message
                </button>
                {["super-admin", "company-super-admin"].includes(currentUser?.role) && (
                  <button
                    type="button"
                    onClick={() => { setRecipientType("all_admins"); setRecipientId(""); }}
                    className={`flex-1 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors ${
                      recipientType === "all_admins"
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-850 text-slate-400 border-slate-800 hover:text-white"
                    }`}
                  >
                    <Megaphone size={13} /> Broadcast All Admins
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Select Recipient Details */}
          {recipientType === "direct" && (
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">Select Contact *</label>
              <select
                value={recipientId}
                onChange={(e) => setRecipientId(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-sm outline-none focus:border-indigo-500 transition-colors"
              >
                <option value="">Select a person...</option>
                {filteredContacts.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.displayName || `${c.fullName} (${c.role})`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Subject */}
          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">Subject (optional)</label>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="E.g., Grid feeder schedule query"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-sm placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          {/* Message Mode Input */}
          {msgMode === "text" ? (
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">Message Content *</label>
              <textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Type your message here..."
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-sm placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors resize-none"
              />
            </div>
          ) : (
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">Voice Recording *</label>
              <VoiceRecorder
                onRecorded={(blob, duration, mimeType) => handleSendVoice(blob, duration, mimeType)}
              />
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="flex gap-3 p-6 border-t border-slate-800 bg-slate-950">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-sm font-bold hover:bg-slate-700 transition-colors"
          >
            Cancel
          </button>
          {msgMode === "text" && (
            <button
              onClick={handleSendText}
              disabled={sending || !body.trim()}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-500 transition-colors disabled:opacity-50 flex items-center justify-center gap-2 shadow-md shadow-indigo-600/30"
            >
              {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              {sending ? "Sending..." : "Send Message"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

/* ─── Message Bubble ─────────────────────────────────────────────── */
const MessageBubble = ({ msg, isMine, isReply, activeAudioId, setActiveAudioId }) => {
  const senderName =
    typeof msg.sender === "object" ? msg.sender?.fullName || "Staff Member" : "Unknown";
  const senderRole = typeof msg.sender === "object" ? msg.sender?.role : "";
  const senderInitial = senderName?.charAt(0)?.toUpperCase?.() || "?";

  return (
    <div className={`flex gap-3 ${isMine ? "flex-row-reverse" : "flex-row"} ${isReply ? "pl-6 sm:pl-10" : ""}`}>
      {/* Avatar */}
      <div
        className={`w-9 h-9 rounded-2xl flex-shrink-0 flex items-center justify-center text-xs font-black shadow-sm ${
          isMine
            ? "bg-indigo-600 text-white"
            : "bg-slate-800 text-slate-300 border border-slate-700"
        }`}
      >
        {senderInitial}
      </div>

      <div className={`max-w-[85%] sm:max-w-[70%] space-y-1 ${isMine ? "items-end" : "items-start"} flex flex-col`}>
        {/* Name and Role */}
        <div className="flex items-center gap-2">
          <span className={`text-[11px] font-bold text-slate-400 ${isMine ? "order-last" : ""}`}>
            {isMine ? "You" : senderName}
          </span>
          {senderRole && !isMine && <RoleBadge role={senderRole} />}
        </div>

        {/* Message Content: Voice or Text */}
        {msg.messageType === "voice" || msg.audioUrl ? (
          <div className="space-y-1.5">
            <VoicePlayer
              audioUrl={msg.audioUrl}
              duration={msg.audioDuration || 0}
              isMine={isMine}
              activeAudioId={activeAudioId}
              setActiveAudioId={setActiveAudioId}
              playerId={msg._id}
            />
            {msg.body && msg.body !== "[Voice Message]" && (
              <p className="text-xs text-slate-400 px-1">{msg.body}</p>
            )}
          </div>
        ) : (
          <div
            className={`px-4 py-3 rounded-2xl text-sm leading-relaxed shadow-sm ${
              isMine
                ? "bg-indigo-600 text-white rounded-tr-sm"
                : "bg-slate-900 border border-slate-800 text-slate-100 rounded-tl-sm"
            }`}
          >
            {msg.body}
          </div>
        )}

        {/* Timestamp & Read Receipts */}
        <div className={`flex items-center gap-1.5 ${isMine ? "flex-row-reverse" : ""}`}>
          <span className="text-[10px] text-slate-500 font-mono">{formatTime(msg.createdAt)}</span>
          {isMine && (
            msg.isRead
              ? <CheckCheck size={12} className="text-indigo-400" />
              : <Check size={12} className="text-slate-500" />
          )}
        </div>
      </div>
    </div>
  );
};

/* ─── Main Messaging Module ─────────────────────────────────────── */
const CompanyMessagingModule = ({ currentUser }) => {
  const [messages, setMessages] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [selectedMsg, setSelectedMsg] = useState(null);
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("all"); // "all" | "direct" | "broadcast" | "unread"
  const [loading, setLoading] = useState(true);
  const [showNewMsg, setShowNewMsg] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  // Audio player mutual exclusion state
  const [activeAudioId, setActiveAudioId] = useState(null);

  // Composer reply state
  const [replyText, setReplyText] = useState("");
  const [isVoiceMode, setIsVoiceMode] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [replyError, setReplyError] = useState("");

  const threadRef = useRef(null);

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [msgRes, contactRes, unreadRes] = await Promise.allSettled([
        getMessages({ search }),
        getContacts(),
        getUnreadCount(),
      ]);
      if (msgRes.status === "fulfilled") setMessages(msgRes.value?.data || []);
      if (contactRes.status === "fulfilled") setContacts(contactRes.value?.data || []);
      if (unreadRes.status === "fulfilled") setUnreadCount(unreadRes.value?.count || 0);
    } catch (err) {
      console.error("[Messaging] Fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Real-time socket listener
  useEffect(() => {
    const handler = () => {
      fetchData(true);
      queryClient.invalidateQueries({ queryKey: ["unreadCount"] });
    };
    socket.on("company.message.created", handler);
    socket.on("unreadCountUpdated", handler);
    return () => {
      socket.off("company.message.created", handler);
      socket.off("unreadCountUpdated", handler);
    };
  }, [fetchData]);

  // Auto-scroll on new message or conversation select
  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [selectedMsg, messages]);

  const getSenderName = (msg) => {
    if (!msg?.sender) return "Organization Staff";
    if (typeof msg.sender === "object") return msg.sender.fullName || msg.sender.email || "Staff";
    return "Staff";
  };

  const getRecipientLabel = (msg) => {
    if (msg.recipientType === "all_admins") return "All Admins (Broadcast)";
    if (msg.recipientType === "all_super_admins") return "All Super Admins";
    if (msg.recipient && typeof msg.recipient === "object") return msg.recipient.fullName || "Direct Contact";
    return "Direct Message";
  };

  const isMine = (msg) => {
    if (!msg) return false;
    const senderId = typeof msg.sender === "object" ? msg.sender?._id : msg.sender;
    if (!senderId || !currentUser?._id) return false;
    return senderId.toString() === currentUser._id.toString();
  };

  // Grouping & filtering
  const topLevel = messages.filter((m) => !m.parentId);
  const replies = (parentId) => messages.filter((m) => m.parentId === parentId);

  const isUnread = (msg) => {
    if (!msg) return false;
    const currentUserId = currentUser?._id?.toString();

    // Check parent message
    if (!isMine(msg)) {
      if (msg.recipientType === "all_admins" || msg.recipientType === "all_super_admins") {
        if (!msg.readBy?.some((r) => r?.userId?.toString() === currentUserId)) return true;
      } else {
        const recipientId = (typeof msg.recipient === "object" ? msg.recipient?._id : msg.recipient)?.toString();
        if (recipientId === currentUserId && !msg.isRead) return true;
      }
    }

    // Check replies in this thread
    const threadReplies = replies(msg._id);
    for (const r of threadReplies) {
      const rSenderId = (typeof r.sender === "object" ? r.sender?._id : r.sender)?.toString();
      if (rSenderId === currentUserId) continue; // Skip own replies
      if (r.recipientType === "all_admins" || r.recipientType === "all_super_admins") {
        if (!r.readBy?.some((rb) => rb?.userId?.toString() === currentUserId)) return true;
      } else {
        const rRecipientId = (typeof r.recipient === "object" ? r.recipient?._id : r.recipient)?.toString();
        if (rRecipientId === currentUserId && !r.isRead) return true;
      }
    }
    return false;
  };

  const handleSelect = async (msg) => {
    if (!msg) return;
    setSelectedMsg(msg);
    setIsVoiceMode(false);
    setReplyText("");
    setReplyError("");

    if (isUnread(msg)) {
      try {
        await markAsRead(msg._id);
        queryClient.invalidateQueries({ queryKey: ["unreadCount"] });
        fetchData(true);
      } catch (err) {
        console.error("Failed to mark as read:", err);
      }
    }
  };

  const filteredMessages = topLevel.filter((m) => {
    // Search
    if (search.trim()) {
      const q = search.toLowerCase();
      const matchBody = m.body?.toLowerCase().includes(q);
      const matchSubject = m.subject?.toLowerCase().includes(q);
      const matchSender = getSenderName(m).toLowerCase().includes(q);
      if (!matchBody && !matchSubject && !matchSender) return false;
    }

    // Filter type
    if (filterType === "direct") return m.recipientType === "direct";
    if (filterType === "broadcast") return m.recipientType !== "direct";
    if (filterType === "unread") return isUnread(m);
    return true;
  });

  const selectedReplies = selectedMsg ? replies(selectedMsg._id) : [];

  // Handle Reply submission
  const handleSendReplyText = async () => {
    if (!replyText.trim() || !selectedMsg) return;
    setSendingReply(true);
    setReplyError("");
    try {
      const recipientId =
        selectedMsg.sender?._id !== undefined
          ? selectedMsg.sender._id
          : selectedMsg.sender;

      await sendMessage({
        recipientId,
        recipientType: "direct",
        subject: selectedMsg.subject ? `Re: ${selectedMsg.subject}` : "",
        body: replyText,
        parentId: selectedMsg._id,
      });
      setReplyText("");
      queryClient.invalidateQueries({ queryKey: ["unreadCount"] });
      fetchData(true);
    } catch (err) {
      setReplyError(err.response?.data?.message || "Failed to deliver reply");
    } finally {
      setSendingReply(false);
    }
  };

  const handleSendReplyVoice = async (blob, duration, mimeType) => {
    if (!selectedMsg) return;
    setSendingReply(true);
    setReplyError("");
    try {
      const recipientId =
        selectedMsg.sender?._id !== undefined
          ? selectedMsg.sender._id
          : selectedMsg.sender;

      await sendVoiceMessage({
        recipientId,
        recipientType: "direct",
        subject: selectedMsg.subject ? `Re: ${selectedMsg.subject}` : "",
        body: "[Voice Message]",
        audioBlob: blob,
        audioDuration: duration,
        audioMimeType: mimeType,
        parentId: selectedMsg._id,
      });
      setIsVoiceMode(false);
      queryClient.invalidateQueries({ queryKey: ["unreadCount"] });
      fetchData(true);
    } catch (err) {
      setReplyError(err.response?.data?.message || "Failed to upload voice reply");
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-170px)] min-h-[580px] bg-slate-950 rounded-3xl border border-slate-800/80 overflow-hidden shadow-2xl">
      {/* ─── LEFT COLUMN: Conversations List ──────────────────────── */}
      <div
        className={`${
          selectedMsg ? "hidden md:flex" : "flex"
        } w-full md:w-80 lg:w-96 flex-shrink-0 flex-col border-r border-slate-800 bg-slate-900/90`}
      >
        {/* Workspace Top Header */}
        <div className="p-5 border-b border-slate-800/80 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-indigo-600/15 text-indigo-400 flex items-center justify-center border border-indigo-500/20">
                <MessageSquare size={16} />
              </div>
              <h2 className="text-sm font-black text-slate-100 tracking-tight">Conversations</h2>
              {unreadCount > 0 && (
                <span className="min-w-[19px] h-[19px] px-1 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shadow-sm">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => fetchData(true)}
                className="w-8 h-8 rounded-xl bg-slate-800/80 hover:bg-slate-700 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
                title="Sync messages"
              >
                <RefreshCw size={13} className={loading ? "animate-spin text-indigo-400" : ""} />
              </button>
              <button
                onClick={() => setShowNewMsg(true)}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all flex items-center gap-1 shadow-md shadow-indigo-600/20"
                title="New Message"
              >
                <Plus size={14} /> New
              </button>
            </div>
          </div>

          {/* Search bar */}
          <div className="relative">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations..."
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs placeholder-slate-500 outline-none focus:border-indigo-500 transition-colors"
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 custom-scrollbar text-[11px] font-bold">
            {[
              { id: "all", label: "All" },
              { id: "direct", label: "Direct" },
              { id: "broadcast", label: "Broadcasts" },
              { id: "unread", label: "Unread" }
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setFilterType(f.id)}
                className={`px-3 py-1 rounded-xl transition-all whitespace-nowrap ${
                  filterType === f.id
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "bg-slate-800/60 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-850">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-48 gap-3">
              <Loader2 size={24} className="animate-spin text-indigo-400" />
              <p className="text-xs text-slate-500 font-medium">Loading conversations...</p>
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 p-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-slate-800/50 flex items-center justify-center text-slate-600 mb-2">
                <MessageSquare size={22} />
              </div>
              <p className="text-xs text-slate-400 font-bold mb-1">No conversations found</p>
              <p className="text-[11px] text-slate-500 max-w-xs">
                {search ? "No threads match your current search." : "Start a new communication thread to begin."}
              </p>
            </div>
          ) : (
            filteredMessages.map((msg) => {
              const unread = isUnread(msg);
              const mine = isMine(msg);
              const replyCount = replies(msg._id).length;
              const isSelected = selectedMsg?._id === msg._id;
              const isBroadcast = msg.recipientType === "all_admins" || msg.recipientType === "all_super_admins";

              return (
                <button
                  key={msg._id}
                  onClick={() => handleSelect(msg)}
                  className={`w-full text-left p-4 transition-all relative flex items-start gap-3.5 ${
                    isSelected
                      ? "bg-indigo-950/40 border-l-4 border-l-indigo-500"
                      : "hover:bg-slate-800/40 border-l-4 border-l-transparent"
                  }`}
                >
                  {/* Avatar */}
                  <div
                    className={`w-10 h-10 rounded-2xl flex-shrink-0 flex items-center justify-center text-xs font-black shadow-sm ${
                      isBroadcast
                        ? "bg-amber-500/15 text-amber-400 border border-amber-500/20"
                        : mine
                        ? "bg-indigo-500/15 text-indigo-400 border border-indigo-500/20"
                        : "bg-slate-800 text-slate-200 border border-slate-700"
                    }`}
                  >
                    {isBroadcast ? (
                      <Megaphone size={15} />
                    ) : (
                      getSenderName(msg).charAt(0).toUpperCase()
                    )}
                  </div>

                  {/* Conversation Body Snippet */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <p className={`text-xs font-bold truncate ${unread ? "text-slate-100 font-black" : "text-slate-300"}`}>
                        {mine ? `To: ${getRecipientLabel(msg)}` : getSenderName(msg)}
                      </p>
                      <span className="text-[10px] text-slate-500 font-mono flex-shrink-0">
                        {formatTime(msg.createdAt)}
                      </span>
                    </div>

                    {msg.subject && (
                      <p className={`text-[11px] truncate mb-0.5 ${unread ? "text-slate-200 font-bold" : "text-slate-400"}`}>
                        {msg.subject}
                      </p>
                    )}

                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      {msg.messageType === "voice" ? (
                        <span className="inline-flex items-center gap-1 text-indigo-400 font-medium">
                          <Mic size={12} /> Voice message ({formatSeconds(msg.audioDuration || 0)})
                        </span>
                      ) : (
                        <span className="truncate">{msg.body}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 mt-2">
                      {unread && (
                        <span className="w-2 h-2 rounded-full bg-indigo-500 flex-shrink-0 animate-pulse" />
                      )}
                      {isBroadcast && (
                        <span className="text-[9px] font-black text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded-md border border-amber-500/20 uppercase tracking-wider">
                          Broadcast
                        </span>
                      )}
                      {replyCount > 0 && (
                        <span className="text-[10px] text-slate-500">
                          {replyCount} repl{replyCount > 1 ? "ies" : "y"}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* ─── RIGHT COLUMN: Active Chat Thread ─────────────────────── */}
      <div
        className={`${
          !selectedMsg ? "hidden md:flex" : "flex"
        } flex-1 flex-col min-w-0 bg-slate-950 relative`}
      >
        {!selectedMsg ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center p-8">
            <div className="w-16 h-16 rounded-3xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-600 shadow-inner">
              <MessageSquare size={32} />
            </div>
            <div>
              <p className="text-base font-black text-slate-300 mb-1">Select a conversation</p>
              <p className="text-xs text-slate-500 max-w-sm">
                Choose a conversation from the left workspace or initiate a new internal thread.
              </p>
            </div>
            <button
              onClick={() => setShowNewMsg(true)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-500 transition-all shadow-lg shadow-indigo-600/30"
            >
              <Plus size={15} /> Start Conversation
            </button>
          </div>
        ) : (
          <>
            {/* Conversation Header */}
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800/80 bg-slate-900/95 sticky top-0 z-10 backdrop-blur-md">
              <div className="flex items-center gap-3 min-w-0">
                {/* Mobile Back Button */}
                <button
                  onClick={() => setSelectedMsg(null)}
                  className="md:hidden w-8 h-8 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-center hover:bg-slate-700 transition-colors"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft size={16} />
                </button>

                {/* Avatar with status indicator */}
                <div className="relative">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-400 flex items-center justify-center text-sm font-black">
                    {selectedMsg.recipientType === "all_admins" ? (
                      <Megaphone size={16} />
                    ) : (
                      getSenderName(selectedMsg).charAt(0).toUpperCase()
                    )}
                  </div>
                  <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-slate-900" />
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-black text-slate-100 truncate">
                      {selectedMsg.recipientType === "all_admins"
                        ? "Company Broadcast"
                        : getSenderName(selectedMsg)}
                    </h3>
                    {selectedMsg.sender?.role && <RoleBadge role={selectedMsg.sender.role} />}
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">
                    {selectedMsg.recipientType === "all_admins"
                      ? "Broadcast message dispatched to all company administrators"
                      : `To: ${getRecipientLabel(selectedMsg)}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 font-mono hidden sm:flex items-center gap-1">
                  <Clock size={12} />
                  {formatDateSeparator(selectedMsg.createdAt)}
                </span>
                <button
                  onClick={() => setSelectedMsg(null)}
                  className="hidden md:flex w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 items-center justify-center text-slate-400 hover:text-white transition-colors"
                  title="Close thread"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Conversation Messages Thread */}
            <div ref={threadRef} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
              {/* Date Separator */}
              <div className="flex items-center justify-center my-2">
                <span className="px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-[10px] font-mono font-bold text-slate-500 uppercase tracking-widest">
                  {formatDateSeparator(selectedMsg.createdAt)}
                </span>
              </div>

              {/* Top-level original message */}
              <MessageBubble
                msg={selectedMsg}
                isMine={isMine(selectedMsg)}
                activeAudioId={activeAudioId}
                setActiveAudioId={setActiveAudioId}
              />

              {/* Thread Replies */}
              {selectedReplies.map((reply) => (
                <MessageBubble
                  key={reply._id}
                  msg={reply}
                  isMine={isMine(reply)}
                  isReply
                  activeAudioId={activeAudioId}
                  setActiveAudioId={setActiveAudioId}
                />
              ))}
            </div>

            {/* Bottom Composer */}
            <div className="border-t border-slate-800 bg-slate-900/90 p-4">
              {replyError && (
                <div className="mb-2 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400 flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{replyError}</span>
                </div>
              )}

              {isVoiceMode ? (
                <div className="space-y-2">
                  <div className="flex justify-between items-center text-xs text-slate-400 font-bold px-1">
                    <span>Record Voice Reply</span>
                    <button
                      onClick={() => setIsVoiceMode(false)}
                      className="text-indigo-400 hover:text-indigo-300 text-xs underline"
                    >
                      Switch back to text
                    </button>
                  </div>
                  <VoiceRecorder
                    onRecorded={(blob, duration, mimeType) => handleSendReplyVoice(blob, duration, mimeType)}
                    onCancel={() => setIsVoiceMode(false)}
                  />
                </div>
              ) : (
                <div className="flex items-end gap-2.5">
                  {/* Voice recording activator */}
                  <button
                    type="button"
                    onClick={() => setIsVoiceMode(true)}
                    className="w-11 h-11 rounded-2xl bg-slate-800 border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-700 flex items-center justify-center transition-colors shadow-sm shrink-0"
                    title="Record voice note"
                  >
                    <Mic size={18} />
                  </button>

                  {/* Textarea */}
                  <div className="flex-1 relative">
                    <textarea
                      rows={1}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Write your message here... (Enter to send, Shift+Enter for newline)"
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleSendReplyText();
                        }
                      }}
                      className="w-full px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800 text-slate-100 text-sm placeholder-slate-500 outline-none focus:border-indigo-500 transition-colors resize-none max-h-32"
                    />
                  </div>

                  {/* Send Button */}
                  <button
                    onClick={handleSendReplyText}
                    disabled={sendingReply || !replyText.trim()}
                    className="w-11 h-11 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center transition-all disabled:opacity-40 shadow-lg shadow-indigo-600/30 shrink-0 active:scale-95"
                    aria-label="Send reply"
                  >
                    {sendingReply ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* New Message Modal */}
      {showNewMsg && (
        <NewMessageModal
          currentUser={currentUser}
          contacts={contacts}
          onClose={() => setShowNewMsg(false)}
          onSent={() => fetchData(true)}
        />
      )}
    </div>
  );
};

export default CompanyMessagingModule;
