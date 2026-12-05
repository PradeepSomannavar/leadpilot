"use client";
import { useMemo, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { contactLabel } from "@/lib/contacts/rotulo-do-contato";
import { filterDestinations } from "@/lib/inbox/filtrar-destinos";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

interface Props {
  open: boolean;
  onOpenChange: (openLocal: boolean) => void;
  conversas: ConversationWithContact[];
  conversationIdAtual: string | null;
  enviando: boolean;
  onEscolher: (conversationId: string) => void;
}

export function EncaminharDialog({
  open,
  onOpenChange,
  conversas: conversations,
  conversationIdAtual: conversationIdCurrent,
  enviando: sending,
  onEscolher: onChoose,
}: Props) {
  const t = useT();
  const [search, setSearch] = useState("");

  const destinations = useMemo(() => {
    const all = conversations
      .filter((c) => c.id !== conversationIdCurrent)
      .map((c) => ({
        id: c.id,
        rotulo: contactLabel(c.contacts, t),
      }));
    return filterDestinations(all, search);
  }, [conversations, conversationIdCurrent, search, t]);

  return (
    <Dialog
      open={open}
      onOpenChange={(openLocal2) => {
        if (!openLocal2) setSearch("");
        onOpenChange(openLocal2);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Forward message")}</DialogTitle>
          <DialogDescription>{t("Choose the conversation that will receive this message.")}</DialogDescription>
        </DialogHeader>

        <Input
          aria-label={t("Search conversation")}
          placeholder={t("Search conversation")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />

        <div className="max-h-72 space-y-1 overflow-y-auto py-1">
          {destinations.length === 0 ? (
            <p className="px-1 py-6 text-center text-sm text-muted-foreground">
              {t("No conversation found.")}
            </p>
          ) : (
            destinations.map((destination) => (
              <Button
                key={destination.id}
                type="button"
                variant="ghost"
                disabled={sending}
                onClick={() => onChoose(destination.id)}
                className="w-full justify-start truncate font-normal"
              >
                {destination.rotulo}
              </Button>
            ))
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" disabled={sending} onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
