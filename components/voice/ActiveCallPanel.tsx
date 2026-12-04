"use client";
import { useEffect, useState } from "react";

import { useVoiceCall } from "@/components/voice/VoiceCallContext";
import { usePecaDoRodape, type PecaDoRodape } from "@/lib/ui/rodape-ocupado";
import { useContact } from "@/hooks/contacts/useContact";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { CircleNotch, Microphone, MicrophoneSlash, PhoneX, Warning } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const PAINEL_DE_CHAMADA: PecaDoRodape = {
  dono: "components/voice/ActiveCallPanel.tsx",
  distancia: 16,
  altura: 64,
};

export function ActiveCallPanel() {
  const {
    call,
    muted,
    connectingMedia,
    estadoDaMidia: stateOfMedia,
    midiaEmOutraAba: mediaInOtherTab,
    encerrando: closing,
    toggleMute,
    hangUp,
    ouvirAqui: listenHere,
  } = useVoiceCall();
  const contactQuery = useContact(call?.contact_id ?? "");
  const [duration, setDuration] = useState(0);
  const t = useT();
  const anchor = usePecaDoRodape(PAINEL_DE_CHAMADA);

  const contact = call?.contact_id ? contactQuery.data?.data : undefined;
  const name = contact ? rotuloDoContato(contact) : phoneForDisplay(call?.peer_phone ?? "");
  const initial = (name || "?").trim().charAt(0).toUpperCase();

  const connected = call?.status === "connected" && !!call.answered_at;

  useEffect(() => {
    if (!connected || !call?.answered_at) return;
    const start = new Date(call.answered_at).getTime();
    const id = setInterval(
      () => setDuration(Math.max(0, Math.floor((Date.now() - start) / 1000))),
      1000,
    );
    return () => clearInterval(id);
  }, [connected, call?.answered_at]);

  const durationDisplayed = connected ? duration : 0;

  if (!call) return null;

  const labelState =
    call.status === "connected"
      ? formatDuration(durationDisplayed)
      : call.direction === "outbound"
        ? t("Calling…")
        : t("Connecting…");

  const noticeOfMedia: { texto: string; grave: boolean; ouvirAqui?: string } | null = mediaInOtherTab
    ?
      {
        texto: t("This call's audio is open in another tab"),
        grave: false,
        ouvirAqui: t("Listen here"),
      }
    : stateOfMedia === "falhou"
      ?
        {
          texto: t("I couldn't open the audio. Check your microphone."),
          grave: true,
          ouvirAqui: t("Try again"),
        }
      : call.status !== "connected" || stateOfMedia === "com_audio"
        ? null
        : stateOfMedia === "sem_rota"
          ? {
              texto: t("No audio: the voice channel didn't open"),
              grave: true,
              ouvirAqui: t("Try again"),
            }
          : stateOfMedia === "caiu"
            ? { texto: t("The audio dropped"), grave: true, ouvirAqui: t("Reconnect audio") }
            : { texto: t("Opening audio…"), grave: false };

  return (
    <div
      role="region"
      aria-label={t("Call in progress")}
      ref={anchor}
      style={{ bottom: PAINEL_DE_CHAMADA.distancia }}
      className="ds-surge fixed right-4 z-50 flex w-[min(320px,calc(100%-2rem))] items-center gap-3 rounded-xl border border-border bg-popover p-3 shadow-2xl"
    >
      <Avatar className="h-10 w-10 shrink-0">
        {contact?.id ? (
          <AvatarImage
            src={`/api/v1/contacts/${contact.id}/avatar`}
            alt=""
            className="object-cover"
          />
        ) : null}
        <AvatarFallback className="bg-primary/15 text-sm font-semibold text-primary">
          {initial}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{name}</p>
        <p className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          {(call.status !== "connected" || connectingMedia) && (
            <CircleNotch size={12} weight="bold" className="animate-spin" aria-hidden />
          )}
          {labelState}
        </p>
        {noticeOfMedia ? (
          <p
            role="status"
            className={`flex items-center gap-1 text-[11px] ${
              noticeOfMedia.grave ? "font-medium text-destructive" : "text-muted-foreground"
            }`}
          >
            {noticeOfMedia.grave ? (
              <Warning size={11} weight="fill" className="shrink-0" aria-hidden />
            ) : (
              <CircleNotch size={11} weight="bold" className="shrink-0 animate-spin" aria-hidden />
            )}
            <span className="truncate">{noticeOfMedia.texto}</span>
            {noticeOfMedia.ouvirAqui ? (
              <button
                type="button"
                onClick={listenHere}
                className="ml-1 shrink-0 font-semibold text-foreground underline underline-offset-2"
              >
                {noticeOfMedia.ouvirAqui}
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          size="icon"
          variant="ghost"
          className="rounded-full"
          onClick={toggleMute}
          disabled={call.status !== "connected"}
          aria-pressed={muted}
          aria-label={muted ? t("Turn microphone back on") : t("Mute microphone")}
        >
          {muted ? (
            <MicrophoneSlash size={16} weight="bold" aria-hidden />
          ) : (
            <Microphone size={16} weight="bold" aria-hidden />
          )}
        </Button>
        <Button
          size="icon"
          variant="destructive"
          className="rounded-full"
          onClick={() => void hangUp()}
          disabled={closing}
          aria-busy={closing}
          aria-label={t("End call")}
        >
          {closing ? (
            <CircleNotch size={16} weight="bold" className="animate-spin" aria-hidden />
          ) : (
            <PhoneX size={16} weight="bold" aria-hidden />
          )}
        </Button>
      </div>
    </div>
  );
}
