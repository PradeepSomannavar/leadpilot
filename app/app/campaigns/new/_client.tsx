"use client";
/**
 * Criar campanha (PRD §8).
 *
 * ═══ Por que SEÇÕES e não um wizard de cinco passos ═══
 *
 * O PRD recomenda o wizard; a ordem das perguntas aqui é a mesma dele
 * (Informações → Público → Mensagem → Entrega), mas numa página só. O wizard
 * acrescentaria estado de passo, navegação entre passos e rascunho parcial
 * gravado a cada etapa — máquina para um formulário que cabe numa tela. O que
 * ele daria de útil, que é não deixar apertar "enviar" antes de conferir, já
 * existe: criar uma campanha cria um RASCUNHO, e preparar/testar/iniciar são
 * ações da tela de detalhe, cada uma com sua confirmação.
 *
 * A prévia do público fica ao lado do filtro, e não depois: o número que o
 * operador precisa ver antes de apertar é "quantas pessoas isto pega".
 */
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  useCriarCampanha,
  useModelosDaCampanha,
  usePreviaDaAudiencia,
} from "@/hooks/campanhas/useCampanhas";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { useAgentesPublicados, useEtapas, useFunis } from "@/hooks/campanhas/useDestinoDaCampanha";
import { SeletorDeVariavel } from "@/components/variaveis/SeletorDeVariavel";
import { PreviaComValores } from "@/components/variaveis/PreviaComValores";

import {
  ModeloDaCampanha,
  variaveisIncompletas,
  type EscolhaDoModelo,
} from "../_components/ModeloDaCampanha";
import {
  VelocidadeDaCampanha,
  variaveisParaOBroadcast,
  variaveisQueImpedemOBroadcast,
  type Velocidade,
} from "../_components/VelocidadeDaCampanha";

export function NovaCampanha({ emailLigado = false }: { emailLigado?: boolean }) {
  const t = useT();
  const router = useRouter();
  const canais = useChannelSessions();
  const criar = useCriarCampanha();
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
  const [intervalo, setIntervalo] = useState("");
  const [janelaInicio, setJanelaInicio] = useState("");
  const [janelaFim, setJanelaFim] = useState("");
  const [tetoDiario, setTetoDiario] = useState("");
  const [tetoHorario, setTetoHorario] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [funil, setFunil] = useState("");
  const [etapa, setEtapa] = useState("");
  const [agente, setAgente] = useState("");
  const [funilDoPublico, setFunilDoPublico] = useState("");
  const [etapaDoPublico, setEtapaDoPublico] = useState("");
  const [modelo, setModelo] = useState<EscolhaDoModelo | null>(null);
  const [velocidade, setVelocidade] = useState<Velocidade>("gradual");
  /**
   * Canal de e-mail (#3441). Ligado, a campanha não tem número: o remetente é a
   * conta Resend da organização e o endereço é o de cada contato. Quem recusa a
   * organização sem conta é o servidor — a tela não sabe (nem deve) se ela existe.
   */
  const [canalDeEmail, setCanalDeEmail] = useState(false);
  const [assunto, setAssunto] = useState("");

  // O que o número escolhido aceita: texto livre (QR) ou modelo aprovado
  // (oficial). Quem decide é o servidor, pela capability do canal.
  // E-mail não tem modelo: o hook nem consulta, porque não há número escolhido.
  const doCanal = useModelosDaCampanha(canalDeEmail ? "" : canal);
  const ehOficial = !canalDeEmail && doCanal.data?.modo === "template";
  // Rápida e broadcast só no número oficial: trocar para um número por QR volta
  // a gradual. O broadcast, só quando o provedor do número o faz.
  const transmissaoNoNumero = ehOficial && doCanal.data?.transmissao === true;
  const velocidadeEfetiva: Velocidade = !ehOficial
    ? "gradual"
    : velocidade === "transmissao" && !transmissaoNoNumero
      ? "rapida"
      : velocidade;
  const emBroadcast = velocidadeEfetiva === "transmissao";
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
  const variaveisDoBroadcast = variaveisParaOBroadcast(modeloEscolhido, modelo?.variables);
  const broadcastTravado = emBroadcast && variaveisQueImpedemOBroadcast(variaveisDoBroadcast).length > 0;

  const funis = useFunis();
  const etapas = useEtapas(funil || null);
  const etapasDoPublico = useEtapas(funilDoPublico || null);
  const agentes = useAgentesPublicados();

  const filtro = useMemo(
    () => ({
      com_alguma_tag: listar(comAlgumaTag),
      sem_tags: listar(semTags),
      sem_interacao_ha_dias: semInteracao ? Number(semInteracao) : null,
      funis: funilDoPublico ? [funilDoPublico] : [],
      etapas: etapaDoPublico ? [etapaDoPublico] : [],
      limite: Number(limite) || 100,
    }),
    [comAlgumaTag, semTags, semInteracao, funilDoPublico, etapaDoPublico, limite],
  );

  const temCriterio =
    filtro.com_alguma_tag.length > 0 ||
    filtro.sem_tags.length > 0 ||
    filtro.funis.length > 0 ||
    filtro.etapas.length > 0 ||
    filtro.sem_interacao_ha_dias !== null;

  const podeSalvar =
    nome.trim() !== "" &&
    (canalDeEmail ? assunto.trim() !== "" && texto.trim() !== "" : canal !== "") &&
    (ehOficial ? modeloPronto : texto.trim() !== "") &&
    !broadcastTravado &&
    temCriterio &&
    (baseLegal !== "legitimate_interest" || liaRef.trim() !== "");

  async function salvar() {
    const criada = await criar.mutateAsync({
      name: nome.trim(),
      // Sem número, o canal é e-mail: `channel_session_id` fica de fora (o
      // esquema recusa número junto com `canal: "email"`), e o conteúdo é
      // assunto + corpo — a mesma conferência que a prévia usa.
      ...(canalDeEmail
        ? {
            canal: "email" as const,
            message_mode: "email" as const,
            email_subject: assunto.trim(),
            message_body: texto.trim(),
            channel_session_ids: [],
          }
        : {
            channel_session_id: canal,
            ...(ehOficial && modelo
              ? {
                  message_mode: "template" as const,
                  provider_template_name: modelo.name,
                  provider_template_language: modelo.language,
                  provider_template_variables: modelo.variables,
                }
              : { message_body: texto.trim() }),
            channel_session_ids: ehOficial ? [] : extras,
          }),
      base_legal: baseLegal,
      lia_ref: liaRef.trim() || null,
      audience_filter: filtro,
      // Na rápida o intervalo não vale (a rajada tem o próprio espaçamento); no
      // broadcast a tela não oferece os máximos da campanha: a lista sai inteira,
      // e quem freia é o teto diário do número (`tetoDaTransmissao`).
      intervalo_segundos: intervalo && velocidadeEfetiva === "gradual" ? Number(intervalo) : null,
      velocidade: velocidadeEfetiva,
      janela_inicio_hora: janelaInicio ? Number(janelaInicio) : null,
      janela_fim_hora: janelaFim ? Number(janelaFim) : null,
      teto_diario: tetoDiario && !emBroadcast ? Number(tetoDiario) : null,
      teto_horario: tetoHorario && !emBroadcast ? Number(tetoHorario) : null,
      pipeline_id: funil || null,
      stage_id: etapa || null,
      agent_id: agente || null,
    });
    router.push(`/app/campaigns/${criada.id}`);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("New campaign")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("This creates a draft. Nothing is sent before you prepare the list and start.")}
        </p>
      </header>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Information")}</h2>
        <div className="space-y-2">
          <Label htmlFor="nome">{t("Campaign name")}</Label>
          <Input
            id="nome"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder={t("E.g.: Reactivation of inactive clients")}
          />
        </div>
        {/* Doc 305 (A): a escolha do canal só existe com o módulo
            `campanha_por_email` ligado. Desligado, a campanha é de WhatsApp e o
            servidor recusa a de e-mail (`campanha_email_desligada`). */}
        {emailLigado && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("How the campaign reaches people")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="canal-da-campanha"
              checked={!canalDeEmail}
              onChange={() => setCanalDeEmail(false)}
            />
            {t("WhatsApp (connected number)")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="canal-da-campanha"
              checked={canalDeEmail}
              onChange={() => setCanalDeEmail(true)}
            />
            {t("Email")}
          </label>
          {canalDeEmail && (
            <p className="text-sm text-muted-foreground">
              {t(
                "The email goes out through the organization's Resend account: without it connected, the campaign is rejected with the reason.",
              )}
            </p>
          )}
        </fieldset>
        )}

        {!canalDeEmail && (
        <div className="space-y-2">
          <Label htmlFor="canal">{t("Send via the number")}</Label>
          <select
            id="canal"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={canal}
            onChange={(e) => {
              setCanal(e.target.value);
              // Cada número tem os próprios modelos: o escolhido no outro não vale aqui.
              setModelo(null);
            }}
          >
            <option value="">{t("Choose a number")}</option>
            {(canais.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {channelLabel(c, t)}
              </option>
            ))}
          </select>
          {canais.data?.length === 0 && (
            <p className="text-sm text-warning-fg">
              {t("No number connected. Connect one in Connections before creating the campaign.")}
            </p>
          )}
        </div>
        )}

        {ehOficial && (canais.data ?? []).length > 1 && (
          <p className="text-sm text-muted-foreground">
            {t(
              "A campaign with an approved template goes out from a single number: each number has its own templates on the platform.",
            )}
          </p>
        )}
        {!canalDeEmail && !ehOficial && (canais.data ?? []).length > 1 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("Also speak through these numbers")}</legend>
            <p className="text-sm text-muted-foreground">
              {t(
                "The campaign rotates between the marked numbers, choosing for each send the one with the most room left in the daily cap. Whoever already talks to you through one of them receives it from that same one, so it doesn't arrive from an unknown number.",
              )}
            </p>
            {(canais.data ?? [])
              .filter((c) => c.id !== canal)
              .map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={extras.includes(c.id)}
                    onChange={(e) =>
                      setExtras((atual) =>
                        e.target.checked ? [...atual, c.id] : atual.filter((id) => id !== c.id),
                      )
                    }
                  />
                  {channelLabel(c, t)}
                </label>
              ))}
            {extras.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {t(
                  "Note: the CAMPAIGN's interval and caps add up across all numbers. For the rotation to increase volume, leave the campaign's pace blank and each number uses its own.",
                )}
              </p>
            )}
          </fieldset>
        )}
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("Legal basis for the send")}</legend>
          <p className="text-sm text-muted-foreground">
            {t(
              "Whoever receives it can ask why, and the answer needs to exist before it's sent.",
            )}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="base-legal"
              value="consent"
              checked={baseLegal === "consent"}
              onChange={() => setBaseLegal("consent")}
            />
            {t("Consent — these people asked to receive")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="base-legal"
              value="legitimate_interest"
              checked={baseLegal === "legitimate_interest"}
              onChange={() => setBaseLegal("legitimate_interest")}
            />
            {t("Legitimate interest — with assessment (LIA) on record")}
          </label>
          {baseLegal === "legitimate_interest" && (
            <div className="space-y-2">
              <Label htmlFor="lia">{t("Assessment reference (LIA)")}</Label>
              <Input
                id="lia"
                value={liaRef}
                onChange={(e) => setLiaRef(e.target.value)}
                placeholder={t("E.g.: LIA-2026-01")}
              />
            </div>
          )}
        </fieldset>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Audience")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Choose at least one criterion — no one reviews an unfiltered list before hitting send.",
          )}
        </p>
        {canalDeEmail && (
          <p className="text-sm text-muted-foreground">
            {t(
              "Only contacts with an email receive this campaign; those without one are left out and appear in the count.",
            )}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="com-tags">{t("With any of these tags")}</Label>
            <Input
              id="com-tags"
              value={comAlgumaTag}
              onChange={(e) => setComAlgumaTag(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sem-tags">{t("Without any of these tags")}</Label>
            <Input
              id="sem-tags"
              value={semTags}
              onChange={(e) => setSemTags(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="silencio">{t("Hasn't talked to us in (days)")}</Label>
            <Input
              id="silencio"
              type="number"
              min={1}
              value={semInteracao}
              onChange={(e) => setSemInteracao(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pub-funil">{t("With a deal in the pipeline")}</Label>
            <select
              id="pub-funil"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={funilDoPublico}
              onChange={(e) => {
                setFunilDoPublico(e.target.value);
                setEtapaDoPublico("");
              }}
            >
              <option value="">{t("Any")}</option>
              {(funis.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pub-etapa">{t("In the stage")}</Label>
            <select
              id="pub-etapa"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={etapaDoPublico}
              onChange={(e) => setEtapaDoPublico(e.target.value)}
              disabled={!funilDoPublico}
            >
              <option value="">{t("Any stage")}</option>
              {(etapasDoPublico.data ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="limite">{t("Maximum contacts in this campaign")}</Label>
            <Input
              id="limite"
              type="number"
              min={1}
              max={5000}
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
                ...(canalDeEmail ? { canal: "email" as const } : {}),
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
        </div>
        {previa.data && previa.data.excluidos > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {Object.entries(previa.data.motivos).map(([motivo, quantos]) => (
              <li key={motivo}>
                {quantos} — {t(previa.data!.legenda[motivo] ?? motivo)}
              </li>
            ))}
          </ul>
        )}
        {previa.data?.truncado && (
          <p className="text-sm text-amber-600">
            {t(
              "The selection hit this preview's 20,000-deal cap — the list may be incomplete. Narrow the filter to see the whole set.",
            )}
          </p>
        )}
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Message")}</h2>
        {canalDeEmail && (
          <div className="space-y-2">
            <Label htmlFor="assunto">{t("Email subject")}</Label>
            <Input
              id="assunto"
              value={assunto}
              onChange={(e) => setAssunto(e.target.value)}
              maxLength={150}
              placeholder={t("Write the email subject: it's what the customer sees before opening.")}
            />
            <p className="text-sm text-muted-foreground">
              {t("Up to 150 characters: the email client cuts off the rest.")}
            </p>
          </div>
        )}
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
              rows={canalDeEmail ? 12 : 6}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={
                canalDeEmail
                  ? t("Write the email body.")
                  : t("Write the way you'd talk to a single person.")
              }
              aria-label={canalDeEmail ? t("Email body (plain text)") : t("Message text")}
            />
            <PreviaComValores texto={texto} fonte="campanha" />
            <div className="space-y-1 text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <p>{t("You can use:")}</p>
                <SeletorDeVariavel
                  fonte="campanha"
                  onInserir={(token) => setTexto((atual) => `${atual}${token}`)}
                />
              </div>
              <p>{t('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')}</p>
              <p>
                {t(
                  "Whoever is missing the data the message uses is left out, with the reason shown in the list — a message with a gap doesn't go out.",
                )}
              </p>
            </div>
          </>
        )}
      </Card>

      {/* E-mail não abre conversa: nada nasce no funil por causa dela. */}
      {!canalDeEmail && (
      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Whoever replies")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Blank keeps everything as it is today: the card is created in the number's pipeline, and whoever handles it is the agent published on it.",
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="funil">{t("Becomes a card in the pipeline")}</Label>
            <select
              id="funil"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={funil}
              onChange={(e) => {
                setFunil(e.target.value);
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
            <Label htmlFor="etapa">{t("In the stage")}</Label>
            <select
              id="etapa"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={etapa}
              onChange={(e) => setEtapa(e.target.value)}
              disabled={!funil}
            >
              <option value="">{t("Pipeline's first stage")}</option>
              {(etapas.data ?? [])
                .filter((e) => !e.is_won && !e.is_lost)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="agente">{t("Who handles the reply")}</Label>
          <select
            id="agente"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={agente}
            onChange={(e) => setAgente(e.target.value)}
          >
            <option value="">{t("Agent published on the number (default)")}</option>
            {(agentes.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <p className="text-sm text-muted-foreground">
            {t(
              "This only applies to conversations that start from this campaign: whoever was already talking to you stays with whoever was handling them. Whoever reaches out needs to be able to say where the contact came from — that answer has to be in the chosen agent's material.",
            )}
          </p>
        </div>
      </Card>
      )}

      {/* O ritmo é do número (janela de 24h, teto por conexão): no e-mail não há
          número, e o envio é a fatia seguinte — não se promete aqui um controle
          que o despacho do e-mail ainda não obedece. */}
      {!canalDeEmail && (
      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("This campaign's pace")}</h2>
        {canal && (
          <VelocidadeDaCampanha
            valor={velocidadeEfetiva}
            onChange={setVelocidade}
            ehOficial={ehOficial}
            transmissao={transmissaoNoNumero ? { variaveis: variaveisDoBroadcast } : null}
          />
        )}
        <p className="text-sm text-muted-foreground">
          {t(
            "Blank uses the number's pace (Connections › Send protection). Whatever you set here can only make it slower.",
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {velocidadeEfetiva === "gradual" && (
            <div className="space-y-2">
              <Label htmlFor="intervalo">{t("Minimum interval between messages (seconds)")}</Label>
              <Input
                id="intervalo"
                type="number"
                min={1}
                value={intervalo}
                onChange={(e) => setIntervalo(e.target.value)}
              />
            </div>
          )}
          {!emBroadcast && (
            <div className="space-y-2">
              <Label htmlFor="teto">{t("Maximum per day")}</Label>
              <Input
                id="teto"
                type="number"
                min={1}
                value={tetoDiario}
                onChange={(e) => setTetoDiario(e.target.value)}
              />
            </div>
          )}
          {!emBroadcast && (
            <div className="space-y-2">
              <Label htmlFor="teto-hora">{t("Maximum per hour")}</Label>
              <Input
                id="teto-hora"
                type="number"
                min={1}
                value={tetoHorario}
                onChange={(e) => setTetoHorario(e.target.value)}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="janela-inicio">{t("Send only starting at (time)")}</Label>
            <Input
              id="janela-inicio"
              type="number"
              min={0}
              max={23}
              value={janelaInicio}
              onChange={(e) => setJanelaInicio(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="janela-fim">{t("Stop sending at (time)")}</Label>
            <Input
              id="janela-fim"
              type="number"
              min={1}
              max={24}
              value={janelaFim}
              onChange={(e) => setJanelaFim(e.target.value)}
            />
          </div>
        </div>
      </Card>
      )}

      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => router.push("/app/campaigns")}>
          {t("Cancel")}
        </Button>
        <Button disabled={!podeSalvar || criar.isPending} onClick={() => void salvar()}>
          {criar.isPending ? t("Saving…") : t("Save draft")}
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
