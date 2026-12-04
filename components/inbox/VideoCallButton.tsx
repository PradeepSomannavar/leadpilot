"use client";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSendMessage } from "@/hooks/inbox/useSendMessage";
import { useT } from "@/hooks/i18n/useT";
import { estadoDaJanela } from "@/lib/channels/janela";
import { copyToClipboard } from "@/lib/clipboard";
import { motivoDaJanelaFechada } from "@/lib/inbox/motivo-do-envio-bloqueado";
import { ArrowSquareOut, VideoCamera } from "@/lib/ui/icons";
import { novaSala, servidorDeVideo, urlDaSala } from "@/lib/video/jitsi";

interface Props {
  conversationId: string;
  provider: string | null;
  lastInboundAt: string | null;
  bloqueio?: string | null;
  encerrada?: boolean;
  comoItemDeMenu?: boolean;
}

export function VideoCallButton({
  conversationId,
  provider,
  lastInboundAt,
  bloqueio: lock,
  encerrada: closed = false,
  comoItemDeMenu: asItemOfMenu = false,
}: Props) {
  const t = useT();
  const server = useMemo(() => servidorDeVideo(), []);
  const [openLocal, setOpen] = useState(false);
  const [room, setRoom] = useState<string | null>(null);

  const window = estadoDaJanela(provider, lastInboundAt, new Date());
  const windowClosed = window.tipo === "fechada";
  const reasonWindow = motivoDaJanelaFechada(window, provider, t);
  const sendingReleased = !lock && !windowClosed && !closed;

  const openLocal2 = (willOpen: boolean) => {
    if (willOpen) setRoom(novaSala());
    setOpen(willOpen);
  };

  if (!server) return null;

  return (
    <>
      {asItemOfMenu ? (
        <DropdownMenuItem
          data-testid="btn-videochamada"
          title={t("Opens a video room and sends its link through this conversation's chat.")}
          onSelect={(e) => {
            e.preventDefault();
            openLocal2(true);
          }}
        >
          <VideoCamera size={16} weight="bold" aria-hidden className="mr-2" />
          {t("Video")}
        </DropdownMenuItem>
      ) : (
        <Button
          variant="outline"
          className="shrink-0"
          onClick={() => openLocal2(true)}
          title={t("Opens a video room and sends its link through this conversation's chat.")}
          data-testid="btn-videochamada"
        >
          <VideoCamera size={16} weight="bold" aria-hidden />
          <span>{t("Video")}</span>
        </Button>
      )}

      {openLocal && room && (
        <DialogVideo
          key={room}
          conversationId={conversationId}
          sala={room}
          envioLiberado={sendingReleased}
          bloqueio={lock ?? reasonWindow}
          onFechar={() => openLocal2(false)}
        />
      )}
    </>
  );
}

function DialogVideo({
  conversationId,
  sala: roomLocal,
  envioLiberado: sendingReleasedLocal,
  bloqueio: lockLocal,
  onFechar: onClose,
}: {
  conversationId: string;
  sala: string;
  envioLiberado: boolean;
  bloqueio: string | null;
  onFechar: () => void;
}) {
  const t = useT();
  const send = useSendMessage();
  const url = urlDaSala(servidorDeVideo(), roomLocal);

  const copy = useCallback(async () => {
    if (!url) return;
    const ok = await copyToClipboard(url);
    if (ok) toast.success(t("Video call link copied."));
    else
      toast.error(t("I couldn't copy the link. Select it and copy it from the address bar."));
  }, [url, t]);

  const sendLink = useCallback(() => {
    if (!url) return;
    send.mutate(
      { conversation_id: conversationId, body: url },
      {
        onSuccess: () => {
          toast.success(t("Video call link sent in the conversation."));
          onClose();
        },
        onError: () => {
          toast.error(t("I couldn't send the link. Copy and paste it into the conversation."));
        },
      },
    );
  }, [url, conversationId, send, t, onClose]);

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col gap-4">
        <DialogHeader>
          <DialogTitle>{t("Video call")}</DialogTitle>
          <DialogDescription>
            {t(
              "The room opens in a new tab: that's where the browser asks for camera and microphone.",
            )}
          </DialogDescription>
        </DialogHeader>

        <p className="text-sm text-muted-foreground">
          {t(
            "Send the link through the chat and the contact joins from their phone, without installing anything. The room is only valid for this call.",
          )}
        </p>

        {url && (
          <Button asChild className="w-full justify-between" data-testid="btn-abrir-sala">
            <a href={url} target="_blank" rel="noopener noreferrer">
              <span className="truncate">{t("Open room in new tab")}</span>
              <ArrowSquareOut size={16} aria-hidden />
            </a>
          </Button>
        )}

        {!sendingReleasedLocal && lockLocal && (
          <p
            className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
            data-testid="video-bloqueio"
          >
            {lockLocal}
          </p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={onClose}>
            {t("Close")}
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={copy} data-testid="btn-copiar-link-video">
              {t("Copy link")}
            </Button>
            <Button
              onClick={sendLink}
              disabled={send.isPending || !sendingReleasedLocal}
              data-testid="btn-enviar-link-video"
            >
              {send.isPending ? t("Sending…") : t("Send link in the conversation")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
