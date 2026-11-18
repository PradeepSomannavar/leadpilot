"use client";
/**
 * A campanha por dentro (PRD §25): resumo, mensagem, público, destinatários e as
 * ações que cabem NO ESTADO ATUAL.
 *
 * ═══ Por que os botões somem em vez de desabilitar ═══
 *
 * "Iniciar" numa campanha concluída não é uma ação bloqueada, é uma ação que não
 * existe. Botão cinza convida a clicar e depois explica; a máquina de estados já
 * sabe o que cabe, e a tela mostra só isso (PRD §34: evitar ações impossíveis).
 *
 * ═══ Por que o número de "quem ficou de fora" tem destaque ═══
 *
 * É a pergunta que o operador faz primeiro quando 500 viram 80. Sem o motivo ao
 * lado do número, ele conclui que o sistema comeu a lista.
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
  const campanha = useCampanha(id);
  const metricas = useMetricasDaCampanha(id, campanha.data?.status);
  const [filtroDeStatus, setFiltroDeStatus] = useState("");
  const destinatarios = useDestinatarios(id, { status: filtroDeStatus || undefined });
  const acao = useAcaoDeCampanha(id);
  const [confirmando, setConfirmando] = useState<AcaoDeCampanha | null>(null);
  const [testando, setTestando] = useState(false);

  if (campanha.isLoading) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (campanha.isError || !campanha.data) {
    return (
      <div className="p-6">
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Could not load the campaign.")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => campanha.refetch()}>
            {t("Try again")}
          </Button>
        </Card>
      </div>
    );
  }

  const c = campanha.data;
  const m = metricas.data;
  const linhas = destinatarios.data?.pages.flatMap((p) => p.data) ?? [];

  // As ações que cabem NO ESTADO — a mesma tabela da máquina de estados do
  // servidor, que é quem recusa de verdade. Aqui é só para não oferecer o
  // impossível.
  const disponiveis: AcaoDeCampanha[] = [];
  // Cancelar também de rascunho e de preparada: desistir é decisão legítima
  // antes do fim, e é mais segura quanto mais cedo. Ver a tabela em
  // `lib/campanhas/maquina-de-estados.ts`, que diverge da Spec 12 §7.3 aqui.
  if (c.status === "draft") disponiveis.push("preparar", "cancelar");
  if (c.status === "ready") disponiveis.push("testar", "iniciar", "cancelar");
  if (c.status === "running") disponiveis.push("pausar", "cancelar");
  if (c.status === "scheduled") disponiveis.push("pausar", "cancelar");
  if (c.status === "paused") disponiveis.push("retomar", "cancelar");
  // Cancelada com gente ainda na fila: o fechamento dos destinatários falhou
  // depois de a campanha ser gravada. Repetir o cancelamento termina o serviço.
  if (c.status === "cancelled" && (m?.contagem.pendentes ?? 0) + (m?.contagem.naFila ?? 0) > 0) {
    disponiveis.push("cancelar");
  }
  disponiveis.push("duplicar");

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
          {disponiveis.map((a) => (
            <Button
              key={a}
              variant={a === "cancelar" ? "outline" : "default"}
              disabled={acao.isPending}
              onClick={() => {
                // Iniciar e cancelar mexem com gente de verdade: confirmação
                // explícita (PRD §34). As outras não pedem cerimônia.
                if (a === "iniciar" || a === "cancelar") setConfirmando(a);
                // O teste precisa saber PARA QUEM: mandar para o primeiro da
                // lista transformaria um teste num envio real a um prospect.
                else if (a === "testar") setTestando(true);
                else acao.mutate({ acao: a });
              }}
            >
              {t(ROTULO_DA_ACAO[a])}
            </Button>
          ))}
        </div>
      </header>

      {confirmando && (
        <Card className="space-y-3 border-warning-fg p-4">
          <p className="text-sm">
            {confirmando === "iniciar"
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
              disabled={acao.isPending}
              onClick={() => {
                acao.mutate({ acao: confirmando });
                setConfirmando(null);
              }}
            >
              {t("Confirm")}
            </Button>
            <Button variant="outline" onClick={() => setConfirmando(null)}>
              {t("Back")}
            </Button>
          </div>
        </Card>
      )}

      {testando && (
        <TesteDaCampanha
          onCancelar={() => setTestando(false)}
          onEnviar={(contactId) => {
            acao.mutate({ acao: "testar", corpo: { contact_id: contactId } });
            setTestando(false);
          }}
          enviando={acao.isPending}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-4">
        <Numero titulo={t("On the list")} valor={c.snapshot_eligible} />
        <Numero titulo={t("Sent")} valor={m?.contagem.enviados ?? 0} />
        <Numero titulo={t("Delivered")} valor={m?.contagem.entregues ?? 0} />
        <Numero titulo={t("Replied")} valor={m?.contagem.responderam ?? 0} />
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

      <DestinoDaCampanha campanha={c} />

      <NumerosDaCampanha campanha={c} />

      <RitmoDaCampanha campanha={c} />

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
            value={filtroDeStatus}
            onChange={(e) => setFiltroDeStatus(e.target.value)}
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
            {linhas.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate">{rotuloDoContato(d.contacts, t)}</span>
                <span className="shrink-0 text-right text-muted-foreground">
                  {d.eligibility_status === "excluded"
                    ? t(d.legenda_da_exclusao ?? rotuloDoMotivo(d.exclusion_reason))
                    : t(ROTULO_DO_DESTINATARIO[d.status] ?? d.status)}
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
            {destinatarios.hasNextPage && (
              <div className="pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => destinatarios.fetchNextPage()}
                  disabled={destinatarios.isFetchingNextPage}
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

/**
 * Para quem vai o teste.
 *
 * Um campo de busca sobre os contatos que a organização já tem, e não um campo
 * de telefone livre: o envio de teste passa pela MESMA cadeia do envio real
 * (mesma conexão, mesmo renderizador, mesmos vetos), e essa cadeia fala com
 * contato do CRM. Número digitado à mão criaria cadastro fantasma a cada teste.
 */
function TesteDaCampanha({
  onCancelar,
  onEnviar,
  enviando,
}: {
  onCancelar: () => void;
  onEnviar: (contactId: string) => void;
  enviando: boolean;
}) {
  const t = useT();
  const [busca, setBusca] = useState("");
  const contatos = useContactList({ search: busca || undefined, limit: 10 });
  const encontrados = contatos.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-medium">{t("Send test")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "It goes out from the same number and with the same text as the real send — including the greeting's time of day. It doesn't count toward the campaign's numbers.",
        )}
      </p>
      <Input
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        placeholder={t("Search for the contact by name or phone")}
        aria-label={t("Test contact")}
      />
      <div className="divide-y divide-border">
        {encontrados.slice(0, 8).map((c) => (
          <div key={c.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0 truncate">{rotuloDoContato(c, t)}</span>
            <Button size="sm" variant="outline" disabled={enviando} onClick={() => onEnviar(c.id)}>
              {t("Send to this one")}
            </Button>
          </div>
        ))}
        {encontrados.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">{t("No contact found.")}</p>
        )}
      </div>
      <Button variant="outline" size="sm" onClick={onCancelar}>
        {t("Close")}
      </Button>
    </Card>
  );
}

/**
 * O que acontece com quem responde: em qual funil o card nasce e quem atende.
 *
 * Só aparece quando a campanha DECLAROU algo. Em branco, o comportamento é o de
 * sempre (funil e agente do número) e um card dizendo "padrão" seria ruído numa
 * tela que já tem muita informação.
 */
function DestinoDaCampanha({ campanha }: { campanha: CampanhaDetalhada }) {
  const t = useT();
  const funis = useFunis();
  const agentes = useAgentesPublicados();
  if (!campanha.pipeline_id && !campanha.agent_id) return null;

  const funil = (funis.data ?? []).find((f) => f.id === campanha.pipeline_id);
  const agente = (agentes.data ?? []).find((a) => a.id === campanha.agent_id);

  return (
    <Card className="space-y-2 p-4">
      <h2 className="font-medium">{t("Whoever replies")}</h2>
      {campanha.pipeline_id && (
        <p className="text-sm">
          {t("Becomes a card in the pipeline")}: <strong>{funil?.name ?? t("pipeline removed")}</strong>
        </p>
      )}
      {campanha.agent_id && (
        <p className="text-sm">
          {t("Who handles the reply")}: <strong>{agente?.name ?? t("agent unavailable")}</strong>
        </p>
      )}
    </Card>
  );
}

/**
 * Por quais números a campanha fala.
 *
 * Existe porque "quem falou com esta pessoa?" é a primeira pergunta quando o
 * cliente responde citando um número — e porque o operador precisa ver que o
 * rodízio está ligado antes de estranhar que as mensagens saiam de remetentes
 * diferentes.
 */
function NumerosDaCampanha({ campanha }: { campanha: CampanhaDetalhada }) {
  const t = useT();
  const canais = useChannelSessions();
  const extras = campanha.channel_session_ids ?? [];
  if (extras.length === 0) return null;

  const nome = (id: string) => {
    const c = (canais.data ?? []).find((x) => x.id === id);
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
        {[campanha.channel_session_id, ...extras].map((id) => (
          <li key={id}>• {nome(id)}</li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * O ritmo, editável com a campanha EM PÉ.
 *
 * A API aceita mexer no ritmo em qualquer estado vivo (só conteúdo e público
 * ficam presos ao rascunho), e a tela precisa oferecer isso: quem vê a campanha
 * andando rápido demais tem de poder desacelerá-la agora, não duplicá-la. Em
 * branco herda o número — que é onde mora a proteção de envio da conexão.
 */
function RitmoDaCampanha({ campanha }: { campanha: CampanhaDetalhada }) {
  const t = useT();
  const editar = useEditarCampanha(campanha.id);
  const [intervalo, setIntervalo] = useState(texto(campanha.intervalo_segundos));
  const [tetoDia, setTetoDia] = useState(texto(campanha.teto_diario));
  const [tetoHora, setTetoHora] = useState(texto(campanha.teto_horario));
  const [inicio, setInicio] = useState(texto(campanha.janela_inicio_hora));
  const [fim, setFim] = useState(texto(campanha.janela_fim_hora));
  const [velocidade, setVelocidade] = useState<Velocidade>(campanha.velocidade ?? "gradual");
  const [emBaloes, setEmBaloes] = useState(campanha.split_messages === true);
  const ehOficial = campanha.message_mode === "template";
  // O broadcast só existe quando o provedor do número o faz (migration 0712), e
  // as variáveis que decidem se ele serve são as do modelo desta campanha.
  const doCanal = useModelosDaCampanha(ehOficial ? campanha.channel_session_id : "");
  const transmissaoNoNumero = ehOficial && doCanal.data?.transmissao === true;
  const modeloDaCampanha =
    doCanal.data?.modelos.find(
      (m) => m.name === campanha.provider_template_name && m.language === campanha.provider_template_language,
    ) ?? null;
  const variaveisDoBroadcast = variaveisParaOBroadcast(modeloDaCampanha, campanha.provider_template_variables);
  const velocidadeEfetiva: Velocidade = !ehOficial
    ? "gradual"
    : velocidade === "transmissao" && !transmissaoNoNumero && !doCanal.isLoading
      ? "rapida"
      : velocidade;
  const emBroadcast = velocidadeEfetiva === "transmissao";
  const broadcastTravado = emBroadcast && variaveisQueImpedemOBroadcast(variaveisDoBroadcast).length > 0;
  // A lista já está com o provedor: a velocidade não muda mais (a rota recusa).
  const listaEntregue = !!campanha.provider_broadcast_id;

  const encerrada = campanha.status === "completed" || campanha.status === "cancelled";
  if (encerrada) return null;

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
        valor={velocidadeEfetiva}
        onChange={setVelocidade}
        ehOficial={ehOficial}
        nome="r-velocidade"
        desabilitado={listaEntregue}
        transmissao={transmissaoNoNumero ? { variaveis: variaveisDoBroadcast } : null}
      />
      {listaEntregue && (
        <p className="text-sm text-muted-foreground" data-testid="broadcast-entregue">
          {t("The list has already been delivered to the provider by broadcast. To stop sending, cancel the campaign.")}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {velocidadeEfetiva === "gradual" && (
          <CampoDeRitmo
            id="r-intervalo"
            rotulo={t("Minimum interval between messages (seconds)")}
            valor={intervalo}
            onChange={setIntervalo}
          />
        )}
        {!emBroadcast && (
          <CampoDeRitmo
            id="r-dia"
            rotulo={t("Maximum per day")}
            valor={tetoDia}
            onChange={setTetoDia}
          />
        )}
        {!emBroadcast && (
          <CampoDeRitmo
            id="r-hora"
            rotulo={t("Maximum per hour")}
            valor={tetoHora}
            onChange={setTetoHora}
          />
        )}
        {/* Na rápida, sem o intervalo, os tetos já ocupam a linha inteira. */}
        {velocidadeEfetiva === "gradual" && <div />}
        <CampoDeRitmo
          id="r-inicio"
          rotulo={t("Send only starting at (time)")}
          valor={inicio}
          onChange={setInicio}
        />
        <CampoDeRitmo
          id="r-fim"
          rotulo={t("Stop sending at (time)")}
          valor={fim}
          onChange={setFim}
        />
      </div>
      {/* Modelo aprovado sai como a plataforma aprovou: nunca se divide. */}
      {!ehOficial && (
        <div className="flex items-start gap-3">
          <Switch id="r-baloes" checked={emBaloes} onCheckedChange={setEmBaloes} />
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
          disabled={editar.isPending || broadcastTravado}
          onClick={() =>
            editar.mutate({
              // Na rápida o intervalo não vale: a rajada tem o próprio espaçamento.
              // No broadcast a tela não oferece os máximos da campanha: a lista sai inteira,
              // e quem freia é o teto diário do número (`tetoDaTransmissao`).
              intervalo_segundos: velocidadeEfetiva === "gradual" ? numero(intervalo) : null,
              ...(ehOficial && !listaEntregue ? { velocidade: velocidadeEfetiva } : {}),
              teto_diario: emBroadcast ? null : numero(tetoDia),
              teto_horario: emBroadcast ? null : numero(tetoHora),
              janela_inicio_hora: numero(inicio),
              janela_fim_hora: numero(fim),
              ...(ehOficial ? {} : { split_messages: emBaloes }),
            })
          }
        >
          {editar.isPending ? t("Saving…") : t("Save pace")}
        </Button>
        {editar.isSuccess && !editar.isPending && (
          <span className="text-sm text-success-fg">{t("Pace saved.")}</span>
        )}
      </div>
    </Card>
  );
}

function CampoDeRitmo({
  id,
  rotulo,
  valor,
  onChange,
}: {
  id: string;
  rotulo: string;
  valor: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input
        id={id}
        type="number"
        min={0}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** `null` vira campo vazio — e campo vazio volta a ser `null`, que é "herda o número". */
function texto(valor: number | null): string {
  return valor === null || valor === undefined ? "" : String(valor);
}

function numero(valor: string): number | null {
  const limpo = valor.trim();
  if (limpo === "") return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

function Numero({ titulo, valor }: { titulo: string; valor: number }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{titulo}</p>
      <p className="text-2xl font-semibold">{valor}</p>
    </Card>
  );
}

const ROTULO_DA_ACAO: Record<AcaoDeCampanha, string> = {
  preparar: "Prepare list",
  iniciar: "Start sending",
  agendar: "Schedule",
  pausar: "Pause",
  retomar: "Resume",
  cancelar: "Cancel campaign",
  duplicar: "Duplicate",
  testar: "Send test",
};

const ROTULO_DO_DESTINATARIO: Record<string, string> = {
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

function rotuloDoMotivo(motivo: string | null): string {
  if (!motivo) return "Off the list";
  return (TEXTO_DA_EXCLUSAO as Record<string, string>)[motivo] ?? motivo;
}
