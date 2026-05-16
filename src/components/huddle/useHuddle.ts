import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Room, RoomEvent, RemoteParticipant, Track, ConnectionState,
  LocalParticipant, Participant, RemoteTrackPublication, LocalTrackPublication,
  DataPacket_Kind
} from 'livekit-client';

export type HuddleStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';

export interface ReactionEvent {
  id: number;
  identity: string;
  emoji: string;
  at: number;
}

export interface UseHuddleArgs {
  url: string;
  token: string;
  /** Default device IDs (loaded from prefs) */
  preferredAudioInput?: string;
  preferredVideoInput?: string;
  preferredAudioOutput?: string;
  /** Initial publish state */
  startAudio?: boolean;
  startVideo?: boolean;
}

const REACTION_TTL_MS = 3000;

interface DataMessage {
  kind: 'reaction' | 'hand';
  emoji?: string;
  up?: boolean;
}

let reactionSeq = 0;

export function useHuddle(args: UseHuddleArgs | null) {
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState<HuddleStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [activeSpeakers, setActiveSpeakers] = useState<Set<string>>(new Set());
  const [handsUp, setHandsUp] = useState<Set<string>>(new Set());
  const [reactions, setReactions] = useState<ReactionEvent[]>([]);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  const roomRef = useRef<Room | null>(null);
  const argsRef = useRef(args);
  argsRef.current = args;

  const bump = useCallback(() => setTick(t => t + 1), []);

  function emitData(payload: DataMessage) {
    const r = roomRef.current;
    if (!r || r.state !== ConnectionState.Connected) return;
    const enc = new TextEncoder();
    r.localParticipant.publishData(enc.encode(JSON.stringify(payload)), { reliable: true, topic: 'sc' })
      .catch(() => { /* swallow — best-effort */ });
  }

  const setMicEnabled = useCallback(async (on: boolean) => {
    const r = roomRef.current;
    if (!r) return;
    try { await r.localParticipant.setMicrophoneEnabled(on); }
    catch (e) { /* swallow — UI will reflect false state */ }
    bump();
  }, [bump]);

  const setCamEnabled = useCallback(async (on: boolean) => {
    const r = roomRef.current;
    if (!r) return;
    try { await r.localParticipant.setCameraEnabled(on); }
    catch (e) { /* swallow */ }
    bump();
  }, [bump]);

  const setScreenShareEnabled = useCallback(async (on: boolean) => {
    const r = roomRef.current;
    if (!r) return;
    try { await r.localParticipant.setScreenShareEnabled(on, { audio: true }); }
    catch (e) { /* user-cancel is common — ignore */ }
    bump();
  }, [bump]);

  const setHandRaised = useCallback((up: boolean) => {
    const r = roomRef.current;
    if (!r) return;
    const id = r.localParticipant.identity;
    setHandsUp(prev => {
      const next = new Set(prev);
      if (up) next.add(id); else next.delete(id);
      return next;
    });
    emitData({ kind: 'hand', up });
  }, []);

  const sendReaction = useCallback((emoji: string) => {
    const r = roomRef.current;
    if (!r) return;
    const id = r.localParticipant.identity;
    const ev: ReactionEvent = { id: ++reactionSeq, identity: id, emoji, at: Date.now() };
    setReactions(prev => [...prev, ev]);
    emitData({ kind: 'reaction', emoji });
  }, []);

  const switchAudioInput  = useCallback(async (deviceId: string) => {
    await roomRef.current?.switchActiveDevice('audioinput', deviceId);
    bump();
  }, [bump]);
  const switchVideoInput  = useCallback(async (deviceId: string) => {
    await roomRef.current?.switchActiveDevice('videoinput', deviceId);
    bump();
  }, [bump]);
  const switchAudioOutput = useCallback(async (deviceId: string) => {
    await roomRef.current?.switchActiveDevice('audiooutput', deviceId);
    bump();
  }, [bump]);

  const leave = useCallback(async () => {
    const r = roomRef.current;
    if (!r) return;
    await r.disconnect();
    setStatus('disconnected');
  }, []);

  useEffect(() => {
    if (!args) return;
    let cancelled = false;

    const r = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: {
        deviceId: args.preferredVideoInput,
        resolution: { width: 1280, height: 720, frameRate: 24 }
      },
      audioCaptureDefaults: { deviceId: args.preferredAudioInput }
    });
    roomRef.current = r;
    setRoom(r);
    setStatus('connecting');
    setError(null);

    function refreshDevices() {
      navigator.mediaDevices?.enumerateDevices().then(d => {
        if (!cancelled) setDevices(d);
      }).catch(() => {});
    }

    function onActiveSpeakers(speakers: Participant[]) {
      setActiveSpeakers(new Set(speakers.map(s => s.identity)));
    }

    function onData(payload: Uint8Array, participant?: RemoteParticipant, _kind?: DataPacket_Kind, topic?: string) {
      if (topic !== 'sc' || !participant) return;
      try {
        const msg = JSON.parse(new TextDecoder().decode(payload)) as DataMessage;
        if (msg.kind === 'hand') {
          setHandsUp(prev => {
            const next = new Set(prev);
            if (msg.up) next.add(participant.identity); else next.delete(participant.identity);
            return next;
          });
        } else if (msg.kind === 'reaction' && msg.emoji) {
          const ev: ReactionEvent = {
            id: ++reactionSeq,
            identity: participant.identity,
            emoji: msg.emoji,
            at: Date.now()
          };
          setReactions(prev => [...prev, ev]);
        }
      } catch { /* malformed — ignore */ }
    }

    function onConnectionStateChanged(state: ConnectionState) {
      switch (state) {
        case ConnectionState.Connecting: setStatus('connecting'); break;
        case ConnectionState.Connected: setStatus('connected'); break;
        case ConnectionState.Reconnecting: setStatus('reconnecting'); break;
        case ConnectionState.Disconnected: setStatus('disconnected'); break;
      }
    }

    function onParticipantPresenceChange() {
      bump();
      refreshDevices();
    }

    r.on(RoomEvent.Connected, () => { setStatus('connected'); bump(); refreshDevices(); });
    r.on(RoomEvent.Disconnected, () => setStatus('disconnected'));
    r.on(RoomEvent.Reconnecting, () => setStatus('reconnecting'));
    r.on(RoomEvent.Reconnected, () => setStatus('connected'));
    r.on(RoomEvent.ConnectionStateChanged, onConnectionStateChanged);
    r.on(RoomEvent.ParticipantConnected, onParticipantPresenceChange);
    r.on(RoomEvent.ParticipantDisconnected, onParticipantPresenceChange);
    r.on(RoomEvent.TrackPublished, bump);
    r.on(RoomEvent.TrackUnpublished, bump);
    r.on(RoomEvent.TrackSubscribed, bump);
    r.on(RoomEvent.TrackUnsubscribed, bump);
    r.on(RoomEvent.LocalTrackPublished, bump);
    r.on(RoomEvent.LocalTrackUnpublished, bump);
    r.on(RoomEvent.TrackMuted, bump);
    r.on(RoomEvent.TrackUnmuted, bump);
    r.on(RoomEvent.ActiveSpeakersChanged, onActiveSpeakers);
    r.on(RoomEvent.DataReceived, onData);

    r.connect(args.url, args.token)
      .then(async () => {
        if (cancelled) { r.disconnect(); return; }
        if (args.startAudio) { try { await r.localParticipant.setMicrophoneEnabled(true); } catch { /* permission denied */ } }
        if (args.startVideo) { try { await r.localParticipant.setCameraEnabled(true); } catch { /* permission denied */ } }
        if (args.preferredAudioOutput && r.canPlaybackAudio) {
          try { await r.switchActiveDevice('audiooutput', args.preferredAudioOutput); } catch {}
        }
        refreshDevices();
      })
      .catch(err => {
        if (cancelled) return;
        setError(err?.message ?? 'connection_failed');
        setStatus('error');
      });

    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);

    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
      r.disconnect().catch(() => {});
      roomRef.current = null;
    };
    // We intentionally don't track args fields — connect once per huddle (token).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args?.url, args?.token]);

  // Reap stale reactions
  useEffect(() => {
    if (reactions.length === 0) return;
    const handle = window.setTimeout(() => {
      const cutoff = Date.now() - REACTION_TTL_MS;
      setReactions(prev => prev.filter(r => r.at > cutoff));
    }, REACTION_TTL_MS + 100);
    return () => window.clearTimeout(handle);
  }, [reactions]);

  function getParticipants(): Participant[] {
    const r = roomRef.current;
    if (!r) return [];
    return [r.localParticipant as Participant, ...Array.from(r.remoteParticipants.values())];
  }

  function getScreenShareParticipant(): Participant | null {
    const list = getParticipants();
    for (const p of list) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pubs = (p as any).trackPublications as Map<string, RemoteTrackPublication | LocalTrackPublication>;
      if (!pubs) continue;
      for (const pub of pubs.values()) {
        if (pub.source === Track.Source.ScreenShare && pub.track && !pub.isMuted) return p;
      }
    }
    return null;
  }

  function isLocal(p: Participant): p is LocalParticipant {
    return p === roomRef.current?.localParticipant;
  }

  return {
    room,
    status,
    error,
    devices,
    activeSpeakers,
    handsUp,
    reactions,
    tick, // re-export so consumers can include in deps if needed
    getParticipants,
    getScreenShareParticipant,
    isLocal,
    setMicEnabled,
    setCamEnabled,
    setScreenShareEnabled,
    setHandRaised,
    sendReaction,
    switchAudioInput,
    switchVideoInput,
    switchAudioOutput,
    leave
  };
}
