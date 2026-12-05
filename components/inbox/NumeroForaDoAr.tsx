"use client";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ReassignDialog } from "@/components/inbox/ReassignDialog";
import { useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { offlineNumberWithAlternative } from "@/lib/inbox/outros-numeros";

interface Props {
  conversationId: string;
  channelSessionId: string;
  contactId: string;
  contactPhone: string | null;
  onAbrirConversa: (id: string) => void;
}

export function NumeroForaDoAr({
  conversationId,
  channelSessionId,
  contactId,
  contactPhone,
  onAbrirConversa: onOpenConversation,
}: Props) {
  const t = useT();
  const { data: sessions } = useChannelSessions({ refetchInterval: 30_000 });
  const [openLocal, setOpen] = useState(false);

  if (!offlineNumberWithAlternative(sessions, channelSessionId)) return null;

  return (
    <div
      role="status"
      data-testid="numero-fora-do-ar"
      className="flex flex-wrap items-center justify-between gap-2 border-t bg-destructive/5 px-4 py-2 text-sm"
    >
      <span className="text-destructive">{t("This conversation's number isn't connected.")}</span>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {t("Reply on another number")}
      </Button>
      <ReassignDialog
        conversationId={conversationId}
        open={openLocal}
        onOpenChange={setOpen}
        abaInicial="numero"
        numero={{ contactId, contactPhone, channelSessionId, onAbrirConversa: onOpenConversation }}
      />
    </div>
  );
}
