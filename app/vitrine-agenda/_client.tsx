"use client";

import { useDateLocale } from "@/hooks/i18n/useLocaleDeData";


import { format } from "date-fns";
import * as React from "react";

import { CalendarLoadingView, CalendarError } from "@/components/calendar/estados";
import { ANCHOR, APPOINTMENTS, SLOTS_PER_DAY, PEOPLE } from "@/components/calendar/dados-de-mentira";
import { PeopleFilter } from "@/components/calendar/FiltroDePessoas";
import { CalendarGrid } from "@/components/calendar/GradeDaAgenda";
import { CalendarHistory } from "@/components/calendar/HistoricoDaAgenda";
import { BookingPanel } from "@/components/calendar/PainelDeMarcacao";
import { trackColor, TRACKS } from "@/components/calendar/paleta";
import type { CalendarView } from "@/components/calendar/tipos";
import { EmptyCalendar } from "@/components/empty";
import { Button } from "@/components/ui/button";
import { CalendarPlus, CaretLeft, CaretRight } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { useTheme } from "@/lib/theme";

const VISOES: Array<{ id: CalendarView; rotulo: string }> = [
  { id: "dia", rotulo: "Day" },
  { id: "semana", rotulo: "Week" },
  { id: "mes", rotulo: "Month" },
];

function Secao({
  titulo,
  descricao,
  children,
  id,
}: {
  titulo: string;
  descricao: string;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <section id={id} data-testid={`secao-${id}`} className="space-y-3">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{titulo}</h2>
        <p className="mt-0.5 max-w-2xl text-sm text-text-muted">{descricao}</p>
      </div>
      {children}
    </section>
  );
}

export function CalendarShowcase() {
  const localeDaData = useDateLocale();
  const [visao, setVisao] = React.useState<CalendarView>("semana");
  const [isolada, setIsolada] = React.useState<string | null>(null);
  const { theme, setTheme } = useTheme();

  const visiveis = React.useMemo(
    () => (isolada === null ? APPOINTMENTS : APPOINTMENTS.filter((c) => c.responsavelId === isolada)),
    [isolada],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-10 p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">Calendar visual kit</h1>
          <p className="text-sm text-muted-foreground">
            Pure components, fed with fake data. No database, no route — the design decided before there was anything to show.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* O alternador existe para a prova: a spec troca o tema e remede as
              cores, porque uma paleta só está certa quando está certa nos dois. */}
          <Button
            variant="outline"
            size="sm"
            data-testid="alternar-tema"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            Tema: {theme === "dark" ? "escuro" : "claro"}
          </Button>
        </div>
      </header>

      <Secao
        id="paleta"
        titulo="As oito trilhas de cor"
        descricao="Eight spread-out, nameable hues, derived by calculation: every pair passes contrast (at least 3:1) and none comes close to the brand green. The closest pair is 0.119 apart in light mode and 0.116 in dark — the reference palette for color blindness gets 0.156 with seven colors. Color never comes alone: the initial always goes with it."
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TRACKS.map(({ trilha, nome }) => (
            <div
              key={trilha}
              data-testid={`amostra-trilha-${trilha}`}
              className="flex items-center gap-2 rounded-md border border-border bg-surface p-2"
            >
              <span
                data-testid={`swatch-${trilha}`}
                className="h-8 w-8 shrink-0 rounded-sm"
                style={{ backgroundColor: trackColor(trilha) }}
                aria-hidden
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold">{nome}</p>
                <p className="font-mono text-[10px] text-text-subtle">trilha {trilha}</p>
              </div>
            </div>
          ))}
        </div>
      </Secao>

      <Secao
        id="grade"
        titulo="A grade"
        descricao="Day, week and month. The now line, the blocks with a stripe in the color of who's handling them, and busy time from Google — hatched, faded and with no actions."
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="Previous period">
                <CaretLeft size={16} weight="bold" aria-hidden />
              </Button>
              <Button variant="ghost" size="icon" aria-label="Next period">
                <CaretRight size={16} weight="bold" aria-hidden />
              </Button>
            </div>
            <span data-testid="periodo" className="text-sm font-semibold first-letter:uppercase">
              {format(ANCHOR, "MMMM yyyy", { locale: localeDaData })}
            </span>
          </div>

          {/* `flex-wrap` porque no celular o filtro de pessoas e o alternador de
              visão somam 433px numa tela de 390 — medido. Sem a quebra, o
              alternador saía pela direita, e o `overflow-x: hidden` do
              `globals.css` cortava em silêncio: sem barra de rolagem, sem aviso,
              sem como trocar de visão. */}
          <div className="flex flex-wrap items-center gap-3">
            <PeopleFilter pessoas={PEOPLE} isolada={isolada} onIsolar={setIsolada} />
            <div
              data-testid="alternador-de-visao"
              className="flex items-center gap-0.5 rounded-md border border-border bg-surface p-0.5"
            >
              {VISOES.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  data-testid={`visao-${v.id}`}
                  aria-pressed={visao === v.id}
                  onClick={() => setVisao(v.id)}
                  className={cn(
                    "rounded-sm px-2.5 py-1 text-xs transition-colors duration-fast ease-out",
                    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
                    visao === v.id
                      ? "bg-accent font-semibold text-accent-foreground"
                      : "text-text-muted hover:bg-surface-elevated hover:text-text",
                  )}
                >
                  {v.rotulo}
                </button>
              ))}
            </div>
            <Button size="sm">
              <CalendarPlus size={16} weight="bold" aria-hidden />
              <span>New appointment</span>
            </Button>
          </div>
        </div>

        <CalendarGrid
          visao={visao}
          ancora={ANCHOR}
          agora={ANCHOR}
          // VITRINE DE DEMONSTRAÇÃO: não há organização por trás destes dados
          // de mentira, então não há fuso de organização a respeitar.
          fuso={Intl.DateTimeFormat().resolvedOptions().timeZone}
          pessoas={PEOPLE}
          agendamentos={visiveis}
          className="h-[560px]"
        />
      </Secao>

      <Secao
        id="marcacao"
        titulo="The booking panel"
        descricao="Three steps: choose the day, choose the time, confirm. The time column isn't there at first — it slides in from the right when the day is chosen, and the panel grows with it."
      >
        <BookingPanel
          ancora={ANCHOR}
          agora={ANCHOR}
          responsavel={PEOPLE[0]!}
          horariosPorDia={SLOTS_PER_DAY}
          quemSeraAtendido={{ nome: "Marina Alves", aceitaMensagem: true }}
        />
      </Secao>

      <Secao
        id="sem-lembrete"
        titulo="When the person asked not to receive messages"
        descricao="Booking is still allowed — opt-out is a wish about the channel, not about the service. What changes is the reminder, and the screen says so BEFORE confirming: the product not sending is a decision, the product not warning that it wouldn't send is a bug."
      >
        <BookingPanel
          ancora={ANCHOR}
          agora={ANCHOR}
          responsavel={PEOPLE[2]!}
          horariosPorDia={SLOTS_PER_DAY}
          quemSeraAtendido={{ nome: "Pedro Lima", aceitaMensagem: false }}
        />
      </Secao>

      <Secao
        id="historico"
        titulo="The history"
        descricao="A list, not a grid: the grid answers “how is my day going”, the list answers “what happened with this person”. Four sections in the order the person handling it needs them, and actions only where they make sense — rescheduling what already happened would be a false offer."
      >
        <CalendarHistory
          agendamentos={APPOINTMENTS}
          pessoas={PEOPLE}
          agora={ANCHOR}
          fuso={Intl.DateTimeFormat().resolvedOptions().timeZone}
          className="h-[420px]"
        />
      </Secao>

      <Secao
        id="nao-configurado"
        titulo="When nobody published hours — and what the route tells besides the slots"
        descricao="“I didn't publish my hours” and “I have no openings” would arrive as the same empty list if the API didn't separate them. The route separates them, and the screen uses it: here are the three warnings it returns besides the hours — schedule not published, time zone assumed because nobody chose one, and a connected calendar that stopped updating."
      >
        <BookingPanel
          ancora={ANCHOR}
          agora={ANCHOR}
          responsavel={PEOPLE[3]!}
          horariosPorDia={{}}
          publicouHorarios={false}
          fusoSuposto
          fontesDefasadas={[{ nome: "Google · ana@clinic.com", desde: "yesterday at 6pm" }]}
        />
      </Secao>

      <Secao
        id="estados"
        titulo="The states"
        descricao="Empty, loading and error — the three that show up before any data exists, and that decide the first impression of someone who just installed it."
      >
        <div className="rounded-lg border border-border bg-surface">
          <EmptyCalendar primary={{ label: "Create an appointment type", onClick: () => {} }} />
        </div>
        <div className="flex h-[280px]">
          <CalendarLoadingView />
        </div>
        <div className="flex h-[200px]">
          <CalendarError
            motivo="Ana Prado's Google calendar disconnected — Google refused the stored credential. Reconnecting fixes it; until then, her appointments from outside don't show up."
            onTentarDeNovo={() => {}}
          />
        </div>
      </Secao>
    </div>
  );
}
