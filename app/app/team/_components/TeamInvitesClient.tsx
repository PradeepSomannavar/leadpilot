"use client";

import { useState } from "react";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";
import { useTeamInvites, type TeamInvite } from "@/hooks/team/useTeamInvites";
import { useResendInvite } from "@/hooks/team/useResendInvite";
import { useRevokeInvite } from "@/hooks/team/useRevokeInvite";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ArrowsClockwise, Copy, DotsThree, Warning } from "@/lib/ui/icons";
import { copyToClipboard } from "@/lib/clipboard";
import type { InvitationStatus } from "@/lib/team/invitation-status";
import { roleLabel } from "@/lib/auth/types";

interface Props {
  /** admin: mostra as ações de reenviar/revogar. Manager só lê. */
  canManage: boolean;
}

const BADGE_VARIANT: Record<InvitationStatus, "default" | "outline" | "secondary" | "destructive"> = {
  aceito: "default",
  pendente: "outline",
  expirado: "secondary",
  revogado: "destructive",
};

export function TeamInvitesClient({ canManage }: Props) {
  const t = useT();
  const tagDoIdioma = useLanguageTag();
  const { data, isLoading, isError } = useTeamInvites();
  const resend = useResendInvite();
  const revoke = useRevokeInvite();

  const [revokeDialog, setRevokeDialog] = useState<TeamInvite | null>(null);

  const STATUS_LABEL: Record<InvitationStatus, string> = {
    aceito: t("Accepted"),
    pendente: t("Pending"),
    expirado: t("Expired"),
    revogado: t("Revoked"),
  };

  async function copyLink(url: string) {
    // Helper do repo (funciona em http://IP, self-host sem TLS), nunca a API crua.
    if (await copyToClipboard(url)) toast.success(t("Invitation link copied."));
    else toast.error(t("Couldn't copy. Copy it from the browser bar."));
  }

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;
  }
  if (isError) {
    return <p className="text-sm text-destructive">{t("Error loading invitations.")}</p>;
  }
  const invites = data?.data ?? [];

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold">{t("Invitations")}</h2>
        <p className="text-xs text-muted-foreground">
          {t("Invitations sent and their status. An accepted invitation becomes a member in the list above.")}
        </p>
      </div>

      {invites.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No invitations sent.")}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table className="max-md:block">
            <TableHeader className="max-md:hidden">
              <TableRow>
                <TableHead>{t("Email")}</TableHead>
                <TableHead>{t("Role")}</TableHead>
                <TableHead>{t("Interface")}</TableHead>
                <TableHead>{t("Status")}</TableHead>
                <TableHead>{t("Email sent")}</TableHead>
                <TableHead>{t("Sent on")}</TableHead>
                <TableHead>{t("Expires in")}</TableHead>
                <TableHead>{t("Invited by")}</TableHead>
                {canManage ? <TableHead className="w-[60px]" /> : null}
              </TableRow>
            </TableHeader>
            <TableBody className="max-md:block">
              {invites.map((inv) => {
                const emAberto = inv.status === "pendente" || inv.status === "expirado";
                return (
                  <TableRow
                    key={inv.id}
                    className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-2"
                  >
                    <TableCell className="font-medium max-md:basis-full max-md:p-0 max-md:wrap-anywhere">
                      {inv.email}
                    </TableCell>
                    <TableCell className="max-md:p-0">
                      <Badge variant="secondary">{t(roleLabel(inv.role))}</Badge>
                    </TableCell>
                    <TableCell className="text-sm max-md:hidden">
                      {inv.interface_settings?.destinations
                        ? t("Custom")
                        : inv.interface_settings?.preset === "simplified"
                          ? t("Simplified")
                          : t("Full")}
                    </TableCell>
                    <TableCell className="max-md:p-0">
                      <Badge variant={BADGE_VARIANT[inv.status]}>{STATUS_LABEL[inv.status]}</Badge>
                    </TableCell>
                    {/* No celular o cabeçalho some: o rótulo vem do atributo,
                        senão o «Sim» fica solto sem dizer do quê. */}
                    <TableCell
                      data-rotulo={t("Email sent")}
                      className="max-md:basis-full max-md:p-0 max-md:before:mr-1.5 max-md:before:text-muted-foreground max-md:before:content-[attr(data-rotulo)]"
                    >
                      {inv.email_dispatched ? (
                        <span className="text-sm text-muted-foreground">{t("Yes")}</span>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <span className="flex items-center gap-1 text-sm text-destructive">
                            <Warning size={14} weight="fill" />
                            {t("Not sent")}
                          </span>
                          {emAberto && inv.accept_url ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="w-fit gap-1 text-xs md:h-7"
                              onClick={() => copyLink(inv.accept_url!)}
                            >
                              <Copy size={13} />
                              {t("Copy link")}
                            </Button>
                          ) : null}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground max-md:hidden">
                      {new Date(inv.last_sent_at).toLocaleString(tagDoIdioma)}
                      {inv.resend_count > 0 ? (
                        <span className="ml-1 text-xs">
                          ({t("resent")} {inv.resend_count}×)
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell
                      data-rotulo={t("Expires in")}
                      className="text-sm text-muted-foreground max-md:flex-auto max-md:p-0 max-md:text-xs max-md:before:mr-1.5 max-md:before:text-muted-foreground max-md:before:content-[attr(data-rotulo)]"
                    >
                      {inv.status === "aceito"
                        ? "—"
                        : new Date(inv.expires_at).toLocaleString(tagDoIdioma)}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground max-md:hidden">
                      {inv.inviter_name ?? "—"}
                    </TableCell>
                    {canManage ? (
                      <TableCell className="max-md:ml-auto max-md:p-0">
                        {emAberto ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" aria-label={t("Actions")}>
                                <DotsThree size={20} />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                disabled={resend.isPending}
                                onClick={async () => {
                                  try {
                                    await resend.mutateAsync(inv.id);
                                    toast.success(t("Invitation resent."));
                                  } catch {
                                    /* showApiError já disparou */
                                  }
                                }}
                              >
                                <ArrowsClockwise size={16} />
                                {t("Resend")}
                              </DropdownMenuItem>
                              {inv.accept_url ? (
                                <DropdownMenuItem onClick={() => copyLink(inv.accept_url!)}>
                                  <Copy size={16} />
                                  {t("Copy link")}
                                </DropdownMenuItem>
                              ) : null}
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => setRevokeDialog(inv)}
                              >
                                {t("Revoke")}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={!!revokeDialog} onOpenChange={(o) => !o && setRevokeDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Revoke invitation")}</DialogTitle>
            <DialogDescription>
              {revokeDialog?.email}{" "}
              {t(
                "won't be able to use this invitation to join anymore. You can send a new one later.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevokeDialog(null)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={revoke.isPending}
              onClick={async () => {
                if (!revokeDialog) return;
                try {
                  await revoke.mutateAsync(revokeDialog.id);
                  toast.success(t("Invitation revoked."));
                  setRevokeDialog(null);
                } catch {
                  /* showApiError já disparou */
                }
              }}
            >
              {t("Revoke")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
