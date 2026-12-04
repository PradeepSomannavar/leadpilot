"use client";
import { useT } from "@/hooks/i18n/useT";
import {
  forwardRef,
  useImperativeHandle,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { PaperPlaneTilt } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { AttachMenu } from "@/components/inbox/composer/AttachMenu";
import { AttachmentPreviewDialog } from "@/components/inbox/composer/AttachmentPreviewDialog";
import { ContactPickerDialog } from "@/components/inbox/composer/ContactPickerDialog";
import { AudioRecorder } from "@/components/inbox/composer/AudioRecorder";
import { ReplyReviewPanel } from "@/components/inbox/composer/ReplyReviewPanel";
import { DraftReplyButton } from "@/components/inbox/composer/DraftReplyButton";
import { EmojiButton } from "@/components/inbox/composer/EmojiButton";
import { anexoLevaLegenda, indiceDaLegenda } from "@/components/inbox/media/legenda-do-anexo";
import {
  MentionMenu,
  opcoesDeMencao,
  resolverMencao,
  type OpcaoDeMencao,
} from "@/components/inbox/composer/MentionMenu";
import { resolveSlash, TemplateMenu } from "@/components/inbox/composer/TemplateMenu";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useCreateNote } from "@/hooks/inbox/useCreateNote";
import { useGruposDeRespostas, useMessageTemplates } from "@/hooks/inbox/useMessageTemplates";
import { X } from "lucide-react";
import { toast } from "sonner";
import { useSendMessage } from "@/hooks/inbox/useSendMessage";
import { useUploadMedia, type DestinoDoUpload } from "@/hooks/inbox/useUploadMedia";
import { useRascunhoAssistido } from "@/hooks/inbox/useRascunhoAssistido";
import { imagemDoClipboard } from "@/lib/inbox/clipboard-image";
import {
  interpolateTemplate,
  motivoDoCuringaLiteral,
  payloadDeUso,
  type TemplateContact,
} from "@/lib/inbox/template-vars";
import {
  type AvisoDeRascunho,
  type MotivoDeRecusa,
} from "@/lib/inbox/rascunho-sugerido";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { continuationNotice } from "@/lib/channels/numero-do-atendente";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { mimeDaMidia, type MidiaDeTemplate } from "@/lib/templates/midias";
import {
  embutirMencoes,
  podarMencoes,
  podarMencoesDaEdicao,
  type MencaoEscolhida,
} from "@/lib/notifications/mentions";
import { cn } from "@/lib/utils";
import { resolveSharedContact } from "@/lib/messaging/contact-card";
import { BarraDeRecursos } from "@/components/inbox/composer/BarraDeRecursos";
import { type Recurso } from "@/lib/inbox/recursos";
import { lerRespostaRapidaGravada } from "@/lib/inbox/resposta-rapida";
import type { Message } from "@/lib/types/messaging";
import { MensagensAgendadasBotao } from "./MensagensAgendadas";

export interface ComposerHandle {
  focus: () => void;
}

function instantOfComposer(): { instante: Date; fuso: string } {
  return { instante: new Date(), fuso: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

function noticeOfDraftUnavailable(reason: MotivoDeRecusa, t: (textLocal: string) => string): string {
  switch (reason) {
    case "outra_conversa":
      return t("The suggested text belongs to another conversation. The conversation opened without it.");
    case "usado":
      return t("The suggested text was already used. The conversation opened without it.");
    case "expirado":
      return t("The suggested text expired. The conversation opened without it.");
    case "nao_encontrado":
    default:
      return t("The suggested text wasn't found. The conversation opened without it.");
  }
}

interface Props {
  conversationId: string;
  agendamentoLigado?: boolean;
  initialDraft?: string;
  initialMode?: "reply" | "note";
  onDraftChange?: (text: string, mode: "reply" | "note") => void;
  active?: boolean;
  disabled?: boolean;
  /** Set true when contact is blocked / anonymized — explanation shown. */
  blockedReason?: string | null;
  janelaFechada?: string | null;
  aguardandoAssumir?: boolean;
  respondendo?: Pick<Message, "id" | "body" | "direction" | "type" | "metadata"> | null;
  onCancelarResposta?: () => void;
  contactName?: string | null;
  contactDisplayName?: string | null;
  currentContactId?: string | null;
  rascunho?: AvisoDeRascunho | null;
  usuarioId?: string | null;
  onAbrirConversa?: (id: string) => void;
  recusaNotaDeVoz?: boolean;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  {
    conversationId,
    agendamentoLigado: appointmentEnabled = false,
    initialDraft = "",
    initialMode = "reply",
    active = true,
    onDraftChange,
    disabled,
    blockedReason,
    janelaFechada,
    aguardandoAssumir: waitingClaim = false,
    contactName,
    contactDisplayName,
    currentContactId,
    respondendo: replying,
    onCancelarResposta: onCancelResponse,
    rascunho: draft = null,
    usuarioId: userId = null,
    onAbrirConversa: onOpenConversation,
    recusaNotaDeVoz: rejectionNoteOfVoice = false,
  },
  ref,
) {
  const t = useT();
  const [text, setText] = useState(initialDraft);
  const [draftUsed, setDraftUsed] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [draggingFile, setDraggingFile] = useState(false);
  const dragInProgress = useRef(0);
  const [captionInitial, setCaptionInitial] = useState<string | null>(null);
  const [pendingIn, setPendingIn] = useState<"reply" | "note">("reply");
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [mode, setMode] = useState<"reply" | "note">(initialMode);
  const [caret, setCaret] = useState(initialDraft.length);
  const [mentions, setMentions] = useState<MencaoEscolhida[]>([]);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [continues, setContinues] = useState<{
    conversationId: string;
    conversaId: string;
    modelo: string;
    nome: string | null;
  } | null>(null);
  const continuesHere = continues?.conversationId === conversationId ? continues : null;
  useEffect(() => {
    onDraftChange?.(text, mode);
  }, [text, mode, onDraftChange]);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const send = useSendMessage();
  const upload = useUploadMedia();
  const createNote = useCreateNote();
  const templates = useMessageTemplates();
  const groups = useGruposDeRespostas();
  const slash = resolveSlash(text);
  if (menuDismissed && !slash.open) setMenuDismissed(false);
  const menuOpen = mode === "reply" && slash.open && !menuDismissed;

  const { sugestao: suggestion, invalidar: invalidate } = useRascunhoAssistido(
    conversationId,
    mode === "reply" && !blockedReason,
  );

  const contact: TemplateContact = {
    name: contactName ?? null,
    displayName: contactDisplayName ?? null,
  };

  const trigger = mode === "note" && !mentionDismissed ? resolverMencao(text, caret) : null;
  const members = useAssignableMembers(trigger !== null);
  const options = trigger ? opcoesDeMencao(members.data ?? [], trigger.query, t) : [];
  const mentionOpen = trigger !== null;
  const optionCurrent = options[mentionIndex] ?? options[0];

  useImperativeHandle(ref, () => ({
    focus: () => taRef.current?.focus(),
  }));

  const isDisabled =
    disabled || !!blockedReason || upload.isPending || waitingClaim || continuesHere !== null;
  const responseBlocked = isDisabled || (mode === "reply" && !!janelaFechada);

  const acceptsFileDragged = !responseBlocked && pendingFiles.length === 0;

  const draftInField = !responseBlocked && text.trim() !== "" && !slash.open;

  const reasonWildcard = mode === "reply" ? motivoDoCuringaLiteral(text, contact) : null;
  const sendingBlocked = responseBlocked || !!reasonWildcard;

  function chooseFiles(files: File[]) {
    if (!files.length) return;
    setPendingFiles(files);
    setCaptionInitial(null);
    setPendingIn(mode);
  }

  function chooseFile(file: File) {
    chooseFiles([file]);
  }

  function autoresize() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }

  function releaseFocusOnField() {
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (!ta || ta.disabled) return;
      const activeLocal = document.activeElement;
      if (activeLocal && activeLocal !== document.body && activeLocal !== ta) return;
      ta.focus();
      autoresize();
    });
  }

  function chooseMention(option: OpcaoDeMencao): void {
    const triggerHere = resolverMencao(text, caret);
    if (!triggerHere) return;
    const inserted = `@${option.rotulo} `;
    const newLocal = text.slice(0, triggerHere.start) + inserted + text.slice(caret);
    setText(newLocal);
    setMentions((currentLocal) => [
      ...podarMencoesDaEdicao(text, newLocal, currentLocal),
      { id: option.membro.user_id, nome: option.rotulo, inicio: triggerHere.start },
    ]);
    const pos = triggerHere.start + inserted.length;
    setCaret(pos);
    setMentionIndex(0);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(pos, pos);
      autoresize();
    });
  }

  function handleSubmit() {
    const readable = text.trim();
    if (!readable || (mode === "note" ? isDisabled : sendingBlocked)) return;

    const bodyLocal =
      mode === "note"
        ? embutirMencoes(readable, mentions)
        : interpolateTemplate(readable, contact, instantOfComposer());

    setText("");
    releaseFocusOnField();

    const restore = (current: string) => (current ? `${readable}\n${current}` : readable);
    const restoreOnError = () => {
      setText(restore);
      requestAnimationFrame(() => autoresize());
    };
    const mentionsSent = mentions;

    if (mode === "note") {
      createNote.mutate(
        { conversation_id: conversationId, body: bodyLocal },
        {
          onError: () => {
            restoreOnError();
            const restored = restore(taRef.current?.value ?? "");
            setMentions((currentLocal2) =>
              podarMencoes(restored, [
                ...mentionsSent.map(({ id, nome: nameLocal }) => ({ id, nome: nameLocal })),
                ...currentLocal2.filter((m) => !mentionsSent.includes(m)),
              ]),
            );
          },
          onSuccess: () =>
            setMentions((currentLocal3) => currentLocal3.filter((m) => !mentionsSent.includes(m))),
        },
      );
      return;
    }
    send.mutate(
      {
        conversation_id: conversationId,
        body: bodyLocal,
        type: "text",
        ...(replying ? { reply_to_message_id: replying.id } : {}),
      },
      {
        onSuccess: () => {
          onCancelResponse?.();
          consumeDraftSent();
          setContinues(null);
          requestAnimationFrame(() => autoresize());
        },
        onError: (errorLocal) => {
          restoreOnError();
          const notice = errorLocal instanceof ApiError ? continuationNotice(errorLocal.code, errorLocal.details) : null;
          if (notice) setContinues({ conversationId, ...notice });
        },
      },
    );
  }

  function consumeDraftSent(): void {
    const read = draft?.leitura;
    if (draftUsed || read?.estado !== "sugerido") return;
    setDraftUsed(true);
    void apiClient
      .post(`/api/v1/conversations/${conversationId}/drafts/consume`, {
        draft_id: read.draftId,
      })
      .catch(() => {
      });
  }

  function writeInField(content: string, focusLocal = true) {
    setText(content);
    setMentions((currentLocal4) => podarMencoesDaEdicao(text, content, currentLocal4));
    const ta = taRef.current;
    if (!ta) return;
    requestAnimationFrame(() => {
      if (focusLocal) {
        ta.focus();
        ta.selectionStart = ta.selectionEnd = content.length;
      }
      autoresize();
    });
  }

  function chooseFeature(feature: Recurso) {
    void applyTemplate(feature);
  }

  async function fileOfMedia(
    templateId: string,
    media: MidiaDeTemplate,
    index: number,
  ): Promise<File> {
    const res = await fetch(`/api/v1/message-templates/${templateId}/midias/${index}`);
    if (!res.ok) throw new ApiError(res.status, "midia_indisponivel", undefined, "", "");
    const blob = await res.blob();
    const nameLocal2 = media.storage_path.split("/").pop() ?? `imagem-${index + 1}`;
    return new File([blob], nameLocal2, { type: mimeDaMidia(media.storage_path) });
  }

  async function applyTemplate(template: Recurso) {
    const readLocal = lerRespostaRapidaGravada(template);
    if (!readLocal.ok) {
      setMenuDismissed(true);
      toast.error(t(readLocal.motivo));
      return;
    }

    const payload = payloadDeUso(template, contact, instantOfComposer());
    setMenuDismissed(true);

    if (motivoDoCuringaLiteral(template.body, contact)) {
      toast.warning(
        t("Contact without a name in the CRM: {{nome}}/{{primeiro_nome}} stayed literal in the text. Edit before sending."),
      );
    }

    if (!payload.midias.length || responseBlocked) {
      writeInField(payload.texto);
      return;
    }

    try {
      const filesLocal = await Promise.all(
        payload.midias.map((mediaLocal, indexLocal) => fileOfMedia(template.id, mediaLocal, indexLocal)),
      );
      setPendingIn("reply");
      setPendingFiles(filesLocal);
      if (filesLocal.some(anexoLevaLegenda)) {
        setCaptionInitial(payload.texto);
        setText("");
      } else {
        setCaptionInitial(null);
        writeInField(payload.texto, false);
      }
    } catch (errorLocal2) {
      showApiError(errorLocal2);
      writeInField(payload.texto);
    }
  }

  function sendAttachments(caption: string, indexLocal2 = 0): void {
    const fileLocal = pendingFiles[indexLocal2];
    if (!fileLocal) {
      setPendingFiles([]);
      setCaptionInitial(null);
      return;
    }
    const destination: DestinoDoUpload = pendingIn === "note" ? "nota" : "mensagem";
    const indexCaption = indiceDaLegenda(pendingFiles);
    const captionLocal =
      destination === "nota" ? caption : indexLocal2 === indexCaption ? caption || undefined : undefined;
    void upload
      .mutateAsync({ conversationId, file: fileLocal, destino: destination })
      .then((uploaded) => {
        const nextLocal = () => {
          setPendingFiles((queue) => queue.slice(1));
          setCaptionInitial(null);
          sendAttachments(caption, indexLocal2 + 1);
        };
        if (destination === "nota") {
          createNote.mutate(
            {
              conversation_id: conversationId,
              body: captionLocal ?? "",
              anexo: {
                storage_path: uploaded.storage_path,
                media_mime: uploaded.media_mime,
                media_size_bytes: uploaded.media_size_bytes,
              },
            },
            { onSuccess: nextLocal },
          );
          return;
        }
        send.mutate(
          {
            conversation_id: conversationId,
            type: uploaded.kind,
            body: captionLocal,
            media_storage_path: uploaded.storage_path,
            media_filename: uploaded.media_filename ?? undefined,
            media_mime: uploaded.media_mime,
            media_size_bytes: uploaded.media_size_bytes,
          },
          { onSuccess: nextLocal },
        );
      })
      .catch(() => {
      });
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (responseBlocked || pendingFiles.length > 0) return;
    const image = imagemDoClipboard(e.clipboardData, new Date());
    if (!image) return;
    e.preventDefault();
    chooseFile(image);
  }

  function bringsFile(e: DragEvent<HTMLElement>): boolean {
    return Array.from(e.dataTransfer?.types ?? []).includes("Files");
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    if (!bringsFile(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = acceptsFileDragged ? "copy" : "none";
  }

  function onDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!bringsFile(e) || !acceptsFileDragged) return;
    e.preventDefault();
    dragInProgress.current += 1;
    setDraggingFile(true);
  }

  function onDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    dragInProgress.current = Math.max(0, dragInProgress.current - 1);
    if (dragInProgress.current === 0) setDraggingFile(false);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    if (!bringsFile(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragInProgress.current = 0;
    setDraggingFile(false);
    if (!acceptsFileDragged) return;
    chooseFiles(Array.from(e.dataTransfer?.files ?? []));
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && menuOpen) {
      setMenuDismissed(true);
      return;
    }
    if (mentionOpen) {
      if (e.key === "Escape") {
        setMentionDismissed(true);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex((i) => (options.length ? (i + 1) % options.length : 0));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex((i) => (options.length ? (i - 1 + options.length) % options.length : 0));
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (optionCurrent) chooseMention(optionCurrent);
        return;
      }
      if (e.key === "Tab" && optionCurrent) {
        e.preventDefault();
        chooseMention(optionCurrent);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      if (menuOpen) {
        e.preventDefault();
        return;
      }
      const strengthSending = e.ctrlKey || e.metaKey;
      if (!strengthSending && window.matchMedia?.("(pointer: coarse)").matches) return;
      e.preventDefault();
      handleSubmit();
    }
  }

  if (blockedReason) {
    return (
      <div className="border-t border-border bg-muted/40 px-4 py-3 text-center text-xs text-muted-foreground">
        {blockedReason}
      </div>
    );
  }

  return (
    <>
      <div
        data-testid="composer"
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          "relative border-t border-border bg-background px-3 py-2",
          mode === "note" && "border-warning/40 bg-warning-bg",
        )}
      >
        {draggingFile && (
          <div
            data-testid="arraste-de-arquivo"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-sm border-2 border-dashed border-primary bg-primary/10 px-3 text-center text-xs font-medium text-primary"
          >
            {t("Drop the file to attach")}
          </div>
        )}
        {continuesHere && (
          <div
            role="status"
            data-testid="conversa-continua-em-outro-numero"
            className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-sm border border-warning/40 bg-warning-bg px-3 py-2 text-xs"
          >
            <span>{t(continuesHere.modelo).replace("{nome}", continuesHere.nome ?? "")}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpenConversation?.(continuesHere.conversaId)}
            >
              {t("Open the conversation")}
            </Button>
          </div>
        )}
        {mode === "reply" && suggestion && (
          <div className="max-md:group-data-[teclado-aberto]/conversa:hidden">
            <ReplyReviewPanel conversationId={conversationId} disabled={isDisabled} />
          </div>
        )}
        <TemplateMenu
          open={menuOpen}
          query={slash.query}
          templates={templates.data ?? []}
          grupos={groups.data ?? []}
          onPick={applyTemplate}
          onClose={() => setMenuDismissed(true)}
        />
        <MentionMenu
          open={mentionOpen}
          opcoes={options}
          indice={optionCurrent ? options.indexOf(optionCurrent) : 0}
          onPick={chooseMention}
        />
        {draft && !draftUsed && mode === "reply" && (
          <div
            data-testid="aviso-rascunho"
            className="mb-1.5 flex items-start gap-2 rounded-md border-l-2 border-primary bg-muted/60 px-2 py-1.5 text-xs"
          >
            <p className="min-w-0 flex-1 text-muted-foreground">
              {draft.leitura.estado === "sugerido" ? (
                <>
                  {t("Text suggested by")}{" "}
                  <span className="font-medium text-foreground">{draft.leitura.origem}</span>.{" "}
                  {t("Review before sending.")}
                </>
              ) : (
                noticeOfDraftUnavailable(draft.leitura.motivo, t)
              )}
            </p>
          </div>
        )}
        {reasonWildcard && (
          <div
            data-testid="aviso-curinga-literal"
            className="mb-1.5 flex items-start gap-2 rounded-md border-l-2 border-warning bg-warning-bg px-2 py-1.5 text-xs text-warning-fg"
          >
            <p className="min-w-0 flex-1">
              {t("Contact without a name in the CRM: {{nome}}/{{primeiro_nome}} stayed literal in the text. Edit before sending.")}
            </p>
          </div>
        )}
        {waitingClaim && (
          <div
            data-testid="aviso-assumir"
            className="mb-1.5 flex items-start gap-2 rounded-md border-l-2 border-primary bg-muted/60 px-2 py-1.5 text-xs"
          >
            <p className="min-w-0 flex-1 text-muted-foreground">
              {t("Take over this conversation to reply.")}
            </p>
          </div>
        )}
        <div className="mb-1.5 flex gap-1">
          <button
            type="button"
            onClick={() => setMode("reply")}
            className={cn(
              "min-h-11 rounded-full px-3 py-1 text-xs font-medium transition-colors lg:min-h-0 lg:px-2.5",
              mode === "reply"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-muted",
            )}
          >
            {t("Reply")}
          </button>
          <button
            type="button"
            onClick={() => setMode("note")}
            className={cn(
              "min-h-11 rounded-full px-3 py-1 text-xs font-medium transition-colors lg:min-h-0 lg:px-2.5",
              mode === "note"
                ? "bg-warning text-warning-fg"
                : "text-muted-foreground hover:bg-muted",
            )}
          >
            {t("Internal note")}
          </button>
        </div>
        {replying && mode === "reply" && (
          <div className="mb-1 flex items-start gap-2 rounded-md border-l-2 border-primary bg-muted/60 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-primary">
                {replying.direction === "outbound" ? t("You") : t("Client")}
              </div>
              <div className="line-clamp-2 text-xs text-muted-foreground">
                {replying.type === "contact"
                  ? resolveSharedContact(replying)?.name || t("Contact")
                  : replying.body?.trim() || t("(no text)")}
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelResponse}
              aria-label={t("Cancel reply")}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:size-auto lg:p-0.5"
            >
              <X className="size-4" />
            </button>
          </div>
        )}
        {mode === "reply" && (
          <BarraDeRecursos
            recursos={templates.data ?? []}
            grupos={groups.data ?? []}
            disabled={responseBlocked || draftInField}
            dica={
              draftInField
                ? t(
                    "The quick reply replaces the text in the field. Send or delete the draft first.",
                  )
                : undefined
            }
            onEscolher={chooseFeature}
            usuarioId={userId}
          />
        )}
        <div className="@container flex items-end gap-2">
          <AttachMenu
            disabled={responseBlocked}
            onPick={chooseFiles}
            onPickContact={mode === "reply" ? () => setContactPickerOpen(true) : undefined}
            onAgendar={appointmentEnabled && mode === "reply" ? () => setCalendarOpen(true) : undefined}
          />
          <EmojiButton
            disabled={isDisabled}
            onPick={(emoji) => {
              const ta = taRef.current;
              if (!ta) {
                setText((t) => t + emoji);
                return;
              }
              const start = ta.selectionStart ?? text.length;
              const end = ta.selectionEnd ?? text.length;
              const next = text.slice(0, start) + emoji + text.slice(end);
              setText(next);
              setMentions((currentLocal5) => podarMencoesDaEdicao(text, next, currentLocal5));
              requestAnimationFrame(() => {
                ta.focus();
                ta.selectionStart = ta.selectionEnd = start + emoji.length;
                autoresize();
              });
            }}
          />
          {mode === "reply" && !suggestion && (
            <DraftReplyButton
              conversationId={conversationId}
              disabled={isDisabled}
              onDraft={() => {
                void invalidate();
              }}
            />
          )}
          <textarea
            ref={taRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              const pos = e.target.selectionStart ?? e.target.value.length;
              setCaret(pos);
              setMentionIndex(0);
              setMentions((currentLocal6) => podarMencoesDaEdicao(text, e.target.value, currentLocal6));
              if (!resolverMencao(e.target.value, pos)) setMentionDismissed(false);
              autoresize();
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            placeholder={
              mode === "note"
                ? t("Write an internal note… (only the team sees it)")
                : t("Write a message…")
            }
            title={
              mode === "note"
                ? t("Enter saves the note · Shift+Enter adds a line break")
                : t("Enter sends · Shift+Enter adds a line break")
            }
            className={cn(
              "max-h-40 min-h-11 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm lg:min-h-9",
              "placeholder:text-muted-foreground focus:ring-1 focus:ring-ring focus:outline-hidden",
            )}
            disabled={mode === "note" ? isDisabled : responseBlocked}
            aria-label={t("Message")}
          />
          {appointmentEnabled && mode === "reply" ? (
            <MensagensAgendadasBotao
              conversationId={conversationId}
              textoInicial={text}
              aberto={calendarOpen}
              onAbertoChange={setCalendarOpen}
            />
          ) : null}
          {text.trim() || mode === "note" || rejectionNoteOfVoice ? (
            <Button
              type="button"
              size="icon"
              className="shrink-0"
              onClick={handleSubmit}
              disabled={(mode === "note" ? isDisabled : sendingBlocked) || !text.trim()}
              aria-label={t("Send")}
            >
              <PaperPlaneTilt size={16} weight="fill" aria-hidden />
            </Button>
          ) : (
            active && <AudioRecorder conversationId={conversationId} disabled={responseBlocked} />
          )}
        </div>
      </div>
      <AttachmentPreviewDialog
        files={pendingFiles}
        legendaInicial={captionInitial}
        notaInterna={pendingIn === "note"}
        sending={upload.isPending || send.isPending || createNote.isPending}
        onCancel={() => {
          const release = captionInitial;
          setPendingFiles([]);
          setCaptionInitial(null);
          if (release) writeInField(release);
        }}
        onRemove={(indexLocal3, caption) => {
          const rest = pendingFiles.filter((_, i) => i !== indexLocal3);
          if (rest.length === 0 || (pendingIn !== "note" && indiceDaLegenda(rest) === -1)) {
            setPendingFiles(rest);
            setCaptionInitial(null);
            if (caption) writeInField(caption, false);
            return;
          }
          setCaptionInitial(caption);
          setPendingFiles(rest);
        }}
        onSend={(caption) => {
          sendAttachments(caption);
        }}
      />
      <ContactPickerDialog
        open={contactPickerOpen}
        onOpenChange={setContactPickerOpen}
        excludeContactId={currentContactId}
        sending={send.isPending}
        onPick={(payload) => {
          send.mutate(
            {
              conversation_id: conversationId,
              type: "contact",
              metadata: payload.contactId
                ? { shared_contact_id: payload.contactId }
                : {
                    shared_contact: {
                      name: payload.name,
                      phone_number: payload.phone_number,
                    },
                  },
            },
            { onSuccess: () => setContactPickerOpen(false) },
          );
        }}
      />
    </>
  );
});
