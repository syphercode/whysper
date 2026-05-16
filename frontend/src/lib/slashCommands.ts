// Slash command registry + executor.
//
// Pattern:
//   - User types `/cmd args` and hits Enter
//   - MessageComposer.send checks the body; if it starts with `/`, look up the
//     command by name and call its `run`. If `run` returns { handled: true,
//     send?: string } the composer skips the normal send. If `send` is set,
//     that string is sent as the body in place of the slash command.

import { api } from './api';
import { useStore } from './store';

export interface SlashCmdResult {
  /** True if the command was matched. */
  handled: boolean;
  /** Optional message body to send in place of the raw `/command`. */
  send?: string;
  /** Optional human message to show. */
  toast?: string;
}

interface RunCtx {
  channelId: string;
  args: string;
}

export interface SlashCommand {
  name: string;
  description: string;
  hint?: string;          // shown after the name, e.g. "<text>"
  run: (ctx: RunCtx) => Promise<SlashCmdResult> | SlashCmdResult;
}

function findUserIdByUsername(username: string): string | null {
  const u = username.replace(/^@/, '').toLowerCase();
  const all = Object.values(useStore.getState().usersById);
  const hit = all.find(x => (x.username ?? '').toLowerCase() === u);
  return hit?.id ?? null;
}

export const COMMANDS: SlashCommand[] = [
  {
    name: 'me',
    description: 'Send as an action — italicized in third person.',
    hint: '<text>',
    run: ({ args }) => {
      if (!args.trim()) return { handled: true, toast: 'Usage: /me <action>' };
      return { handled: true, send: `*${args.trim()}*` };
    }
  },
  {
    name: 'shrug',
    description: 'Inserts ¯\\_(ツ)_/¯ at the end of your message.',
    hint: '[text]',
    run: ({ args }) => ({
      handled: true,
      send: (args.trim() + ' ¯\\_(ツ)_/¯').trim()
    })
  },
  {
    name: 'code',
    description: 'Wraps your text in a fenced code block.',
    hint: '<text>',
    run: ({ args }) => {
      const t = args.trim();
      if (!t) return { handled: true, toast: 'Usage: /code <text>' };
      return { handled: true, send: '```\n' + t + '\n```' };
    }
  },
  {
    name: 'away',
    description: 'Set your presence to Away.',
    run: async () => {
      try {
        await api('/api/me/presence', { method: 'PATCH', body: JSON.stringify({ presence: 'away' }) });
        return { handled: true, toast: 'Presence set to Away.' };
      } catch (e: any) {
        return { handled: true, toast: e.payload?.error || 'Could not set presence' };
      }
    }
  },
  {
    name: 'active',
    description: 'Set your presence to Active.',
    run: async () => {
      try {
        await api('/api/me/presence', { method: 'PATCH', body: JSON.stringify({ presence: 'online' }) });
        return { handled: true, toast: 'Presence set to Active.' };
      } catch (e: any) {
        return { handled: true, toast: e.payload?.error || 'Could not set presence' };
      }
    }
  },
  {
    name: 'dnd',
    description: 'Set your presence to Do not disturb.',
    run: async () => {
      try {
        await api('/api/me/presence', { method: 'PATCH', body: JSON.stringify({ presence: 'dnd' }) });
        return { handled: true, toast: 'Do not disturb on.' };
      } catch (e: any) {
        return { handled: true, toast: e.payload?.error || 'Could not set presence' };
      }
    }
  },
  {
    name: 'status',
    description: 'Set a custom status (with optional emoji at the start).',
    hint: '[emoji] <text>',
    run: async ({ args }) => {
      const trimmed = args.trim();
      if (!trimmed) {
        try {
          await api('/api/me/status', { method: 'DELETE' });
          return { handled: true, toast: 'Status cleared.' };
        } catch (e: any) {
          return { handled: true, toast: e.payload?.error || 'Could not clear status' };
        }
      }
      // Split first whitespace-separated token. If it parses as a single emoji
      // (rough heuristic: starts with a non-letter/non-digit, ≤4 chars), treat as emoji.
      const parts = trimmed.split(/\s+/);
      let emoji: string | null = null;
      let text = trimmed;
      if (parts.length > 1 && parts[0].length <= 4 && !/[\w]/.test(parts[0])) {
        emoji = parts[0];
        text = parts.slice(1).join(' ');
      }
      try {
        await api('/api/me/status', {
          method: 'PATCH',
          body: JSON.stringify({ emoji, text })
        });
        return { handled: true, toast: 'Status updated.' };
      } catch (e: any) {
        return { handled: true, toast: e.payload?.error || 'Could not set status' };
      }
    }
  },
  {
    name: 'dm',
    description: 'Open a direct message with someone.',
    hint: '@username',
    run: async ({ args }) => {
      const username = args.trim();
      if (!username) return { handled: true, toast: 'Usage: /dm @username' };
      const id = findUserIdByUsername(username);
      if (!id) return { handled: true, toast: `No user matching ${username}` };
      try {
        const ch = await api<any>(`/api/dm/${id}`, { method: 'POST' });
        const r = await api<{ channels: any[] }>('/api/channels');
        useStore.getState().setChannels(r.channels);
        useStore.getState().setActiveChannel(ch.id);
        return { handled: true };
      } catch (e: any) {
        return { handled: true, toast: e.payload?.error || 'Could not open DM' };
      }
    }
  },
  {
    name: 'leave',
    description: 'Leave the current channel (not for DMs).',
    run: async ({ channelId }) => {
      try {
        await api(`/api/channels/${channelId}/leave`, { method: 'POST' });
        useStore.getState().setActiveChannel(null);
        return { handled: true, toast: 'You left the channel.' };
      } catch (e: any) {
        return { handled: true, toast: e.payload?.error || 'Could not leave channel' };
      }
    }
  }
];

const BY_NAME = new Map(COMMANDS.map(c => [c.name, c]));

/** Parse `/cmd rest of args` from a markdown body. Returns null if not a slash command. */
export function parseSlashCommand(body: string): { cmd: SlashCommand; args: string } | null {
  const trimmed = body.trim();
  if (!trimmed.startsWith('/')) return null;
  const space = trimmed.search(/\s/);
  const name = (space === -1 ? trimmed.slice(1) : trimmed.slice(1, space)).toLowerCase();
  const cmd = BY_NAME.get(name);
  if (!cmd) return null;
  const args = space === -1 ? '' : trimmed.slice(space + 1);
  return { cmd, args };
}

/** Convenience: run a slash command if the body matches, returns the result or null. */
export async function tryRunSlashCommand(channelId: string, body: string): Promise<SlashCmdResult | null> {
  const parsed = parseSlashCommand(body);
  if (!parsed) return null;
  return await Promise.resolve(parsed.cmd.run({ channelId, args: parsed.args }));
}

/** Used by the picker to filter as the user types. */
export function searchCommands(query: string, limit = 10): SlashCommand[] {
  const q = query.toLowerCase().replace(/^\//, '');
  if (!q) return COMMANDS.slice(0, limit);
  return COMMANDS
    .filter(c => c.name.startsWith(q))
    .concat(COMMANDS.filter(c => !c.name.startsWith(q) && c.name.includes(q)))
    .slice(0, limit);
}
