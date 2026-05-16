import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useStore } from './lib/store';
import { getToken } from './lib/api';
import { Login } from './pages/Login';
import { AppShell } from './pages/AppShell';
import { AcceptInvite } from './pages/AcceptInvite';
import './styles/index.css';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const user = useStore(s => s.user);
  if (!getToken() && !user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function Root() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/accept-invite/:token" element={<AcceptInvite />} />
        <Route path="/*" element={<RequireAuth><AppShell /></RequireAuth>} />
      </Routes>
    </BrowserRouter>
  );
}

// Register service worker for Web Push (PWA install + push). Best-effort.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => {
      console.warn('Service worker registration failed', err);
    });
  });

  // Handle messages from the service worker (e.g. notificationclick → navigate).
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'sw:navigate' && typeof e.data.url === 'string') {
      const u = new URL(e.data.url, window.location.origin);
      if (u.hash) window.location.hash = u.hash;
      else window.location.assign(u.pathname + u.search);
    }
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Root /></React.StrictMode>
);
