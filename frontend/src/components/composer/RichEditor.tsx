import { forwardRef, useEffect, useImperativeHandle, useMemo } from 'react';
import { useEditor, EditorContent, Editor, ReactRenderer, BubbleMenu } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Mention from '@tiptap/extension-mention';
import Suggestion from '@tiptap/suggestion';
import { Markdown } from 'tiptap-markdown';
import tippy, { Instance as TippyInstance } from 'tippy.js';
import 'tippy.js/dist/tippy.css';
import { useStore } from '../../lib/store';
import { MentionList, MentionListRef } from './MentionList';
import { SelectionToolbar } from './SelectionToolbar';
import { SlashCommandList, SlashCommandListRef } from './SlashCommandList';
import { searchCommands, SlashCommand } from '../../lib/slashCommands';

// Custom extension that surfaces the slash-command picker. It uses the
// Suggestion plugin to detect `/` at start of line/doc; selecting a command
// rewrites the trigger range to `/cmdname ` (with a trailing space). The
// actual command execution happens later in MessageComposer.send() so the
// user can still type args after the inserted command name.
function makeSlashCommandExtension() {
  return Extension.create({
    name: 'slashCommand',
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        Suggestion<SlashCommand>({
          editor,
          char: '/',
          startOfLine: true,
          allowSpaces: false,
          items: ({ query }) => searchCommands(query),
          command: ({ editor, range, props }) => {
            // Replace the typed `/query` with `/cmdname `
            editor.chain().focus()
              .insertContentAt(range, `/${props.name} `)
              .run();
          },
          render: () => {
            let component: ReactRenderer<SlashCommandListRef> | null = null;
            let popup: TippyInstance | null = null;
            return {
              onStart(props) {
                component = new ReactRenderer(SlashCommandList, { props, editor: props.editor });
                if (!props.clientRect) return;
                popup = tippy(document.body, {
                  getReferenceClientRect: () => (props.clientRect ? (props.clientRect() as DOMRect) : new DOMRect()),
                  appendTo: () => document.body,
                  content: component.element,
                  showOnCreate: true,
                  interactive: true,
                  trigger: 'manual',
                  placement: 'top-start',
                  theme: 'sc-mention'
                });
              },
              onUpdate(props) {
                component?.updateProps(props);
                if (!props.clientRect || !popup) return;
                popup.setProps({
                  getReferenceClientRect: () => props.clientRect!() as DOMRect
                });
              },
              onKeyDown(props) {
                if (props.event.key === 'Escape') {
                  popup?.hide();
                  return true;
                }
                return component?.ref?.onKeyDown(props.event) ?? false;
              },
              onExit() {
                popup?.destroy();
                component?.destroy();
                popup = null;
                component = null;
              }
            };
          }
        })
      ];
    }
  });
}

export interface RichEditorHandle {
  getMarkdown(): string;
  setMarkdown(md: string): void;
  focus(): void;
  clear(): void;
  isEmpty(): boolean;
  insertText(text: string): void;
  getEditor(): Editor | null;
}

interface Props {
  placeholder?: string;
  initialMarkdown?: string;
  autoFocus?: boolean;
  /** Enter pressed without Shift, outside code blocks. */
  onSubmit?: () => void;
  /** Up arrow on the very first line of an empty editor. */
  onArrowUpAtTop?: () => boolean | void;
  /** Called whenever the doc changes. Use for typing indicators / dirty-state. */
  onChange?: () => void;
  /** Disable editing (used while sending). */
  disabled?: boolean;
}

export const RichEditor = forwardRef<RichEditorHandle, Props>(function RichEditor(
  { placeholder, initialMarkdown, autoFocus, onSubmit, onArrowUpAtTop, onChange, disabled },
  ref
) {
  const usersById = useStore(s => s.usersById);
  const me = useStore(s => s.user);

  // Snapshot user list for the mention suggester — fresh each render is fine,
  // the suggestion items() function reads it on demand.
  const userList = useMemo(() => Object.values(usersById).filter(u => u.id !== me?.id), [usersById, me?.id]);

  const editor = useEditor({
    autofocus: autoFocus ? 'end' : false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        // We override Enter ourselves via editorProps.handleKeyDown.
        codeBlock: { HTMLAttributes: { class: 'msg-codeblock' } },
        blockquote: { HTMLAttributes: { class: 'msg-blockquote' } }
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          rel: 'noopener noreferrer',
          target: '_blank',
          class: 'msg-link'
        }
      }),
      Placeholder.configure({
        placeholder: ({ editor: e }) => (e.isEmpty ? (placeholder ?? '') : '')
      }),
      Markdown.configure({
        html: false,
        tightLists: true,
        bulletListMarker: '-',
        linkify: true,
        breaks: true,
        transformPastedText: true
      }),
      makeSlashCommandExtension(),
      Mention.configure({
        HTMLAttributes: { class: 'mention' },
        renderHTML({ options, node }) {
          return [
            'span',
            { ...options.HTMLAttributes, 'data-mention-username': node.attrs.id },
            `@${node.attrs.label ?? node.attrs.id}`
          ];
        },
        suggestion: {
          char: '@',
          items: ({ query }) => {
            const needle = query.toLowerCase();
            return userList
              .filter(u =>
                u.username?.toLowerCase().includes(needle) ||
                u.display_name?.toLowerCase().includes(needle) ||
                u.email?.toLowerCase().includes(needle)
              )
              .slice(0, 8)
              .map(u => ({ id: u.username, label: u.display_name }));
          },
          render: () => {
            let component: ReactRenderer<MentionListRef> | null = null;
            let popup: TippyInstance | null = null;
            return {
              onStart(props) {
                component = new ReactRenderer(MentionList, { props, editor: props.editor });
                if (!props.clientRect) return;
                popup = tippy(document.body, {
                  getReferenceClientRect: () => (props.clientRect ? (props.clientRect() as DOMRect) : new DOMRect()),
                  appendTo: () => document.body,
                  content: component.element,
                  showOnCreate: true,
                  interactive: true,
                  trigger: 'manual',
                  placement: 'top-start',
                  theme: 'sc-mention'
                });
              },
              onUpdate(props) {
                component?.updateProps(props);
                if (!props.clientRect || !popup) return;
                popup.setProps({
                  getReferenceClientRect: () => props.clientRect!() as DOMRect
                });
              },
              onKeyDown(props) {
                if (props.event.key === 'Escape') {
                  popup?.hide();
                  return true;
                }
                return component?.ref?.onKeyDown(props.event) ?? false;
              },
              onExit() {
                popup?.destroy();
                component?.destroy();
                popup = null;
                component = null;
              }
            };
          }
        }
      })
    ],
    content: '',
    editorProps: {
      attributes: {
        class: 'rich-editor-content',
        'aria-label': placeholder || 'Message body'
      },
      handleKeyDown(view, event) {
        // Enter without Shift → submit, unless inside a code block.
        if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const inCode = view.state.selection.$from.parent.type.name === 'codeBlock';
          if (!inCode) {
            event.preventDefault();
            onSubmit?.();
            return true;
          }
        }
        // ArrowUp at the very top of an empty editor → caller can hijack (edit last own).
        if (event.key === 'ArrowUp' && !event.shiftKey) {
          const { selection, doc } = view.state;
          if (doc.textContent.length === 0 && selection.from === 1) {
            const handled = onArrowUpAtTop?.();
            if (handled) {
              event.preventDefault();
              return true;
            }
          }
        }
        return false;
      }
    },
    onUpdate: () => { onChange?.(); }
  });

  // Load initial markdown once the editor is ready
  useEffect(() => {
    if (!editor) return;
    if (initialMarkdown !== undefined) {
      // tiptap-markdown supports setContent with raw markdown when passed via storage helper.
      editor.commands.setContent(initialMarkdown);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Reflect `disabled` reactively
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [disabled, editor]);

  useImperativeHandle(ref, () => ({
    getMarkdown() {
      if (!editor) return '';
      const md: string = (editor.storage.markdown.getMarkdown?.() ?? '') as string;
      return md.trim();
    },
    setMarkdown(md: string) {
      editor?.commands.setContent(md);
    },
    focus() { editor?.commands.focus('end'); },
    clear() { editor?.commands.clearContent(); },
    isEmpty() { return editor?.isEmpty ?? true; },
    insertText(text: string) { editor?.commands.insertContent(text); },
    getEditor() { return editor; }
  }), [editor]);

  return (
    <div className="rich-editor">
      {editor && (
        <BubbleMenu editor={editor} tippyOptions={{ duration: 80, placement: 'top' }}>
          <SelectionToolbar editor={editor} />
        </BubbleMenu>
      )}
      <EditorContent editor={editor} />
    </div>
  );
});
