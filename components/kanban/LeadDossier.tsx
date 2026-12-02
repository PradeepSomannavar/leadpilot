"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { useActiveOrg, usePermission, useUser } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK } from "@/lib/auth/types";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useLeadTimeline } from "@/hooks/leads/useLeadTimeline";
import { useContatosRelacionados } from "@/hooks/leads/useContatosRelacionados";
import type { Lead } from "@/lib/types/leads";
import type { Stage } from "@/lib/kanban/types";
import { ArrowLeft, ArrowsOutSimple } from "@/lib/ui/icons";
import { ContatoDoNegocio } from "./ContatoDoNegocio";
import { NiveisDaOrigem } from "@/components/contacts/NiveisDaOrigem";
import { origemDoContato } from "@/lib/leads/origem-do-contato";
import { AtalhosDoNegocio } from "./AtalhosDoCard";
import { ConversaNoDossie } from "./ConversaNoDossie";
import { ConversasDosNumeros } from "./ConversasDosNumeros";
import { LeadFieldsForm, type ControleDosCamposDoNegocio } from "./LeadFieldsForm";
import { RevisaoDoDocumento } from "./RevisaoDoDocumento";
import { ScoreSlot } from "./ScoreSlot";
import { LeadTimeline } from "./LeadTimeline";
import { PropostasDoNegocio } from "./PropostasDoNegocio";
import { TarefasDoNegocio } from "./TarefasDoNegocio";
import { OwnerBadge } from "./OwnerBadge";
import { EtapaNoDossie } from "./EtapaNoDossie";
import { SecaoDoDossie, useSecoesRecolhidas } from "./SecaoDoDossie";
import { resolveLeadOwner } from "@/lib/kanban/owner";
import type { AtalhoDoCard } from "@/lib/leads/atalhos-do-card";
import { formatValorDoNegocio, MOEDA_PADRAO } from "@/lib/money";
import type { CustomFieldDef } from "@/components/contacts/CustomFieldsEditor";

interface Props {
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  variante?: "painel" | "pagina";
  expandirHref?: string;
  voltarHref?: string;
  lead: Lead;
  pipelineId: string;
  fieldDefs?: CustomFieldDef[];
  stageName: string;
  ownerNames?: Map<string, string | null>;
  etapas?: Pick<Stage, "id" | "name">[];
  onMudarEtapa?: (stageId: string) => void;
  atalhos?: AtalhoDoCard[];
}

function formatValue(cents: number | null, currency: string | null): string {
  if (cents === null) return "—";
  return formatValorDoNegocio(cents, currency ?? MOEDA_PADRAO, { semCentavos: true });
}


const ENTRIES_WITH_A_ROW_COLLAPSED = 3;

export function LeadDossier({
  open = true,
  onOpenChange,
  variante: variant = "painel",
  expandirHref: expandHref,
  voltarHref: returnHref,
  lead,
  pipelineId,
  fieldDefs = [],
  stageName,
  ownerNames,
  etapas: stages,
  onMudarEtapa,
  atalhos: shortcuts,
}: Props) {
  const tagOfLanguage = useTagDeIdioma();
  const t = useT();
  const sourceLocal = origemDoContato(lead.source_metadata, lead.source);
  const shortcutsOfCard = shortcuts ?? [];
  const fields = useRef<HTMLDivElement | null>(null);
  const form = useRef<ControleDosCamposDoNegocio | null>(null);
  const inPage = variant === "pagina";
  const inFocus = inPage || open;
  const timeline = useLeadTimeline(inFocus ? lead.id : null, lead.contact_id);
  const related = useContatosRelacionados(inFocus ? lead.id : null);
  const hasPersonRelated = (related.data?.data.length ?? 0) > 0;
  const { fechadas: closed, alternar: toggle, abrir: openLocal } = useSecoesRecolhidas();
  const timelineCollapsed = closed.has("linha-do-tempo");
  const itemsOfTimeline = timelineCollapsed
    ? timeline.itens.slice(0, ENTRIES_WITH_A_ROW_COLLAPSED)
    : timeline.itens;
  const hasMoreInTimeline = timeline.itens.length > ENTRIES_WITH_A_ROW_COLLAPSED;
  const [requestOfScroll, setRequestOfScroll] = useState(0);
  useEffect(() => {
    if (requestOfScroll === 0) return;
    fields.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [requestOfScroll]);
  const owner = resolveLeadOwner(lead, ownerNames);
  const score = lead.score ?? null;
  const user = useUser();
  const activeOrg = useActiveOrg();
  const canCreateProposal =
    user.is_platform_admin ||
    (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager) ||
    false;
  const canMoveCard = usePermission("pipeline.move_card");
  const canCreateContact = usePermission("contact.create");
  const canEditTasks =
    (user.is_platform_admin && !user.support) ||
    (activeOrg ? ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent : false);
  const canConfirmOfDocument = canEditTasks;

  const propsOfRowOfTime = {
    itens: itemsOfTimeline,
    chegouAoVivo: timeline.chegouAoVivo,
    isLoading: timeline.isLoading,
    isError: timeline.isError,
  };

  const headerLive = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border pb-3 text-xs">
      <span className="font-medium text-text tabular-nums">
        {formatValue(lead.value_cents, lead.currency)}
      </span>
      {stages && onMudarEtapa ? (
        <EtapaNoDossie
          etapaAtual={lead.stage_id}
          etapas={stages}
          podeMover={canMoveCard}
          onMudar={onMudarEtapa}
        />
      ) : (
        <span className="text-text-muted">{stageName}</span>
      )}
      <OwnerBadge
        ownerKind={owner.kind}
        ownerName={owner.name}
        agentVersion={owner.agentVersion}
        foraDaEquipe={owner.foraDaEquipe}
      />
      {score && (
        <ScoreSlot
          probability={score.probability}
          band={score.band}
          reason={score.reason}
          factors={score.factors.slice(0, 3)}
        />
      )}

      <button
        type="button"
        onClick={() => {
          openLocal("dados-do-negocio");
          setRequestOfScroll((n) => n + 1);
        }}
        className="ml-auto text-text-muted underline-offset-2 hover:text-text hover:underline"
      >
        {t("Edit fields")}
      </button>
    </div>
  );

  const timestampOfScore = score?.at ? (
    <p className="pt-2 text-[11px] text-text-muted">
      {t("Probability recalculated automatically")} ·{" "}
      {new Date(score.at).toLocaleString(tagOfLanguage)}
    </p>
  ) : null;

  const shortcutsOfDeal = (
    <AtalhosDoNegocio atalhos={shortcutsOfCard} lead={lead} contactId={lead.contact_id} />
  );

  const conversation = (
    <ConversaNoDossie
      conversa={lead.conversa}
      contactId={lead.contact_id}
      phone={lead.contact_phone}
    />
  );

  const contact = (
    <SecaoDoDossie
      id="contato"
      titulo={t("Contact")}
      recolhida={closed.has("contato")}
      aoAlternar={toggle}
    >
      <ContatoDoNegocio
        contactId={lead.contact_id}
        pipelineId={pipelineId}
        leadId={lead.id}
        lead={lead}
        podeCriarContato={canCreateContact}
      />
    </SecaoDoDossie>
  );

  const numbers = hasPersonRelated ? (
    <SecaoDoDossie
      id="numeros-do-negocio"
      titulo={t("Conversations and calls from the numbers")}
      recolhida={closed.has("numeros-do-negocio")}
      aoAlternar={toggle}
    >
      <ConversasDosNumeros leadId={inFocus ? lead.id : null} />
    </SecaoDoDossie>
  ) : null;

  const dataOfDeal = (
    <SecaoDoDossie
      id="dados-do-negocio"
      titulo={t("Deal details")}
      recolhida={closed.has("dados-do-negocio")}
      aoAlternar={toggle}
    >
      {sourceLocal.googleAds && (
        <dl className="mb-4 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs uppercase text-muted-foreground">{t("Source")}</dt>
            <dd className="mt-1">{t("Google Ads")}</dd>
          </div>
          <NiveisDaOrigem origem={sourceLocal} />
        </dl>
      )}
      <div ref={fields}>
        <RevisaoDoDocumento
          leadId={lead.id}
          podeDecidir={canConfirmOfDocument}
          aoDecidir={(confirmed) => form.current?.confirmarCampo(confirmed)}
        />
        <LeadFieldsForm
          lead={lead}
          pipelineId={pipelineId}
          fieldDefs={fieldDefs}
          controle={form}
          descricaoAlta={inPage}
        />
      </div>
    </SecaoDoDossie>
  );

  const tasks = (
    <TarefasDoNegocio
      leadId={lead.id}
      contactId={lead.contact_id}
      podeEditar={canEditTasks}
      aberto={inFocus}
    />
  );

  const rowOfTime = (
    <SecaoDoDossie
      id="linha-do-tempo"
      titulo={t("Timeline")}
      recolhida={timelineCollapsed}
      aoAlternar={toggle}
      className={inPage ? undefined : "flex-1"}
      conteudoRecolhido={
        <>
          <LeadTimeline {...propsOfRowOfTime} />
          {hasMoreInTimeline && (
            <button
              type="button"
              onClick={() => toggle("linha-do-tempo")}
              className="mt-2 text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
            >
              {t("View all")}
            </button>
          )}
        </>
      }
    >
      <LeadTimeline {...propsOfRowOfTime} />
    </SecaoDoDossie>
  );

  const proposals = (
    <PropostasDoNegocio
      leadId={lead.id}
      pipelineId={pipelineId}
      podeCriar={canCreateProposal}
    />
  );

  if (variant === "pagina") {
    return (
      <div
        className="mx-auto flex w-full max-w-6xl flex-col gap-4"
        data-variante="pagina"
        data-realtime-status={timeline.realtimeStatus.toLowerCase()}
        data-refetch-divergencias={timeline.seguranca.divergencias}
      >
        <header className="flex flex-col gap-2 border-b border-border pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              href={returnHref ?? "#"}
              data-testid="negocio-voltar"
              className="inline-flex items-center gap-1.5 text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
            >
              <ArrowLeft size={14} aria-hidden />
              {t("Back")}
            </Link>
            {expandHref && (
              <Link
                href={expandHref}
                data-testid="negocio-expandir"
                className="text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
              >
                {t("Expand")}
              </Link>
            )}
          </div>
          <h1
            className="min-w-0 text-2xl leading-8 font-semibold tracking-tight break-words"
            data-testid="negocio-titulo"
          >
            {lead.title}
          </h1>
          {headerLive}
          {timestampOfScore}
        </header>

        {shortcutsOfDeal}
        {conversation}

        <div className="grid grid-cols-1 gap-x-6 gap-y-4 lg:grid-cols-2" data-testid="negocio-colunas">
          <div className="flex min-w-0 flex-col gap-4">
            {contact}
            {numbers}
            {dataOfDeal}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {tasks}
            {rowOfTime}
            {proposals}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-md"
        data-realtime-status={timeline.realtimeStatus.toLowerCase()}
        data-refetch-divergencias={timeline.seguranca.divergencias}
      >
        <SheetHeader className="pb-3 pr-12">
          <div className="flex items-start gap-3">
            <SheetTitle className="min-w-0 flex-1 text-base leading-6">{lead.title}</SheetTitle>
            {expandHref && (
              <Link
                href={expandHref}
                data-testid="dossie-expandir"
                className="inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-text-muted underline-offset-2 hover:text-text hover:underline"
              >
                <ArrowsOutSimple size={12} aria-hidden />
                {t("Expand")}
              </Link>
            )}
          </div>
        </SheetHeader>

        {headerLive}
        {timestampOfScore}
        {shortcutsOfDeal}
        {conversation}
        {contact}
        {numbers}
        {dataOfDeal}
        {tasks}
        {rowOfTime}
        {proposals}
      </SheetContent>
    </Sheet>
  );
}
