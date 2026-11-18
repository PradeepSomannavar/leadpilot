"use client";
/**
 * Editar o rascunho (Spec 12 §6).
 *
 * ═══ Por que esta tela é obrigatória, e não um luxo ═══
 *
 * Sem ela, um erro de digitação no texto não tinha conserto: a API aceitava o
 * PATCH, mas nenhuma tela o oferecia, e duplicar não resolvia — a cópia também
 * não podia ser editada. O caminho real era recriar a campanha do zero, com o
 * público e o ritmo de novo. Medido em produção, no dia em que a feature subiu.
 *
 * ═══ O que esta tela NÃO faz ═══
 *
 * Não edita campanha que já foi preparada. Depois do snapshot, cada destinatário
 * carrega o texto congelado com que vai receber, e trocar a campanha ali faria a
 * tela mostrar uma coisa e a fila enviar outra. Para mexer no conteúdo é preciso
 * voltar ao rascunho — e isso só vale enquanto nada saiu. O RITMO é a exceção, e
 * ele se edita na própria tela de detalhe, com a campanha em pé.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  useCampanha,
  useEditarCampanha,
  useModelosDaCampanha,
  usePreviaDaAudiencia,
} from "@/hooks/campanhas/useCampanhas";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { useAgentesPublicados, useEtapas, useFunis } from "@/hooks/campanhas/useDestinoDaCampanha";
import { PreviaComValores } from "@/components/variaveis/PreviaComValores";
import { SeletorDeVariavel } from "@/components/variaveis/SeletorDeVariavel";

import {
  ModeloDaCampanha,
  variaveisIncompletas,
  type EscolhaDoModelo,
} from "../../_components/ModeloDaCampanha";

export function EditarCampanha({ id }: { id: string }) {
  const t = useT();
  const router = useRouter();
  const campanha = useCampanha(id);
  const canais = useChannelSessions();
  const salvar = useEditarCampanha(id);
  const previa = usePreviaDaAudiencia();

  const [nome, setNome] = useState("");
  const [canal, setCanal] = useState("");
  const [baseLegal, setBaseLegal] = useState<"consent" | "legitimate_interest">("consent");
  const [liaRef, setLiaRef] = useState("");
  const [comAlgumaTag, setComAlgumaTag] = useState("");
  const [semTags, setSemTags] = useState("");
  const [semInteracao, setSemInteracao] = useState("");
  const [limite, setLimite] = useState("100");
  const [texto, setTexto] = useState("");
  const [funil, setFunil] = useState("");
  const [etapa, setEtapa] = useState("");
  const [agente, setAgente] = useState("");
  const [carregado, setCarregado] = useState(false);
  const [modelo, setModelo] = useState<EscolhaDoModelo | null>(null);

  const funis = useFunis();
  const etapas = useEtapas(funil || null);
  const agentes = useAgentesPublicados();

  // Uma carga só: depois disso quem manda é o que a pessoa está digitando. Sem
  // a trava, o `refetchInterval` do detalhe apagaria a edição em andamento.
  useEffect(() => {
    const c = campanha.data;
    if (!c || carregado) return;
    const f = (c.audience_filter ?? {}) as Record<string, unknown>;
    setNome(c.name);
    setCanal(c.channel_session_id);
    setBaseLegal(c.base_legal === "legitimate_interest" ? "legitimate_interest" : "consent");
    setLiaRef(c.lia_ref ?? "");
    setComAlgumaTag(juntar(f.com_alguma_tag));
    setSemTags(juntar(f.sem_tags));
    setSemInteracao(f.sem_interacao_ha_dias == null ? "" : String(f.sem_interacao_ha_dias));
    setLimite(f.limite == null ? "100" : String(f.limite));
    setTexto(c.message_body ?? "");
    setModelo(
      c.provider_template_name && c.provider_template_language
        ? {
            name: c.provider_template_name,
            language: c.provider_template_language,
            variables: c.provider_template_variables ?? {},
          }
        : null,
    );
    setFunil(c.pipeline_id ?? "");
    setEtapa(c.stage_id ?? "");
    setAgente(c.agent_id ?? "");
    setCarregado(true);
  }, [campanha.data, carregado]);

  const filtro = useMemo(
    () => ({
      com_alguma_tag: listar(comAlgumaTag),
      sem_tags: listar(semTags),
      sem_interacao_ha_dias: semInteracao ? Number(semInteracao) : null,
      limite: Number(limite) || 100,
    }),
    [comAlgumaTag, semTags, semInteracao, limite],
  );

  const temCriterio =
    filtro.com_alguma_tag.length > 0 ||
    filtro.sem_tags.length > 0 ||
    filtro.sem_interacao_ha_dias !== null;

  // O que o número escolhido aceita: texto livre (QR) ou modelo aprovado (oficial).
  // Antes dos retornos de carregamento: hook não pode ser condicional.
  const doCanal = useModelosDaCampanha(canal);

  if (campanha.isLoading || !carregado) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const c = campanha.data;
  if (!c) {
    return (
      <div className="p-6">
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Could not load the campaign.")}</p>
        </Card>
      </div>
    );
  }

  if (c.status !== "draft") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Edit campaign")}</h1>
        <Card className="space-y-3 p-4">
          <p className="text-sm">
            {t(
              "This campaign has already been prepared: each person on the list has the text they'll receive saved. To change the text or the audience, turn the campaign back into a draft — this discards the built list.",
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("You adjust the pace right on the campaign's own screen, without discarding anything.")}
          </p>
          <Button variant="outline" onClick={() => router.push(`/app/campaigns/${id}`)}>
            {t("Back to the campaign")}
          </Button>
        </Card>
      </div>
    );
  }

  const ehOficial = doCanal.data?.modo === "template";
  const providerDoCanal = (canais.data ?? []).find((c) => c.id === canal)?.provider ?? null;
  const modeloEscolhido =
    modelo && doCanal.data
      ? (doCanal.data.modelos.find(
          (m) => m.name === modelo.name && m.language === modelo.language,
        ) ?? null)
      : null;
  const modeloPronto =
    modelo !== null &&
    modeloEscolhido !== null &&
    variaveisIncompletas(modeloEscolhido, modelo.variables).length === 0;

  const podeSalvar =
    nome.trim() !== "" &&
    canal !== "" &&
    (ehOficial ? modeloPronto : texto.trim() !== "") &&
    temCriterio &&
    (baseLegal !== "legitimate_interest" || liaRef.trim() !== "");

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Edit campaign")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("While it's a draft, everything can change. Once prepared, only the pace can.")}
        </p>
      </header>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Information")}</h2>
        <div className="space-y-2">
          <Label htmlFor="e-nome">{t("Campaign name")}</Label>
          <Input id="e-nome" value={nome} onChange={(e) => setNome(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="e-canal">{t("Send via the number")}</Label>
          <select
            id="e-canal"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={canal}
            onChange={(e) => {
              setCanal(e.target.value);
              // Cada número tem os próprios modelos: o escolhido no outro não vale aqui.
              setModelo(null);
            }}
          >
            {(canais.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {channelLabel(s, t)}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("Legal basis for the send")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="e-base-legal"
              checked={baseLegal === "consent"}
              onChange={() => setBaseLegal("consent")}
            />
            {t("Consent — these people asked to receive")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="e-base-legal"
              checked={baseLegal === "legitimate_interest"}
              onChange={() => setBaseLegal("legitimate_interest")}
            />
            {t("Legitimate interest — with assessment (LIA) on record")}
          </label>
          {baseLegal === "legitimate_interest" && (
            <div className="space-y-2">
              <Label htmlFor="e-lia">{t("Assessment reference (LIA)")}</Label>
              <Input id="e-lia" value={liaRef} onChange={(e) => setLiaRef(e.target.value)} />
            </div>
          )}
        </fieldset>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Audience")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="e-com-tags">{t("With any of these tags")}</Label>
            <Input
              id="e-com-tags"
              value={comAlgumaTag}
              onChange={(e) => setComAlgumaTag(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-sem-tags">{t("Without any of these tags")}</Label>
            <Input
              id="e-sem-tags"
              value={semTags}
              onChange={(e) => setSemTags(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-silencio">{t("Hasn't talked to us in (days)")}</Label>
            <Input
              id="e-silencio"
              type="number"
              min={1}
              value={semInteracao}
              onChange={(e) => setSemInteracao(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-limite">{t("Maximum contacts in this campaign")}</Label>
            <Input
              id="e-limite"
              type="number"
              min={1}
              value={limite}
              onChange={(e) => setLimite(e.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={!temCriterio || previa.isPending}
            onClick={() =>
              previa.mutate({
                audience_filter: filtro,
                message_body: ehOficial ? "" : texto,
                campaign_id: id,
                ...(ehOficial && modelo
                  ? {
                      modelo: {
                        channel_session_id: canal,
                        name: modelo.name,
                        language: modelo.language,
                        variables: modelo.variables,
                      },
                    }
                  : {}),
              })
            }
          >
            {previa.isPending ? t("Counting…") : t("See how many people")}
          </Button>
          {previa.data && (
            <p className="text-sm">
              <strong>{previa.data.elegiveis}</strong> {t("can receive")}
              {previa.data.excluidos > 0 ? ` · ${previa.data.excluidos} ${t("are left out")}` : ""}
            </p>
          )}
          {previa.data?.truncado && (
            <p className="text-sm text-amber-600">
              {t(
                "The selection hit this preview's 20,000-deal cap — the list may be incomplete. Narrow the filter to see the whole set.",
              )}
            </p>
          )}
        </div>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Whoever replies")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Blank keeps everything as it is today: the card is created in the number's pipeline, and whoever handles it is the agent published on it.",
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="e-funil">{t("Becomes a card in the pipeline")}</Label>
            <select
              id="e-funil"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={funil}
              onChange={(ev) => {
                setFunil(ev.target.value);
                setEtapa("");
              }}
            >
              <option value="">{t("Number's pipeline (default)")}</option>
              {(funis.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-etapa">{t("In the stage")}</Label>
            <select
              id="e-etapa"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={etapa}
              onChange={(ev) => setEtapa(ev.target.value)}
              disabled={!funil}
            >
              <option value="">{t("Pipeline's first stage")}</option>
              {(etapas.data ?? [])
                .filter((x) => !x.is_won && !x.is_lost)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="e-agente">{t("Who handles the reply")}</Label>
          <select
            id="e-agente"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={agente}
            onChange={(ev) => setAgente(ev.target.value)}
          >
            <option value="">{t("Agent published on the number (default)")}</option>
            {(agentes.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Message")}</h2>
        {ehOficial ? (
          <ModeloDaCampanha
            channelSessionId={canal}
            provider={providerDoCanal}
            valor={modelo}
            onChange={setModelo}
          />
        ) : (
          <>
            <Textarea
              rows={6}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              aria-label={t("Message text")}
            />
            <PreviaComValores texto={texto} fonte="campanha" />
            <SeletorDeVariavel
              fonte="campanha"
              onInserir={(token) => setTexto((atual) => `${atual}${token}`)}
            />
            <p className="text-sm text-muted-foreground">{t('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')}</p>
          </>
        )}
      </Card>

      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => router.push(`/app/campaigns/${id}`)}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={!podeSalvar || salvar.isPending}
          onClick={async () => {
            await salvar.mutateAsync({
              name: nome.trim(),
              channel_session_id: canal,
              ...(ehOficial && modelo
                ? {
                    message_mode: "template",
                    provider_template_name: modelo.name,
                    provider_template_language: modelo.language,
                    provider_template_variables: modelo.variables,
                  }
                : { message_body: texto.trim() }),
              base_legal: baseLegal,
              lia_ref: liaRef.trim() || null,
              audience_filter: filtro,
              pipeline_id: funil || null,
              stage_id: etapa || null,
              agent_id: agente || null,
            });
            router.push(`/app/campaigns/${id}`);
          }}
        >
          {salvar.isPending ? t("Saving…") : t("Save changes")}
        </Button>
      </div>
    </div>
  );
}

function listar(bruto: string): string[] {
  return bruto
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function juntar(valor: unknown): string {
  return Array.isArray(valor) ? valor.filter((v) => typeof v === "string").join(", ") : "";
}
