"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  type ConversationTarget,
  useNewConversationWithChannelChoice,
} from "@/components/channels/ChannelPickerForConversation";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api/client";
import { normalizePhoneBR, phoneForDisplay, samePhone } from "@/lib/channels/phone-variants";
import { labelForTeam } from "@/lib/contacts/contact-label";
import { takeOverConversationOnOpen } from "@/lib/inbox/take-over-conversation-on-open";
import { ChatCircle, UserCircle, Users } from "@/lib/ui/icons";
import { useAuth, usePermission } from "@/hooks/auth/AuthProvider";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useT } from "@/hooks/i18n/useT";
import { useMessageTemplates } from "@/hooks/inbox/useMessageTemplates";
import type { Contact } from "@/lib/types/contacts";
import { cn } from "@/lib/utils";

function BodyOfPanel({
  abrindo: opening,
  aoConfirmar: onConfirm,
  aoCancelar: onCancel,
}: {
  abrindo: boolean;
  aoConfirmar: (dataLocal: { alvo: ConversationTarget; mensagem: string }) => void;
  aoCancelar: () => void;
}) {
  const t = useT();
  const [term, setTerm] = useState("");
  const [termSearched, setTermSearched] = useState("");
  const [nameLocal, setName] = useState("");
  const [message, setMessage] = useState("");
  const [template, setTemplate] = useState("");
  const [contactChosen, setContactChosen] = useState<Contact | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setTermSearched(term.trim()), 250);
    return () => clearTimeout(id);
  }, [term]);

  const searchLocal = useContactList({ search: termSearched || undefined, limit: 20 });
  const contacts = useMemo(
    () =>
      (searchLocal.data?.pages.flatMap((page) => page.data) ?? []).filter(
        (c) => !c.is_anonymized && Boolean(c.phone_number),
      ),
    [searchLocal.data],
  );

  const phone = normalizePhoneBR(term);

  const contactOfPhone = useMemo(() => {
    if (!phone) return null;
    return contacts.find((c) => c.phone_number && samePhone(c.phone_number, phone)) ?? null;
  }, [contacts, phone]);

  const targetContact = contactChosen ?? contactOfPhone;
  const others = contacts.filter((c) => c.id !== targetContact?.id);

  const templates = useMessageTemplates();
  const listOfTemplates = templates.data ?? [];

  const targetLocal: ConversationTarget | null = targetContact
    ? { contact_id: targetContact.id }
    : phone
      ? { phone_number: phone, ...(nameLocal.trim() ? { name: nameLocal.trim() } : {}) }
      : null;

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="iniciar-conversa-para-quem">{t("For whom")}</Label>
          <Input
            id="iniciar-conversa-para-quem"
            value={term}
            autoComplete="off"
            placeholder={t("Phone or contact name")}
            onChange={(event) => {
              setTerm(event.target.value);
              setContactChosen(null);
            }}
          />

          {targetContact ? (
            <div
              className={cn(
                "flex items-center gap-2 rounded-lg border border-primary bg-primary/5 px-3 py-2",
                "text-sm",
              )}
            >
              <UserCircle size={16} weight="regular" aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {t("Existing contact")}: {labelForTeam(targetContact, t)}
              </span>
            </div>
          ) : phone ? (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <UserCircle size={16} weight="regular" aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {t("New contact")}: {phoneForDisplay(phone)}
              </span>
            </div>
          ) : null}

          {others.length > 0 && (
            <div className="max-h-40 space-y-1 overflow-y-auto pt-1">
              {others.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left text-sm",
                    "hover:border-accent hover:bg-accent-soft",
                  )}
                  onClick={() => setContactChosen(c)}
                >
                  <Users size={16} weight="regular" aria-hidden className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{labelForTeam(c, t)}</span>
                  {c.phone_number && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {phoneForDisplay(c.phone_number)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {termSearched.length >= 2 && !searchLocal.isFetching && others.length === 0 && !targetContact && (
            <p className="text-xs text-muted-foreground">{t("No contact found")}</p>
          )}
        </div>

        {!targetContact && (
          <div className="space-y-1.5">
            <Label htmlFor="iniciar-conversa-nome">{t("Name (optional)")}</Label>
            <Input
              id="iniciar-conversa-nome"
              value={nameLocal}
              autoComplete="off"
              placeholder={t("How the contact appears in the CRM")}
              onChange={(eventLocal) => setName(eventLocal.target.value)}
            />
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="iniciar-conversa-mensagem">{t("First message")}</Label>
            {listOfTemplates.length > 0 && (
              <Select
                value={template}
                onValueChange={(chosen) => {
                  setTemplate(chosen);
                  const found = listOfTemplates.find((m) => m.id === chosen);
                  if (found) setMessage(found.body);
                }}
              >
                <SelectTrigger
                  className="h-7 w-auto gap-1 text-xs"
                  aria-label={t("Use a message template")}
                >
                  <SelectValue placeholder={t("Use a message template")} />
                </SelectTrigger>
                <SelectContent>
                  {listOfTemplates.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <Textarea
            id="iniciar-conversa-mensagem"
            value={message}
            rows={3}
            placeholder={t("What to tell the contact (optional)")}
            onChange={(eventLocal2) => setMessage(eventLocal2.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("The conversation opens assigned to you: the AI does not take over this service.")}
          </p>
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={opening} onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button
          type="button"
          disabled={!targetLocal || opening}
          aria-busy={opening}
          onClick={() => {
            if (targetLocal) onConfirm({ alvo: targetLocal, mensagem: message.trim() });
          }}
        >
          {opening ? t("Opening…") : t("Create conversation")}
        </Button>
      </DialogFooter>
    </>
  );
}

export function StartConversationDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { user } = useAuth();
  const firstMessage = useRef("");

  const { iniciarConversa: startConversation, abrindo: openingLocal, seletor: selector } = useNewConversationWithChannelChoice({
    aoAbrir: async (conversationId) => {
      const claimed = await takeOverConversationOnOpen(conversationId, { userId: user.id, t });

      const text = firstMessage.current.trim();
      if (text && claimed) {
        try {
          await apiClient.post("/api/v1/messages", { conversation_id: conversationId, body: text });
        } catch {
          toast.error(t("The conversation opened, but the first message could not be sent."));
        }
      }

      await qc.invalidateQueries({ queryKey: ["conversations"] });
      onOpenChange(false);
      router.push(`/app/inbox?id=${conversationId}`);
    },
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("New conversation")}</DialogTitle>
            <DialogDescription>
              {t(
                "Say who it is for and what to say. You choose the outgoing channel when there is more than one number.",
              )}
            </DialogDescription>
          </DialogHeader>
          <BodyOfPanel
            abrindo={openingLocal}
            aoCancelar={() => onOpenChange(false)}
            aoConfirmar={({ alvo: targetLocal2, mensagem: messageLocal }) => {
              firstMessage.current = messageLocal;
              void startConversation(targetLocal2);
            }}
          />
        </DialogContent>
      </Dialog>

      {selector}
    </>
  );
}

export function StartConversationButton() {
  const t = useT();
  const canStart = usePermission("inbox.claim");
  const [openLocal, setOpen] = useState(false);

  if (!canStart) return null;

  return (
    <>
      <div className="px-3 pt-3">
        <Button
          type="button"
          variant="outline"
          className="w-full justify-center gap-2"
          onClick={() => setOpen(true)}
        >
          <ChatCircle size={16} weight="regular" aria-hidden />
          {t("Start conversation")}
        </Button>
      </div>
      <StartConversationDialog open={openLocal} onOpenChange={setOpen} />
    </>
  );
}
