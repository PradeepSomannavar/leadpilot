"use client";
import { useState, type RefObject } from "react";
import { useT } from "@/hooks/i18n/useT";
import Link from "next/link";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { JanelaSelo } from "@/components/inbox/JanelaSelo";
import { ChannelLogo } from "@/components/inbox/ChannelLogo";
import { Phone, MagnifyingGlass, DotsThree, Pause, Archive, EyeSlash, UserCircle, UsersThree, Robot, Check, DownloadSimple, CalendarCheck } from "@/lib/ui/icons";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { NovaTarefaDaConversa } from "@/components/inbox/NovaTarefaDaConversa";
import { useClaimConversation } from "@/hooks/inbox/useClaimConversation";
import { useReleaseConversation } from "@/hooks/inbox/useReleaseConversation";
import {
  useMarkPersonalContact,
  useUnmarkPersonalContact,
} from "@/hooks/contacts/usePersonalContact";
import { ROLE_RANK } from "@/lib/auth/types";
import {
  useArchiveConversation,
  useCloseConversation,
  useReopenConversation,
} from "@/hooks/inbox/useCloseConversation";
import { useResumeAiAttendance } from "@/hooks/inbox/useResumeAiAttendance";
import { usePauseAiAttendance } from "@/hooks/inbox/usePauseAiAttendance";
import { useIaComDono } from "@/hooks/inbox/useIaComDono";
import { useAutomaticoAtivo } from "@/hooks/ai/useAutomaticoAtivo";
import { OwnerBadge } from "@/components/kanban/OwnerBadge";
import { FaixaDaCarteira } from "@/components/inbox/FaixaDaCarteira";
import { comandoDaConversa, ROTULO_DO_MOTIVO } from "@/lib/inbox/comando-da-conversa";
import { ReassignDialog } from "@/components/inbox/ReassignDialog";
import { SnoozeButton } from "@/components/inbox/SnoozeButton";
import { DialogoDeConvite, ParticipantesDaConversa } from "@/components/inbox/ParticipantesDaConversa";
import { DialogoMoverParaFila, ItemMoverParaFila } from "@/components/inbox/MoverParaFila";
import { DialButton } from "@/components/voice/DialButton";
import { VideoCallButton } from "@/components/inbox/VideoCallButton";
import { ItemReservarServico, ReservarServicoNaConversa } from "@/components/agenda/ReservarServicoNaConversa";
import { motivoDoContato } from "@/lib/inbox/motivo-do-envio-bloqueado";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { useEnderecoDaResposta } from "@/hooks/inbox/useEnderecoDaResposta";
import { rotuloDoCanalDaConversa } from "@/lib/channels/estado";

interface Props {
  conversation: ConversationWithContact;
  onBuscar?: () => void;
  buscaAberta?: boolean;
  botaoBuscaRef?: RefObject<HTMLButtonElement | null>;
  onAbrirConversa?: (id: string) => void;
}

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  pending: "Open",
  claimed: "Open",
  ai_handling: "Open",
  resolved: "Resolved",
  closed: "Closed",
  archived: "Archived",
};

export function ConversationHeader({
  conversation,
  onAbrirConversa: onOpenConversation,
  onBuscar: onSearch,
  buscaAberta: searchOpen,
  botaoBuscaRef: buttonSearchRef,
}: Props) {
  const t = useT();
  const { user, activeOrg } = useAuth();
  const claim = useClaimConversation();
  const release = useReleaseConversation();
  const close = useCloseConversation();
  const reopen = useReopenConversation();
  const archive = useArchiveConversation();
  const resume = useResumeAiAttendance();
  const pause = usePauseAiAttendance();
  const aiWithOwner = useIaComDono();
  const automaticOfOrg = useAutomaticoAtivo();
  const [reassignOpen, setReassignOpen] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [releaseOnClose, setReleaseOnClose] = useState(true);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [confirmPersonalOpen, setConfirmPersonalOpen] = useState(false);
  const [invitationOpen, setInvitationOpen] = useState(false);
  const [reservationOpen, setReservationOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);

  const c = conversation.contacts ?? null;
  const canCreateTask = Boolean(
    (user?.is_platform_admin && !user?.support) ||
      (activeOrg != null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent),
  );
  /**
   * A TRAVA DE HUMANO MORA NO CONTATO, não na conversa — e é por isso que
   * fechar a conversa não a solta. Enquanto `force_human` for `true`, os três
   * guards do motor (`skip("force_human")`, `isLeadInHandoff`, `before-send`)
   * continuam vetando a IA. Sem esta leitura, a escolha do fechamento apareceria
   * em conversa nenhuma (ou em todas, que é pior: perguntaria sobre uma trava
   * que não existe).
   */
  const contactLockedWithTeam = c?.force_human === true;
  const displayName = rotuloParaAEquipe(c, t);
  const labelChannel = rotuloDoCanalDaConversa(conversation.channel_sessions, t);
  const phone = c?.phone_number ? phoneForDisplay(c.phone_number) : null;
  const status = conversation.status;
  const isMineAssigned = conversation.assigned_to_user_id === user.id;
  const isOpen = status === "open" || conversation.assigned_to_user_id == null;
  const canClaim = isOpen && !isMineAssigned;

  const isPersonal = c?.is_personal === true;
  const canMarkPersonal =
    (user.is_platform_admin && !user.support) ||
    (activeOrg != null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager);
  /**
   * ATENDIMENTO CONJUNTO (#2542): quem pode CONVIDAR é o dono da conversa ou um
   * gestor+ — exatamente o gate da rota. A tela não oferece o que a rota recusa:
   * um botão que devolve 403 é pior que um botão que não existe, porque a pessoa
   * descobre o limite depois de escolher o colega na lista. Não é gate de
   * SEGURANÇA (esse mora na rota, que revalida papel e organização): é o mesmo
   * desenho de `podeMarcarPessoal`, que também espelha a régua do servidor.
   */
  const canInvite =
    isMineAssigned ||
    (user.is_platform_admin && !user.support) ||
    (activeOrg != null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager);
  const canReserve =
    !conversation.is_group && !!c?.id && activeOrg != null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const canExport =
    (user.is_platform_admin && !user.support) ||
    (activeOrg != null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent);
  const markPersonal = useMarkPersonalContact(c?.id ?? "");
  const unmarkPersonal = useUnmarkPersonalContact(c?.id ?? "");

  const addressOfResponse = useEnderecoDaResposta(conversation.id, conversation.last_inbound_at ?? null);
  const address = addressOfResponse.data?.data ?? null;

  const factsOfCommand = {
    status,
    assigned_to_user_id: conversation.assigned_to_user_id,
    assigned_to_user_name: conversation.assigned_to_user_name ?? null,
    assignee_kind: conversation.assignee_kind ?? null,
    bot_silenced_until: conversation.bot_silenced_until ?? null,
    last_handoff_reason: conversation.last_handoff_reason ?? null,
    force_human: c?.force_human ?? null,
    is_blocked: conversation.contacts?.is_blocked ?? null,
    is_group: conversation.is_group ?? false,
    automaticoDaOrg: automaticOfOrg.data,
    automaticoDaConversa: conversation.automatico_da_conversa ?? undefined,
  };
  const { comando: command, automaticoAtivo: automaticActive, travaVigente: lockCurrent, motivo: reason } = comandoDaConversa(factsOfCommand);
  const releaseReturnsOnAutomatic =
    comandoDaConversa({
      ...factsOfCommand,
      status: "open",
      assigned_to_user_id: null,
      assigned_to_user_name: null,
      assignee_kind: null,
      bot_silenced_until: conversation.last_handoff_at ? factsOfCommand.bot_silenced_until : null,
    }).comando.quem === "automatico";

  const closedLocal = status === "closed" || status === "archived" || status === "resolved";
  const canRelease = lockCurrent;
  const canPause =
    automaticActive && !closedLocal && conversation.assigned_to_user_id !== null;

  const modeEnabled = conversation.metadata?.ai_com_dono === true;
  const canModeAiWithOwner =
    !closedLocal &&
    conversation.assigned_to_user_id !== null &&
    factsOfCommand.force_human !== true &&
    factsOfCommand.is_blocked !== true;

  if (user.support?.access_mode === "support_readonly") return <header className="flex items-center justify-between border-b p-4">
    <strong>{displayName}</strong><span className="text-sm text-muted-foreground">{STATUS_LABEL[status] ?? status} · Read-only</span>
  </header>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background px-3 py-2 md:gap-3 md:px-4 md:py-3">
      {c?.id && (
        <FaixaDaCarteira contactId={c.id} quemAtendeId={conversation.assigned_to_user_id} />
      )}
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <ChannelLogo channel={conversation.channel_sessions} size={20} />
          <h2 className="min-w-0 truncate text-sm font-semibold" title={displayName}>{displayName}</h2>
          <Badge variant="outline" className="h-4 shrink-0 px-1.5 text-[10px]">
            {t(STATUS_LABEL[status] ?? status)}
          </Badge>
          <JanelaSelo
            provider={conversation.channel_sessions?.provider ?? null}
            lastInboundAt={conversation.last_inbound_at}
          />
          {labelChannel && (
            <Badge
              variant="outline"
              className="h-4 min-w-0 max-w-[9rem] truncate px-1.5 text-[10px]"
              title={`${t("Came in through")} ${labelChannel}`}
              data-testid="canal-da-conversa"
            >
              <span className="truncate">{labelChannel}</span>
            </Badge>
          )}
        </div>

        <div className="mt-1 flex items-center gap-2" data-testid="comando-da-conversa">
          {command.quem === "humano" ? (
            <OwnerBadge ownerKind="user" ownerName={command.nome ?? t("Agent")} />
          ) : command.quem === "automatico" ? (
            <OwnerBadge ownerKind="ai" ownerName={t("Automatic")} />
          ) : (
            <OwnerBadge ownerKind={null} ownerName={null} />
          )}
        </div>
        {phone && (
          <p className="mt-0.5 flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground max-md:hidden">
            <Phone size={11} weight="regular" aria-hidden /> {phone}
          </p>
        )}
        {address?.has_extras && c?.phone_number && address.follows_last_inbound && address.phone_number && (
          <p
            className="mt-0.5 min-w-0 truncate text-xs text-muted-foreground max-md:hidden"
            data-testid="resposta-sai-por"
            title={`${t("The reply goes out through:")} ${phoneForDisplay(address.phone_number)}`}
          >
            {t("The reply goes out through:")} {phoneForDisplay(address.phone_number)}
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-col items-end gap-1 max-md:w-full max-md:items-stretch max-md:group-data-[teclado-aberto]/conversa:hidden">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:pb-1 max-md:pr-8 max-md:[&>*]:shrink-0 max-md:[mask-image:linear-gradient(to_right,black_calc(100%_-_2rem),transparent)]">
        {onSearch && (
          <Button
            ref={buttonSearchRef}
            size="sm"
            variant="ghost"
            className="w-11 px-0 lg:w-8"
            onClick={onSearch}
            aria-label={t("Search this conversation")}
            title={t("Search this conversation")}
            data-testid="buscar-na-conversa"
            aria-expanded={searchOpen}
          >
            <MagnifyingGlass size={16} aria-hidden />
          </Button>
        )}
        <ParticipantesDaConversa
          conversationId={conversation.id}
          podeConvidar={canInvite}
          atendenteId={user.id}
          modo="presenca"
        />
        {canClaim && (
          <Button
            size="sm"
            variant="default"
            className="max-md:order-first"
            data-testid="acao-assumir"
            disabled={claim.isPending}
            title={t("You now reply to this conversation and automatic support stops here.")}
            onClick={() =>
              claim.mutate({
                conversation_id: conversation.id,
                expected_assignee: conversation.assigned_to_user_id,
              })
            }
          >
            {t("Take over")}
          </Button>
        )}
        {isMineAssigned && (
          <Button
            size="sm"
            variant="outline"
            className="max-md:order-first"
            data-testid="acao-liberar"
            disabled={release.isPending}
            title={
              releaseReturnsOnAutomatic
                ? t("Releases this conversation: it's left without an owner and automatic support replies again.")
                : t("Releases this conversation: it's left without an owner and goes back to the queue, waiting for an agent.")
            }
            onClick={() => release.mutate({ conversation_id: conversation.id })}
          >
            {t("Release")}
          </Button>
        )}
        {canRelease && (
          <Button
            size="sm"
            variant="outline"
            disabled={resume.isPending}
            data-testid="devolver-ao-automatico"
            title={
              reason === "contato_travado"
                ? t("Turns automatic support back on for this client — it applies to all of their conversations.")
                : t("Returns this conversation to automatic support.")
            }
            onClick={() => resume.mutate({ conversation_id: conversation.id })}
          >
            {resume.isPending ? t("Returning...") : t("Return to automatic")}
          </Button>
        )}
        {!closedLocal && (
          <Button
            size="sm"
            variant="outline"
            data-testid="acao-transferir"
            title={t("Hands this conversation to another agent. If another number is connected, support can continue through it.")}
            onClick={() => setReassignOpen(true)}
          >
            {t("Transfer")}
          </Button>
        )}
        {!closedLocal && (
          <Button
            size="sm"
            variant="outline"
            data-testid="acao-fechar"
            disabled={close.isPending}
            title={t("Ends support. You can reopen the conversation later.")}
            onClick={() => {
              setReleaseOnClose(true);
              setConfirmCloseOpen(true);
            }}
          >
            {t("Close")}
          </Button>
        )}
        {closedLocal && <Button size="sm" variant="outline" data-testid="acao-reabrir" disabled={reopen.isPending}
          title={t("Reopens support for this conversation, which was closed.")}
          onClick={() => reopen.mutate({ conversation_id: conversation.id, expected_revision: conversation.service_revision })}>
          {t("Reopen")}
        </Button>}
        {/* ─── O MENU ⋯ (#3003): o que NÃO é do dia a dia ──────────────────────
            A issue relata a confusão de quem está começando: a barra oferecia
            doze controles ao mesmo tempo e nenhum deles respondia "o que
            acontece se eu clicar aqui?". Agora a barra guarda as ações de todo
            atendimento — responder (assumir/devolver), transferir e encerrar —
            e o resto mora aqui, com ícone, nome e a MESMA guia de uma linha
            que os botões visíveis têm.

            O QUE ESTE MENU NÃO PODE FAZER: esconder ação. Cada item mantém a
            condição que já o governava (o `podePausar`, o `status !==
            "archived"`, o gate de `podeMarcarPessoal`, o `null` que o
            `VideoCallButton` devolve sem servidor) — nada aqui é recalculado
            pela barra, senão a regra viveria em dois lugares e divergiria na
            primeira mudança. `tests/unit/inbox-barra-enxuta-3003.test.tsx`
            falha se uma ação sair da tela sem estar aqui, e falha de novo se
            sair daqui sem estar na tela.

            O nome acessível é "Mais ações", o mesmo da barra de ações em lote.
            No celular o gatilho tem 44px (`w-11`, como a busca ao lado); o
            `lg:w-8` só vale onde há ponteiro fino. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              className="w-11 px-0 lg:w-8"
              aria-label={t("More actions")}
              title={t("More actions for this conversation")}
              data-testid="menu-de-acoes"
            >
              <DotsThree size={16} weight="bold" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64" data-testid="menu-de-acoes-conteudo">
            {c?.id && (
              <DropdownMenuItem asChild>
                <Link
                  href={`/app/contacts/${c.id}`}
                  className="flex w-full items-center gap-2"
                  data-testid="acao-ver-contato"
                  title={t("Opens this contact's full record.")}
                >
                  <UserCircle size={16} aria-hidden />
                  {t("View contact")}
                </Link>
              </DropdownMenuItem>
            )}
            {!conversation.is_group && c?.id && (
              <DialButton contactId={c.id} hasPhone={!!c.phone_number} comoItemDeMenu />
            )}
            {c?.id && canCreateTask && (
              <DropdownMenuItem
                data-testid="acao-criar-tarefa"
                title={t("Creates a task for this support case with a due date and owner")}
                onSelect={() => setTaskOpen(true)}
              >
                <CalendarCheck size={16} aria-hidden className="mr-2" />
                {t("Create task")}
              </DropdownMenuItem>
            )}
            {canReserve && <ItemReservarServico onSelect={() => setReservationOpen(true)} />}
            <VideoCallButton
              conversationId={conversation.id}
              provider={conversation.channel_sessions?.provider ?? null}
              lastInboundAt={conversation.last_inbound_at}
              bloqueio={motivoDoContato(c, t)}
              encerrada={status === "closed"}
              comoItemDeMenu
            />
            {canInvite && (
              <DropdownMenuItem
                data-testid="convidar-participante"
                title={t("Invites a colleague to attend together — the conversation owner does not change.")}
                onSelect={() => setInvitationOpen(true)}
              >
                <UsersThree size={16} aria-hidden className="mr-2" />
                {t("Invite")}
              </DropdownMenuItem>
            )}
            <ItemMoverParaFila encerrada={closedLocal} onAbrir={() => setQueueOpen(true)} />
            <DropdownMenuSeparator />
            {canPause && (
              <DropdownMenuItem
                data-testid="pausar-o-automatico"
                disabled={pause.isPending}
                title={t("Automatic support stops in this conversation. The owner doesn't change.")}
                onSelect={() => pause.mutate({ conversation_id: conversation.id })}
              >
                <Pause size={16} aria-hidden className="mr-2" />
                {pause.isPending ? t("Pausing...") : t("Pause automatic")}
              </DropdownMenuItem>
            )}
            {canModeAiWithOwner && (
              <DropdownMenuItem
                role="menuitemcheckbox"
                aria-checked={modeEnabled}
                disabled={aiWithOwner.isPending}
                data-testid="ia-com-o-dono"
                title={
                  modeEnabled
                    ? t("Turns the AI off in this conversation. It goes quiet again and the conversation stays yours.")
                    : t("The AI answers this conversation without taking ownership from you. If it hands over to a person, the conversation stays with the same agent.")
                }
                onSelect={() =>
                  aiWithOwner.mutate({ conversation_id: conversation.id, ligado: !modeEnabled })
                }
              >
                <Robot size={16} aria-hidden className="mr-2" />
                {aiWithOwner.isPending ? t("Saving...") : t("AI with the owner")}
                {modeEnabled && <Check size={16} aria-hidden className="ml-auto" />}
              </DropdownMenuItem>
            )}
            {!closedLocal && (
              <SnoozeButton
                conversationId={conversation.id}
                snoozeUntil={conversation.snooze_until ?? null}
                modo="submenu"
              />
            )}
            <DropdownMenuSeparator />
            {status !== "archived" && (
              <DropdownMenuItem
                data-testid="acao-arquivar"
                disabled={archive.isPending}
                title={t("Stores the conversation in the Archived tab. If it's still open, support is ended.")}
                onSelect={() => setConfirmArchiveOpen(true)}
              >
                <Archive size={16} aria-hidden className="mr-2" />
                {archive.isPending ? t("Archiving...") : t("Archive")}
              </DropdownMenuItem>
            )}
            {/* PESSOAL (spec 21, etapa 15): marcar tira a conversa do inbox na
                hora; desmarcar relista. O `data-testid` é contrato do e2e da
                spec (`contato-pessoal-sai-da-operacao.spec.ts`). */}
            {canMarkPersonal && c?.id && !isPersonal && (
              <DropdownMenuItem
                data-testid="marcar-pessoal"
                disabled={markPersonal.isPending}
                title={t("Takes this contact out of operations: the conversation leaves the inbox.")}
                onSelect={() => setConfirmPersonalOpen(true)}
              >
                <EyeSlash size={16} aria-hidden className="mr-2" />
                {t("Mark as personal")}
              </DropdownMenuItem>
            )}
            {canMarkPersonal && c?.id && isPersonal && (
              <DropdownMenuItem
                data-testid="desmarcar-pessoal"
                disabled={unmarkPersonal.isPending}
                title={t("Returns this contact to operations: the conversation comes back to the inbox.")}
                onSelect={() => unmarkPersonal.mutate()}
              >
                <EyeSlash size={16} aria-hidden className="mr-2" />
                {unmarkPersonal.isPending ? t("Unmarking...") : t("Unmark personal")}
              </DropdownMenuItem>
            )}
            {canExport && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <a
                    href={`/api/v1/conversations/${conversation.id}/export?formato=pdf`}
                    download
                    data-testid="exportar-conversa"
                    className="flex w-full items-center gap-2"
                    title={t("Downloads this conversation's history as a PDF, dated and in order, for archiving. Internal notes aren't included.")}
                  >
                    <DownloadSimple size={16} aria-hidden />
                    {t("Export conversation")}
                  </a>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
        {reason !== null && (
          <Badge variant="outline" className="h-4 w-fit max-w-full truncate px-1.5 text-[10px]"
            title={t(ROTULO_DO_MOTIVO[reason])} data-testid="badge-atendimento-humano">
            {t(ROTULO_DO_MOTIVO[reason])}
          </Badge>
        )}
        {canModeAiWithOwner && modeEnabled && reason === null && (
          <Badge variant="outline" className="h-4 w-fit max-w-full truncate px-1.5 text-[10px]"
            data-testid="badge-ia-com-o-dono">
            {t("AI with the owner")}
          </Badge>
        )}
      </div>
      <ReassignDialog
        conversationId={conversation.id}
        open={reassignOpen}
        onOpenChange={setReassignOpen}
        numero={
          onOpenConversation && c?.id
            ? {
                contactId: c.id,
                contactPhone: c.phone_number ?? null,
                channelSessionId: conversation.channel_session_id,
                onAbrirConversa: onOpenConversation,
              }
            : undefined
        }
      />
      <DialogoDeConvite
        conversationId={conversation.id}
        aberto={invitationOpen}
        onAbertoChange={setInvitationOpen}
      />
      {queueOpen && (
        <DialogoMoverParaFila
          conversationId={conversation.id}
          filaAtual={conversation.sector_id ?? null}
          aberto
          onAbertoChange={setQueueOpen}
        />
      )}
      {canReserve && c?.id && activeOrg && (
        <ReservarServicoNaConversa
          key={`${activeOrg.orgId}:${conversation.id}`}
          contactId={c.id}
          conversationId={conversation.id}
          contactName={displayName}
          aberto={reservationOpen}
          onAbertoChange={setReservationOpen}
        />
      )}
      <AlertDialog open={confirmCloseOpen} onOpenChange={setConfirmCloseOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Close this conversation?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Support is closed. If the client writes again, you can reopen it.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {contactLockedWithTeam ? (
            <div className="space-y-2" data-testid="escolha-ao-fechar">
              <p className="text-sm font-medium">
                {t("This contact is with the team. When closing, what happens?")}
              </p>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="radio"
                  name="devolver-ao-fechar"
                  data-testid="fechar-devolver-ao-automatico"
                  checked={releaseOnClose}
                  onChange={() => setReleaseOnClose(true)}
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                />
                <span className="space-y-1">
                  <span className="block text-sm font-medium">
                    {t("Return to automatic when closing")}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {t(
                      "The AI serves this customer again on their next message. If the contact is marked as always human support, they stay with the team.",
                    )}
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="radio"
                  name="devolver-ao-fechar"
                  data-testid="fechar-manter-com-a-equipe"
                  checked={!releaseOnClose}
                  onChange={() => setReleaseOnClose(false)}
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                />
                <span className="space-y-1">
                  <span className="block text-sm font-medium">{t("Keep with the team")}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t(
                      "The conversation closes and the AI stays silent for this customer: their next message waits for a person.",
                    )}
                  </span>
                </span>
              </label>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const choice: {
                  conversation_id: string;
                  expected_revision?: number;
                  devolver_ao_automatico?: boolean;
                } = {
                  conversation_id: conversation.id,
                  expected_revision: conversation.service_revision,
                };
                if (contactLockedWithTeam) {
                  choice.devolver_ao_automatico = releaseOnClose;
                }
                close.mutate(choice);
              }}
            >
              {t("Close")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmArchiveOpen} onOpenChange={setConfirmArchiveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Archive this conversation?")}</AlertDialogTitle>
            {!closedLocal && (
              <AlertDialogDescription>
                {t(
                  "Archiving closes this support session and stores the conversation in the history. If the client writes again, it comes back.",
                )}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                archive.mutate({
                  conversation_id: conversation.id,
                  expected_revision: conversation.service_revision,
                })
              }
            >
              {t("Archive")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmPersonalOpen} onOpenChange={setConfirmPersonalOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Mark this contact as personal?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "The conversation leaves the inbox and the contact is taken out of operations: no AI, no follow-up, no campaign and no sending. The history stays in the database and becomes visible again when unmarked; canceled follow-ups and campaigns don't come back.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => markPersonal.mutate()}>
              {t("Mark as personal")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {taskOpen && c?.id && (
        <NovaTarefaDaConversa
          contactId={c.id}
          demandaId={conversation.current_demanda_id ?? null}
          responsavelPadrao={user?.id}
          aoFechar={() => setTaskOpen(false)}
        />
      )}
    </div>
  );
}
