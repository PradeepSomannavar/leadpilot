"use client";
import { createContext, useContext, useRef, type ReactNode } from "react";

import { useVoiceCallSession } from "@/hooks/voice/useVoiceCallSession";
import { IncomingCallBanner } from "@/components/voice/IncomingCallBanner";
import { ActiveCallPanel } from "@/components/voice/ActiveCallPanel";

type VoiceCallSession = ReturnType<typeof useVoiceCallSession>;

const VoiceCallCtx = createContext<VoiceCallSession | null>(null);

export function VoiceCallProvider({ children }: { children: ReactNode }) {
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const session = useVoiceCallSession(remoteAudioRef);
  const { call, minha: mine } = session;

  return (
    <VoiceCallCtx.Provider value={session}>
      {children}
      <audio ref={remoteAudioRef} autoPlay />
      {call?.direction === "inbound" && call.status === "ringing" && !call.owner_user_id ? (
        <IncomingCallBanner />
      ) : mine && call && call.status !== "ended" ? (
        <ActiveCallPanel />
      ) : null}
    </VoiceCallCtx.Provider>
  );
}

export function useVoiceCall(): VoiceCallSession {
  const ctx = useContext(VoiceCallCtx);
  if (!ctx) throw new Error("useVoiceCall must be inside <VoiceCallProvider>");
  return ctx;
}
