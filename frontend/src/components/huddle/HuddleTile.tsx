import { useEffect, useRef } from 'react';
import { Participant, Track, RemoteTrackPublication, LocalTrackPublication } from 'livekit-client';
import { Mic, MicOff, Hand } from 'lucide-react';

const TILE_HUES = ['#7c3aed', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#22d3ee'];
function tileColor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return TILE_HUES[h % TILE_HUES.length];
}

type AnyPub = RemoteTrackPublication | LocalTrackPublication;

function findPublication(p: Participant, source: Track.Source): AnyPub | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pubs = (p as any).trackPublications as Map<string, AnyPub> | undefined;
  if (!pubs) return null;
  for (const pub of pubs.values()) {
    if (pub.source === source) return pub;
  }
  return null;
}

interface Props {
  participant: Participant;
  isLocal: boolean;
  isActiveSpeaker: boolean;
  handUp: boolean;
  source?: 'camera' | 'screen';
  emoji?: string;        // floating reaction
  label?: string;
}

export function HuddleTile({ participant, isLocal, isActiveSpeaker, handUp, source = 'camera', emoji, label }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const cameraPub = findPublication(participant, source === 'screen' ? Track.Source.ScreenShare : Track.Source.Camera);
  const micPub    = findPublication(participant, Track.Source.Microphone);
  const cameraTrack = cameraPub?.track;
  const micTrack    = micPub?.track;
  const cameraMuted = !cameraPub || cameraPub.isMuted || !cameraTrack;
  const micMuted    = !micPub || micPub.isMuted || !micTrack;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (cameraTrack && !cameraMuted) {
      try { cameraTrack.attach(el); } catch { /* ignore */ }
      return () => { try { cameraTrack.detach(el); } catch {} };
    }
    return;
  }, [cameraTrack, cameraMuted]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (!isLocal && micTrack && !micMuted) {
      try { micTrack.attach(el); } catch { /* ignore */ }
      return () => { try { micTrack.detach(el); } catch {} };
    }
    return;
  }, [isLocal, micTrack, micMuted]);

  const displayName = label ?? participant.name ?? participant.identity;
  const initial = displayName?.[0]?.toUpperCase() ?? '?';

  return (
    <div className={`
      relative rounded-md overflow-hidden bg-sj-panel2 border
      ${isActiveSpeaker ? 'border-sj-success ring-2 ring-sj-success/50' : 'border-sj-border'}
      flex items-center justify-center aspect-video
    `}>
      {!cameraMuted ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div className="flex items-center justify-center">
          <div
            className="w-16 h-16 rounded-md flex items-center justify-center text-2xl font-semibold text-white"
            style={{ background: tileColor(participant.identity) }}
            aria-hidden
          >
            {initial}
          </div>
        </div>
      )}

      {/* Remote mic audio sink (auto-attached). Local must be muted to avoid feedback. */}
      {!isLocal && <audio ref={audioRef} autoPlay />}

      {/* Name + status pill */}
      <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center gap-1.5">
        <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/55 backdrop-blur-sm text-[11px] text-white max-w-[70%]">
          <span className="truncate">{displayName}{isLocal && ' (you)'}</span>
        </div>
        {micMuted ? (
          <MicOff size={13} className="text-red-300 drop-shadow" aria-label="muted" />
        ) : (
          <Mic size={13} className="text-emerald-300 drop-shadow" aria-label="unmuted" />
        )}
        {handUp && <Hand size={13} className="text-amber-300 drop-shadow ml-auto" aria-label="hand raised" />}
      </div>

      {/* Reaction overlay */}
      {emoji && (
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 text-4xl select-none animate-floatUp pointer-events-none">
          {emoji}
        </div>
      )}

      {source === 'screen' && (
        <div className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/55 backdrop-blur-sm text-[10px] uppercase tracking-wide text-white">
          Sharing
        </div>
      )}
    </div>
  );
}
