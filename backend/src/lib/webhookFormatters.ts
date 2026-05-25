// Webhook payload formatters.
//
// Turn JSON payloads from common SaaS tools into nice Markdown messages
// instead of dumping raw bodies into a channel. Each formatter is
// defensive — if the payload doesn't match the shape we expect, we fall
// back to a one-line summary so the message still says *something* rather
// than throwing.
//
// Add new formatters by:
//   1. Implementing format<Tool>(payload, headers?) -> string | null.
//   2. Dispatching from formatByKind() on the webhook's `kind` column.

export type WebhookKind = 'generic' | 'github' | 'jira' | 'grafana';

const TRUNCATE = 600;
function trim(s: unknown, n = TRUNCATE): string {
  const str = typeof s === 'string' ? s : s == null ? '' : String(s);
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}

/** Render a webhook payload to Markdown by kind. Returns null if we can't
 *  derive anything useful — the caller should then fall back to text. */
export function formatByKind(
  kind: WebhookKind,
  payload: any,
  headers: Record<string, string | string[] | undefined>
): string | null {
  try {
    if (kind === 'github')  return formatGithub(payload, headers);
    if (kind === 'jira')    return formatJira(payload);
    if (kind === 'grafana') return formatGrafana(payload);
  } catch {
    return null;
  }
  return null;
}

// ---- GitHub ----------------------------------------------------------------
// Spec: https://docs.github.com/en/webhooks/webhook-events-and-payloads
// X-GitHub-Event tells us the event kind (push, pull_request, issues, ...).
function formatGithub(p: any, headers: Record<string, string | string[] | undefined>): string | null {
  const eventHeader = headers['x-github-event'];
  const event = Array.isArray(eventHeader) ? eventHeader[0] : eventHeader;
  if (!event || !p) return null;
  const repo = p.repository?.full_name ?? p.repository?.name ?? 'repo';
  const actor = p.sender?.login ?? p.pusher?.name ?? 'someone';

  if (event === 'push') {
    const branch = (p.ref ?? '').replace(/^refs\/heads\//, '') || 'unknown';
    const commits: any[] = p.commits ?? [];
    const count = commits.length;
    const head = p.head_commit;
    if (count === 0 && !head) {
      return `**${repo}** — \`${branch}\` updated by **${actor}** (no commits)`;
    }
    const lines = [
      `**${actor}** pushed ${count} commit${count === 1 ? '' : 's'} to \`${branch}\` in **${repo}**`,
      ...commits.slice(0, 5).map(c => `- \`${(c.id ?? '').slice(0, 7)}\` ${trim((c.message ?? '').split('\n')[0], 120)} — _${c.author?.name ?? 'unknown'}_`)
    ];
    if (count > 5) lines.push(`- _…and ${count - 5} more_`);
    if (p.compare) lines.push(`[Diff](${p.compare})`);
    return lines.join('\n');
  }

  if (event === 'pull_request') {
    const pr = p.pull_request;
    const action = p.action;
    if (!pr) return null;
    const verb = action === 'opened'   ? 'opened'
              : action === 'closed'   ? (pr.merged ? 'merged' : 'closed')
              : action === 'reopened' ? 'reopened'
              : action === 'ready_for_review' ? 'marked ready for review'
              : action === 'review_requested' ? 'requested review on'
              : action;
    if (!['opened','closed','reopened','ready_for_review','review_requested'].includes(action)) return null;
    return `**${repo}** PR #${pr.number} ${verb} by **${actor}** — [${trim(pr.title, 140)}](${pr.html_url})`;
  }

  if (event === 'issues') {
    const issue = p.issue;
    const action = p.action;
    if (!issue) return null;
    if (!['opened','closed','reopened'].includes(action)) return null;
    return `**${repo}** issue #${issue.number} ${action} by **${actor}** — [${trim(issue.title, 140)}](${issue.html_url})`;
  }

  if (event === 'release' && p.action === 'published') {
    const rel = p.release;
    return `**${repo}** released **${rel.name ?? rel.tag_name}** — [view](${rel.html_url})`;
  }

  if (event === 'workflow_run' && p.action === 'completed') {
    const run = p.workflow_run;
    const status = run.conclusion ?? run.status;
    const icon = status === 'success' ? '✓' : status === 'failure' ? '✗' : '•';
    return `**${repo}** workflow \`${run.name}\` ${icon} **${status}** on \`${run.head_branch}\` — [run](${run.html_url})`;
  }

  if (event === 'ping') {
    return `**${repo}** — GitHub webhook connected ✓`;
  }

  return null;
}

// ---- Jira ------------------------------------------------------------------
// Atlassian Cloud webhook payloads: https://developer.atlassian.com/cloud/jira/platform/webhooks/
function formatJira(p: any): string | null {
  if (!p || !p.webhookEvent) return null;
  const issue = p.issue;
  if (!issue) return null;
  const key   = issue.key;
  const sum   = issue.fields?.summary ?? '(no summary)';
  const url   = issue.self?.replace(/\/rest\/api\/.*$/, `/browse/${key}`)
              ?? `${p.user?.self?.split('/rest/')[0] ?? ''}/browse/${key}`;
  const actor = p.user?.displayName ?? p.user?.name ?? 'someone';
  const status = issue.fields?.status?.name;
  const type  = issue.fields?.issuetype?.name;

  if (p.webhookEvent === 'jira:issue_created') {
    return `🆕 Jira ${type ?? 'issue'} **${key}** created by **${actor}** — [${trim(sum, 140)}](${url})`;
  }
  if (p.webhookEvent === 'jira:issue_updated') {
    const change = p.changelog?.items?.[0];
    const detail = change ? ` (${change.field}: ${trim(change.fromString ?? '∅', 40)} → ${trim(change.toString ?? '∅', 40)})` : '';
    return `📝 Jira **${key}** updated by **${actor}**${detail} — [${trim(sum, 120)}](${url})`;
  }
  if (p.webhookEvent === 'jira:issue_deleted') {
    return `🗑️ Jira **${key}** deleted by **${actor}** — ${trim(sum, 140)}`;
  }
  if (p.webhookEvent === 'comment_created') {
    const comment = p.comment;
    return `💬 **${actor}** commented on Jira **${key}** — [${trim(sum, 100)}](${url})\n> ${trim(comment?.body ?? '', 240)}`;
  }
  return `Jira **${key}** [${status ?? 'unknown'}] — ${trim(sum, 140)} ([open](${url}))`;
}

// ---- Grafana ---------------------------------------------------------------
// Unified alerting webhook: https://grafana.com/docs/grafana/latest/alerting/configure-notifications/
function formatGrafana(p: any): string | null {
  if (!p) return null;
  const alerts: any[] = p.alerts ?? [];
  if (alerts.length === 0) {
    if (p.status) return `Grafana alert state: **${p.status}**`;
    return null;
  }
  const firing   = alerts.filter(a => a.status === 'firing').length;
  const resolved = alerts.filter(a => a.status === 'resolved').length;
  const head = firing > 0
    ? `🚨 **${firing} alert${firing === 1 ? '' : 's'} firing** in Grafana`
    : `✅ **${resolved} alert${resolved === 1 ? '' : 's'} resolved** in Grafana`;
  const lines = [head];
  for (const a of alerts.slice(0, 8)) {
    const name = a.labels?.alertname ?? 'unnamed';
    const sev  = a.labels?.severity ?? a.labels?.level ?? '';
    const url  = a.panelURL ?? a.generatorURL ?? p.externalURL;
    const summary = a.annotations?.summary ?? a.annotations?.description ?? '';
    const tail = url ? ` ([view](${url}))` : '';
    lines.push(`- ${a.status === 'firing' ? '🔥' : '✓'} \`${name}\`${sev ? ` _(${sev})_` : ''} ${trim(summary, 160)}${tail}`);
  }
  if (alerts.length > 8) lines.push(`- _…and ${alerts.length - 8} more_`);
  return lines.join('\n');
}
