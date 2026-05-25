import { useEffect, useState, useCallback } from 'react';

// Chrome-flavoured prompt event. Not yet in lib.dom, so we type it locally.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  // iOS Safari uses a non-standard navigator.standalone flag.
  return (window.navigator as unknown as { standalone?: boolean }).standalone === true;
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const iosUa = /iPad|iPhone|iPod/.test(ua);
  // iPadOS 13+ identifies as Mac — disambiguate via touch points.
  const ipadOs = ua.includes('Macintosh') && (navigator.maxTouchPoints ?? 0) > 1;
  return iosUa || ipadOs;
}

export function usePwaInstall() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(detectStandalone());

  useEffect(() => {
    function onBeforeInstall(e: Event) {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    }
    function onInstalled() {
      setInstalled(true);
      setPrompt(null);
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!prompt) return 'unavailable' as const;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    setPrompt(null);
    return choice.outcome;
  }, [prompt]);

  const isIos = detectIos();
  return {
    canInstall: !!prompt,
    isInstalled: installed,
    isIos,
    // iOS Safari never fires beforeinstallprompt, so surface a manual hint there.
    needsIosHint: isIos && !installed,
    install,
  };
}
