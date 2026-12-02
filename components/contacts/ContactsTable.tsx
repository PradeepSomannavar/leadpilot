"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";

import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format, formatRelative, isToday, isYesterday } from "date-fns";
import { toast } from "sonner";
import { apiClient } from "@/lib/api/client";
import { CaretDown, CaretUp, ChatCircle, Check, PencilSimple, Trash } from "@/lib/ui/icons";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useDeleteContact, mensagemDeBloqueioPorVinculo } from "@/hooks/contacts/useDeleteContact";
import type { ContactOrderBy } from "@/lib/schemas/contacts";
import type { Contact } from "@/lib/types/contacts";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { useConversaNovaComEscolhaDeCanal } from "@/components/channels/SeletorDeCanalParaConversa";
import { EditContactDialog } from "@/components/contacts/EditContactDialog";

interface Props {
  contacts: Contact[];
  orderBy: ContactOrderBy;
  orderDir: "asc" | "desc";
  onSort: (column: ContactOrderBy) => void;
  selecionados?: Set<string>;
  onAlternarSelecao?: (id: string) => void;
  onSelecionarTodosVisiveis?: () => void;
}

function displayName(c: Contact, t: (text: string) => string = (textLocal) => textLocal): string {
  return rotuloParaAEquipe(c, t);
}

function formatLastActivity(iso: string, locale: Locale, now = new Date()): string {
  const d = new Date(iso);
  if (isToday(d) || isYesterday(d)) {
    return formatRelative(d, now, { locale: locale });
  }
  return format(d, "dd/MM/yyyy", { locale: locale });
}

function SortableHead({
  label,
  column,
  orderBy,
  orderDir,
  onSort,
  className,
}: {
  label: string;
  column: ContactOrderBy;
  orderBy: ContactOrderBy;
  orderDir: "asc" | "desc";
  onSort: (column: ContactOrderBy) => void;
  className?: string;
}) {
  const active = orderBy === column;
  const muted = "text-muted-foreground";
  const emphasis = "text-foreground";

  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
        aria-sort={active ? (orderDir === "asc" ? "ascending" : "descending") : "none"}
      >
        {label}
        <span className="inline-flex flex-col -space-y-1" aria-hidden>
          <CaretUp
            size={12}
            weight="bold"
            className={active && orderDir === "asc" ? emphasis : muted}
          />
          <CaretDown
            size={12}
            weight="bold"
            className={active && orderDir === "desc" ? emphasis : muted}
          />
        </span>
      </button>
    </TableHead>
  );
}

export function ContactsTable({
  contacts,
  orderBy,
  orderDir,
  onSort,
  selecionados: selectedItems,
  onAlternarSelecao: onToggleSelection,
  onSelecionarTodosVisiveis: onSelectAllVisibleItems,
}: Props) {
  const localeOfData = useLocaleDeData();
  const t = useT();
  const orgActive = useActiveOrg();
  const customersEnabled = orgActive?.cliente_pela_agenda === true;
  const vocabularyOfTags = useContactTagVocabulary(orgActive?.orgId ?? null);
  const del = useDeleteContact();
  const [target, setTarget] = useState<Contact | null>(null);
  const [contactInEditing, setContactInEditing] = useState<Contact | null>(null);
  const router = useRouter();
  const qc = useQueryClient();
  const {
    iniciarConversa: openConversation,
    abrindo: opening,
    seletor: selectorOfChannel,
  } = useConversaNovaComEscolhaDeCanal({
    aoAbrir: async (conversationId) => {
      await qc.invalidateQueries({ queryKey: ["contacts"] });
      router.push(`/app/inbox?id=${conversationId}`);
    },
  });

  const targetId = target?.id ?? null;
  const links = useQuery({
    queryKey: ["contato-vinculos-para-excluir", targetId],
    enabled: targetId !== null,
    retry: false,
    queryFn: async () => {
      if (!targetId) return { vinculos: [], por_tabela: {} };
      const body = await apiClient.get<{
        data?: { vinculos: string[]; por_tabela: Record<string, number> };
      }>(`/api/v1/contacts/${targetId}/vinculos`);
      return body.data ?? { vinculos: [], por_tabela: {} };
    },
  });
  const noticeOfLink = target ? mensagemDeBloqueioPorVinculo(links.data, t) : null;

  async function startConversation(c: Contact) {
    if (!c.phone_number || opening) return;
    await openConversation({ contact_id: c.id, phone_number: c.phone_number });
  }

  async function confirmDeletion() {
    if (!target) return;
    try {
      await del.mutateAsync(target.id);
      toast.success(t("Contact deleted."));
      setTarget(null);
    } catch {
      // hook handles toast
    }
  }

  const indentUnderOName = onToggleSelection ? "max-md:pl-7.5" : "max-md:pl-0";

  return (
    <>
    <Table className="max-md:block">
      <TableHeader className="max-md:hidden">
        <TableRow>
          {onToggleSelection && (
            <TableHead className="w-[40px]">
              <button
                type="button"
                role="checkbox"
                aria-checked={
                  selectedItems ? contacts.every((c) => selectedItems.has(c.id)) : false
                }
                aria-label={t("Select all visible contacts")}
                title={t("Select all")}
                data-testid="selecionar-todos-contatos"
                onClick={onSelectAllVisibleItems}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-muted-foreground bg-background transition-colors hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
              >
                {selectedItems && contacts.every((c) => selectedItems.has(c.id)) && (
                  <Check size={12} weight="bold" aria-hidden />
                )}
              </button>
            </TableHead>
          )}
          <SortableHead
            label={t("Name")}
            column="display_name"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <SortableHead
            label={t("Email")}
            column="email"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <SortableHead
            label={t("Phone")}
            column="phone_number"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <TableHead>{t("Tags")}</TableHead>
          <SortableHead
            label={t("Last activity")}
            column="last_activity_at"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <TableHead>{t("Status")}</TableHead>
          <TableHead className="w-[88px]">
            <span className="sr-only">{t("Actions")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="max-md:block">
        {contacts.map((c) => (
          <TableRow
            key={c.id}
            className="cursor-pointer max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3.5 max-md:px-4 max-md:py-2"
          >
            {onToggleSelection && (
              <TableCell className="max-md:p-0">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={selectedItems?.has(c.id) ?? false}
                  aria-label={`${t("Select contact")} ${displayName(c, t)}`}
                  data-testid={`selecionar-contato-${c.id}`}
                  onClick={() => onToggleSelection(c.id)}
                  className="relative flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-muted-foreground bg-background transition-colors hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:before:absolute pointer-coarse:before:-inset-3.5"
                >
                  {selectedItems?.has(c.id) && <Check size={12} weight="bold" aria-hidden />}
                </button>
              </TableCell>
            )}
            <TableCell className="font-medium max-md:min-w-0 max-md:flex-1 max-md:p-0 max-md:wrap-anywhere">
              <Link
                href={`/app/contacts/${c.id}`}
                className="hover:underline max-md:flex max-md:min-h-11 max-md:items-center"
              >
                {displayName(c)}
              </Link>
            </TableCell>
            <TableCell className="text-muted-foreground max-md:hidden">
              {c.email ?? "—"}
            </TableCell>
            <TableCell
              className={`text-muted-foreground max-md:basis-full max-md:py-0 max-md:pr-0 max-md:text-xs ${indentUnderOName}`}
            >
              {c.phone_number ? phoneForDisplay(c.phone_number) : "—"}
            </TableCell>
            <TableCell className="max-md:hidden">
              <div className="flex flex-wrap gap-1">
                {c.tags.length === 0
                  ? <span className="text-muted-foreground text-xs">—</span>
                  : c.tags.map((tag) => (
                      <ChipDeEtiqueta key={tag} tag={tag} />
                    ))}
              </div>
            </TableCell>
            <TableCell
              className={`text-muted-foreground text-sm max-md:py-0 max-md:pr-0 max-md:text-xs ${indentUnderOName}`}
            >
              {c.last_activity_at
                ? formatLastActivity(c.last_activity_at, localeOfData)
                : "—"}
            </TableCell>
            <TableCell className="max-md:min-w-0 max-md:flex-1 max-md:p-0">
              <div className="flex flex-wrap gap-1">
                {c.is_anonymized && <Badge variant="destructive">{t("Anonymized")}</Badge>}
                {c.is_blocked && <Badge variant="warning">{t("Blocked")}</Badge>}
                {c.is_personal && <Badge variant="secondary">{t("Personal")}</Badge>}
                {customersEnabled && c.first_service_at && (
                  <Badge variant="secondary">{t("Client")}</Badge>
                )}
                {!c.is_anonymized && !c.is_blocked && !c.is_personal && (
                  <Badge variant="success">{t("Active")}</Badge>
                )}
              </div>
            </TableCell>
            <TableCell className="max-md:p-0">
              <div className="flex items-center justify-end gap-0.5">
                {c.conversa ? (
                  <Button variant="ghost" size="icon" className="md:h-8 md:w-8" asChild>
                    <Link
                      href={`/app/inbox?id=${c.conversa.id}`}
                      title={t("Open conversation in Inbox")}
                      aria-label={`${t("Open conversation with")} ${displayName(c, t)} ${t("in the Inbox")}`}
                    >
                      <ChatCircle size={16} weight="regular" aria-hidden />
                      {c.conversa.unread > 0 && (
                        <span className="sr-only">{c.conversa.unread} {t("unread")}</span>
                      )}
                    </Link>
                  </Button>
                ) : c.phone_number ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="md:h-8 md:w-8"
                    title={t("Start conversation in the Inbox")}
                    aria-label={`${t("Start conversation with")} ${displayName(c, t)} ${t("in the Inbox")}`}
                    disabled={opening}
                    onClick={() => void startConversation(c)}
                  >
                    <ChatCircle size={16} weight="regular" aria-hidden />
                  </Button>
                ) : null}
                {!c.is_anonymized && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="md:h-8 md:w-8"
                    title={t("Edit contact")}
                    aria-label={`${t("Edit contact")} ${displayName(c, t)}`}
                    onClick={() => setContactInEditing(c)}
                  >
                    <PencilSimple size={16} weight="regular" aria-hidden />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-error-fg md:h-8 md:w-8"
                  title={t("Delete contact")}
                  aria-label={`${t("Delete contact")} ${displayName(c, t)}`}
                  onClick={() => setTarget(c)}
                >
                  <Trash size={16} weight="regular" aria-hidden />
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>

    <AlertDialog open={target !== null} onOpenChange={(open) => { if (!open) setTarget(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Delete contact?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {target
              ? `${t("This removes")} ${displayName(target, t)} ${t("and the associated conversation, if any. This action can't be undone.")}`
              : null}
            {noticeOfLink ? (
              <span className="mt-2 block text-sm font-medium text-warning-fg">
                {noticeOfLink}{" "}
                <Link href="/app/agenda" className="underline">
                  {t("Open Calendar")}
                </Link>
              </span>
            ) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={del.isPending}>{t("Cancel")}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => void confirmDeletion()}
            disabled={del.isPending}
          >
            {del.isPending ? t("Deleting…") : t("Delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    {contactInEditing && (
      <EditContactDialog
        contact={contactInEditing}
        open
        onOpenChange={(v) => { if (!v) setContactInEditing(null); }}
        vocabulario={vocabularyOfTags.data}
      />
    )}
    {selectorOfChannel}
    </>
  );
}
