import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  Bold, Italic, Strikethrough, Code, Link as LinkIcon,
  List, ListOrdered, Quote, Braces, Sparkles, Loader2, ChevronRight, Languages
} from 'lucide-react';
import { api } from '../../lib/api';
import { useStore } from '../../lib/store';

interface BtnProps {
  active?: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}

function Btn({ active, onClick, label, children }: BtnProps) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}  // keep editor selection
      onClick={onClick}
      aria-pressed={!!active}
      data-tip={label}
      data-tip-side="bottom"
      className={`p-1.5 rounded hover:bg-sj-panel3 ${
        active ? 'text-sj-crimson bg-sj-panel3' : 'text-sj-muted hover:text-sj-text'
      }`}
    >
      {children}
    </button>
  );
}

type Kind = 'rephrase' | 'formal' | 'casual' | 'shorter' | 'longer' | 'fix_grammar';

const KIND_LABEL: Record<Kind, string> = {
  rephrase:    'Rephrase',
  formal:      'Make formal',
  casual:      'Make casual',
  shorter:     'Make shorter',
  longer:      'Make longer',
  fix_grammar: 'Fix grammar'
};

const LANGUAGES: string[] = [
  'English', 'Spanish', 'French', 'German', 'Italian', 'Portuguese',
  'Japanese', 'Chinese (Simplified)', 'Korean', 'Arabic', 'Russian'
];

function AiMenu({ editor }: { editor: Editor }) {
  const toast = useStore(s => s.toast);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [translateOpen, setTranslateOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setTranslateOpen(false);
      }
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  function selectedText(): string {
    const { from, to } = editor.state.selection;
    if (from === to) return '';
    return editor.state.doc.textBetween(from, to, '\n');
  }

  async function run(kind: Kind | 'translate', language?: string) {
    const text = selectedText();
    if (!text.trim()) {
      toast('warn', 'Select some text to transform first.');
      setOpen(false);
      return;
    }
    setBusy(kind);
    setOpen(false);
    setTranslateOpen(false);
    try {
      const r = await api<{ result: string }>('/api/ai/transform', {
        method: 'POST',
        body: JSON.stringify({ kind, text, language })
      });
      // Replace the selected range with the AI result.
      const { from, to } = editor.state.selection;
      editor.chain().focus().insertContentAt({ from, to }, r.result).run();
    } catch (e: any) {
      toast('error', e.payload?.error || 'AI transform failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(o => !o)}
        data-tip="AI assist"
        data-tip-side="bottom"
        className={`p-1.5 rounded hover:bg-sj-panel3 inline-flex items-center gap-1 ${open ? 'text-sj-crimson bg-sj-panel3' : 'text-sj-muted hover:text-sj-text'}`}
        disabled={!!busy}
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
      </button>
      {open && (
        <div
          role="menu"
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-full mt-1 left-0 z-30 w-48 bg-sj-panel border border-sj-border rounded-md shadow-pop py-1"
        >
          {(Object.keys(KIND_LABEL) as Kind[]).map(k => (
            <button
              key={k}
              type="button"
              onClick={() => run(k)}
              className="w-full text-left px-3 py-1.5 text-sm text-sj-muted hover:bg-sj-panel2 hover:text-sj-text"
            >
              {KIND_LABEL[k]}
            </button>
          ))}
          <div className="my-1 border-t border-sj-border" />
          <button
            type="button"
            onClick={() => setTranslateOpen(o => !o)}
            className="w-full px-3 py-1.5 text-sm text-sj-muted hover:bg-sj-panel2 hover:text-sj-text flex items-center justify-between"
          >
            <span className="inline-flex items-center gap-1.5"><Languages size={12} /> Translate…</span>
            <ChevronRight size={12} className={`transition-transform ${translateOpen ? 'rotate-90' : ''}`} />
          </button>
          {translateOpen && (
            <div className="max-h-56 overflow-y-auto border-t border-sj-border">
              {LANGUAGES.map(lang => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => run('translate', lang)}
                  className="w-full text-left px-6 py-1.5 text-xs text-sj-muted hover:bg-sj-panel2 hover:text-sj-text"
                >
                  {lang}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  const l = window.prompt('Translate to which language?');
                  if (l?.trim()) run('translate', l.trim());
                }}
                className="w-full text-left px-6 py-1.5 text-xs text-sj-dim hover:bg-sj-panel2 hover:text-sj-text italic"
              >
                Other…
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SelectionToolbar({ editor }: { editor: Editor }) {
  function toggleLink() {
    const prev = editor.getAttributes('link').href ?? '';
    const url = window.prompt('Link URL', prev) || '';
    if (url === '') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  }

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex items-center gap-0.5 p-0.5 rounded-md bg-sj-panel2 border border-sj-border_l shadow-pop"
    >
      <Btn active={editor.isActive('bold')}
        label="Bold (⌘B)"
        onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold size={14} />
      </Btn>
      <Btn active={editor.isActive('italic')}
        label="Italic (⌘I)"
        onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic size={14} />
      </Btn>
      <Btn active={editor.isActive('strike')}
        label="Strikethrough"
        onClick={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough size={14} />
      </Btn>
      <Btn active={editor.isActive('code')}
        label="Inline code"
        onClick={() => editor.chain().focus().toggleCode().run()}>
        <Code size={14} />
      </Btn>
      <Btn active={editor.isActive('link')}
        label="Link"
        onClick={toggleLink}>
        <LinkIcon size={14} />
      </Btn>
      <span className="w-px h-4 bg-sj-border mx-0.5" aria-hidden />
      <Btn active={editor.isActive('bulletList')}
        label="Bulleted list"
        onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List size={14} />
      </Btn>
      <Btn active={editor.isActive('orderedList')}
        label="Numbered list"
        onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered size={14} />
      </Btn>
      <Btn active={editor.isActive('blockquote')}
        label="Quote"
        onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote size={14} />
      </Btn>
      <Btn active={editor.isActive('codeBlock')}
        label="Code block"
        onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
        <Braces size={14} />
      </Btn>
      <span className="w-px h-4 bg-sj-border mx-0.5" aria-hidden />
      <AiMenu editor={editor} />
    </div>
  );
}
