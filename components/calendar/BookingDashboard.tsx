"use client";

import { useDateLocale } from "@/hooks/i18n/useLocaleDeData";

import { useT } from "@/hooks/i18n/useT";

import { addDays, format, isSameDay, isSameMonth, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import Link from "next/link";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_DURATION_MIN, MIN_DURATION_MIN, isSelectedDurationValid } from "@/lib/calendar/duration-selected";
import { wallDate, instantFor } from "@/lib/calendar/time-zone";
import { ApiError } from "@/lib/api/types";
import { CaretLeft, CaretRight, CheckCircle, Clock, MapPin, Warning } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

import { PersonAvatar } from "./PersonAvatar";
import type { AvailableSlot, Person } from "./types";

export type BookingTime = "escolhendo-dia" | "escolhendo-horario" | "confirmando" | "marcado";

function AvisoDeJornadaNaoPublicada({ quemLeEhODono }: { quemLeEhODono: boolean }) {
  const t = useT();

  return (
    <>
      <p className="text-sm font-semibold text-text">
        {quemLeEhODono
          ? t("You haven't published your business hours yet")
          : t("The support schedule hasn't been published yet")}
      </p>
      <p className="mt-1 text-xs leading-4 text-text-muted">
        {quemLeEhODono
          ? t("Without them nobody can book — not you, not the agent.")
          : t("Without them, no one can book — not the person handling support, nor the agent.")}
      </p>
    </>
  );
}

export function BookingPanel({
  ancora,
  agora,
  responsavel,
  tipo = "Consultation",
  tipoId,
  duracaoMin = 30,
  permiteEscolherDuracao = true,
  onDuracaoMudar,
  local,
  fuso,
  horariosPorDia,
  publicouHorarios = true,
  erroAoCarregar = false,
  fusoSuposto = false,
  fontesDefasadas,
  googleCoberturaParcial,
  onMesVisivel,
  mesCarregado,
  quemSeraAtendido,
  horarioInicial,
  permiteEncaixe = false,
  onConfirmar,
  onVerNaAgenda,
  className,
}: {
  ancora: Date;
  agora: Date;
  responsavel: Person;
  tipo?: string;
  tipoId?: string;
  duracaoMin?: number;
  permiteEscolherDuracao?: boolean;
  onDuracaoMudar?: (duracaoMin: number) => void;
  local?: string;
  fuso?: string;
  horariosPorDia: Record<string, AvailableSlot[]>;
  publicouHorarios?: boolean;
  erroAoCarregar?: boolean;
  fusoSuposto?: boolean;
  googleCoberturaParcial?: boolean;
  onMesVisivel?: (mes: Date) => void;
  mesCarregado?: Date | null;
  fontesDefasadas?: Array<{ nome?: string; desde?: string }>;
  quemSeraAtendido?: { nome: string; aceitaMensagem: boolean };
  onVerNaAgenda?: (instante: string) => void;

  horarioInicial?: AvailableSlot;
  permiteEncaixe?: boolean;
  onConfirmar?: (instante: string, duracaoMin: number) => void | Promise<unknown>;
  className?: string;
}) {
  const localeDaData = useDateLocale();
  const t = useT();
  const [dia, setDia] = React.useState<Date | null>(
    horarioInicial ? new Date(horarioInicial.instante) : null,
  );
  const [horario, setHorario] = React.useState<AvailableSlot | null>(horarioInicial ?? null);
  const [marcado, setMarcado] = React.useState<AvailableSlot | null>(null);
  const [mes, setMes] = React.useState(() =>
    startOfMonth(horarioInicial ? new Date(horarioInicial.instante) : ancora),
  );
  React.useEffect(() => {
    onMesVisivel?.(mes);
  }, [mes, onMesVisivel]);
  const [encaixeAberto, setEncaixeAberto] = React.useState(false);
  const [duracaoTexto, setDuracaoTexto] = React.useState(() => String(duracaoMin));
  const duracaoDigitada = Number(duracaoTexto.trim());
  const duracaoOk = isSelectedDurationValid(duracaoDigitada);
  const [duracaoConfirmada, setDuracaoConfirmada] = React.useState<number | null>(null);

  React.useEffect(() => {
    onDuracaoMudar?.(duracaoMin);
  }, [duracaoMin, onDuracaoMudar]);

  React.useEffect(() => {
    setDuracaoTexto(String(duracaoMin));
    setDuracaoConfirmada(null);
  }, [duracaoMin]);

  const mudarDuracao = (texto: string) => {
    setDuracaoTexto(texto);
    setHorario(null);
    const valor = Number(texto.trim());
    if (isSelectedDurationValid(valor)) onDuracaoMudar?.(valor);
  };
  const [horaDoEncaixe, setHoraDoEncaixe] = React.useState("");
  const [recusa, setRecusa] = React.useState<{ instante: string; mensagem: string } | null>(null);

  const confirmacaoRef = React.useRef<HTMLDivElement>(null);
  const instanteEscolhido = horario?.instante;
  const mensagemDaRecusa = recusa?.mensagem;
  React.useEffect(() => {
    if (!instanteEscolhido) return;
    confirmacaoRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [instanteEscolhido, mensagemDaRecusa]);

  /** A data de parede no fuso que o painel EXIBE. */
  const parede = (iso: string): Date =>
    fuso ? wallDate(new Date(iso), fuso) : new Date(iso);

  const instanteInicial = horarioInicial?.instante;
  React.useEffect(() => {
    if (!instanteInicial) return;
    const d = new Date(instanteInicial);
    setDia(d);
    setHorario({ instante: instanteInicial, rotulo: format(parede(instanteInicial), "HH:mm") });
    setMes(startOfMonth(d));
    setMarcado(null);
  }, [instanteInicial]);

  const tempo: BookingTime = marcado
    ? "marcado"
    : horario
      ? "confirmando"
      : dia
        ? "escolhendo-horario"
        : "escolhendo-dia";

  const semanas = React.useMemo(() => {
    const primeiro = startOfWeek(startOfMonth(mes), { weekStartsOn: 0 });
    return Array.from({ length: 6 }, (_, s) =>
      Array.from({ length: 7 }, (_, d) => addDays(primeiro, s * 7 + d)),
    );
  }, [mes]);

  const encaixeLigado = permiteEncaixe && Boolean(fuso) && publicouHorarios && !erroAoCarregar;
  const inicioDeHoje = startOfDay(agora).getTime();

  const dadosDoMesEmTela = mesCarregado === undefined || (mesCarregado !== null && isSameMonth(mesCarregado, mes));
  const agendavel = (h: AvailableSlot): boolean => new Date(h.instante).getTime() > agora.getTime();
  const temHorario = (d: Date): boolean =>
    dadosDoMesEmTela &&
    isSameMonth(d, mes) &&
    (horariosPorDia[format(d, "yyyy-MM-dd")] ?? []).some(agendavel);
  const diaClicavel = (d: Date): boolean =>
    temHorario(d) || (isSameMonth(d, mes) && encaixeLigado && d.getTime() >= inicioDeHoje);

  // ser pintado (https://react.dev/learn/you-might-not-need-an-effect). …
  const chaveDoTipo = tipoId ?? tipo;
  const [aberturaDecidida, setAberturaDecidida] = React.useState(false);
  const [tipoDaDecisao, setTipoDaDecisao] = React.useState(chaveDoTipo);
  const SALTOS_AUTOMATICOS_MAXIMOS = 3;
  const [saltosAutomaticos, setSaltosAutomaticos] = React.useState(0);
  const [saltoDoPainel, setSaltoDoPainel] = React.useState(false);
  const [mesVistoComVaga, setMesVistoComVaga] = React.useState<number | null>(null);

  const trocouDeTipo = tipoDaDecisao !== chaveDoTipo;
  if (trocouDeTipo) {
    setTipoDaDecisao(chaveDoTipo);
    setAberturaDecidida(!isSameMonth(mes, ancora) && !saltoDoPainel);
    setSaltosAutomaticos(0);
    setMesVistoComVaga(null);
  }

  const saltarParaOMesSeguinte = (): boolean => {
    if (saltosAutomaticos >= SALTOS_AUTOMATICOS_MAXIMOS) return false;
    setSaltosAutomaticos(saltosAutomaticos + 1);
    setSaltoDoPainel(true);
    setAberturaDecidida(false);
    setMes(startOfMonth(addDays(startOfMonth(mes), 32)));
    return true;
  };

  const irParaOMes = (dias: number) => {
    setMes((m) => startOfMonth(addDays(startOfMonth(m), dias)));
    setAberturaDecidida(true);
    setSaltoDoPainel(false);
    setSaltosAutomaticos(0);
    setMesVistoComVaga(null);
  };

  const mesTemHorario = semanas.flat().some(temHorario);
  const dadosDoMesDeAgora = mesCarregado != null && dadosDoMesEmTela;
  const decidindoAgora =
    tipoDaDecisao === chaveDoTipo &&
    !trocouDeTipo &&
    !aberturaDecidida &&
    dadosDoMesDeAgora &&
    !instanteInicial &&
    (isSameMonth(mes, ancora) || saltoDoPainel);
  if (decidindoAgora) {
    if (mesTemHorario) {
      setAberturaDecidida(true);
      setSaltoDoPainel(false);
    } else if (publicouHorarios && !erroAoCarregar) {
      if (!saltarParaOMesSeguinte()) setAberturaDecidida(true);
    }
    // Sem jornada publicada (ou com erro na consulta) a resposta não decide
    // nada: a decisão fica PENDENTE (#3777) e a próxima resposta do mesmo tipo,
    // com jornada, ainda pode levar ao mês seguinte. O aviso aparece enquanto isso.
  }

  const mesEmTelaFoiVistoComVaga = mesVistoComVaga === mes.getTime();
  if (!decidindoAgora && !trocouDeTipo && dadosDoMesDeAgora) {
    if (mesTemHorario && !mesEmTelaFoiVistoComVaga) {
      setMesVistoComVaga(mes.getTime());
      if (saltosAutomaticos !== 0) setSaltosAutomaticos(0);
    } else if (!mesTemHorario && mesEmTelaFoiVistoComVaga) {
      setMesVistoComVaga(null);
      if (publicouHorarios && !erroAoCarregar) saltarParaOMesSeguinte();
    }
  }

  const nenhumDiaClicavel = semanas.flat().every((d) => !diaClicavel(d));

  const motivoDoBloqueio: "sem-jornada" | "erro" | "sem-vaga" | null = !publicouHorarios
    ? "sem-jornada"
    : erroAoCarregar
      ? "erro"
      : nenhumDiaClicavel
        ? "sem-vaga"
        : null;

  const razaoDoDia = (noMes: boolean): string =>
    !noMes
      ? t("outside this month")
      : motivoDoBloqueio === "sem-jornada"
        ? t("you haven't published your hours yet")
        : motivoDoBloqueio === "erro"
          ? t("I couldn't load the time slots")
          : t("no open time slots on this day");

  const doDia = dia ? (horariosPorDia[format(dia, "yyyy-MM-dd")] ?? []) : [];

  const partesDaHora = /^([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?$/.exec(horaDoEncaixe);

  const usarHoraDoEncaixe = () => {
    if (!dia || !fuso || !partesDaHora) return;
    const instante = instantFor(
      {
        ano: dia.getFullYear(),
        mes: dia.getMonth() + 1,
        dia: dia.getDate(),
        hora: Number(partesDaHora[1]),
        minuto: Number(partesDaHora[2]),
      },
      fuso,
    ).toISOString();
    setHorario({ instante, rotulo: `${partesDaHora[1]}:${partesDaHora[2]}` });
  };

  const blocoDoEncaixe =
    encaixeLigado && dia ? (
      <div data-testid="encaixe" className={cn("shrink-0", doDia.length > 0 && "mt-2")}>
        {doDia.length === 0 && (
          <p className="mb-2 text-xs text-text-muted">
            {/*
              LITERAL, e não `t(mensagemDoDiaSemJanela(publicouHorarios))`: o
              guarda de espanhol (`tests/unit/i18n-espanhol-cobre-a-tela.test.ts`)
              varre `t("literal")`, então `t(variável)` ESCAPA da cobrança — a
              frase ficaria sem tradução com o guarda verde sobre a ausência
              (achado da triagem do #1107, item 5). Aqui só a folga alcança (a
              porta do encaixe exige jornada publicada) e o texto do outro caso
              tem bloco próprio; o literal e `mensagemDoDiaSemJanela(true)` ficam
              amarrados por teste em `agenda-do-atendente-diz-por-que.test.tsx`.
            */}
            {t("This day is outside the published schedule (day off or no office hours).")}
          </p>
        )}
        {/*
          Recolhido quando o dia TEM horários — a grade continua sendo o
          caminho de todo dia, e o encaixe, a exceção. Aberto direto quando
          não tem: ali ele é a única coisa que o clique no dia podia querer.
        */}
        {!encaixeAberto && doDia.length > 0 ? (
          <button
            type="button"
            data-testid="abrir-encaixe"
            onClick={() => setEncaixeAberto(true)}
            className={cn(
              "h-11 w-full rounded-sm border border-dashed border-border text-sm text-text-muted transition-colors duration-fast ease-out lg:h-9",
              "hover:border-accent hover:text-text",
              "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
            )}
          >
            {t("Another time")}
          </button>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor="hora-do-encaixe" className="block text-xs font-medium text-text-muted">
              {t("Another time")}
            </label>
            <div className="flex gap-2">
              <Input
                id="hora-do-encaixe"
                data-testid="hora-do-encaixe"
                type="time"
                step={60}
                value={horaDoEncaixe}
                onChange={(e) => setHoraDoEncaixe(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") usarHoraDoEncaixe();
                }}
                aria-describedby="ajuda-do-encaixe"
                className="h-11 min-w-0 flex-1 px-2 tabular-nums lg:h-9"
              />
              <Button
                variant="outline"
                size="sm"
                data-testid="usar-hora-do-encaixe"
                disabled={!partesDaHora}
                onClick={usarHoraDoEncaixe}
                className="lg:h-9"
              >
                {t("Use")}
              </Button>
            </div>
            <p id="ajuda-do-encaixe" className="text-[11px] leading-4 text-text-subtle">
              {t("You can pick a time outside published hours. The calendar only rejects it if that time is already taken.")}
            </p>
          </div>
        )}
      </div>
    ) : null;

  if (tempo === "marcado" && marcado) {
    return (
      <div
        data-testid="painel-de-marcacao"
        data-tempo="marcado"
        className={cn("rounded-lg border border-border bg-surface p-6", className)}
      >
        <div className="flex flex-col items-center text-center">
          <CheckCircle size={32} weight="duotone" className="text-success" aria-hidden />
          {/* "Marcado." — ponto final. Exclamação em sucesso é anti-pattern
              declarado do design system deste produto, e emoji em UI funcional
              também. */}
          <h3 className="mt-3 text-base font-semibold">{t("Booked.")}</h3>
          <p className="mt-1 text-sm text-text-muted">
            {format(parede(marcado.instante), t("EEEE, MMMM d, HH:mm"), { locale: localeDaData })}
          </p>
          <p className="mt-0.5 text-xs text-text-subtle">
            {tipo} · {duracaoConfirmada ?? duracaoMin} {t("min · with")} {responsavel.nome}
          </p>
          {quemSeraAtendido && !quemSeraAtendido.aceitaMensagem && (
            <p data-testid="aviso-sem-lembrete-no-resumo" className="mt-2 text-xs text-warning">
              {t("No automatic reminder —")} {quemSeraAtendido.nome} {t("asked not to receive messages.")}
            </p>
          )}
          <div className="mt-5 flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMarcado(null);
                setHorario(null);
                setDia(null);
                setEncaixeAberto(false);
                setHoraDoEncaixe("");
              }}
            >
              {t("Book another")}
            </Button>
            {/*
              ⚠️ ESTE BOTÃO NÃO TINHA `onClick` NENHUM.

              Não ficava cinza — parecia perfeitamente ativo, com cursor de
              mãozinha —, e o clique não fazia nada. O dono do produto marcou um
              compromisso na v1.8.0, clicou aqui, e o relato foi exatamente
              "nada acontece": ele não tinha o que reportar além disso.

              É a SEGUNDA forma de controle decorativo, e a varredura que esta
              base tem para essa classe (`tests/unit/control-decorativo.test.ts`)
              era cega para ela: procurava `disabled={!callback}`, e botão mudo
              não tem `disabled`. A varredura passou a cobrir as duas.

              Sem `onVerNaAgenda` ele some, em vez de ficar decorativo: um
              caminho que não existe não deve ser oferecido.
            */}
            {onVerNaAgenda && (
              <Button
                size="sm"
                data-testid="ver-na-agenda"
                onClick={() => onVerNaAgenda(marcado.instante)}
              >
                {t("View in calendar")}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="painel-de-marcacao"
      data-tempo={tempo}
      className={cn(
        "flex min-h-[450px] flex-col overflow-hidden rounded-lg border border-border bg-surface lg:min-h-0 lg:w-fit lg:flex-row",
        className,
      )}
    >
      {/* CONTEXTO — o que se está marcando. Sem esta coluna o painel vira
          formulário cego: a pessoa escolhe um horário sem lembrar de quê. */}
      <aside
        data-testid="contexto-da-marcacao"
        className="shrink-0 border-b border-border bg-surface-elevated/50 p-4 lg:w-[280px] lg:border-b-0 lg:border-r"
      >
        <div className="flex items-center gap-2">
          <PersonAvatar pessoa={responsavel} tamanho="sm" />
          <span className="truncate text-sm font-semibold">{responsavel.nome}</span>
        </div>
        <h3 className="mt-3 break-words text-base font-semibold leading-tight">{t("Schedule")} {tipo}</h3>
        <dl className="mt-3 space-y-2 text-xs text-text-muted">
          {permiteEscolherDuracao ? null : (
            <div className="flex items-center gap-1.5">
              <Clock size={14} aria-hidden />
              <dd className="tabular-nums">{duracaoMin} minutos</dd>
            </div>
          )}
          {local ? (
            <div className="flex items-center gap-1.5">
              <MapPin size={14} aria-hidden />
              <dd className="truncate">{local}</dd>
            </div>
          ) : null}
        </dl>
        {/*
          A DURAÇÃO DEIXOU DE SER SÓ DO SERVIÇO (issue #3709).

          O campo nasce com o valor do serviço — o padrão continua sendo ele — e
          existe porque um atendimento técnico externo não dura o mesmo que
          outro. O que ele NÃO é: um número solto que viaja até o banco. Cada
          tecla válida é anunciada a quem calcula os horários
          (`onDuracaoMudar`), e a lista ao lado passa a exigir aquele tanto de
          tempo livre; valor fora de 5…1440 não é anunciado, limpa a escolha de
          horário e trava o Confirmar.
        */}
        {permiteEscolherDuracao ? (
          <div className="mt-3">
            <label
              htmlFor="duracao-do-atendimento"
              className="block text-xs font-medium text-text-muted"
            >
              {t("Duration (minutes)")}
            </label>
            <Input
              id="duracao-do-atendimento"
              data-testid="duracao-do-atendimento"
              type="number"
              inputMode="numeric"
              min={MIN_DURATION_MIN}
              max={MAX_DURATION_MIN}
              step={5}
              value={duracaoTexto}
              onChange={(e) => mudarDuracao(e.target.value)}
              aria-describedby="ajuda-da-duracao"
              aria-invalid={duracaoOk ? undefined : true}
              className="mt-1 h-9 w-24 px-2 tabular-nums"
            />
            <p
              id="ajuda-da-duracao"
              data-testid={duracaoOk ? "ajuda-da-duracao" : "duracao-invalida"}
              role={duracaoOk ? undefined : "alert"}
              className={cn(
                "mt-1 text-[11px] leading-4",
                duracaoOk ? "text-text-subtle" : "text-warning",
              )}
            >
              {duracaoOk
                ? t("The default is the service duration — or, when rescheduling, the length the block already has. Change it if this appointment needs more or less time.")
                : t("Choose a duration between 5 and 1440 minutes.")}
            </p>
          </div>
        ) : null}
        {fuso ? (
          <p className="mt-4 border-t border-border pt-3 text-[11px] leading-4 text-text-subtle">
            {t("Times in the time zone")} <span className="font-mono">{fuso.replace("_", " ")}</span>.
          </p>
        ) : null}
      </aside>

      {/* CORPO — o mês. 420–480px é a faixa medida no cal.com; aqui ela é
          `min-width` e não largura fixa, porque no celular a coluna ocupa tudo. */}
      {/*
        ⚠️ SEM rolagem própria — o corpo cresce e quem rola é o Sheet.

        Em 2026-09-15 o Confirmar ficou fora da caixa (1280×800: começava em
        840px) porque o painel tinha a altura do Sheet e o Sheet não rolava; o
        remendo foi dar `lg:overflow-y-auto` a este corpo. Não bastou: a altura
        que sobrava para o painel era o que o formulário acima deixava, e em
        janela baixa (1280×500, 1024×560), pela conta das alturas do formulário,
        isso é quase nada — o corpo rolava dentro de uma fresta. Agora o Sheet
        rola (`_client.tsx`), e um segundo rolador aqui dentro só prenderia a
        roda do mouse no de dentro.
      */}
      <div
        data-testid="corpo-da-marcacao"
        className="flex min-w-0 flex-1 flex-col p-4 lg:min-w-[420px]"
      >
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm font-semibold first-letter:uppercase">
            {format(mes, t("MMMM yyyy"), { locale: localeDaData })}
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Previous month")}
              data-testid="mes-anterior"
              onClick={() => irParaOMes(-1)}
            >
              <CaretLeft size={16} weight="bold" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Next month")}
              data-testid="mes-seguinte"
              onClick={() => irParaOMes(32)}
            >
              <CaretRight size={16} weight="bold" aria-hidden />
            </Button>
          </div>
        </div>

        {motivoDoBloqueio === "sem-jornada" && (
          <div
            data-testid="sem-jornada-publicada"
            className="mb-3 rounded-sm border border-warning/40 bg-warning-bg p-3"
          >
            <AvisoDeJornadaNaoPublicada quemLeEhODono={responsavel.nome === "You"} />
            {/*
              O AVISO VIRA PORTA.

              Ele dizia "Configure a sua disponibilidade" e não levava a lugar
              nenhum — e a tela EXISTE: é a aba "Atendimento" de Equipe, atrás de
              um botão só de ícone que nada nomeia como "meus horários". O dono do
              produto procurou e não achou; concluiu que a tela não existia, e o
              comentário do registro de navegação dizia o mesmo, por estar vencido.

              Instrução sem caminho é acusação: ela diz ao usuário que ele deixou
              de fazer algo e não mostra onde fazer.
            */}
            <Link
              href="/app/team?aba=atendimento"
              data-testid="ir-configurar-horarios"
              className="mt-2 inline-block text-xs font-medium text-accent underline underline-offset-2 hover:text-accent-strong"
            >
              {t("Set up my support hours")}
            </Link>
          </div>
        )}

        {/*
          Os outros dois motivos ganham testid PRÓPRIO, e isso não é capricho: a
          spec do kit visual assere `sem-jornada-publicada` VISÍVEL na seção
          "não configurado" e `toHaveCount(0)` na seção normal. Reusar o mesmo
          testid aqui deixaria a segunda asserção vermelha no dia em que o mês
          visível da vitrine não tivesse dia livre.
        */}
        {motivoDoBloqueio === "erro" && (
          <div
            data-testid="motivo-do-bloqueio"
            data-motivo="erro"
            className="mb-3 rounded-sm border border-warning/40 bg-warning-bg p-3"
          >
            <p className="text-sm font-semibold text-text">{t("Couldn't load the hours")}</p>
            <p className="mt-1 text-xs leading-4 text-text-muted">
              {t("The days stay locked until I can load them — that's safer than offering a time slot that might not exist. On a new installation, this is usually the support schedule that hasn't been published yet.")}
            </p>
            <Link
              href="/app/team?aba=atendimento"
              data-testid="ir-configurar-horarios"
              className="mt-2 inline-block text-xs font-medium text-accent underline underline-offset-2 hover:text-accent-strong"
            >
              {t("Set up my support hours")}
            </Link>
          </div>
        )}

        {motivoDoBloqueio === "sem-vaga" && (
          <div
            data-testid="motivo-do-bloqueio"
            data-motivo="sem-vaga"
            className="mb-3 rounded-sm border border-border bg-surface-elevated p-3"
          >
            <p className="text-sm font-semibold text-text">
              {t("No free time slots in")} {format(mes, "MMMM", { locale: localeDaData })}
            </p>
            <p className="mt-1 text-xs leading-4 text-text-muted">
              {t("There's no published free time slot this month.")}
            </p>
          </div>
        )}

        {googleCoberturaParcial && <p role="status" className="mb-2 text-xs text-warning">{t("Google's availability hasn't been checked for this period yet.")}</p>}
        {fusoSuposto && (
          <p data-testid="fuso-suposto" className="mb-2 text-[11px] leading-4 text-text-subtle">
            {t("We're assuming the time zone")} <span className="font-mono">{(fuso ?? "").replace("_", " ")}</span> {t("— no one has chosen one yet. The agent offers times using it.")}
          </p>
        )}

        {fontesDefasadas && fontesDefasadas.length > 0 && (
          <p data-testid="fontes-defasadas" className="mb-2 text-[11px] leading-4 text-warning">
            {fontesDefasadas.length === 1
              ? `The connected calendar ${fontesDefasadas[0]?.nome ?? ""} hasn't updated since ${fontesDefasadas[0]?.desde ?? "algum tempo"}. Its hours stay blocked as a precaution.`
              : `${fontesDefasadas.length} connected calendars aren't updating. Their hours stay blocked as a precaution.`}
          </p>
        )}

        <div className="grid grid-cols-7 gap-1 text-center">
          {semanas[0]?.map((d) => (
            <span key={`c-${d.toISOString()}`} className="pb-1 text-[10px] font-semibold uppercase text-text-subtle">
              {format(d, "EEEEEE", { locale: localeDaData }).replace(".", "")}
            </span>
          ))}
          {semanas.flat().map((d) => {
            const chave = format(d, "yyyy-MM-dd");
            const livres = horariosPorDia[chave] ?? [];
            const disponivel = temHorario(d);
            const clicavel = diaClicavel(d);
            const soEncaixe = clicavel && !disponivel;
            const escolhido = dia !== null && isSameDay(d, dia);
            return (
              <button
                key={chave}
                type="button"
                data-testid={`dia-${chave}`}
                data-disponivel={disponivel}
                data-encaixe={soEncaixe || undefined}
                disabled={!clicavel}
                aria-label={
                  disponivel
                    ? `${format(d, t("MMMM d"), { locale: localeDaData })} — ${livres.length} ${t("time slots")}`
                    : soEncaixe
                      ? `${format(d, t("MMMM d"), { locale: localeDaData })} — ${t("no published time slots on this day")}`
                      : `${format(d, t("MMMM d"), { locale: localeDaData })} — ${razaoDoDia(isSameMonth(d, mes))}`
                }
                title={clicavel ? undefined : razaoDoDia(isSameMonth(d, mes))}
                onClick={() => { setDia(d); setHorario(null); }}
                className={cn(
                  "flex h-9 items-center justify-center rounded-sm text-sm tabular-nums transition-colors duration-fast ease-out",
                  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
                  !isSameMonth(d, mes) && "text-text-subtle",
                  disponivel && !escolhido && "bg-accent-soft text-text hover:bg-accent hover:text-accent-foreground",
                  soEncaixe && !escolhido && "text-text hover:bg-accent-soft",
                  escolhido && "bg-accent font-semibold text-accent-foreground",
                  !clicavel && "cursor-default text-text-subtle",
                  isSameDay(d, agora) && !escolhido && "ring-1 ring-inset ring-border-strong",
                )}
              >
                {format(d, "d")}
              </button>
            );
          })}
        </div>

        {tempo === "confirmando" && horario && (
          <div ref={confirmacaoRef} className="mt-4 border-t border-border pt-4" data-testid="confirmacao">
            <p className="text-sm">
              <span className="text-text-muted">{t("Confirm")} </span>
              <span className="font-semibold">
                {format(parede(horario.instante), t("EEEE, MMMM d, HH:mm"), { locale: localeDaData })}
              </span>
            </p>

            {recusa?.instante === horario.instante && (
              <div
                data-testid="recusa-da-marcacao"
                role="alert"
                className="mt-3 flex gap-2 rounded-sm border border-warning/40 bg-warning-bg p-2.5 lg:w-0 lg:min-w-full"
              >
                <Warning size={16} weight="fill" className="mt-0.5 shrink-0 text-warning" aria-hidden />
                <p className="text-xs leading-4 text-text">{recusa.mensagem}</p>
              </div>
            )}

            {quemSeraAtendido && !quemSeraAtendido.aceitaMensagem && (
              // abaixo.
              <div
                data-testid="aviso-sem-lembrete"
                role="status"
                className="mt-3 flex gap-2 rounded-sm border border-warning/40 bg-warning-bg p-2.5"
              >
                <Warning size={16} weight="fill" className="mt-0.5 shrink-0 text-warning" aria-hidden />
                <p className="text-xs leading-4 text-text">
                  <span className="font-semibold">{quemSeraAtendido.nome} {t("asked not to receive messages.")}</span>{" "}
                  {t("The reminder won't be sent — arrange by phone.")}
                </p>
              </div>
            )}
            <div className="mt-3 flex items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setHorario(null)}>
                {t("Back")}
              </Button>
              <Button
                size="sm"
                data-testid="confirmar-marcacao"
                disabled={!duracaoOk}
                onClick={async () => {
                  // ⚠️ ERA `setMarcado(horario); onConfirmar?.(...)` — nesta ordem
                  try {
                    await onConfirmar?.(horario.instante, duracaoDigitada);
                    setRecusa(null);
                    setDuracaoConfirmada(duracaoDigitada);
                    setMarcado(horario);
                  } catch (err) {
                    // (4xx).
                    setRecusa({
                      instante: horario.instante,
                      mensagem:
                        err instanceof ApiError && err.status >= 400 && err.status < 500
                          ? err.message
                          : t("The appointment wasn't booked. Try again."),
                    });
                  }
                }}
              >
                {t("Confirm")}
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* HORÁRIOS — a coluna que não estava lá. */}
      <div
        data-testid="coluna-de-horarios"
        data-aberta={tempo !== "escolhendo-dia"}
        className="agenda-coluna-horarios lg:shrink-0"
      >
        {/* `w-full` empilhado, largura fixa só quando é coluna de verdade. A
            largura fixa em qualquer breakpoint era o que impedia o painel de
            caber: o conteúdo segurava 240px mesmo quando o pai não os tinha. */}
        <div className="flex h-full w-full flex-col p-3 lg:w-[280px]">
          <p className="mb-2 shrink-0 text-xs font-semibold text-text-muted first-letter:uppercase">
            {dia ? format(dia, t("EEEE, MMM d"), { locale: localeDaData }) : ""}
          </p>
          {doDia.length === 0 && blocoDoEncaixe}
          {/*
            `data-testid` para a lista poder ser MEDIDA, e não só vista. O
            `overflow-y-auto` aqui sempre esteve certo e era INERTE: um
            `overflow-y-auto` cujo pai tem altura `auto` não rola, porque o filho
            cresce e `scrollHeight === clientHeight`.

            ## Por que o teto mora AQUI, e não mais na cadeia de alturas

            Este comentário dizia "quem fecha a cadeia é o `_client.tsx`, que dá
            teto ao Sheet". Era verdade e virou o defeito seguinte: para a janela
            parar de CORTAR os botões em tela baixa, o teto do Sheet foi removido
            — e a lista, sem pai com altura, voltou a crescer sem fim. Medido numa
            instalação real em 2026-09-12: um tipo de 45 minutos rendeu treze
            horários e uma janela que não cabia na tela. Trocamos "corta" por
            "estica", que é o mesmo erro pelo avesso.

            `lg:max-h` resolve sem cadeia: `max-height` + `overflow-y-auto` rola
            por conta própria, sem depender de o pai ter altura definida — que é
            a condição frágil que já falhou nos dois sentidos. Abaixo de `lg` não
            há teto de propósito: ali quem rola é o diálogo inteiro, e dois
            roladores aninhados no celular prendem o dedo no de dentro.

            O teto tem DUAS partes, e cada uma cobre o que a outra não cobre:

            - `42vh` para a janela BAIXA — em 1366×768 sobram ~520px reais, e um
              teto em pixel escolhido num monitor grande volta a cortar
              exatamente onde o defeito original aparecia;
            - `380px` para a janela ALTA — sem ele, numa tela de 1440px de altura
              a lista teria 600px de teto, o que não é teto nenhum: a janela
              volta a ficar maior que o calendário ao lado, que é o que se está
              tentando evitar.

            ⚠️ A primeira tentativa foi `60vh` sozinho, e ela FALHOU na prova de
            tela: a barra de rolagem apareceu — o mecanismo estava certo —, mas
            numa janela de ~950px isso ainda dava 570px de lista, e o relato foi
            "scroll de horas ainda gigante". Rolar não era o objetivo; caber era.
            Fica escrito porque o erro não foi o mecanismo, foi o NÚMERO — e é o
            tipo de coisa que nenhum gate mede e só a tela mostra.
          */}
          <div
            data-testid="lista-de-horarios"
            className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-1 lg:max-h-[min(42vh,380px)]"
          >
            {doDia.map((h) => (
              <button
                key={h.instante}
                type="button"
                data-testid={`horario-${h.rotulo}`}
                onClick={() => setHorario(h)}
                className={cn(
                  "h-11 shrink-0 rounded-sm border text-sm tabular-nums transition-colors duration-fast ease-out",
                  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
                  horario?.instante === h.instante
                    ? "border-accent bg-accent font-semibold text-accent-foreground"
                    : "border-border bg-surface text-text hover:border-accent hover:bg-accent-soft",
                )}
              >
                {h.rotulo}
              </button>
            ))}
          </div>

          {doDia.length > 0 && blocoDoEncaixe}
        </div>
      </div>
    </div>
  );
}
