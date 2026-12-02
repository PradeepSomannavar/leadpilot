"use client";

import { BotaoMarcarSemInteresse } from "@/components/contacts/BotaoMarcarSemInteresse";
import { CartaoDaCarteira } from "@/components/contacts/CartaoDaCarteira";
import { RoteirosDoContato } from "@/components/contacts/RoteirosDoContato";
import { AcervoSearch } from "./AcervoSearch";
import { LeadEnrichment } from "./LeadEnrichment";
import { AnuncioDoContato, type AnuncioDeOrigem, type AnuncioMaisRecente } from "./AnuncioDoContato";
import { UltimasComprasDoContato } from "@/components/contacts/UltimasCompras";
import type { ProspectEnrichment } from "@/lib/prospecting/schema";
import type { PersonalizacaoProspeccao } from "@/lib/prospecting/personalizar";
import type { SituacaoDaRecusaDeOfertas } from "@/lib/lgpd/sem-interesse";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { roleAtLeast } from "@/lib/auth/types";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import Link from "next/link";
import { useT } from "@/hooks/i18n/useT";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { format } from "date-fns";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Input } from "@/components/ui/input";
import { Tag, Receipt, Users, ArrowRight, CaretDoubleLeft, CaretDoubleRight, CalendarCheck } from "@/lib/ui/icons";
import { apiClient } from "@/lib/api/client";
import { toast } from "sonner";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { activityLabel, actorLabel, actorShape } from "@/lib/leads/activity-vocabulary";
import { soChavesAlteradas } from "@/lib/leads/custom-fields-so-diff";
import { rotuloDaRecorrencia } from "@/lib/leads/valor-recorrente";
import { lerCampoDeMoeda, valorDoCampoDeMoeda } from "@/lib/leads/campo-de-moeda";
import { MOEDA_PADRAO, formatValorDoNegocio, simboloDaMoeda } from "@/lib/money";
import { ConversationTagsEditor } from "./ConversationTagsEditor";
import { ContactTagsEditor } from "./ContactTagsEditor";
import { TarefasDaDemanda } from "./TarefasDaDemanda";
import { NovaTarefaDaConversa } from "./NovaTarefaDaConversa";
import { FollowupDoContato } from "./FollowupDoContato";
import { DialogoDosModulos } from "./DialogoDosModulos";
import {
  modulosPadrao,
  type IdModuloDaLateral,
  type ModuloDaLateral,
} from "@/lib/inbox/modulos-da-lateral";
import { useDefaultPipeline } from "@/hooks/pipelines/useDefaultPipeline";
import { LoseLeadDialog } from "@/components/kanban/LoseLeadDialog";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";
import { MoveToOtherPipelineDialog } from "@/components/kanban/MoveToOtherPipelineDialog";
import { CustomFieldsEditor, type CustomFieldDef } from "@/components/contacts/CustomFieldsEditor";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";
import { useBulkAction } from "@/hooks/kanban/useBulkAction";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { PROXIMO_PASSO_DA_MENSAGEM_NOVA } from "@/lib/atendimento/proximo-passo-padrao";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { AtalhosDoNegocio } from "@/components/kanban/AtalhosDoCard";
import type { AtalhoDoCard } from "@/lib/leads/atalhos-do-card";

interface Props {
  conversation: ConversationWithContact | null;
  recolhido?: boolean;
  onAlternarRecolhido?: () => void;
  modulosIniciais?: ModuloDaLateral[];
}

interface LeadRow {
  id: string;
  title: string;
  status: string;
  value_cents: number | null;
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
  recurring_months?: number | null;
  currency: string | null;
  updated_at: string;
  pipeline_id: string;
  custom_fields: Record<string, unknown> | null;
  field_defs: CustomFieldDef[];
  funil_nome: string | null;
  etapa_nome: string | null;
  tags?: string[] | null;
  stage_id?: string;
  etapas_do_funil?: Array<{ id: string; name: string; is_won: boolean; is_lost: boolean }>;
  motivos_de_perda?: string[];
  atalhos?: AtalhoDoCard[];
}

interface OrderRow {
  id: string;
  external_id: string | null;
  status: string | null;
  total_cents: number | null;
  currency: string | null;
  created_at: string;
}

interface ActivityRow {
  id: string;
  type: string;
  source_module: string;
  performed_at: string;
  payload: Record<string, unknown> | null;
  reason: string | null;
  actor_kind: string | null;
  performed_by_name?: string | null;
}

interface RequestRow {
  id: string;
  revision: number;
  aberta_em: string;
  origem: string;
  estado: string;
  proximo_passo: string | null;
  proximo_passo_em: string | null;
  prazo_em: string | null;
}

interface OutcomeDraft {
  conversationId: string;
  contactId: string;
  demandaId: string;
  revision: number;
  desfecho: string;
  salvando: boolean;
}

function CloseRequest({ draft, onAbrir: onOpen, onAlterar: onChangeLocal, onFechar: onClose, onPronto: onReady }: {
  draft: OutcomeDraft | null;
  onAbrir: () => void;
  onAlterar: (patch: Partial<Pick<OutcomeDraft, "desfecho" | "salvando">>) => void;
  onFechar: () => void;
  onPronto: () => void;
}) {
  const t = useT();
  if (!draft) return <Button size="sm" variant="ghost" onClick={onOpen}>{t("Close case")}</Button>;
  return <form className="mt-2 space-y-2" onSubmit={async (event) => {
    event.preventDefault(); onChangeLocal({ salvando: true });
    try {
      await apiClient.patch(`/api/v1/demandas/${draft.demandaId}`, { action: "encerrar", desfecho: draft.desfecho, expected_revision: draft.revision });
      toast.success(t("Outcome recorded.")); onClose(); onReady();
    } catch { toast.error(t("We couldn't close it. Cancel this edit and open it again to review the outcome.")); onReady(); }
    finally { onChangeLocal({ salvando: false }); }
  }}>
    <label className="block">{t("Outcome")}
      <select aria-label={t("Case outcome")} className="mt-1 w-full rounded-md border bg-background p-2" value={draft.desfecho} onChange={(e) => onChangeLocal({ desfecho: e.target.value })}>
        <option value="resolvida">{t("Resolved")}</option><option value="convertida">{t("Converted")}</option>
        <option value="nao_procede">{t("Not applicable")}</option><option value="encerrada_pelo_cliente">{t("Closed by client")}</option>
        <option value="perdida">{t("Lost")}</option><option value="expirada_sem_resposta">{t("Expired without response")}</option>
      </select>
    </label>
    <p>{t("Records the outcome of this case. Conversations in the other channels remain available.")}</p>
    <Button size="sm" disabled={draft.salvando} type="submit">{t("Confirm outcome")}</Button>
    <Button size="sm" variant="ghost" type="button" disabled={draft.salvando} onClick={onClose}>{t("Cancel")}</Button>
  </form>;
}

const OUTCOME_READABLE: Record<string, string> = {
  resolvida: "Resolved", convertida: "Converted", nao_procede: "Not applicable",
  encerrada_pelo_cliente: "Closed by client", perdida: "Lost", expirada_sem_resposta: "Expired without response",
};

const STATE_READABLE: Record<string, string> = {
  aberta: "Open",
  em_atendimento: "In progress",
  aguardando_cliente: "Waiting for the client",
};

function hoursSince(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000));
}

function MarkNextStep({ demandaId: requestId, onPronto: onReadyLocal }: { demandaId: string; onPronto: () => void }) {
  const t = useT();
  const [openLocal, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const step = text.trim();
    if (step.length < 3) return;
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/demandas/${requestId}`, { proximo_passo: step });
      setOpen(false);
      setText("");
      onReadyLocal();
    } catch {
      toast.error(t("Couldn't save the next step. Try again."));
    } finally {
      setSaving(false);
    }
  }

  if (!openLocal) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="mt-1.5 h-11 text-xs lg:h-7"
        data-testid="marcar-proximo-passo"
        onClick={() => setOpen(true)}
      >
        {t("Set next step")}
      </Button>
    );
  }

  return (
    <div className="mt-1.5 space-y-1.5">
      <input
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") setOpen(false);
        }}
        maxLength={500}
        placeholder={t("What happens next?")}
        aria-label={t("Next step for this case")}
        data-testid="campo-proximo-passo"
        className="w-full rounded-md border border-input bg-background px-2 py-1 text-base focus:outline-hidden focus:ring-1 focus:ring-ring md:text-xs"
      />
      <div className="flex gap-1.5">
        <Button
          size="sm"
          className="h-11 text-xs lg:h-7"
          disabled={saving || text.trim().length < 3}
          data-testid="salvar-proximo-passo"
          onClick={() => void save()}
        >
          {saving ? t("Saving…") : t("Save")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-11 text-xs lg:h-7"
          onClick={() => setOpen(false)}
        >
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

function formatMoney(cents: number | null, currency: string | null): string {
  if (cents == null) return "—";
  const cur = currency ?? "BRL";
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: cur }).format(
      cents / 100,
    );
  } catch {
    return `${(cents / 100).toFixed(2)} ${cur}`;
  }
}

function shortDate(iso: string, locale: Locale): string {
  return format(new Date(iso), "dd/MM/yy HH:mm", { locale: locale });
}

function WithoutList({
  vazio: empty,
  erro: errorLocal,
  onTentarDeNovo: onRetryOfNew,
}: {
  vazio: string;
  erro: boolean;
  onTentarDeNovo: () => void;
}) {
  const t = useT();
  if (!errorLocal) return <p className="mt-2 text-xs text-muted-foreground">{t(empty)}</p>;
  return (
    <div className="mt-2 space-y-1">
      <p className="text-xs text-error-fg">{t("Couldn't read this data.")}</p>
      <Button size="sm" variant="outline" onClick={onRetryOfNew}>
        {t("Try again")}
      </Button>
    </div>
  );
}

const STATUS_OF_LEAD: Record<string, string> = { open: "Open", won: "Won", lost: "Lost" };

function whereThisOLead(l: LeadRow): string {
  return [l.funil_nome, l.etapa_nome].filter(Boolean).join(" · ");
}

const CLASSES_OF_WHERE_THIS = "line-clamp-2 text-muted-foreground";

function TagsOfDeal({ tags }: { tags: string[] | null | undefined }) {
  const t = useT();
  if (!tags || tags.length === 0) return null;
  return (
    <div data-testid="inbox-lead-tags" className="flex flex-wrap items-center gap-1 pt-0.5">
      <span className="text-[10px] text-muted-foreground">{t("Deal tags")}:</span>
      {tags.map((tag) => (
        <ChipDeEtiqueta key={tag} tag={tag} className="h-4 px-1.5 text-[10px]" />
      ))}
    </div>
  );
}

function InboxLeadEditor({
  leads,
  selecionadoId: selectedId,
  onSelecionar: onSelect,
  onSalvo: onSaved,
  podeLevarParaOutroFunil: canMoveToOtherPipeline,
  podeEditarValor: canEditValue,
  moedaDaOrg: currencyOfOrg,
  onTrocouDeNegocio: onSwitchedOfDeal,
}: {
  leads: LeadRow[];
  selecionadoId: string | null;
  onSelecionar: (id: string) => void;
  onSalvo: () => void;
  podeLevarParaOutroFunil: boolean;
  podeEditarValor: boolean;
  moedaDaOrg: string;
  onTrocouDeNegocio: () => void;
}) {
  const t = useT();
  const active = leads.find((l) => l.id === selectedId) ?? leads[0]!;
  const status = (l: LeadRow) => t(STATUS_OF_LEAD[l.status] ?? l.status);
  const recurringOfDeal = (l: LeadRow) =>
    rotuloDaRecorrencia(l.recurring_value_cents, l.recurring_period, l.currency ?? "BRL", {
      sufixo: t("/month"),
    });

  return (
    <div className="mt-2 space-y-2">
      {leads.length > 1 && (
        <ul className="space-y-1">
          {leads.map((l) => {
            const marked = l.id === active.id;
            return (
              <li key={l.id}>
                <button
                  type="button"
                  data-testid={`inbox-lead-${l.id}`}
                  aria-pressed={marked}
                  onClick={() => onSelect(l.id)}
                  className={cn(
                    "w-full rounded-md border p-2 text-left text-xs",
                    marked ? "border-accent bg-accent/10" : "border-border",
                  )}
                >
                  <div className="truncate font-medium">{l.title}</div>
                  <div className={CLASSES_OF_WHERE_THIS} title={whereThisOLead(l)}>
                    {whereThisOLead(l)}
                  </div>
                  <div className="text-muted-foreground">
                    {status(l)} · {formatMoney(l.value_cents, l.currency)}
                    {recurringOfDeal(l) && (
                      <span className="ml-1" data-testid={`inbox-lead-recorrente-${l.id}`}>
                        + {recurringOfDeal(l)}
                      </span>
                    )}
                  </div>
                  <TagsOfDeal tags={l.tags} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {leads.length === 1 && (
        <div data-testid="inbox-lead-unico" className="text-xs text-muted-foreground">
          <p>{active.title} · {status(active)}</p>
          <p data-testid="inbox-lead-unico-valor">
            {formatMoney(active.value_cents, active.currency)}
            {recurringOfDeal(active) && <> + {recurringOfDeal(active)}</>}
          </p>
          <p className={CLASSES_OF_WHERE_THIS} title={whereThisOLead(active)}>
            {whereThisOLead(active)}
          </p>
          <TagsOfDeal tags={active.tags} />
        </div>
      )}
      <StageOfDeal key={`etapa-${active.id}`} lead={active} onMovido={onSaved} />
      <ValueOfDeal
        key={`valor-${active.id}`}
        lead={active}
        moeda={active.currency ?? currencyOfOrg}
        podeEditar={canEditValue}
        onSalvo={onSaved}
      />
      <Button asChild size="sm" variant="outline" className="h-11 w-full text-xs lg:h-7">
        <Link
          href={`/app/pipelines/${active.pipeline_id}?lead=${active.id}`}
          data-testid="inbox-abrir-no-funil"
        >
          <ArrowRight size={12} className="mr-1" weight="regular" aria-hidden />
          {t("Open in pipeline")}
        </Link>
      </Button>
      <MoveToOtherPipeline
        key={`levar-${active.id}`}
        lead={active}
        podeLevar={canMoveToOtherPipeline}
        onTrocouDeNegocio={onSwitchedOfDeal}
      />
      <FieldsOfPipeline
        key={active.id}
        leadId={active.id}
        pipelineId={active.pipeline_id}
        fieldDefs={active.field_defs ?? []}
        valores={active.custom_fields ?? {}}
        onSalvo={onSaved}
      />
    </div>
  );
}

function ValueOfDeal({
  lead,
  moeda: currencyLocal,
  podeEditar: canEdit,
  onSalvo: onSavedLocal,
}: {
  lead: LeadRow;
  moeda: string;
  podeEditar: boolean;
  onSalvo: () => void;
}) {
  const t = useT();
  const edit = useEditLead(lead.pipeline_id);
  const [textLocal, setTextLocal] = useState(() =>
    lead.value_cents == null ? "" : valorDoCampoDeMoeda(lead.value_cents / 100, currencyLocal),
  );
  const [errorLocal2, setError] = useState<string | null>(null);
  const understood = textLocal.trim() === "" ? null : lerCampoDeMoeda(textLocal, currencyLocal);

  async function saveLocal() {
    if (textLocal.trim() === "") {
      setError(t("Enter the value."));
      return;
    }
    const cents = lerCampoDeMoeda(textLocal, currencyLocal);
    if (cents === null) {
      setError(t("Invalid value"));
      return;
    }
    setError(null);
    try {
      await edit.mutateAsync({ leadId: lead.id, patch: { value_cents: cents } });
      setTextLocal(valorDoCampoDeMoeda(cents / 100, currencyLocal));
      toast.success(t("Value updated."));
      onSavedLocal();
    } catch {
      // o hook já mostrou o erro
    }
  }

  if (!canEdit) {
    return (
      <div className="space-y-0.5" data-testid="inbox-valor-do-negocio">
        <span className="block text-xs font-medium text-text">{t("Deal value")}</span>
        <p className="text-xs text-muted-foreground" data-testid="inbox-valor-somente-leitura">
          {formatMoney(lead.value_cents, lead.currency)}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1" data-testid="inbox-valor-do-negocio">
      <label className="block text-xs font-medium text-text" htmlFor={`valor-${lead.id}`}>
        {t("Deal value")} ({simboloDaMoeda(currencyLocal)})
      </label>
      <div className="flex items-center gap-1">
        <Input
          id={`valor-${lead.id}`}
          data-testid="inbox-valor-input"
          className="h-8 text-xs"
          inputMode="decimal"
          placeholder="0,00"
          value={textLocal}
          aria-invalid={errorLocal2 ? true : undefined}
          onChange={(e) => {
            setTextLocal(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void saveLocal();
            }
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 shrink-0 text-xs"
          data-testid="inbox-valor-salvar"
          disabled={edit.isPending}
          onClick={() => void saveLocal()}
        >
          {t("Save")}
        </Button>
      </div>
      {understood !== null && (
        <p className="text-[10px] text-muted-foreground">= {formatValorDoNegocio(understood, currencyLocal)}</p>
      )}
      {errorLocal2 && <p className="text-[10px] text-error-fg">{errorLocal2}</p>}
    </div>
  );
}

function StageOfDeal({ lead, onMovido: onMoved }: { lead: LeadRow; onMovido: () => void }) {
  const t = useT();
  const move = useBulkAction(lead.pipeline_id);
  const [losing, setLosing] = useState(false);
  const stagesLocal = lead.etapas_do_funil ?? [];
  if (!lead.stage_id || stagesLocal.length === 0) return null;

  async function choose(stageId: string) {
    if (stageId === lead.stage_id) return;
    if (stagesLocal.find((e) => e.id === stageId)?.is_lost) {
      setLosing(true);
      return;
    }
    try {
      await move.mutateAsync({ action: "move", lead_ids: [lead.id], params: { stage_id: stageId } });
      toast.success(t("Stage updated."));
      onMoved();
    } catch {
      // o hook já mostrou o erro
    }
  }

  return (
    <div className="space-y-1" data-testid="inbox-etapa-do-negocio">
      <label className="block text-xs font-medium text-text" htmlFor={`etapa-${lead.id}`}>
        {t("Pipeline stage")}
      </label>
      <Select value={lead.stage_id} onValueChange={(v) => void choose(v)} disabled={move.isPending}>
        <SelectTrigger id={`etapa-${lead.id}`} className="h-8 w-full text-xs" data-testid="inbox-etapa-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {stagesLocal.map((e) => (
            <SelectItem key={e.id} value={e.id} className="text-xs">
              {e.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <LoseLeadDialog
        open={losing}
        onOpenChange={setLosing}
        leadId={lead.id}
        leadLabel={lead.title}
        pipelineId={lead.pipeline_id}
        onPerdido={onMoved}
        motivos={lead.motivos_de_perda}
      />
    </div>
  );
}

function MoveToOtherPipeline({
  lead,
  podeLevar: canMove,
  onTrocouDeNegocio: onSwitchedOfDealLocal,
}: {
  lead: LeadRow;
  podeLevar: boolean;
  onTrocouDeNegocio: () => void;
}) {
  const t = useT();
  const [openLocal2, setOpenLocal] = useState(false);
  if (!canMove) return null;

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-11 w-full text-xs lg:h-7"
        data-testid="inbox-levar-para-outro-funil"
        onClick={() => setOpenLocal(true)}
      >
        {t("Move to another pipeline")}
      </Button>
      <MoveToOtherPipelineDialog
        open={openLocal2}
        onOpenChange={(next) => {
          setOpenLocal(next);
          if (!next) onSwitchedOfDealLocal();
        }}
        leadId={lead.id}
        pipelineId={lead.pipeline_id}
      />
    </>
  );
}

function FieldsOfPipeline({
  leadId,
  pipelineId,
  fieldDefs,
  valores: values,
  onSalvo: onSavedLocal2,
}: {
  leadId: string;
  pipelineId: string;
  fieldDefs: CustomFieldDef[];
  valores: Record<string, unknown>;
  onSalvo: () => void;
}) {
  const t = useT();
  const edit = useEditLead(pipelineId);
  const [customFields, setCustomFields] = useState(values);
  const [fieldsLoaded, setFieldsLoaded] = useState(values);

  if (fieldDefs.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("This pipeline has no extra fields.")}</p>;
  }

  async function saveLocal2() {
    const payload = soChavesAlteradas(fieldsLoaded, customFields);
    try {
      await edit.mutateAsync({ leadId, patch: { custom_fields: payload } });
      setFieldsLoaded({ ...customFields });
      toast.success(t("Fields updated"));
      onSavedLocal2();
    } catch {
      // toast already shown
    }
  }

  return (
    <div className="space-y-3">
      <CustomFieldsEditor
        fields={fieldDefs}
        value={customFields}
        onChange={setCustomFields}
        mode="lead"
        leadId={leadId}
        className="gap-3 md:grid-cols-1"
      />
      <Button
        size="sm"
        className="h-11 w-full text-xs lg:h-7"
        disabled={edit.isPending}
        onClick={() => void saveLocal2()}
      >
        {edit.isPending ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}

function ButtonOfCollapseOfPanel({
  recolhido: collapsed,
  onAlternar: onToggle,
}: {
  recolhido: boolean;
  onAlternar: () => void;
}) {
  const t = useT();
  const labelLocal = collapsed ? t("Expand contact panel") : t("Collapse contact panel");
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        "flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground",
        collapsed && "justify-center",
      )}
      aria-label={labelLocal}
      aria-expanded={!collapsed}
      title={labelLocal}
      data-testid="inbox-recolher-painel"
    >
      {collapsed ? (
        <CaretDoubleRight size={14} aria-hidden />
      ) : (
        <CaretDoubleLeft size={14} aria-hidden />
      )}
      {!collapsed && <span>{t("Collapse")}</span>}
    </button>
  );
}

export function CRMSidePanel({
  conversation,
  recolhido: collapsedLocal = false,
  onAlternarRecolhido: onToggleCollapsed,
  modulosIniciais: modulesInitials,
}: Props) {
  const { user, activeOrg } = useAuth();
  const readonly = user.support?.access_mode === "support_readonly";
  const canCreateTask = (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "agent");
  const canMoveToOtherPipelineLocal = (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "agent");
  const canEditValueLocal = (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "agent");
  const canSeePortfolio = (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "agent");
  const canOpenArchive = (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "manager");
  const canMarkWithoutInterest = (user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "agent");
  const localeOfData = useLocaleDeData();
  const t = useT();
  const contact = conversation?.contacts ?? null;
  const contactId = contact?.id ?? null;
  const [outcomeDraft, setOutcomeDraft] = useState<OutcomeDraft | null>(null);
  useEffect(() => {
    if (conversation && outcomeDraft && (conversation.id !== outcomeDraft.conversationId || contactId !== outcomeDraft.contactId)) setOutcomeDraft(null);
  }, [conversation, contactId, outcomeDraft]);


  const [enrichment, setEnrichment] = useState<(ProspectEnrichment & { collected_at: string }) | null>(null);
  const [enrichmentError, setEnrichmentError] = useState(false);
  const [customization, setCustomization] =
    useState<PersonalizacaoProspeccao | null>(null);
  const [leads, setLeads] = useState<LeadRow[] | null>(null);
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [activities, setActivities] = useState<ActivityRow[] | null>(null);
  const [requests, setRequests] = useState<RequestRow[] | null>(null);
  const [facts, setFacts] = useState<Array<{ id: string; headline: string; body: string }>>([]);
  const [history, setHistory] = useState<Array<{ id: string; desfecho: string; fechada_em: string }>>([]);
  const [ads, setAds] = useState<{ origem: AnuncioDeOrigem | null; recente: AnuncioMaisRecente | null }>({ origem: null, recente: null });
  const [rejectionOfOffers, setRejectionOfOffers] = useState<SituacaoDaRecusaDeOfertas | undefined>(undefined);
  const [summaryContactId, setSummaryContactId] = useState<string | null>(null);
  const [errorLocal3, setErrorLocal] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const idsOfDealSeenItems = useRef<Set<string>>(new Set());
  const searchNewDeal = useRef(false);

  const [modules, setModules] = useState<ModuloDaLateral[]>(() => modulesInitials ?? modulosPadrao());

  const [tagEditorOpen, setTagEditorOpen] = useState(false);
  const [leadDialogOpen, setLeadDialogOpen] = useState(false);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [leadActiveId, setLeadActiveId] = useState<string | null>(null);
  const defaultPipeline = useDefaultPipeline(leadDialogOpen);

  useEffect(() => {
    if (leadDialogOpen && defaultPipeline.isError) {
      toast.error(t("No pipeline configured in this organization."));
      setLeadDialogOpen(false);
    }
  }, [leadDialogOpen, defaultPipeline.isError, t]);

  useEffect(() => {
    if (!contactId) {
      setLeads(null);
      setOrders(null);
      setActivities(null);
      setRequests(null);
      setFacts([]); setHistory([]);
      setAds({ origem: null, recente: null });
      setLeadActiveId(null);
      idsOfDealSeenItems.current.clear();
      searchNewDeal.current = false;
      return;
    }
    let cancelled = false;

    setErrorLocal(false);

    async function load() {
      try {
        const r = await apiClient.get<{
          data: {
            enrichment?: (ProspectEnrichment & { collected_at: string }) | null;
            enrichment_error?: boolean;
            personalizacao?: PersonalizacaoProspeccao | null;
            leads: LeadRow[];
            orders: OrderRow[];
            activities: ActivityRow[];
            demandas: RequestRow[];
            fatos?: Array<{ id: string; headline: string; body: string }>;
            historico?: Array<{ id: string; desfecho: string; fechada_em: string }>;
            anuncio_de_origem?: AnuncioDeOrigem | null;
            anuncio_mais_recente?: AnuncioMaisRecente | null;
            recusa_de_ofertas?: SituacaoDaRecusaDeOfertas;
          };
        }>(`/api/v1/contacts/${contactId}/crm-summary`);
        if (cancelled) return;
        setSummaryContactId(contactId);
        setEnrichment(r.data.enrichment ?? null);
        setEnrichmentError(r.data.enrichment_error ?? false);
        setCustomization(r.data.personalizacao ?? null);
        setLeads(r.data.leads);
        const idsNow = new Set(r.data.leads.map((l) => l.id));
        if (searchNewDeal.current) {
          const newLocal = r.data.leads.find((l) => !idsOfDealSeenItems.current.has(l.id));
          searchNewDeal.current = false;
          if (newLocal) setLeadActiveId(newLocal.id);
        }
        idsOfDealSeenItems.current = idsNow;
        setOrders(r.data.orders);
        setActivities(r.data.activities);
        setRequests(r.data.demandas ?? []);
        setFacts(r.data.fatos ?? []); setHistory(r.data.historico ?? []);
        setAds({ origem: r.data.anuncio_de_origem ?? null, recente: r.data.anuncio_mais_recente ?? null });
        setRejectionOfOffers(r.data.recusa_de_ofertas);
      } catch {
        if (cancelled) return;
        setErrorLocal(true);
        setLeads(null);
        setOrders(null);
        setActivities(null);
        setRequests(null);
        setFacts([]); setHistory([]);
        setAds({ origem: null, recente: null });
        setRejectionOfOffers(undefined);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [contactId, contact?.is_anonymized, attempt, conversation?.assigned_to_user_id, conversation?.bot_silenced_until, conversation?.service_revision, conversation?.current_demanda_id]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  const onSwitchOfDeal = useCallback(() => {
    searchNewDeal.current = true;
    setAttempt((n) => n + 1);
  }, []);

  const tags = contact?.tags ?? [];
  const displayName = rotuloParaAEquipe(contact, t);

  const sectionsLoading = useMemo(
    () =>
      !errorLocal3 &&
      (summaryContactId !== contactId || (leads === null && orders === null && activities === null && requests === null)),
    [errorLocal3, summaryContactId, contactId, leads, orders, activities, requests],
  );

  const dealActiveId = leadActiveId ?? leads?.[0]?.id ?? null;
  const dealActive = (leads ?? []).find((l) => l.id === dealActiveId) ?? leads?.[0] ?? null;

  if (collapsedLocal && onToggleCollapsed) {
    return (
      <aside
        className="flex h-full flex-col items-center border-l border-border bg-background py-2"
        data-testid="inbox-painel-recolhido"
      >
        <ButtonOfCollapseOfPanel recolhido onAlternar={onToggleCollapsed} />
      </aside>
    );
  }

  if (!conversation) {
    return (
      <aside className="relative flex h-full items-center justify-center border-l border-border p-4 text-center text-xs text-muted-foreground">
        {onToggleCollapsed && (
          <div className="absolute top-2 right-2">
            <ButtonOfCollapseOfPanel recolhido={false} onAlternar={onToggleCollapsed} />
          </div>
        )}
        {t("Select a conversation to see the contact details.")}
      </aside>
    );
  }

  const content: Record<IdModuloDaLateral, ReactNode> = {
    contato: (
      <section data-testid="inbox-contato">
        <h3 className="text-xs font-semibold text-text">
          {t("Contact")}
        </h3>
        <Card className="mt-2 space-y-2 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <div className="font-medium">{displayName}</div>
            {contact?.contact_type === "fornecedor" && (
              <Badge variant="secondary">{t("Supplier")}</Badge>
            )}
            {summaryContactId === contactId && rejectionOfOffers === "sem_interesse" && (
              <Badge variant="secondary">{t("Not interested in offers")}</Badge>
            )}
          </div>
          {contact?.phone_number && (
            <div className="text-xs text-muted-foreground">{phoneForDisplay(contact.phone_number)}</div>
          )}
          <AtalhosDoNegocio
            atalhos={dealActive?.atalhos}
            lead={dealActive}
            contactId={contactId}
          />
          <div className="flex flex-wrap gap-2 pt-1">
            {contactId&&conversation?<Link className="underline" href={`/app/agenda?contato=${contactId}&conversa=${conversation.id}`}>{t("Schedule appointment")}</Link>:null}
            <Button
              size="sm"
              variant="outline"
              className="h-11 px-2 text-xs lg:h-7"
              disabled={readonly || !contactId || (leadDialogOpen && defaultPipeline.isLoading)}
              onClick={() => setLeadDialogOpen(true)}
            >
              <Users size={12} className="mr-1" weight="regular" aria-hidden />
              {leadDialogOpen && defaultPipeline.isLoading ? t("Loading…") : t("New deal")}
            </Button>
            {contactId && canCreateTask && (
              <Button
                size="sm"
                variant="outline"
                className="h-11 px-2 text-xs lg:h-7"
                disabled={readonly}
                onClick={() => setTaskDialogOpen(true)}
              >
                <CalendarCheck size={12} className="mr-1" weight="regular" aria-hidden />
                {t("New task")}
              </Button>
            )}
            {contactId && !readonly && canMarkWithoutInterest && !contact?.is_anonymized &&
              summaryContactId === contactId && !errorLocal3 && rejectionOfOffers === null && (
                <BotaoMarcarSemInteresse contactId={contactId} compacto onMarcado={reload} />
              )}
            {contactId && (
              <Button asChild size="sm" variant="ghost" className="h-11 px-2 text-xs lg:h-7">
                <Link href={`/app/contacts/${contactId}`}>
                  {t("View contact")}
                  <ArrowRight size={12} className="ml-1" weight="regular" aria-hidden />
                </Link>
              </Button>
            )}
          </div>
        </Card>
      </section>
    ),

    "tags-do-contato": (
      <section data-testid="inbox-tags-do-contato" className="space-y-2">
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <ChipDeEtiqueta key={tag} tag={tag} className="h-4 px-1.5 text-[10px]" />
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-11 px-2 text-xs lg:h-7"
            disabled={readonly || !contactId}
            aria-pressed={tagEditorOpen}
            onClick={() => setTagEditorOpen((v) => !v)}
          >
            <Tag size={12} className="mr-1" weight="regular" aria-hidden /> {t("Contact tags")}
          </Button>
        </div>
        {tagEditorOpen && contactId && (
          <ContactTagsEditor entityId={contactId} orgId={conversation.organization_id} tags={tags} />
        )}
      </section>
    ),

    carteira: contactId && canSeePortfolio ? (
      <section data-testid="inbox-bloco-carteira">
        <CartaoDaCarteira contactId={contactId} />
      </section>
    ) : null,

    anuncio:
      contactId && summaryContactId === contactId && !errorLocal3 ? (
        <AnuncioDoContato contactId={contactId} origem={ads.origem} recente={ads.recente} />
      ) : null,

    "perfil-enriquecido": (
      <>
        <LeadEnrichment
          data={summaryContactId === contactId && !errorLocal3 && !contact?.is_anonymized ? enrichment : null}
          loading={sectionsLoading}
          error={errorLocal3 || (summaryContactId === contactId && enrichmentError)}
          onRetry={reload}
          sobrescritaVocabulario={customization?.vocabulario ?? null}
        />
        <Separator />
      </>
    ),

    "tags-da-conversa": (
      <>
        {!readonly && <ConversationTagsEditor
          conversationId={conversation.id}
          orgId={conversation.organization_id}
          tags={conversation.tags ?? []}
        />}
        <Separator />
      </>
    ),

    demandas: (
      <section data-testid="inbox-demandas">
        <h3 className="text-xs font-semibold text-text">
          {t("Open cases")}
        </h3>
        {sectionsLoading ? (
          <Skeleton className="mt-2 h-14 w-full" />
        ) : requests && requests.length > 0 ? (
          <ul className="mt-2 space-y-1.5">
            {requests.map((d) => {
              const withoutStep = !d.proximo_passo;
              return (
                <li
                  key={d.id}
                  data-testid={withoutStep ? "demanda-sem-proximo-passo" : "demanda-com-proximo-passo"}
                  className={cn(
                    "rounded-md border p-2 text-xs",
                    withoutStep ? "border-warning-border bg-warning-bg/40" : "border-border",
                  )}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">
                      {t(STATE_READABLE[d.estado] ?? d.estado)}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {t("{tempo} ago").replace("{tempo}", `${hoursSince(d.aberta_em)}h`)}
                    </span>
                  </div>
                  <div className={cn("mt-0.5", withoutStep ? "font-medium" : "text-muted-foreground")}>
                    {d.proximo_passo === PROXIMO_PASSO_DA_MENSAGEM_NOVA
                      ? t(PROXIMO_PASSO_DA_MENSAGEM_NOVA)
                      : (d.proximo_passo ?? t("No next step set"))}
                  </div>
                  {d.id === conversation.current_demanda_id && <Badge variant="outline">{t("Active case in this channel")}</Badge>}
                  {!readonly && <CloseRequest
                    draft={outcomeDraft?.conversationId === conversation.id && outcomeDraft.contactId === contactId && outcomeDraft.demandaId === d.id ? outcomeDraft : null}
                    onAbrir={() => { if (contactId) setOutcomeDraft({ conversationId: conversation.id, contactId, demandaId: d.id, revision: d.revision, desfecho: "resolvida", salvando: false }); }}
                    onAlterar={(patch) => setOutcomeDraft((current) => current?.conversationId === conversation.id && current.contactId === contactId && current.demandaId === d.id ? { ...current, ...patch } : current)}
                    onFechar={() => setOutcomeDraft((current) => current?.conversationId === conversation.id && current.contactId === contactId && current.demandaId === d.id ? null : current)}
                    onPronto={reload}
                  />}
                  {withoutStep && !readonly ? <MarkNextStep demandaId={d.id} onPronto={reload} /> : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <WithoutList
            vazio="No open cases."
            erro={errorLocal3}
            onTentarDeNovo={() => setAttempt((n) => n + 1)}
          />
        )}
      </section>
    ),

    tarefas: (
      <TarefasDaDemanda
        demandaId={requests?.find((d) => d.id === conversation.current_demanda_id)?.id ?? null}
        contactId={contactId}
        leadId={dealActiveId}
        podeEditar={canCreateTask}
      />
    ),

    followup: contactId && !contact?.is_anonymized ? (
      <>
        <FollowupDoContato
          contactId={contactId}
          conversationId={conversation?.id ?? null}
          somenteLeitura={Boolean(user.support)}
          podeParar={
            !readonly && ((user.is_platform_admin && !user.support) || roleAtLeast(activeOrg?.role, "manager"))
          }
        />
        <Separator />
      </>
    ) : null,

    memoria: (
      <>
        <section data-testid="inbox-memoria">
          <h3 className="text-xs font-semibold">{t("Contact memory")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t("Durable facts recorded in the notes. Pending items belong to the active case.")}</p>
          {!sectionsLoading && facts.map((f) => <details key={f.id} className="mt-2 text-xs"><summary className="wrap-anywhere">{f.headline}</summary><p className="mt-1 whitespace-pre-wrap wrap-anywhere">{f.body}</p></details>)}
          {!sectionsLoading && facts.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("No durable facts recorded.")}</p>}
          {!sectionsLoading && history.length > 0 && <div className="mt-3 text-xs"><h4>{t("Closed history — no pending tasks")}</h4>{history.map((h) => <p key={h.id}>{t(OUTCOME_READABLE[h.desfecho] ?? h.desfecho)}{h.fechada_em ? ` · ${shortDate(h.fechada_em, localeOfData)}` : ""}</p>)}</div>}
        </section>
        <Separator />
      </>
    ),

    roteiros: contactId && !contact?.is_anonymized ? (
      <RoteirosDoContato contactId={contactId} variante="painel" />
    ) : null,

    leads: (
      <section data-testid="inbox-campos-lead">
        <h3 className="text-xs font-semibold text-text">
          {t("Recent deals")}
        </h3>
        {sectionsLoading ? (
          <Skeleton className="mt-2 h-14 w-full" />
        ) : leads && leads.length > 0 ? (
          <fieldset disabled={readonly}><InboxLeadEditor
            leads={leads}
            selecionadoId={leadActiveId}
            onSelecionar={setLeadActiveId}
            onSalvo={reload}
            podeLevarParaOutroFunil={canMoveToOtherPipelineLocal}
            podeEditarValor={canEditValueLocal}
            moedaDaOrg={activeOrg?.currency ?? MOEDA_PADRAO}
            onTrocouDeNegocio={onSwitchOfDeal}
          /></fieldset>
        ) : (
          <WithoutList
            vazio={t("No deals.")}
            erro={errorLocal3}
            onTentarDeNovo={() => setAttempt((n) => n + 1)}
          />
        )}
      </section>
    ),

    compras: contactId && !contact?.is_anonymized ? (
      <>
        <UltimasComprasDoContato contactId={contactId} />
        <Separator />
      </>
    ) : null,

    pedidos: (
      <>
        <section data-testid="inbox-pedidos">
          <h3 className="text-xs font-semibold text-text">
            {t("Recent orders")}
          </h3>
          {sectionsLoading ? (
            <Skeleton className="mt-2 h-14 w-full" />
          ) : orders && orders.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {orders.map((o) => (
                <li
                  key={o.id}
                  className="flex items-center justify-between rounded-md border border-border p-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 truncate font-medium">
                      <Receipt size={11} weight="regular" aria-hidden />
                      {o.external_id ?? o.id.slice(0, 8)}
                    </div>
                    <div className="text-muted-foreground">
                      {o.status ?? "—"} · {formatMoney(o.total_cents, o.currency)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <WithoutList vazio="No orders." erro={errorLocal3} onTentarDeNovo={() => setAttempt((n) => n + 1)} />
          )}
        </section>
        <Separator />
      </>
    ),

    atividade: (
      <>
        <section data-testid="inbox-atividade">
          <h3 className="text-xs font-semibold text-text">
            {t("Activity")}
          </h3>
          {sectionsLoading ? (
            <Skeleton className="mt-2 h-14 w-full" />
          ) : activities && activities.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {activities.map((a) => (
                <li key={a.id} className="rounded-md border border-border p-2 text-xs">
                  <div className="flex items-center gap-1.5 font-medium">
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0",
                        actorShape(a.actor_kind) === "filled" && "rounded-full bg-accent",
                        actorShape(a.actor_kind) === "ring" &&
                          "rounded-full border border-accent bg-surface",
                        actorShape(a.actor_kind) === "dashed" &&
                          "rounded-full border border-dashed border-border-strong",
                      )}
                      aria-hidden
                    />
                    {t(activityLabel(a.type))}
                  </div>
                  {a.reason && <div className="mt-0.5 truncate text-muted-foreground">{t(a.reason)}</div>}
                  <div className="text-muted-foreground">
                    {a.performed_by_name ?? t(actorLabel(a.actor_kind))} · {shortDate(a.performed_at, localeOfData)}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <WithoutList vazio="No activity." erro={errorLocal3} onTentarDeNovo={() => setAttempt((n) => n + 1)} />
          )}
        </section>
        <Separator />
      </>
    ),

    acervo: (
      <section data-testid="inbox-bloco-acervo">
        <h3 className="text-xs font-semibold">{t("Library")}</h3>
        <p className="mt-1 mb-2 text-xs text-muted-foreground">
          {t("Ask the way the AI would ask — the answer comes with the source of each excerpt.")}
        </p>
        <AcervoSearch podeAbrirFonte={canOpenArchive} />
      </section>
    ),
  };

  return (
    <aside className="flex h-full flex-col gap-4 overflow-y-auto border-l border-border bg-background p-4">
      <div
        className="sticky top-0 z-10 -mx-4 -mt-4 flex shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-4 py-1"
        data-testid="inbox-cabecalho-do-painel"
      >
        <DialogoDosModulos modulos={modules} onSalvos={setModules} />
        {onToggleCollapsed ? (
          <ButtonOfCollapseOfPanel recolhido={false} onAlternar={onToggleCollapsed} />
        ) : (
          <span aria-hidden />
        )}
      </div>

      {contactId && defaultPipeline.data && (
        <NewLeadDialog
          open={leadDialogOpen}
          onOpenChange={setLeadDialogOpen}
          pipelineId={defaultPipeline.data.pipeline.id}
          stages={defaultPipeline.data.stages}
          settings={defaultPipeline.data.pipeline.settings}
          contactId={contactId}
          onCreated={() => {
            setLeadActiveId(null);
            reload();
          }}
        />
      )}

      {contactId && taskDialogOpen && (
        <NovaTarefaDaConversa
          contactId={contactId}
          leadId={dealActiveId ?? null}
          demandaId={requests?.find((d) => d.id === conversation.current_demanda_id)?.id ?? null}
          responsavelPadrao={user.id}
          aoFechar={() => setTaskDialogOpen(false)}
        />
      )}

      {modules
        .filter((module) => module.visivel)
        .map((moduleLocal) => (
          <div key={moduleLocal.id} data-modulo={moduleLocal.id} className="contents">
            {content[moduleLocal.id]}
          </div>
        ))}
    </aside>
  );
}
