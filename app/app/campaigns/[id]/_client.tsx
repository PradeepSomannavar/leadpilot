"use client";
/**
 * Inside the campaign (PRD §25): summary, message, audience, recipients and the
 * actions allowed IN THE CURRENT STATE.
 */
import Link from "next/link";
import { useState } from "react";

import { EstadoDaCampanha } from "@/components/campanhas/EstadoDaCampanha";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useAcaoDeCampanha,
  useCampanha,
  useDestinatarios,
  useEditarCampanha,
  useMetricasDaCampanha,
  useModelosDaCampanha,
  type AcaoDeCampanha,
  type CampanhaDetalhada,
} from "@/hooks/campanhas/useCampanhas";
import { useAgentesPublicados, useFunis } from "@/hooks/campanhas/useDestinoDaCampanha";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useT } from "@/hooks/i18n/useT";
import { ArrowBendUpLeft } from "@/lib/ui/icons";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { TEXTO_DA_EXCLUSAO } from "@/lib/campanhas/tipos";

import { ModeloDaCampanhaNoDetalhe } from "../_components/ModeloDaCampanhaNoDetalhe";
import {
  VelocidadeDaCampanha,
  minutosParaEnviar,
  variaveisParaOBroadcast,
  variaveisQueImpedemOBroadcast,
  type Velocidade,
} from "../_components/VelocidadeDaCampanha";

export function DetalheDaCampanha({ id }: { id: string }) {
  const t = useT();
  const campaign = useCampanha(id);
  const metrics = useMetricasDaCampanha(id, campaign.data?.status);
  const [statusFilter, setStatusFilter] = useState("");
  const recipients = useDestinatarios(id, { status: statusFilter || undefined });
  const action = useAcaoDeCampanha(id);
  const [confirming, setConfirming] = useState<AcaoDeCampanha | null>(null);
  const [testing, setTesting] = useState(false);

  if (campaign.isLoading) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (campaign.isError || !campaign.data) {
    return (
      <div className="p-6">
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Could not load the campaign.")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => campaign.refetch()}>
            {t("Try again")}
          </Button>
        </Card>
      </div>
    );
  }

  const c = campaign.data;
  const m = metrics.data;
  const rows = recipients.data?.pages.flatMap((p) => p.data) ?? [];

// Actions allowed IN THIS STATE — the same table as the server's state machine,
// which performs the actual rejection.
  const available: AcaoDeCampanha[] = [];
  // Also cancel from draft and prepared: stopping is a legitimate decision
  // before completion, and the earlier it happens, the safer it is.
  if (c.status === "draft") available.push("preparar", "cancelar");
  if (c.status === "ready") available.push("testar", "iniciar", "cancelar");
  if (c.status === "running") available.push("pausar", "cancelar");
  if (c.status === "scheduled") available.push("pausar", "cancelar");
  if (c.status === "paused") available.push("retomar", "cancelar");
  // Canceled with people still queued: closing the recipients failed
  // after the campaign was saved. Repeating cancellation finishes the work.
  if (c.status === "cancelled" && (m?.contagem.pendentes ?? 0) + (m?.contagem.naFila ?? 0) > 0) {
    available.push("cancelar");
  }
  available.push("duplicar");

  return (
    <div className="space-y-4 p-6">
      <div>
        <Link
          href="/app/campaigns"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-text"
        >
          <ArrowBendUpLeft size={14} aria-hidden />
          {t("Campaigns")}
        </Link>
      </div>

      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
            <EstadoDaCampanha status={c.status} />
          </div>
          {c.failure_code && (
            <p className="mt-1 text-sm text-warning-fg" data-testid="motivo-da-pausa">
              {t("Last issue")}: {c.failure_detail ? t(c.failure_detail) : c.failure_code}
              {c.status === "paused" && c.failure_detail
                ? ` ${t("Fix the cause and use Resume.")}`
                : ""}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {c.status === "draft" && (
            <Button variant="outline" asChild>
              <Link href={`/app/campaigns/${c.id}/edit`}>{t("Edit")}</Link>
            </Button>
          )}
          {available.map((a) => (
            <Button
              key={a}
              variant={a === "cancelar" ? "outline" : "default"}
              disabled={action.isPending}
              onClick={() => {
    // Starting and canceling affect real people: explicit
    // confirmation (PRD §34). The other actions need no ceremony.
                if (a === "iniciar" || a === "cancelar") setConfirming(a);
    // The test needs to know TO WHOM: sending to the first person in the
    // list would turn a test into an actual message to a prospect.
                else if (a === "testar") setTesting(true);
                else action.mutate({ acao: a });
              }}
            >
              {t(ACTION_LABEL[a])}
            </Button>
          ))}
        </div>
      </header>

      {confirming && (
        <Card className="space-y-3 border-warning-fg p-4">
          <p className="text-sm">
            {confirming === "iniciar"
              ? `${t("Start sending to")} ${c.snapshot_eligible} ${c.snapshot_eligible === 1 ? t("person?") : t("people?")} ${
                  c.velocidade === "transmissao"
                    ? t("Broadcast: the whole list goes to the provider at once and goes out in a few minutes.")
                    : c.velocidade === "rapida"
                      ? t("Fast sending: everything goes out in about {n} min.").replace(
                          "{n}",
                          String(minutosParaEnviar(c.snapshot_eligible ?? 0, "rapida")),
                        )
                      : t("Sending follows the number's pace and can take hours.")
                }`
              : t(
                  "Canceling is final: whoever hasn't received it yet won't receive it, and the campaign won't run again.",
                )}
          </p>
          <div className="flex gap-2">
            <Button
              disabled={action.isPending}
              onClick={() => {
                action.mutate({ acao: confirming });
                setConfirming(null);
              }}
            >
              {t("Confirm")}
            </Button>
            <Button variant="outline" onClick={() => setConfirming(null)}>
              {t("Back")}
            </Button>
          </div>
        </Card>
      )}

      {testing && (
        <CampaignTest
          onCancelar={() => setTesting(false)}
          onEnviar={(contactId) => {
            action.mutate({ acao: "testar", corpo: { contact_id: contactId } });
            setTesting(false);
          }}
          enviando={action.isPending}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-4">
        <MetricValue titulo={t("On the list")} valor={c.snapshot_eligible} />
        <MetricValue titulo={t("Sent")} valor={m?.contagem.enviados ?? 0} />
        <MetricValue titulo={t("Delivered")} valor={m?.contagem.entregues ?? 0} />
        <MetricValue titulo={t("Replied")} valor={m?.contagem.responderam ?? 0} />
      </div>

      {m && (
        <Card className="space-y-2 p-4">
          <div className="flex items-baseline justify-between">
            <h2 className="font-medium">{t("Progress")}</h2>
            <span className="text-sm text-muted-foreground">{Math.round(m.progresso * 100)}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-elevated">
            <div
              className="h-full bg-accent-500"
              style={{ width: `${Math.round(m.progresso * 100)}%` }}
              role="progressbar"
              aria-valuenow={Math.round(m.progresso * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t("Send progress")}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {m.contagem.pendentes} {t("not sent yet")} · {m.contagem.falharam} {t("failed")}{" "}
            · {m.contagem.optOut} {t("asked to stop")}
          </p>
        </Card>
      )}

      <CampaignDestination campanha={c} />

      <CampaignNumbers campanha={c} />

      <CampaignPacing campanha={c} />

      <Card className="space-y-2 p-4">
        <h2 className="font-medium">{t("Message")}</h2>
        {c.message_mode === "template" ? (
          <ModeloDaCampanhaNoDetalhe campanha={c} />
        ) : (
          <>
            {c.email_subject && (
              <p className="text-sm">
                <strong>{t("Subject")}</strong>: {c.email_subject}
              </p>
            )}
            <p className="text-sm whitespace-pre-wrap">{c.message_body}</p>
          </>
        )}
        <p className="text-xs text-muted-foreground">
          {t("Legal basis")}:{" "}
          {c.base_legal === "consent" ? t("consent") : t("legitimate interest")}
          {c.lia_ref ? ` (${c.lia_ref})` : ""}
        </p>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">{t("Who's on the list")}</h2>
          <select
            className="h-9 rounded-md border border-border bg-surface px-2 text-sm"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={t("Filter recipients")}
          >
            <option value="">{t("All")}</option>
            <option value="pending">{t("Not sent yet")}</option>
            <option value="sent">{t("Sent")}</option>
            <option value="delivered">{t("Delivered")}</option>
            <option value="read">{t("Read")}</option>
            <option value="replied">{t("Replied")}</option>
            <option value="skipped">{t("Off the list")}</option>
            <option value="failed">{t("Failed")}</option>
          </select>
        </div>

        {c.snapshot_total === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("The list hasn't been built yet. Use Prepare to see who's included.")}
          </p>
        ) : (
          <div className="divide-y divide-border">
            {rows.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate">{rotuloDoContato(d.contacts, t)}</span>
                <span className="shrink-0 text-right text-muted-foreground">
                  {d.eligibility_status === "excluded"
                    ? t(d.legenda_da_exclusao ?? reasonLabel(d.exclusion_reason))
                    : t(RECIPIENT_LABEL[d.status] ?? d.status)}
                  {d.motivo_da_falha && (
                    <span
                      className="block max-w-xs text-xs whitespace-normal text-warning-fg"
                      data-testid="motivo-da-falha"
                    >
                      {t(d.motivo_da_falha)}
                    </span>
                  )}
                </span>
              </div>
            ))}
            {recipients.hasNextPage && (
              <div className="pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => recipients.fetchNextPage()}
                  disabled={recipients.isFetchingNextPage}
                >
                  {t("Load more")}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

/** Who receives the test. */
function CampaignTest({
  onCancelar: onCancel,
  onEnviar: onSend,
  enviando: sending,
}: {
  onCancelar: () => void;
  onEnviar: (contactId: string) => void;
  enviando: boolean;
}) {
  const t = useT();
  const [search, setSearch] = useState("");
  const contacts = useContactList({ search: search || undefined, limit: 10 });
  const matches = contacts.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-medium">{t("Send test")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "It goes out from the same number and with the same text as the real send — including the greeting's time of day. It doesn't count toward the campaign's numbers.",
        )}
      </p>
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t("Search for the contact by name or phone")}
        aria-label={t("Test contact")}
      />
      <div className="divide-y divide-border">
        {matches.slice(0, 8).map((c) => (
          <div key={c.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0 truncate">{rotuloDoContato(c, t)}</span>
            <Button size="sm" variant="outline" disabled={sending} onClick={() => onSend(c.id)}>
              {t("Send to this one")}
            </Button>
          </div>
        ))}
        {matches.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">{t("No contact found.")}</p>
        )}
      </div>
      <Button variant="outline" size="sm" onClick={onCancel}>
        {t("Close")}
      </Button>
    </Card>
  );
}

/** What happens to respondents: which pipeline receives the card and who handles it. */
function CampaignDestination({ campanha: campaign }: { campanha: CampanhaDetalhada }) {
  const t = useT();
  const pipelines = useFunis();
  const agents = useAgentesPublicados();
  if (!campaign.pipeline_id && !campaign.agent_id) return null;

  const pipeline = (pipelines.data ?? []).find((f) => f.id === campaign.pipeline_id);
  const agent = (agents.data ?? []).find((a) => a.id === campaign.agent_id);

  return (
    <Card className="space-y-2 p-4">
      <h2 className="font-medium">{t("Whoever replies")}</h2>
      {campaign.pipeline_id && (
        <p className="text-sm">
          {t("Becomes a card in the pipeline")}: <strong>{pipeline?.name ?? t("pipeline removed")}</strong>
        </p>
      )}
      {campaign.agent_id && (
        <p className="text-sm">
          {t("Who handles the reply")}: <strong>{agent?.name ?? t("agent unavailable")}</strong>
        </p>
      )}
    </Card>
  );
}

/** Which numbers the campaign sends through. */
function CampaignNumbers({ campanha: campaign }: { campanha: CampanhaDetalhada }) {
  const t = useT();
  const channels = useChannelSessions();
  const extras = campaign.channel_session_ids ?? [];
  if (extras.length === 0) return null;

  const campaignName = (id: string) => {
    const c = (channels.data ?? []).find((x) => x.id === id);
    return c ? channelLabel(c, t) : id.slice(0, 8);
  };

  return (
    <Card className="space-y-2 p-4">
      <h2 className="font-medium">{t("This campaign's numbers")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "For each send, the campaign uses the number with the most room left in the daily cap — and the number the person already knows, when they've already talked to one of them.",
        )}
      </p>
      <ul className="text-sm">
        {[campaign.channel_session_id, ...extras].map((id) => (
          <li key={id}>• {campaignName(id)}</li>
        ))}
      </ul>
    </Card>
  );
}

/** The pace, editable while the campaign is RUNNING. */
function CampaignPacing({ campanha: campaign }: { campanha: CampanhaDetalhada }) {
  const t = useT();
  const edit = useEditarCampanha(campaign.id);
  const [interval, campaignSetInterval] = useState(text(campaign.intervalo_segundos));
  const [dailyCap, setDailyCap] = useState(text(campaign.teto_diario));
  const [hourlyCap, setHourlyCap] = useState(text(campaign.teto_horario));
  const [start, setStart] = useState(text(campaign.janela_inicio_hora));
  const [end, setEnd] = useState(text(campaign.janela_fim_hora));
  const [speed, setSpeed] = useState<Velocidade>(campaign.velocidade ?? "gradual");
  const [inBubbles, setInBubbles] = useState(campaign.split_messages === true);
  const isOfficial = campaign.message_mode === "template";
  // Broadcast exists only when the number's provider supports it (migration 0712), and
  // the variables deciding its suitability come from this campaign's template.
  const channelData = useModelosDaCampanha(isOfficial ? campaign.channel_session_id : "");
  const numberBroadcast = isOfficial && channelData.data?.transmissao === true;
  const campaignTemplate =
    channelData.data?.modelos.find(
      (m) => m.name === campaign.provider_template_name && m.language === campaign.provider_template_language,
    ) ?? null;
  const broadcastVariables = variaveisParaOBroadcast(campaignTemplate, campaign.provider_template_variables);
  const effectiveSpeed: Velocidade = !isOfficial
    ? "gradual"
    : speed === "transmissao" && !numberBroadcast && !channelData.isLoading
      ? "rapida"
      : speed;
  const inBroadcastMode = effectiveSpeed === "transmissao";
  const broadcastBlocked = inBroadcastMode && variaveisQueImpedemOBroadcast(broadcastVariables).length > 0;
  // The provider already has the list: speed can no longer change (the route rejects it).
  const listDelivered = !!campaign.provider_broadcast_id;

  const finished = campaign.status === "completed" || campaign.status === "cancelled";
  if (finished) return null;

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="font-medium">{t("This campaign's pace")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Blank uses the number's pace (Connections › Send protection). Whatever you set here can only make it slower.",
          )}
        </p>
      </div>
      <VelocidadeDaCampanha
        valor={effectiveSpeed}
        onChange={setSpeed}
        ehOficial={isOfficial}
        nome="r-velocidade"
        desabilitado={listDelivered}
        transmissao={numberBroadcast ? { variaveis: broadcastVariables } : null}
      />
      {listDelivered && (
        <p className="text-sm text-muted-foreground" data-testid="broadcast-entregue">
          {t("The list has already been delivered to the provider by broadcast. To stop sending, cancel the campaign.")}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {effectiveSpeed === "gradual" && (
          <PacingField
            id="r-intervalo"
            rotulo={t("Minimum interval between messages (seconds)")}
            valor={interval}
            onChange={campaignSetInterval}
          />
        )}
        {!inBroadcastMode && (
          <PacingField
            id="r-dia"
            rotulo={t("Maximum per day")}
            valor={dailyCap}
            onChange={setDailyCap}
          />
        )}
        {!inBroadcastMode && (
          <PacingField
            id="r-hora"
            rotulo={t("Maximum per hour")}
            valor={hourlyCap}
            onChange={setHourlyCap}
          />
        )}
        {/* In fast mode, without the interval, the caps already fill the entire row. */}
        {effectiveSpeed === "gradual" && <div />}
        <PacingField
          id="r-inicio"
          rotulo={t("Send only starting at (time)")}
          valor={start}
          onChange={setStart}
        />
        <PacingField
          id="r-fim"
          rotulo={t("Stop sending at (time)")}
          valor={end}
          onChange={setEnd}
        />
      </div>
        {/* An approved template is sent as the platform approved it: never split. */}
      {!isOfficial && (
        <div className="flex items-start gap-3">
          <Switch id="r-baloes" checked={inBubbles} onCheckedChange={setInBubbles} />
          <div className="space-y-1">
            <Label htmlFor="r-baloes">{t("Split the message into bubbles, one per paragraph")}</Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "Up to 3 bubbles per person; anything beyond that goes in the last one. Each bubble counts toward the number's daily limit.",
              )}
            </p>
          </div>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          disabled={edit.isPending || broadcastBlocked}
          onClick={() =>
            edit.mutate({
  // The interval does not apply in fast mode: the burst has its own spacing.
  // In broadcast mode the screen does not offer the campaign maximums:
              intervalo_segundos: effectiveSpeed === "gradual" ? toNumber(interval) : null,
              ...(isOfficial && !listDelivered ? { velocidade: effectiveSpeed } : {}),
              teto_diario: inBroadcastMode ? null : toNumber(dailyCap),
              teto_horario: inBroadcastMode ? null : toNumber(hourlyCap),
              janela_inicio_hora: toNumber(start),
              janela_fim_hora: toNumber(end),
              ...(isOfficial ? {} : { split_messages: inBubbles }),
            })
          }
        >
          {edit.isPending ? t("Saving…") : t("Save pace")}
        </Button>
        {edit.isSuccess && !edit.isPending && (
          <span className="text-sm text-success-fg">{t("Pace saved.")}</span>
        )}
      </div>
    </Card>
  );
}

function PacingField({
  id,
  rotulo: label,
  valor: value,
  onChange,
}: {
  id: string;
  rotulo: string;
  valor: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={0}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** `null` becomes an empty field — and an empty field becomes `null`, meaning "herda o número". */
function text(value: number | null): string {
  return value === null || value === undefined ? "" : String(value);
}

function toNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function MetricValue({ titulo: title, valor: value }: { titulo: string; valor: number }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className="text-2xl font-semibold">{value}</p>
    </Card>
  );
}

const ACTION_LABEL: Record<AcaoDeCampanha, string> = {
  preparar: "Prepare list",
  iniciar: "Start sending",
  agendar: "Schedule",
  pausar: "Pause",
  retomar: "Resume",
  cancelar: "Cancel campaign",
  duplicar: "Duplicate",
  testar: "Send test",
};

const RECIPIENT_LABEL: Record<string, string> = {
  pending: "In queue",
  queued: "In queue",
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  replied: "Replied",
  failed: "Failed",
  skipped: "Off the list",
  cancelled: "Canceled",
  opted_out: "Asked to stop",
};

function reasonLabel(reason: string | null): string {
  if (!reason) return "Off the list";
  return (TEXTO_DA_EXCLUSAO as Record<string, string>)[reason] ?? reason;
}
