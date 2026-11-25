"use client";

/** O painel de provedores de IA. */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { normalizarVoiceId, problemaNoVoiceId } from "@/lib/ai/voz/voice-id";

import { OndeOTextoEProcessado } from "../../_components/OndeOTextoEProcessado";
import { CartaoDeMapas } from "./CartaoDeMapas";
import { CartaoDoJev, jevNoPonto, useDadosDoJev, type DadosDoJev } from "./CartaoDoJev";

interface PointConfig {
  id: string;
  rotulo: string;
  oQueFaz: string;
  papel: string;
  exige: { tools?: boolean; imagem?: boolean; audio?: boolean; embeddingDims?: number };
  sintomaDeFalha: string;
  fixo: {
    razao: string;
/** Fixed service menu; see the `fixo` header in registro.ts. */
    opcoes?: { provider: string; modelId: string; rotulo: string }[];
  } | null;
  mandadoPeloAgente: boolean;
  efetivo: {
    provider: string;
    modelId: string | null;
    credentialId: string | null;
    baseUrl: string | null;
    origem: string;
    porQue: string;
  };
  avisos: string[];
}

interface ModelOption {
  provider: string;
  model_id: string;
  display_name: string;
  supports_tools: boolean;
  supports_vision: boolean;
  input_price_per_million_cents: number | null;
}

interface Credencial {
  id: string;
  provider: string;
  label: string;
  api_key_last4: string | null;
}

interface ProviderInfo {
  id: string;
  rotulo: string;
  quandoUsar: string;
  ondePegarAChave: string;
/** Supports another endpoint compatible with the OpenAI API. */
  aceitaEndpointProprio: boolean;
  /**
   * Where text is processed, supplied with its source by the catalog (#4518).
   * The route returns the full `PROVEDORES` list, so no API field was added.
   */
  pais: string;
  fonteDoPais: { url: string; consultadoEm: string } | null;
}

interface ProvidersData {
  papeis: Record<string, { rotulo: string; explicacao: string }>;
  pontos: PointConfig[];
  provedores: ProviderInfo[];
  credenciais: Credencial[];
/** Whether the installation has an AI key in `.env` (`lerAmbiente`). */
  instalacaoTemChave: boolean;
  modelos: ModelOption[];
  padrao: { provider: string; defaultModel: string | null };
  podeEditar: boolean;
}

export function PainelDeProvedores() {
  const t = useT();
  const [data, setData] = useState<ProvidersData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState<Record<string, boolean>>({});
  const jev = useDadosDoJev();

  const load = useCallback(async () => {
  // This try/catch is necessary: any exception (network failure, non-JSON
  // response, or HTML body on a 500) otherwise left the screen stuck ...
    try {
      const res = await fetch("/api/v1/ai/providers");
      const text = await res.text();
      type Response = { data?: unknown; error?: { message?: string } };
      let json: Response | null = null;
      try {
        json = JSON.parse(text) as Response;
      } catch {
    // A non-JSON body means the response never reached the handler.
        // (proxy, erro de runtime).
        setError(`${t("unexpected response from the server")} (${res.status}): ${text.slice(0, 200)}`);
        return;
      }
      if (!res.ok) {
        setError(
          json?.error?.message
            ? t(json.error.message)
            : `${t("couldn't load the configuration")} (${res.status})`,
        );
        return;
      }
      setError(null);
      setData(json?.data as ProvidersData);
    } catch {
      // The browser's "Failed to fetch" message is English and unhelpful.
      setError(t("couldn't reach the server"));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const byRole = useMemo(() => {
    if (!data) return [];
    const groups = new Map<string, PointConfig[]>();
    for (const p of data.pontos) {
      groups.set(p.papel, [...(groups.get(p.papel) ?? []), p]);
    }
    return [...groups.entries()].map(([role, points]) => ({
      papel: role,
      info: data.papeis[role] ?? { rotulo: role, explicacao: "" },
      pontos: points,
    }));
  }, [data]);

  if (error) {
    return (
      <div className="p-6">
        <Card className="border-destructive/40 p-6">
          <h2 className="font-medium">{t("Couldn't load the AI configuration")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{error}</p>
          <Button className="mt-4" variant="outline" onClick={() => void load()}>
            {t("Try again")}
          </Button>
        </Card>
      </div>
    );
  }

  if (!data) {
    return <div className="p-6 text-sm text-muted-foreground">{t("Loading…")}</div>;
  }

  const withoutKey = data.credenciais.length === 0;

  return (
    <div className="mx-auto w-full max-w-5xl p-6" data-testid="painel-de-provedores">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("AI providers")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {t("Your system uses artificial intelligence in")} {data.pontos.length}{" "}
          {t("different places. Here you see which one is handling each — and switch, if you want.")}
        </p>
      </header>

      {withoutKey && (
        <Card className="mb-6 border-amber-500/40 bg-amber-500/5 p-4" data-testid="aviso-sem-chave">
          <p className="text-sm">
            {t("You haven't registered the key for your main AI yet — the one that talks to clients.")}{" "}
            {/* Só é verdade quando a instalação tem chave; sem ela, a frase
                contradizia o cartão do Jev logo abaixo. */}
            {data.instalacaoTemChave && t("In the meantime, the conversation uses the key that came with the installation.")}{" "}
            <Link className="underline underline-offset-4" href="/app/ai/credentials">
              {t("Register a key")}
            </Link>
          </p>
        </Card>
      )}

      <DefaultCard dados={data} aoSalvar={load} />
      <VoiceCard podeEditar={data.podeEditar} />

      <CartaoDoJev dados={jev.dados} erro={jev.erro} recarregar={jev.recarregar} />

      <div className="space-y-8">
        {byRole.map(({ papel: role, info, pontos: points }) => (
          <section key={role} data-testid={`papel-${role}`}>
            <div className="mb-3">
              <h2 className="text-lg font-medium">{t(info.rotulo)}</h2>
              <p className="text-sm text-muted-foreground">{t(info.explicacao)}</p>
            </div>

            <GroupSummary pontos={points} />

            <div className="mt-3">
              <Button
                variant="ghost"
                size="sm"
                data-testid={`avancado-${role}`}
                onClick={() => setAdvanced((a) => ({ ...a, [role]: !a[role] }))}
              >
                {advanced[role] ? t("Hide") : t("Advanced settings")} ({points.length}{" "}
                {points.length === 1 ? t("point") : t("points")})
              </Button>
            </div>

            {advanced[role] && (
              <div className="mt-3 space-y-3">
                {points.map((point) => (
                  <PointCard
                    key={point.id}
                    ponto={point}
                    dados={data}
                    jev={jev.dados}
                    aoSalvar={load}
                  />
                ))}
              </div>
            )}
          </section>
        ))}
      </div>

      <CartaoDeMapas />
    </div>
  );
}

/** What the group uses now, without opening each point. */
function DefaultCard({ dados: data, aoSalvar: onSave }: { dados: ProvidersData; aoSalvar: () => Promise<void> }) {
  const t = useT();
  const [provider, setProvider] = useState(data.padrao.provider);
  const [modelId, setModelId] = useState(data.padrao.defaultModel ?? "");
  const [saving, setSaving] = useState(false);

  const providerModels = useMemo(
    () => data.modelos.filter((m) => m.provider === provider),
    [data.modelos, provider],
  );

  // Number of points inheriting the setting TODAY. This explains why the
  // control matters: a fresh installation has 24 of 25, and changing this
  // value updates all 24.
  const herdam = data.pontos.filter((p) => p.efetivo.origem === "padrao_da_organizacao");

  // The defaults do NOT resolve these: embeddings require a model with the
  // correct dimensions, and audio requires a transcriber.
  const especialistas = data.pontos.filter(
    (p) => p.exige.embeddingDims !== undefined || p.exige.audio === true,
  );

  const changed = provider !== data.padrao.provider || modelId !== (data.padrao.defaultModel ?? "");

  // The residency row follows the SELECTION on screen, not the saved value:
  const selectedProvider = data.provedores.find((p) => p.id === provider);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/ai/providers", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, default_model: modelId }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ? t(json.error.message) : t("couldn't save"));
        return;
      }
  // Without a synchronized catalog, the route saves but warns that it could
  // not verify the identifier.
      const alerts: string[] = json?.data?.avisos ?? [];
      if (alerts.length > 0) alerts.forEach((a) => toast.warning(t(a)));
      else toast.success(`${t("The default is now")} ${modelId}`);
      await onSave();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mb-6 p-4" data-testid="cartao-do-padrao">
      <h2 className="text-base font-semibold">{t("Default model")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("Applies to every point you haven't configured individually — today,")} {herdam.length}{" "}
        {t("of")} {data.pontos.length}. {t("Changing it here changes all of them at once.")}
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48">
          <Label className="text-xs">{t("Provider")}</Label>
          <Select
            value={provider}
            onValueChange={(v) => {
              setProvider(v);
  // A model from another provider is not valid here: with a synchronized
  // catalog, the route checks the (provider, model_id) pair and ...
              setModelId("");
            }}
          >
            <SelectTrigger data-testid="padrao-provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {data.provedores.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {t(p.rotulo)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="min-w-64">
          <Label className="text-xs">{t("Model")}</Label>
          {/*
            AQUI VALE A MESMA REGRA DO `CartaoDoPonto`, e pelo mesmo motivo: o
            `baseline.sql` semeia `ai_models` só para anthropic/openai/google, e
            os modelos da OpenRouter só chegam quando a sincronização do catálogo
            roda. Numa instalação recém-feita — ou sem scheduler — o combo abria
            com zero opções e o "Salvar padrão" ficava desabilitado, sem nenhum
            caminho para gravar o modelo. Com o catálogo vazio o campo vira texto
            livre, e a rota grava avisando que não deu para conferir o
            identificador.
          */}
          {providerModels.length === 0 ? (
            <>
              <Input
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder="ex.: meta-llama/llama-3.3-70b-instruct"
                data-testid="padrao-modelo"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "This provider's catalog hasn't been downloaded yet. Type the model identifier the way the provider names it — the full list will appear on its own after the first sync.",
                )}
              </p>
            </>
          ) : (
            <Select value={modelId} onValueChange={setModelId}>
              <SelectTrigger data-testid="padrao-modelo">
                <SelectValue placeholder={t("choose")} />
              </SelectTrigger>
              <SelectContent>
                {providerModels.map((m) => (
                  <SelectItem key={m.model_id} value={m.model_id}>
                    {m.display_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {data.podeEditar && (
          <Button
            size="sm"
            disabled={saving || !changed || modelId === ""}
            onClick={() => void save()}
            data-testid="salvar-padrao"
          >
            {saving ? t("Saving…") : t("Save default")}
          </Button>
        )}
      </div>

      {selectedProvider && <OndeOTextoEProcessado provedor={selectedProvider} className="mt-3" />}

      {especialistas.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground" data-testid="padrao-especialistas">
          {especialistas.length}{" "}
          {t(
            "points need a specialist model (embedding or audio) and don't follow this default — configure each one below:",
          )}{" "}
          {especialistas.map((p) => t(p.rotulo)).join(", ")}.
        </p>
      )}
    </Card>
  );
}

/**
 * The organization's VOICE—the voice an agent uses when a version enables
 * `voz_enabled` (agent editor).
 */
interface CatalogVoice {
  id: string;
  nome: string;
  idioma: string | null;
}

function VoiceCard({ podeEditar: canEdit }: { podeEditar: boolean }) {
  const t = useT();
  const [loading, setLoading] = useState(true);
  const [voiceId, setVoiceId] = useState("");
  const [catalogo, setCatalogo] = useState<CatalogVoice[]>([]);
  const [catalogCameFromProvider, setCatalogCameFromProvider] = useState(false);
  const [hasCredential, setHasCredential] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [listening, setListening] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get<{
        data: {
          voiceId: string | null;
          vozesDisponiveis?: string[];
          catalogo?: CatalogVoice[];
          catalogoVeioDoProvedor?: boolean;
          temCredencial: boolean;
        };
      }>("/api/v1/ai/voz");
      setVoiceId(res.data.voiceId ?? "");
  // An incomplete response does not break the whole panel: without a catalog,
  // fall back to the screen's existing ID list; without either, show only the field.
      const doCatalogo = res.data.catalogo ?? [];
      setCatalogo(
        doCatalogo.length > 0
          ? doCatalogo
          : (res.data.vozesDisponiveis ?? []).map((id) => ({ id, nome: id, idioma: null })),
      );
      setCatalogCameFromProvider(res.data.catalogoVeioDoProvedor === true);
      setHasCredential(res.data.temCredencial === true);
    } catch (err) {
      showApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

/** Validate FORMAT before using a request/synthesis. Does not check the list. */
  function idToUse(): string | null {
    const problem = problemaNoVoiceId(voiceId);
    if (problem === null) {
      setFormatError(null);
      return normalizarVoiceId(voiceId);
    }
    setFormatError(
      problem === "vazio"
        ? t("Enter a Voice ID.")
        : t("Invalid Voice ID: use only letters, numbers, hyphens and underscores (8 to 64 characters)."),
    );
    return null;
  }

  async function save() {
    const id = idToUse();
    if (id === null) return;
    setProviderError(null);
    setSaving(true);
    try {
      const res = await apiClient.patch<{ data: { voiceId: string } }>("/api/v1/ai/voz", {
        voice_id: id,
      });
      setVoiceId(res.data.voiceId);
      toast.success(`${t("Voice saved:")} ${res.data.voiceId}`);
    } catch (err) {
      showApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function playPreview() {
    const id = idToUse();
    if (id === null) return;
    setProviderError(null);
    setListening(true);
    try {
      const res = await apiClient.post<{ data: { audioBase64: string; mimeType: string } }>(
        "/api/v1/ai/voz/preview",
        { voice_id: id },
      );
      if (audioRef.current) {
        audioRef.current.src = `data:${res.data.mimeType};base64,${res.data.audioBase64}`;
        await audioRef.current.play();
      }
    } catch (err) {
  // Show the provider's voice rejection HERE, using its own message:
      const details = err instanceof ApiError ? err.details : undefined;
      const fromProvider = details?.erroDoProvedor;
      if (typeof fromProvider === "string" && fromProvider.trim() !== "") setProviderError(fromProvider);
      showApiError(err);
    } finally {
      setListening(false);
    }
  }

  if (loading) return null;

  const inList = catalogo.some((v) => v.id === voiceId);

  return (
    <Card className="mb-6 space-y-3 p-4" data-testid="cartao-de-voz">
      <h2 className="text-base font-semibold">{t("Agent voice")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "Which voice is used when an agent replies in audio — turned on per version, in the agent editor. Needs a validated ElevenLabs credential.",
        )}
      </p>

      {!hasCredential && (
        <p className="text-sm text-amber-600 dark:text-amber-500">
          {t("No validated ElevenLabs credential yet.")}{" "}
          <Link className="underline underline-offset-4" href="/app/ai/credentials">
            {t("Add in Credentials")}
          </Link>
        </p>
      )}

      {hasCredential && !catalogCameFromProvider && (
        <p className="text-xs text-muted-foreground" data-testid="voz-catalogo-antigo">
          {t(
            "I couldn't list the voices on ElevenLabs right now. The list below is from the credential's last validation — and pasting a Voice ID still works.",
          )}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 space-y-1.5">
          <Label className="text-xs" htmlFor="voz-voice-id">
            {t("Voice ID")}
          </Label>
          {catalogo.length > 0 && (
            <Select
              value={inList ? voiceId : ""}
              onValueChange={(id) => {
                setVoiceId(id);
                setFormatError(null);
              }}
              disabled={!canEdit}
            >
              <SelectTrigger data-testid="voz-escolher-da-lista" aria-label={t("Choose from the list")}>
                <SelectValue placeholder={t("choose from the list")} />
              </SelectTrigger>
              <SelectContent>
                {catalogo.map((voice) => (
                  <SelectItem key={voice.id} value={voice.id}>
                    {voice.nome === voice.id
                      ? voice.id
                      : `${voice.nome}${voice.idioma ? ` — ${voice.idioma}` : ""}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Input
            id="voz-voice-id"
            value={voiceId}
            onChange={(e) => {
              setVoiceId(e.target.value);
              setFormatError(null);
            }}
            placeholder="ex.: 21m00Tcm4TlvDq8ikWAM"
            data-testid="voz-voice-id"
            disabled={!canEdit}
            aria-invalid={formatError !== null}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Choose from the list or paste the ID of any voice in your account, including one that doesn't show up here.",
            )}
          </p>
          {formatError !== null && (
            <p className="text-xs text-destructive" role="alert" data-testid="voz-erro-de-formato">
              {formatError}
            </p>
          )}
        </div>

        <Button
          size="sm"
          variant="outline"
          disabled={listening || voiceId.trim() === ""}
          onClick={() => void playPreview()}
          data-testid="voz-ouvir-previa"
        >
          {listening ? t("Generating…") : t("Play preview")}
        </Button>

        {canEdit && (
          <Button
            size="sm"
            disabled={saving || voiceId.trim() === ""}
            onClick={() => void save()}
            data-testid="voz-salvar"
          >
            {saving ? t("Saving…") : t("Save voice")}
          </Button>
        )}
      </div>

      {providerError !== null && (
        <p className="text-xs text-destructive" role="alert" data-testid="voz-erro-do-provedor">
          {t("The provider rejected this voice:")} {providerError}
        </p>
      )}

      <audio ref={audioRef} data-testid="voz-audio-previa" />
    </Card>
  );
}

function GroupSummary({ pontos: points }: { pontos: PointConfig[] }) {
  const t = useT();
  const models = [...new Set(points.map((p) => p.efetivo.modelId ?? t("not defined")))];
  const withNotice = points.filter((p) => p.avisos.length > 0).length;

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t("Using:")}</span>
        {models.map((m) => (
          <Badge key={m} variant="secondary" className="font-mono text-xs">
            {m}
          </Badge>
        ))}
      </div>
      {withNotice > 0 && (
        <p className="mt-2 text-sm text-amber-600 dark:text-amber-500" data-testid="grupo-com-aviso">
          {withNotice === 1
            ? t("1 item in this group needs your attention.")
            : `${withNotice} ${t("points in this group need your attention.")}`}
        </p>
      )}
    </Card>
  );
}

function PointCard({
  ponto: point,
  dados: data,
  jev,
  aoSalvar: onSave,
}: {
  ponto: PointConfig;
  dados: ProvidersData;
  jev: DadosDoJev | null;
  aoSalvar: () => Promise<void>;
}) {
  const t = useT();
  const jevHere = jevNoPonto(jev, point.id);
  // Fixed point with a closed menu: the selector only shows an available option.
  const initialOption = point.fixo?.opcoes?.length
    ? (point.fixo.opcoes.find(
        (o) => o.provider === point.efetivo.provider && o.modelId === point.efetivo.modelId,
      ) ?? point.fixo.opcoes[0])
    : undefined;
  const [provider, setProvider] = useState(initialOption?.provider ?? point.efetivo.provider);
  const [modelId, setModelId] = useState(initialOption?.modelId ?? point.efetivo.modelId ?? "");
  const [credentialId, setCredentialId] = useState(point.efetivo.credentialId ?? "");
  const [baseUrl, setBaseUrl] = useState(point.efetivo.baseUrl ?? "");
  const [saving, setSaving] = useState(false);

  const providerModels = data.modelos.filter((m) => m.provider === provider);
  const credsDoProvider = data.credenciais.filter((c) => c.provider === provider);
  // A custom endpoint only makes sense for an OpenAI-compatible provider,
  // matching the condition in `lib/ai/pontos/provedores.ts` and ...
  const pointProvider = data.provedores.find((p) => p.id === provider);
  const supportsCustomEndpoint = pointProvider?.aceitaEndpointProprio === true;

  const editable = data.podeEditar && point.fixo === null && !point.mandadoPeloAgente;

  // Fixed point WITH a menu (see `fixo.opcoes` in registro.ts): reuse the same
  // state and `salvar()` below; only the selector width changes ...
  const fixedOptions = point.fixo?.opcoes;
  const hasFixedMenu = (fixedOptions?.length ?? 0) > 0;
  const editableAsMenu = data.podeEditar && hasFixedMenu;

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/ai/providers", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          purpose: point.id,
          provider,
          model_id: modelId,
          credential_id: credentialId || null,
          // A coluna existia, o PUT a aceitava e o registry a honrava — e nada
  // sent by the screen.
          base_url: supportsCustomEndpoint && baseUrl.trim() !== "" ? baseUrl.trim() : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
  // The server message is written for operators (see validar-binding.ts).
        toast.error(json?.error?.message ? t(json.error.message) : t("couldn't save"));
        return;
      }
      const alerts: string[] = json?.data?.avisos ?? [];
      if (alerts.length > 0) alerts.forEach((a) => toast.warning(t(a)));
      else {
  // For a menu-based point, show "Automatic" to someone who chose it, not
  // the underlying technical pair (openai/whisper-1, even without an OpenAI key).
        const selected = fixedOptions?.find((o) => o.provider === provider && o.modelId === modelId);
        toast.success(`"${t(point.rotulo)}" ${t("now uses")} ${selected ? t(selected.rotulo) : modelId}`);
      }
      await onSave();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-4" data-testid={`ponto-${point.id}`}>
      {/*
        A 375 px o texto do cabeçalho perdia a largura para a coluna do modelo:
        `flex-1` dentro de um `flex-wrap` tem base ZERO, então a linha nunca
        quebrava — o bloco do modelo/origem ficava com o que pedia e o texto
        encolhia até o `min-w-0`. Medido com o Tailwind deste repo a 375 px: o
        título ficava com 82 px e quebrava em 5 linhas; sem o `flex-1`, 197 px;
        com as duas colunas empilhadas, os 293 px do cartão, em 2 linhas.

        Abaixo de `md` é uma coluna só — texto na largura do cartão e
        modelo/origem na linha de baixo, alinhados à esquerda. De `md` para cima
        as duas colunas voltam a dividir a linha, como antes.
      */}
      <div className="grid gap-x-3 gap-y-2 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          {/* `flex-wrap`: selo que não cabe desce para a linha de baixo em vez
              de espremer o título. */}
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{t(point.rotulo)}</h3>
            {point.exige.tools && (
              <Badge variant="outline" className="text-xs">
                {t("needs tools")}
              </Badge>
            )}
            {point.fixo && (
              <Badge variant="secondary" className="text-xs">
                {t("fixed")}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t(point.oQueFaz)}</p>
          {/* O modelo deste cartão continua valendo com o Jev ligado — como
              reserva, ou como quem decide enquanto o Jev só observa. */}
          {jevHere && (
            <p className="mt-1 text-xs text-accent" data-testid={`jev-no-ponto-${point.id}`}>
              {jevHere === "observacao"
                ? t("Jev observes; the model below still decides.")
                : jevHere === "sozinho"
                  ? t("Jev measures alone: there’s no backup model.")
                  : t(jevHere.decide)}
            </p>
          )}
        </div>
        <div className="text-left text-xs text-muted-foreground md:col-start-2 md:row-start-1 md:text-right">
          <div className="break-words font-mono">{point.efetivo.modelId ?? "—"}</div>
          <div data-testid={`origem-${point.id}`}>{t(point.efetivo.porQue)}</div>
        </div>
      </div>

      {/* O que a pessoa VÊ quando este ponto falha. É a razão de a tela existir. */}
      <p className="mt-3 rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
        <span className="font-medium">{t("If it fails:")}</span> {t(point.sintomaDeFalha)}
      </p>

      {point.avisos.map((a) => (
        <p
          key={a}
          className="mt-2 rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-500"
          data-testid={`aviso-${point.id}`}
        >
          {t(a)}
        </p>
      ))}

      {point.fixo && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid={`razao-fixo-${point.id}`}>
          {t(point.fixo.razao)}
        </p>
      )}

      {point.mandadoPeloAgente && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("This point uses the model set in the agent's published version.")}{" "}
          <Link className="underline underline-offset-4" href="/app/ai/agents">
            {t("Configure on the agent")}
          </Link>
        </p>
      )}

      {pointProvider && (
        <OndeOTextoEProcessado
          provedor={pointProvider}
  // The screen value takes precedence over the saved one: when filled in and
  // accepted by the provider, the destination belongs to the operator ...
          enderecoProprio={
            supportsCustomEndpoint
              ? baseUrl.trim() || (provider === point.efetivo.provider ? point.efetivo.baseUrl : null)
              : null
          }
          className="mt-2"
        />
      )}

      {editableAsMenu && fixedOptions && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <Label className="text-xs">{t("Service")}</Label>
            <Select
              value={`${provider}|${modelId}`}
              onValueChange={(v) => {
                const [p, m] = v.split("|");
                setProvider(p ?? "");
                setModelId(m ?? "");
                setCredentialId("");
              }}
            >
              <SelectTrigger data-testid={`servico-${point.id}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {fixedOptions.map((o) => (
                  <SelectItem key={`${o.provider}|${o.modelId}`} value={`${o.provider}|${o.modelId}`}>
                    {o.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs">{t("Key")}</Label>
            <Select value={credentialId} onValueChange={setCredentialId}>
              <SelectTrigger data-testid={`chave-${point.id}`}>
                <SelectValue placeholder={t("from the installation")} />
              </SelectTrigger>
              <SelectContent>
                {credsDoProvider.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label} ••{c.api_key_last4 ?? "??"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="sm:col-span-2">
            <Button
              size="sm"
              disabled={saving || !modelId}
              onClick={() => void save()}
              data-testid={`salvar-${point.id}`}
            >
              {saving ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </div>
      )}

      {editable && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div>
            <Label className="text-xs">{t("Provider")}</Label>
            <Select
              value={provider}
              onValueChange={(v) => {
                setProvider(v);
                setModelId("");
                setCredentialId("");
              }}
            >
              <SelectTrigger data-testid={`provider-${point.id}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {data.provedores.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs">{t("Model")}</Label>
            {/*
              Catálogo vazio não pode ser beco sem saída. O `baseline.sql` semeia
              `ai_models` só para anthropic/openai/google; os da OpenRouter só
              chegam quando o cron diário roda. Numa VPS recém-instalada, quem
              escolhia OpenRouter via um combo com zero opções e o Salvar
              desabilitado — travado até as 04h15 do dia seguinte, e para sempre
              num deploy sem scheduler. Aqui o campo vira texto livre: a API já
              aceita modelo fora do catálogo e devolve o aviso de que não
              conhece (`validar-binding.ts`, `conhecido: false`).
            */}
            {providerModels.length === 0 ? (
              <>
                <Input
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  placeholder="ex.: meta-llama/llama-3.3-70b-instruct"
                  data-testid={`modelo-${point.id}`}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(
                    "This provider's catalog hasn't been downloaded yet. Type the model identifier the way the provider names it — the full list will appear on its own after the first sync.",
                  )}
                </p>
              </>
            ) : (
              <Select value={modelId} onValueChange={setModelId}>
                <SelectTrigger data-testid={`modelo-${point.id}`}>
                  <SelectValue placeholder={t("choose")} />
                </SelectTrigger>
                <SelectContent>
                  {providerModels.map((m) => (
                    <SelectItem key={m.model_id} value={m.model_id}>
                      {m.display_name}
                      {point.exige.tools && !m.supports_tools ? ` — ${t("no tools")}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div>
            <Label className="text-xs">{t("Key")}</Label>
            <Select value={credentialId} onValueChange={setCredentialId}>
              <SelectTrigger data-testid={`chave-${point.id}`}>
                <SelectValue placeholder={t("from the installation")} />
              </SelectTrigger>
              <SelectContent>
                {credsDoProvider.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label} ••{c.api_key_last4 ?? "??"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {supportsCustomEndpoint && (
            <div className="sm:col-span-3">
              <Label className="text-xs">{t("Own address (optional)")}</Label>
              <Input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://mi-gateway.ejemplo.com/v1"
                data-testid={`base-url-${point.id}`}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "Leave blank to use the provider's official address. Use this to point to a gateway compatible with the OpenAI API. An address on the server's network only works if whoever manages the installation has allowed it under Administration › Internal destinations — and even then, it doesn't apply to the address this company chooses here.",
                )}
              </p>
            </div>
          )}

          <div className="sm:col-span-3">
            <Button
              size="sm"
              disabled={saving || !modelId}
              onClick={() => void save()}
              data-testid={`salvar-${point.id}`}
            >
              {saving ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
