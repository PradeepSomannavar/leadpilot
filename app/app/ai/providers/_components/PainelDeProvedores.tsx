"use client";

/**
 * O painel de provedores de IA.
 *
 * ## A decisão de desenho que manda em tudo aqui
 *
 * São 23 pontos configuráveis. Mostrar 23 seletores de uma vez transformaria a
 * tela num painel de avião para alguém que não é engenheiro — e o resultado
 * previsível seria ninguém tocar em nada, o que devolve o problema original.
 *
 * Então a tela abre agrupada por PAPEL ("Atender o cliente", "Entender a
 * conversa"…), mostrando o que cada grupo usa hoje. Quem quiser precisão
 * abre "Configuração avançada" e escolhe ponto a ponto. O agrupamento é só de
 * exibição: o que se grava é sempre por ponto, porque o roteiro do produto
 * prevê modelo local, e modelo local pequeno só é confiável como especialista
 * de uma tarefa só.
 *
 * ## Por que cada cartão mostra "o que acontece se falhar"
 *
 * A pergunta que trouxe esta tela à existência não foi "qual modelo está aqui",
 * foi "por que isso falhou e eu não vi". Um painel que só lista provedor e
 * modelo responde a primeira e deixa a segunda de pé. Por isso cada ponto
 * carrega o sintoma em português de gente — é o que liga uma linha de
 * configuração a algo que a pessoa já viu acontecer no negócio dela.
 */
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

interface Ponto {
  id: string;
  rotulo: string;
  oQueFaz: string;
  papel: string;
  exige: { tools?: boolean; imagem?: boolean; audio?: boolean; embeddingDims?: number };
  sintomaDeFalha: string;
  fixo: {
    razao: string;
    /** Menu fechado de serviços — ver o cabeçalho de `fixo` em registro.ts. */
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

interface Modelo {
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

interface Provedor {
  id: string;
  rotulo: string;
  quandoUsar: string;
  ondePegarAChave: string;
  /** Aceita apontar para outro endpoint (é compatível com a API da OpenAI). */
  aceitaEndpointProprio: boolean;
  /**
   * Onde o texto é processado — vem do catálogo junto com a fonte (#4518). A
   * rota devolve `PROVEDORES` inteiro, então o dado chega sem campo novo de API.
   */
  pais: string;
  fonteDoPais: { url: string; consultadoEm: string } | null;
}

interface Dados {
  papeis: Record<string, { rotulo: string; explicacao: string }>;
  pontos: Ponto[];
  provedores: Provedor[];
  credenciais: Credencial[];
  /** Há chave de IA no `.env` da instalação (`lerAmbiente`). */
  instalacaoTemChave: boolean;
  modelos: Modelo[];
  padrao: { provider: string; defaultModel: string | null };
  podeEditar: boolean;
}

export function PainelDeProvedores() {
  const t = useT();
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [avancado, setAvancado] = useState<Record<string, boolean>>({});
  const jev = useDadosDoJev();

  const carregar = useCallback(async () => {
    // O try/catch não é zelo genérico: sem ele, qualquer exceção (rede caindo,
    // resposta que não é JSON, erro 500 com corpo HTML) deixava a tela presa em
    // "Carregando…" PARA SEMPRE, sem nada explicando. Medido na primeira
    // execução do e2e desta tela — que é a mesma falha muda que este painel
    // veio acabar, recriada dentro dele.
    try {
      const res = await fetch("/api/v1/ai/providers");
      const texto = await res.text();
      type Resposta = { data?: unknown; error?: { message?: string } };
      let json: Resposta | null = null;
      try {
        json = JSON.parse(texto) as Resposta;
      } catch {
        // Corpo não-JSON quer dizer que a resposta nem chegou ao handler
        // (proxy, erro de runtime). O começo do corpo é o que há de mais
        // informativo, então ele vai para a tela em vez de sumir no console.
        setErro(`${t("unexpected response from the server")} (${res.status}): ${texto.slice(0, 200)}`);
        return;
      }
      if (!res.ok) {
        setErro(
          json?.error?.message
            ? t(json.error.message)
            : `${t("couldn't load the configuration")} (${res.status})`,
        );
        return;
      }
      setErro(null);
      setDados(json?.data as Dados);
    } catch {
      // A mensagem do navegador ("Failed to fetch") é inglês e não diz nada.
      setErro(t("couldn't reach the server"));
    }
  }, [t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const porPapel = useMemo(() => {
    if (!dados) return [];
    const grupos = new Map<string, Ponto[]>();
    for (const p of dados.pontos) {
      grupos.set(p.papel, [...(grupos.get(p.papel) ?? []), p]);
    }
    return [...grupos.entries()].map(([papel, pontos]) => ({
      papel,
      info: dados.papeis[papel] ?? { rotulo: papel, explicacao: "" },
      pontos,
    }));
  }, [dados]);

  if (erro) {
    return (
      <div className="p-6">
        <Card className="border-destructive/40 p-6">
          <h2 className="font-medium">{t("Couldn't load the AI configuration")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{erro}</p>
          <Button className="mt-4" variant="outline" onClick={() => void carregar()}>
            {t("Try again")}
          </Button>
        </Card>
      </div>
    );
  }

  if (!dados) {
    return <div className="p-6 text-sm text-muted-foreground">{t("Loading…")}</div>;
  }

  const semChave = dados.credenciais.length === 0;

  return (
    <div className="mx-auto w-full max-w-5xl p-6" data-testid="painel-de-provedores">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("AI providers")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {t("Your system uses artificial intelligence in")} {dados.pontos.length}{" "}
          {t("different places. Here you see which one is handling each — and switch, if you want.")}
        </p>
      </header>

      {semChave && (
        <Card className="mb-6 border-amber-500/40 bg-amber-500/5 p-4" data-testid="aviso-sem-chave">
          <p className="text-sm">
            {t("You haven't registered the key for your main AI yet — the one that talks to clients.")}{" "}
            {/* Só é verdade quando a instalação tem chave; sem ela, a frase
                contradizia o cartão do Jev logo abaixo. */}
            {dados.instalacaoTemChave && t("In the meantime, the conversation uses the key that came with the installation.")}{" "}
            <Link className="underline underline-offset-4" href="/app/ai/credentials">
              {t("Register a key")}
            </Link>
          </p>
        </Card>
      )}

      <CartaoDoPadrao dados={dados} aoSalvar={carregar} />
      <CartaoDeVoz podeEditar={dados.podeEditar} />

      <CartaoDoJev dados={jev.dados} erro={jev.erro} recarregar={jev.recarregar} />

      <div className="space-y-8">
        {porPapel.map(({ papel, info, pontos }) => (
          <section key={papel} data-testid={`papel-${papel}`}>
            <div className="mb-3">
              <h2 className="text-lg font-medium">{t(info.rotulo)}</h2>
              <p className="text-sm text-muted-foreground">{t(info.explicacao)}</p>
            </div>

            <ResumoDoGrupo pontos={pontos} />

            <div className="mt-3">
              <Button
                variant="ghost"
                size="sm"
                data-testid={`avancado-${papel}`}
                onClick={() => setAvancado((a) => ({ ...a, [papel]: !a[papel] }))}
              >
                {avancado[papel] ? t("Hide") : t("Advanced settings")} ({pontos.length}{" "}
                {pontos.length === 1 ? t("point") : t("points")})
              </Button>
            </div>

            {avancado[papel] && (
              <div className="mt-3 space-y-3">
                {pontos.map((ponto) => (
                  <CartaoDoPonto
                    key={ponto.id}
                    ponto={ponto}
                    dados={dados}
                    jev={jev.dados}
                    aoSalvar={carregar}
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

/** O que o grupo usa hoje, sem obrigar a abrir ponto a ponto. */
function CartaoDoPadrao({ dados, aoSalvar }: { dados: Dados; aoSalvar: () => Promise<void> }) {
  const t = useT();
  const [provider, setProvider] = useState(dados.padrao.provider);
  const [modelId, setModelId] = useState(dados.padrao.defaultModel ?? "");
  const [salvando, setSalvando] = useState(false);

  const modelosDoProvedor = useMemo(
    () => dados.modelos.filter((m) => m.provider === provider),
    [dados.modelos, provider],
  );

  // Quantos pontos herdam HOJE. É o número que explica por que esta caixa
  // importa: numa instalação nova são 24 de 25, e trocar aqui muda os 24.
  const herdam = dados.pontos.filter((p) => p.efetivo.origem === "padrao_da_organizacao");

  // Os que o padrão NÃO resolve sozinho: embedding precisa de modelo de
  // embedding (com a dimensão certa) e áudio precisa de transcritor. Dizer
  // isto aqui é mais barato que deixar a busca degradar em silêncio depois —
  // que é o modo de falha que `avisosDeLeitura` no resolver já descreve.
  const especialistas = dados.pontos.filter(
    (p) => p.exige.embeddingDims !== undefined || p.exige.audio === true,
  );

  const mudou = provider !== dados.padrao.provider || modelId !== (dados.padrao.defaultModel ?? "");

  // A linha de residência segue a ESCOLHA na tela, não o que está gravado: quem
  // troca o provedor no seletor precisa ver para onde o texto passa a ir antes
  // de salvar.
  const provedorEscolhido = dados.provedores.find((p) => p.id === provider);

  async function salvar() {
    setSalvando(true);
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
      // Sem catálogo sincronizado a rota grava, mas avisa que não deu para
      // conferir o identificador. Engolir o aviso trocaria um "não salvou" por um
      // "salvou" que só falha depois, em todo ponto herdado pelo padrão.
      const avisos: string[] = json?.data?.avisos ?? [];
      if (avisos.length > 0) avisos.forEach((a) => toast.warning(t(a)));
      else toast.success(`${t("The default is now")} ${modelId}`);
      await aoSalvar();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card className="mb-6 p-4" data-testid="cartao-do-padrao">
      <h2 className="text-base font-semibold">{t("Default model")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("Applies to every point you haven't configured individually — today,")} {herdam.length}{" "}
        {t("of")} {dados.pontos.length}. {t("Changing it here changes all of them at once.")}
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48">
          <Label className="text-xs">{t("Provider")}</Label>
          <Select
            value={provider}
            onValueChange={(v) => {
              setProvider(v);
              // Modelo de outro provedor não vale nada aqui: com catálogo
              // sincronizado a rota confere o par (provider, model_id) e
              // devolveria 404.
              setModelId("");
            }}
          >
            <SelectTrigger data-testid="padrao-provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {dados.provedores.map((p) => (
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
          {modelosDoProvedor.length === 0 ? (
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
                {modelosDoProvedor.map((m) => (
                  <SelectItem key={m.model_id} value={m.model_id}>
                    {m.display_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {dados.podeEditar && (
          <Button
            size="sm"
            disabled={salvando || !mudou || modelId === ""}
            onClick={() => void salvar()}
            data-testid="salvar-padrao"
          >
            {salvando ? t("Saving…") : t("Save default")}
          </Button>
        )}
      </div>

      {provedorEscolhido && <OndeOTextoEProcessado provedor={provedorEscolhido} className="mt-3" />}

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
 * A VOZ da organização — qual voz o agente usa quando uma versão liga
 * `voz_enabled` (editor de agente). Separado de `CartaoDoPadrao` porque é
 * outro eixo: aquele é modelo de CONVERSA por ponto; isto é um recurso
 * contratado uma vez (ElevenLabs), igual à chave em si.
 *
 * Duas portas para o MESMO valor (#4260, item 2): a lista do provedor (nome e
 * idioma, quando dá para perguntar) e o campo de texto. A lista é atalho, não
 * permissão — cliente com voz própria na conta ElevenLabs cola o id e ele vale.
 * Se a listagem falhar, a tela cai na lista da última validação da credencial e
 * diz que está nela; o campo continua aceitando qualquer id.
 */
interface VozDoCatalogo {
  id: string;
  nome: string;
  idioma: string | null;
}

function CartaoDeVoz({ podeEditar }: { podeEditar: boolean }) {
  const t = useT();
  const [carregando, setCarregando] = useState(true);
  const [voiceId, setVoiceId] = useState("");
  const [catalogo, setCatalogo] = useState<VozDoCatalogo[]>([]);
  const [catalogoVeioDoProvedor, setCatalogoVeioDoProvedor] = useState(false);
  const [temCredencial, setTemCredencial] = useState(false);
  const [erroDeFormato, setErroDeFormato] = useState<string | null>(null);
  const [erroDoProvedor, setErroDoProvedor] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [ouvindo, setOuvindo] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const carregar = useCallback(async () => {
    try {
      const res = await apiClient.get<{
        data: {
          voiceId: string | null;
          vozesDisponiveis?: string[];
          catalogo?: VozDoCatalogo[];
          catalogoVeioDoProvedor?: boolean;
          temCredencial: boolean;
        };
      }>("/api/v1/ai/voz");
      setVoiceId(res.data.voiceId ?? "");
      // Resposta incompleta não derruba o painel inteiro: sem catálogo, cai na
      // lista de ids que já era a da tela; sem nenhuma das duas, fica só o campo.
      const doCatalogo = res.data.catalogo ?? [];
      setCatalogo(
        doCatalogo.length > 0
          ? doCatalogo
          : (res.data.vozesDisponiveis ?? []).map((id) => ({ id, nome: id, idioma: null })),
      );
      setCatalogoVeioDoProvedor(res.data.catalogoVeioDoProvedor === true);
      setTemCredencial(res.data.temCredencial === true);
    } catch (err) {
      showApiError(err);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  /** Valida o FORMATO antes de gastar requisição/síntese. Não consulta lista. */
  function idParaUsar(): string | null {
    const problema = problemaNoVoiceId(voiceId);
    if (problema === null) {
      setErroDeFormato(null);
      return normalizarVoiceId(voiceId);
    }
    setErroDeFormato(
      problema === "vazio"
        ? t("Enter a Voice ID.")
        : t("Invalid Voice ID: use only letters, numbers, hyphens and underscores (8 to 64 characters)."),
    );
    return null;
  }

  async function salvar() {
    const id = idParaUsar();
    if (id === null) return;
    setErroDoProvedor(null);
    setSalvando(true);
    try {
      const res = await apiClient.patch<{ data: { voiceId: string } }>("/api/v1/ai/voz", {
        voice_id: id,
      });
      setVoiceId(res.data.voiceId);
      toast.success(`${t("Voice saved:")} ${res.data.voiceId}`);
    } catch (err) {
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  async function ouvirPrevia() {
    const id = idParaUsar();
    if (id === null) return;
    setErroDoProvedor(null);
    setOuvindo(true);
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
      // A recusa do provedor sobre a voz aparece AQUI, com o texto dele: é o
      // que diferencia "id errado" de "ElevenLabs fora do ar" para quem colou
      // um id que a lista não conhece.
      const detalhes = err instanceof ApiError ? err.details : undefined;
      const doProvedor = detalhes?.erroDoProvedor;
      if (typeof doProvedor === "string" && doProvedor.trim() !== "") setErroDoProvedor(doProvedor);
      showApiError(err);
    } finally {
      setOuvindo(false);
    }
  }

  if (carregando) return null;

  const naLista = catalogo.some((v) => v.id === voiceId);

  return (
    <Card className="mb-6 space-y-3 p-4" data-testid="cartao-de-voz">
      <h2 className="text-base font-semibold">{t("Agent voice")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "Which voice is used when an agent replies in audio — turned on per version, in the agent editor. Needs a validated ElevenLabs credential.",
        )}
      </p>

      {!temCredencial && (
        <p className="text-sm text-amber-600 dark:text-amber-500">
          {t("No validated ElevenLabs credential yet.")}{" "}
          <Link className="underline underline-offset-4" href="/app/ai/credentials">
            {t("Add in Credentials")}
          </Link>
        </p>
      )}

      {temCredencial && !catalogoVeioDoProvedor && (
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
              value={naLista ? voiceId : ""}
              onValueChange={(id) => {
                setVoiceId(id);
                setErroDeFormato(null);
              }}
              disabled={!podeEditar}
            >
              <SelectTrigger data-testid="voz-escolher-da-lista" aria-label={t("Choose from the list")}>
                <SelectValue placeholder={t("choose from the list")} />
              </SelectTrigger>
              <SelectContent>
                {catalogo.map((voz) => (
                  <SelectItem key={voz.id} value={voz.id}>
                    {voz.nome === voz.id
                      ? voz.id
                      : `${voz.nome}${voz.idioma ? ` — ${voz.idioma}` : ""}`}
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
              setErroDeFormato(null);
            }}
            placeholder="ex.: 21m00Tcm4TlvDq8ikWAM"
            data-testid="voz-voice-id"
            disabled={!podeEditar}
            aria-invalid={erroDeFormato !== null}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Choose from the list or paste the ID of any voice in your account, including one that doesn't show up here.",
            )}
          </p>
          {erroDeFormato !== null && (
            <p className="text-xs text-destructive" role="alert" data-testid="voz-erro-de-formato">
              {erroDeFormato}
            </p>
          )}
        </div>

        <Button
          size="sm"
          variant="outline"
          disabled={ouvindo || voiceId.trim() === ""}
          onClick={() => void ouvirPrevia()}
          data-testid="voz-ouvir-previa"
        >
          {ouvindo ? t("Generating…") : t("Play preview")}
        </Button>

        {podeEditar && (
          <Button
            size="sm"
            disabled={salvando || voiceId.trim() === ""}
            onClick={() => void salvar()}
            data-testid="voz-salvar"
          >
            {salvando ? t("Saving…") : t("Save voice")}
          </Button>
        )}
      </div>

      {erroDoProvedor !== null && (
        <p className="text-xs text-destructive" role="alert" data-testid="voz-erro-do-provedor">
          {t("The provider rejected this voice:")} {erroDoProvedor}
        </p>
      )}

      <audio ref={audioRef} data-testid="voz-audio-previa" />
    </Card>
  );
}

function ResumoDoGrupo({ pontos }: { pontos: Ponto[] }) {
  const t = useT();
  const modelos = [...new Set(pontos.map((p) => p.efetivo.modelId ?? t("not defined")))];
  const comAviso = pontos.filter((p) => p.avisos.length > 0).length;

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t("Using:")}</span>
        {modelos.map((m) => (
          <Badge key={m} variant="secondary" className="font-mono text-xs">
            {m}
          </Badge>
        ))}
      </div>
      {comAviso > 0 && (
        <p className="mt-2 text-sm text-amber-600 dark:text-amber-500" data-testid="grupo-com-aviso">
          {comAviso === 1
            ? t("1 item in this group needs your attention.")
            : `${comAviso} ${t("points in this group need your attention.")}`}
        </p>
      )}
    </Card>
  );
}

function CartaoDoPonto({
  ponto,
  dados,
  jev,
  aoSalvar,
}: {
  ponto: Ponto;
  dados: Dados;
  jev: DadosDoJev | null;
  aoSalvar: () => Promise<void>;
}) {
  const t = useT();
  const oJevAqui = jevNoPonto(jev, ponto.id);
  // Ponto com menu fechado: o seletor só exibe um valor que seja uma das
  // opções. O efetivo nem sempre é — sem chave OpenAI, a escada de transcrição
  // anuncia `openai` com modelo nulo, e `openai|` não casa com item nenhum: o
  // seletor abria vazio e o Salvar desabilitado. Sem casar, abre na primeira
  // opção, a padrão do ponto. Só o estado inicial; nada é gravado sem Salvar.
  const opcaoInicial = ponto.fixo?.opcoes?.length
    ? (ponto.fixo.opcoes.find(
        (o) => o.provider === ponto.efetivo.provider && o.modelId === ponto.efetivo.modelId,
      ) ?? ponto.fixo.opcoes[0])
    : undefined;
  const [provider, setProvider] = useState(opcaoInicial?.provider ?? ponto.efetivo.provider);
  const [modelId, setModelId] = useState(opcaoInicial?.modelId ?? ponto.efetivo.modelId ?? "");
  const [credentialId, setCredentialId] = useState(ponto.efetivo.credentialId ?? "");
  const [baseUrl, setBaseUrl] = useState(ponto.efetivo.baseUrl ?? "");
  const [salvando, setSalvando] = useState(false);

  const modelosDoProvider = dados.modelos.filter((m) => m.provider === provider);
  const credsDoProvider = dados.credenciais.filter((c) => c.provider === provider);
  // Endpoint próprio só faz sentido em provedor compatível com a API da OpenAI
  // — é a mesma condição que `lib/ai/pontos/provedores.ts` declara e que o
  // registry aplica junto da allowlist do egress.
  const provedorDoPonto = dados.provedores.find((p) => p.id === provider);
  const aceitaEndpointProprio = provedorDoPonto?.aceitaEndpointProprio === true;

  const editavel = dados.podeEditar && ponto.fixo === null && !ponto.mandadoPeloAgente;

  // Ponto fixo COM menu (ver `fixo.opcoes` em registro.ts): reusa os mesmos
  // estados e o mesmo `salvar()` de baixo — só a largura da escolha muda (um
  // par fechado, não provider+modelo livres). `credentialId`/`baseUrl` seguem
  // valendo: a credencial é por provedor como em qualquer outro ponto, e este
  // menu nunca aponta para um provedor que aceite endpoint próprio.
  const opcoesFixas = ponto.fixo?.opcoes;
  const temMenuFixo = (opcoesFixas?.length ?? 0) > 0;
  const editavelComoMenu = dados.podeEditar && temMenuFixo;

  async function salvar() {
    setSalvando(true);
    try {
      const res = await fetch("/api/v1/ai/providers", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          purpose: ponto.id,
          provider,
          model_id: modelId,
          credential_id: credentialId || null,
          // A coluna existia, o PUT a aceitava e o registry a honrava — e nada
          // na tela a enviava. Quem quisesse apontar para um gateway próprio (o
          // caso declarado como motivação da coluna, e o degrau para modelo
          // local) só conseguia pela API. Configuração sem superfície é
          // capacidade que ninguém alcança.
          base_url: aceitaEndpointProprio && baseUrl.trim() !== "" ? baseUrl.trim() : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        // A mensagem do servidor é escrita para leigo (ver validar-binding.ts).
        // `t()` repassa direto quando não há entrada no dicionário — não é
        // traduzir de novo, é a mesma degradação graciosa do resto do app.
        toast.error(json?.error?.message ? t(json.error.message) : t("couldn't save"));
        return;
      }
      const avisos: string[] = json?.data?.avisos ?? [];
      if (avisos.length > 0) avisos.forEach((a) => toast.warning(t(a)));
      else {
        // No ponto com menu, quem escolheu "Automático" lê "Automático", e não o
        // par técnico por trás da opção (openai/whisper-1 mesmo sem chave OpenAI).
        const escolhida = opcoesFixas?.find((o) => o.provider === provider && o.modelId === modelId);
        toast.success(`"${t(ponto.rotulo)}" ${t("now uses")} ${escolhida ? t(escolhida.rotulo) : modelId}`);
      }
      await aoSalvar();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card className="p-4" data-testid={`ponto-${ponto.id}`}>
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
            <h3 className="font-medium">{t(ponto.rotulo)}</h3>
            {ponto.exige.tools && (
              <Badge variant="outline" className="text-xs">
                {t("needs tools")}
              </Badge>
            )}
            {ponto.fixo && (
              <Badge variant="secondary" className="text-xs">
                {t("fixed")}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t(ponto.oQueFaz)}</p>
          {/* O modelo deste cartão continua valendo com o Jev ligado — como
              reserva, ou como quem decide enquanto o Jev só observa. */}
          {oJevAqui && (
            <p className="mt-1 text-xs text-accent" data-testid={`jev-no-ponto-${ponto.id}`}>
              {oJevAqui === "observacao"
                ? t("Jev observes; the model below still decides.")
                : oJevAqui === "sozinho"
                  ? t("Jev measures alone: there’s no backup model.")
                  : t(oJevAqui.decide)}
            </p>
          )}
        </div>
        <div className="text-left text-xs text-muted-foreground md:col-start-2 md:row-start-1 md:text-right">
          <div className="break-words font-mono">{ponto.efetivo.modelId ?? "—"}</div>
          <div data-testid={`origem-${ponto.id}`}>{t(ponto.efetivo.porQue)}</div>
        </div>
      </div>

      {/* O que a pessoa VÊ quando este ponto falha. É a razão de a tela existir. */}
      <p className="mt-3 rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
        <span className="font-medium">{t("If it fails:")}</span> {t(ponto.sintomaDeFalha)}
      </p>

      {ponto.avisos.map((a) => (
        <p
          key={a}
          className="mt-2 rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-500"
          data-testid={`aviso-${ponto.id}`}
        >
          {t(a)}
        </p>
      ))}

      {ponto.fixo && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid={`razao-fixo-${ponto.id}`}>
          {t(ponto.fixo.razao)}
        </p>
      )}

      {ponto.mandadoPeloAgente && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("This point uses the model set in the agent's published version.")}{" "}
          <Link className="underline underline-offset-4" href="/app/ai/agents">
            {t("Configure on the agent")}
          </Link>
        </p>
      )}

      {provedorDoPonto && (
        <OndeOTextoEProcessado
          provedor={provedorDoPonto}
          // O que está na tela vence o gravado: com o campo preenchido (e o
          // provedor aceitando), o destino é do operador — e a linha diz isso
          // antes de o Salvar confirmar. Sem `aceitaEndpointProprio` a linha
          // volta a falar do catálogo, para um `baseUrl` de provedor anterior
          // não virar resposta do provedor novo.
          enderecoProprio={
            aceitaEndpointProprio
              ? baseUrl.trim() || (provider === ponto.efetivo.provider ? ponto.efetivo.baseUrl : null)
              : null
          }
          className="mt-2"
        />
      )}

      {editavelComoMenu && opcoesFixas && (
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
              <SelectTrigger data-testid={`servico-${ponto.id}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {opcoesFixas.map((o) => (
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
              <SelectTrigger data-testid={`chave-${ponto.id}`}>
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
              disabled={salvando || !modelId}
              onClick={() => void salvar()}
              data-testid={`salvar-${ponto.id}`}
            >
              {salvando ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </div>
      )}

      {editavel && (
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
              <SelectTrigger data-testid={`provider-${ponto.id}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {dados.provedores.map((p) => (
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
            {modelosDoProvider.length === 0 ? (
              <>
                <Input
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  placeholder="ex.: meta-llama/llama-3.3-70b-instruct"
                  data-testid={`modelo-${ponto.id}`}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(
                    "This provider's catalog hasn't been downloaded yet. Type the model identifier the way the provider names it — the full list will appear on its own after the first sync.",
                  )}
                </p>
              </>
            ) : (
              <Select value={modelId} onValueChange={setModelId}>
                <SelectTrigger data-testid={`modelo-${ponto.id}`}>
                  <SelectValue placeholder={t("choose")} />
                </SelectTrigger>
                <SelectContent>
                  {modelosDoProvider.map((m) => (
                    <SelectItem key={m.model_id} value={m.model_id}>
                      {m.display_name}
                      {ponto.exige.tools && !m.supports_tools ? ` — ${t("no tools")}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div>
            <Label className="text-xs">{t("Key")}</Label>
            <Select value={credentialId} onValueChange={setCredentialId}>
              <SelectTrigger data-testid={`chave-${ponto.id}`}>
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

          {aceitaEndpointProprio && (
            <div className="sm:col-span-3">
              <Label className="text-xs">{t("Own address (optional)")}</Label>
              <Input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://mi-gateway.ejemplo.com/v1"
                data-testid={`base-url-${ponto.id}`}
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
              disabled={salvando || !modelId}
              onClick={() => void salvar()}
              data-testid={`salvar-${ponto.id}`}
            >
              {salvando ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
