"use client";
import { useT } from "@/hooks/i18n/useT";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaretLeft, CaretRight, MagnifyingGlass } from "@/lib/ui/icons";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { PontoDaEtiqueta } from "@/components/tags/PontoDaEtiqueta";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import {
  type ModoDeEtiqueta,
  marcadoresEscolhidos,
} from "@/lib/inbox/marcador-da-conversa";
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useConversationTagVocabulary } from "@/hooks/inbox/useConversationTags";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import { useDepoisDeMontar } from "@/hooks/ui/useDepoisDeMontar";
import { roleAtLeast, type Role, type VisibilityMode } from "@/lib/auth/types";
import { SeletorDeAtendente } from "@/components/inbox/SeletorDeAtendente";
import type { Sector } from "@/hooks/team/useSectors";

export type InboxTab = "unassigned" | "mine" | "all" | "closed" | "archived" | "ai";

const INBOX_TABS: { value: InboxTab; label: string }[] = [
  { value: "ai", label: "Automatic" },
  { value: "unassigned", label: "Queue" },
  { value: "mine", label: "Mine" },
  { value: "all", label: "All" },
  { value: "closed", label: "Closed" },
  { value: "archived", label: "Archived" },
];

/**
 * Visões visíveis por papel + escopo (G4-02, acceptance 1). 'Todas' fica oculta
 * para `agent` quando visibility_mode ≠ 'all'; viewer/manager/admin sempre veem.
 * É apenas cosmético — a RLS (G4-01) é quem garante o escopo mesmo via ?filter=all.
 */
export function visibleInboxTabs(role: Role, mode: VisibilityMode | undefined): InboxTab[] {
  const hideAll = role === "agent" && mode !== "all" && mode !== "own_and_sector";
  return INBOX_TABS.filter((t) => !(t.value === "all" && hideAll)).map((t) => t.value);
}

export interface InboxFiltersValue {
  tab: InboxTab;
  search: string;
  onlyUnread: boolean;
  channel_session_id?: string;
  tag?: string | readonly string[];
  tagMode?: ModoDeEtiqueta;
  onlyGroups?: boolean;
  assigned_to?: string;
  sector_id?: string;
}

export function OpcaoDaFila({
  fila: queue,
  esperando: waiting,
}: {
  fila: Pick<Sector, "id" | "name" | "color">;
  esperando?: number;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {queue.color != null && (
        <span
          aria-hidden
          data-cor-da-fila={queue.id}
          className="inline-block size-2 shrink-0 rounded-full"
          style={{ backgroundColor: queue.color }}
        />
      )}
      <span className="truncate">{queue.name}</span>
      {typeof waiting === "number" && waiting > 0 && (
        <span className="tabular-nums text-text-subtle">{waiting}</span>
      )}
    </span>
  );
}

export function comAba(value: InboxFiltersValue, tab: InboxTab): InboxFiltersValue {
  return { ...value, tab, ...(tab === "mine" ? { assigned_to: undefined } : {}) };
}

type StateOfVocabularyOfTag = "carregando" | "vazio" | "com-itens";

interface Props {
  value: InboxFiltersValue;
  onChange: (next: InboxFiltersValue) => void;
  filas?: Pick<Sector, "id" | "name" | "color">[];
}

export function InboxFilters({ value, onChange, filas: queuesOfOrganization }: Props) {
  const t = useT();
  const [searchInput, setSearchInput] = useState(value.search);
  const tabsListRef = useRef<HTMLDivElement>(null);
  const [moreTabs, setMoreTabs] = useState({ left: false, right: false });
  const updateMoreTabs = useCallback(() => {
    const list = tabsListRef.current;
    if (!list) return;
    const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
    const next = { left: list.scrollLeft > 1, right: list.scrollLeft < maxScroll - 1 };
    setMoreTabs((previous) =>
      previous.left === next.left && previous.right === next.right ? previous : next,
    );
  }, []);
  useEffect(() => {
    const list = tabsListRef.current;
    if (!list) return;
    const centerSelectedTab = () => {
      const selected = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (selected) {
        const selectedCenter =
          selected.getBoundingClientRect().left - list.getBoundingClientRect().left +
          list.scrollLeft + selected.offsetWidth / 2;
        const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
        list.scrollLeft = Math.max(0, Math.min(maxScroll, selectedCenter - list.clientWidth / 2));
      }
      updateMoreTabs();
    };
    centerSelectedTab();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(centerSelectedTab);
    observer.observe(list);
    list.querySelectorAll<HTMLElement>('[role="tab"]').forEach((tab) => observer.observe(tab));
    return () => observer.disconnect();
  }, [value.tab, updateMoreTabs]);
  /**
   * O campo escuta o valor de FORA — e só ele.
   *
   * O estado do campo é próprio porque o debounce mora nele. O preço era não
   * saber quando o filtro morria por outro caminho: "Limpar filtros" zerava a
   * busca aplicada e deixava o termo escrito na tela, mostrando uma busca que
   * não valia mais — a mesma mentira de tela que esta entrega existe para matar.
   *
   * A ref guarda o que ESTE campo propagou. Valor de fora diferente dela = a
   * mudança veio de outro lugar, e o campo adota. Igual = foi o próprio campo, e
   * adotar atropelaria quem continuou digitando.
   *
   * ⚠️ O QUE O TESTE ALCANÇA, E O QUE NÃO. Tirar este efeito reprova o primeiro
   * caso de `tests/unit/limpar-filtros-limpa-o-campo.test.tsx` — medido. Já a
   * marca lá embaixo, no timer, NÃO é alcançada por teste determinístico: ela
   * defende a corrida entre o timer disparar e este efeito rodar, e nessa fresta
   * o teste nunca consegue digitar. Medido também: sabotá-la deixa os dois casos
   * verdes. Está escrito aqui em vez de fingir cobertura que não existe.
   */
  const propagated = useRef(value.search);
  useEffect(() => {
    if (value.search !== propagated.current) {
      propagated.current = value.search;
      setSearchInput(value.search);
    }
  }, [value.search]);
  const { data: channels } = useChannelSessions({ refetchInterval: 30_000 });
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.orgId ?? null;
  const { data: tagsOfConversation } = useConversationTagVocabulary(orgId);
  const { data: tagsOfContact } = useContactTagVocabulary(orgId);
  const tagVocabulary = useMemo(
    () =>
      tagsOfConversation == null && tagsOfContact == null
        ? undefined
        : [...new Set([...(tagsOfConversation ?? []), ...(tagsOfContact ?? [])])].sort((a, b) =>
            a.localeCompare(b),
          ),
    [tagsOfConversation, tagsOfContact],
  );
  const tags = useMemo(
    () => marcadoresEscolhidos(typeof value.tag === "string" ? [value.tag] : (value.tag ?? [])),
    [value.tag],
  );
  const afterOfMount = useDepoisDeMontar();
  const { data: counts } = useConversationCounts(activeOrg?.orgId ?? null, {
    assigned_to: value.assigned_to,
    unread: value.onlyUnread,
    tag: tags,
    tagMode: value.tagMode,
    channel_session_id: value.channel_session_id,
    sector_id: value.sector_id,
  });

  const queues = queuesOfOrganization ?? [];
  const queueOutsideOfList =
    value.sector_id != null && queues.length > 0 && !queues.some((f) => f.id === value.sector_id);
  const showSelectorOfQueue = queues.length > 0 || queueOutsideOfList;

  // Filtro por ATENDENTE: só para gerente ou acima (a lista de quem atende é da
  // gestão; o atendente comum continua vendo só o escopo dele, que a RLS impõe).
  const canFilterByAttendant = roleAtLeast(activeOrg?.role, "manager");
  const showSelectorOfAttendant = canFilterByAttendant && value.tab !== "mine";

  const tabs = activeOrg
    ? visibleInboxTabs(activeOrg.role, activeOrg.visibility_mode)
    : INBOX_TABS.map((t) => t.value);
  const moveTab = (direction: -1 | 1) => {
    const next = tabs[tabs.indexOf(value.tab) + direction];
    if (next) onChange(comAba(value, next));
  };
  const countFor: Partial<Record<InboxTab, number>> = {
    unassigned: counts?.fila ?? counts?.unassigned,
    ai: counts?.automatico,
    mine: counts?.mine,
    all: counts?.all,
    closed: counts?.closed,
    archived: counts?.archived,
  };
  const filterOutsideOfList =
    value.channel_session_id != null &&
    channels != null &&
    !channels.some((c) => c.id === value.channel_session_id);
  // Alternador só aparece com 2+ números — com um só não há o que alternar.
  const showChannelSwitch = (channels?.length ?? 0) >= 2 || filterOutsideOfList;
  /**
   * O SELETOR NÃO PODE SUMIR DEBAIXO DO MENU ABERTO — NEM COM O FILTRO
   * APLICADO (#1336).
   *
   * A condicional abaixo decide a EXISTÊNCIA do controle, e ela lia duas
   * queries em voo como um booleano só: "tenho vocabulário?". `undefined`
   * (ainda não sei) e `[]` (sei: esta organização não tem etiqueta) caíam no
   * mesmo lado, e os dois lados estavam errados:
   *
   *   - um render em que o vocabulário voltasse a indefinido DESMONTAVA o
   *     controle, e o menu recém-aberto fechava sozinho;
   *   - na PRIMEIRA renderização com filtro vindo da URL (`?tag=`, o deep-link
   *     do relatório Por etiqueta, `components/inbox/InboxLayout.tsx:311`) não
   *     havia vocabulário lembrado nenhum: o seletor não nascia, e a lista
   *     ficava num subconjunto — às vezes vazio — sem nada na tela para desfazer.
   *
   * Por isso o vocabulário passa a ter TRÊS estados, e é `estadoDoVocabulario`
   * quem decide a visibilidade do gatilho:
   *
   *   (a) `carregando` — org nula ou consultas em voo. O gatilho FICA e o menu
   *       diz que está carregando. Nascer desde o primeiro render é o que
   *       impede a piscada: o controle não aparece quando o dado chega, ele já
   *       estava lá.
   *   (b) `vazio` — sei que a organização não tem etiqueta. Sem filtro,
   *       continua sem seletor (nada de controle morto); COM filtro, o gatilho
   *       fica, porque é a única válvula para desfazer.
   *   (c) `com-itens` — o seletor de sempre.
   *
   * O último vocabulário NÃO-VAZIO conhecido continua segurando o controle
   * quando o de agora oscila — o quadro faz o mesmo por outro caminho, mantendo
   * o gatilho montado e só o desligando (`components/kanban/FilterBar.tsx`).
   * Com o menu ABERTO a condição também não pode virar falsa: destruir o
   * popover debaixo do dedo é o defeito original, e `menuDeEtiquetaAberto`
   * impede a desmontagem. Ele não força abertura nenhuma — só não destrói o que
   * já está aberto.
   *
   * Medido em `tests/unit/inbox-filtro-de-tag-tres-estados.test.tsx` e
   * `tests/unit/inbox-filtro-de-tag-nao-desmonta.test.tsx`.
   */
  const [lastVocabulary, setLastVocabulary] = useState<string[]>([]);
  if (tagVocabulary != null && tagVocabulary.length > 0 && tagVocabulary !== lastVocabulary) {
    setLastVocabulary(tagVocabulary);
  }
  const vocabularyOfSelector =
    tagVocabulary != null && tagVocabulary.length > 0 ? tagVocabulary : lastVocabulary;
  const stateOfVocabulary: StateOfVocabularyOfTag =
    vocabularyOfSelector.length > 0 ? "com-itens" : tagVocabulary != null ? "vazio" : "carregando";
  const tagsOutsideOfVocabulary = tags.filter((tag) => !vocabularyOfSelector.includes(tag));
  const [menuOfTagOpen, setMenuOfTagOpen] = useState(false);
  const showSelectorOfTag =
    stateOfVocabulary !== "vazio" || tags.length > 0 || menuOfTagOpen;
  const optionsOfSelector = [
    ...vocabularyOfSelector,
    ...tagsOutsideOfVocabulary,
  ];
  const [searchOfTag, setSearchOfTag] = useState("");
  const termOfTag = termoSemAcento(searchOfTag.trim());
  const optionsVisibleItems = termOfTag
    ? optionsOfSelector.filter((tag) => termoSemAcento(tag).includes(termOfTag))
    : optionsOfSelector;
  const togglesTag = (tag: string) => {
    const chosen = tags.includes(tag);
    const nextItems = chosen ? tags.filter((t) => t !== tag) : [...tags, tag];
    onChange({
      ...value,
      tag: nextItems.length === 0 ? undefined : nextItems,
      tagMode: nextItems.length > 1 ? value.tagMode : undefined,
    });
  };

  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    valueRef.current = value;
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const t = setTimeout(() => {
      const currentLocal = valueRef.current;
      if (searchInput !== currentLocal.search) {
        propagated.current = searchInput;
        onChangeRef.current({ ...currentLocal, search: searchInput });
      }
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  return (
    <div className="border-b border-border bg-background">
      <div className="space-y-2 px-3 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <MagnifyingGlass
              size={15}
              weight="regular"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle"
              aria-hidden
            />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t("Search by name, phone, or last message…")}
              className="h-9 rounded-full border-transparent bg-surface-elevated pl-9 shadow-none focus-visible:border-border focus-visible:bg-background"
              aria-label={t("Search conversations")}
            />
          </div>
          <button
            type="button"
            aria-pressed={value.onlyUnread}
            onClick={() => onChange({ ...value, onlyUnread: !value.onlyUnread })}
            className={cn(
              "h-9 shrink-0 rounded-full border px-3 text-xs font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.onlyUnread
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
            )}
          >
            {t("Unread")}
          </button>
          <button
            type="button"
            aria-pressed={value.onlyGroups ?? false}
            onClick={() => onChange({ ...value, onlyGroups: !value.onlyGroups })}
            className={cn(
              "h-9 shrink-0 rounded-full border px-3 text-xs font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.onlyGroups
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
            )}
          >
            {t("Groups")}
          </button>
        </div>

        {(showChannelSwitch || showSelectorOfTag || showSelectorOfAttendant) && (
          <div className="flex gap-2">
            {showChannelSwitch && (
              <Select
                value={value.channel_session_id ?? "all"}
                onValueChange={(v) =>
                  onChange({ ...value, channel_session_id: v === "all" ? undefined : v })
                }
              >
                <SelectTrigger
                  className={cn(
                    "h-8 min-w-0 flex-1 rounded-full border-transparent bg-surface-elevated px-3 text-xs shadow-none",
                    value.channel_session_id != null && "border-accent bg-accent-soft text-accent",
                  )}
                  aria-label={t("Filter by WhatsApp number")}
                >
                  <SelectValue placeholder={t("All numbers")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("All numbers")}</SelectItem>
                  {filterOutsideOfList && value.channel_session_id != null && (
                    <SelectItem value={value.channel_session_id}>{t("Number removed")}</SelectItem>
                  )}
                  {channels?.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {channelLabel(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {showSelectorOfTag && (
              <DropdownMenu
                onOpenChange={(open) => {
                  setMenuOfTagOpen(open);
                  if (!open) setSearchOfTag("");
                }}
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      "h-8 min-w-0 flex-1 truncate rounded-full border border-transparent bg-surface-elevated px-3 text-left text-xs shadow-none",
                      "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                      tags.length > 0 && "border-accent bg-accent-soft text-accent",
                    )}
                    aria-label={t("Filter by tag")}
                  >
                    {tags.length > 0 ? (
                      <span className="inline-flex items-center gap-1">
                        <ChipDeEtiqueta tag={tags[0]!} className="h-5 px-1.5 text-[11px]" />
                        {tags.length > 1 && (
                          <span className="tabular-nums text-[11px]">+{tags.length - 1}</span>
                        )}
                      </span>
                    ) : (
                      t("All tags")
                    )}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuLabel>{t("All tags")}</DropdownMenuLabel>
                  {stateOfVocabulary === "carregando" && (
                    <p role="status" className="px-2 pb-1 text-xs text-text-subtle">
                      {t("Loading tags…")}
                    </p>
                  )}
                  {optionsOfSelector.length > 0 && (
                    <div className="px-2 pb-1">
                      <Input
                        value={searchOfTag}
                        onChange={(e) => setSearchOfTag(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key.length === 1) e.stopPropagation();
                        }}
                        placeholder={t("Search tags")}
                        aria-label={t("Search tags")}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs shadow-none focus-visible:border-border"
                      />
                    </div>
                  )}
                  <DropdownMenuItem
                    onClick={() => onChange({ ...value, tag: undefined, tagMode: undefined })}
                  >
                    {t("All tags")}
                  </DropdownMenuItem>
                  {tags.length > 1 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuRadioGroup
                        value={value.tagMode === "ou" ? "ou" : "e"}
                        onValueChange={(modeLocal) =>
                          onChange({ ...value, tagMode: modeLocal === "ou" ? "ou" : undefined })
                        }
                      >
                        <DropdownMenuRadioItem value="e">{t("All (AND)")}</DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="ou">
                          {t("Any (OR)")}
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  {optionsVisibleItems.map((tag) => (
                    <DropdownMenuCheckboxItem
                      key={tag}
                      checked={tags.includes(tag)}
                      onCheckedChange={() => togglesTag(tag)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      <span className="inline-flex items-center gap-2">
                        <PontoDaEtiqueta tag={tag} />
                        {tag}
                      </span>
                    </DropdownMenuCheckboxItem>
                  ))}
                  {termOfTag !== "" && optionsVisibleItems.length === 0 && (
                    <p className="px-2 py-1.5 text-xs text-text-subtle">
                      {t("No tag matches this text")}
                    </p>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {showSelectorOfAttendant && (
              <SeletorDeAtendente
                value={value.assigned_to}
                onChange={(attendant) => onChange({ ...value, assigned_to: attendant })}
              />
            )}
          </div>
        )}

        {showSelectorOfQueue && (
          <div className="flex gap-2">
            <Select
              value={value.sector_id ?? "todas"}
              onValueChange={(v) =>
                onChange({ ...value, sector_id: v === "todas" ? undefined : v })
              }
            >
              <SelectTrigger
                data-testid="filtro-de-fila"
                className={cn(
                  "h-8 min-w-0 flex-1 rounded-full border-transparent bg-surface-elevated px-3 text-xs shadow-none",
                  value.sector_id != null && "border-accent bg-accent-soft text-accent",
                )}
                aria-label={t("Filter by queue")}
              >
                <SelectValue placeholder={t("All queues")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">{t("All queues")}</SelectItem>
                {queueOutsideOfList && value.sector_id != null && (
                  <SelectItem value={value.sector_id}>{t("Queue removed")}</SelectItem>
                )}
                {queues.map((queueLocal) => (
                  <SelectItem key={queueLocal.id} value={queueLocal.id}>
                    <OpcaoDaFila fila={queueLocal} esperando={counts?.por_fila?.[queueLocal.id]} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* As setas aparecem só quando há abas fora da área visível; a faixa e o
          sublinhado continuam com a altura compacta do Inbox.

          `flex-wrap` + `gap-x-1` (#2745) — A FAIXA QUEBRA EM VEZ DE ESCONDER.
          Medido em browser real, com o CSS do produto compilado e a fonte
          verdadeira (`tests/sonda-abas-inbox-1280.test.tsx`), as seis abas
          somam 358px de rótulo+contagem e 378px com o gap de 4px; a coluna da
          lista vale de 240 (mínimo do arraste, `LIMITES_LISTA`) a 520px, e o
          padrão da faixa `xl` — a janela de 1280px da issue — é 272px. Sem
          quebra, o `overflow-x-auto` rolava 191px na coluna de 272 e 13px na
          de 450: "Fechadas" cortada e "Arquivadas" escondida atrás da seta,
          que era exatamente o corte medido. Agora, na mesma medição: 2 linhas
          (68px) em 272, 1 linha (30px) em 450, e as seis dentro da coluna em
          toda a faixa — rolagem zero.

          `shrink-0` + `whitespace-nowrap` seguem valendo: rótulo não encolhe
          nem parte no meio. O `gap-x-1` só aperta onde não há folga (com
          `justify-between` a sobra continua distribuída, então a faixa larga
          não muda de figura) — e é o que leva 272px de 3 linhas para 2. A
          seta de rolagem fica sendo o que sempre foi: reserva para o caso em
          que UMA aba sozinha não cabe (zoom alto, coluna arrastada no mínimo).

          Só o LAYOUT mudou: `value.tab`, `onChange`, `visibleInboxTabs` e
          `countFor` estão byte a byte como estavam — a aba continua o mesmo
          filtro com o mesmo rótulo, e "Automático" continua "Automático". */}
      <Tabs
        value={value.tab}
        onValueChange={(v) => onChange(comAba(value, v as InboxTab))}
        className="px-3"
      >
        <div className="flex items-center gap-1">
          {moreTabs.left ? (
            <button
              type="button"
              onClick={() => moveTab(-1)}
              aria-label={t("Previous tab")}
              className="flex w-4 shrink-0 items-center justify-center text-text-muted hover:text-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CaretLeft size={13} aria-hidden />
            </button>
          ) : (
            <span className="w-4 shrink-0" aria-hidden />
          )}
          <TabsList
            ref={tabsListRef}
            onScroll={updateMoreTabs}
            className="h-auto min-w-0 flex-1 flex-wrap justify-between gap-x-1 gap-y-2 rounded-none bg-transparent p-0 [scrollbar-width:none]"
          >
            {tabs.map((tab) => {
              const meta = INBOX_TABS.find((t) => t.value === tab)!;
              const count = countFor[tab];
              return (
                <TabsTrigger
                  key={tab}
                  value={tab}
                  className="shrink-0 gap-1 rounded-none border-b-2 border-transparent px-0 pb-2 pt-1 text-xs font-medium text-text-muted data-[state=active]:border-accent data-[state=active]:bg-transparent data-[state=active]:text-text data-[state=active]:shadow-none"
                >
                  {t(meta.label)}
                  {afterOfMount && typeof count === "number" && count > 0 && (
                    <span className="text-[11px] tabular-nums text-text-subtle">{count}</span>
                  )}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {moreTabs.right ? (
            <button
              type="button"
              onClick={() => moveTab(1)}
              aria-label={t("Next tab")}
              className="flex w-4 shrink-0 items-center justify-center text-text-muted hover:text-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CaretRight size={13} aria-hidden />
            </button>
          ) : (
            <span className="w-4 shrink-0" aria-hidden />
          )}
        </div>
      </Tabs>
    </div>
  );
}
