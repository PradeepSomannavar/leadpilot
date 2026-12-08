"use client";

import { useSyncExternalStore } from "react";

interface RequestOfBrowser extends Event {
  prompt(): Promise<unknown>;
}

let request: RequestOfBrowser | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    request = event as RequestOfBrowser;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    request = null;
    notify();
  });
}

function subscribe(listenerLocal: () => void): () => void {
  listeners.add(listenerLocal);
  return () => listeners.delete(listenerLocal);
}

export function useInstallationRequest(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => request !== null,
    () => false,
  );
}

export async function requestInstallation(): Promise<void> {
  const current = request;
  request = null;
  notify();
  if (current) await current.prompt();
}
