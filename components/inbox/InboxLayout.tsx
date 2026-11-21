"use client";
import { useCallback, useEffect, useMemo, useRef, useState, startTransition } from "react";
import { useT } from "@/hooks/i18n/useT";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth, usePermission } from "@/hooks/auth/AuthProvider";
import { useSectors } from "@/hooks/team/useSectors";
import { roleAtLeast } from "@/lib/auth/types";
import { useBulkConversations, type AcaoEmLote } from "@/hooks/inbox/useBulkConversations";
import { useSelecaoEmLote } from "@/hooks/inbox/useSelecaoEmLote";
import { estadoDaJanela } from "@/lib/channels/janela";
import { recusaNotaDeVoz } from "@/lib/channels/capabilities";
import { motivoDaJanelaFechada, motivoDoContato } from "@/lib/inbox/motivo-do-envio-bloqueado";
import { composerBloqueadoAteAssumir } from "@/lib/inbox/bloqueio-ate-assumir";
import { JanelaFechadaAviso } from "@/components/inbox/JanelaFechadaAviso";
import { NumeroForaDoAr } from "@/components/inbox/NumeroForaDoAr";
import { useClaimConversation } from "@/hooks/inbox/useClaimConversation";
import { useCloseConversation } from "@/hooks/inbox/useCloseConversation";
import { useMarkAsRead } from "@/hooks/inbox/useMarkAsRead";
import { gravarFiltrosLembrados, lerFiltrosLembrados } from "@/lib/inbox/filtros-lembrados";
import {
  useConversationsRealtime,
  type ConversationsFilters,
  type ConversationWithContact,
} from "@/hooks/inbox/useConversationsRealtime";
import { useConversation, isNotFound } from "@/hooks/inbox/useConversation";
import { useParticipantesDaConversa } from "@/hooks/inbox/useParticipantesDaConversa";
import { useParticipacoesRealtime } from "@/hooks/inbox/useParticipacoesRealtime";
import { ConversationList } from "./ConversationList";
import { BarraDeAcoesEmLote } from "./BarraDeAcoesEmLote";
import { InboxFilters, type InboxFiltersValue, type InboxTab } from "./InboxFilters";
import { ChatThread } from "./ChatThread";
import { Composer, type ComposerHandle } from "./Composer";
import { ConversationHeader } from "./ConversationHeader";
import { BotaoIniciarConversa } from "./PainelIniciarConversa";
import { RetentionNotice } from "./RetentionNotice";
import { CRMSidePanel } from "./CRMSidePanel";
import type { ModuloDaLateral } from "@/lib/inbox/modulos-da-lateral";
import type { Message as ConversationMensagem } from "@/lib/types/messaging";
import { InboxKeyboardShortcuts } from "./InboxKeyboardShortcuts";

import { ShortcutsHelpDialog } from "./ShortcutsHelpDialog";
import { EncaminharDialog } from "./EncaminharDialog";
import { useEncaminharMensagem } from "@/hooks/inbox/useEncaminharMensagem";
import { OpenConversationProvider } from "@/hooks/notifications/OpenConversationContext";
// ADR-05: ícone de feature sai do mapa canônico, nunca do pacote direto.
import { CaretLeft, ChatCircle, IdentificationCard, MagnifyingGlass, X } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { comandosDaFila } from "@/lib/inbox/comando-da-conversa";
import { togglePainelDoContato } from "@/app/actions/inbox/togglePainelDoContato";
import type { AvisoDeRascunho } from "@/lib/inbox/rascunho-sugerido";
import { buscaValeConsulta } from "@/lib/inbox/termo-de-busca";
import { useAutomaticoAtivo } from "@/hooks/ai/useAutomaticoAtivo";
import { useAlturaVisivel } from "@/lib/ui/altura-visivel";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  LIMITES_FICHA,
  LIMITES_LISTA,
  faixaDaLargura,
  gravarLarguras,
  largurasPadrao,
  lerLarguras,
  moverPorSeta,
  resolverLarguras,
  type Faixa,
  type LargurasDoInbox,
} from "@/lib/inbox/larguras-do-inbox";

/** QUAL COLUNA APARECE NO CELULAR — as duas saem da MESMA pergunta. */
const CAMADA_DA_CONVERSA = [
  "max-md:fixed max-md:inset-x-0 max-md:z-[45] max-md:bg-background",
  "max-md:top-[max(var(--vv-topo,0px),var(--faixas-de-cima,0px))]",
  "max-md:h-[calc(var(--vv-topo,0px)+var(--vv-altura,100dvh)-max(var(--vv-topo,0px),var(--faixas-de-cima,0px)))]",
  "max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)] max-md:data-[teclado-aberto]:pb-0",
].join(" ");

export function colunasDoCelular(temSelecao: boolean): { lista: string; conversa: string } {
  return {
    lista: temSelecao ? "max-md:invisible flex" : "flex",
    conversa: temSelecao ? `flex ${CAMADA_DA_CONVERSA}` : "hidden md:flex",
  };
}

/** A marca que o Inbox põe na entrada do histórico: conversas abertas desde a lista. */
const MARCA_DO_INBOX = "inboxProfundidade";

/** VOLTAR DESFAZ O PASSO, EM VEZ DE EMPILHAR (F2 da ADR-0006). */
export function navegarNoInbox(
  url: string,
  de: string | null,
  para: string | null,
): "trocou" | "pelo-historico" {
  const historia = window.history;
  const marca: unknown = (historia.state as Record<string, unknown> | null)?.[MARCA_DO_INBOX];
  const profundidade = typeof marca === "number" && marca > 0 ? marca : 0;
  if (para !== null) {
    const proxima = de === null ? 1 : profundidade > 0 ? profundidade + 1 : 0;
    if (proxima > 0) historia.pushState({ [MARCA_DO_INBOX]: proxima }, "", url);
    else historia.replaceState(null, "", url);
    return "trocou";
  }
  if (profundidade > 0) {
    historia.go(-profundidade);
    return "pelo-historico";
  }
  historia.replaceState(null, "", url);
  return "trocou";
}

/**
 * A LISTA ESCONDIDA NÃO GUARDA O FOCO. No celular a lista fica `invisible`
 * atrás da conversa, e no Safari do iPhone tocar num botão não tira o foco do …
 */
export function soltarFocoEscondido(lista: HTMLElement | null): void {
  const ativo = document.activeElement;
  if (!lista || !(ativo instanceof HTMLElement) || !lista.contains(ativo)) return;
  if (getComputedStyle(lista).visibility === "hidden") ativo.blur();
}

/**
 * O QUE CADA ABA SIGNIFICA. Exportada porque é a definição em si — o defeito
 * que este mapa já teve (Minhas mostrando tudo que o atendente fechou) não …
 */
export function tabToFilter(
  tab: InboxFiltersValue["tab"],
  automaticoDaOrg?: boolean,
): Partial<ConversationsFilters> {
  switch (tab) {
    case "unassigned":
      // A FILA PERGUNTA POR QUEM MANDA, NÃO POR STATUS.
      return { comando: comandosDaFila(automaticoDaOrg) };
    case "mine":
      // Sem `exclude_finished` a aba mostra tudo que o atendente JÁ atendeu —
      // `Fechar` muda o status mas não solta o dono (de propósito:
      return { assigned_to: "me", exclude_finished: true };
    case "closed":
      return { status: "closed" };
    case "archived":
      // O ARQUIVO É UM ESTADO SÓ ELE, não `in(terminais)`.
      return { status: "archived" };
    case "ai":
      // `ai_handling` é escrito por UM caminho só em produção (a volta pelo botão
      // "Devolver ao automático"), então a aba vivia mostrando 2 enquanto o robô …
      return { comando: ["automatico"] };
    case "all":
    default:
      return {};
  }
}

const FILTER_TABS: InboxTab[] = ["unassigned", "mine", "all", "closed", "archived", "ai"];

/**
 * Lê ?filter= (G4-02, deep-link). ?filter=all é HONRADO mesmo para agent — a
 * lista volta RLS-scoped (a tab só some cosmeticamente); default: fila.
 */
function parseFilterParam(v: string | null): InboxTab {
  return v && FILTER_TABS.includes(v as InboxTab) ? (v as InboxTab) : "unassigned";
}

/**
 * O getter de `window.localStorage` LANÇA (`SecurityError`) quando o navegador
 * bloqueia o armazenamento do site.
 */
function armazenamentoDoNavegador(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** A LARGURA DO TRILHO DO PAINEL RECOLHIDO (issue #3004). */
const LARGURA_DO_TRILHO_DO_PAINEL = "2.75rem";

interface InboxLayoutProps {
  initialSelectedId?: string | null;
  /** Rascunho sugerido por integração (issue #1611) — `null` é o caso comum. */
  rascunho?: AvisoDeRascunho | null;
  /**
   * O painel do contato começa recolhido? Vem do cookie lido no SERVIDOR
   * (`app/app/inbox/page.tsx`), como `sidebar_collapsed` no layout da
   */
  painelRecolhidoInicial?: boolean;
  /** Quais módulos da lateral do contato aparecem, e em que ordem (#3008). */
  modulosDaLateral?: ModuloDaLateral[];
}

export function InboxLayout({
  initialSelectedId = null,
  rascunho = null,
  painelRecolhidoInicial = false,
  modulosDaLateral,
}: InboxLayoutProps = {}) {
  const t = useT();
  const { activeOrg, user } = useAuth();
  /** AS FILAS DA ORGANIZAÇÃO (#3876) — buscadas AQUI, e não na barra de filtros. */
  const setoresLigados = (activeOrg?.modulos_ligados ?? []).includes("setores");
  const { data: filasDaOrganizacao } = useSectors(setoresLigados);
  useParticipacoesRealtime(user.id, activeOrg?.orgId ?? null);
  const supportReadonly = user.support?.access_mode === "support_readonly";
  const orgId = activeOrg?.orgId ?? null;

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = parseFilterParam(searchParams.get("filter"));
  const idNaUrl = searchParams.get("id");
  /**
   * `?tag=` é o destino do link de cada linha do relatório Por etiqueta
   * (#1891): a lista nasce filtrada pelo marcador escolhido lá.
   */
  const tagNaUrl = searchParams.get("tag");

  // tab vive na URL (?filter=); os demais filtros são estado local de sessão —
  // exceto a etiqueta, que entra UMA vez, na abertura, pela URL, e o número e o …
  const [aux, setAux] = useState<Omit<InboxFiltersValue, "tab">>({
    search: "",
    onlyUnread: false,
    onlyGroups: false,
    ...(tagNaUrl ? { tag: tagNaUrl } : {}),
  });
  // Lidos depois da hidratação: o servidor não enxerga o localStorage.
  const [orgDosFiltros, setOrgDosFiltros] = useState<string | null>(null);
  useEffect(() => {
    if (!orgId) return;
    const lembrados = lerFiltrosLembrados(armazenamentoDoNavegador(), orgId);
    setAux((atual) => ({
      ...atual,
      channel_session_id: lembrados.channel_session_id,
      onlyUnread: lembrados.onlyUnread ?? false,
    }));
    // O contexto acompanha o estado restaurado no PRÓXIMO render. Uma ref
    // marcada aqui liberaria o efeito de gravação com os filtros anteriores.
    setOrgDosFiltros(orgId);
  }, [orgId]);
  useEffect(() => {
    if (!orgId || orgDosFiltros !== orgId) return;
    gravarFiltrosLembrados(armazenamentoDoNavegador(), orgId, {
      channel_session_id: aux.channel_session_id,
      onlyUnread: aux.onlyUnread,
    });
  }, [orgId, orgDosFiltros, aux.channel_session_id, aux.onlyUnread]);
  const filterValue: InboxFiltersValue = {
    tab,
    ...aux,
    // Uma troca de organização não leva o número anterior nem à consulta.
    ...(orgDosFiltros !== orgId ? { channel_session_id: undefined, onlyUnread: false } : {}),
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

  // Desliga só os AUXILIARES e mantém a aba: a aba é onde a pessoa está, e
  // limpá-la junto a tiraria do lugar sem ela ter pedido.
  const limparFiltrosAuxiliares = useCallback(() => {
    setFilterValue({ tab, search: "", onlyUnread: false, onlyGroups: false });
  }, [tab, setFilterValue]);

  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? idNaUrl);
  const ultimoIdNaUrl = useRef(idNaUrl);
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const [helpOpen, setHelpOpen] = useState(false);
  /** A ficha do contato como painel deslizante — só existe abaixo do `xl`. */
  const [fichaAberta, setFichaAberta] = useState(false);
  /** O PAINEL DO CONTATO RECOLHIDO (issue #3004). */
  const [painelRecolhido, setPainelRecolhido] = useState(painelRecolhidoInicial);
  const alternarPainelDoContato = useCallback(() => {
    const proximo = !painelRecolhido;
    setPainelRecolhido(proximo);
    // O action recebe o estado ATUAL, como o `toggleSidebar` do menu da esquerda.
    startTransition(() => {
      void togglePainelDoContato(painelRecolhido);
    });
  }, [painelRecolhido]);
  /** A busca dentro da conversa (#1793) pertence à CONVERSA em que foi aberta. */
  const [busca, setBusca] = useState<{ conversaId: string; termo: string } | null>(null);
  const buscaAberta = busca !== null && busca.conversaId === selectedId;
  const botaoBuscaRef = useRef<HTMLButtonElement | null>(null);
  const fecharBusca = useCallback(() => {
    setBusca(null);
    botaoBuscaRef.current?.focus();
  }, []);
  /** A mensagem escolhida para responder "em cima". */
  const [respondendo, setRespondendo] = useState<ConversationMensagem | null>(null);
  /** A mensagem escolhida para ENCAMINHAR (#2835). Irmã do `respondendo`: */
  const [encaminhando, setEncaminhando] = useState<ConversationMensagem | null>(null);
  /**
   * O rascunho sugerido (#1611) vale para a conversa da URL e só enquanto ela
   * está aberta:
   */
  const [rascunhoVivo, setRascunhoVivo] = useState(rascunho);
  if (rascunhoVivo && selectedId !== rascunhoVivo.conversationId) setRascunhoVivo(null);

  useEffect(() => {
    if (ultimoIdNaUrl.current === idNaUrl) return;
    ultimoIdNaUrl.current = idNaUrl;
    // O histórico do navegador também troca a conversa, sem carregar a página inteira.
    setSelectedId(idNaUrl);
    setRespondendo(null);
    setEncaminhando(null);
  }, [idNaUrl]);

  /**
   * A ORG tem automático de pé? Sobe para cá porque agora é a ABA que precisa —
   * `ConversationList` e `ConversationHeader` continuam lendo o mesmo hook, e o …
   */
  const { data: automaticoDaOrg, isLoading: automaticoCarregando } = useAutomaticoAtivo();
  const composerRef = useRef<ComposerHandle | null>(null);

  const filters: ConversationsFilters = useMemo(
    () => ({
      ...tabToFilter(filterValue.tab, automaticoDaOrg),
      // O atendente escolhido pelo gerente. A aba Minhas já traz `assigned_to=me`,
      // e esse valor da aba vence (o seletor nem aparece ali).
      assigned_to: tabToFilter(filterValue.tab, automaticoDaOrg).assigned_to ?? filterValue.assigned_to,
      // A tela NÃO pede o que a rota recusa: o hook trata falha com
      // `showApiError`, então digitar a primeira letra de qualquer busca faria …
      search: buscaValeConsulta(filterValue.search)
        ? filterValue.search
        : undefined,
      channel_session_id: filterValue.channel_session_id,
      // A FILA (#3876): o seletor da barra vira o mesmo `sector_id` que a rota
      // lê.
      sector_id: filterValue.sector_id,
      tag: filterValue.tag,
      tagMode: filterValue.tagMode,
      unread: filterValue.onlyUnread || undefined,
      is_group: filterValue.onlyGroups || undefined,
    }),
    [
      filterValue.tab,
      automaticoDaOrg,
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


  /** A FILA ESPERA O FATO DA ORG — E CONSULTA UMA VEZ SÓ (#2365). */
  const filaEsperaOFatoDaOrg = filterValue.tab === "unassigned" && automaticoCarregando;

  // We need the selected conversation object for header / composer / side panel.
  // Source it from the same query the list uses to avoid an extra request.
  const listQ = useConversationsRealtime(filters, orgId, !filaEsperaOFatoDaOrg);
  const inList = useMemo(() => {
    const all = listQ.data?.pages.flatMap((p) => p.data) ?? [];
    return all.find((c) => c.id === selectedId) ?? null;
  }, [listQ.data, selectedId]);

  // Deep-link para conversa fora do filtro atual (ou fora do escopo do agent):
  // busca única RLS-scoped.
  const needsFetch = !!selectedId && !inList;
  const single = useConversation(selectedId, needsFetch);
  const selectedConversation: ConversationWithContact | null = inList ?? single.data ?? null;
  const participantes = useParticipantesDaConversa(selectedConversation?.id ?? "");
  const participaDoAtendimento = participantes.data?.some((p) => p.user_id === user.id) === true;
  const selectionNotFound =
    needsFetch && !single.isPending && !single.data && isNotFound(single.error);

  const colunas = colunasDoCelular(Boolean(selectedId));
  // O teclado do celular, medido só com conversa aberta (ver `colunasDoCelular`).
  const conversaRef = useRef<HTMLDivElement | null>(null);
  const tecladoAberto = useAlturaVisivel(conversaRef, Boolean(selectedId));
  const listaRef = useRef<HTMLDivElement | null>(null);
  // Depois de pintar: só então a lista já está `invisible` (ver `soltarFocoEscondido`).
  useEffect(() => {
    if (selectedId) soltarFocoEscondido(listaRef.current);
  }, [selectedId]);

  const claim = useClaimConversation();
  const close = useCloseConversation();
  // Encaminhar (#2835): o gesto que abre a escolha do destino. A execução vira
  // um POST que reusa o caminho de envio do Inbox (ver o hook).
  const encaminhar = useEncaminharMensagem();
  // As conversas já carregadas são o universo de destinos — sem busca nova.
  const conversasDaLista = useMemo(
    () => listQ.data?.pages.flatMap((p) => p.data) ?? [],
    [listQ.data],
  );

  // LOTE (#2484, F1): a seleção múltipla e a barra de ações da Inbox.
  const podeAgirEmLote = usePermission("inbox.reply");
  // O mesmo critério da rota `usable-for-rag` (#3006), como no CRMSidePanel.
  const podeMarcarExemplo =
    (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "agent");
  const selecao = useSelecaoEmLote();
  const lote = useBulkConversations();

  const rodarLote = useCallback(
    (action: AcaoEmLote, toUserId?: string, reason?: string) => {
      const ids = Array.from(selecao.selecionados);
      if (ids.length === 0) return;
      lote.mutate(
        { ids, action, to_user_id: toUserId, reason },
        {
          // A seleção é limpa depois do lote, aconteça o que acontecer:
          onSuccess: () => selecao.limpar(),
        },
      );
    },
    [lote, selecao],
  );

  // A leitura da conversa aberta é do upstream e fica: sem ela o contador de
  // não-lidas nunca zera para quem abre a conversa.
  useMarkAsRead(
    selectedConversation?.id ?? null,
    selectedConversation?.unread_count_for_assignee ?? 0,
  );

  // Aceita `null`: é o VOLTAR do celular, que limpa a seleção e devolve a lista.
  const handleSelect = useCallback((id: string | null) => {
    if (id === selectedId) return;
    // Sem isto, escolher "responder" numa conversa e trocar para outra levaria
    // a citação junto — e a resposta sairia citando mensagem de outro cliente.
    setRespondendo(null);
    // O mesmo vale para o encaminhamento: o destino não pode sobreviver à
    // troca de conversa.
    setEncaminhando(null);
    // ?id= é o formato já usado pelos atalhos do CRM. A History API mantém a
    // seleção instantânea sem pedir um novo Server Component a cada clique.
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set("id", id);
    else params.delete("id");
    // O ?rascunho= é da conversa que ficou para trás (ver `rascunhoVivo`).
    params.delete("rascunho");
    const query = params.toString();
    // Voltar pela história deixa a troca para o `popstate` (efeito de `idNaUrl`).
    if (navegarNoInbox(query ? `${pathname}?${query}` : pathname, selectedId, id) === "trocou") {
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

  // A janela vence SOZINHA com a aba aberta. Sem este relógio, quem deixa o
  // inbox aberto a tarde inteira seguiria com o composer liberado numa conversa …
  const [agoraJanela, setAgoraJanela] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAgoraJanela(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // A janela de 24h fecha o composer, e o motivo DIZ há quanto tempo fechou.
  const janela = estadoDaJanela(
    selectedConversation?.channel_sessions?.provider ?? null,
    selectedConversation?.last_inbound_at ?? null,
    agoraJanela,
  );
  // Os textos moram em lib/inbox/motivo-do-envio-bloqueado.ts: o "Enviar link"
  // da videochamada desabilita na mesma conversa e mostra o MESMO motivo.
  const motivoDaJanela = motivoDaJanelaFechada(
    janela,
    selectedConversation?.channel_sessions?.provider,
    t,
  );

  const blockedReason = motivoDoContato(selectedConversation?.contacts, t);

  /*
   * A largura das colunas nasceu fixa no CSS (linha do `grid-cols` abaixo) e
   * era a única reclamação de quem usava o Inbox num monitor grande:
   */
  const gradeRef = useRef<HTMLDivElement | null>(null);
  const [faixa, setFaixa] = useState<Faixa | null>(null);
  const [larguras, setLarguras] = useState<LargurasDoInbox | null>(null);
  // Espelho do estado para o fim do arraste (pointerup) persistir o valor mais
  // recente sem depender de um render que ainda não aconteceu.
  const largurasRef = useRef<LargurasDoInbox | null>(null);

  const aplicarLarguras = useCallback((proximas: LargurasDoInbox | null) => {
    largurasRef.current = proximas;
    setLarguras(proximas);
  }, []);

  /** A FICHA OCUPA ESPAÇO AGORA? (issue #3046) */
  const fichaOcupaEspaco = faixa?.temFicha === true && !painelRecolhido;

  useEffect(() => {
    const medir = () => setFaixa(faixaDaLargura(window.innerWidth));
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, []);

  // Trocar de faixa (ou montar) retoma a largura SALVA DAQUELA faixa e já a
  // resolve contra a largura real da grade:
  useEffect(() => {
    if (!faixa) {
      aplicarLarguras(null);
      return;
    }
    const grade = gradeRef.current;
    const largura = grade ? grade.getBoundingClientRect().width : 0;
    const salvas = lerLarguras(armazenamentoDoNavegador(), faixa.id);
    aplicarLarguras(
      salvas
        ? resolverLarguras({ ...salvas, larguraContainer: largura, temFicha: fichaOcupaEspaco })
        : null,
    );
  }, [faixa, fichaOcupaEspaco, aplicarLarguras]);

  /** O que vale AGORA na tela: o ajuste salvo, ou o padrão da faixa. */
  const efetivas: LargurasDoInbox | null = larguras ?? (faixa ? largurasPadrao(faixa) : null);

  const estiloDaGrade: CSSProperties | undefined =
    faixa && larguras
      ? {
          gridTemplateColumns: painelRecolhido && faixa.temFicha
            ? // Recolhido: a ficha sai da conta e o trilho do painel entra no
            // lugar dela.
              `${larguras.lista}px minmax(0,1fr) ${LARGURA_DO_TRILHO_DO_PAINEL}`
            : faixa.temFicha
              ? `${larguras.lista}px minmax(0,1fr) ${larguras.ficha}px`
              : `${larguras.lista}px minmax(0,1fr)`,
        }
      : undefined;

  const larguraDaGrade = (): number => {
    const grade = gradeRef.current;
    return grade ? grade.getBoundingClientRect().width : 0;
  };

  const arrastar = (coluna: "lista" | "ficha", evento: ReactPointerEvent<HTMLSpanElement>) => {
    if (evento.button !== 0 || !faixa || !efetivas) return;
    const grade = gradeRef.current;
    if (!grade) return;
    // A medida é uma SÓ, lida no início do arraste: a grade não muda de
    // tamanho enquanto o ponteiro anda, e remediá-la a cada move faria o …
    const retangulo = grade.getBoundingClientRect();
    evento.preventDefault();
    evento.stopPropagation();
    evento.currentTarget.setPointerCapture?.(evento.pointerId);
    const base = largurasRef.current ?? efetivas;
    // O recolhido do painel entra AQUI também (#3046): é o mesmo teto da lista
    // que a resolução inicial usa, e o arrasto não pode discordar da tela.
    const temFicha = fichaOcupaEspaco;
    const faixaAtual = faixa;

    const aoMover = (movimento: PointerEvent) => {
      const pedido =
        coluna === "lista"
          ? { ...base, lista: movimento.clientX - retangulo.left }
          : { ...base, ficha: retangulo.right - movimento.clientX };
      aplicarLarguras(
        resolverLarguras({ ...pedido, larguraContainer: retangulo.width, temFicha }),
      );
    };
    const aoSoltar = () => {
      window.removeEventListener("pointermove", aoMover);
      window.removeEventListener("pointerup", aoSoltar);
      gravarLarguras(armazenamentoDoNavegador(), faixaAtual.id, largurasRef.current);
    };
    window.addEventListener("pointermove", aoMover);
    window.addEventListener("pointerup", aoSoltar);
  };

  const teclarNaDivisoria = (
    coluna: "lista" | "ficha",
    evento: ReactKeyboardEvent<HTMLSpanElement>,
  ) => {
    if (!faixa || !efetivas) return;
    const proximo = moverPorSeta(coluna, (largurasRef.current ?? efetivas)[coluna], evento.key);
    if (proximo === null) return;
    evento.preventDefault();
    const base = { ...(largurasRef.current ?? efetivas), [coluna]: proximo };
    aplicarLarguras(
      resolverLarguras({ ...base, larguraContainer: larguraDaGrade(), temFicha: fichaOcupaEspaco }),
    );
    gravarLarguras(armazenamentoDoNavegador(), faixa.id, largurasRef.current);
  };

  /** Duplo clique na divisória: apaga a memória da faixa e volta ao CSS. */
  const restaurarPadrao = useCallback(() => {
    if (!faixa) return;
    gravarLarguras(armazenamentoDoNavegador(), faixa.id, null);
    aplicarLarguras(null);
  }, [faixa, aplicarLarguras]);

  // Altura da grade: a conta desconta TUDO que fica acima e abaixo dela.

  // TRÊS COLUNAS QUE CABEM — medido, não estimado.
  return (
    <OpenConversationProvider conversationId={selectedId}>
    <div
      ref={gradeRef}
      className={cn(
        "grid relative h-[calc(100dvh-var(--faixas-de-cima,0px)-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] w-full grid-cols-1 md:grid-cols-[300px_1fr]",
        // Recolhido (issue #3004), a terceira trilha vira o trilho estreito do
        // botão de expandir e a conversa fica com o que era da ficha.
        painelRecolhido
          ? "xl:grid-cols-[272px_1fr_2.75rem] 2xl:grid-cols-[300px_1fr_2.75rem]"
          : "xl:grid-cols-[272px_1fr_296px] 2xl:grid-cols-[300px_1fr_320px]",
      )}
      style={estiloDaGrade}
      /*
       * O ESTADO DO TEMPO REAL, LEGÍVEL DE FORA — mesmo par que o dossiê do lead
       * já publica (`LeadDossier`), e pela mesma razão:
       */
      data-realtime-status={listQ.realtimeStatus}
      data-refetch-divergencias={listQ.seguranca?.divergencias ?? 0}
    >
      {/*
        NO CELULAR, UMA COISA POR VEZ.

        Antes as duas colunas caíam empilhadas em `grid-cols-1`: a lista inteira
        primeiro e a conversa DEPOIS dela. Para responder era preciso rolar a
        lista toda até o fim, e o composer ficava fora da tela — que é o
        "incômodo" relatado por quem atende do telefone.

        Sem media query em JavaScript de propósito: `useMediaQuery` decide DEPOIS
        da hidratação, então a primeira pintura mostra o layout errado e pisca. A
        classe condicional é resolvida pelo CSS, na primeira pintura, e some no
        `md` — onde as duas colunas cabem juntas e a regra não se aplica.
      */}
      <div
        ref={listaRef}
        className={cn(
          "h-full min-h-0 flex-col border-r border-border md:flex",
          colunas.lista,
        )}
      >
        <BotaoIniciarConversa />
        <InboxFilters
          value={filterValue}
          onChange={setFilterValue}
          filas={filasDaOrganizacao?.data ?? []}
        />
        {podeAgirEmLote && (
          <BarraDeAcoesEmLote
            quantidade={selecao.quantidade}
            pendente={lote.isPending}
            onFechar={() => rodarLote("close")}
            onArquivar={() => rodarLote("archive")}
            onMarcarComoLida={() => rodarLote("mark-read")}
            onPausarIa={() => rodarLote("pause-ai")}
            onDevolverAoAutomatico={() => rodarLote("reactivate-bot")}
            onTransferir={(toUserId, reason) => rodarLote("transfer", toUserId, reason)}
            onLimpar={selecao.limpar}
          />
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          <ConversationList
            listQuery={listQ}
            filters={filters}
            selectedId={selectedId}
            onSelect={handleSelect}
            onVisibleChange={handleVisibleChange}
            onLimparFiltros={limparFiltrosAuxiliares}
            selecionados={selecao.selecionados}
            onAlternarSelecao={podeAgirEmLote ? selecao.alternar : undefined}
            onSelecionarTodosVisiveis={
              podeAgirEmLote
                ? () =>
                    selecao.selecionarTodos(
                      (listQ.data?.pages.flatMap((p) => p.data) ?? []).map((c) => c.id),
                    )
                : undefined
            }
            podeMarcarExemplo={podeMarcarExemplo}
          />
        </div>
      </div>

      {/*
        AS DUAS COLUNAS DECIDEM PELO MESMO DADO — `selectedId`, não o objeto.

        A da lista some quando há `selectedId`; se esta aparecesse só quando a
        conversa já está CARREGADA, a janela entre as duas coisas não mostra
        nenhuma das colunas. No celular isso é a tela em branco, e ela tem dois
        casos reais: o instante do deep-link `/inbox/<id>`, enquanto a busca
        única ainda responde; e o estado permanente de conversa fora do acesso,
        cuja mensagem ("Conversa não encontrada") é justamente o que ficava
        escondido — deixando o dono numa tela vazia, sem sequer o botão de
        voltar, porque ele morava dentro do ramo da conversa carregada.
      */}
      <div
        ref={conversaRef}
        data-teclado-aberto={tecladoAberto ? "" : undefined}
        className={cn(
          "h-full min-h-0 min-w-0 flex-col md:flex group/conversa",
          colunas.conversa,
        )}
      >
        {/*
          A barra do celular vive FORA do ramo da conversa carregada: o caminho
          de volta tem de existir inclusive quando não há o que mostrar — é aí
          que ele é a única saída. A porta da ficha, essa sim, depende da
          conversa, e só aparece quando há uma.
        */}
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
              <Sheet open={fichaAberta} onOpenChange={setFichaAberta}>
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
                    modulosIniciais={modulosDaLateral}
                  />
                </SheetContent>
              </Sheet>
            )}
          </div>
        )}
        {selectedConversation ? (
          <>
            {/* `key`: trocar de conversa desmonta a confirmação de Fechar/Arquivar
                aberta — senão o clique de dentro agiria sobre a conversa nova. */}
            <ConversationHeader
              key={selectedConversation.id}
              conversation={selectedConversation}
              onAbrirConversa={handleSelect}
              onBuscar={() =>
                buscaAberta
                  ? fecharBusca()
                  : setBusca({ conversaId: selectedConversation.id, termo: "" })
              }
              buscaAberta={buscaAberta}
              botaoBuscaRef={botaoBuscaRef}
            />
            {buscaAberta && (
              <div className="flex items-center gap-2 border-b border-border px-4 py-1.5">
                <MagnifyingGlass size={16} className="shrink-0 text-muted-foreground" aria-hidden />
                <input
                  type="search"
                  autoFocus
                  className="min-w-0 flex-1 bg-transparent py-1 text-base outline-hidden placeholder:text-muted-foreground md:text-sm"
                  aria-label={t("Search loaded messages")}
                  placeholder={t("Search loaded messages")}
                  value={busca.termo}
                  onChange={(e) => setBusca({ conversaId: busca.conversaId, termo: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") fecharBusca();
                  }}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-11 shrink-0 px-0 lg:w-8"
                  aria-label={t("Close search")}
                  onClick={fecharBusca}
                >
                  <X size={16} aria-hidden />
                </Button>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-hidden">
              <ChatThread
                conversationId={selectedConversation.id}
                searchTerm={buscaAberta ? busca.termo : ""}
                provider={selectedConversation.channel_sessions?.provider ?? null}
                onResponder={setRespondendo}
                onEncaminhar={setEncaminhando}
                // O cartão da passagem escolhe o gesto a partir de quem é o dono
                // da conversa:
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
              <NumeroForaDoAr
                key={`numero:${selectedConversation.id}`}
                conversationId={selectedConversation.id}
                channelSessionId={selectedConversation.channel_session_id}
                contactId={selectedConversation.contacts.id}
                contactPhone={selectedConversation.contacts.phone_number ?? null}
                onAbrirConversa={handleSelect}
              />
            )}
            {motivoDaJanela && (
              <JanelaFechadaAviso
                conversationId={selectedConversation.id}
                provider={selectedConversation.channel_sessions?.provider ?? null}
                motivo={motivoDaJanela}
              />
            )}
            <Composer
              // Trocar a chave quando o rascunho sai REMONTA o composer:
              key={rascunhoVivo ? `rascunho:${rascunhoVivo.conversationId}` : "composer"}
              ref={composerRef}
              conversationId={selectedConversation.id}
              agendamentoLigado={
                Boolean(selectedConversation.contacts?.id && selectedConversation.channel_session_id) && !supportReadonly
              }
              blockedReason={supportReadonly ? "Read-only follow-up" : blockedReason}
              janelaFechada={motivoDaJanela}
              disabled={selectedConversation.status === "closed"}
              // A CAIXA TRAVADA ATÉ ASSUMIR (#3012) — a opção é da ORGANIZAÇÃO e
              // chega pela mesma preferência que o menu (`interface_settings` em …
              aguardandoAssumir={composerBloqueadoAteAssumir({
                ligada: activeOrg?.interface_settings?.bloquearAteAssumir === true,
                donoDaConversa: selectedConversation.assigned_to_user_id,
                atendenteId: user.id,
                participanteAtivo: participaDoAtendimento,
              })}
              contactName={selectedConversation.contacts?.name ?? null}
              contactDisplayName={selectedConversation.contacts?.display_name}
              respondendo={respondendo}
              onCancelarResposta={() => setRespondendo(null)}
              currentContactId={selectedConversation.contact_id}
              // A barra de recursos lembra o recolhimento POR usuário (#3282);
              // o id vem do `AuthProvider` daqui, não de dentro do compositor.
              usuarioId={user.id}
              // #3732: a recusa do envio pode dizer que a conversa continua em
              // outra conversa do MESMO contato, no número de quem responde …
              onAbrirConversa={handleSelect}
              // O microfone some no canal que recusa a nota de voz que ele grava
              // (Instagram/Facebook): a pergunta é à capability, nunca ao provider.
              recusaNotaDeVoz={recusaNotaDeVoz(selectedConversation.channel_sessions?.provider)}
              // O aviso é DA conversa da URL: trocar de conversa dentro da inbox
              // não pode deixar um texto sugerido no campo de outra pessoa.
              rascunho={rascunhoVivo}
              initialDraft={
                rascunhoVivo?.leitura.estado === "sugerido" ? rascunhoVivo.leitura.texto : ""
              }
            />
          </>
        ) : selectionNotFound ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
            {t("Conversation not found or outside your access.")}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <ChatCircle size={36} weight="thin" className="text-text-subtle" aria-hidden />
            <p className="text-sm font-medium text-text-muted">{t("Select a conversation")}</p>
            <p className="text-xs text-text-muted">{t("Or navigate with J and K")}</p>
          </div>
        )}
      </div>

      <div className="hidden h-full min-h-0 min-w-0 xl:block">
        <CRMSidePanel
          conversation={selectedConversation}
          recolhido={painelRecolhido}
          onAlternarRecolhido={alternarPainelDoContato}
          modulosIniciais={modulosDaLateral}
        />
      </div>

      {/*
        AS DUAS DIVISÓRIAS (#2579) — só a partir do `md`, quando as colunas
        convivem; abaixo disso `efetivas` é `null` e nenhuma nasce.

        `absolute` de propósito: a alça não é um item da grade (não ocupa
        trilha), ela se apoia em cima da borda entre as duas — por isso a
        grade precisa do `relative`. A da lista anda pela ESQUERDA (o valor é
        a largura da lista); a da ficha pela DIREITA (o valor é a largura da
        ficha), o que evita medir a conversa para saber onde a terceira trilha
        começa.
      */}
      {efetivas && (
        <>
          <span
            role="separator"
            aria-orientation="vertical"
            aria-label={t("Adjust conversation list width")}
            title={t("Drag to adjust the width")}
            aria-valuenow={efetivas.lista}
            aria-valuemin={LIMITES_LISTA.min}
            aria-valuemax={LIMITES_LISTA.max}
            data-divisoria="lista"
            tabIndex={0}
            onPointerDown={(evento) => arrastar("lista", evento)}
            onDoubleClick={restaurarPadrao}
            onKeyDown={(evento) => teclarNaDivisoria("lista", evento)}
            className="group absolute inset-y-0 z-10 flex w-2 -translate-x-1/2 cursor-col-resize touch-none select-none items-stretch justify-center focus-visible:outline-hidden"
            style={{ left: `${efetivas.lista}px` }}
          >
            <span
              aria-hidden
              className="w-px bg-border transition-colors group-hover:bg-primary group-focus-visible:bg-primary"
            />
          </span>
          {faixa?.temFicha && !painelRecolhido && (
            <span
              role="separator"
              aria-orientation="vertical"
              aria-label={t("Adjust contact panel width")}
              title={t("Drag to adjust the width")}
              aria-valuenow={efetivas.ficha}
              aria-valuemin={LIMITES_FICHA.min}
              aria-valuemax={LIMITES_FICHA.max}
              data-divisoria="ficha"
              tabIndex={0}
              onPointerDown={(evento) => arrastar("ficha", evento)}
              onDoubleClick={restaurarPadrao}
              onKeyDown={(evento) => teclarNaDivisoria("ficha", evento)}
              className="group absolute inset-y-0 z-10 flex w-2 translate-x-1/2 cursor-col-resize touch-none select-none items-stretch justify-center focus-visible:outline-hidden"
              style={{ right: `${efetivas.ficha}px` }}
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
      <EncaminharDialog
        open={encaminhando !== null}
        onOpenChange={(aberto) => {
          if (!aberto) {
            setEncaminhando(null);
            // Diálogo fechado, intenção zerada: reabrir depois — outra mensagem
            // ou até a mesma — tem de poder encaminhar de novo, com chave nova.
            encaminhar.limparIntencao();
          }
        }}
        conversas={conversasDaLista}
        conversationIdAtual={selectedConversation?.id ?? null}
        enviando={encaminhar.isPending}
        onEscolher={(destino) => {
          if (!encaminhando) return;
          encaminhar.mutate(
            { id: encaminhando.id, conversationIdDestino: destino },
            { onSuccess: () => setEncaminhando(null) },
          );
        }}
      />
    </div>
    </OpenConversationProvider>
  );
}
