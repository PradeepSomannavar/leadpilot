"use client";
import { useCallback, useEffect, useMemo, useRef, useState, startTransition } from "react";
import { useT } from "@/hooks/i18n/useT";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth, usePermission } from "@/hooks/auth/AuthProvider";
import { useSectors } from "@/hooks/team/useSectors";
import { roleAtLeast } from "@/lib/auth/types";
import { useBulkConversations, type BulkAction } from "@/hooks/inbox/useBulkConversations";
import { useBulkSelection } from "@/hooks/inbox/useBulkSelection";
import { windowState } from "@/lib/channels/window";
import { rejectsVoiceNote } from "@/lib/channels/capabilities";
import { closedWindowReason, contactReason } from "@/lib/inbox/send-block-reason";
import { composerLockedUntilTakeover } from "@/lib/inbox/block-until-take-over";
import { ClosedWindowNotice } from "@/components/inbox/ClosedWindowNotice";
import { OfflineNumber } from "@/components/inbox/NumberOffline";
import { useClaimConversation } from "@/hooks/inbox/useClaimConversation";
import { useCloseConversation } from "@/hooks/inbox/useCloseConversation";
import { useMarkAsRead } from "@/hooks/inbox/useMarkAsRead";
import { saveRememberedFilters, readRememberedFilters } from "@/lib/inbox/filters-lembrados";
import {
  useConversationsRealtime,
  type ConversationsFilters,
  type ConversationWithContact,
} from "@/hooks/inbox/useConversationsRealtime";
import { useConversation, isNotFound } from "@/hooks/inbox/useConversation";
import { useConversationParticipants } from "@/hooks/inbox/useConversationParticipants";
import { useConversationParticipantsRealtime } from "@/hooks/inbox/useParticipacoesRealtime";
import { ConversationList } from "./ConversationList";
import { BulkActionsBar } from "./BulkActionsBar";
import { InboxFilters, type InboxFiltersValue, type InboxTab } from "./InboxFilters";
import { ChatThread } from "./ChatThread";
import { Composer, type ComposerHandle } from "./Composer";
import { ConversationHeader } from "./ConversationHeader";
import { StartConversationButton } from "./DashboardStartConversation";
import { RetentionNotice } from "./RetentionNotice";
import { CRMSidePanel } from "./CRMSidePanel";
import type { SidebarModule } from "@/lib/inbox/sidebar-modules";
import type { Message as ConversationMensagem } from "@/lib/types/messaging";
import { InboxKeyboardShortcuts } from "./InboxKeyboardShortcuts";

import { ShortcutsHelpDialog } from "./ShortcutsHelpDialog";
import { ForwardDialog } from "./ForwardDialog";
import { useForwardMessage } from "@/hooks/inbox/useForwardMessage";
import { OpenConversationProvider } from "@/hooks/notifications/OpenConversationContext";
import { MessageSquare, Search, X as LucideX } from "lucide-react";
import { CaretLeft, IdentificationCard } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { queueControls } from "@/lib/inbox/command-of-the-conversation";
import { toggleContactPanel } from "@/app/actions/inbox/toggleContactDashboard";
import type { DraftNotice } from "@/lib/inbox/draft-suggested";
import { isSearchWorthQuerying } from "@/lib/inbox/search-term";
import { useAutomationEnabled } from "@/hooks/ai/useAutomaticActive";
import { useVisibleHeight } from "@/lib/ui/visible-height";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  RECORD_LIMITS,
  LIST_LIMITS,
  widthRange,
  saveWidths,
  largurasPadrao,
  readWidths,
  moveByArrowKey,
  resolverLarguras,
  type Range,
  type LargurasDoInbox,
} from "@/lib/inbox/larguras-do-inbox";

const LAYER_OF_CONVERSATION = [
  "max-md:fixed max-md:inset-x-0 max-md:z-[45] max-md:bg-background",
  "max-md:top-[max(var(--vv-topo,0px),var(--faixas-de-cima,0px))]",
  "max-md:h-[calc(var(--vv-topo,0px)+var(--vv-altura,100dvh)-max(var(--vv-topo,0px),var(--faixas-de-cima,0px)))]",
  "max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)] max-md:data-[teclado-aberto]:pb-0",
].join(" ");

export function mobileColumns(hasSelection: boolean): { lista: string; conversa: string } {
  return {
    lista: hasSelection ? "max-md:invisible flex" : "flex",
    conversa: hasSelection ? `flex ${LAYER_OF_CONVERSATION}` : "hidden md:flex",
  };
}

const BRAND_OF_INBOX = "inboxProfundidade";

export function navigateInInbox(
  url: string,
  of: string | null,
  to: string | null,
): "trocou" | "pelo-historico" {
  const historyLocal = window.history;
  const brand: unknown = (historyLocal.state as Record<string, unknown> | null)?.[BRAND_OF_INBOX];
  const depth = typeof brand === "number" && brand > 0 ? brand : 0;
  if (to !== null) {
    const nextLocal = of === null ? 1 : depth > 0 ? depth + 1 : 0;
    if (nextLocal > 0) historyLocal.pushState({ [BRAND_OF_INBOX]: nextLocal }, "", url);
    else historyLocal.replaceState(null, "", url);
    return "trocou";
  }
  if (depth > 0) {
    historyLocal.go(-depth);
    return "pelo-historico";
  }
  historyLocal.replaceState(null, "", url);
  return "trocou";
}

export function releaseHiddenFocus(list: HTMLElement | null): void {
  const active = document.activeElement;
  if (!list || !(active instanceof HTMLElement) || !list.contains(active)) return;
  if (getComputedStyle(list).visibility === "hidden") active.blur();
}

export function tabToFilter(
  tab: InboxFiltersValue["tab"],
  automaticOfOrg?: boolean,
): Partial<ConversationsFilters> {
  switch (tab) {
    case "unassigned":
      return { comando: queueControls(automaticOfOrg) };
    case "mine":
      return { assigned_to: "me", exclude_finished: true };
    case "closed":
      return { status: "closed" };
    case "archived":
      return { status: "archived" };
    case "ai":
      return { comando: ["automatico"] };
    case "all":
    default:
      return {};
  }
}

const FILTER_TABS: InboxTab[] = ["unassigned", "mine", "all", "closed", "archived", "ai"];

function parseFilterParam(v: string | null): InboxTab {
  return v && FILTER_TABS.includes(v as InboxTab) ? (v as InboxTab) : "unassigned";
}

function storageOfBrowser(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const WIDTH_OF_RAIL_OF_PANEL = "2.75rem";

interface InboxLayoutProps {
  initialSelectedId?: string | null;
  rascunho?: DraftNotice | null;
  painelRecolhidoInicial?: boolean;
  modulosDaLateral?: SidebarModule[];
}

export function InboxLayout({
  initialSelectedId = null,
  rascunho: draft = null,
  painelRecolhidoInicial: panelCollapsedInitial = false,
  modulosDaLateral: modulesOfSidebar,
}: InboxLayoutProps = {}) {
  const t = useT();
  const { activeOrg, user } = useAuth();
  const sectorsEnabledItems = (activeOrg?.modulos_ligados ?? []).includes("setores");
  const { data: queuesOfOrganization } = useSectors(sectorsEnabledItems);
  useConversationParticipantsRealtime(user.id, activeOrg?.orgId ?? null);
  const supportReadonly = user.support?.access_mode === "support_readonly";
  const orgId = activeOrg?.orgId ?? null;

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = parseFilterParam(searchParams.get("filter"));
  const idInUrl = searchParams.get("id");
  const tagInUrl = searchParams.get("tag");

  const [aux, setAux] = useState<Omit<InboxFiltersValue, "tab">>({
    search: "",
    onlyUnread: false,
    onlyGroups: false,
    ...(tagInUrl ? { tag: tagInUrl } : {}),
  });
  const [orgOfFilters, setOrgOfFilters] = useState<string | null>(null);
  useEffect(() => {
    if (!orgId) return;
    const remembered = readRememberedFilters(storageOfBrowser(), orgId);
    setAux((currentLocal) => ({
      ...currentLocal,
      channel_session_id: remembered.channel_session_id,
      onlyUnread: remembered.onlyUnread ?? false,
    }));
    setOrgOfFilters(orgId);
  }, [orgId]);
  useEffect(() => {
    if (!orgId || orgOfFilters !== orgId) return;
    saveRememberedFilters(storageOfBrowser(), orgId, {
      channel_session_id: aux.channel_session_id,
      onlyUnread: aux.onlyUnread,
    });
  }, [orgId, orgOfFilters, aux.channel_session_id, aux.onlyUnread]);
  const filterValue: InboxFiltersValue = {
    tab,
    ...aux,
    ...(orgOfFilters !== orgId ? { channel_session_id: undefined, onlyUnread: false } : {}),
  };
  const setFilterValue = useCallback(
    (next: InboxFiltersValue) => {
      if (next.tab !== tab) {
        const params = new URLSearchParams(searchParams);
        params.set("filter", next.tab);
        router.replace(`${pathname}?${params.toString()}`, { scroll: false });
      }
      const { tab: _t, ...rest } = next;
      setAux(rest);
    },
    [tab, searchParams, router, pathname],
  );

  const clearFiltersAuxiliary = useCallback(() => {
    setFilterValue({ tab, search: "", onlyUnread: false, onlyGroups: false });
  }, [tab, setFilterValue]);

  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? idInUrl);
  const lastIdInUrl = useRef(idInUrl);
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const [helpOpen, setHelpOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(panelCollapsedInitial);
  const togglePanelOfContact = useCallback(() => {
    const nextLocal2 = !panelCollapsed;
    setPanelCollapsed(nextLocal2);
    startTransition(() => {
      void toggleContactPanel(panelCollapsed);
    });
  }, [panelCollapsed]);
  const [searchLocal, setSearch] = useState<{ conversaId: string; termo: string } | null>(null);
  const searchOpen = searchLocal !== null && searchLocal.conversaId === selectedId;
  const buttonSearchRef = useRef<HTMLButtonElement | null>(null);
  const closeSearch = useCallback(() => {
    setSearch(null);
    buttonSearchRef.current?.focus();
  }, []);
  const [replying, setReplying] = useState<ConversationMensagem | null>(null);
  const [forwarding, setForwarding] = useState<ConversationMensagem | null>(null);
  const [draftLive, setDraftLive] = useState(draft);
  if (draftLive && selectedId !== draftLive.conversationId) setDraftLive(null);

  useEffect(() => {
    if (lastIdInUrl.current === idInUrl) return;
    lastIdInUrl.current = idInUrl;
    setSelectedId(idInUrl);
    setReplying(null);
    setForwarding(null);
  }, [idInUrl]);

  const { data: automaticOfOrgLocal, isLoading: automaticLoading } = useAutomationEnabled();
  const composerRef = useRef<ComposerHandle | null>(null);

  const filters: ConversationsFilters = useMemo(
    () => ({
      ...tabToFilter(filterValue.tab, automaticOfOrgLocal),
      assigned_to: tabToFilter(filterValue.tab, automaticOfOrgLocal).assigned_to ?? filterValue.assigned_to,
      search: isSearchWorthQuerying(filterValue.search)
        ? filterValue.search
        : undefined,
      channel_session_id: filterValue.channel_session_id,
      sector_id: filterValue.sector_id,
      tag: filterValue.tag,
      tagMode: filterValue.tagMode,
      unread: filterValue.onlyUnread || undefined,
      is_group: filterValue.onlyGroups || undefined,
    }),
    [
      filterValue.tab,
      automaticOfOrgLocal,
      filterValue.assigned_to,
      filterValue.search,
      filterValue.channel_session_id,
      filterValue.sector_id,
      filterValue.tag,
      filterValue.tagMode,
      filterValue.onlyUnread,
      filterValue.onlyGroups,
    ],
  );


  const queueWaitOFactOfOrg = filterValue.tab === "unassigned" && automaticLoading;

  // We need the selected conversation object for header / composer / side panel.
  // Source it from the same query the list uses to avoid an extra request.
  const listQ = useConversationsRealtime(filters, orgId, !queueWaitOFactOfOrg);
  const inList = useMemo(() => {
    const all = listQ.data?.pages.flatMap((p) => p.data) ?? [];
    return all.find((c) => c.id === selectedId) ?? null;
  }, [listQ.data, selectedId]);

  const needsFetch = !!selectedId && !inList;
  const single = useConversation(selectedId, needsFetch);
  const selectedConversation: ConversationWithContact | null = inList ?? single.data ?? null;
  const participants = useConversationParticipants(selectedConversation?.id ?? "");
  const participatesOfService = participants.data?.some((p) => p.user_id === user.id) === true;
  const selectionNotFound =
    needsFetch && !single.isPending && !single.data && isNotFound(single.error);

  const columns = mobileColumns(Boolean(selectedId));
  const conversationRef = useRef<HTMLDivElement | null>(null);
  const keyboardOpen = useVisibleHeight(conversationRef, Boolean(selectedId));
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (selectedId) releaseHiddenFocus(listRef.current);
  }, [selectedId]);

  const claim = useClaimConversation();
  const close = useCloseConversation();
  const forward = useForwardMessage();
  const conversationsOfList = useMemo(
    () => listQ.data?.pages.flatMap((p) => p.data) ?? [],
    [listQ.data],
  );

  const canActInBatch = usePermission("inbox.reply");
  const canMarkExample =
    (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "agent");
  const selection = useBulkSelection();
  const batch = useBulkConversations();

  const runBatch = useCallback(
    (action: BulkAction, toUserId?: string, reason?: string) => {
      const ids = Array.from(selection.selecionados);
      if (ids.length === 0) return;
      batch.mutate(
        { ids, action, to_user_id: toUserId, reason },
        {
          onSuccess: () => selection.limpar(),
        },
      );
    },
    [batch, selection],
  );

  useMarkAsRead(
    selectedConversation?.id ?? null,
    selectedConversation?.unread_count_for_assignee ?? 0,
  );

  const handleSelect = useCallback((id: string | null) => {
    if (id === selectedId) return;
    setReplying(null);
    setForwarding(null);
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set("id", id);
    else params.delete("id");
    params.delete("rascunho");
    const query = params.toString();
    if (navigateInInbox(query ? `${pathname}?${query}` : pathname, selectedId, id) === "trocou") {
      setSelectedId(id);
    }
  }, [selectedId, searchParams, pathname]);
  const handleVisibleChange = useCallback((ids: string[]) => setVisibleIds(ids), []);
  const handleFocusReply = useCallback(() => composerRef.current?.focus(), []);
  const handleClaim = useCallback(() => {
    if (!selectedConversation) return;
    claim.mutate({
      conversation_id: selectedConversation.id,
      expected_assignee: selectedConversation.assigned_to_user_id,
    });
  }, [claim, selectedConversation]);
  const handleClose = useCallback(() => {
    if (!selectedConversation) return;
    close.mutate({ conversation_id: selectedConversation.id });
  }, [close, selectedConversation]);

  const [nowWindow, setAgoraJanela] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAgoraJanela(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const windowLocal = windowState(
    selectedConversation?.channel_sessions?.provider ?? null,
    selectedConversation?.last_inbound_at ?? null,
    nowWindow,
  );
  const motivoDaJanela = closedWindowReason(
    windowLocal,
    selectedConversation?.channel_sessions?.provider,
    t,
  );

  const blockedReason = contactReason(selectedConversation?.contacts, t);

  const gridRef = useRef<HTMLDivElement | null>(null);
  const [banner, setBanner] = useState<Range | null>(null);
  const [widths, setWidths] = useState<LargurasDoInbox | null>(null);
  const widthsRef = useRef<LargurasDoInbox | null>(null);

  const applyWidths = useCallback((nextItems: LargurasDoInbox | null) => {
    widthsRef.current = nextItems;
    setWidths(nextItems);
  }, []);

  const recordOccupiesSpace = banner?.temFicha === true && !panelCollapsed;

  useEffect(() => {
    const measure = () => setBanner(widthRange(window.innerWidth));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    if (!banner) {
      applyWidths(null);
      return;
    }
    const grid = gridRef.current;
    const widthLocal = grid ? grid.getBoundingClientRect().width : 0;
    const savedItems = readWidths(storageOfBrowser(), banner.id);
    applyWidths(
      savedItems
        ? resolverLarguras({ ...savedItems, larguraContainer: widthLocal, temFicha: recordOccupiesSpace })
        : null,
    );
  }, [banner, recordOccupiesSpace, applyWidths]);

  const effective: LargurasDoInbox | null = widths ?? (banner ? largurasPadrao(banner) : null);

  const styleOfGrid: CSSProperties | undefined =
    banner && widths
      ? {
          gridTemplateColumns: panelCollapsed && banner.temFicha
            ?
              `${widths.lista}px minmax(0,1fr) ${WIDTH_OF_RAIL_OF_PANEL}`
            : banner.temFicha
              ? `${widths.lista}px minmax(0,1fr) ${widths.ficha}px`
              : `${widths.lista}px minmax(0,1fr)`,
        }
      : undefined;

  const widthOfGrid = (): number => {
    const gridLocal = gridRef.current;
    return gridLocal ? gridLocal.getBoundingClientRect().width : 0;
  };

  const drag = (column: "lista" | "ficha", event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || !banner || !effective) return;
    const gridLocal2 = gridRef.current;
    if (!gridLocal2) return;
    const rectangle = gridLocal2.getBoundingClientRect();
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const base = widthsRef.current ?? effective;
    const hasRecord = recordOccupiesSpace;
    const bannerCurrent = banner;

    const onMove = (movement: PointerEvent) => {
      const request =
        column === "lista"
          ? { ...base, lista: movement.clientX - rectangle.left }
          : { ...base, ficha: rectangle.right - movement.clientX };
      applyWidths(
        resolverLarguras({ ...request, larguraContainer: rectangle.width, temFicha: hasRecord }),
      );
    };
    const onDrop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onDrop);
      saveWidths(storageOfBrowser(), bannerCurrent.id, widthsRef.current);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onDrop);
  };

  const pressKeyInDivider = (
    columnLocal: "lista" | "ficha",
    eventLocal: ReactKeyboardEvent<HTMLSpanElement>,
  ) => {
    if (!banner || !effective) return;
    const nextLocal3 = moveByArrowKey(columnLocal, (widthsRef.current ?? effective)[columnLocal], eventLocal.key);
    if (nextLocal3 === null) return;
    eventLocal.preventDefault();
    const base = { ...(widthsRef.current ?? effective), [columnLocal]: nextLocal3 };
    applyWidths(
      resolverLarguras({ ...base, larguraContainer: widthOfGrid(), temFicha: recordOccupiesSpace }),
    );
    saveWidths(storageOfBrowser(), banner.id, widthsRef.current);
  };

  const restoreDefault = useCallback(() => {
    if (!banner) return;
    saveWidths(storageOfBrowser(), banner.id, null);
    applyWidths(null);
  }, [banner, applyWidths]);


  return (
    <OpenConversationProvider conversationId={selectedId}>
    <div
      ref={gridRef}
      className={cn(
        "grid relative h-[calc(100dvh-var(--faixas-de-cima,0px)-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] w-full grid-cols-1 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs md:grid-cols-[300px_1fr]",
        panelCollapsed
          ? "xl:grid-cols-[272px_1fr_2.75rem] 2xl:grid-cols-[300px_1fr_2.75rem]"
          : "xl:grid-cols-[272px_1fr_296px] 2xl:grid-cols-[300px_1fr_320px]",
      )}
      style={styleOfGrid}
      data-realtime-status={listQ.realtimeStatus}
      data-refetch-divergencias={listQ.seguranca?.divergencias ?? 0}
    >
      <div
        ref={listRef}
        className={cn(
          "h-full min-h-0 flex-col border-r border-border md:flex",
          columns.lista,
        )}
      >
        <StartConversationButton />
        <InboxFilters
          value={filterValue}
          onChange={setFilterValue}
          filas={queuesOfOrganization?.data ?? []}
        />
        {canActInBatch && (
          <BulkActionsBar
            quantidade={selection.quantidade}
            pendente={batch.isPending}
            onFechar={() => runBatch("close")}
            onArquivar={() => runBatch("archive")}
            onMarcarComoLida={() => runBatch("mark-read")}
            onPausarIa={() => runBatch("pause-ai")}
            onDevolverAoAutomatico={() => runBatch("reactivate-bot")}
            onTransferir={(toUserId, reason) => runBatch("transfer", toUserId, reason)}
            onLimpar={selection.limpar}
          />
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          <ConversationList
            listQuery={listQ}
            filters={filters}
            selectedId={selectedId}
            onSelect={handleSelect}
            onVisibleChange={handleVisibleChange}
            onLimparFiltros={clearFiltersAuxiliary}
            selecionados={selection.selecionados}
            onAlternarSelecao={canActInBatch ? selection.alternar : undefined}
            onSelecionarTodosVisiveis={
              canActInBatch
                ? () =>
                    selection.selecionarTodos(
                      (listQ.data?.pages.flatMap((p) => p.data) ?? []).map((c) => c.id),
                    )
                : undefined
            }
            podeMarcarExemplo={canMarkExample}
          />
        </div>
      </div>

      <div
        ref={conversationRef}
        data-teclado-aberto={keyboardOpen ? "" : undefined}
        className={cn(
          "h-full min-h-0 min-w-0 flex-col md:flex group/conversa",
          columns.conversa,
        )}
      >
        {selectedId && (
          <div className="flex items-center gap-1 border-b border-border px-1 py-1 md:hidden">
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 px-2"
              onClick={() => handleSelect(null)}
            >
              <CaretLeft size={16} />
              {t("Conversations")}
            </Button>
            <div className="flex-1" />
            {selectedConversation && (
              <Sheet open={recordOpen} onOpenChange={setRecordOpen}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="sm" className="gap-1 px-2 xl:hidden">
                    <IdentificationCard size={16} />
                    {t("Card")}
                  </Button>
                </SheetTrigger>
                <SheetContent side="right" className="w-[min(22rem,90vw)] overflow-y-auto p-0">
                  <SheetTitle className="sr-only">{t("Contact card")}</SheetTitle>
                  <CRMSidePanel
                    conversation={selectedConversation}
                    modulosIniciais={modulesOfSidebar}
                  />
                </SheetContent>
              </Sheet>
            )}
          </div>
        )}
        {selectedConversation ? (
          <>
            <ConversationHeader
              key={selectedConversation.id}
              conversation={selectedConversation}
              onAbrirConversa={handleSelect}
              onBuscar={() =>
                searchOpen
                  ? closeSearch()
                  : setSearch({ conversaId: selectedConversation.id, termo: "" })
              }
              buscaAberta={searchOpen}
              botaoBuscaRef={buttonSearchRef}
            />
            {searchOpen && (
              <div className="flex items-center gap-2 border-b border-border bg-surface-elevated/40 px-4 py-1.5">
                <Search size={15} strokeWidth={1.75} className="shrink-0 text-text-subtle" aria-hidden />
                <input
                  type="search"
                  autoFocus
                  className="min-w-0 flex-1 bg-transparent py-1 text-base outline-hidden placeholder:text-muted-foreground md:text-sm"
                  aria-label={t("Search loaded messages")}
                  placeholder={t("Search loaded messages")}
                  value={searchLocal.termo}
                  onChange={(e) => setSearch({ conversaId: searchLocal.conversaId, termo: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") closeSearch();
                  }}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-11 shrink-0 px-0 lg:w-8"
                  aria-label={t("Close search")}
                  onClick={closeSearch}
                >
                  <LucideX size={15} strokeWidth={1.75} aria-hidden />
                </Button>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-hidden">
              <ChatThread
                conversationId={selectedConversation.id}
                searchTerm={searchOpen ? searchLocal.termo : ""}
                provider={selectedConversation.channel_sessions?.provider ?? null}
                onResponder={setReplying}
                onEncaminhar={setForwarding}
                dono={{
                  userId: selectedConversation.assigned_to_user_id ?? null,
                  nome: selectedConversation.assigned_to_user_name ?? null,
                }}
                contatoId={selectedConversation.contacts?.id ?? null}
                contatoRecusaEnvio={Boolean(selectedConversation.contacts?.is_blocked || selectedConversation.contacts?.is_personal)}
              />
            </div>
            <RetentionNotice conversationId={selectedConversation.id} />
            {selectedConversation.contacts?.id && (
              <OfflineNumber
                key={`numero:${selectedConversation.id}`}
                conversationId={selectedConversation.id}
                channelSessionId={selectedConversation.channel_session_id}
                contactId={selectedConversation.contacts.id}
                contactPhone={selectedConversation.contacts.phone_number ?? null}
                onAbrirConversa={handleSelect}
              />
            )}
            {motivoDaJanela && (
              <ClosedWindowNotice
                conversationId={selectedConversation.id}
                provider={selectedConversation.channel_sessions?.provider ?? null}
                motivo={motivoDaJanela}
              />
            )}
            <Composer
              key={draftLive ? `rascunho:${draftLive.conversationId}` : "composer"}
              ref={composerRef}
              conversationId={selectedConversation.id}
              agendamentoLigado={
                Boolean(selectedConversation.contacts?.id && selectedConversation.channel_session_id) && !supportReadonly
              }
              blockedReason={supportReadonly ? "Read-only follow-up" : blockedReason}
              janelaFechada={motivoDaJanela}
              disabled={selectedConversation.status === "closed"}
              aguardandoAssumir={composerLockedUntilTakeover({
                ligada: activeOrg?.interface_settings?.lockUntilTakeover === true,
                donoDaConversa: selectedConversation.assigned_to_user_id,
                atendenteId: user.id,
                participanteAtivo: participatesOfService,
              })}
              contactName={selectedConversation.contacts?.name ?? null}
              contactDisplayName={selectedConversation.contacts?.display_name}
              respondendo={replying}
              onCancelarResposta={() => setReplying(null)}
              currentContactId={selectedConversation.contact_id}
              usuarioId={user.id}
              onAbrirConversa={handleSelect}
              recusaNotaDeVoz={rejectsVoiceNote(selectedConversation.channel_sessions?.provider)}
              rascunho={draftLive}
              initialDraft={
                draftLive?.leitura.estado === "sugerido" ? draftLive.leitura.texto : ""
              }
            />
          </>
        ) : selectionNotFound ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
            {t("Conversation not found or outside your access.")}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 bg-surface-elevated/25 px-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-surface text-text-subtle shadow-2xs">
              <MessageSquare size={22} strokeWidth={1.6} aria-hidden />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-medium text-text">{t("Select a conversation")}</p>
              <p className="flex items-center justify-center gap-1.5 text-xs text-text-subtle">
                <span>{t("Navigate with")}</span>
                <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface px-1 font-mono text-[10px] text-text-muted">
                  J
                </kbd>
                <span>{t("and")}</span>
                <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface px-1 font-mono text-[10px] text-text-muted">
                  K
                </kbd>
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="hidden h-full min-h-0 min-w-0 xl:block">
        <CRMSidePanel
          conversation={selectedConversation}
          recolhido={panelCollapsed}
          onAlternarRecolhido={togglePanelOfContact}
          modulosIniciais={modulesOfSidebar}
        />
      </div>

      {effective && (
        <>
          <span
            role="separator"
            aria-orientation="vertical"
            aria-label={t("Adjust conversation list width")}
            title={t("Drag to adjust the width")}
            aria-valuenow={effective.lista}
            aria-valuemin={LIST_LIMITS.min}
            aria-valuemax={LIST_LIMITS.max}
            data-divisoria="lista"
            tabIndex={0}
            onPointerDown={(eventLocal2) => drag("lista", eventLocal2)}
            onDoubleClick={restoreDefault}
            onKeyDown={(eventLocal3) => pressKeyInDivider("lista", eventLocal3)}
            className="group absolute inset-y-0 z-10 flex w-2 -translate-x-1/2 cursor-col-resize touch-none select-none items-stretch justify-center focus-visible:outline-hidden"
            style={{ left: `${effective.lista}px` }}
          >
            <span
              aria-hidden
              className="w-px bg-border transition-colors group-hover:bg-primary group-focus-visible:bg-primary"
            />
          </span>
          {banner?.temFicha && !panelCollapsed && (
            <span
              role="separator"
              aria-orientation="vertical"
              aria-label={t("Adjust contact panel width")}
              title={t("Drag to adjust the width")}
              aria-valuenow={effective.ficha}
              aria-valuemin={RECORD_LIMITS.min}
              aria-valuemax={RECORD_LIMITS.max}
              data-divisoria="ficha"
              tabIndex={0}
              onPointerDown={(eventLocal4) => drag("ficha", eventLocal4)}
              onDoubleClick={restoreDefault}
              onKeyDown={(eventLocal5) => pressKeyInDivider("ficha", eventLocal5)}
              className="group absolute inset-y-0 z-10 flex w-2 translate-x-1/2 cursor-col-resize touch-none select-none items-stretch justify-center focus-visible:outline-hidden"
              style={{ right: `${effective.ficha}px` }}
            >
              <span
                aria-hidden
                className="w-px bg-border transition-colors group-hover:bg-primary group-focus-visible:bg-primary"
              />
            </span>
          )}
        </>
      )}

      <InboxKeyboardShortcuts
        visibleIds={visibleIds}
        selectedId={selectedId}
        onSelect={handleSelect}
        onFocusReply={handleFocusReply}
        onClaim={supportReadonly ? () => {} : handleClaim}
        onClose={supportReadonly ? () => {} : handleClose}
        onToggleHelp={() => setHelpOpen((v) => !v)}
      />
      <ShortcutsHelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
      <ForwardDialog
        open={forwarding !== null}
        onOpenChange={(openLocal) => {
          if (!openLocal) {
            setForwarding(null);
            forward.limparIntencao();
          }
        }}
        conversas={conversationsOfList}
        conversationIdAtual={selectedConversation?.id ?? null}
        enviando={forward.isPending}
        onEscolher={(destination) => {
          if (!forwarding) return;
          forward.mutate(
            { id: forwarding.id, conversationIdDestino: destination },
            { onSuccess: () => setForwarding(null) },
          );
        }}
      />
    </div>
    </OpenConversationProvider>
  );
}
