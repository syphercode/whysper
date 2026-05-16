import { io, Socket } from 'socket.io-client';
import { getToken } from './api';

let socket: Socket | null = null;
let currentToken: string | null = null;

function build(token: string | null): Socket {
  return io({
    path: '/socket.io',
    auth: { token },
    autoConnect: true,
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000
  });
}

export function getSocket(): Socket {
  const token = getToken();
  // Rebuild if the auth token has changed (login as new user, refresh, etc.)
  if (socket && token !== currentToken) {
    socket.disconnect();
    socket = null;
  }
  if (!socket) {
    currentToken = token;
    socket = build(token);
    return socket;
  }
  if (!socket.connected) socket.connect();
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  currentToken = null;
}
