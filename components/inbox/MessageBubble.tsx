"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { format } from "date-fns";
import { useT } from "@/hooks/i18n/useT";
import { ArrowBendUpLeft, ArrowBendUpRight, CalendarX, CaretDown, Check, Checks, Clock, DownloadSimple, FileText, PencilSimple, Robot, Trash, WarningOctagon } from "@/lib/ui/icons";
import { mediaDownloadSrc } from "@/components/inbox/media/media-utils";
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { Message } from "@/lib/types/messaging";
import type { ReacaoNoBalao } from "@/lib/inbox/reacoes-no-fio";
import { lerMencoesDeGrupo, textoComMencoesResolvidas } from "@/lib/messaging/mencoes-de-grupo";
import { lerRemetenteDeGrupo, rotuloDoRemetente } from "@/lib/messaging/remetente-de-grupo";
import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";
import { primeiroNomeDeQuemEnviou } from "@/lib/inbox/nome-no-balao";
import { hrefDoCompromisso, puloDaAgendaDaMensagem } from "@/lib/inbox/pulo-da-agenda";
import { CitationButton } from "@/components/ai/CitationButton";
import { MediaRenderer } from "@/components/inbox/media/MediaRenderer";
import { MediaUnavailable } from "@/components/inbox/media/MediaUnavailable";
import { ContactCard } from "@/components/inbox/media/ContactCard";
import { LocationCard } from "@/components/inbox/media/LocationCard";
import { localizacaoDaMensagem } from "@/lib/messaging/localizacao";
import { lerBotoesDoModelo } from "@/lib/messaging/botoes-do-modelo";
import { reenvioDaMensagem } from "@/lib/messaging/reenvio";
import { ApiError } from "@/lib/api/types";
import { resolveSharedContact } from "@/lib/messaging/contact-card";
import { lerAnuncioDaMensagem } from "@/lib/leads/atribuicao-de-anuncio";
import { marcadorDaApagada, textoDaApagadaApareceNaInbox } from "@/lib/messaging/apagada";
import { TextoRetidoDaMensagem } from "@/components/inbox/TextoRetidoDaMensagem";
import { AnuncioCard } from "@/components/inbox/AnuncioCard";
import { TextoComLinks } from "@/components/inbox/TextoComLinks";
import {
  extractCitations,
  isAiGeneratedMessage,
} from "@/lib/ai/citations/types";

const PickerOfReaction = lazy(() => import("@emoji-mart/react"));
const REACTIONS_INITIALS = ["👍", "❤️", "😂", "😮", "🙏"];

export function colunasDoSeletorDeReacao(widthOfWindow: number): number {
  return Math.max(6, Math.min(9, Math.floor((widthOfWindow - 58 - 28) / 36)));
}
const REACTIONS_STORAGE = ["desk", "comm:reacoes-frequentes:v1"].join("");

function readCounts(): Record<string, number> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(REACTIONS_STORAGE) ?? "{}");
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data).filter(([emoji, n]) =>
      emoji.length > 0 && emoji.length <= 64 && typeof n === "number" && Number.isFinite(n) && n > 0,
    ));
  } catch { return {}; }
}

function fiveMoreUsedItems(counts: Record<string, number>): string[] {
  const usedItems = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([emoji]) => emoji);
  return [...new Set([...usedItems, ...REACTIONS_INITIALS])].slice(0, 5);
}

function registerReaction(emoji: string): string[] {
  const countsLocal = readCounts();
  countsLocal[emoji] = (countsLocal[emoji] ?? 0) + 1;
  try { localStorage.setItem(REACTIONS_STORAGE, JSON.stringify(countsLocal)); } catch { /* Sem armazenamento, o menu ainda funciona. */ }
  return fiveMoreUsedItems(countsLocal);
}

interface Props {
  message: Message;
  searchMatch?: boolean;
  debugCitations?: boolean;
  onResponder?: (m: Message) => void;
  onEncaminhar?: (m: Message) => void;
  citada?: Message | null;
  destacada?: boolean;
  onIrParaCitada?: (id: string) => void;
  reacoes?: ReacaoNoBalao[];
  onReagir?: (emoji: string) => Promise<void>;
  viewerUserId?: string | null;
  onEditar?: (text: string) => Promise<void>;
  onApagar?: () => Promise<void>;
  onOcultar?: () => Promise<void>;
  onRestaurar?: () => Promise<void>;
  onReenviar?: (confirmed: boolean) => Promise<void>;
  podeReenviarDeOutros?: boolean;
}

const EXITS_AUTOMATICALLY_WHEN_RETURN = new Set(["ai", "automation", "system"]);

function AckIndicator({ status, deliveredAt, readAt, paradaSemConexao: stoppedWithoutConnection, saiSozinha: exitsAutomatically, t }: {
  status: string;
  deliveredAt?: string | null;
  readAt?: string | null;
  paradaSemConexao: boolean; saiSozinha: boolean; t: (textLocal: string) => string;
}) {
  if (stoppedWithoutConnection) {
    return exitsAutomatically ? (
      <span className="inline-flex items-center gap-0.5 font-semibold">
        <Clock size={10} weight="bold" aria-hidden /> {t("Waiting for connection")}
      </span>
    ) : (
      <span className="inline-flex items-center gap-0.5 font-semibold">
        <WarningOctagon size={10} weight="bold" aria-hidden /> {t("Not sent — no connection")}
      </span>
    );
  }
  if (readAt || status === "read") {
    return <Checks size={12} weight="bold" className="text-blue-400" aria-label={t("Read")} />;
  }
  if (deliveredAt || status === "delivered") {
    return <Checks size={12} weight="bold" className="text-current/70" aria-label={t("Delivered")} />;
  }
  if (status === "sent") {
    return <Check size={12} weight="bold" className="text-current/70" aria-label={t("Sent")} />;
  }
  return null;
}

function CitationOfBubble({
  aoTocar: onPlay,
  rotulo: label,
  className,
  children,
}: {
  aoTocar?: () => void;
  rotulo: string;
  className?: string;
  children: ReactNode;
}) {
  const idOfExcerpt = useId();
  if (!onPlay) return <div className={className}>{children}</div>;
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={label}
      aria-describedby={idOfExcerpt}
      className={className}
    >
      <span id={idOfExcerpt} className="contents">
        {children}
      </span>
    </button>
  );
}

export function MessageBubble({
  message,
  searchMatch = false,
  debugCitations,
  onResponder,
  onEncaminhar: onForward,
  citada: quoted,
  destacada: highlighted = false,
  onIrParaCitada: onGoToQuoted,
  reacoes: reactions,
  onReagir: onReact,
  viewerUserId,
  onEditar: onEdit,
  onApagar: onDelete,
  onOcultar: onHide,
  onRestaurar: onRestore,
  onReenviar: onResend,
  podeReenviarDeOutros: canResendOfOthers = false,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [textLocal2, setText] = useState(message.body ?? "");
  const [deleting, setDeleting] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmingResending, setConfirmingResending] = useState(false);
  const [selectorOfReactionOpen, setSelectorOfReactionOpen] = useState(false);
  const [reactionsFrequent, setReactionsFrequent] = useState(REACTIONS_INITIALS);
  const reactionPending = useRef(false);
  const sendReaction = async (emoji: string) => {
    if (!onReact || reactionPending.current) return;
    reactionPending.current = true;
    try {
      await onReact(emoji);
      setReactionsFrequent(registerReaction(emoji));
    } finally {
      reactionPending.current = false;
    }
  };
  const savingEditing = useRef(false);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const openingEditing = useRef(false);
  const [nowLocal, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!editing) return;
    editorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [editing]);
  const localeOfData = useLocaleDeData();
  const t = useT();
  const isOutbound = message.direction === "outbound";
  const time = format(new Date(message.sent_at), "HH:mm", { locale: localeOfData });
  const isFailed = message.status === "failed";
  const hasMedia = Boolean(message.media_url || message.media_storage_path);
  const mediaExpired = (message.metadata as Record<string, unknown> | null)?.media_status === "expired";
  const daysOfRetention = (() => {
    const meta = message.metadata as Record<string, unknown> | null;
    return typeof meta?.media_retention_days === "number" ? meta.media_retention_days : null;
  })();
  const noticeOfExpiration =
    daysOfRetention !== null
      ? t("Media deleted by the retention policy ({n} days)").replace("{n}", String(daysOfRetention))
      : t("Media deleted by the retention policy.");
  const isContact = message.type === "contact";
  const location = localizacaoDaMensagem(message);
  const byTemplate = message.type === "template";
  const buttonsOfTemplate = byTemplate ? lerBotoesDoModelo(message.metadata) : [];
  const isBareSticker = hasMedia && message.type === "sticker" && !message.body;
  const deleted = Boolean(message.revoked_at);
  const textDeletedVisible = deleted && textoDaApagadaApareceNaInbox(message.direction);
  const hiddenInCrm = Boolean(message.metadata?.crm_hidden_at);
  const edited = Boolean(message.edited_at) && !deleted;
  const sentByAttendant = isOutbound && ["user", "crm"].includes(message.sent_via)
    && Boolean(message.external_id) && !deleted
    && ["sent", "delivered", "read"].includes(message.status);
  const canEdit = sentByAttendant && message.type === "text" && Boolean(message.body)
    && nowLocal - new Date(message.sent_at).getTime() <= 15 * 60 * 1000;
  const canDelete = sentByAttendant && Boolean(onDelete);
  const canHide = !isOutbound && !deleted && Boolean(hiddenInCrm ? onRestore : onHide);
  const canForward = Boolean(onForward) && !deleted;
  const canReact = Boolean(onReact) && !deleted && !hiddenInCrm;
  const canDownload = hasMedia && !deleted && !hiddenInCrm;
  const temMenu = Boolean(onResponder || canForward || canDownload || (canEdit && onEdit) || canDelete || canHide || canReact);
  const cardOfDocumentVisible = hasMedia && message.type === "document"
    && !editing && !deleted && !hiddenInCrm;
  const resending = onResend
    ? reenvioDaMensagem(message, { userId: viewerUserId, podeReenviarDeOutros: canResendOfOthers, agora: nowLocal })
    : "nenhum";
  const skip = puloDaAgendaDaMensagem(message);
  const skipHref = skip ? hrefDoCompromisso(skip) : null;
  const phraseOfSkip =
    skip?.motivo === "em_atendimento"
      ? t("The contact is on the calendar right now — the flow is set not to send when that happens.")
      : skip?.motivo === "presenca_pendente"
        ? t("The contact's appointment has already ended and attendance hasn't been confirmed yet — the flow is set not to send when that happens.")
        : t("The contact has an appointment on the calendar — the flow is set not to send when that happens.");
  const stoppedWithoutConnectionLocal = message.status === "queued" && Boolean(message.metadata?.queued_reason)
    && !message.metadata?._optimistic;
  const reasonOfFailure = motivoDaFalhaDaMensagem(message, t);
  const aiGenerated = isAiGeneratedMessage(message.metadata);
  const citations = extractCitations(message.metadata);
  const showCitationButton =
    isOutbound && aiGenerated && (debugCitations ?? false);
  const senderLabel = (() => {
    if (!isOutbound) return null;
    const inNameOf = message.sent_on_behalf_of_user_id
      ? (message.metadata?.sent_on_behalf as
          | { user_name?: string | null; token_name?: string | null }
          | undefined)
      : undefined;
    if (inNameOf) {
      const nameLocal = inNameOf.user_name?.trim() || t("Agent");
      return inNameOf.token_name ? `${nameLocal} · ${t("via")} ${inNameOf.token_name}` : nameLocal;
    }
    if (message.sent_via === "ai") {
      const stored = message.metadata?.ai_actor_name;
      const nameLocal2 = typeof stored === "string" ? stored.trim() : "";
      return nameLocal2 ? `${t("AI")} · ${nameLocal2}` : "AI";
    }
    if (message.sent_via === "automation") return "Automation";
    if (message.sent_via === "system") return "System";
    if (message.sent_via === "external_device") return "Mobile";
    if (message.sent_via === "user" || message.sent_via === "crm") {
      if (viewerUserId != null && message.sent_by_user_id === viewerUserId) return "You";
      // #4031: com o nome no PAYLOAD (resolvido uma vez por página na rota, que
      // é quem tem service role), o balão diz QUAL pessoa da equipe falou …
      const nameLocal3 = message.sent_by_user_id
        ? primeiroNomeDeQuemEnviou(message.sent_by_user_name)
        : null;
      return nameLocal3 ? `${t("Agent")} · ${nameLocal3}` : "Agent";
    }
    return null;
  })();
  const sender = !isOutbound ? lerRemetenteDeGrupo(message.metadata) : null;
  const mentions = lerMencoesDeGrupo(message.metadata);
  const bodyLocal = textoComMencoesResolvidas(message.body, mentions) ?? "";
  const ad = !isOutbound ? lerAnuncioDaMensagem(message.metadata?.anuncio) : null;
  const idOfQuoted = quoted?.id ?? message.reply_to_message_id ?? null;

  async function resend(confirmedLocal: boolean) {
    if (!onResend || busy) return;
    setBusy(true);
    try { await onResend(confirmedLocal); setConfirmingResending(false); }
    catch (err) {
      if (err instanceof ApiError && err.code === "confirmacao_necessaria") setConfirmingResending(true);
    }
    finally { setBusy(false); }
  }

  async function saveEditing() {
    const newText = textLocal2.trim();
    if (!onEdit || !newText || savingEditing.current) return;
    savingEditing.current = true;
    setBusy(true);
    try { await onEdit(newText); setEditing(false); }
    catch { /* O hook mostra o erro; manter o texto para nova tentativa. */ }
    finally { savingEditing.current = false; setBusy(false); }
  }

  return (
    <div
      data-search-match={searchMatch || undefined}
      data-message-id={message.id}
      data-destacada={highlighted || undefined}
      className={cn(
        "group flex w-full min-w-0 items-center gap-1 px-4 py-1",
        isOutbound ? "justify-end" : "justify-start",
      )}
    >
      <div
        data-testid="message-bubble"
        className={cn(
          "relative max-w-[75%] min-w-0 text-sm",
          isBareSticker
            ? "px-0 py-0"
            : cn(
                "rounded-2xl px-3 py-2 shadow-sm",
                temMenu && "pr-8",
                temMenu && cardOfDocumentVisible && "pointer-coarse:pr-12 pointer-coarse:max-w-[85%]",
                isOutbound
                  ? "rounded-br-sm bg-primary text-primary-foreground"
                  : "rounded-bl-sm bg-muted text-foreground",
              ),
          isFailed && !skip && "border border-destructive",
          deleted && "bg-muted/60 text-muted-foreground ring-1 ring-border",
          searchMatch && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
          highlighted && "ring-2 ring-primary ring-offset-2 ring-offset-background",
          Boolean(reactions?.length) && "mb-3",
        )}
      >
        {temMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={t("Message options")} disabled={busy}
                onClick={() => setReactionsFrequent(fiveMoreUsedItems(readCounts()))}
                className={cn(
                  "absolute right-1 top-1 z-10 rounded-md p-0.5 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-1",
                  "pointer-coarse:before:absolute pointer-coarse:before:-inset-3.5 pointer-coarse:before:content-['']",
                  "opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
                  isOutbound ? "text-primary-foreground hover:bg-primary-foreground/15" : "text-muted-foreground hover:bg-background/70",
                )}>
                <CaretDown size={16} weight="bold" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={isOutbound ? "end" : "start"} sideOffset={4}
              onCloseAutoFocus={(event) => {
                if (!openingEditing.current) return;
                event.preventDefault();
                openingEditing.current = false;
                editorRef.current?.querySelector("textarea")?.focus({ preventScroll: true });
                editorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "nearest" });
              }}>
              {onResponder && (
                <DropdownMenuItem onSelect={() => onResponder(message)}>
                  <ArrowBendUpLeft size={16} aria-hidden />{t("Reply to this message")}
                </DropdownMenuItem>
              )}
              {canReact && reactionsFrequent.map((emoji) => (
                <DropdownMenuItem key={emoji} aria-label={t("React with {emoji}").replace("{emoji}", emoji)} onSelect={() => void sendReaction(emoji).catch(() => undefined)}>
                  {emoji}
                </DropdownMenuItem>
              ))}
              {canReact && (
                <DropdownMenuItem onSelect={() => setSelectorOfReactionOpen(true)}>
                  {t("More emojis")}
                </DropdownMenuItem>
              )}
              {canForward && (
                <DropdownMenuItem onSelect={() => onForward?.(message)}>
                  <ArrowBendUpRight size={16} aria-hidden />{t("Forward")}
                </DropdownMenuItem>
              )}
              {canDownload && (
                <DropdownMenuItem asChild>
                  <a href={mediaDownloadSrc(message.id)} download>
                    <DownloadSimple size={16} aria-hidden />{t("Download")}
                  </a>
                </DropdownMenuItem>
              )}
              {canEdit && onEdit && (
                <DropdownMenuItem onSelect={() => {
                  openingEditing.current = true;
                  setText(message.body ?? "");
                  setEditing(true);
                }}>
                  <PencilSimple size={16} aria-hidden />{t("Edit message")}
                </DropdownMenuItem>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setDeleting(true)} className="text-destructive focus:text-destructive">
                    <Trash size={16} aria-hidden />{t("Delete for everyone")}
                  </DropdownMenuItem>
                </>
              )}
              {canHide && (hiddenInCrm ? onRestore : onHide) && (
                <DropdownMenuItem onSelect={() => {
                  if (hiddenInCrm && onRestore) void onRestore().catch(() => undefined);
                  else setHiding(true);
                }}>
                  {hiddenInCrm ? <PencilSimple size={16} aria-hidden /> : <Trash size={16} aria-hidden />}
                  {t(hiddenInCrm ? "Restore in the CRM" : "Hide in the CRM")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {idOfQuoted && (
          <CitationOfBubble
            aoTocar={onGoToQuoted ? () => onGoToQuoted(idOfQuoted) : undefined}
            rotulo={t("Go to the quoted message")}
            className={cn(
              "mb-1 block w-full rounded-md border-l-2 px-2 py-1 text-left text-xs",
              isOutbound
                ? "border-primary-foreground/50 bg-primary-foreground/10"
                : "border-primary bg-background/60",
              onGoToQuoted
                ? "cursor-pointer hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-1"
                : "",
            )}
          >
            <span className="block font-medium opacity-80">
              {quoted
                ? quoted.direction === "outbound" ? t("You") : t("Client")
                : t("Quoted message")}
            </span>
            <span className={cn("line-clamp-2 wrap-anywhere opacity-70", Boolean(quoted?.revoked_at || quoted?.metadata?.crm_hidden_at) && "italic")}>
              {!quoted
                ? t("Tap to load the original")
                : quoted.revoked_at
                ? t("This message was deleted")
                : quoted.metadata?.crm_hidden_at
                ? t("Message hidden in the CRM")
                : quoted.type === "contact"
                ? resolveSharedContact(quoted)?.name || t("Contact")
                : quoted.body?.trim()
                ?
                  onGoToQuoted
                  ? quoted.body.trim()
                  : <TextoComLinks texto={quoted.body.trim()} />
                : t("(no text)")}
            </span>
          </CitationOfBubble>
        )}
        {sender && (
          <p className="mb-0.5 text-[11px] font-medium text-muted-foreground">
            {rotuloDoRemetente(sender)}
          </p>
        )}
        {senderLabel && (
          <div className="mb-0.5 flex min-w-0 max-w-full items-center gap-1 text-[11px] font-semibold opacity-80">
            {message.sent_via === "ai" ? (
              <Robot size={10} weight="duotone" aria-hidden />
            ) : null}
            <span className="truncate">{senderLabel && t(senderLabel)}</span>
          </div>
        )}

        {editing ? (
          <div ref={editorRef} className="space-y-2">
            <textarea
              aria-label={t("Edit message")}
              value={textLocal2}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  const strength = event.ctrlKey || event.metaKey;
                  if (!strength && window.matchMedia?.("(pointer: coarse)").matches) return;
                  event.preventDefault();
                  void saveEditing();
                }
              }}
              maxLength={4096}
              className="min-h-20 w-full rounded-md border border-border bg-background p-2 text-base text-foreground md:text-sm"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>{t("Cancel")}</Button>
              <Button size="sm" disabled={busy || !textLocal2.trim()} onClick={() => void saveEditing()}>{t("Save")}</Button>
            </div>
          </div>
        ) : deleted ? (
          <div className="space-y-1">
            <p className="italic leading-snug opacity-80">{t(marcadorDaApagada(message.direction))}</p>
            {textDeletedVisible && message.body && (
              <div className="border-t border-current/20 pt-1">
                <p className="text-[10px] opacity-70">{t("Visible only here in the CRM")}</p>
                <p className="whitespace-pre-wrap wrap-anywhere leading-snug"><TextoComLinks texto={message.body} /></p>
              </div>
            )}
            {!textDeletedVisible && message.texto_retido === true && (
              <TextoRetidoDaMensagem mensagemId={message.id} />
            )}
          </div>
        ) : hiddenInCrm ? (
          <p className="whitespace-pre-wrap wrap-anywhere italic leading-snug opacity-60">
            {t("Message hidden in the CRM")}
          </p>
        ) : (
          <>
            {ad && <AnuncioCard anuncio={ad} compacto className="mb-1.5" />}

            {hasMedia && (
              <div className={cn(message.body && "mb-1")}>
                <MediaRenderer message={message} agora={nowLocal} />
              </div>
            )}

            {!hasMedia && mediaExpired && (
              <div className={cn(message.body && "mb-1")}>
                <MediaUnavailable detalhe={noticeOfExpiration} />
              </div>
            )}

            {isContact && !hasMedia && !mediaExpired && (
              <div className={cn(message.body && isContact && "mb-1")}>
                <ContactCard message={message} />
              </div>
            )}

            {location && <LocationCard localizacao={location} />}

            {byTemplate && (
              <div
                data-testid="selo-do-modelo"
                className="mb-1 inline-flex max-w-full items-center gap-1 rounded-sm bg-current/10 px-1.5 py-0.5 text-[10px] font-medium"
              >
                <FileText size={11} weight="bold" aria-hidden />
                <span className="truncate">
                  {t("WhatsApp template")}
                  {message.template_name ? ` · ${message.template_name}` : ""}
                </span>
              </div>
            )}

            {message.body && !isContact && !location && (
              <p className="whitespace-pre-wrap wrap-anywhere leading-snug"><TextoComLinks texto={bodyLocal} /></p>
            )}

            {buttonsOfTemplate.length > 0 && (
              <ul
                aria-label={t("Options sent to the customer")}
                className="mt-2 flex flex-col gap-1 border-t border-current/20 pt-2"
              >
                {buttonsOfTemplate.map((buttonLocal, i) => (
                  <li
                    key={`${i}-${buttonLocal}`}
                    className="flex items-center justify-center gap-1 rounded-md bg-current/10 px-2 py-1 text-xs font-medium"
                  >
                    <ArrowBendUpLeft size={12} aria-hidden />
                    <span className="wrap-anywhere">{buttonLocal}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        <div
          className={cn(
            "mt-1 flex items-center justify-end gap-1 text-[10px]",
            deleted || !isOutbound ? "text-muted-foreground" : "text-primary-foreground",
          )}
        >
          {edited && (
            <span title={t("The author edited this message")}>{t("edited")}</span>
          )}
          <span>{time}</span>
          {showCitationButton && (
            <CitationButton citations={citations} messageId={message.id} />
          )}
          {isOutbound && !isFailed && <AckIndicator status={message.status}
            deliveredAt={message.delivered_at} readAt={message.read_at}
            paradaSemConexao={stoppedWithoutConnectionLocal}
            saiSozinha={EXITS_AUTOMATICALLY_WHEN_RETURN.has(message.sent_via)} t={t} />}
          {isFailed && !skip && (
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center gap-0.5 font-semibold text-destructive">
                    <WarningOctagon size={10} weight="fill" aria-hidden /> {t("Failed")}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{reasonOfFailure}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {skip && (
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    data-testid="selo-pulada-pela-agenda"
                    className="inline-flex items-center gap-0.5 font-semibold"
                  >
                    <CalendarX size={10} weight="bold" aria-hidden /> {t("Skipped because of the calendar")}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{phraseOfSkip}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </div>
        {(isFailed || resending !== "nenhum" || skip) && (
          <div className="mt-1.5 space-y-1.5 border-t border-current/20 pt-1.5">
            {isFailed && !skip && <p data-testid="motivo-da-falha" className="text-xs leading-snug">{reasonOfFailure}</p>}
            {skip && (
              <div data-testid="pulo-da-agenda" className="space-y-1">
                <p className="text-xs leading-snug">{phraseOfSkip}</p>
                {skip.titulo && (
                  <p className="text-xs leading-snug opacity-80">
                    {t("Appointment: {titulo}").replace("{titulo}", skip.titulo)}
                  </p>
                )}
                {skipHref && (
                  <Link href={skipHref} className="inline-flex text-xs underline">
                    {t("Open appointment")}
                  </Link>
                )}
                <p className="text-[10px] leading-snug opacity-70">
                  {t("To send anyway, change the flow's setting or write in the reply field.")}
                </p>
              </div>
            )}
            {resending !== "nenhum" && (
              <Button size="sm" variant="secondary" disabled={busy}
                onClick={() => (resending === "confirmar" ? setConfirmingResending(true) : void resend(false))}>
                {t("Try again")}
              </Button>
            )}
          </div>
        )}
        {reactions?.length ? (
          <span
            role="img"
            data-testid="message-reactions"
            aria-label={reactions
              .map((r) => t(r.direction === "inbound" ? "Client reacted with {emoji}" : "Agent reacted with {emoji}").replace("{emoji}", r.emoji))
              .join(", ")}
            className={cn(
              "absolute -bottom-3 flex items-center gap-0.5 rounded-full border border-border bg-background px-1.5 py-0.5 text-xs leading-none text-foreground shadow-sm",
              isOutbound ? "right-2" : "left-2",
            )}
          >
            {[...new Set(reactions.map((r) => r.emoji))].join("")}
            {reactions.length > 1 && <span className="text-[10px] text-muted-foreground">{reactions.length}</span>}
          </span>
        ) : null}
      </div>
      <Dialog open={selectorOfReactionOpen} onOpenChange={setSelectorOfReactionOpen}>
        <DialogContent className="w-fit max-w-[calc(100vw-2rem)] p-3 sm:max-w-fit">
          <DialogHeader>
            <DialogTitle>{t("Choose a reaction")}</DialogTitle>
          </DialogHeader>
          {selectorOfReactionOpen && (
            <Suspense fallback={<Skeleton className="h-[420px] w-[min(352px,calc(100vw-4rem))]" />}>
              <PickerOfReaction
                data={async () => (await import("@emoji-mart/data")).default}
                locale="pt"
                previewPosition="none"
                perLine={colunasDoSeletorDeReacao(window.innerWidth)}
                onEmojiSelect={(e: { native: string }) => {
                  setSelectorOfReactionOpen(false);
                  void sendReaction(e.native).catch(() => undefined);
                }}
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete message for everyone?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("WhatsApp will try to remove this message for the client too.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("Cancel")}</AlertDialogCancel>
            <Button variant="destructive" disabled={busy} onClick={async () => {
              if (!onDelete) return;
              setBusy(true);
              try { await onDelete(); setDeleting(false); }
              catch { /* Mantém a confirmação aberta se o canal recusar. */ }
              finally { setBusy(false); }
            }}>{t("Delete for everyone")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmingResending} onOpenChange={setConfirmingResending}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Send this message again?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("This message may have already arrived. Check the customer's WhatsApp before sending it again.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("Cancel")}</AlertDialogCancel>
            <Button disabled={busy} onClick={() => void resend(true)}>{t("Send again")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={hiding} onOpenChange={setHiding}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Hide this message in the CRM?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("The message stays in the client's conversation and in the company's record. A manager can restore it here.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("Cancel")}</AlertDialogCancel>
            <Button variant="destructive" disabled={busy} onClick={async () => {
              if (!onHide) return;
              setBusy(true);
              try { await onHide(); setHiding(false); }
              catch { /* O hook já informa a falha; preservar a confirmação. */ }
              finally { setBusy(false); }
            }}>{t("Hide in the CRM")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
