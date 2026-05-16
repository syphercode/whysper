import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../lib/store';
import { useHuddle } from './huddle/useHuddle';
import { HuddleStage } from './huddle/HuddleStage';
import { HuddleControls } from './huddle/HuddleControls';
import { api } from '../lib/api';
import { Track } from 'livekit-client';
import { Loader2 } from 'lucide-react';
import { useMedia } from '../lib/useMedia';

const PREF_AUDIO_IN_KEY  = 'sc_audio_input';
const PREF_VIDEO_IN_KEY  = 'sc_video_input';
const PREF_AUDIO_OUT_KEY = 'sc_audio_output';

function getPref(key: string): string | undefined {
  return localStorage.getItem(key) ?? undefined;
}
function setPref(key: string, val: string | undefined) {
  if (!val) localStorage.removeItem(key);
  else localStorage.setItem(key, val);
}

export function HuddlePanel() {
  const activeHuddle = useStore(s => s.activeHuddle);
  const setActiveHuddle = useStore(s => s.setActiveHuddle);
  const setRightPanel = useStore(s => s.setRightPanel);
  const toast = useStore(s => s.toast);
  const usersById = useStore(s => s.usersById);

  const [fullscreen, setFullscreen] = useState(false);
  const isWide = useMedia('(min-width: 768px)');

  const huddleArgs = useMemo(() => {
    if (!activeHuddle) return null;
    return {
      url: activeHuddle.livekit_url,
      token: activeHuddle.token,
      startAudio: true,
      startVideo: false,
      preferredAudioInput: getPref(PREF_AUDIO_IN_KEY),
      preferredVideoInput: getPref(PREF_VIDEO_IN_KEY),
      preferredAudioOutput: getPref(PREF_AUDIO_OUT_KEY)
    };
  }, [activeHuddle?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  const h = useHuddle(huddleArgs);

  // Surface connection errors as toasts
  useEffect(() => {
    if (h.status === 'error' && h.error) toast('error', `Huddle: ${h.error}`);
  }, [h.status, h.error, toast]);

  if (!activeHuddle) return null;

  const room = h.room;
  const local = room?.localParticipant;
  const micPub  = local && Array.from(local.audioTrackPublications.values())
    .find(p => p.source === Track.Source.Microphone);
  const camPub  = local && Array.from(local.videoTrackPublications.values())
    .find(p => p.source === Track.Source.Camera);
  const screenPub = local && Array.from(local.videoTrackPublications.values())
    .find(p => p.source === Track.Source.ScreenShare);

  const micOn = !!(micPub?.track && !micPub.isMuted);
  const camOn = !!(camPub?.track && !camPub.isMuted);
  const screenOn = !!(screenPub?.track && !screenPub.isMuted);
  const handUp = !!(local && h.handsUp.has(local.identity));

  const activeAudioIn  = (room as any)?.options?.audioCaptureDefaults?.deviceId as string | undefined;
  const activeVideoIn  = (room as any)?.options?.videoCaptureDefaults?.deviceId as string | undefined;
  const activeAudioOut = (room as any)?.audioOutput?.deviceId as string | undefined;

  // Promote tile order: local first, then active-speaker order, then by identity.
  const participants = h.getParticipants().slice().sort((a, b) => {
    const al = h.isLocal(a) ? 0 : 1;
    const bl = h.isLocal(b) ? 0 : 1;
    if (al !== bl) return al - bl;
    const aActive = h.activeSpeakers.has(a.identity) ? 0 : 1;
    const bActive = h.activeSpeakers.has(b.identity) ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return (a.identity || '').localeCompare(b.identity || '');
  });
  const screenSharer = h.getScreenShareParticipant();

  // Replace LiveKit's default participant.name (= display_name at token time) with
  // our workspace directory lookup so names reflect renames + match the rest of the UI.
  // We pass the resolved name down via the `label` prop indirectly: by patching here.
  participants.forEach(p => {
    const u = usersById[p.identity];
    if (u && u.display_name && p.name !== u.display_name) {
      // mutate is fine — LiveKit's name is just a string
      (p as any).name = u.display_name;
    }
  });

  async function endForEveryone() {
    if (!activeHuddle) return;
    try {
      await api(`/api/huddles/${activeHuddle.huddle_id}/end`, { method: 'POST' });
      // The server emits huddle:ended; we'll also leave here.
      await h.leave();
      setActiveHuddle(null);
    } catch (e: any) {
      if (e.payload?.error === 'forbidden') toast('error', 'Only the person who started the huddle can end it for everyone.');
      else toast('error', e.payload?.error || 'Could not end huddle');
    }
  }

  async function justLeave() {
    await h.leave();
    setActiveHuddle(null);
  }

  function toggleFullscreen() {
    setFullscreen(f => !f);
    if (!fullscreen) {
      // when expanding from panel, also hide right panel chrome behind the overlay
    } else {
      // collapsing back — make sure right panel still shows huddle
      setRightPanel('huddle');
    }
  }

  const statusLabel =
    h.status === 'connecting' ? 'Connecting…' :
    h.status === 'reconnecting' ? 'Reconnecting…' :
    h.status === 'error' ? (h.error ?? 'Connection error') :
    null;

  const containerClass = fullscreen
    ? 'fixed inset-0 z-40 bg-sj-ink flex flex-col'
    : 'flex-1 flex flex-col';

  return (
    <div className={containerClass}>
      {fullscreen && (
        <header className="h-12 px-4 flex items-center gap-3 border-b border-sj-border bg-sj-panel shrink-0">
          <div className="flex items-center gap-2 text-sm">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulseDot" />
            <span className="font-semibold">Huddle</span>
            <span className="text-sj-muted font-mono text-xs">{activeHuddle.room}</span>
          </div>
          {statusLabel && (
            <span className="ml-2 inline-flex items-center gap-1 text-xs text-sj-muted">
              <Loader2 size={12} className="animate-spin" /> {statusLabel}
            </span>
          )}
          <div className="ml-auto text-xs text-sj-dim">
            {participants.length} {participants.length === 1 ? 'participant' : 'participants'}
          </div>
        </header>
      )}

      {!fullscreen && statusLabel && (
        <div className="px-3 py-1.5 text-xs text-amber-300 bg-amber-900/20 border-b border-amber-700/40 flex items-center gap-2">
          <Loader2 size={12} className="animate-spin" /> {statusLabel}
        </div>
      )}

      <HuddleStage
        participants={participants}
        activeSpeakers={h.activeSpeakers}
        handsUp={h.handsUp}
        reactions={h.reactions}
        isLocal={h.isLocal}
        screenSharer={screenSharer}
        compact={!fullscreen && !isWide}
      />

      <HuddleControls
        micOn={micOn}
        camOn={camOn}
        screenOn={screenOn}
        handUp={handUp}
        fullscreen={fullscreen}
        devices={h.devices}
        activeAudioInput={activeAudioIn}
        activeVideoInput={activeVideoIn}
        activeAudioOutput={activeAudioOut}
        onMic={(on) => h.setMicEnabled(on)}
        onCam={(on) => h.setCamEnabled(on)}
        onScreen={(on) => h.setScreenShareEnabled(on)}
        onHand={(up) => h.setHandRaised(up)}
        onReact={(emoji) => h.sendReaction(emoji)}
        onLeave={justLeave}
        onToggleFullscreen={toggleFullscreen}
        onAudioInput={(id) => { setPref(PREF_AUDIO_IN_KEY, id); h.switchAudioInput(id); }}
        onVideoInput={(id) => { setPref(PREF_VIDEO_IN_KEY, id); h.switchVideoInput(id); }}
        onAudioOutput={(id) => { setPref(PREF_AUDIO_OUT_KEY, id); h.switchAudioOutput(id); }}
      />

      {fullscreen && (
        <div className="px-4 py-2 text-[11px] text-sj-dim border-t border-sj-border bg-sj-panel flex items-center justify-between">
          <span>Audit-logged · LiveKit</span>
          <button
            onClick={endForEveryone}
            className="text-sj-crimson hover:underline"
          >
            End huddle for everyone
          </button>
        </div>
      )}
    </div>
  );
}
