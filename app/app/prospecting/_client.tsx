"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { randomId } from "@/lib/random-id";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { useT } from "@/hooks/i18n/useT";
import {
  problemaNoTextoDaSaidaNoIdioma,
  rodapeDeSaida,
  TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA,
  textoDaSaidaEfetivo,
} from "@/lib/prospecting/rodape-de-saida";
import {
  RAZAO_NAO_SELECIONADA,
  OFERTAS_DA_CAMPANHA,
  ROTULOS_DAS_OFERTAS,
  TAMANHO_MAXIMO_DO_BRIEFING,
  TAMANHO_MINIMO_DO_BRIEFING,
  campaignConfigSchema,
  etiquetasDoNicho,
  problemaNasEtiquetas,
  safePublicLink,
  type CampaignConfig,
  type Prospect,
} from "@/lib/prospecting/schema";
import { normalizarTags } from "@/lib/contacts/tag-normalizada";
import { ProspectingAgentBuilder, type CreatedProspectingAgent } from "./_create-agent";
import { AuditoriaDoCandidato, type PreviaDaAbordagem } from "./_auditoria-site";
import { BaixarLista } from "./_baixar-lista";
import type { ProspectingAgentSetupInput } from "@/lib/prospecting/agent-setup-schema";
import { TETO_DIARIO_DE_MIDIA_POR_NUMERO } from "@/lib/prospecting/midia-da-abordagem";
import type { PersonalizacaoProspeccao } from "@/lib/prospecting/personalizar";
import {
  pontuarCandidato,
  type OfertaDaCampanha,
} from "@/lib/prospecting/estrategia-site";
import { precisaDeRede, siteEfetivo } from "@/lib/prospecting/site-efetivo";
import { arquivadaEm, campanhasVisiveis } from "@/lib/prospecting/arquivamento";
import { opcoesDoPreparo } from "@/lib/prospecting/opcoes-do-preparo";
import { previaPorGerar, previaValida } from "@/lib/prospecting/previa";

/** Uma linha que a importação recusou — o número é o da planilha (1 = cabeçalho). */
type RecusadaDaLinha = { linha: number; motivo: string; telefone?: string | null; detalhe?: string };

/** `planilha` é o nome que a 1.95.0 gravou nas campanhas importadas antes do #3724. */
const ehImportada = (origem: string | undefined) => origem === "importacao" || origem === "planilha";

type Campaign = {
  id: string;
  name: string;
  status: string;
  search_status: string;
  error: string | null;
  config: CampaignConfig | null;
  // `origem: "importacao"` marca a campanha importada de uma lista própria (sem busca no Maps).
  search: ({ niche: string; location?: string; origem?: string } & Record<string, unknown>) | null;
  result_count: number;
  skipped_count: number;
  cost_usd: string | null;
  next_send_at: string;
  /**
   * O NÚMERO desta campanha (#3896). Duas campanhas em conexões diferentes
   * rodam juntas, então a conexão deixa de ser dedutível: sem ela no cartão,
   * duas campanhas "Em andamento" parecem a mesma coisa repetida.
   */
  channel_session_id: string | null;
};
type Candidate = {
  id: string;
  campaign_id: string;
  data: Prospect;
  selected?: boolean;
  status?: string;
  /**
   * Quando a abordagem foi TENTADA (#4360). É o que separa "está na fila" de
   * "já foi abordada" quando o status voltou para `queued` depois de uma falha:
   * a empresa que já recebeu mensagem não entra no CSV da lista.
   */
  attempted_at?: string | null;
  phone?: string | null;
  lead_id?: string | null;
  progress: string;
  message_status: string | null;
  error: string | null;
  conversation_id: string | null;
  automatic_sends?: number;
  exit_offered_at?: string | null;
  is_blocked?: boolean | null;
};
type State = {
  configured: boolean;
  campaigns: Campaign[];
  candidates: Candidate[];
  agents: { id: string; name: string }[];
  /** Existe um agente padrão da organização para escrever a prévia de campanha sem agente. */
  previa_padrao?: boolean;
  personalizacao: PersonalizacaoProspeccao;
  channels: {
    id: string;
    display_name: string | null;
    phone_number: string | null;
    status: string;
  }[];
  stages: { id: string; name: string; pipeline_id: string; pipeline_name: string }[];
  organization_locale?: string | null;
};
const labels: Record<string, string> = {
  draft: "Prepare campaign",
  running: "In progress",
  paused: "Paused",
  completed: "Outreach completed",
  starting: "Starting search",
  succeeded: "Search completed",
  failed: "Review error",
  unknown: "Search without confirmation",
  new: "Found",
  queued: "In queue",
  sending: "Preparing outreach",
  sent: "Contacted",
  skipped: "Not contacted",
  replied: "Replied",
  qualified: "Qualified",
};
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const emptyConfig: CampaignConfig = {
  agent_id: "",
  channel_session_id: "",
  pipeline_id: "",
  stage_id: "",
  qualified_stage_id: "",
  instruction: "",
  qualification: "",
  ofertas: ["site"],
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "",
  // Campanha nova nasce no modo recomendado; a configuração já gravada manda no que existe.
  funnel_entry: "on_send",
  // A saída é oferecida na primeira mensagem por padrão; config gravada antes desta chave
  // segue igual.
  exit_offer: "first_message",
};
/** Campanhas que o preparo automático atende (`prepararCandidatos`). */
const STATUS_COM_PREPARO = new Set(["draft", "running", "paused"]);
const TRECHO_DA_PREVIA = 140;

/**
 * A campanha tem agente configurado a ponto de o servidor gerar prévia? É o MESMO
 * `safeParse` que `gerarPreviaDoCandidato` faz: a tela só promete "Gerando
 * prévia…" onde o servidor de fato vai gerar: com agente na campanha, ou com o agente padrão da organização.
 */
function campanhaGeraPrevia(c: Campaign, previaPadrao: boolean): boolean {
  if (!opcoesDoPreparo(c.search).gerarPrevia) return false;
  return campanhaPodeGerarPrevia(c, previaPadrao);
}

/**
 * Há agente com que gerar a prévia À MÃO (botão "Prévia da abordagem")? É o que
 * `prever_abordagem` exige no servidor: o agente da campanha ou o padrão da
 * organização. O interruptor "Gerar a prévia" decide só o automático — desligado,
 * o botão continua valendo (doc 163, B: quem quiser a prévia a gera por ele).
 */
function campanhaPodeGerarPrevia(c: Campaign, previaPadrao: boolean): boolean {
  // Campanha sem agente (busca nova) também gera: o servidor usa o agente PADRÃO
  // da organização (`config-padrao.ts`) — se existe um (`previa_padrao`).
  return previaPadrao || (!!c.config && campaignConfigSchema.safeParse(c.config).success);
}

/** Campanha em que o servidor ainda trabalha: busca no provedor ou envio em curso (o mesmo corte do worker). */
function campanhaEmAndamento(c: Campaign): boolean {
  return c.status === "running" || c.search_status === "starting" || c.search_status === "running";
}

/**
 * Ainda há o que o preparo automático faz — site por verificar ou prévia por
 * gerar? Governa o recarregamento: enquanto houver, a lista se completa sozinha;
 * quando os dois zeram, o polling PARA (recarregar a cada 10 s para sempre seria
 * tráfego sem leitor). Só entram as empresas marcadas de campanhas que o servidor
 * atende — desmarcada e campanha concluída nunca zerariam.
 */
function algoPorPreparar(estado: State, agoraIso: string): boolean {
  const atendidas = new Map(
    estado.campaigns
      .filter((c) => STATUS_COM_PREPARO.has(c.status))
      .map(
        (c) =>
          [
            c.id,
            {
              avalia: opcoesDoPreparo(c.search).avaliarSite,
              gera: campanhaGeraPrevia(c, estado.previa_padrao === true),
            },
          ] as const,
      ),
  );
  return estado.candidates.some((c) => {
    const campanha = atendidas.get(c.campaign_id);
    if (campanha === undefined || c.selected === false) return false;
    if (campanha.avalia && precisaDeRede(c.data, agoraIso)) return true;
    return (
      campanha.gera &&
      previaPorGerar({ data: c.data, status: c.status ?? c.progress, selected: c.selected }, agoraIso)
    );
  });
}

/** O resultado do preparo na linha: o trecho da prévia, ou o que falta para ela sair. */
function PreviaNaLinha({
  candidato,
  temAgente,
  previaDesligada,
  agoraIso,
}: {
  candidato: Candidate;
  temAgente: boolean;
  /** O interruptor "Gerar a prévia" desta busca está desligado: ninguém a gera sozinho. */
  previaDesligada: boolean;
  agoraIso: string;
}) {
  const t = useT();
  const pronta = previaValida(candidato.data);
  if (pronta) {
    const trecho =
      pronta.texto.length > TRECHO_DA_PREVIA
        ? `${pronta.texto.slice(0, TRECHO_DA_PREVIA).trimEnd()}…`
        : pronta.texto;
    return (
      <p className="mt-2 text-xs text-muted-foreground" title={pronta.texto}>
        {trecho}
      </p>
    );
  }
  if (candidato.selected === false) return null;
  if (previaDesligada)
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {t("Preview off for this search: the agent writes the message at send time.")}
      </p>
    );
  if (!temAgente)
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {t("Preview: choose the agent in step 2")}
      </p>
    );
  // Guardada, mas a auditoria em que se apoiava mudou: o servidor não a refaz
  // sozinho (custa IA), então avisar é melhor que parecer "gerando" para sempre.
  if (candidato.data.previa)
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {t("Preview outdated: the website was checked again. Open View details and generate another one.")}
      </p>
    );
  const status = candidato.status ?? candidato.progress;
  if (previaPorGerar({ data: candidato.data, status, selected: candidato.selected }, agoraIso))
    return <p className="mt-2 text-xs text-muted-foreground">{t("Generating preview…")}</p>;
  return null;
}

export function ProspectingClient() {
  const t = useT();
  // A régua da leitura (contador, score, veredito da linha) usa o MESMO relógio
  // desta renderização: o veredito efetivo é puro, não faz sentido calcular com
  // instantes diferentes na mesma tela.
  const agora = new Date().toISOString();
  // Ordenação da fila: recentes (padrão) ou score (spec 24). Antes da query:
  // o `queryKey` lê o valor no render.
  const [ordenar, setOrdenar] = useState<"" | "score">("");
  const query = useQuery({
    queryKey: ["prospecting", ordenar],
    queryFn: async () =>
      (
        await apiClient.get<{ data: State }>(
          `/api/v1/prospecting${ordenar === "score" ? "?ordenar=score" : ""}`,
        )
      ).data,
    // A fila se completa sozinha enquanto o preparo automático tiver o que fazer
    // (site por verificar OU prévia por gerar); com os dois zerados, o polling
    // para — recarregar a cada 10s para sempre seria tráfego sem leitor.
    // Busca ou envio em andamento também recarrega: a busca nova começa com a
    // lista VAZIA, e sem isto a tela ficava em "0 empresas" até o F5.
    refetchInterval: (consulta) => {
      const estado = consulta.state.data as State | undefined;
      if (!estado) return false;
      return estado.campaigns.some(campanhaEmAndamento) ||
        algoPorPreparar(estado, new Date().toISOString())
        ? 10000
        : false;
    },
  });
  const data = query.data;
  const searchAttempt = useRef<{ fingerprint: string; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A campanha que ocupa o número (409 `prospecting_channel_busy`, #3896). Só
  // aparece enquanto o aviso na tela for o DELA — `aviso` amarra os dois, e
  // qualquer outro `setError` a esconde sem precisar limpá-la em cada caminho.
  const [ocupante, setOcupante] = useState<{ id: string; aviso: string } | null>(null);
  // O AGENTE a corrigir quando a recusa é dele (issue #4118). Mesmo contrato do
  // `ocupante`: `aviso` amarra o botão à frase, e qualquer outro `setError` o
  // esconde sem limpar estado em cada caminho. Antes, o aviso mandava publicar o
  // agente "com a ferramenta e acesso ao funil" e deixava a pessoa procurando o
  // agente na lista.
  const [agenteDoAviso, setAgenteDoAviso] = useState<{ id: string; aviso: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [settings, setSettings] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [niche, setNiche] = useState("");
  const [location, setLocation] = useState("");
  const [limit, setLimit] = useState(20);
  const [budget, setBudget] = useState(1);
  const [enrich, setEnrich] = useState(true);
  const [avaliarSite, setAvaliarSite] = useState(true);
  const [gerarPrevia, setGerarPrevia] = useState(true);
  // Segunda porta de entrada: a lista própria do operador (planilha .csv/.xlsx).
  const [aba, setAba] = useState<"maps" | "csv">("maps");
  const importAttempt = useRef<{ fingerprint: string; id: string } | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [arquivoKey, setArquivoKey] = useState(0);
  const [nomeDaLista, setNomeDaLista] = useState("");
  const [nichoDaLista, setNichoDaLista] = useState("");
  const [origemDaLista, setOrigemDaLista] = useState("");
  const [avaliarSiteLista, setAvaliarSiteLista] = useState(true);
  const [gerarPreviaLista, setGerarPreviaLista] = useState(true);
  const [resumoDaImportacao, setResumoDaImportacao] = useState<string | null>(null);
  // A prévia (conferir antes de importar) e o resultado da importação compartilham a lista de
  // recusadas: as duas mostram a mesma coisa, linha e motivo.
  const [previaDaLista, setPreviaDaLista] = useState<{
    entram: number;
    fora: number;
    total: number;
  } | null>(null);
  const [recusadasDaImportacao, setRecusadasDaImportacao] = useState<RecusadaDaLinha[]>([]);
  // O texto digitado no campo de etiquetas, cru: a lista normalizada não pode ser o valor do
  // campo, senão a vírgula que o operador acabou de digitar some e ele não consegue pôr a segunda.
  // Um texto por campanha: guardar um só apagaria o aviso de A ao digitar em B e voltar.
  const [tagsDigitadas, setTagsDigitadas] = useState<Record<string, string>>({});
  const [campaignDrafts, setCampaignDrafts] = useState<Record<string, CampaignConfig>>({});
  const [manualCampaigns, setManualCampaigns] = useState<Record<string, boolean>>({});
  const [createdAgents, setCreatedAgents] = useState<{ id: string; name: string }[]>([]);
  // As desmarcadas ficam escondidas por padrão; este botão só decide se aparecem.
  const [mostrarDesmarcadas, setMostrarDesmarcadas] = useState(false);
  // #4359: a lista principal esconde as arquivadas; este interruptor as traz de
  // volta — sem ele, "arquivar" viraria "perder de vista".
  const [verArquivadas, setVerArquivadas] = useState(false);
  const [confirmandoExclusao, setConfirmandoExclusao] = useState(false);
  // Revisão do formulário de personalização: remonta com os valores gravados
  // a cada save (sem effect e sem sobrescrever o que está digitado no refetch).
  const [formRev, setFormRev] = useState(0);
  const personalizacaoInicial = data?.personalizacao ?? null;
  // Edição do ritmo de uma campanha PAUSADA; vale para uma campanha por vez.
  const [ritmo, setRitmo] = useState<{
    campaignId: string;
    daily_limit: number;
    interval_minutes: number;
  } | null>(null);
  // Edição da instrução e dos critérios de uma campanha PAUSADA (#4570). Uma campanha por
  // vez, e a confirmação é da TELA porque o texto vale para as próximas abordagens.
  const [briefing, setBriefing] = useState<{
    campaignId: string;
    instruction: string;
    qualification: string;
    ofertas: OfertaDaCampanha[];
  } | null>(null);
  const [confirmandoBriefing, setConfirmandoBriefing] = useState(false);
  const campaign = data?.campaigns.find((c) => c.id === selected) ?? data?.campaigns[0];
  // #4359: a lista principal e o filtro das arquivadas são as duas metades do MESMO
  // conjunto. Uma campanha arquivada sai da principal e aparece no filtro — nunca
  // some das duas. A seleção acima continua olhando TODAS: quem arquivou com o
  // cartão aberto vê o próprio cartão, com o aviso de que ele saiu da lista.
  const campanhasDaLista = campanhasVisiveis(data?.campaigns ?? [], verArquivadas);
  const quantasArquivadas = (data?.campaigns ?? []).filter(
    (c) => arquivadaEm(c.config) !== null,
  ).length;
  // A stored config is frozen by activation; unsaved choices belong to one campaign.
  const configGuardada =
    campaign?.config ?? (campaign && campaignDrafts[campaign.id]) ?? emptyConfig;
  // Campanha ainda sem configuração gravada: as etiquetas do contato vêm pré-preenchidas com o
  // nicho da busca (spec 27), e é esse valor que o "Iniciar" manda. Campanha já gravada fica
  // como está, e um rascunho que o operador já mexeu também.
  const config: CampaignConfig =
    campaign && !campaign.config && configGuardada.contact_tags === undefined
      ? {
          ...configGuardada,
          contact_tags: etiquetasDoNicho(campaign.search?.niche ?? ""),
        }
      : configGuardada;
  const textoDasEtiquetas =
    (campaign && tagsDigitadas[campaign.id]) ?? (config.contact_tags ?? []).join(", ");
  const etiquetasComProblema = problemaNasEtiquetas(textoDasEtiquetas);
  // O texto da saída (#4370) é validado no IDIOMA da instalação: o schema recusa
  // o texto sem NENHUMA palavra de saída, mas só aqui se sabe qual palavra a
  // pessoa daqui responde (PARAR em pt-BR, BAJA em espanhol). Recusar antes de
  // enviar é o que impede a tela de prometer uma saída que o detector não pega.
  const problemaDoTextoDaSaida = problemaNoTextoDaSaidaNoIdioma(
    config.texto_da_saida,
    data?.organization_locale,
  );
  // "Configurada" é a campanha que TEM agente escolhido. Config parcial salva
  // pelo meio (instrução/qualificação sem agente) NÃO trava a etapa 2: medido na
  // VPS, 3 rascunhos assim ficavam sem como ser iniciados.
  const configCompleta = campaign?.config?.agent_id ? campaign.config : null;
  const funil = config.pipeline_id;
  const manual = !!campaign && (manualCampaigns[campaign.id] || !!configCompleta);
  const agents = [
    ...new Map(
      [...(data?.agents ?? []), ...createdAgents].map((agent) => [agent.id, agent]),
    ).values(),
  ];
  function setConfig(update: CampaignConfig | ((previous: CampaignConfig) => CampaignConfig)) {
    if (!campaign || configCompleta) return;
    setCampaignDrafts((drafts) => ({
      ...drafts,
      [campaign.id]:
        typeof update === "function" ? update(drafts[campaign.id] ?? emptyConfig) : update,
    }));
  }
  async function selectCreatedAgent(
    campaignId: string,
    result: CreatedProspectingAgent,
    setup: Omit<
      ProspectingAgentSetupInput,
      "request_id" | "campaign_id" | "enable_router_continuity"
    >,
  ) {
    setCreatedAgents((current) => [
      ...current.filter((agent) => agent.id !== result.agent.id),
      result.agent,
    ]);
    setCampaignDrafts((drafts) => ({
      ...drafts,
      [campaignId]: {
        ...(drafts[campaignId] ?? emptyConfig),
        agent_id: result.agent.id,
        channel_session_id: setup.channel_session_id,
        pipeline_id: setup.pipeline_id,
        stage_id: setup.stage_id,
        qualified_stage_id: setup.qualified_stage_id,
        instruction: setup.instruction,
        qualification: setup.qualification,
      },
    }));
    setManualCampaigns((current) => ({ ...current, [campaignId]: false }));
    await query.refetch();
    setNotice(
      `${t("Agent published and selected.")} ${result.model_label}. ${t("Review the pace and start the campaign when you're ready.")}`,
    );
  }
  const candidates = data?.candidates.filter((c) => c.campaign_id === campaign?.id) ?? [];
  // `message` pode ser uma função que lê a resposta (o envelope `{ data }`): só o
  // "Completar fichas" precisa dela. Texto fixo segue igual para os outros botões.
  async function perform(body: unknown, message: string | ((resposta: unknown) => string)) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const resposta = await apiClient.post("/api/v1/prospecting", body);
      await query.refetch();
      setNotice(typeof message === "function" ? message(resposta) : message);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "prospecting_channel_busy") {
        const quem = e.details as { campaign_id?: unknown; campaign_name?: unknown } | undefined;
        const nome = typeof quem?.campaign_name === "string" ? quem.campaign_name : null;
        const aviso = nome
          ? `${t("This number is already in use by another running campaign.")} ${t("In use by")} "${nome}".`
          : t("This number is already in use by another running campaign.");
        setError(aviso);
        if (typeof quem?.campaign_id === "string") setOcupante({ id: quem.campaign_id, aviso });
        return false;
      }
      // A recusa do AGENTE (issue #4118): `details.agent_id` é o agente que o
      // servidor leu na versão publicada, não o que está escolhido no formulário
      // agora — se a pessoa trocou o campo depois de iniciar, o link continua
      // certo. Sem `agent_id`, o aviso é só texto, como antes.
      if (e instanceof ApiError && e.code === "prospecting_agent_incompleto") {
        const aviso = e.message;
        setError(aviso);
        const agente = (e.details as { agent_id?: unknown } | undefined)?.agent_id;
        if (typeof agente === "string") setAgenteDoAviso({ id: agente, aviso });
        return false;
      }
      setError(e instanceof Error ? e.message : t("The operation couldn't be completed."));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function abrirCampanha(id: string) {
    setSelected(id);
    setNotice(null);
    // O aviso geral não pertence a uma campanha: trocar de
    // campanha limpa o que era da anterior.
    setError(null);
    // A confirmação de exclusão vale para UMA campanha: ao trocar, ela some.
    setConfirmandoExclusao(false);
    setMostrarDesmarcadas(false);
  }
  /**
   * #4359 — ARQUIVAR/ DESARQUIVAR. Sem confirmação e sem apagar nada: é um clique
   * reversível, então o aviso basta. A frase diz o que aconteceu com o que a pessoa
   * já construiu — "arquivada" sozinho daria a impressão de exclusão, que é
   * justamente o que este gesto não é.
   */
  async function alternarArquivamento(c: Campaign) {
    const arquivada = arquivadaEm(c.config) !== null;
    await perform(
      { action: arquivada ? "desarquivar" : "arquivar", id: c.id },
      arquivada
        ? t("Campaign back on the list. Nothing it created has changed.")
        : t("Campaign archived. Deals, conversations and cost are still there."),
    );
  }
  const update = <K extends keyof CampaignConfig>(field: K, value: CampaignConfig[K]) =>
    setConfig((c) => ({ ...c, [field]: value }));
  function alternarEdicaoDoRitmo(c: Campaign) {
    if (!c.config) return;
    const { daily_limit, interval_minutes } = c.config;
    setRitmo((atual) =>
      atual?.campaignId === c.id ? null : { campaignId: c.id, daily_limit, interval_minutes },
    );
  }
  const ritmoValido =
    !!ritmo &&
    Number.isInteger(ritmo.daily_limit) &&
    ritmo.daily_limit >= 1 &&
    ritmo.daily_limit <= 50 &&
    Number.isInteger(ritmo.interval_minutes) &&
    ritmo.interval_minutes >= 5 &&
    ritmo.interval_minutes <= 1440;
  async function salvarRitmo() {
    if (!ritmo || !ritmoValido) return;
    const salvou = await perform(
      {
        action: "adjust_pace",
        id: ritmo.campaignId,
        daily_limit: ritmo.daily_limit,
        interval_minutes: ritmo.interval_minutes,
      },
      t("Pace updated. The campaign stays paused."),
    );
    if (salvou) setRitmo(null);
  }
  function alternarEdicaoDaInstrucao(c: Campaign) {
    if (!c.config) return;
    setConfirmandoBriefing(false);
    setBriefing((atual) =>
      atual?.campaignId === c.id
        ? null
        : {
            campaignId: c.id,
            instruction: c.config?.instruction ?? "",
            qualification: c.config?.qualification ?? "",
            ofertas: c.config?.ofertas ?? ["site"],
          },
    );
  }
  // O mesmo piso do `start` — o servidor recusa abaixo disso, e a tela não deve
  // deixar a pessoa descobrir isso por um 422 depois de digitar.
  const briefingValido =
    !!briefing &&
    briefing.instruction.trim().length >= TAMANHO_MINIMO_DO_BRIEFING &&
    briefing.instruction.trim().length <= TAMANHO_MAXIMO_DO_BRIEFING &&
    briefing.qualification.trim().length >= TAMANHO_MINIMO_DO_BRIEFING &&
    briefing.qualification.trim().length <= TAMANHO_MAXIMO_DO_BRIEFING &&
    briefing.ofertas.length >= 1;
  async function salvarBriefing() {
    if (!briefing || !briefingValido) return;
    const salvou = await perform(
      {
        action: "edit_briefing",
        id: briefing.campaignId,
        instruction: briefing.instruction.trim(),
        qualification: briefing.qualification.trim(),
        ofertas: briefing.ofertas,
      },
      t("Instructions and criteria updated. The campaign remains paused."),
    );
    if (salvou) {
      setBriefing(null);
      setConfirmandoBriefing(false);
    }
  }
  // O modelo é gerado aqui, no navegador: `;` e BOM UTF-8 para o Excel em português abrir
  // com acento e em colunas.
  function baixarModelo() {
    const modelo =
      "\uFEFFempresa;telefone;site;segmento;cidade;email;instagram\r\n" +
      "Padaria Exemplo;(11) 90000-0000;https://www.example.com;padaria;São Paulo;contato@example.com;https://instagram.com/exemplo\r\n";
    const url = URL.createObjectURL(new Blob([modelo], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "modelo-prospeccao.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
  // Um formulário, dois destinos: `previa=true` só confere e devolve os motivos de cada linha
  // recusada; sem ela, importa de verdade. Reaproveitar o mesmo corpo é o que garante que a
  // prévia fala do MESMO arquivo e dos MESMOS campos que o botão de importar vai mandar.
  function formularioDaLista(somentePrevia: boolean): FormData | null {
    if (!arquivo) {
      setError(t("Choose the spreadsheet file."));
      return null;
    }
    // O mesmo arquivo com os mesmos campos reaproveita o `request_id`: reenviar depois de uma
    // falha de rede não cria uma segunda campanha.
    const fingerprint = JSON.stringify([
      arquivo.name,
      arquivo.size,
      nomeDaLista,
      nichoDaLista,
      origemDaLista,
      avaliarSiteLista,
      gerarPreviaLista,
    ]);
    if (importAttempt.current?.fingerprint !== fingerprint)
      importAttempt.current = { fingerprint, id: randomId() };
    const form = new FormData();
    form.set("request_id", importAttempt.current.id);
    form.set("name", nomeDaLista);
    form.set("niche", nichoDaLista);
    form.set("origem_da_lista", origemDaLista);
    form.set("avaliar_site", String(avaliarSiteLista));
    form.set("gerar_previa", String(avaliarSiteLista && gerarPreviaLista));
    form.set("previa", String(somentePrevia));
    form.set("file", arquivo);
    return form;
  }
  async function conferirLista() {
    const form = formularioDaLista(true);
    if (!form) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreviaDaLista(null);
    setRecusadasDaImportacao([]);
    try {
      const res = await fetch("/api/v1/prospecting/importar", {
        method: "POST",
        body: form,
        credentials: "same-origin",
      });
      const corpo = (await res.json().catch(() => null)) as {
        data?: {
          previa?: true;
          entram: number;
          recusadas: RecusadaDaLinha[];
          total_recusadas: number;
          total_linhas: number;
        };
        error?: { message?: string; details?: { recusadas?: RecusadaDaLinha[] } };
      } | null;
      if (!res.ok || !corpo?.data?.previa) {
        setError(corpo?.error?.message ?? t("We couldn't check the spreadsheet."));
        setRecusadasDaImportacao(corpo?.error?.details?.recusadas ?? []);
        return;
      }
      setPreviaDaLista({
        entram: corpo.data.entram,
        fora: corpo.data.total_recusadas,
        total: corpo.data.total_linhas,
      });
      setRecusadasDaImportacao(corpo.data.recusadas);
    } catch {
      setError(t("We couldn't check the spreadsheet."));
    } finally {
      setBusy(false);
    }
  }
  async function importarPlanilha() {
    const form = formularioDaLista(false);
    if (!form) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setResumoDaImportacao(null);
    setPreviaDaLista(null);
    setRecusadasDaImportacao([]);
    try {
      const res = await fetch("/api/v1/prospecting/importar", {
        method: "POST",
        body: form,
        credentials: "same-origin",
      });
      const corpo = (await res.json().catch(() => null)) as {
        data?: {
          campaign_id: string;
          inseridos: number;
          ja_na_base: number;
          recusadas: { linha: number; motivo: string }[];
          total_recusadas: number;
        };
        error?: {
          message?: string;
          details?: { recusadas?: { linha: number; motivo: string }[] };
        };
      } | null;
      if (!res.ok || !corpo?.data) {
        setError(corpo?.error?.message ?? t("Could not import the spreadsheet."));
        setRecusadasDaImportacao(corpo?.error?.details?.recusadas ?? []);
        return;
      }
      const r = corpo.data;
      const linhas = r.inseridos + r.total_recusadas;
      // `ja_na_base` deixou de ser um saco único: cada linha que não entrou tem o motivo logo
      // abaixo, nesta mesma tela. O resumo só conta.
      setResumoDaImportacao(
        `${linhas} ${t("lines")} · ${r.inseridos} ${t("were added")} · ${r.total_recusadas} ${t("are left out")}`,
      );
      setRecusadasDaImportacao(r.recusadas);
      setSelected(r.campaign_id);
      importAttempt.current = null;
      setArquivo(null);
      setArquivoKey((k) => k + 1);
      await query.refetch();
    } catch {
      setError(t("Could not import the spreadsheet."));
    } finally {
      setBusy(false);
    }
  }
  const count = (states: string[]) => candidates.filter((c) => states.includes(c.progress)).length;
  // Ofertas e nicho da campanha para a estratégia (spec 24). Default = site.
  const ofertasDaCampanha: OfertaDaCampanha[] = campaign?.config?.ofertas ?? ["site"];
  const nichoDaCampanha = campaign?.search?.niche ?? "";
  function scoreMedio(): string {
    const valores = candidates.flatMap((c) => {
      const site = siteEfetivo(c.data, agora);
      return site
        ? [
            pontuarCandidato(
              c.data.rating,
              c.data.reviews,
              site.classe,
              ofertasDaCampanha[0] ?? "site",
              site.provisorio ?? false,
            ).valor,
          ]
        : [];
    });
    if (valores.length === 0) return "—";
    return String(Math.round(valores.reduce((a, b) => a + b, 0) / valores.length));
  }
  async function reanalisarSite(candidateId: string) {
    if (!campaign) return;
    await perform(
      { action: "reanalisar_site", id: campaign.id, candidate_ids: [candidateId] },
      t("Website reanalyzed."),
    );
  }
  async function preverAbordagem(candidateId: string): Promise<PreviaDaAbordagem | null> {
    if (!campaign) return null;
    setBusy(true);
    try {
      const res = await apiClient.post<{ data: PreviaDaAbordagem }>("/api/v1/prospecting", {
        action: "prever_abordagem",
        id: campaign.id,
        candidate_id: candidateId,
      });
      return res.data;
    } finally {
      // A2: o erro SOBE para o modal (`_auditoria-site`) — a falha da prévia não
      // é aviso da página, e virava aviso preso quando o operador trocava de
      // campanha.
      setBusy(false);
    }
  }
  const buscaConcluida = !!campaign && campaign.search_status === "succeeded";
  const noRascunho = buscaConcluida && campaign?.status === "draft";
  // Depois de iniciada, a fila só se mexe com a campanha PAUSADA: o envio não está no meio
  // de uma abordagem. Quem já foi abordado, falhou ou está sendo preparado não muda.
  const naFilaPausada = buscaConcluida && campaign?.status === "paused";
  const canSelect = noRascunho || naFilaPausada;
  const criaSoNoEnvio = campaign?.config?.funnel_entry === "on_send";
  /** Linha que a caixa pode alterar agora. Espelha as regras do servidor (`selecionarNaFila`). */
  const marcavel = (c: Candidate) => {
    // Sem WhatsApp (`lib/prospecting/whatsapp.ts`): quem tirou foi o produto, não o
    // operador — a caixa não a devolve, e o servidor a recusaria ao iniciar.
    if (c.data.whatsapp?.existe === false) return false;
    if (noRascunho) return true;
    if (c.status === "queued") return true;
    return (
      c.status === "skipped" &&
      c.selected === false &&
      c.error === RAZAO_NAO_SELECIONADA &&
      (criaSoNoEnvio || !!c.conversation_id)
    );
  };
  const elegiveis = canSelect ? candidates.filter(marcavel) : [];
  const allSelected = elegiveis.length > 0 && elegiveis.every((c) => c.selected !== false);
  // Critério do #2048, medido sobre as linhas que a caixa pode alterar agora, não a fila inteira.
  const noneSelected = elegiveis.every((c) => c.selected === false);
  const desmarcadas = candidates.filter((c) => c.selected === false);
  /** Quantas empresas MARCADAS ainda esperam a auditoria (botão "Verificar agora").
   * Só conta quem PRECISA DE REDE: quem não tem site já tem veredito derivado
   * (`siteEfetivo`), não há o que buscar, e contá-lo dava um número que nunca
   * zerava. Desmarcada não entra: ela não vai ser abordada, e a auditoria existe
   * para decidir quem abordar. */
  const pendentesDeSite = candidates.filter(
    (c) => c.selected !== false && precisaDeRede(c.data, agora),
  ).length;
  // O andamento do preparo automático, só sobre as marcadas (a desmarcada não será
  // abordada, então não entra em nenhuma das duas contas). Mesmas funções puras
  // que o servidor e o recarregamento usam.
  const temAgenteNaCampanha = !!campaign && campanhaGeraPrevia(campaign, data?.previa_padrao === true);
  const podeGerarPreviaAMao = !!campaign && campanhaPodeGerarPrevia(campaign, data?.previa_padrao === true);
  const marcadas = candidates.filter((c) => c.selected !== false);
  const opcoes = opcoesDoPreparo(campaign?.search);
  const sitesVerificados = marcadas.length - pendentesDeSite;
  // WhatsApp (`lib/prospecting/whatsapp.ts`): sobre TODAS as que têm telefone — quem não
  // tem WhatsApp sai da seleção, e é justamente ela que a conta precisa mostrar. Só
  // aparece com algum veredito: sem conexão capaz, ou com o módulo `conferir_whatsapp`
  // desligado (o padrão), "0 de N" ficaria parado para sempre.
  const comTelefone = candidates.filter((c) => !!c.data.phone);
  const whatsappVerificados = comTelefone.filter((c) => c.data.whatsapp != null).length;
  const semWhatsapp = comTelefone.filter((c) => c.data.whatsapp?.existe === false).length;
  const previasProntas = marcadas.filter((c) => previaValida(c.data)).length;
  /**
   * O que o botão "Excluir desmarcadas" realmente apaga. Espelha o `where` do servidor: sem
   * negócio nem conversa (o que já virou registro do CRM não é daqui) e só o que o operador
   * tirou. Numa campanha que criou o contato ao iniciar, toda desmarcada da fila já tem
   * conversa — e o botão não aparece, em vez de dizer "excluído" sem ter excluído nada.
   * (A linha-tomba de LGPD tem `error` nulo, então também fica de fora.)
   */
  const descartaveis = desmarcadas.filter(
    (c) =>
      !c.conversation_id &&
      !c.lead_id &&
      (c.status === "new" || (c.status === "skipped" && c.error === RAZAO_NAO_SELECIONADA)),
  );
  const visiveis =
    canSelect && !mostrarDesmarcadas ? candidates.filter((c) => c.selected !== false) : candidates;
  async function setSelection(candidateIds: string[], selected: boolean) {
    if (!campaign) return;
    await perform(
      {
        action: noRascunho ? "select" : "select_in_queue",
        id: campaign.id,
        candidate_ids: candidateIds,
        selected,
      },
      t("Queue selection updated."),
    );
  }
  async function excluirDesmarcadas() {
    if (!campaign) return;
    const excluiu = await perform(
      { action: "discard_unselected", id: campaign.id },
      t("Unchecked companies deleted."),
    );
    if (excluiu) setConfirmandoExclusao(false);
  }
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 md:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">CRM</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{t("Prospecting")}</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            {t("Find businesses, reach out gradually, and track who moves forward in the conversation.")}
          </p>
        </div>
        <Button variant="outline" onClick={() => setSettings((s) => !s)}>
          {t("Configure search")}
        </Button>
      </header>
      {(error || query.error) && (
        <div
          role="alert"
          className="rounded-lg border border-destructive p-4 text-sm text-destructive"
        >
          {error ??
            (query.error instanceof Error
              ? query.error.message
              : t("Failed to load prospecting."))}
          {error && ocupante?.aviso === error && (
            <div className="mt-2">
              <Button variant="outline" size="sm" onClick={() => abrirCampanha(ocupante.id)}>
                {t("Open that campaign")}
              </Button>
            </div>
          )}
          {error && agenteDoAviso?.aviso === error && (
            <div className="mt-2">
              {/* O CAMINHO, não só a frase: a correção fica na tela do agente, e
                  mandar "procure o agente" era metade do defeito do #4118. */}
              <Button variant="outline" size="sm" asChild>
                <Link href={`/app/ai/agents/${agenteDoAviso.id}`} data-testid="abrir-o-agente">
                  {t("Open the agent")}
                </Link>
              </Button>
            </div>
          )}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border bg-muted/30 p-3 text-sm">
          {notice}
        </div>
      )}
      {!data && !query.error && <p role="status">{t("Loading campaigns…")}</p>}
      {(settings || data?.configured === false) && (
        <Card className="p-5">
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await perform({ action: "configure", api_key: key }, t("Search key saved."))
              ) {
                setKey("");
                setSettings(false);
              }
            }}
          >
            <div className="flex-1">
              <Label htmlFor="prospecting-key">{t("Apify key")}</Label>
              <Input
                id="prospecting-key"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                required
                minLength={10}
                className="mt-2"
              />
              <p className="mt-2 text-xs text-muted-foreground">
                {t("The key is encrypted on the server. Each search has its own spending limit.")}
              </p>
            </div>
            <Button disabled={busy || !key} type="submit">
              {t("Save key")}
            </Button>
          </form>
        </Card>
      )}
      {/*
        VOZ E VOCABULÁRIO À VISTA (issue #4360). O card é da ORGANIZAÇÃO
        (`organizations.settings.prospeccao`, o mesmo PATCH
        `/api/v1/settings/prospeccao` de sempre) e morava dentro do painel que
        "Configurar busca" abre — então quem nunca clicava ali achava que
        precisava reescrever a voz a cada prospecção. Saiu do painel; a chave da
        busca continua lá. Um segundo lugar para a mesma configuração (campo
        novo, estado local) faria a voz da tela divergir da que o envio usa.
        Só aparece com `data` carregado: o formulário grava o que está na tela, e
        abrir com os campos vazios apagaria a voz salva no primeiro "Salvar".
      */}
      {data && (
        <Card className="p-5">
          <h2 className="text-lg font-semibold">{t("Voice and vocabulary")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("The voice signs the messages; the vocabulary translates the niche into its pain point.")}
          </p>
          <form
            key={formRev}
            className="mt-4 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              setNotice(null);
              try {
                const fd = new FormData(e.currentTarget);
                const texto = (name: string) =>
                  String(fd.get(name) ?? "").trim() || undefined;
                const vocabulario: Record<string, string> = {};
                for (const linha of String(fd.get("vocabulario") ?? "").split("\n")) {
                  const corte = linha.indexOf(":");
                  if (corte <= 0) continue;
                  const termo = linha.slice(0, corte).trim();
                  const valor = linha.slice(corte + 1).trim();
                  if (termo && valor) vocabulario[termo] = valor;
                }
                await apiClient.patch("/api/v1/settings/prospeccao", {
                  vendedor_nome: texto("vendedor_nome"),
                  vendedor_apresentacao: texto("vendedor_apresentacao"),
                  vendedor_diferencial: texto("vendedor_diferencial"),
                  vocabulario,
                });
                await query.refetch();
                setFormRev((r) => r + 1);
                setNotice(t("Personalization saved."));
              } catch (err) {
                setError(err instanceof Error ? err.message : t("The operation couldn't be completed."));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <Label htmlFor="prospecting-vendedor-nome">{t("Your name")}</Label>
                <Input
                  id="prospecting-vendedor-nome"
                  name="vendedor_nome"
                  defaultValue={personalizacaoInicial?.vendedor_nome ?? ""}
                  maxLength={80}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="prospecting-vendedor-apresentacao">{t("What you do")}</Label>
                <Input
                  id="prospecting-vendedor-apresentacao"
                  name="vendedor_apresentacao"
                  defaultValue={personalizacaoInicial?.vendedor_apresentacao ?? ""}
                  maxLength={300}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="prospecting-vendedor-diferencial">{t("Differentiator")}</Label>
                <Input
                  id="prospecting-vendedor-diferencial"
                  name="vendedor_diferencial"
                  defaultValue={personalizacaoInicial?.vendedor_diferencial ?? ""}
                  maxLength={300}
                  className="mt-1"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="prospecting-vocabulario">{t("Vocabulary by niche")}</Label>
              <Textarea
                id="prospecting-vocabulario"
                name="vocabulario"
                defaultValue={Object.entries(personalizacaoInicial?.vocabulario ?? {})
                  .map(([termo, valor]) => `${termo}: ${valor}`)
                  .join("\n")}
                rows={3}
                className="mt-1"
                placeholder={t("One per line — term: value")}
              />
            </div>
            <Button disabled={busy} type="submit">
              {t("Save personalization")}
            </Button>
          </form>
        </Card>
      )}
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <aside className="flex flex-col gap-5">
          <Card className="p-5">
            <h2 className="text-lg font-semibold">{t("1. Find businesses")}</h2>
            <div
              role="tablist"
              aria-label={t("How to bring in companies")}
              className="mt-3 flex gap-1 rounded-lg bg-muted p-1 text-sm"
            >
              {(
                [
                  ["maps", t("Search Google Maps")],
                  ["csv", t("Use my spreadsheet")],
                ] as const
              ).map(([id, rotulo]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`prospecting-aba-${id}`}
                  aria-selected={aba === id}
                  aria-controls={`prospecting-painel-${id}`}
                  onClick={() => setAba(id)}
                  className={`flex-1 rounded-md px-2 py-1.5 ${aba === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
                >
                  {rotulo}
                </button>
              ))}
            </div>
            <form
              hidden={aba !== "maps"}
              id="prospecting-painel-maps"
              role="tabpanel"
              aria-labelledby="prospecting-aba-maps"
              className="mt-4 space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const fingerprint = JSON.stringify([niche, location, limit, budget, enrich, avaliarSite, gerarPrevia]);
                if (searchAttempt.current?.fingerprint !== fingerprint)
                  searchAttempt.current = { fingerprint, id: randomId() };
                const success = await perform(
                  {
                    action: "search",
                    request_id: searchAttempt.current.id,
                    search: {
                      name: `${niche} · ${location}`.slice(0, 120),
                      niche,
                      location,
                      limit,
                      budget_usd: budget,
                      enrich,
                      avaliar_site: avaliarSite,
                      gerar_previa: avaliarSite && gerarPrevia,
                    },
                  },
                  t("Request registered. Track the search status on this screen."),
                );
                if (success) {
                  setSelected(null);
                  searchAttempt.current = null;
                }
              }}
            >
              <div>
                <Label htmlFor="prospecting-niche">{t("Audience or segment")}</Label>
                <Input
                  id="prospecting-niche"
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  placeholder={t("E.g.: aesthetic clinics")}
                  minLength={2}
                  maxLength={120}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="prospecting-location">{t("City or region")}</Label>
                <Input
                  id="prospecting-location"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder={t("E.g.: São Paulo, SP")}
                  minLength={2}
                  maxLength={160}
                  required
                  className="mt-1"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="prospecting-limit">{t("Up to how many businesses")}</Label>
                  <Input
                    id="prospecting-limit"
                    type="number"
                    min={1}
                    max={100}
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                    required
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="prospecting-budget">{t("Search cap (US$)")}</Label>
                  <Input
                    id="prospecting-budget"
                    type="number"
                    min={0.5}
                    max={10}
                    step={0.5}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    required
                    className="mt-1"
                  />
                </div>
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={enrich}
                  onChange={(e) => setEnrich(e.target.checked)}
                  className="mt-1"
                />
                {t("Enrich with business emails and social networks found on the site")}
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={avaliarSite}
                  onChange={(e) => setAvaliarSite(e.target.checked)}
                  className="mt-1"
                />
                {t("Evaluate each company's website automatically")}
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={avaliarSite && gerarPrevia}
                  disabled={!avaliarSite}
                  onChange={(e) => setGerarPrevia(e.target.checked)}
                  className="mt-1"
                />
                {t("Generate the message preview automatically (uses AI credit)")}
              </label>
              <p className="text-xs text-muted-foreground">
                {t(
                  "The search uses your Apify balance. The number found may be lower than the limit. No outreach starts at this stage.",
                )}
              </p>
              <Button className="w-full" type="submit" disabled={busy || !data?.configured}>
                {busy ? t("Please wait…") : t("Search businesses")}
              </Button>
            </form>
            {aba === "csv" && (
            <form
              id="prospecting-painel-csv"
              role="tabpanel"
              aria-labelledby="prospecting-aba-csv"
              className="mt-4 space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                await importarPlanilha();
              }}
            >
              <div>
                <Label htmlFor="prospecting-arquivo">{t("Spreadsheet file")}</Label>
                <input
                  key={arquivoKey}
                  id="prospecting-arquivo"
                  type="file"
                  accept=".csv,.xlsx"
                  onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
                  required
                  className="mt-1 block w-full text-sm"
                />
              </div>
              <div>
                <Label htmlFor="prospecting-lista-nome">{t("Campaign name")}</Label>
                <Input
                  id="prospecting-lista-nome"
                  value={nomeDaLista}
                  onChange={(e) => setNomeDaLista(e.target.value)}
                  placeholder={t("E.g.: March trade fair list")}
                  minLength={2}
                  maxLength={120}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="prospecting-lista-nicho">{t("Audience or segment")}</Label>
                <Input
                  id="prospecting-lista-nicho"
                  value={nichoDaLista}
                  onChange={(e) => setNichoDaLista(e.target.value)}
                  placeholder={t("E.g.: aesthetic clinics")}
                  minLength={2}
                  maxLength={120}
                  required
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="prospecting-lista-origem">{t("Where did this list come from?")}</Label>
                <Input
                  id="prospecting-lista-origem"
                  value={origemDaLista}
                  onChange={(e) => setOrigemDaLista(e.target.value)}
                  placeholder={t("E.g.: customers from fair X, list from association Y")}
                  minLength={3}
                  maxLength={500}
                  required
                  className="mt-1"
                />
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={avaliarSiteLista}
                  onChange={(e) => setAvaliarSiteLista(e.target.checked)}
                  className="mt-1"
                />
                {t("Evaluate each company's website automatically")}
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={avaliarSiteLista && gerarPreviaLista}
                  disabled={!avaliarSiteLista}
                  onChange={(e) => setGerarPreviaLista(e.target.checked)}
                  className="mt-1"
                />
                {t("Generate the message preview automatically (uses AI credit)")}
              </label>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Accepts .csv or .xlsx (first sheet), up to 500 companies. Required columns: company name and phone. Anyone who is already a CRM contact is not approached. No outreach starts at this step.",
                )}{" "}
                <button type="button" className="underline" onClick={baixarModelo}>
                  {t("Download template")}
                </button>
              </p>
              {/* Não depende da chave do provedor: a planilha não faz busca paga.
                  Lado a lado só entre sm e lg: a partir de lg o formulário mora na
                  coluna de 320px e os dois botões juntos passam da borda do cartão. */}
              <div className="flex flex-col gap-2 sm:flex-row lg:flex-col">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={conferirLista}
                  disabled={busy}
                >
                  {t("Review the list before importing")}
                </Button>
                <Button className="w-full" type="submit" disabled={busy}>
                  {busy ? t("Please wait…") : t("Import spreadsheet")}
                </Button>
              </div>
              {previaDaLista && (
                <div role="status" className="rounded-md bg-muted/40 p-3 text-sm">
                  <p className="font-medium">
                    {`${previaDaLista.entram} ${t("enter")} · ${previaDaLista.fora} ${t("are left out")}`}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("Nothing has been imported yet: the review doesn't create a campaign.")}
                  </p>
                </div>
              )}
              {resumoDaImportacao && (
                <p role="status" className="rounded-md bg-muted/40 p-3 text-sm">
                  {resumoDaImportacao}
                </p>
              )}
              {recusadasDaImportacao.length > 0 && (
                <div className="text-sm">
                  <p className="font-medium">{t("Rows left out")}</p>
                  <ul className="mt-1 max-h-48 list-disc space-y-1 overflow-y-auto pl-5 text-xs text-muted-foreground">
                    {recusadasDaImportacao.map((r) => (
                      <li key={r.linha}>
                        {t("Row")} {r.linha}: {t(r.motivo)}
                        {r.detalhe ? ` (${r.detalhe})` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </form>
            )}
          </Card>
          <section>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                {verArquivadas ? t("Archived campaigns") : t("Your campaigns")}
              </h2>
              {/* #4359: o arquivamento só é seguro se houver caminho de volta para
                  VER a campanha. O filtro é esse caminho — e ele só aparece quando
                  existe algo arquivado (ou quando já se está olhando as arquivadas). */}
              {(quantasArquivadas > 0 || verArquivadas) && (
                <button
                  type="button"
                  onClick={() => setVerArquivadas((atual) => !atual)}
                  className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  {verArquivadas
                    ? t("Back to active")
                    : `${t("View archived")} (${quantasArquivadas})`}
                </button>
              )}
            </div>
            <div className="space-y-2">
              {campanhasDaLista.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {verArquivadas ? t("No archived campaigns.") : t("No campaigns here.")}
                </p>
              )}
              {campanhasDaLista.map((c) => (
                <div
                  key={c.id}
                  className={`flex items-stretch gap-2 rounded-lg border ${campaign?.id === c.id ? "border-primary bg-primary/5" : "bg-card"}`}
                >
                  <button
                    type="button"
                    onClick={() => abrirCampanha(c.id)}
                    className="min-w-0 flex-1 p-3 text-left"
                  >
                    <span className="block text-sm font-medium">{c.name}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {ehImportada(c.search?.origem) && <>{t("Spreadsheet")} · </>}
                      {t(labels[c.status] ?? c.status)} · {c.result_count} {t("businesses")}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void alternarArquivamento(c)}
                    title={t("Disappears from the list without deleting deals or conversations")}
                    className="shrink-0 px-3 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    {arquivadaEm(c.config) !== null ? t("Unarchive") : t("Archive")}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </aside>
        <div className="min-w-0 space-y-5">
          {!campaign && (
            <Card className="flex min-h-80 flex-col items-center justify-center gap-3 p-8 text-center">
              <h2 className="text-xl font-semibold">{t("Your next conversation starts here")}</h2>
              <p className="max-w-md text-sm text-muted-foreground">
                {t(
                  "Choose a segment and a region. After the search, define how the AI should approach them and what it needs to confirm to qualify them.",
                )}
              </p>
            </Card>
          )}
          {campaign && (
            <>
              <Card className="@container p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold">{campaign.name}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {ehImportada(campaign.search?.origem)
                        ? t("Spreadsheet")
                        : t(labels[campaign.search_status] ?? campaign.search_status)}
                      {campaign.cost_usd !== null
                        ? ` · US$ ${Number(campaign.cost_usd).toFixed(2)}`
                        : ""}
                      {(() => {
                        // A CONEXÃO no cartão (#3896): com uma campanha por
                        // número, "Em andamento" sozinho não diz por onde ela
                        // fala — e é a conexão que o operador escolhe na
                        // próxima.
                        if (!campaign.channel_session_id) return "";
                        const c = data?.channels.find((x) => x.id === campaign.channel_session_id);
                        return c
                          ? ` · ${c.display_name ?? c.phone_number ?? c.id}`
                          : ` · ${t("Connection removed.")}`;
                      })()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{t(labels[campaign.status] ?? campaign.status)}</Badge>
                    {/*
                      A LISTA DE VOLTA (#4360), agora com as duas listas: só as
                      não abordadas ou a campanha inteira, com a situação de
                      cada empresa. Aparece em QUALQUER status — a campanha
                      concluída é a que mais se quer reaproveitar, e com a
                      lista só das não abordadas o botão sumia justamente nela.
                      A contagem é do servidor (`_baixar-lista.tsx`).
                    */}
                    {candidates.length > 0 && <BaixarLista campaignId={campaign.id} />}
                    {/* #4359: o cartão aberto de uma campanha arquivada continua
                        acessível (a lista principal é que a esconde). */}
                    {arquivadaEm(campaign.config) !== null && (
                      <Badge variant="outline">{t("Archived")}</Badge>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void alternarArquivamento(campaign)}
                    >
                      {arquivadaEm(campaign.config) !== null ? t("Unarchive") : t("Archive")}
                    </Button>
                  </div>
                </div>
                {campaign.error && (
                  <p role="alert" className="mt-4 rounded-md bg-destructive/10 p-3 text-sm">
                    {/* O motivo da pausa é gravado em português pelo worker
                        (`lib/prospecting/motivo-da-pausa.ts`, #4170) e o
                        dicionário devolve o espanhol; texto fora do dicionário
                        volta como veio, então erro antigo não muda. */}
                    {t(campaign.error)}
                  </p>
                )}
                {/* A grade mede o CARD, não a janela: em 1024px o card divide a tela com a
                    lista de campanhas e colunas demais espremiam o rótulo. São 6 contadores
                    (o score médio é o 6º): 3 colunas ([3,3]) no card comum e 6 só no card
                    bem largo; 5 ou 4 colunas deixariam um contador sozinho na última linha. */}
                <div className="mt-5 grid grid-cols-3 gap-4 @3xl:grid-cols-6">
                  {[
                    [t("Found"), candidates.length],
                    [t("In queue"), count(["queued", "sending"])],
                    [t("Replied"), count(["replied", "qualified"])],
                    [t("Asked to stop"), candidates.filter((c) => c.is_blocked).length],
                    [t("Qualified"), count(["qualified"])],
                    [t("Average score"), scoreMedio()],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <p className="text-2xl font-semibold tabular-nums">{value}</p>
                      <p className="text-xs text-muted-foreground">{label}</p>
                    </div>
                  ))}
                </div>
                {campaign.skipped_count > 0 && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    {campaign.skipped_count}{" "}
                    {t("duplicate or unavailable results were discarded.")}
                  </p>
                )}
                {/* Doc 358 › 2A: o mesmo arquivo para muitos números frios pesa no
                    bloqueio. Quem configurou a mídia precisa ler isto na campanha. */}
                {configCompleta?.midia_da_abordagem && (
                  <p role="note" className="mt-3 rounded-md bg-muted/40 p-3 text-sm">
                    {t(
                      "Warning: this campaign sends the same file along with the first message. When many people who don't know you receive the same file, the risk of WhatsApp blocking your number goes up. For safety, each number sends the file in at most {teto} approaches per day; after that, the day's approaches go out with text only.",
                    ).replace("{teto}", String(TETO_DIARIO_DE_MIDIA_POR_NUMERO))}
                  </p>
                )}
                {candidates.length > 0 && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    {t(
                      "Download list has two options: only the companies that haven't been contacted yet, or all of them, with each one's status. Those who asked to stop, personal contacts and those whose data was deleted are left out of both lists.",
                    )}
                  </p>
                )}
                {configCompleta && (
                  <>
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                      <p className="text-sm text-muted-foreground">
                        {t("Pace:")} {configCompleta.daily_limit}{" "}
                        {t("contacts in 24 hours, with at least")}{" "}
                        {configCompleta.interval_minutes} {t("minutes between them.")}
                      </p>
                      {campaign.status === "running" ? (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            perform(
                              { action: "pause", id: campaign.id },
                              t("New outreach paused."),
                            )
                          }
                        >
                          {t("Pause outreach")}
                        </Button>
                      ) : campaign.status === "paused" ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => alternarEdicaoDoRitmo(campaign)}
                          >
                            {t("Edit pace")}
                          </Button>
                          {/* #4570: instrução, critérios e ofertas são lidos a cada
                              turno; com a campanha parada dá para corrigir o texto
                              sem criar outra campanha e sem perder a lista. */}
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => alternarEdicaoDaInstrucao(campaign)}
                          >
                            {t("Edit instructions and criteria")}
                          </Button>
                          {/* #4359: campanha arquivada NÃO retoma por aqui — retomar
                              a deixaria invisível e enviando, o pior desfecho. O
                              servidor recusa a retomada e a tela nem oferece. */}
                          {arquivadaEm(campaign.config) === null ? (
                            <Button
                              disabled={busy}
                              onClick={() =>
                                perform(
                                  { action: "resume", id: campaign.id },
                                  t("Campaign resumed."),
                                )
                              }
                            >
                              {t("Resume queue")}
                            </Button>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              {t("Unarchive the campaign to resume sending.")}
                            </p>
                          )}
                        </div>
                      ) : null}
                    </div>
                    {campaign.status === "paused" && ritmo?.campaignId === campaign.id && (
                      <form
                        className="mt-4 space-y-3 rounded-md border p-4"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void salvarRitmo();
                        }}
                      >
                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label htmlFor="prospecting-pace-daily">
                              {t("Maximum in 24 hours")}
                            </Label>
                            <Input
                              id="prospecting-pace-daily"
                              type="number"
                              min={1}
                              max={50}
                              required
                              value={ritmo.daily_limit}
                              onChange={(e) =>
                                setRitmo({ ...ritmo, daily_limit: Number(e.target.value) })
                              }
                              className="mt-1"
                            />
                          </div>
                          <div>
                            <Label htmlFor="prospecting-pace-spacing">
                              {t("Minimum interval (minutes)")}
                            </Label>
                            <Input
                              id="prospecting-pace-spacing"
                              type="number"
                              min={5}
                              max={1440}
                              required
                              value={ritmo.interval_minutes}
                              onChange={(e) =>
                                setRitmo({ ...ritmo, interval_minutes: Number(e.target.value) })
                              }
                              className="mt-1"
                            />
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t(
                            "It can only be adjusted with the campaign paused. When resumed, the next send already uses the new pace. Limit from 1 to 50 per day and interval from 5 to 1440 minutes.",
                          )}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" disabled={busy || !ritmoValido}>
                            {t("Save pace")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => setRitmo(null)}
                          >
                            {t("Cancel")}
                          </Button>
                        </div>
                      </form>
                    )}
                    {campaign.status === "paused" && briefing?.campaignId === campaign.id && (
                      <form
                        className="mt-4 space-y-3 rounded-md border p-4"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!confirmandoBriefing) return;
                          void salvarBriefing();
                        }}
                      >
                        <div>
                          <Label htmlFor="prospecting-edit-instruction">
                            {t("What the AI should offer and how to start")}
                          </Label>
                          <Textarea
                            id="prospecting-edit-instruction"
                            value={briefing.instruction}
                            onChange={(e) =>
                              setBriefing({ ...briefing, instruction: e.target.value })
                            }
                            required
                            minLength={TAMANHO_MINIMO_DO_BRIEFING}
                            maxLength={TAMANHO_MAXIMO_DO_BRIEFING}
                            className="mt-1"
                          />
                        </div>
                        <div>
                          <Label htmlFor="prospecting-edit-qualification">
                            {t("When to consider the client qualified")}
                          </Label>
                          <Textarea
                            id="prospecting-edit-qualification"
                            value={briefing.qualification}
                            onChange={(e) =>
                              setBriefing({ ...briefing, qualification: e.target.value })
                            }
                            required
                            minLength={TAMANHO_MINIMO_DO_BRIEFING}
                            maxLength={TAMANHO_MAXIMO_DO_BRIEFING}
                            className="mt-1"
                          />
                        </div>
                        <fieldset className="space-y-2">
                          <legend className="text-sm font-medium">
                            {t("What this campaign sells")}
                          </legend>
                          {OFERTAS_DA_CAMPANHA.map(
                            (valor) => [valor, t(ROTULOS_DAS_OFERTAS[valor])] as const,
                          ).map(([valor, rotulo]) => (
                            <label key={valor} className="flex items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                className="mt-1"
                                checked={briefing.ofertas.includes(valor)}
                                disabled={busy}
                                onChange={() => {
                                  const ligadas = briefing.ofertas.includes(valor)
                                    ? briefing.ofertas.filter((o) => o !== valor)
                                    : [...briefing.ofertas, valor];
                                  // Pelo menos uma: desmarcar a última não vale.
                                  if (ligadas.length === 0) return;
                                  setBriefing({ ...briefing, ofertas: ligadas });
                                }}
                              />
                              <span>{rotulo}</span>
                            </label>
                          ))}
                        </fieldset>
                        <p className="text-xs text-muted-foreground">
                          {t(
                            "Applies only to businesses not yet approached. Anyone who already got the first message keeps the conversation going with the text it started with, and the previews of those still in the queue are redone with the new text.",
                          )}
                        </p>
                        {confirmandoBriefing ? (
                          <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-3">
                            <span className="text-xs">
                              {t(
                                "Confirm changing this campaign's text? Anyone already approached receives nothing new because of it.",
                              )}
                            </span>
                            <Button type="submit" disabled={busy || !briefingValido}>
                              {t("Confirm change")}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setConfirmandoBriefing(false)}
                            >
                              {t("Cancel")}
                            </Button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              disabled={busy || !briefingValido}
                              onClick={() => setConfirmandoBriefing(true)}
                            >
                              {t("Save instructions and criteria")}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setBriefing(null);
                                setConfirmandoBriefing(false);
                              }}
                            >
                              {t("Cancel")}
                            </Button>
                          </div>
                        )}
                      </form>
                    )}
                  </>
                )}
              </Card>
              {/* #4430: rascunho ARQUIVADO não inicia — iniciar o deixaria invisível e
                  enviando. O servidor recusa (409), e a tela troca o formulário pelo aviso. */}
              {campaign.status === "draft" &&
                campaign.search_status === "succeeded" &&
                candidates.length > 0 &&
                arquivadaEm(campaign.config) !== null && (
                  <Card className="p-5">
                    <p className="text-sm text-muted-foreground">
                      {t("Unarchive the campaign to start sending.")}
                    </p>
                  </Card>
                )}
              {campaign.status === "draft" &&
                campaign.search_status === "succeeded" &&
                candidates.length > 0 &&
                arquivadaEm(campaign.config) === null && (
                  <Card className="p-5">
                    <h2 className="text-lg font-semibold">{t("2. Prepare the outreach")}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {t(
                        "The AI uses the chosen agent to start the conversation and handle replies. The channel's protections still apply.",
                      )}
                    </p>
                    {!configCompleta && (
                      <div className="mt-4 space-y-4">
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant={!manual ? "secondary" : "outline"}
                            onClick={() =>
                              setManualCampaigns((current) => ({
                                ...current,
                                [campaign.id]: false,
                              }))
                            }
                          >
                            {t("Configure via conversation")}
                          </Button>
                          <Button
                            type="button"
                            variant={manual ? "secondary" : "outline"}
                            onClick={() =>
                              setManualCampaigns((current) => ({ ...current, [campaign.id]: true }))
                            }
                          >
                            {t("Use an existing agent / configure manually")}
                          </Button>
                        </div>
                        {!manual && !config.agent_id && data && (
                          <ProspectingAgentBuilder
                            key={campaign.id}
                            campaign={campaign}
                            config={config}
                            channels={data.channels}
                            stages={data.stages}
                            onCreated={selectCreatedAgent}
                          />
                        )}
                        {!manual && config.agent_id && (
                          <section
                            aria-label={t("Agent selected")}
                            className="space-y-2 rounded-xl border bg-muted/20 p-4 text-sm"
                          >
                            <p className="font-semibold">
                              {agents.find((agent) => agent.id === config.agent_id)?.name ??
                                t("Agent selected")}
                            </p>
                            <p className="whitespace-pre-wrap text-muted-foreground">
                              {config.instruction}
                            </p>
                            <div className="flex flex-wrap gap-4">
                              <Link
                                className="underline"
                                href={`/app/ai/agents/${config.agent_id}`}
                              >
                                {t("Advanced agent settings")}
                              </Link>
                              <Link
                                className="underline"
                                href={`/app/ai/agents/${config.agent_id}#voice-assistant`}
                              >
                                {t("Set up voice assistant")}
                              </Link>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {t(
                                "Agent ready. Choose the pace below and start when you're ready.",
                              )}
                            </p>
                          </section>
                        )}
                      </div>
                    )}
                    {(manual || config.agent_id) && (
                      <form
                        className="mt-5 space-y-4"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void perform(
                            { action: "start", id: campaign.id, config },
                            t(
                              "Campaign started. The first outreach message will be prepared in one minute.",
                            ),
                          );
                        }}
                      >
                        {configCompleta && (
                          <p className="text-sm text-muted-foreground">
                            {t(
                              "This campaign has already started preparing contacts. Your configuration was preserved so you can safely resume.",
                            )}
                          </p>
                        )}
                        <fieldset disabled={!!configCompleta} className="space-y-4">
                          {manual && (
                            <div className="space-y-4">
                              <div className="grid gap-4 md:grid-cols-2">
                                <div>
                                  <Label htmlFor="prospecting-agent">{t("AI agent")}</Label>
                                  <select
                                    id="prospecting-agent"
                                    className={`${selectClass} mt-1`}
                                    value={config.agent_id}
                                    onChange={(e) => update("agent_id", e.target.value)}
                                    required
                                  >
                                    <option value="">{t("Choose a published agent")}</option>
                                    {agents.map((a) => (
                                      <option key={a.id} value={a.id}>
                                        {a.name}
                                      </option>
                                    ))}
                                  </select>
                                  {config.agent_id && (
                                    <Link
                                      className="mt-2 block text-xs underline"
                                      href={`/app/ai/agents/${config.agent_id}`}
                                    >
                                      {t("Advanced agent settings")}
                                    </Link>
                                  )}
                                </div>
                                <div>
                                  <Label htmlFor="prospecting-channel">
                                    {t("Outbound connection")}
                                  </Label>
                                  <select
                                    id="prospecting-channel"
                                    className={`${selectClass} mt-1`}
                                    value={config.channel_session_id}
                                    onChange={(e) => update("channel_session_id", e.target.value)}
                                    required
                                  >
                                    <option value="">{t("Choose an active connection")}</option>
                                    {data?.channels
                                      .filter((c) => c.status === "WORKING")
                                      .map((c) => (
                                        <option key={c.id} value={c.id}>
                                          {c.display_name ?? c.phone_number ?? c.id}
                                        </option>
                                      ))}
                                  </select>
                                  <Link className="text-xs underline" href="/app/connections">
                                    {t("View connections and sending protections")}
                                  </Link>
                                </div>
                              </div>
                              <div>
                                <Label htmlFor="prospecting-pipeline">{t("Pipeline")}</Label>
                                <select
                                  id="prospecting-pipeline"
                                  className={`${selectClass} mt-1`}
                                  value={funil}
                                  required
                                  onChange={(e) => {
                                    setConfig((c) => ({
                                      ...c,
                                      pipeline_id: e.target.value,
                                      stage_id: "",
                                      qualified_stage_id: "",
                                    }));
                                  }}
                                >
                                  <option value="">{t("Choose the pipeline")}</option>
                                  {[
                                    ...new Map(
                                      data?.stages.map((s) => [s.pipeline_id, s.pipeline_name]),
                                    ).entries(),
                                  ].map(([id, name]) => (
                                    <option key={id} value={id}>
                                      {name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="grid gap-4 md:grid-cols-2">
                                {(
                                  [
                                    ["stage_id", "Initial stage"],
                                    ["qualified_stage_id", "Qualified stage"],
                                  ] as const
                                ).map(([field, label]) => (
                                  <div key={field}>
                                    <Label htmlFor={`prospecting-${field}`}>{t(label)}</Label>
                                    <select
                                      id={`prospecting-${field}`}
                                      className={`${selectClass} mt-1`}
                                      required
                                      value={config[field]}
                                      onChange={(e) => update(field, e.target.value)}
                                    >
                                      <option value="">{t("Choose the stage")}</option>
                                      {data?.stages
                                        .filter((s) => s.pipeline_id === funil)
                                        .map((s) => (
                                          <option key={s.id} value={s.id}>
                                            {s.name}
                                          </option>
                                        ))}
                                    </select>
                                  </div>
                                ))}
                              </div>
                              <div>
                                <Label htmlFor="prospecting-instruction">
                                  {t("What the AI should offer and how to start")}
                                </Label>
                                <Textarea
                                  id="prospecting-instruction"
                                  value={config.instruction}
                                  onChange={(e) => update("instruction", e.target.value)}
                                  required
                                  minLength={10}
                                  maxLength={2000}
                                  className="mt-1"
                                  placeholder={t(
                                    "Describe your offer and the goal of the first conversation.",
                                  )}
                                />
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {t(
                                    "This text is added to the agent's prompt in this campaign's conversations. If you change the agent's prompt, check that both still say the same thing.",
                                  )}
                                </p>
                              </div>
                              <div>
                                <Label htmlFor="prospecting-qualification">
                                  {t("When to consider the client qualified")}
                                </Label>
                                <Textarea
                                  id="prospecting-qualification"
                                  value={config.qualification}
                                  onChange={(e) => update("qualification", e.target.value)}
                                  required
                                  minLength={10}
                                  maxLength={2000}
                                  className="mt-1"
                                  placeholder={t(
                                    "E.g.: confirmed the need, is involved in the decision, and wants to talk about the solution.",
                                  )}
                                />
                              </div>
                              <fieldset className="space-y-2">
                                <legend className="text-sm font-medium">
                                  {t("What this campaign sells")}
                                </legend>
                                <p className="text-xs text-muted-foreground">
                                  {t(
                                    "The website audit picks the best argument for each company, in this order.",
                                  )}
                                </p>
                                {OFERTAS_DA_CAMPANHA.map(
                                  (valor) => [valor, t(ROTULOS_DAS_OFERTAS[valor])] as const,
                                ).map(([valor, rotulo]) => (
                                  <label key={valor} className="flex items-start gap-2 text-sm">
                                    <input
                                      type="checkbox"
                                      className="mt-1"
                                      checked={(config.ofertas ?? ["site"]).includes(valor)}
                                      disabled={busy}
                                      onChange={() => {
                                        const atuais = config.ofertas ?? ["site"];
                                        const ligadas = atuais.includes(valor)
                                          ? atuais.filter((o) => o !== valor)
                                          : [...atuais, valor];
                                        // Pelo menos uma: desmarcar a última não vale.
                                        if (ligadas.length === 0) return;
                                        update("ofertas", ligadas);
                                      }}
                                    />
                                    <span>{rotulo}</span>
                                  </label>
                                ))}
                              </fieldset>
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-4">
                            <div>
                              <Label htmlFor="prospecting-daily">{t("Maximum in 24 hours")}</Label>
                              <Input
                                id="prospecting-daily"
                                type="number"
                                min={1}
                                max={50}
                                required
                                value={config.daily_limit}
                                onChange={(e) => update("daily_limit", Number(e.target.value))}
                                className="mt-1"
                              />
                            </div>
                            <div>
                              <Label htmlFor="prospecting-spacing">
                                {t("Minimum interval (minutes)")}
                              </Label>
                              <Input
                                id="prospecting-spacing"
                                type="number"
                                min={5}
                                max={1440}
                                required
                                value={config.interval_minutes}
                                onChange={(e) => update("interval_minutes", Number(e.target.value))}
                                className="mt-1"
                              />
                            </div>
                          </div>
                          <fieldset className="space-y-2">
                            <legend className="text-sm font-medium">
                              {t("When the company enters the pipeline")}
                            </legend>
                            <label className="flex items-start gap-2 text-sm">
                              <input
                                type="radio"
                                name="prospecting-funnel-entry"
                                checked={(config.funnel_entry ?? "on_start") === "on_send"}
                                onChange={() => update("funnel_entry", "on_send")}
                                className="mt-1"
                              />
                              <span>
                                {t("Only when contacted (recommended)")}
                                <span className="block text-xs text-muted-foreground">
                                  {t("The pipeline shows only those who already received the first message.")}
                                </span>
                              </span>
                            </label>
                            <label className="flex items-start gap-2 text-sm">
                              <input
                                type="radio"
                                name="prospecting-funnel-entry"
                                checked={(config.funnel_entry ?? "on_start") === "on_start"}
                                onChange={() => update("funnel_entry", "on_start")}
                                className="mt-1"
                              />
                              <span>
                                {t("All on start")}
                                <span className="block text-xs text-muted-foreground">
                                  {t(
                                    "Contact, deal and conversation for the whole queue are created when starting.",
                                  )}
                                </span>
                              </span>
                            </label>
                          </fieldset>
                          <fieldset className="space-y-2">
                            <legend className="text-sm font-medium">
                              {t("When to offer the option to stop receiving")}
                            </legend>
                            <label className="flex items-start gap-2 text-sm">
                              <input
                                type="radio"
                                name="prospecting-exit-offer"
                                checked={(config.exit_offer ?? "first_message") === "first_message"}
                                onChange={() => update("exit_offer", "first_message")}
                                className="mt-1"
                              />
                              <span>
                                {t("In the first message (recommended)")}
                                <span className="block text-xs text-muted-foreground">
                                  {/* A frase é a ENVIADA: idioma da organização, não da interface. */}
                                  {t("The opening already says how to stop:")}{" "}
                                  {textoDaSaidaEfetivo(config.texto_da_saida, data?.organization_locale)}
                                </span>
                              </span>
                            </label>
                            <label className="flex items-start gap-2 text-sm">
                              <input
                                type="radio"
                                name="prospecting-exit-offer"
                                checked={(config.exit_offer ?? "first_message") === "second_message"}
                                onChange={() => update("exit_offer", "second_message")}
                                className="mt-1"
                              />
                              <span>
                                {t("Delay to the 2nd message")}
                                <span className="block text-xs text-muted-foreground">
                                  {t(
                                    "The opening only greets and confirms it's the right company, with no offer. The instruction to stop goes in the next message.",
                                  )}
                                </span>
                              </span>
                            </label>
                            {config.exit_offer === "second_message" && (
                              <p className="mt-1 text-xs text-muted-foreground">
                                {t(
                                  "Example instruction for the delayed ones: in the first message, just greet and ask if it's the company. When the person replies, introduce yourself and ask permission to show the service.",
                                )}
                              </p>
                            )}
                            <div>
                              <Label htmlFor="prospecting-texto-da-saida">
                                {t("Stop option text")}
                              </Label>
                              <Input
                                id="prospecting-texto-da-saida"
                                value={config.texto_da_saida ?? ""}
                                maxLength={TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA}
                                aria-invalid={problemaDoTextoDaSaida !== null}
                                onChange={(e) => update("texto_da_saida", e.target.value)}
                                placeholder={rodapeDeSaida(data?.organization_locale)}
                                className="mt-1"
                              />
                              <p className="mt-1 text-xs text-muted-foreground">
                                {t(
                                  "Optional. When blank, the default sentence goes out. Up to 160 characters, no link, and it must contain the word the person replies with to opt out.",
                                )}
                              </p>
                              {problemaDoTextoDaSaida && (
                                <p className="mt-1 text-xs text-destructive" role="alert">
                                  {problemaDoTextoDaSaida === "sem_palavra"
                                    ? t(
                                        "Include the word the person replies with to opt out; without it the request isn't recognized.",
                                      )
                                    : t("Use up to 160 characters and no link.")}
                                </p>
                              )}
                            </div>
                          </fieldset>
                          <div>
                            <Label htmlFor="prospecting-contact-tags">
                              {t("Contact tags")}
                            </Label>
                            <Input
                              id="prospecting-contact-tags"
                              value={textoDasEtiquetas}
                              aria-invalid={etiquetasComProblema !== null}
                              onChange={(e) => {
                                if (!campaign) return;
                                setTagsDigitadas((atuais) => ({
                                  ...atuais,
                                  [campaign.id]: e.target.value,
                                }));
                                update("contact_tags", normalizarTags(e.target.value.split(",")));
                              }}
                              className="mt-1"
                              placeholder={t("E.g.: aesthetics, clinics")}
                            />
                            <p className="mt-1 text-xs text-muted-foreground">
                              {t(
                                "Skills with these tags join from the first reply. Separate with commas, up to 5. It comes filled in with the search niche when it fits; you can change it.",
                              )}
                            </p>
                            {etiquetasComProblema && (
                              <p className="mt-1 text-xs text-destructive" role="alert">
                                {etiquetasComProblema === "demais"
                                  ? t("There's a maximum of 5 tags. Delete the extra ones to start.")
                                  : t("Each tag has up to 40 characters. Shorten the longest one to start.")}
                              </p>
                            )}
                          </div>
                          <div>
                            <Label htmlFor="prospecting-basis">
                              {t("Legitimate interest assessment reference")}
                            </Label>
                            <Input
                              id="prospecting-basis"
                              value={config.legal_basis_ref}
                              onChange={(e) => update("legal_basis_ref", e.target.value)}
                              minLength={3}
                              maxLength={500}
                              required
                              className="mt-1"
                            />
                            <p className="mt-1 text-xs text-muted-foreground">
                              {t(
                                "Enter the actual reference of the assessment that supports this prospecting. This does not record the contacts' consent.",
                              )}
                            </p>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {(config.funnel_entry ?? "on_start") === "on_send"
                              ? t(
                                  "When starting, companies with a phone enter the queue. Each one enters the pipeline only when contacted. Existing contacts are kept. The queue makes a first outreach; replies continue in the Inbox. A message already being sent may complete after the pause.",
                                )
                              : t(
                                  "Once started, new contacts with a phone number enter the pipeline. Existing contacts are preserved. The queue makes a first outreach message; replies go to the Inbox. A message already being sent may finish after the pause.",
                                )}
                          </p>
                        </fieldset>
                        <Button
                          type="submit"
                          disabled={
                            busy ||
                            !agents.length ||
                            !data?.channels.some((c) => c.status === "WORKING") ||
                            etiquetasComProblema !== null ||
                            problemaDoTextoDaSaida !== null
                          }
                        >
                          {t("Start AI outreach")}
                        </Button>
                      </form>
                    )}
                  </Card>
                )}
              {candidates.length > 0 && (
                <Card className="overflow-hidden">
                  <div className="border-b p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-semibold">{t("3. Track results")}</h2>
                        <p className="text-sm text-muted-foreground">
                          {t(
                            "Found is not the same as qualified. Qualification depends on what gets confirmed in the conversation.",
                          )}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {opcoes.avaliarSite ? (
                            <>
                              {t("Websites checked:")} {sitesVerificados} {t("of")} {marcadas.length}
                            </>
                          ) : (
                            t("Automatic evaluation off for this search")
                          )}
                          {temAgenteNaCampanha && (
                            <>
                              {" · "}
                              {t("Previews:")} {previasProntas} {t("of")} {marcadas.length}
                            </>
                          )}
                          {whatsappVerificados > 0 && (
                            <>
                              {" · "}
                              {t("WhatsApp checked:")} {whatsappVerificados} {t("of")}{" "}
                              {comTelefone.length}
                              {semWhatsapp > 0 && (
                                <>
                                  {" ("}
                                  {semWhatsapp} {t("no WhatsApp, left out of outreach")}
                                  {")"}
                                </>
                              )}
                            </>
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Label htmlFor="prospecting-ordenar">{t("Sort")}</Label>
                        <select
                          id="prospecting-ordenar"
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                          value={ordenar}
                          disabled={busy}
                          onChange={(e) => setOrdenar(e.target.value as "" | "score")}
                        >
                          <option value="">{t("Recent")}</option>
                          <option value="score">{t("Score")}</option>
                        </select>
                      </div>
                      {canSelect && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-muted-foreground">
                            {noRascunho
                              ? t(
                                  "Only the checked companies enter the queue when outreach starts.",
                                )
                              : t(
                                  "With the campaign paused, check or uncheck the companies still in the queue. Those already contacted don't change.",
                                )}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy || elegiveis.length === 0 || allSelected}
                            onClick={() =>
                              setSelection(
                                elegiveis.map((c) => c.id),
                                true,
                              )
                            }
                          >
                            {t("Check all")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy || noneSelected}
                            onClick={() =>
                              setSelection(
                                elegiveis.map((c) => c.id),
                                false,
                              )
                            }
                          >
                            {t("Uncheck all")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy || pendentesDeSite === 0}
                            onClick={() =>
                              void perform(
                                { action: "verificar_sites", id: campaign!.id },
                                t("Website check ran one round."),
                              )
                            }
                          >
                            {t("Check now")} ({pendentesDeSite})
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void perform(
                                { action: "completar_fichas", id: campaign!.id },
                                (resposta) => {
                                  const r = (
                                    resposta as {
                                      data: { completadas: number; faltam: number };
                                    }
                                  ).data;
                                  const feito = `${t("Records completed:")} ${r.completadas}.`;
                                  return r.faltam > 0
                                    ? `${feito} ${t("Click again to continue.")}`
                                    : feito;
                                },
                              )
                            }
                          >
                            {t("Complete records")}
                          </Button>
                          {desmarcadas.length > 0 && (
                            <button
                              type="button"
                              className="text-xs underline"
                              onClick={() => setMostrarDesmarcadas((v) => !v)}
                            >
                              {mostrarDesmarcadas
                                ? t("Hide unchecked")
                                : `${t("Show unchecked")} (${desmarcadas.length})`}
                            </button>
                          )}
                          {descartaveis.length > 0 &&
                            (confirmandoExclusao ? (
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="text-xs text-muted-foreground">
                                  {t(
                                    "Deleting removes these companies from the list. In another search, they may show up again as new.",
                                  )}
                                </span>
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void excluirDesmarcadas()}
                                >
                                  {t("Confirm deletion")}
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => setConfirmandoExclusao(false)}
                                >
                                  {t("Cancel")}
                                </Button>
                              </span>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => setConfirmandoExclusao(true)}
                              >
                                {`${t("Delete unchecked")} (${descartaveis.length})`}
                              </Button>
                            ))}
                          {naFilaPausada && !criaSoNoEnvio && (
                            <span className="basis-full text-xs text-muted-foreground">
                              {t(
                                "This campaign already created the contact and deal for these companies when it started. Unchecking only prevents sending: they stay in the pipeline.",
                              )}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
                        <tr>
                          {canSelect && (
                            <th className="p-4">
                              <label className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={allSelected}
                                  disabled={busy || elegiveis.length === 0}
                                  onChange={() =>
                                    setSelection(
                                      elegiveis.map((c) => c.id),
                                      !allSelected,
                                    )
                                  }
                                  aria-label={t("Toggle selection of all companies")}
                                />
                                <span>{t("Reach out")}</span>
                              </label>
                            </th>
                          )}
                          <th className="p-4">{t("Business")}</th>
                          <th className="p-4">{t("Information")}</th>
                          <th className="p-4">{t("Progress")}</th>
                          <th className="p-4">{t("Audit")}</th>
                          <th className="p-4">{t("Conversation")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visiveis.map((c) => (
                          <tr key={c.id} className="border-b last:border-0">
                            {canSelect && (
                              <td className="p-4 align-top">
                                {marcavel(c) && (
                                  <input
                                    type="checkbox"
                                    checked={c.selected !== false}
                                    disabled={busy}
                                    onChange={() => setSelection([c.id], c.selected === false)}
                                    aria-label={t("Mark company for outreach")}
                                  />
                                )}
                              </td>
                            )}
                            <td className="p-4 align-top">
                              <p className="font-medium">{c.data.name}</p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {c.data.category}
                              </p>
                              <p className="mt-1 text-xs">{c.data.phone ?? t("No phone number")}</p>
                              {c.data.phone && c.data.whatsapp?.existe === true && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {t("Has WhatsApp")}
                                </p>
                              )}
                              {c.data.phone && c.data.whatsapp?.existe === false && (
                                <p className="mt-1 text-xs font-medium">{t("No WhatsApp")}</p>
                              )}
                            </td>
                            <td className="max-w-64 p-4 align-top">
                              <p className="text-xs text-muted-foreground">{c.data.address}</p>
                              {safePublicLink(c.data.website) && (
                                <a
                                  className="mt-1 block underline"
                                  href={safePublicLink(c.data.website)}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {t("Company website")}
                                </a>
                              )}
                              <p className="mt-1 text-xs text-muted-foreground">
                                {c.data.rating ?? "—"} ★ · {c.data.reviews ?? 0} {t("reviews")}
                              </p>
                              {c.data.emails.map((email) => (
                                <p key={email} className="mt-1 text-xs break-all">
                                  {email}
                                </p>
                              ))}
                            </td>
                            <td className="max-w-64 p-4 align-top">
                              <Badge variant="outline">{t(labels[c.progress] ?? c.progress)}</Badge>
                              {c.error && (
                                <p className="mt-2 text-xs text-muted-foreground">{t(c.error)}</p>
                              )}
                              {c.message_status && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {t("Message:")} {c.message_status}
                                </p>
                              )}
                              {/* Só quem já recebeu a 1ª mensagem: o worker grava automatic_sends=1 quando ela sai. */}
                              {campaign?.config?.exit_offer === "second_message" &&
                                (c.automatic_sends ?? 0) > 0 && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {c.exit_offered_at
                                    ? t("Opt-out offered")
                                    : t("Opt-out not offered yet")}
                                </p>
                              )}
                            </td>
                            <td className="max-w-80 p-4 align-top">
                              <AuditoriaDoCandidato
                                candidateId={c.id}
                                data={c.data}
                                ofertas={ofertasDaCampanha}
                                nicho={nichoDaCampanha || c.data.category || ""}
                                status={c.status ?? c.progress}
                                disabled={busy}
                                temAgente={podeGerarPreviaAMao}
                                sobrescritaVocabulario={data?.personalizacao?.vocabulario ?? null}
                                onReanalisar={reanalisarSite}
                                onPrevia={preverAbordagem}
                              />
                              <PreviaNaLinha
                                candidato={c}
                                temAgente={temAgenteNaCampanha}
                                previaDesligada={!opcoes.gerarPrevia}
                                agoraIso={agora}
                              />
                            </td>
                            <td className="p-4 align-top">
                              {c.conversation_id && (
                                <Link
                                  className="underline"
                                  href={`/app/inbox?id=${c.conversation_id}`}
                                >
                                  {t("Open in Inbox")}
                                </Link>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
