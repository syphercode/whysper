import { io, Socket } from 'socket.io-client';
import { getToken, getActiveWorkspaceId } from './api';

let socket: Socket | null = null;
let currentToken: string | null = null;
let currentWorkspaceId: string | null = null;

function build(token: string | null, workspaceId: string | null): Socket {
  return io({
    path: '/socket.io',
    auth: { token, workspace_id: workspaceId },
    autoConnect: true,
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000
  });
}

export function getSocket(): Socket {
  const token = getToken();
  const wsId = getActiveWorkspaceId();
  // Rebuild if either the auth token or the active workspace changed.
  if (socket && (token !== currentToken || wsId !== currentWorkspaceId)) {
    socket.disconnect();
    socket = null;
  }
  if (!socket) {
    currentToken = token;
    currentWorkspaceId = wsId;
    socket = build(token, wsId);
    return socket;
  }
  if (!socket.connected) socket.connect();
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  currentToken = null;
  currentWorkspaceId = null;
}
