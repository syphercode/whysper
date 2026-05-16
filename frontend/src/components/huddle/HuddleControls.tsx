import { useEffect, useRef, useState } from 'react';
import {
  Mic, MicOff, Video, VideoOff, MonitorUp, MonitorOff,
  PhoneOff, ChevronDown, Hand, Smile, Maximize2, Minimize2
} from 'lucide-react';

export interface ControlsProps {
  micOn: boolean;
  camOn: boolean;
  screenOn: boolean;
  handUp: boolean;
  fullscreen: boolean;
  devices: MediaDeviceInfo[];
  activeAudioInput?: string;
  activeVideoInput?: string;
  activeAudioOutput?: string;
  onMic: (on: boolean) => void;
  onCam: (on: boolean) => void;
  onScreen: (on: boolean) => void;
  onHand: (up: boolean) => void;
  onReact: (emoji: string) => void;
  onLeave: () => void;
  onToggleFullscreen: () => void;
  onAudioInput: (id: string) => void;
  onVideoInput: (id: string) => void;
  onAudioOutput: (id: string) => void;
}

const REACTIONS = ['👍','❤️','🎉','👏','😂','😮','🤔','✅'];

function DevicePicker({ open, anchor, devices, activeAudioIn, activeVideoIn, activeAudioOut, onPickAudioIn, onPickVideoIn, onPickAudioOut, onClose }: {
  open: boolean;
  anchor: 'top' | 'bottom';
  devices: MediaDeviceInfo[];
  activeAudioIn?: string;
  activeVideoIn?: string;
  activeAudioOut?: string;
  onPickAudioIn: (id: string) => void;
  onPickVideoIn: (id: string) => void;
  onPickAudioOut: (id: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open, onClose]);
  if (!open) return null;
  const mics    = devices.filter(d => d.kind === 'audioinput');
  const cams    = devices.filter(d => d.kind === 'videoinput');
  const speakers = devices.filter(d => d.kind === 'audiooutput');

  function Section({ title, items, active, onPick }: {
    title: string; items: MediaDeviceInfo[]; active?: string; onPick: (id: string) => void;
  }) {
    return (
      <div>
        <div className="section-heading px-2 pt-2 pb-1">{title}</div>
        {items.length === 0 && <div className="px-3 py-1.5 text-xs text-sj-dim">None detected</div>}
        {items.map(d => (
          <button
            key={d.deviceId}
            onClick={() => { onPick(d.deviceId); onClose(); }}
            className={`w-full text-left px-3 py-1.5 text-xs hover:bg-sj-panel3 ${
              d.deviceId === active ? 'text-sj-crimson' : 'text-sj-text'
            }`}
          >
            <span className="truncate block">{d.label || d.deviceId.slice(0, 8)}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={ref}
      role="menu"
      className={`absolute ${anchor === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'} left-1/2 -translate-x-1/2 z-30 w-72 max-h-96 overflow-y-auto bg-sj-panel border border-sj-border rounded-md shadow-pop`}
    >
      <Section title="Microphone"   items={mics}    active={activeAudioIn}  onPick={onPickAudioIn} />
      <Section title="Camera"       items={cams}    active={activeVideoIn}  onPick={onPickVideoIn} />
      <Section title="Speaker"      items={speakers} active={activeAudioOut} onPick={onPickAudioOut} />
    </div>
  );
}

function ReactionsMenu({ open, onPick, onClose }: { open: boolean; onPick: (e: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      role="menu"
      className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-1.5 py-1 bg-sj-panel border border-sj-border rounded-full shadow-pop"
    >
      {REACTIONS.map(e => (
        <button
          key={e}
          onClick={() => { onPick(e); onClose(); }}
          className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-sj-panel2 text-xl leading-none"
        >
          {e}
        </button>
      ))}
    </div>
  );
}

function ControlButton({ active, danger, label, onClick, children, withCaret, onCaret }: {
  active?: boolean; danger?: boolean; label: string; onClick: () => void; children: React.ReactNode;
  withCaret?: boolean; onCaret?: () => void;
}) {
  return (
    <div className="relative inline-flex items-center">
      <button
        onClick={onClick}
        data-tip={label}
        aria-pressed={active}
        className={`p-2.5 rounded-l-full ${withCaret ? '' : 'rounded-r-full'} transition-colors ${
          danger
            ? 'bg-sj-crimson hover:bg-sj-crimson_d text-white'
            : active
              ? 'bg-sj-success/20 text-sj-success hover:bg-sj-success/30'
              : 'bg-sj-panel2 hover:bg-sj-panel3 text-sj-text'
        }`}
      >
        {children}
      </button>
      {withCaret && (
        <button
          onClick={onCaret}
          data-tip="Devices"
          className="p-1.5 rounded-r-full bg-sj-panel2 hover:bg-sj-panel3 text-sj-muted hover:text-sj-text border-l border-sj-border"
        >
          <ChevronDown size={12} />
        </button>
      )}
    </div>
  );
}

export function HuddleControls(props: ControlsProps) {
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [reactionsOpen, setReactionsOpen] = useState(false);
  return (
    <div className="relative flex items-center justify-center gap-1.5 px-2 py-2 border-t border-sj-border bg-sj-panel">
      <ControlButton
        active={props.micOn}
        label={props.micOn ? 'Mute (mic on)' : 'Unmute (mic off)'}
        onClick={() => props.onMic(!props.micOn)}
        withCaret
        onCaret={() => setDevicesOpen(o => !o)}
      >
        {props.micOn ? <Mic size={16} /> : <MicOff size={16} />}
      </ControlButton>
      <ControlButton
        active={props.camOn}
        label={props.camOn ? 'Stop video' : 'Start video'}
        onClick={() => props.onCam(!props.camOn)}
      >
        {props.camOn ? <Video size={16} /> : <VideoOff size={16} />}
      </ControlButton>
      <ControlButton
        active={props.screenOn}
        label={props.screenOn ? 'Stop sharing' : 'Share screen'}
        onClick={() => props.onScreen(!props.screenOn)}
      >
        {props.screenOn ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
      </ControlButton>

      <div className="relative inline-flex">
        <ControlButton
          active={props.handUp}
          label={props.handUp ? 'Lower hand' : 'Raise hand'}
          onClick={() => props.onHand(!props.handUp)}
        >
          <Hand size={16} />
        </ControlButton>
      </div>

      <div className="relative inline-flex">
        <ControlButton
          label="React"
          onClick={() => setReactionsOpen(o => !o)}
        >
          <Smile size={16} />
        </ControlButton>
        <ReactionsMenu open={reactionsOpen} onPick={props.onReact} onClose={() => setReactionsOpen(false)} />
      </div>

      <ControlButton
        label={props.fullscreen ? 'Collapse to panel' : 'Expand to fullscreen'}
        onClick={props.onToggleFullscreen}
      >
        {props.fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </ControlButton>

      <ControlButton
        label="Leave huddle"
        onClick={props.onLeave}
        danger
      >
        <PhoneOff size={16} />
      </ControlButton>

      <DevicePicker
        open={devicesOpen}
        anchor="top"
        devices={props.devices}
        activeAudioIn={props.activeAudioInput}
        activeVideoIn={props.activeVideoInput}
        activeAudioOut={props.activeAudioOutput}
        onPickAudioIn={props.onAudioInput}
        onPickVideoIn={props.onVideoInput}
        onPickAudioOut={props.onAudioOutput}
        onClose={() => setDevicesOpen(false)}
      />
    </div>
  );
}
