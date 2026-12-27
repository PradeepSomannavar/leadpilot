"use client";

import { useDateLocale } from "@/hooks/i18n/useLocaleDeData";

import { useT } from "@/hooks/i18n/useT";

import { differenceInMinutes, format } from "date-fns";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { useAvailableSlots } from "@/hooks/calendar/useAvailableSlots";
import { useAvailableSlotsByPerson } from "@/hooks/calendar/useAvailableSlotsByPerson";
import { useRescheduleAppointment } from "@/hooks/calendar/useRescheduleAppointment";
import type { ScheduleClosure } from "@/lib/calendar/fechamentos-na-grade";
import type { ScheduleLockReason } from "@/lib/calendar/grade-interativa";
import { cn } from "@/lib/utils";

import { CalendarGrid, GRID_WINDOW } from "./CalendarGrade";
import { BoardByProfessional } from "./BoardByProfessional";
import type { Appointment, Person, CalendarView } from "./types";
import { wallDate, localDayISO } from "@/lib/calendar/time-zone";

export function InteractiveCalendar({
  visao,
  ancora,
  agora,
  fuso,
  pessoas,
  agendamentos,
  fechamentos,
  recorte,
  tipos,
  tipo,
  onEscolherTipo,
  onMarcarEm,
  onAbrirAgendamento,
  donoId,
  onMarcarComProfissional,
  className,
}: {
  visao: CalendarView;
  ancora: Date;
  agora: Date;
  fuso: string;
  pessoas: Person[];
  agendamentos: Appointment[];
  fechamentos?: ScheduleClosure[];
  recorte: { de: string; ate: string };
  tipo: { id: string; duracaoMin: number } | null;
  tipos: Array<{ id: string; nome: string; duracaoMin: number }>;
  onEscolherTipo: (id: string) => void;
  onMarcarEm?: (instante: string) => void;
  onAbrirAgendamento?: (id: string) => void;
  donoId?: string | null;
  onMarcarComProfissional?: (instante: string, pessoaId: string) => void;
  className?: string;
}) {
  const localeDaData = useDateLocale();
  const t = useT();
  const ehQuadro = visao === "quadro";
  const linhasDoQuadro = React.useMemo(
    () => (donoId ? pessoas.filter((p) => p.id === donoId) : pessoas),
    [pessoas, donoId],
  );
  const livresDoQuadro = useAvailableSlotsByPerson(
    ehQuadro && tipo ? tipo.id : null,
    ehQuadro ? linhasDoQuadro.map((p) => p.id) : [],
    recorte,
  );
  const { data: horarios, isError: horariosFalharam } = useAvailableSlots(
    tipo && !ehQuadro
      ? {
          event_type_id: tipo.id,
          owner_user_id: donoId ?? undefined,
          de: recorte.de,
          ate: recorte.ate,
        }
      : null,
  );

  const horariosPorDia = React.useMemo(() => {
    const mapa: Record<string, Array<{ instante: string; rotulo: string }>> = {};
    for (const s of horarios?.slots ?? []) {
      const d = new Date(s.inicio);
      (mapa[localDayISO(d, fuso)] ??= []).push({
        instante: s.inicio,
        rotulo: format(wallDate(d, fuso), "HH:mm"),
      });
    }
    return mapa;
  }, [horarios, fuso]);

  const estadosDoQuadro = Object.values(livresDoQuadro);
  const motivo: ScheduleLockReason | null = ehQuadro
    ? !tipo || estadosDoQuadro.length === 0
      ? null
      : estadosDoQuadro.some((e) => e.falhou)
        ? "erro"
        : estadosDoQuadro.every((e) => e.slots !== null && !e.publicou)
          ? "sem-jornada"
          : estadosDoQuadro.every((e) => e.slots !== null && e.slots.length === 0)
            ? "sem-vaga"
            : null
    : horariosFalharam
    ? "erro"
    : horarios && !horarios.publicou_horarios
      ? "sem-jornada"
      : horarios && horarios.slots.length === 0
        ? "sem-vaga"
        : null;

  const remarcar = useRescheduleAppointment();
  const [pendente, setPendente] = React.useState<{ id: string; instante: string } | null>(null);
  const [recusa, setRecusa] = React.useState<string | null>(null);
  const [otimista, setOtimista] = React.useState<{
    id: string;
    comeca: string;
    termina: string;
    antes: { comeca: string; termina: string };
  } | null>(null);

  React.useEffect(() => {
    if (!otimista) return;
    const real = agendamentos.find((a) => a.id === otimista.id);
    if (real && new Date(real.comeca).getTime() === new Date(otimista.comeca).getTime()) {
      setOtimista(null);
    }
  }, [agendamentos, otimista]);

  const desenhados = React.useMemo(
    () =>
      otimista
        ? agendamentos.map((a) =>
            a.id === otimista.id ? { ...a, comeca: otimista.comeca, termina: otimista.termina } : a,
          )
        : agendamentos,
    [agendamentos, otimista],
  );

  const confirmar = React.useCallback(() => {
    if (!pendente) return;
    const alvo = agendamentos.find((a) => a.id === pendente.id);
    if (!alvo) return;
    const duracao = Math.max(differenceInMinutes(new Date(alvo.termina), new Date(alvo.comeca)), 15);
    const comeca = new Date(pendente.instante);
    const antes = { comeca: alvo.comeca, termina: alvo.termina };
    setOtimista({
      id: alvo.id,
      comeca: comeca.toISOString(),
      termina: new Date(comeca.getTime() + duracao * 60_000).toISOString(),
      antes,
    });
    setPendente(null);
    void remarcar.mutateAsync({ id: alvo.id, starts_at: pendente.instante }).catch(() => {
      setOtimista(null);
      setRecusa(
        t("The reschedule wasn't accepted — the appointment reverted to {data}.").replace(
          "{data}",
          format(wallDate(new Date(antes.comeca), fuso), t("EEEE, MMMM d, HH:mm"), {
            locale: localeDaData,
          }),
        ),
      );
    });
  }, [agendamentos, pendente, remarcar, localeDaData, t, fuso]);

  const nomeDoPendente = pendente
    ? (agendamentos.find((a) => a.id === pendente.id)?.titulo ?? t("the appointment"))
    : "";

  return (
    <div className={cn("flex min-h-0 flex-col gap-2", className)}>
      {horarios?.google_cobertura_parcial && <p role="status" className="text-xs text-warning">{t("Google's availability hasn't been checked for this period yet.")}</p>}
      {tipos.length > 1 && (
        <div
          data-testid="tipo-da-grade"
          className="flex flex-wrap items-center gap-1.5 text-xs text-text-muted"
        >
          <span className="shrink-0">{t("Free time slots for")}</span>
          {tipos.map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`tipo-da-grade-${t.id}`}
              aria-pressed={t.id === tipo?.id}
              onClick={() => onEscolherTipo(t.id)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 transition-colors duration-fast",
                t.id === tipo?.id
                  ? "border-transparent bg-accent text-accent-foreground"
                  : "border-border hover:border-border-strong hover:text-text",
              )}
            >
              {t.nome}
            </button>
          ))}
        </div>
      )}

      {/*
        O MOTIVO EM TEXTO, e não só no `title` de cada bloco.

        Atributo de hover não existe para quem usa toque — que é o dono de
        clínica com o celular na mão e o paciente na frente. É a mesma razão
        pela qual `PainelDeMarcacao` mostra o bloco de motivo acima do
        calendário em vez de confiar no `title` dos dias.
      */}
      {motivo && (
        <div
          data-testid="motivo-da-grade"
          data-motivo={motivo}
          role="status"
          className="rounded-sm border border-border bg-surface-elevated px-3 py-2 text-xs leading-4 text-text-muted"
        >
          {motivo === "sem-jornada" ? (
            <>
              <span className="font-semibold text-text">
                {/* Sem "Você": esta grade é a de quem a agenda mostra, que não é
                    necessariamente quem está logado (o atendente abre a agenda
                    da dona). Quem é, o cabeçalho acima já nomeia. */}
                {t("The support schedule hasn't been published yet.")}
              </span>{" "}
              {t("Without them, no one can book by clicking the grid — not you, not the agent.")}
            </>
          ) : motivo === "erro" ? (
            <>
              <span className="font-semibold text-text">{t("I couldn't load the time slots.")}</span> {t("The blocks stay locked until I can load them — it's safer than offering a time slot that might not exist.")}
            </>
          ) : (
            <>
              <span className="font-semibold text-text">{t("No available time slots in this period.")}</span> {t("Empty blocks stay here, and whatever is published becomes clickable.")}
            </>
          )}
        </div>
      )}

      {/* A CONFIRMAÇÃO, antes de consumar. Remarcar avisa o cliente do outro
          lado — a regra do tempo da doutrina do Sistema Vivo pede que a ação
          que sai para fora aconteça no tempo do humano, não no do gesto. */}
      {pendente && (
        <div
          data-testid="confirmar-remarcacao"
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-accent/50 bg-accent-soft px-3 py-2"
        >
          <p className="text-xs leading-4 text-text">
            {t("Reschedule")} <span className="font-semibold">{nomeDoPendente}</span> {t("to")}{" "}
            <span className="font-semibold">
              {format(wallDate(new Date(pendente.instante), fuso), t("EEEE, MMMM d, HH:mm"), {
                locale: localeDaData,
              })}
            </span>
            {t("? The person who was helped gets notified of the change.")}
          </p>
          <div className="flex shrink-0 gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPendente(null)}>
              {t("Cancel")}
            </Button>
            <Button size="sm" data-testid="confirmar-remarcacao-botao" onClick={confirmar}>
              {t("Reschedule")}
            </Button>
          </div>
        </div>
      )}

      {recusa && (
        <div
          data-testid="remarcacao-recusada"
          role="status"
          className="flex items-center justify-between gap-2 rounded-sm border border-warning/40 bg-warning-bg px-3 py-2"
        >
          <p className="text-xs leading-4 text-text">{recusa}</p>
          <button
            type="button"
            onClick={() => setRecusa(null)}
            className="shrink-0 text-xs font-medium text-text-muted underline underline-offset-2 hover:text-text"
          >
            {t("Got it")}
          </button>
        </div>
      )}

      {ehQuadro ? (
        <BoardByProfessional
          dia={ancora}
          fuso={fuso}
          pessoas={linhasDoQuadro}
          agendamentos={agendamentos}
          fechamentos={fechamentos}
          livres={Object.fromEntries(
            linhasDoQuadro.map((p) => [
              p.id,
              livresDoQuadro[p.id]?.slots?.map((s) => ({
                instante: s.inicio,
                rotulo: format(wallDate(new Date(s.inicio), fuso), "HH:mm"),
              })),
            ]),
          )}
          primeiraHora={GRID_WINDOW.primeira}
          ultimaHora={GRID_WINDOW.ultima}
          onMarcarEm={tipo ? onMarcarComProfissional : undefined}
          onAbrirAgendamento={onAbrirAgendamento}
        />
      ) : (
      <CalendarGrid
        visao={visao}
        ancora={ancora}
        agora={agora}
        fuso={fuso}
        pessoas={pessoas}
        agendamentos={desenhados}
        fechamentos={fechamentos}
        onAbrirAgendamento={onAbrirAgendamento}
        className="min-h-0 flex-1"
        interacao={
          tipo && onMarcarEm
            ? {
                horariosPorDia,
                motivo,
                duracaoMin: tipo.duracaoMin,
                onMarcarEm,
                onArrastarPara: ({ instante, razao, id }) => {
                  if (!instante) {
                    // na disponibilidade publicada.
                    setPendente(null);
                    setRecusa(t("Can't reschedule to that time — {motivo}.").replace("{motivo}", t(razao)));
                    return;
                  }
                  setRecusa(null);
                  setPendente({ id, instante });
                },
              }
            : undefined
        }
      />
      )}
    </div>
  );
}
