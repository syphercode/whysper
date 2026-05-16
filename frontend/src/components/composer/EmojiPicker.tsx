import { useEffect, useRef, useState } from 'react';
import { Smile, X } from 'lucide-react';

const GROUPS: { name: string; emojis: string[] }[] = [
  { name: 'Smileys', emojis: ['😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','😉','😊','😇','🥰','😍','🤩','😘','😗','😚','😙','🥲','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🤫','🤔','🤐','🤨','😐','😑','😶','😏','😒','🙄','😬','🤥','😌','😔','😪','🤤','😴','😷','🤒','🤕','🤧','🥵','🥶','😎','🤓','🧐','😕','🙁','☹️','😮','😯','😲','😳','🥺','😦','😧','😨','😰','😥','😢','😭','😱','😖','😣','😞','😓','😩','😫','🥱','😤','😡','😠','🤬','😈','👿','💀','💩','🤡','👹','👺','👻','👽','🤖'] },
  { name: 'Gestures', emojis: ['👋','🤚','✋','🖖','👌','🤌','🤏','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','🖕','👇','☝️','👍','👎','✊','👊','🤛','🤜','👏','🙌','👐','🤲','🤝','🙏','💪','🦾','✍️','💅','🤳'] },
  { name: 'Hearts', emojis: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❤️‍🔥','❤️‍🩹','💖','💗','💘','💝','💞','💟','💕','💓','💌'] },
  { name: 'Symbols', emojis: ['✅','❌','⚠️','🔥','💯','✨','⭐','🌟','💥','💡','🔒','🔓','🔑','🚀','🎯','🏆','📌','📍','📎','🔗','🔔','🔕','📣','📢','💬','💭','🗯️','🆗','🆕','🆒','🆓','🆙','🔴','🟠','🟡','🟢','🔵','🟣','⚫','⚪','🟤'] },
  { name: 'Objects', emojis: ['💻','🖥️','🖨️','⌨️','🖱️','💾','💿','📀','📱','☎️','📞','📠','📺','📷','📸','📹','📽️','🎥','📞','🔋','🔌','📡','🛰️','📊','📈','📉','📁','📂','📋','📌','📍','📎','✂️','📐','📏','📚','🔍','🔎','🧰','⚙️','🛠️','⚒️','🔧','🔨','⛏️','🗝️'] },
  { name: 'Food', emojis: ['☕','🍵','🧋','🍺','🍷','🍸','🍹','🥂','🥃','🍶','🍵','🧃','🥤','🍕','🍔','🌭','🥪','🌮','🌯','🥙','🧆','🥚','🍳','🥘','🍲','🥗','🍿','🧂','🥫','🍝','🍜','🍣','🍤','🥟','🍱','🍛','🍚','🍙','🍘','🍥','🥮','🍡','🍦','🍧','🍨','🍩','🍪','🎂','🍰','🧁','🥧','🍫','🍬','🍭','🍮','🍯'] }
];

interface Props {
  open: boolean;
  onClose: () => void;
  onPick: (emoji: string) => void;
}

export function EmojiPicker({ open, onClose, onPick }: Props) {
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const needle = q.trim().toLowerCase();
  const groups = GROUPS.map(g => ({
    name: g.name,
    emojis: needle ? g.emojis.filter(_ => g.name.toLowerCase().includes(needle)) : g.emojis
  })).filter(g => g.emojis.length > 0);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Emoji picker"
      className="absolute bottom-full right-0 mb-2 w-72 max-h-80 bg-sj-panel border border-sj-border rounded-md shadow-pop overflow-hidden flex flex-col z-20"
    >
      <div className="flex items-center gap-2 px-2 py-1.5 border-b border-sj-border">
        <Smile size={14} className="text-sj-muted" />
        <input
          autoFocus
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Search categories…"
          className="flex-1 bg-transparent focus:outline-none text-sm placeholder-sj-dim"
        />
        <button onClick={onClose} className="text-sj-muted hover:text-sj-text" aria-label="Close emoji picker">
          <X size={14} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {groups.length === 0 && <div className="text-xs text-sj-muted px-1 py-2">No category matches.</div>}
        {groups.map(g => (
          <section key={g.name}>
            <div className="section-heading mb-1 px-1">{g.name}</div>
            <div className="grid grid-cols-8 gap-0.5">
              {g.emojis.map(e => (
                <button
                  key={e}
                  type="button"
                  onClick={() => onPick(e)}
                  className="w-7 h-7 flex items-center justify-center rounded hover:bg-sj-panel2 text-lg leading-none"
                >
                  {e}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
