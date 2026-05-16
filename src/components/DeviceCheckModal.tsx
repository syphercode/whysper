import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import {
  X,
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  Volume2,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  RefreshCw
} from 'lucide-react';

const PREF_AUDIO_IN_KEY = 'sc_audio_input';
const PREF_VIDEO_IN_KEY = 'sc_video_input';
const PREF_AUDIO_OUT_KEY = 'sc_audio_output';

interface Props {
  onClose: () => void;
  /** Optional CTA shown at the bottom-right after a successful test. */
  proceedLabel?: string;
  onProceed?: () => void;
}

type DeviceState = 'idle' | 'requesting' | 'ready' | 'denied' | 'error';

export function DeviceCheckModal({ onClose, proceedLabel, onProceed }: Props) {
  const toast = useStore((s) => s.toast);

  const [state, setState] = useState<DeviceState>('idle');
  const [error, setError] = useState<string | null>(null);

  const [audioIns, setAudioIns] = useState<MediaDeviceInfo[]>([]);
  const [videoIns, setVideoIns] = useState<MediaDeviceInfo[]>([]);
  const [audioOuts, setAudioOuts] = useState<MediaDeviceInfo[]>([]);

  const [audioInId, setAudioInId] = useState<string>(() => localStorage.getItem(PREF_AUDIO_IN_KEY) ?? '');
  const [videoInId, setVideoInId] = useState<string>(() => localStorage.getItem(PREF_VIDEO_IN_KEY) ?? '');
  const [audioOutId, setAudioOutId] = useState<string>(() => localStorage.getItem(PREF_AUDIO_OUT_KEY) ?? '');

  const [camOn, setCamOn] = useState(true);
  const [micLevel, setMicLevel] = useState(0); // 0..1
  const [speakerPlaying, setSpeakerPlaying] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  // Set selected output on the audio element when supported.
  const supportsSinkId =
    typeof window !== 'undefined' &&
    typeof (HTMLAudioElement.prototype as any).setSinkId === 'function';

  function stopStream() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    setMicLevel(0);
  }

  async function refreshDeviceList() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setAudioIns(list.filter((d) => d.kind === 'audioinput'));
      setVideoIns(list.filter((d) => d.kind === 'videoinput'));
      setAudioOuts(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // ignore — handled by getUserMedia error path
    }
  }

  async function startProbe(opts: { audioId?: string; videoId?: string; videoOn: boolean }) {
    stopStream();
    setState('requesting');
    setError(null);

    const constraints: MediaStreamConstraints = {
      audio: opts.audioId ? { deviceId: { exact: opts.audioId } } : true,
      video: opts.videoOn
        ? opts.videoId
          ? { deviceId: { exact: opts.videoId } }
          : true
        : false
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current && opts.videoOn) {
        videoRef.current.srcObject = stream;
      }

      // Now that we have permission, the device labels become available.
      await refreshDeviceList();

      // If we didn't have a preferred id yet, lock in what we actually got
      // so the <select> reflects the device the OS chose for us.
      const audioTrack = stream.getAudioTracks()[0];
      const videoTrack = stream.getVideoTracks()[0];
      if (audioTrack) {
        const id = audioTrack.getSettings().deviceId;
        if (id) setAudioInId((cur) => cur || id);
      }
      if (videoTrack) {
        const id = videoTrack.getSettings().deviceId;
        if (id) setVideoInId((cur) => cur || id);
      }

      // Wire up the mic meter using AnalyserNode.
      if (audioTrack) {
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const src = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        src.connect(analyser);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        const buf = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          // RMS deviation from 128 (silence) → 0..~1
          let sum = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / buf.length);
          // Smooth scaling so quiet speech reads visible movement
          setMicLevel(Math.min(1, rms * 3));
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      }

      setState('ready');
    } catch (err: any) {
      const name = err?.name as string | undefined;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setState('denied');
        setError(
          'Your browser blocked camera/microphone access. Allow access in the site permissions and click Retry.'
        );
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setState('error');
        setError('No matching camera or microphone was found.');
      } else {
        setState('error');
        setError(err?.message || 'Could not access devices.');
      }
    }
  }

  useEffect(() => {
    startProbe({ audioId: audioInId || undefined, videoId: videoInId || undefined, videoOn: true });
    const onChange = () => refreshDeviceList();
    navigator.mediaDevices.addEventListener?.('devicechange', onChange);
    return () => {
      navigator.mediaDevices.removeEventListener?.('devicechange', onChange);
      stopStream();
    };
    // Intentionally empty deps — restart is triggered by explicit handlers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onAudioPick(id: string) {
    setAudioInId(id);
    await startProbe({ audioId: id, videoId: videoInId || undefined, videoOn: camOn });
  }
  async function onVideoPick(id: string) {
    setVideoInId(id);
    await startProbe({ audioId: audioInId || undefined, videoId: id, videoOn: camOn });
  }
  async function toggleCam() {
    const next = !camOn;
    setCamOn(next);
    await startProbe({ audioId: audioInId || undefined, videoId: videoInId || undefined, videoOn: next });
  }
  async function onOutputPick(id: string) {
    setAudioOutId(id);
    if (audioElRef.current && supportsSinkId) {
      try {
        await (audioElRef.current as any).setSinkId(id);
      } catch (e: any) {
        toast('warn', e?.message || 'Could not switch audio output');
      }
    }
  }

  async function playTestTone() {
    if (speakerPlaying) return;
    setSpeakerPlaying(true);
    try {
      // Render a 1.5s 440Hz tone with a soft envelope to an MP3-friendly PCM blob.
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const offline = new (window.OfflineAudioContext || (window as any).webkitOfflineAudioContext)(
        1,
        ctx.sampleRate * 1.5,
        ctx.sampleRate
      );
      const osc = offline.createOscillator();
      const gain = offline.createGain();
      osc.frequency.value = 440;
      gain.gain.setValueAtTime(0, 0);
      gain.gain.linearRampToValueAtTime(0.25, 0.08);
      gain.gain.linearRampToValueAtTime(0.25, 1.4);
      gain.gain.linearRampToValueAtTime(0, 1.5);
      osc.connect(gain).connect(offline.destination);
      osc.start();
      osc.stop(1.5);
      const buffer = await offline.startRendering();

      const wav = audioBufferToWav(buffer);
      const blob = new Blob([wav], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);

      if (!audioElRef.current) audioElRef.current = new Audio();
      const el = audioElRef.current;
      el.src = url;
      if (audioOutId && supportsSinkId) {
        try {
          await (el as any).setSinkId(audioOutId);
        } catch {
          /* fall back to default */
        }
      }
      el.onended = () => {
        URL.revokeObjectURL(url);
        setSpeakerPlaying(false);
      };
      el.onerror = () => {
        URL.revokeObjectURL(url);
        setSpeakerPlaying(false);
      };
      await el.play();
      await ctx.close();
    } catch (e: any) {
      setSpeakerPlaying(false);
      toast('error', e?.message || 'Could not play test tone');
    }
  }

  function save() {
    if (audioInId) localStorage.setItem(PREF_AUDIO_IN_KEY, audioInId);
    if (videoInId) localStorage.setItem(PREF_VIDEO_IN_KEY, videoInId);
    if (audioOutId) localStorage.setItem(PREF_AUDIO_OUT_KEY, audioOutId);
  }

  function saveAndClose() {
    save();
    onClose();
  }

  function saveAndProceed() {
    save();
    onProceed?.();
    onClose();
  }

  const meterPct = Math.round(micLevel * 100);
  const meterColor =
    micLevel < 0.04 ? 'bg-sj-panel3' : micLevel > 0.85 ? 'bg-sj-danger' : 'bg-sj-success';
  const micHealthy = state === 'ready' && micLevel > 0.02;
  const camHealthy = state === 'ready' && camOn && !!streamRef.current?.getVideoTracks()[0]?.enabled;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 animate-fadeIn"
      onClick={saveAndClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[90vh] bg-sj-panel border border-sj-border rounded-lg shadow-pop flex flex-col overflow-hidden"
      >
        <header className="flex items-center justify-between px-4 py-3 border-b border-sj-border">
          <div>
            <h2 className="font-display font-semibold text-base">Relay check</h2>
            <p className="text-[11px] text-sj-dim mt-0.5">
              Verify your camera, microphone, and speakers before joining the call.
            </p>
          </div>
          <button
            onClick={saveAndClose}
            className="p-1.5 rounded text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Camera */}
          <section className="flex flex-col">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px] uppercase tracking-wide text-sj-dim">Camera</span>
              {camHealthy && <CheckCircle2 size={12} className="text-sj-success" />}
            </div>
            <div className="aspect-video bg-black rounded border border-sj-border relative overflow-hidden">
              {camOn ? (
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover -scale-x-100"
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-sj-dim text-xs">
                  Camera off
                </div>
              )}
              {state === 'requesting' && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-sj-muted text-xs gap-1.5">
                  <Loader2 size={14} className="animate-spin" /> Connecting…
                </div>
              )}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <select
                value={videoInId}
                onChange={(e) => onVideoPick(e.target.value)}
                disabled={!camOn || state === 'denied'}
                className="flex-1 min-w-0 bg-sj-ink border border-sj-border rounded px-2 py-1.5 text-sm focus:border-sj-crimson focus:outline-none disabled:opacity-50"
              >
                {videoIns.length === 0 && <option value="">No cameras detected</option>}
                {videoIns.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${d.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
              <button
                onClick={toggleCam}
                className="px-2.5 py-1.5 text-xs rounded border border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2 inline-flex items-center gap-1.5"
                title={camOn ? 'Stop camera' : 'Start camera'}
              >
                {camOn ? <VideoIcon size={13} /> : <VideoOff size={13} />}
                {camOn ? 'On' : 'Off'}
              </button>
            </div>
          </section>

          {/* Mic */}
          <section className="flex flex-col">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px] uppercase tracking-wide text-sj-dim">Microphone</span>
              {micHealthy && <CheckCircle2 size={12} className="text-sj-success" />}
            </div>
            <div className="rounded border border-sj-border bg-sj-ink p-3">
              <div className="flex items-center gap-2 text-sm text-sj-muted">
                {micLevel > 0.02 ? (
                  <Mic size={14} className="text-sj-success" />
                ) : (
                  <MicOff size={14} className="text-sj-dim" />
                )}
                <span>
                  {state === 'requesting'
                    ? 'Listening…'
                    : micLevel > 0.02
                    ? 'Speak — we hear you'
                    : 'Say something to test'}
                </span>
                <span className="ml-auto font-mono text-[10px] text-sj-dim">{meterPct}%</span>
              </div>
              <div className="mt-2 h-2 bg-sj-panel2 rounded overflow-hidden">
                <div
                  className={`h-full transition-all ${meterColor}`}
                  style={{ width: `${meterPct}%` }}
                />
              </div>
            </div>
            <div className="mt-2">
              <select
                value={audioInId}
                onChange={(e) => onAudioPick(e.target.value)}
                disabled={state === 'denied'}
                className="w-full bg-sj-ink border border-sj-border rounded px-2 py-1.5 text-sm focus:border-sj-crimson focus:outline-none disabled:opacity-50"
              >
                {audioIns.length === 0 && <option value="">No microphones detected</option>}
                {audioIns.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* Speakers */}
          <section className="md:col-span-2 flex flex-col">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px] uppercase tracking-wide text-sj-dim">Speakers</span>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={audioOutId}
                onChange={(e) => onOutputPick(e.target.value)}
                disabled={!supportsSinkId || audioOuts.length === 0}
                className="flex-1 min-w-0 bg-sj-ink border border-sj-border rounded px-2 py-1.5 text-sm focus:border-sj-crimson focus:outline-none disabled:opacity-50"
              >
                {!supportsSinkId && <option value="">System default (browser does not allow switching)</option>}
                {supportsSinkId && audioOuts.length === 0 && <option value="">No speakers detected</option>}
                {supportsSinkId &&
                  audioOuts.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Output ${d.deviceId.slice(0, 6)}`}
                    </option>
                  ))}
              </select>
              <button
                onClick={playTestTone}
                disabled={speakerPlaying}
                className="px-3 py-1.5 text-sm rounded bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {speakerPlaying ? <Loader2 size={13} className="animate-spin" /> : <Volume2 size={13} />}
                {speakerPlaying ? 'Playing…' : 'Play test tone'}
              </button>
            </div>
            {!supportsSinkId && (
              <p className="mt-1.5 text-[11px] text-sj-dim">
                Your browser doesn't expose speaker selection. The tone will play through the system default output.
              </p>
            )}
          </section>

          {/* Errors / permission denied */}
          {(state === 'denied' || state === 'error') && error && (
            <div className="md:col-span-2 rounded border border-amber-700/50 bg-amber-900/20 text-amber-300 px-3 py-2 text-xs flex items-start gap-2">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <div className="flex-1">{error}</div>
              <button
                onClick={() =>
                  startProbe({ audioId: audioInId || undefined, videoId: videoInId || undefined, videoOn: camOn })
                }
                className="inline-flex items-center gap-1 text-amber-200 hover:text-white"
              >
                <RefreshCw size={12} /> Retry
              </button>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 px-4 py-3 border-t border-sj-border bg-sj-panel">
          <div className="text-[11px] text-sj-dim">
            Selections are saved for next time.
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={saveAndClose}
              className="px-3 py-1.5 text-sm rounded border border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
            >
              Close
            </button>
            {onProceed && (
              <button
                onClick={saveAndProceed}
                className="px-3 py-1.5 text-sm font-semibold rounded bg-sj-crimson hover:bg-sj-crimson_d text-white"
              >
                {proceedLabel ?? 'Looks good — continue'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

/**
 * Encode an AudioBuffer (mono) into a 16-bit PCM WAV in a Uint8Array.
 * Keeps the test-tone path entirely client-side with no extra assets to ship.
 */
function audioBufferToWav(buf: AudioBuffer): ArrayBuffer {
  const numCh = 1;
  const sampleRate = buf.sampleRate;
  const samples = buf.getChannelData(0);
  const bytesPerSample = 2;
  const dataLen = samples.length * bytesPerSample;
  const out = new ArrayBuffer(44 + dataLen);
  const view = new DataView(out);

  function writeStr(off: number, str: string) {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  }

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);             // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numCh * bytesPerSample, true);
  view.setUint16(32, numCh * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLen, true);

  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return out;
}
