"use client";
import { useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useContinuarPorOutroNumero } from "@/hooks/inbox/useContinuarPorOutroNumero";
import { type ConversaDoContato, useConversasDoContato } from "@/hooks/inbox/useConversasDoContato";
import { usePreviaDaTransferencia } from "@/hooks/inbox/usePreviaDaTransferencia";
import { useTransferConversation } from "@/hooks/inbox/useTransferConversation";
import { channelName } from "@/lib/channels/estado";
import { outrosNumerosDoContato } from "@/lib/inbox/outros-numeros";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

export type AbaDeTransferencia = "atendente" | "numero";

interface Props {
  conversationId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  abaInicial?: AbaDeTransferencia;
  numero?: {
    contactId: string;
    contactPhone: string | null;
    channelSessionId: string;
    onAbrirConversa: (id: string) => void;
  };
}

const ROLE_LABEL: Record<string, string> = {
  agent: "Agent",
  manager: "Manager",
  admin: "Admin",
};

function labelOfConversation(c: ConversaDoContato, t: (text: string) => string): string {
  const phone = c.channel_sessions?.phone_number?.trim();
  if (phone) return phone;
  const name = c.channel_sessions?.display_name?.trim();
  if (name) return name;
  return t("No number");
}

export function ReassignDialog({
  conversationId,
  open,
  onOpenChange,
  abaInicial: tabInitial = "atendente",
  numero: number,
}: Props) {
  const t = useT();
  const { user } = useAuth();
  const members = useAssignableMembers(open);
  const transfer = useTransferConversation();
  const continueLocal = useContinuarPorOutroNumero();
  const { data: sessions } = useChannelSessions({ enabled: open && number != null });
  const [toUserId, setToUserId] = useState<string>("");
  const [reason, setReason] = useState("");
  const [tab, setTab] = useState<AbaDeTransferencia>(tabInitial);
  const [toSession, setToSession] = useState<string>("");

  const options = (members.data ?? []).filter((m) => m.user_id !== user.id);
  const preview = usePreviaDaTransferencia(conversationId, toUserId, open);
  const numberNew = preview.data?.numero ?? null;
  const deal = preview.data?.negocio ?? null;
  const destination = options.find((m) => m.user_id === toUserId);
  const ownerOfDeal = deal?.dono_user_id ?? null;
  const nameOfWhoStays =
    ownerOfDeal === null
      ? t("another agent")
      : ownerOfDeal === user.id
        ? t("you")
        : (() => {
            const member = (members.data ?? []).find((m) => m.user_id === ownerOfDeal);
            return member ? rotuloDoMembro(member, t) : t("another agent");
          })();
  const numbers = number ? outrosNumerosDoContato(sessions, number.channelSessionId) : [];
  const hasTabNumber = number != null && numbers.length > 0;
  const tabCurrent = hasTabNumber ? tab : "atendente";
  const otherConversations = useConversasDoContato(number?.contactId, open && tabCurrent === "atendente");

  function close(v: boolean) {
    if (!v) {
      setToUserId("");
      setReason("");
      setToSession("");
      setTab(tabInitial);
    }
    onOpenChange(v);
  }

  function continueByNumber() {
    if (!number || !toSession) return;
    continueLocal.mutate(
      { contact_id: number.contactId, channel_session_id: toSession },
      {
        onSuccess: (id) => {
          close(false);
          number.onAbrirConversa(id);
        },
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Transfer conversation")}</DialogTitle>
          <DialogDescription>
            {t(
              "The transfer is immediate: the chosen agent becomes the owner now, and the change is recorded in the history.",
            )}
          </DialogDescription>
        </DialogHeader>

        {hasTabNumber && (
          <Tabs value={tabCurrent} onValueChange={(v) => setTab(v as AbaDeTransferencia)}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="atendente">{t("Agent")}</TabsTrigger>
              <TabsTrigger value="numero" data-testid="aba-transferir-numero">
                {t("Number")}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}

        {tabCurrent === "numero" && number ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="reassign-numero">{t("Continue on the number")}</Label>
              <Select value={toSession} onValueChange={setToSession}>
                <SelectTrigger id="reassign-numero" className="w-full" data-testid="select-outro-numero">
                  <SelectValue placeholder={t("Choose the number")} />
                </SelectTrigger>
                <SelectContent>
                  {numbers.map((n) => (
                    <SelectItem key={n.id} value={n.id} disabled={!n.conectado}>
                      {channelLabel(n, t)}
                      <span className="ml-1 text-muted-foreground">
                        · {n.conectado ? t("Connected") : t("Disconnected")}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {number.contactPhone ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  "The client now receives messages through the chosen number. If the conversation there is free, you become the owner. This number's history stays in this conversation.",
                )}
              </p>
            ) : (
              <p className="text-xs text-destructive" role="status">
                {t("This contact has no saved phone number, so you can't reach them on another number.")}
              </p>
            )}
          </div>
        ) : (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="reassign-target">{t("Transfer to")}</Label>
            <Select value={toUserId} onValueChange={setToUserId}>
              <SelectTrigger id="reassign-target" className="w-full">
                <SelectValue
                  placeholder={members.isLoading ? t("Loading agents…") : t("Choose the agent")}
                />
              </SelectTrigger>
              <SelectContent>
                {options.map((m) => (
                  <SelectItem key={m.user_id} value={m.user_id}>
                    {rotuloDoMembro(m, t)}
                    <span className="ml-1 text-muted-foreground">
                      · {t(ROLE_LABEL[m.role] ?? m.role)}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!members.isLoading && options.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {t("No other agent available in this organization.")}
              </p>
            )}
            {numberNew && destination && (
              <p className="text-xs text-muted-foreground" role="status" data-testid="aviso-numero-da-transferencia">
                {t("The conversation will continue on {nome}'s number ({numero}).")
                  .replace("{nome}", rotuloDoMembro(destination, t))
                  .replace("{numero}", numberNew.phone_number?.trim() || channelName(numberNew, t))}
              </p>
            )}
            {deal && destination && preview.isSuccess && deal.leva && (
              <p className="text-xs text-muted-foreground" role="status" data-testid="aviso-negocio-acompanha">
                {t("This contact's open deal goes along with the conversation.")}
              </p>
            )}
            {deal && destination && preview.isSuccess && !deal.leva && (
              <p className="text-xs text-muted-foreground" role="status" data-testid="aviso-negocio-fica">
                {ownerOfDeal === null
                  ?
                    t("This contact's open deal stays where it is — the conversation goes without it.")
                  : t("This contact's open deal stays with {nome} — the conversation goes without it.").replace(
                      "{nome}",
                      nameOfWhoStays,
                    )}
              </p>
            )}
            {!numberNew && destination && preview.isSuccess && (
              <p className="text-xs text-muted-foreground" role="status" data-testid="aviso-numero-atual-da-transferencia">
                {t(
                  "The conversation continues on its current number: the destination has no connected number on the same channel, or the contact already has a conversation on their number.",
                )}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="reassign-reason">{t("Reason (optional)")}</Label>
            <Textarea
              id="reassign-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("E.g.: client asked to speak with finance")}
              maxLength={500}
              rows={2}
            />
          </div>

          {number?.contactId && tabCurrent === "atendente" && (
            <div className="space-y-1.5" data-testid="conversas-do-contato">
              <Label>{t("Conversations with this contact")}</Label>
              {otherConversations.isSuccess &&
                (otherConversations.data ?? []).filter((c) => c.id !== conversationId).length === 0 && (
                  <p className="text-xs text-muted-foreground" data-testid="conversas-do-contato-vazio">
                    {t("This contact has no other conversation.")}
                  </p>
                )}
              <ul className="space-y-1">
                {(otherConversations.data ?? [])
                  .filter((c) => c.id !== conversationId)
                  .map((c) => (
                    <li
                      key={c.id}
                      className="flex items-center justify-between gap-2 text-xs"
                      data-testid={`conversa-do-contato-${c.id}`}
                    >
                      <span className="min-w-0 truncate">
                        {labelOfConversation(c, t)}
                        {c.assigned_to_user_name ? ` · ${c.assigned_to_user_name}` : ""}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          close(false);
                          number?.onAbrirConversa?.(c.id);
                        }}
                      >
                        {t("Open")}
                      </Button>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>
            {t("Cancel")}
          </Button>
          {tabCurrent === "numero" ? (
            <Button
              disabled={!toSession || !number?.contactPhone || continueLocal.isPending}
              onClick={continueByNumber}
              data-testid="btn-continuar-pelo-numero"
            >
              {continueLocal.isPending ? t("Opening…") : t("Continue on this number")}
            </Button>
          ) : (
          <Button
            disabled={!toUserId || transfer.isPending}
            onClick={() =>
              transfer.mutate(
                {
                  conversation_id: conversationId,
                  to_user_id: toUserId,
                  reason: reason.trim() || undefined,
                },
                { onSuccess: () => close(false) },
              )
            }
          >
            {transfer.isPending ? t("Transferring…") : t("Transfer")}
          </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
