import { setActiveWorkspaceId, getActiveWorkspaceId } from './api';
import { disconnectSocket } from './socket';

/**
 * Switch the active company/workspace.
 *
 * The cleanest way to reset every per-workspace cache (channels, messages,
 * presence, sockets, panels, …) is to reload the page after persisting the
 * new active workspace — the next bootstrap will pull /api/auth/me with the
 * new X-Workspace-Id header.
 */
export function switchWorkspace(workspaceId: string): void {
  if (getActiveWorkspaceId() === workspaceId) return;
  setActiveWorkspaceId(workspaceId);
  disconnectSocket();
  window.location.reload();
}
