"use client";
/** Main configuration form for an mcp_agent (Spec 12 §3 / S-13.11). */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TokenCounter } from "@/lib/ui/TokenCounter";
import { Info } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import Link from "next/link";

import { TETO_TOOLS_POR_AGENTE } from "@/lib/mcp/tools/selecao-por-pacote";
import { PROVEDOR_POR_ASSINATURA, PROVEDORES } from "@/lib/ai/pontos/provedores";

import { ModelPicker, useModelMeta } from "./ModelPicker";
import { CHAVE_DA_INSTALACAO, CredentialPicker, STATUS_LABEL, findCredential } from "./CredentialPicker";
import { rotuloDoEstadoDoCanal } from "@/lib/channels/estado";
import { decidirAvisoDoModoDeTeste } from "@/lib/ai/elegibilidade/aviso-do-modo-de-teste";
import { AvisoDoModoDeTeste } from "./AvisoDoModoDeTeste";
import { bloqueioDePublicacao } from "@/lib/ai/agents/bloqueio-de-publicacao";
import { mesmoRascunho } from "@/lib/ai/agents/mesmo-rascunho";
import {
  CODIGO_NOME_DE_AGENTE_EM_USO,
  NOME_DE_AGENTE_EM_USO,
  RASCUNHO_SALVO_NOME_NAO_MUDOU,
} from "@/lib/ai/agents/nome-repetido";
import { ToolPicker, useCatalogoDeFerramentas } from "./ToolPicker";
import { RolagemDeChegada, type Chegada } from "@/lib/ui/rolagem-de-chegada";
import { TriggerEditor, type TriggerValue } from "./TriggerEditor";
import { HandoffKeywordsInput } from "./HandoffKeywordsInput";
import { LimiarDeSentimento } from "./LimiarDeSentimento";
import { VozDoAgente } from "./VozDoAgente";
import { FollowupFlowPicker } from "./FollowupFlowPicker";
import {
  FollowupWindowEditor,
  type FollowupWindowValue,
} from "./FollowupWindowEditor";
import { PainelDoOperador } from "./PainelDoOperador";
import { PainelDeSeguranca } from "./PainelDeSeguranca";
import { BasesDoAgente, type MaterialDoAcervo } from "./BasesDoAgente";
import { SkillsDoAgente } from "./SkillsDoAgente";
import type { SkillDisponivel } from "@/lib/ai/skills/skills-do-agente";
import { FunisDoAgente, type CoberturaPorFunil } from "./FunisDoAgente";
import { PublishConfirmDialog } from "./PublishConfirmDialog";
import { ComandosDoCelular } from "./ComandosDoCelular";
import { FraseDoAviso } from "./FraseDoAviso";
import { ServidorExternoNoAtendimento } from "./ServidorExternoNoAtendimento";
import { ServidoresMcpDoAgente } from "./ServidoresMcpDoAgente";
import {
  saveAgentDraftAction,
  publishAgentAction,
  createMcpAgentAction,
} from "../_actions";

import {
  versionCreateSchema,
  agentMcpCreateSchema,
  agentMcpPatchSchema,
} from "@/lib/ai/agents/validation";
import type { SelectableChannel as ChannelSessionLite } from "@/lib/channels/selectable";
import type { AgentRow } from "@/hooks/ai/useAgent";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";
import type { CredentialRow, Provider } from "@/hooks/ai/useCredentials";
import { credentialStatus } from "@/hooks/ai/useCredentials";
import type { FunilDaResposta } from "@/hooks/pipelines/usePipelines";
import { callbacksHabilitados } from "@/lib/followup/callback-policy";
import {
  EscolhaQuandoHaCompromisso,
  lerEscolhaNoEnvio,
} from "@/components/agenda/EscolhaQuandoHaCompromisso";
import type { EscolhaNoEnvio } from "@/lib/agenda/escolha-no-envio";

/**
 * The channel offered in the selector is exactly what `listSelectableChannels`
 * returns — an alias, not a copy of the shape, so the screen cannot diverge …
 */
export type { ChannelSessionLite };

/** The id connecting the "Publish" button to the TEXT explaining why it is disabled. */
const PUBLISH_REASON_ID = "motivo-do-publicar";

/**
 * The id connecting the name FIELD to the message returned by the server when the name
 * already existed in the organization (#3952).
 */
const NAME_ERROR_ID = "erro-do-nome";

interface BaseProps {
  credentials: CredentialRow[];
  /**
   * Providers whose keys came with the INSTALLATION (`.env`), not from the
   * Credentials screen.
   */
  provedoresDaInstalacao?: string[];
  /**
   * The provider the organization already uses — `organizations.settings.llm.provider`,
   * read by the CREATE page together with the credentials.
   */
  provedorPadrao?: string;
  /**
   * The providers THIS installation offers — the server filters by
   * `idsDosProvedoresOferecidos` (the ChatGPT subscription only with the module …
   */
  provedoresOferecidos?: readonly string[];
  channelSessions: ChannelSessionLite[];
  routerMembership?: { routerId: string; routerName: string; channelSessionId: string; channelStatus: string | null } | null;
  readOnly?: boolean;
  organizationTimezone?: string;
  /**
   * The optional `mcp_por_agente` module (doc 252) is enabled in this installation.
   * Absent = disabled (fail closed): the MCP Servers section is hidden.
   */
  mcpPorAgente?: boolean;
}

interface EditProps extends BaseProps {
  mode: "edit";
  agent: AgentRow;
  /** CURRENT draft (newer than the published version) — `null` if absent. */
  draft: AgentVersionRow | null;
  published: AgentVersionRow | null;
  /**
   * The version used to hydrate the form: current draft > published >
   * most recent existing version. Decided in `lib/ai/agents/versoes-da-tela.ts`.
   */
  base?: AgentVersionRow | null;
  /** Draft older than the published version — shown as a warning, never opened. */
  draftObsoleto?: AgentVersionRow | null;
}

interface CreateProps extends BaseProps {
  mode: "create";
}

type Props = (EditProps | CreateProps) & {
  /** The organization's pipelines, for scope selection (spec 17 step 3). */
  funis?: FunilDaResposta[];
  /** How much of each pipeline the assistant can navigate (spec 17 step 4). */
  cobertura?: CoberturaPorFunil;
  /** The organization's knowledge base, for the assistant to choose what it consults (0181). */
  materiais?: MaterialDoAcervo[];
  /** The organization's skills (organization and platform), for per-agent selection (9107). */
  skills?: SkillDisponivel[];
};

interface FormState {
  name: string;
  description: string;
  priority: number;
  provider: Provider;
  model: string;
  credential_id: string;
  channel_session_id: string;
  system_prompt: string;
  tool_ids: string[];
  trigger_config: TriggerValue;
  max_steps: number;
  token_budget: number;
  cost_budget_cents: number;
  history_message_window: number;
  history_token_window: number;
  handoff_keywords: string[];
  handoff_tool_enabled: boolean;
  /**
   * The key by LEGAL SUBJECT (#2097, #2156) — sibling to the one above, except it
   * does not remove the tool:
   */
  handoff_legal_enabled: boolean;
  /** View photos sent by the customer (9108). Default ON, matching the column. */
  image_vision_enabled: boolean;
  proposal_ai_draft_enabled: boolean;
  cases_enabled: boolean;
  split_messages: boolean;
  split_max_chars: number;
  /** Agent burst window (ms). `null` = use the installation env. */
  inbound_debounce_ms: number | null;
  reply_min_interval_ms: number | null;
  followup: FollowupValue;
  voz_enabled: boolean;
  voz_quando: "nunca" | "espelhar" | "sempre" | "quando_pede";
  // OPERATOR role (spec 16 §3.2) — what changes the system after the conversation.
  operator_enabled: boolean;
  /** "" = inherits the Conversational role's model (becomes null in the payload). */
  operator_model: string;
  operator_tool_ids: string[];
  pipeline_ids: string[];
  knowledge_source_ids: string[];
  /** `null` = all skills (default); `[]` = none. */
  skill_names: string[] | null;
}

interface FollowupValue {
  enabled: boolean;
  flow_pointer_ids: string[];
  callback_enabled: boolean;
  /** Absent in older versions; null = no custom window. */
  send_window?: FollowupWindowValue | null;
  /** #3813 — "When the contact has a scheduled appointment" for THIS agent. */
  quando_ha_compromisso?: EscolhaNoEnvio;
}

const DEFAULT_FOLLOWUP: FollowupValue = {
  enabled: false,
  flow_pointer_ids: [],
  send_window: null,
  callback_enabled: true,
};

const DEFAULT_TRIGGER: TriggerValue = {
  events: ["message"],
  filters: {
    ignore_groups: true,
    ignore_self: true,
    keyword_regex: null,
    business_hours: null,
  },
  concurrency: "one_per_conversation",
};

const WITHOUT_SUBSCRIPTION: readonly string[] = PROVEDORES.map((p) => p.id).filter(
  (id) => id !== PROVEDOR_POR_ASSINATURA,
);

/** The initial provider for an agent that does not have a version yet. */
export function provedorInicial(
  defaultProvider?: string,
  offered: readonly string[] = WITHOUT_SUBSCRIPTION,
): Provider {
  if (defaultProvider && offered.includes(defaultProvider)) {
    return defaultProvider as Provider;
  }
  return "anthropic";
}

export function buildState(args: {
  agent?: AgentRow;
  version: AgentVersionRow | null;
  t: (text: string) => string;
  /** The provider the ORGANIZATION already uses (`organizations.settings.llm.provider`). */
  provedorPadrao?: string;
  provedoresOferecidos?: readonly string[];
}): FormState {
  const { agent, version, t, provedorPadrao: defaultProvider, provedoresOferecidos: offeredProviders } = args;
  return {
    name: agent?.name ?? "",
    description: agent?.description ?? "",
    priority: agent?.priority ?? 0,
    provider: (version?.provider as Provider) ?? provedorInicial(defaultProvider, offeredProviders),
    model: version?.model ?? "",
    // Stored `null` = the version uses the installation key. Without this mapping,
    // reopening the agent would show a blank field and ask for a new selection.
    credential_id: version ? (version.credential_id ?? CHAVE_DA_INSTALACAO) : "",
    channel_session_id: version?.channel_session_id ?? "",
    // The DEFAULT becomes the agent's actual prompt if no one edits it — so it is
    // genuinely translated (not just the interface):
    system_prompt:
      version?.system_prompt ??
      t("You are a support agent. Respond politely and clearly, in English."),
    tool_ids: version?.tool_ids ?? [],
    trigger_config: (version?.trigger_config as unknown as TriggerValue) ?? DEFAULT_TRIGGER,
    max_steps: version?.max_steps ?? 10,
    token_budget: version?.token_budget ?? 50_000,
    cost_budget_cents: version?.cost_budget_cents ?? 50,
    history_message_window: version?.history_message_window ?? 20,
    history_token_window: version?.history_token_window ?? 8_000,
    handoff_keywords: version?.handoff_keywords ?? [
      "talk to a human",
      "human agent",
      "real person",
    ],
    handoff_tool_enabled: version?.handoff_tool_enabled ?? true,
    handoff_legal_enabled: version?.handoff_legal_enabled ?? true,
    // `?? true`: versions predating 9108 could see photos, and still can.
    image_vision_enabled: version?.image_vision_enabled ?? true,
    proposal_ai_draft_enabled: version?.proposal_ai_draft_enabled ?? true,
    cases_enabled: version?.cases_enabled ?? false,
    split_messages: version?.split_messages ?? false,
    split_max_chars: version?.split_max_chars ?? 600,
    inbound_debounce_ms: version?.inbound_debounce_ms ?? null,
    reply_min_interval_ms: version?.reply_min_interval_ms ?? null,
    followup: version?.followup
      ? {
          ...DEFAULT_FOLLOWUP,
          ...version.followup,
          callback_enabled: callbacksHabilitados(version.followup),
        }
      : DEFAULT_FOLLOWUP,
    voz_enabled: version?.voz_enabled ?? false,
    voz_quando: version?.voz_quando ?? "espelhar",
    operator_enabled: version?.operator_enabled ?? false,
    // The form uses "" where the database uses null — a controlled Select does not accept null.
    // The conversion back happens in `toVersionPayload`, in one place.
    operator_model: version?.operator_model ?? "",
    operator_tool_ids: version?.operator_tool_ids ?? [],
    // `?? []` = no pipelines. A new agent starts with none, matching the database.
    pipeline_ids: version?.pipeline_ids ?? [],
    // `?? []` = no materials. Same safe direction: do less.
    knowledge_source_ids: version?.knowledge_source_ids ?? [],
    // `?? null` = all: versions predating 9107 made no selection, so the runtime provides all.
    skill_names: version?.skill_names ?? null,
  };
}

/** The three columns that live in `ai_agents`, not `ai_agent_versions`. */
function toRegistryPayload(s: FormState) {
  return {
    name: s.name.trim(),
    // "" in the screen means DELETE, and deletion is `null` in the database — `undefined` means
    // "unchanged", and the old description would survive an emptied field.
    description: s.description.trim() === "" ? null : s.description.trim(),
    priority: s.priority,
  };
}

function toVersionPayload(s: FormState) {
  return {
    system_prompt: s.system_prompt,
    provider: s.provider,
    model: s.model,
    // The token belongs to the SCREEN; the version contract uses `null` = installation key.
    credential_id: s.credential_id === CHAVE_DA_INSTALACAO ? null : s.credential_id,
    // "" in the screen means "I have not chosen a number yet"; in the version contract this is
    // `null`.
    channel_session_id: s.channel_session_id === "" ? null : s.channel_session_id,
    tool_ids: s.tool_ids,
    trigger_config: s.trigger_config,
    max_steps: s.max_steps,
    token_budget: s.token_budget,
    cost_budget_cents: s.cost_budget_cents,
    history_message_window: s.history_message_window,
    history_token_window: s.history_token_window,
    handoff_keywords: s.handoff_keywords,
    handoff_tool_enabled: s.handoff_tool_enabled,
    handoff_legal_enabled: s.handoff_legal_enabled,
    image_vision_enabled: s.image_vision_enabled,
    proposal_ai_draft_enabled: s.proposal_ai_draft_enabled,
    cases_enabled: s.cases_enabled,
    split_messages: s.split_messages,
    split_max_chars: s.split_max_chars,
    inbound_debounce_ms: s.inbound_debounce_ms,
    reply_min_interval_ms: s.reply_min_interval_ms,
    followup: s.followup,
    voz_enabled: s.voz_enabled,
    voz_quando: s.voz_quando,
    operator_enabled: s.operator_enabled,
    // "" (not selected) → null (inherits the Conversational role's). Same concept in
    // different layers; the mapping lives HERE so it does not spread.
    operator_model: s.operator_model.trim() === "" ? null : s.operator_model.trim(),
    operator_tool_ids: s.operator_tool_ids,
    pipeline_ids: s.pipeline_ids,
    knowledge_source_ids: s.knowledge_source_ids,
    skill_names: s.skill_names,
  };
}

/** What the screen payload becomes AFTER the server accepts it. */
function payloadToBeSaved(s: FormState) {
  const raw = { cadastro: toRegistryPayload(s), versao: toVersionPayload(s) };
  const version = versionCreateSchema.safeParse(raw.versao);
  const registry = agentMcpPatchSchema.safeParse(raw.cadastro);
  return {
    cadastro: registry.success ? registry.data : raw.cadastro,
    versao: version.success ? version.data : raw.versao,
  };
}

export function AgentForm(props: Props) {
  const t = useT();
  const pipelines = props.funis ?? [];
  const materiais = props.materiais ?? [];
  const skills = props.skills ?? [];
  const router = useRouter();
  const isEdit = props.mode === "edit";
  const readOnly = props.readOnly ?? false;

  const baseline = React.useMemo(() => {
    if (isEdit) {
      // `base` already carries the rule (current draft > published > latest version).
      // The fallback is for callers that do not pass it yet;
      const ref = props.base ?? props.draft ?? props.published;
      return buildState({ agent: props.agent, version: ref, t });
    }
    return buildState({
      version: null,
      t,
      provedorPadrao: props.provedorPadrao,
      provedoresOferecidos: props.provedoresOferecidos,
    });
  }, [isEdit, props, t]);

  const [form, setForm] = React.useState<FormState>(baseline);
  const [saving, setSaving] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  /** Arrival via the "Open agent" link on the Cases screen (`#cases_enabled`, #3975). */
  const [chegada, setChegada] = React.useState<Chegada | null>(null);
  React.useEffect(() => {
    if (window.location.hash === "#cases_enabled") {
      setChegada({ ancora: "cases_enabled", scrollY: window.scrollY });
    }
  }, []);
  const finishArrival = React.useCallback(() => setChegada(null), []);
  const catalogLoading = useCatalogoDeFerramentas().isFetching;
  /**
   * Which role is open. LOCAL state, not a route: switching roles is not
   * navigation — there is one draft, and a URL per role would make the user think …
   */
  const [role, setRole] = React.useState<"conversa" | "operacao" | "seguranca">("conversa");

  /**
   * A SERVER rejection displayed in a FIELD — currently only "this name already exists"
   * (#3952).
   */
  const [serverNameError, setServerNameError] = React.useState<string | null>(null);

  /**
   * The question is "would saving change anything?", not "are the two objects
   * identical".
   */
  const referenciaDoServidor = React.useMemo(
    () => payloadToBeSaved(baseline),
    [baseline],
  );

  /** The draft THIS session just saved. */
  const [saved, setSaved] = React.useState<{
    agentId: string;
    versionId: string;
    versionNumber: number;
    formulario: FormState;
    payload: ReturnType<typeof payloadToBeSaved>;
  } | null>(null);

  const thisAgentId = props.mode === "edit" ? props.agent.id : "";
  /**
   * Holds while the server prop refers to the SAME draft we just saved
   * (or to none, before the refresh arrives).
   */
  const savedHere =
    saved &&
    saved.agentId === thisAgentId &&
    (props.mode !== "edit" ||
      (props.draft ? props.draft.id === saved.versionId : props.published?.id !== saved.versionId))
      ? saved
      : null;

  /** The draft the Publish button publishes: the server's or the one just saved. */
  const draftToPublish =
    (props.mode === "edit" ? props.draft : null) ??
    (savedHere
      ? { id: savedHere.versionId, version_number: savedHere.versionNumber }
      : null);

  const dirty = !mesmoRascunho(
    payloadToBeSaved(form),
    savedHere?.payload ?? referenciaDoServidor,
  );

  function patch(p: Partial<FormState>) {
    setForm((prev) => ({ ...prev, ...p }));
  }

  // When the provider changes, clear the credential and model (they depend on the provider).
  function changeProvider(p: Provider) {
    patch({ provider: p, credential_id: "", model: "" });
  }

  const cred = findCredential(props.credentials, form.credential_id);
  const credSt = cred ? credentialStatus(cred) : null;
  const channelSession = props.channelSessions.find((c) => c.id === form.channel_session_id);
  /**
   * Is the selected channel in test mode and unable to respond to anyone? The screen showed
   * only the name, phone number and connection status;
   */
  const channelNotice = decidirAvisoDoModoDeTeste({ acesso: channelSession?.acessoDaAi ?? null });
  const modelMeta = useModelMeta(form.provider, form.model);

  // Validation (mirrors versionCreateSchema on the client; the server revalidates).
  const validation = React.useMemo(() => {
    const errors: Record<string, string> = {};
    // The messages below appear under the field BEFORE the person tries to
    // save, so they are written as INSTRUCTIONS ("give it a name"), not as …
    if (form.name.trim().length === 0) errors.name = t("Give this agent a name.");
    if (form.name.length > 120) errors.name = t("The name can have up to 120 characters.");
    // The REST route already enforces `0..1000` (`app/api/v1/ai/agents/[id]/route.ts:90`).
    if (!Number.isInteger(form.priority) || form.priority < 0 || form.priority > 1000)
      errors.priority = t("The preference order ranges from 0 to 1000.");
    if (form.system_prompt.trim().length < 10)
      errors.system_prompt = t("Write the agent's instructions (at least one sentence).");
    // `.trim()` because that is what the server measures: `z.string().trim().max(20000)`
    // in lib/ai/agents/validation.ts — trim runs BEFORE max.
    const promptLength = form.system_prompt.trim().length;
    if (promptLength > 20000)
      errors.system_prompt =
        `${t("The instructions have")} ${promptLength.toLocaleString("pt-BR")} ${t("characters, and the maximum is 20,000. Cut")} ` +
        `${(promptLength - 20000).toLocaleString("pt-BR")} ${t("to be able to save.")}`;
    if (!form.model) errors.model = t("Choose the AI model.");
    if (!form.credential_id)
      errors.credential_id = t("Choose the access key for the AI company.");
    // Choosing "this installation's key" for a provider the installation DOES NOT
    // have would publish an agent that fails on every message.
    if (
      form.credential_id === CHAVE_DA_INSTALACAO &&
      !(props.provedoresDaInstalacao ?? []).includes(form.provider)
    )
      errors.credential_id = `${t("This installation doesn't have a key for")} ${form.provider}. ${t("Choose another AI company or add a key.")}`;
    // ⚠️ THE NUMBER DOES NOT GO HERE — by design, not by omission.
    if (form.tool_ids.length > TETO_TOOLS_POR_AGENTE)
      errors.tool_ids = `${t("Maximum of")} ${TETO_TOOLS_POR_AGENTE} ${t("capabilities per agent.")}`;

    // Try the complete schema:
    if (Object.keys(errors).length === 0) {
      const parsed = versionCreateSchema.safeParse(toVersionPayload(form));
      if (!parsed.success) {
        const flat = parsed.error.flatten();
        const first = Object.entries(flat.fieldErrors)[0];
        if (first) errors[first[0]] = first[1]?.[0] ?? t("Invalid field.");
      }
    }
    return errors;
  }, [form, t]);

  const isValid = Object.keys(validation).length === 0;

  /** The "Publish" button hint — one sentence, from ONE reason. */
  const publishBlockReason = React.useMemo(() => {
    if (!isEdit) return t("Save the agent before publishing.");
    const motivo = bloqueioDePublicacao({
      temRascunhoVigente: !!draftToPublish,
      formularioValido: isValid,
      alteracoesNaoSalvas: dirty,
      provedor: form.provider,
      chave: {
        daInstalacao: form.credential_id === CHAVE_DA_INSTALACAO,
        instalacaoTemChaveDoProvedor: (props.provedoresDaInstalacao ?? []).includes(
          form.provider,
        ),
        estadoDaCredencialDaOrg: credSt,
      },
      numero: { estado: channelSession?.status ?? null },
      roteador: props.routerMembership
        ? { estadoDoCanal: props.routerMembership.channelStatus }
        : null,
    });
    if (!motivo) return null;
    switch (motivo.codigo) {
      case "sem_rascunho":
        return t("No draft to publish.");
      case "formulario_invalido":
        return t("Fix the form errors.");
      case "alteracoes_nao_salvas":
        return t("Save the draft before publishing.");
      case "instalacao_sem_chave_do_provedor":
        return `${t("This installation doesn't have a key for")} ${motivo.provedor}. ${t("Choose another AI company or add a key.")}`;
      case "sem_chave":
        return t("Choose the access key for the AI company.");
      case "chave_nao_utilizavel":
        return `${t("Credential")} ${motivo.provedor} ${motivo.estado === "invalid" ? t("invalid") : t("not validated yet")}.`;
      case "sem_numero":
        return t(
          "Choose which WhatsApp number it handles. The draft is saved; connect a number in Connections and come back here to publish.",
        );
      case "numero_desconectado":
        return `${t("WhatsApp number isn't connected (status:")} ${motivo.estado}).`;
    }
  }, [isEdit, props, isValid, dirty, credSt, form.provider, form.credential_id, channelSession, draftToPublish, t]);

  // Handlers

  async function handleSave() {
    if (!isValid) {
      const first = Object.values(validation)[0];
      toast.error(first ?? t("Invalid form."));
      return;
    }
    setSaving(true);
    try {
      if (isEdit) {
        // The same registry rule that the Server Action validates again
        // (_actions.ts, `agentMcpPatchSchema` — not the REST route's, which is …
        const registry = agentMcpPatchSchema.safeParse(toRegistryPayload(form));
        if (!registry.success) {
          toast.error(t("Validation failed."));
          return;
        }
        const res = await saveAgentDraftAction(
          props.agent.id,
          toVersionPayload(form),
          registry.data,
        );
        if (!res.ok) {
          // Name already used in the organization (#3952): the message goes in the name
          // FIELD, where the person looks and fixes it — a toast …
          if (res.error === CODIGO_NOME_DE_AGENTE_EM_USO) {
            setServerNameError(`${t(NOME_DE_AGENTE_EM_USO)} ${t(RASCUNHO_SALVO_NOME_NAO_MUDOU)}`);
            return;
          }
          toast.error(res.message ?? `${t("Error")}: ${res.error}`);
          return;
        }
        // The screen now knows, without waiting for refresh, that the draft is
        // saved: Publish becomes enabled and Save becomes disabled immediately (#3951).
        setSaved({
          agentId: props.agent.id,
          versionId: res.data!.version_id,
          versionNumber: res.data!.version_number,
          formulario: form,
          payload: payloadToBeSaved(form),
        });
        toast.success(`${t("Draft")} v${res.data!.version_number} ${t("saved.")}`);
        router.refresh();
      } else {
        const payload = {
          name: form.name,
          description: form.description.trim() === "" ? undefined : form.description,
          priority: form.priority,
          version: toVersionPayload(form),
        };
        const validated = agentMcpCreateSchema.safeParse(payload);
        if (!validated.success) {
          toast.error(t("Validation failed."));
          return;
        }
        const res = await createMcpAgentAction(validated.data);
        if (!res.ok) {
          // Same handling as save: name rejection belongs in the field (#3952).
          if (res.error === CODIGO_NOME_DE_AGENTE_EM_USO) {
            setServerNameError(t(NOME_DE_AGENTE_EM_USO));
            return;
          }
          toast.error(res.message ?? `${t("Error")}: ${res.error}`);
          return;
        }
        toast.success(t("Agent created."));
        router.push(`/app/ai/agents/${res.data!.agent_id}`);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handlePublish() {
    if (!isEdit || !draftToPublish) return;
    const target = draftToPublish;
    setPublishing(true);
    try {
      const res = await publishAgentAction(props.agent.id, target.id);
      if (!res.ok) {
        toast.error(`${t("Failed to publish:")} ${res.error}`);
        return;
      }
      toast.success(`v${target.version_number} ${t("published and active.")}`);
      setConfirmOpen(false);
      router.refresh();
    } finally {
      setPublishing(false);
    }
  }

  function handleReset() {
    // "Discard" returns to what is SAVED — immediately after saving and before
    // refresh, that is this session's draft, not the prop …
    setForm(savedHere?.formulario ?? baseline);
  }

  const disabled = readOnly || saving || publishing;

  // Status badge
  const statusBadge = (() => {
    if (!isEdit) return <Badge variant="secondary">{t("New")}</Badge>;
    const pubN = props.published?.version_number;
    const draftN = props.draft?.version_number;
    if (pubN && draftN) {
      return (
        <Badge variant="secondary">
          {t("Published")} v{pubN} + {t("Draft")} v{draftN}
        </Badge>
      );
    }
    if (pubN) {
      // The draft older than the published version cannot be opened or published — but disappears
      // without explanation unless named, leaving the author looking for work …
      const obsolete = props.draftObsoleto?.version_number;
      return (
        <Badge
          variant="default"
          title={
            obsolete
              ? `${t("Draft v")}${obsolete}${t(" is older than this version and was superseded by it — it stays in History.")}`
              : undefined
          }
        >
          {t("Published")} v{pubN}
          {obsolete ? ` ${t("(draft v")}${obsolete}${t(" superseded)")}` : ""}
        </Badge>
      );
    }
    if (draftN) return <Badge variant="outline">{t("Draft")} v{draftN}</Badge>;
    // No draft and no published version: the form opened from the latest version
    // that existed (props.base), not from the default text.
    if (props.base) {
      return (
        <Badge variant="outline">
          {t("Paused")} {t("· editing v")}{props.base.version_number}
        </Badge>
      );
    }
    return <Badge variant="outline">{t("No version")}</Badge>;
  })();

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">
              {isEdit ? props.agent.name : t("New agent")}
            </h2>
            {statusBadge}
          </div>
          {isEdit && props.agent.description ? (
            <p className="text-xs text-muted-foreground">{props.agent.description}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isEdit ? (
            <Button
              variant="outline"
              onClick={handleReset}
              disabled={!dirty || disabled}
            >
              {t("Discard changes")}
            </Button>
          ) : null}
          <Button onClick={handleSave} disabled={(!dirty && isEdit) || disabled || !isValid}>
            {saving ? t("Saving…") : isEdit ? t("Save draft") : t("Create agent")}
          </Button>
          {isEdit ? (
            <span title={publishBlockReason ?? undefined}>
              <Button
                variant="default"
                onClick={() => setConfirmOpen(true)}
                disabled={disabled || publishBlockReason !== null}
                aria-describedby={publishBlockReason ? PUBLISH_REASON_ID : undefined}
              >
                {publishing
                  ? t("Publishing…")
                  : draftToPublish
                    ? `${t("Publish v")}${draftToPublish.version_number}`
                    : t("Publish")}
              </Button>
            </span>
          ) : null}
        </div>
      </div>

      {/*
        THE REASON ON SCREEN, not only in `title` (issue #951).

        The span's `title` above remains available to mouse users, but it requires
        hover: touchscreens have none, and a disabled button is not in the
        Tab order — the blocking explanation was inaccessible precisely
        to those who need it most. Here the SAME reason (`publishBlockReason`) is
        visible text, and the button's `aria-describedby` announces it with the label.
      */}
      {isEdit && publishBlockReason ? (
        <p
          id={PUBLISH_REASON_ID}
          data-testid={PUBLISH_REASON_ID}
          role="status"
          aria-live="polite"
          className="-mt-2 text-xs text-muted-foreground"
        >
          {publishBlockReason}
        </p>
      ) : null}

      {/*
        ROLE-BASED NAVIGATION (spec 16 §6). One form, one save — roles are
        SECTIONS, not separate screens: separate tabs with their own save would
        let users publish half the configuration and create two paths to the
        same `ai_agent_versions`.

        Labels describe what each role DOES. "Conversador"/"Operador" is our
        internal vocabulary; users configuring it think of who talks to their customer and
        who organizes their operation.
      */}
      <div className="flex flex-wrap gap-1 border-b" role="tablist" aria-label={t("Agent roles")}>
        {(
          [
            ["conversa", t("Talks with the client")],
            ["operacao", t("Organizes the system")],
            // THE THIRD ROLE. The label says what it DOES, like the other two:
            // "Security" is our name;
            ["seguranca", t("Checks before sending")],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={role === id}
            data-testid={`papel-${id}`}
            onClick={() => setRole(id)}
            className={
              role === id
                ? "border-b-2 border-foreground px-3 py-2 text-sm font-medium"
                : "border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
            }
          >
            {t(label)}
          </button>
        ))}
      </div>

      {role === "seguranca" ? <PainelDeSeguranca /> : null}

      {role === "operacao" ? (
        <PainelDoOperador
          enabled={form.operator_enabled}
          onEnabledChange={(v) => patch({ operator_enabled: v })}
          model={form.operator_model}
          onModelChange={(v) => patch({ operator_model: v })}
          provider={form.provider}
          toolIds={form.operator_tool_ids}
          onToolIdsChange={(ids) => patch({ operator_tool_ids: ids })}
          modeloDoConversador={form.model}
          agentId={props.mode === "edit" ? props.agent.id : null}
          disabled={disabled}
        />
      ) : null}

      {/* Belongs in OPERATION, not conversation: it grants permission to change
          deals, not to speak with customers — the same separation spec 16
          established elsewhere on this screen. */}
      {role === "operacao" ? (
        <>
          {/*
            THE PACKAGE ENABLED WITHOUT A SELECTED PIPELINE (issue #4118, outcome 3).

            The "Mover oportunidade de etapa" tool alone moves nothing: the
            checkboxes below determine WHICH pipelines the agent may change. Enabling
            "Vender e mover o funil" without selecting a pipeline publishes an agent that
            talks but does not organize — discovered only when starting a campaign,
            through a rejection on another screen.

            WARNING, not a blocker: this is a legitimate setup (an agent that only
            talks), and blocking publication would turn a valid
            choice into an error. That is why this paragraph is not part of
            `publishBlockReason` or `isValid` — it informs and disappears automatically
            when the first checkbox is selected.
          */}
          {form.operator_tool_ids.includes("crm_move_lead_stage") &&
          form.pipeline_ids.length === 0 ? (
            <p
              data-testid="aviso-vender-sem-funil"
              role="status"
              className="rounded-md border border-dashed border-amber-500/40 p-3 text-xs text-amber-700 dark:text-amber-400"
            >
              {t(
                'The "Sell and move the pipeline" bundle is on, but no pipeline is checked just below: the agent won\'t be able to move deals in any pipeline, and a Prospecting campaign won\'t start with it like this. It\'s not a block — you can save and publish now and check the pipeline later.',
              )}
            </p>
          ) : null}
          <FunisDoAgente
            funis={pipelines}
            cobertura={props.cobertura}
            value={form.pipeline_ids}
            onChange={(ids) => patch({ pipeline_ids: ids })}
            disabled={disabled}
          />
        </>
      ) : null}

      {/* Two-column grid */}
      <div className={role === "conversa" ? "grid grid-cols-1 gap-4 lg:grid-cols-2" : "hidden"}>
        {/* COLUMN 1 */}
        <div className="space-y-4">
          {/* Identification */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Who this agent is")}</h3>
            <div className="space-y-1">
              <Label htmlFor="name">{t("Name")}</Label>
              <Input
                id="name"
                value={form.name}
                onChange={(e) => {
                  // Typing is the response to the rejection: the name changed, so the
                  // "already exists" message no longer applies to the field value.
                  if (serverNameError) setServerNameError(null);
                  patch({ name: e.target.value });
                }}
                disabled={disabled}
                maxLength={120}
                aria-invalid={!!validation.name || !!serverNameError}
                aria-describedby={serverNameError ? NAME_ERROR_ID : undefined}
              />
              {validation.name ? (
                <p className="text-xs text-destructive">{validation.name}</p>
              ) : null}
              {/*
                The SERVER rejection, beneath the field that caused it — not in
                a corner toast (#3952). `role="alert"` because the sentence appears
                after submission: screen-reader users must hear it without
                searching the page.
              */}
              {serverNameError ? (
                <p
                  id={NAME_ERROR_ID}
                  data-testid="erro-do-nome"
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {serverNameError}
                </p>
              ) : null}
            </div>
            <div className="space-y-1">
              <Label htmlFor="description">{t("Description")}</Label>
              <Textarea
                id="description"
                value={form.description}
                onChange={(e) => patch({ description: e.target.value })}
                disabled={disabled}
                rows={2}
                maxLength={2000}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="priority">{t("Preference order (0 to 1000)")}</Label>
              <Input
                id="priority"
                type="number"
                min={0}
                max={1000}
                step={1}
                value={form.priority}
                onChange={(e) => patch({ priority: Number(e.target.value) })}
                disabled={disabled}
                aria-invalid={!!validation.priority}
              />
              {validation.priority ? (
                <p className="text-xs text-destructive">{validation.priority}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {t(
                  "When more than one agent can handle the same conversation, the one with the higher number tries first. If you only have one agent, you can leave it as is.",
                )}
              </p>
            </div>
          </Card>

          {/* Provider + credential + model */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("The intelligence it uses")}</h3>
            <div className="space-y-1">
              <Label htmlFor="provider">{t("AI company")}</Label>
              <Select
                value={form.provider}
                onValueChange={(v) => changeProvider(v as Provider)}
                disabled={disabled}
              >
                <SelectTrigger id="provider">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/*
                    Derived from PROVEDORES, never handwritten: this list had
                    three fixed entries while the system supported four, and
                    OpenRouter — installer option [1] — was missing. An
                    agent published with it opened with a BLANK field because
                    no entry matched its value, and the first silent save
                    replaced the owner's provider with another.
                  */}
                  {/*
                    Only what the installation offers — plus the saved provider,
                    so the field does not open blank (the same defect as above);
                    saving is what rejects a disabled provider.
                  */}
                  {PROVEDORES.filter(
                    (p) =>
                      (props.provedoresOferecidos ?? WITHOUT_SUBSCRIPTION).includes(p.id) ||
                      p.id === form.provider,
                  ).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <ModelPicker
              provider={form.provider}
              value={form.model}
              onChange={(modelId) => patch({ model: modelId })}
              disabled={disabled}
              id="model"
            />
            {validation.model ? (
              <p className="text-xs text-destructive">{validation.model}</p>
            ) : null}

            <CredentialPicker
              provider={form.provider}
              credentials={props.credentials}
              value={form.credential_id}
              onChange={(id) => patch({ credential_id: id })}
              disabled={disabled}
              id="credential_id"
              instalacaoTemChave={(props.provedoresDaInstalacao ?? []).includes(form.provider)}
            />
            {validation.credential_id ? (
              <p className="text-xs text-destructive">{validation.credential_id}</p>
            ) : null}
            {cred && credSt && credSt !== "validated" ? (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                {t("Selected credential has status")} {t(STATUS_LABEL[credSt])}
                {t(". Publish blocked until validated.")}
              </p>
            ) : null}
          </Card>

          {/* WhatsApp session */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Which number it handles")}</h3>
            {props.routerMembership && (
              <div className="flex items-start gap-2 rounded-md bg-accent-soft p-3 text-xs text-text-muted">
                <Info className="mt-0.5 shrink-0" aria-hidden />
                <p>
                  {t("This agent is triggered by the router")}{" "}
                  <Link
                    href={`/app/ai/routers/${props.routerMembership.routerId}`}
                    className="font-medium underline underline-offset-2"
                  >
                    «{props.routerMembership.routerName}»
                  </Link>{" "}
                  {t("— publishing uses the router's channel; this specialist has no number of its own.")}
                </p>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="channel_session_id">{t("Connected number")}</Label>
              <Select
                value={form.channel_session_id || undefined}
                onValueChange={(v) => patch({ channel_session_id: v })}
                disabled={disabled}
              >
                <SelectTrigger id="channel_session_id">
                  <SelectValue placeholder={t("Select a number")} />
                </SelectTrigger>
                <SelectContent>
                  {props.channelSessions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {/*
                        The state used to appear RAW here — the option read "org_2dd5e6ea ·
                        STARTING", combining the session's internal identifier with
                        the database's English enum. The name is now never the
                        identifier (see `nomeDoCanal`), and the state goes through
                        the same translation as the Connections screen.
                      */}
                      {s.display_name}
                      {s.phone_number ? ` · ${s.phone_number}` : ""} ·{" "}
                      {rotuloDoEstadoDoCanal(s.status, t)}
                    </SelectItem>
                  ))}
                  {props.channelSessions.length === 0 ? (
                    <SelectItem value="__none__" disabled>
                      {t("No number connected")}
                    </SelectItem>
                  ) : null}
                </SelectContent>
              </Select>
              <AvisoDoModoDeTeste aviso={channelNotice} podeConfigurar={!readOnly} />
              {/*
                NOT an error: this is normal before the device is paired.
                Previously this line was red and came from `validation`, which also
                blocked saving — a fresh-install owner could write
                the entire prompt but could not save anything.
              */}
              {!form.channel_session_id && !props.routerMembership ? (
                <p className="text-xs text-muted-foreground">
                  {props.channelSessions.length === 0 ? (
                    <>
                      {t("No number connected yet — the draft saves without it.")}{" "}
                      <Link
                        href="/app/connections"
                        className="font-medium text-foreground underline underline-offset-4"
                      >
                        {t("Connect WhatsApp")}
                      </Link>{" "}
                      {t("to be able to publish.")}
                    </>
                  ) : (
                    t("Choose the number to be able to publish. Without it, the draft saves but doesn't handle conversations.")
                  )}
                </p>
              ) : null}
            </div>
          </Card>

          {/* Limits */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Safety limits")}</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="max_steps">{t("Actions per conversation (1 to 25)")}</Label>
                <Input
                  id="max_steps"
                  type="number"
                  min={1}
                  max={25}
                  value={form.max_steps}
                  onChange={(e) => patch({ max_steps: Number(e.target.value) })}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="token_budget">{t("Text volume per conversation")}</Label>
                <Input
                  id="token_budget"
                  type="number"
                  min={1000}
                  max={500000}
                  step={1000}
                  value={form.token_budget}
                  onChange={(e) => patch({ token_budget: Number(e.target.value) })}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cost_budget_cents">{t("Maximum cost per conversation (cents)")}</Label>
                <Input
                  id="cost_budget_cents"
                  type="number"
                  min={1}
                  max={10000}
                  value={form.cost_budget_cents}
                  onChange={(e) => patch({ cost_budget_cents: Number(e.target.value) })}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="history_message_window">{t("Previous messages it reads")}</Label>
                <Input
                  id="history_message_window"
                  type="number"
                  min={0}
                  max={200}
                  value={form.history_message_window}
                  onChange={(e) =>
                    patch({ history_message_window: Number(e.target.value) })
                  }
                  disabled={disabled}
                />
              </div>
              <div className="col-span-2 space-y-1">
                <Label htmlFor="history_token_window">{t("Maximum size of that history")}</Label>
                <Input
                  id="history_token_window"
                  type="number"
                  min={0}
                  max={50000}
                  step={500}
                  value={form.history_token_window}
                  onChange={(e) =>
                    patch({ history_token_window: Number(e.target.value) })
                  }
                  disabled={disabled}
                />
              </div>
              <div className="col-span-2 space-y-1">
                <Label htmlFor="inbound_debounce_ms">
                  {t("Wait before replying (seconds)")}
                </Label>
                <Input
                  id="inbound_debounce_ms"
                  type="number"
                  min={0}
                  max={60}
                  step={1}
                  placeholder={t("Empty = installation default")}
                  value={
                    form.inbound_debounce_ms === null
                      ? ""
                      : String(Math.round(form.inbound_debounce_ms / 1000))
                  }
                  onChange={(e) => {
                    const raw = e.target.value;
                    // Empty = use the installation env (null field). The UI speaks in
                    // SECONDS;
                    patch({
                      inbound_debounce_ms:
                        raw === ""
                          ? null
                          : Math.round(Math.max(0, Math.min(60, Number(raw))) * 1000),
                    });
                  }}
                  disabled={disabled}
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    "Messages from the same contact within this time become a single reply. Empty uses the installation's default window (maximum 60 seconds).",
                  )}
                </p>
              </div>
              <div className="col-span-2 space-y-1">
                <Label htmlFor="reply_min_interval_ms">
                  {t("Pause between one reply and the next (seconds)")}
                </Label>
                <Input
                  id="reply_min_interval_ms"
                  type="number"
                  min={0}
                  max={600}
                  step={1}
                  placeholder={t("Empty = no pause")}
                  value={
                    form.reply_min_interval_ms === null
                      ? ""
                      : String(Math.round(form.reply_min_interval_ms / 1000))
                  }
                  onChange={(e) => {
                    const raw = e.target.value;
                    // Empty = no pause (null field). The UI speaks in SECONDS;
                    patch({
                      reply_min_interval_ms:
                        raw === ""
                          ? null
                          : Math.round(Math.max(0, Math.min(600, Number(raw))) * 1000),
                    });
                  }}
                  disabled={disabled}
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    "After the AI replies to a conversation, it only replies again after this time. Whatever the customer writes in the meantime is answered together. Empty or 0 = no pause (maximum 600 seconds).",
                  )}
                </p>
              </div>
            </div>
          </Card>
        </div>

        {/* COLUMN 2 */}
        <div className="space-y-4">
          {/* Prompt */}
          <Card className="space-y-2 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">{t("Its instructions")}</h3>
              <div className="flex items-center gap-2">
                {/* The counter warns BEFORE the error: users pasting a
                    large text immediately see that it will not fit, instead of
                    finding out later — or never. */}
                <span
                  data-testid="contador-do-prompt"
                  className={
                    form.system_prompt.trim().length > 20000
                      ? "text-xs text-destructive"
                      : "text-xs text-muted-foreground"
                  }
                >
                  {form.system_prompt.trim().length.toLocaleString("pt-BR")}/20.000
                </span>
                <TokenCounter
                  text={form.system_prompt}
                  contextWindow={modelMeta?.context_window ?? null}
                  className="text-xs"
                />
              </div>
            </div>
            <Textarea
              value={form.system_prompt}
              onChange={(e) => patch({ system_prompt: e.target.value })}
              disabled={disabled}
              rows={12}
              /** NO `maxLength`, and that is the fix — not an oversight. */
              spellCheck={false}
              className="font-mono text-xs"
              aria-invalid={!!validation.system_prompt}
            />
            {validation.system_prompt ? (
              <p className="text-xs text-destructive">{validation.system_prompt}</p>
            ) : null}
          </Card>

          {/* Response style (message splitting — Wave 4) */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Response style")}</h3>
            <div className="flex items-center gap-2">
              <Switch
                id="split_messages"
                checked={form.split_messages}
                onCheckedChange={(v) => patch({ split_messages: v })}
                disabled={disabled}
              />
              <Label htmlFor="split_messages">
                {t("Reply in several short messages (like a person typing)")}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Instead of a single block, the reply goes out in separate bubbles, spaced with the same anti-ban rhythm as sending. The agent is also instructed to write in short paragraphs.",
              )}
            </p>
            {form.split_messages ? (
              <div className="space-y-1">
                <Label htmlFor="split_max_chars">{t("Maximum size per bubble (80–4000)")}</Label>
                <Input
                  id="split_max_chars"
                  type="number"
                  min={80}
                  max={4000}
                  step={20}
                  value={form.split_max_chars}
                  onChange={(e) => patch({ split_max_chars: Number(e.target.value) })}
                  disabled={disabled}
                  aria-invalid={!!validation.split_max_chars}
                />
                {validation.split_max_chars ? (
                  <p className="text-xs text-destructive">{validation.split_max_chars}</p>
                ) : null}
              </div>
            ) : null}
          </Card>

          {/* Voice (voice plan, Phase 7) */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Reply by speaking")}</h3>
            <div className="flex items-center gap-2">
              <Switch
                id="voz_enabled"
                checked={form.voz_enabled}
                onCheckedChange={(v) => patch({ voz_enabled: v })}
                disabled={disabled}
              />
              <Label htmlFor="voz_enabled">{t("Send a voice note, not just text")}</Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Needs an ElevenLabs credential on file and a voice chosen in AI Agent → Providers. Without both, the agent keeps replying in text — turning this on doesn't break anything.",
              )}
            </p>
            {form.voz_enabled && channelSession?.enviaNotaDeVoz === false ? (
              <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="voz-canal-sem-nota">
                {t(
                  "The chosen channel doesn't receive voice notes from the AI (social networks like Instagram and Facebook). There, the agent replies in text.",
                )}
              </p>
            ) : null}
            {form.voz_enabled ? (
              <div className="space-y-1">
                <Label htmlFor="voz_quando">{t("When to speak")}</Label>
                <Select
                  value={form.voz_quando}
                  onValueChange={(v) => patch({ voz_quando: v as FormState["voz_quando"] })}
                  disabled={disabled}
                >
                  <SelectTrigger id="voz_quando">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="espelhar">
                      {t("Only when the customer sends audio")}
                    </SelectItem>
                    <SelectItem value="quando_pede">
                      {t("When the customer sends or asks for audio")}
                    </SelectItem>
                    <SelectItem value="sempre">{t("Always")}</SelectItem>
                    <SelectItem value="nunca">
                      {t("Never (off, without deleting the settings)")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                {form.voz_quando === "quando_pede" ? (
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "Replies in audio when the customer sends audio, asks for audio in writing or says they can't read. Anyone who asks to continue in text keeps receiving text.",
                    )}
                  </p>
                ) : null}
              </div>
            ) : null}
          </Card>

          {/* THIS agent's voice (#4228): saved in `ai_agents.config.voz_voice_id`,
              so only available when editing — like the sentiment threshold below. */}
          {isEdit && (
            <VozDoAgente
              agentId={props.agent.id}
              inicial={(props.agent.config ?? {}).voz_voice_id}
              disabled={disabled}
            />
          )}

          {/* Capabilities */}
          <Card className="space-y-2 p-4">
            <h3 className="text-sm font-medium">{t("What the agent can do")}</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Turn on by work journey. The agent can only do what's turned on here — and whatever's turned on, it will do on its own during the conversation.",
              )}
            </p>
            <ToolPicker
              value={form.tool_ids}
              onChange={(ids) => patch({ tool_ids: ids })}
              disabled={disabled}
            />
            {validation.tool_ids ? (
              <p className="text-xs text-destructive">{validation.tool_ids}</p>
            ) : null}
          </Card>

          {/* The knowledge collection this assistant queries (0181). The reading MODE
              (#4358) belongs to the agent's `config`: saved by immediate PATCH, like the
              sentiment threshold — so the card only receives the id when
              editing. */}
          <BasesDoAgente
            materiais={materiais}
            value={form.knowledge_source_ids}
            onChange={(ids) => patch({ knowledge_source_ids: ids })}
            agentId={props.mode === "edit" ? props.agent.id : undefined}
            modoInicial={
              props.mode === "edit" ? (props.agent.config ?? {}).knowledge_mode : undefined
            }
            disabled={disabled}
          />

          {/* The skills this assistant uses (9107) */}
          <SkillsDoAgente
            skills={skills}
            value={form.skill_names}
            onChange={(names) => patch({ skill_names: names })}
            disabled={disabled}
          />

          {/* Triggers */}
          <Card className="space-y-2 p-4">
            <h3 className="text-sm font-medium">{t("When it kicks in")}</h3>
            <TriggerEditor
              value={form.trigger_config}
              onChange={(v) => patch({ trigger_config: v })}
              disabled={disabled}
              organizationTimezone={props.organizationTimezone}
              funis={props.funis}
            />
          </Card>

          {/* View customer-sent photos (9108). The cost is written alongside
              because the user decides: each described photo is a paid call. */}
          <Card className="space-y-2 p-4">
            <h3 className="text-sm font-medium">{t("Photos the client sends")}</h3>
            <div className="flex items-center gap-2">
              <Switch
                id="image_vision_enabled"
                checked={form.image_vision_enabled}
                onCheckedChange={(v) => patch({ image_vision_enabled: v })}
                disabled={disabled}
              />
              <Label htmlFor="image_vision_enabled">{t("See the photos the client sends")}</Label>
            </div>
            <p className="text-xs text-muted-foreground" data-testid="visao-de-foto-ajuda">
              {t(
                "On, the agent understands what the photo shows: each described photo is a paid call to an AI model with vision. Off, it knows a photo arrived but doesn't see what it shows, and can ask the client to describe it. PDFs don't change with this option: the PDF text is extracted on the server itself, without calling a model.",
              )}
            </p>
          </Card>

          {/* Handoff */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Hand off to a person")}</h3>
            <div className="flex items-center gap-2">
              <Switch
                id="handoff_tool_enabled"
                checked={form.handoff_tool_enabled}
                onCheckedChange={(v) => patch({ handoff_tool_enabled: v })}
                disabled={disabled}
              />
              <Label htmlFor="handoff_tool_enabled">
                {t("Let the agent call a person when it notices the case isn't its to handle")}
              </Label>
            </div>
            {/* The LEGAL SUBJECT setting (#2097, #2156): related to the one above,
                but with a different effect — it does NOT remove the tool, only changes
                the description that required handoff for "questão jurídica". Therefore
                it is DISABLED when the setting above is off: without the
                tool there is no description to change. Only admins can edit it
                (all version writes require admin), and explicit requests for
                a person still pass through either way. */}
            <div className="flex items-center gap-2">
              <Switch
                id="handoff_legal_enabled"
                checked={form.handoff_legal_enabled}
                onCheckedChange={(v) => patch({ handoff_legal_enabled: v })}
                disabled={disabled || !form.handoff_tool_enabled}
              />
              <Label
                htmlFor="handoff_legal_enabled"
                className={form.handoff_tool_enabled ? undefined : "text-muted-foreground"}
              >
                {t(
                  "Pass to a person when the customer brings up a legal matter (Procon, lawyer, lawsuit)",
                )}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Turn this off if legal matters are this agent's normal work. Anyone who asks for a person is still passed on.",
              )}
            </p>
            <HandoffKeywordsInput
              value={form.handoff_keywords}
              onChange={(v) => patch({ handoff_keywords: v })}
              disabled={disabled}
            />
          </Card>

          {/* The SENTENCE the customer reads when the conversation is handed to a person
              (#3725; UI in #3816). Saved in `ai_agents.config.aviso_de_handoff`
              — the key `agentConfigPatchSchema` used to discard, making SQL the only
              configuration path. Only when editing, like the mobile-command
              card: an unsaved agent has no id for PATCH. */}
          {isEdit && (
            <FraseDoAviso
              agentId={props.agent.id}
              inicial={(props.agent.config ?? {}).aviso_de_handoff}
              disabled={disabled}
            />
          )}

          {/* The OTHER path to a person: negative sentiment
              (`ai.sentiment_alert`, em `workers/ai-sentiment-worker.ts`).
              The same key the worker already read, now publicly configurable — issue
              #2209. Saved in `ai_agents.config.sentiment_threshold`, so
              only when editing, like the mobile-command card. */}
          {isEdit && (
            <LimiarDeSentimento
              agentId={props.agent.id}
              inicial={(props.agent.config ?? {}).sentiment_threshold}
              disabled={disabled}
            />
          )}

          {/* Human cases */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Ask for help without leaving the conversation")}</h3>
            <div className="flex items-center gap-2">
              <Switch
                id="cases_enabled"
                className="scroll-mt-28"
                checked={form.cases_enabled}
                onCheckedChange={(v) => patch({ cases_enabled: v })}
                disabled={disabled}
              />
              <Label htmlFor="cases_enabled">
                {t("Let the agent ask someone for a task and keep talking")}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Different from handing off the conversation: here the agent keeps handling it. When it runs into something only a person can resolve — approving a discount, for example — it opens an internal request and picks back up as soon as it's answered.",
              )}
            </p>
          </Card>

          {/* Sales proposals */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Commercial proposals")}</h3>
            <div className="flex items-center gap-2">
              <Switch
                id="proposal_ai_draft_enabled"
                checked={form.proposal_ai_draft_enabled}
                onCheckedChange={(v) => patch({ proposal_ai_draft_enabled: v })}
                disabled={disabled}
              />
              <Label htmlFor="proposal_ai_draft_enabled">
                {t("Let the agent draft a proposal when the client asks for a quote")}
              </Label>
            </div>
          </Card>

          {/* Follow-up */}
          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-medium">{t("Follow-up")}</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Automatically follow up with whoever stopped responding, so no prospect disappears without anyone noticing.",
              )}
            </p>
            <div className="flex items-center gap-2">
              <Switch
                id="callback_enabled"
                checked={form.followup.callback_enabled}
                onCheckedChange={(v) =>
                  patch({ followup: { ...form.followup, callback_enabled: v } })
                }
                disabled={disabled}
              />
              <Label htmlFor="callback_enabled">
                {t("Allow the agent to schedule new follow-ups on its own")}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "Turning it off stops new follow-ups promised by the agent. The flows configured below, and checking or canceling existing follow-ups, remain available.",
              )}
            </p>
            <div className="flex items-center gap-2">
              <Switch
                id="followup_enabled"
                checked={form.followup.enabled}
                onCheckedChange={(v) =>
                  patch({ followup: { ...form.followup, enabled: v } })
                }
                disabled={disabled}
              />
              <Label htmlFor="followup_enabled">
                {t("Enable automatic follow-up triggers")}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "The flows below only kick in for a client if this agent is published with follow-up enabled.",
              )}
            </p>
            <FollowupWindowEditor
              value={form.followup.send_window ?? null}
              onChange={(send_window) =>
                patch({ followup: { ...form.followup, send_window } })
              }
              disabled={disabled || !form.followup.enabled}
            />
            {/*
              #3813 — the missing SELECTOR: dispatch already read
              `followup.quando_ha_compromisso` (`lib/agenda/
              escolha-no-envio.ts`), but there was nowhere to select it here, so
              every follow-up deferred forever. The same control as the automation
              step, alongside `send_window` — this is the
              published configuration the worker reads.

              ALWAYS saves the key, including `adiar`: the version PATCH merges
              `followup` (`{...existing, ...patch}`), so omitting the default
              would not clear the previous choice — switching from "enviar" to
              "adiar" would leave the user stuck on "enviar".
            */}
            <EscolhaQuandoHaCompromisso
              escolha={lerEscolhaNoEnvio(form.followup)}
              onChange={(when_appointment_exists: EscolhaNoEnvio) =>
                patch({ followup: { ...form.followup, quando_ha_compromisso: when_appointment_exists } })
              }
              disabled={disabled || !form.followup.enabled}
            />
            <p className="text-xs text-muted-foreground">
              {t(
                "Applies to all of this agent's follow-up flows. Each automation step has its own choice.",
              )}
            </p>
            <FollowupFlowPicker
              value={form.followup.flow_pointer_ids}
              onChange={(ids) =>
                patch({ followup: { ...form.followup, flow_pointer_ids: ids } })
              }
              disabled={disabled}
            />
          </Card>

          {/* Mobile commands (`#on`/`#off`, C-076). Saved in
              `ai_agents.config.aceita_comandos_celular`. */}
          {isEdit && (
            <ComandosDoCelular
              agentId={props.agent.id}
              inicial={(props.agent.config ?? {}).aceita_comandos_celular}
              disabled={disabled}
            />
          )}

          {/* External MCP server in customer service (#2147). Only admins see and
              save it; stored in `ai_agents.config.mcp_externo_no_atendimento`.
              The server-tool SELECTION (#3586) goes into the version's
              `tool_ids`, saved with the rest of the form —
              so the card receives the form's value and setter, like
              `ToolPicker` above. */}
          {isEdit && !readOnly && (
            <ServidorExternoNoAtendimento
              agentId={props.agent.id}
              inicial={(props.agent.config ?? {}).mcp_externo_no_atendimento}
              toolIds={form.tool_ids}
              onChangeToolIds={(ids) => patch({ tool_ids: ids })}
              disabled={disabled}
            />
          )}

          {/* The AGENT'S MCP servers (migration 9095): N servers, each
              with its own authentication mode — including OAuth where each
              customer authorizes their own account. Tool selections go
              into the version's `tool_ids`, saved with the rest of the form.
              Optional module disabled by default (doc 252). */}
          {isEdit && !readOnly && props.mcpPorAgente === true && (
            <ServidoresMcpDoAgente
              agentId={props.agent.id}
              toolIds={form.tool_ids}
              onChangeToolIds={(ids) => patch({ tool_ids: ids })}
              disabled={disabled}
            />
          )}
        </div>
      </div>

      {chegada && (
        <RolagemDeChegada {...chegada} esperando={catalogLoading} aoTerminar={finishArrival} />
      )}

      {/* Publish dialog */}
      {isEdit && props.draft ? (
        <PublishConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          draft={props.draft}
          published={props.published}
          onConfirm={handlePublish}
          isPending={publishing}
        />
      ) : null}
    </div>
  );
}
