"use client";
import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UsersThree } from "@/lib/ui/icons";
import { ApiError } from "@/lib/api/types";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import {
  useConvidarParticipante,
  useParticipantesDaConversa,
  useRemoverParticipante,
} from "@/hooks/inbox/useParticipantesDaConversa";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

interface Props {
  conversationId: string;
  podeConvidar: boolean;
  atendenteId?: string;
  somenteLeitura?: boolean;
  modo?: "completo" | "presenca";
}

function initials(name: string | null | undefined): string {
  const parts = (name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

interface PropsOfDialog {
  conversationId: string;
  aberto: boolean;
  onAbertoChange: (openLocal: boolean) => void;
}

export function DialogoDeConvite({ conversationId, aberto: openLocal2, onAbertoChange: onOpenChangeLocal }: PropsOfDialog) {
  const t = useT();
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);

  const participants = useParticipantesDaConversa(conversationId, true);
  const invite = useConvidarParticipante(conversationId);
  const members = useAssignableMembers(openLocal2);
  const idsThatParticipate = new Set((participants.data ?? []).map((p) => p.user_id));

  async function confirmInvitation() {
    if (!target || invite.isPending) return;
    setError(null);
    try {
      await invite.mutateAsync(target);
      onOpenChangeLocal(false);
      setTarget("");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : t("Could not invite right now. Try again."),
      );
    }
  }

  return (
    <Dialog
      open={openLocal2}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChangeLocal(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Invite a colleague")}</DialogTitle>
          <DialogDescription>
            {t(
              "The invitee starts seeing this conversation and its messages and can reply alongside. The conversation owner stays the same.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="convite-participante">{t("Invite to attend together")}</Label>
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger id="convite-participante" className="w-full" data-testid="select-colega">
              <SelectValue
                placeholder={members.isLoading ? t("Loading colleagues…") : t("Choose the colleague")}
              />
            </SelectTrigger>
            <SelectContent>
              {(members.data ?? []).map((m) => {
                const alreadyParticipates = idsThatParticipate.has(m.user_id);
                return (
                  <SelectItem key={m.user_id} value={m.user_id} disabled={alreadyParticipates}>
                    {rotuloDoMembro(m, t)}
                    {alreadyParticipates && (
                      <span className="ml-1 text-muted-foreground">· {t("Already participating")}</span>
                    )}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          {!members.isLoading && (members.data ?? []).length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t("No other agent available in this organization.")}
            </p>
          )}
          {error !== null && (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChangeLocal(false)}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={!target || invite.isPending}
            onClick={confirmInvitation}
            data-testid="confirmar-convite"
          >
            {invite.isPending ? t("Inviting…") : t("Invite")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ParticipantesDaConversa({ conversationId, podeConvidar: canInvite, atendenteId: attendantId, somenteLeitura: onlyRead = false, modo: mode = "completo" }: Props) {
  const t = useT();
  const [openLocal3, setOpen] = useState(false);
  const [errorRemoval, setErrorRemoval] = useState<string | null>(null);

  const participantsLocal = useParticipantesDaConversa(conversationId, true);
  const remove = useRemoverParticipante(conversationId);
  const list = participantsLocal.data ?? [];
  const membersLocal = useAssignableMembers(canInvite || list.length > 0);
  const nameOf = (userId: string) => {
    const member = (membersLocal.data ?? []).find((m) => m.user_id === userId);
    return member?.full_name ?? null;
  };

  const showsPresence = list.length > 0;
  const showsInvitation = mode === "completo" && canInvite && !onlyRead;
  if (!showsPresence && !showsInvitation) return null;

  async function removeColleague(userId: string) {
    setErrorRemoval(null);
    try {
      await remove.mutateAsync(userId);
    } catch (err) {
      setErrorRemoval(err instanceof ApiError ? err.message : t("Could not remove now. Try again."));
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {showsPresence && (
        <div
          className="flex items-center"
          data-testid="participantes-do-atendimento"
          aria-label={t("Who is participating in this conversation")}
        >
          {list.map((p) => {
            const nameLocal = nameOf(p.user_id) ?? rotuloDoMembro({ user_id: p.user_id }, t);
            const avatar = (
              <Avatar
                key={p.id}
                className="-ml-1.5 h-6 w-6 border border-background first:ml-0"
                data-testid={`participante-${p.user_id}`}
                title={nameLocal}
              >
                <AvatarFallback className="bg-surface-elevated text-[10px] font-medium text-text-muted">
                  {initials(nameOf(p.user_id))}
                </AvatarFallback>
              </Avatar>
            );
            const canRemove = !onlyRead && (canInvite || p.user_id === attendantId);
            if (!canRemove) return avatar;
            return (
              <DropdownMenu key={p.id}>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={`${t("Who is participating in this conversation")}: ${nameLocal}`} disabled={remove.isPending} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                    {avatar}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onSelect={() => { void removeColleague(p.user_id); }}>
                    {p.user_id === attendantId ? t("Leave conversation") : t("Remove participant")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            );
          })}
        </div>
      )}

      {showsInvitation && (
        <Button
          size="sm"
          variant="outline"
          data-testid="convidar-participante"
          title={t("Invites a colleague to attend together — the conversation owner does not change.")}
          onClick={() => setOpen(true)}
        >
          <UsersThree size={14} aria-hidden className="mr-1" />
          {t("Invite")}
        </Button>
      )}
      {errorRemoval && <p role="alert" className="text-xs text-destructive">{errorRemoval}</p>}

      {showsInvitation && (
        <DialogoDeConvite
          conversationId={conversationId}
          aberto={openLocal3}
          onAbertoChange={setOpen}
        />
      )}
    </div>
  );
}
