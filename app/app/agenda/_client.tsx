"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { EntradaDaAgenda } from "@/components/agenda/EntradaDaAgenda";
import { EnderecoDaMarcacao } from "@/components/agenda/EnderecoDaMarcacao";
import { VinculoDaMarcacao } from "@/components/agenda/VinculoDaMarcacao";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import { useT } from "@/hooks/i18n/useT";

import { addDays, format, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import * as React from "react";

import { AvisoDaConexaoGoogle } from "./_components/AvisoDaConexaoGoogle";
import { CamadaDatasDosNegocios } from "./_components/CamadaDatasDosNegocios";
import { CartaoDaConexaoGoogle } from "./_components/CartaoDaConexaoGoogle";

import { AgendaInterativa } from "@/components/agenda/AgendaInterativa";
import { PainelDoDia } from "@/components/agenda/PainelDoDia";
import { ReservasColetivas } from "@/components/agenda/ReservasColetivas";
import { FiltroDePessoas } from "@/components/agenda/FiltroDePessoas";
import { HistoricoDaAgenda } from "@/components/agenda/HistoricoDaAgenda";
import type { Agendamento, HorarioLivre, VisaoDaAgenda } from "@/components/agenda/tipos";
import { EmptyAgenda } from "@/components/empty";
import { rotuloDoLocal } from "@/lib/agenda/locais";
import {
  MAXIMO_DE_CONVIDADOS_DA_EQUIPE,
  equipeParaSalvar,
  estaNaAgendaDe,
} from "@/lib/agenda/convidados-da-equipe";
import { duracaoEscolhidaValida } from "@/lib/agenda/duracao-escolhida";
import { ancoraAoFecharPainel } from "@/lib/agenda/ancora-depois-de-marcar";
import { ancoraLocalDoDia } from "@/lib/agenda/semana-semente";
import { dataDeParede, diaLocalISO, partesNoFuso } from "@/lib/agenda/fuso";
import { janelaDoMesVisivel } from "@/lib/agenda/janela-do-mes-visivel";
import type { EscolhaDaCamada } from "@/lib/agenda/preferencia-da-camada";
import { definirCamadaDatasDosNegocios } from "@/app/actions/settings/definirCamadaDatasDosNegocios";
import { quadroDisponivel } from "@/lib/agenda/quadro-por-profissional";
import { diasDoRecorte, recorteDaGrade as recorteDaGradeDe } from "@/lib/agenda/recorte-da-grade";
import { resolverResponsavelDoPainel } from "@/lib/agenda/responsavel-do-painel";
import { useVinculoDaMarcacao } from "@/lib/agenda/vinculo-da-marcacao";
import { Button } from "@/components/ui/button";
import { PainelDeMarcacao } from "@/components/agenda/PainelDeMarcacao";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAgendamentos } from "@/hooks/agenda/useAgendamentos";
import { useFechamentosDaGrade } from "@/hooks/agenda/useFechamentosDaGrade";
import { useHorariosLivres } from "@/hooks/agenda/useHorariosLivres";
import { useMarcarAgendamento } from "@/hooks/agenda/useMarcarAgendamento";
import {
  useCancelarAgendamento,
  useRegistrarDesfecho,
  useRemarcarAgendamento,
} from "@/hooks/agenda/useRemarcarAgendamento";
import { usePessoasDaAgenda } from "@/hooks/agenda/usePessoasDaAgenda";
import { CalendarPlus, CaretLeft, CaretRight } from "@/lib/ui/icons";
import type { FunilComDatas } from "@/lib/agenda/datas-dos-negocios";
import { cn } from "@/lib/utils";

const VIEWS: Array<{ id: VisaoDaAgenda; rotulo: string }> = [
  { id: "dia", rotulo: "Day" },
  { id: "semana", rotulo: "Week" },
  { id: "mes", rotulo: "Month" },
  // One row per staff member, with the day laid out horizontally (#4186).
  // This is another view of the same calendar, not a separate screen.
  { id: "quadro", rotulo: "Board" },
];

/** The calendar screen. */
export function AgendaClient({
  tituloDaAgenda,
  fusoDaAgenda: calendarTimeZone,
  fusoDeApresentacao: displayTimeZone,
  hojeNaOrganizacao: todayInOrganization,
  usuarioId: userId,
  googleConfigurado: googleConfigured,
  contaConectada: connectedAccount,
  enderecoDeRetorno: redirectUri,
  faltaNoGoogle: missingGoogleSettings,
  linkDeConfiguracaoDoGoogle: googleSettingsLink,
  tiposIniciais: initialEventTypes,
  agendamentosIniciais: initialAppointments,
  podeMarcar: canBook,
  funisComDatas: pipelinesWithDates,
  escolhaDaCamada: layerSelection,
}: {
  tituloDaAgenda?: string | null;
  /**
   * The organization's resolved time zone (`fusoUtilizavel(activeOrg.timezone)`,
   * calculated in `page.tsx`). It governs the grid.
   */
  fusoDaAgenda: string;
  fusoDeApresentacao: string | null;
  /**
   * Today's date in the organization's time zone, resolved on the server
   * (`yyyy-MM-dd`). It is the same date used to seed the appointments.
   */
  hojeNaOrganizacao: string;
  /** ID of the logged-in user, the only source for the "You" label. */
  usuarioId: string;
  googleConfigurado: boolean;
  contaConectada?: string | null;
  enderecoDeRetorno?: string;
  faltaNoGoogle: string[];
  /** Provided only to installation administrators; see `page.tsx`. */
  linkDeConfiguracaoDoGoogle?: string;
  /** Active event types, resolved on the server because no route lists them yet. */
  tiposIniciais: Array<{
    id: string;
    nome: string;
    duracaoMin: number;
    donoId: string | null;
    servicoColetivo?: boolean;
    /** Any service (`service_enabled`), whether individual or group. */
    servico?: boolean;
    localKind: string | null;
    localDetalhes: string | null;
  }>;
  /** Current week, resolved on the server because `GET /agendamentos` does not exist. */
  agendamentosIniciais: Agendamento[];
  /**
   * Whether the logged-in user can book, using the same minimum role as the route
   * (`requireRole("agent")` in `app/api/v1/agenda/agendamentos/route.ts`).
   */
  podeMarcar: boolean;
  /**
   * Pipelines that declare a deal date field, resolved on the server to
   * supply the "Deal dates" layer (#3221).
   */
  funisComDatas?: FunilComDatas[];
  /** The user's saved selection for the "Deal dates" layer (#4436). */
  escolhaDaCamada?: EscolhaDaCamada;
}) {
  const dateLocale = useLocaleDeData();
  const t = useT();
  const router = useRouter();
  const [bookingOpen, setBookingOpen] = React.useState(false);
  // The appointment created during this opening of the panel. Use it to move the
  // grid into view however the panel closes; see `ancoraAoFecharPainel`.
  const [bookedAt, setBookedAt] = React.useState<string | null>(null);
  // Who the appointment is for. See `lib/agenda/vinculo-da-marcacao.ts` for
  // the full rule and why it is not simply "clear on close".
  const {
    vinculo: link,
    registrarRota: captureRouteLink,
    reiniciar: resetLink,
    escolher: selectLink,
  } = useVinculoDaMarcacao();
  const contactId = link.contact;
  const conversationId = link.conversation;
  const onContext = React.useCallback(
    (contact: string, conversation: string) => {
      // Open automatically only when the route supplies a customer. A call
      // without one signals that the page has lost its context.
      const hasRouteCustomer = captureRouteLink({ contact, conversation });
      // Third entry point for the same booking flow: "Book appointment" in
      // the Inbox arrives here and opens the panel.
      if (canBook && hasRouteCustomer) setBookingOpen(true);
    },
    [canBook, captureRouteLink],
  );
  /** Team guests (#4006). */
  const [teamGuestIds, setTeamGuestIds] = React.useState<string[]>([]);
  /** Team guests already on the appointment when the panel opened (#4006). */
  const [initialTeamGuestIds, setInitialTeamGuestIds] = React.useState<string[]>([]);
  /** Open a fresh panel using the route's linked contact, never the previous one. */
  const openBooking = React.useCallback(() => {
    resetLink();
    // Reset team guests too. Otherwise guests from a previously rescheduled
    // appointment would stay selected for a new booking.
    setTeamGuestIds([]);
    setInitialTeamGuestIds([]);
    setBookingOpen(true);
  }, [resetLink]);
  /** Save the selection for the "Deal dates" layer (#4436). */
  const saveLayerSelection = React.useCallback((selection: EscolhaDaCamada) => {
    void definirCamadaDatasDosNegocios(selection);
  }, []);
  // Time selected by clicking the grid. If set, open the panel at confirmation
  // for that time; otherwise ask for a day as usual.
  const [selectedSlot, setSelectedSlot] = React.useState<HorarioLivre | null>(null);
  // Rescheduling reuses the booking panel: selecting a new time is the same
  // action as selecting the original one, so it needs no separate screen.
  const [reschedulingId, setReschedulingId] = React.useState<string | null>(null);
  // The event type of the appointment being rescheduled (UI verification for
  // #4507). Use the type of that specific appointment.
  const [reschedulingEventTypeId, setReschedulingEventTypeId] = React.useState<string | null>(null);
  // The cancellation route requires a reason. The team reads it when they see
  // the newly available time.
  const [cancelingId, setCancelingId] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  // Optional additional guest. The customer's email is already included in
  // the Google invitation when it exists on their record.
  const [guestEmail, setGuestEmail] = React.useState("");
  const toggleTeamGuest = (id: string) =>
    setTeamGuestIds((previous) =>
      previous.includes(id) ? previous.filter((x) => x !== id) : [...previous, id],
    );
  const trimmedGuestEmail = guestEmail.trim();
  // Apply the same check as the route to avoid a 422 over a missing letter
  // in the domain.
  const invalidGuestEmail =
    trimmedGuestEmail.length > 0 && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedGuestEmail);
  // `null` means unedited: display the event type's location. A string, even
  // empty, means edited, so a new type must not restore deleted text.
  const [editedLocation, setEditedLocation] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState("");
  /**
   * Free-text appointment title (#3766). The calendar also handles external
   * appointments, where a title such as "Work order 1234" identifies the visit.
   */
  const [customTitle, setCustomTitle] = React.useState("");
  const book = useMarcarAgendamento();
  const reschedule = useRemarcarAgendamento();
  const cancel = useCancelarAgendamento();
  const recordOutcome = useRegistrarDesfecho();
  // ⚠️ This used to be `tiposIniciais[0] ?? null`: a constant with no selector
  // anywhere.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const [eventTypeId, setEventTypeId] = React.useState<string | null>(
    () => searchParams.get("tipo") ?? initialEventTypes[0]?.id ?? null,
  );
  const selectedType = initialEventTypes.find((t) => t.id === eventTypeId) ?? initialEventTypes[0] ?? null;
  // ponytail: an inactive type (absent from `tiposIniciais`) falls back to the selected type as before.
  const eventType =
    (reschedulingId ? initialEventTypes.find((t) => t.id === reschedulingEventTypeId) : undefined) ??
    selectedType;
  /** Write the chosen type to the URL, complementing the `useState` above. */
  const selectType = React.useCallback(
    (id: string) => {
      setEventTypeId(id);
      const params = new URLSearchParams(searchParams.toString());
      if (id) params.set("tipo", id);
      else params.delete("tipo");
      const query = params.toString();
      window.history.replaceState(null, "", query ? `${pathname}?${query}` : pathname);
    },
    [searchParams, pathname],
  );
  const location = editedLocation ?? eventType?.localDetalhes ?? "";
  const [selectedView, setView] = React.useState<VisaoDaAgenda>("semana");
  /** On mobile, open the calendar in day view rather than week view. */
  React.useEffect(() => {
    // The lint rule is generally right, but switching views is the point here.
    // Width is only available on the client; deciding earlier would cause a hydration mismatch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (window.matchMedia("(max-width: 767px)").matches) setView("dia");
  }, []);
  const [filteredStaffId, setFilteredStaffId] = React.useState<string | null>(null);
  /** Staff member handling a booking opened by clicking the board (#4186). */
  const [clickedStaffId, setClickedStaffId] = React.useState<string | null>(null);
  const bookingOwnerId = clickedStaffId ?? filteredStaffId;
  // Clear the clicked staff member when the panel closes. The next booking
  // (from the button, grid, or conversation) follows the filter again.
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Resetting is intentional: every way of closing the panel must clear the clicked row.
    if (!bookingOpen) setClickedStaffId(null);
  }, [bookingOpen]);
  /** Anchor the calendar on the organization's clock, not the browser's. */
  const [anchorDate, setAnchorDate] = React.useState(() => ancoraLocalDoDia(todayInOrganization));

  // Fetch real staff from the calendar's minimal list at `/api/v1/agenda/pessoas`
  // (`ROTA_DA_LISTA_DE_PESSOAS`, `lib/agenda/lista-de-pessoas.ts`).
  const { data: staff = [] } = usePessoasDaAgenda();

  // Show the board only with at least two staff members who have calendars (doc 307).
  // Count them from the same list as the staff filter.
  const canShowBoard = quadroDisponivel(staff.length);
  const view: VisaoDaAgenda =
    selectedView === "quadro" && !canShowBoard ? "semana" : selectedView;

  // The date range follows the month displayed in the panel.
  /** Duration selected during booking (issue #3709); `null` means use the service's duration. */
  const [selectedDuration, setSelectedDuration] = React.useState<number | null>(null);
  // Switching services restores that service's default. The previous duration
  // must not leak into the new service's query for even one render.
  React.useEffect(() => {
    setSelectedDuration(null);
  }, [eventTypeId]);
    // Like the main grid, open the mini calendar in the organization's current month.
  const [panelMonth, setPanelMonth] = React.useState(() =>
    startOfMonth(ancoraLocalDoDia(todayInOrganization)),
  );
  const onVisibleMonthChange = React.useCallback((month: Date) => {
    const nextMonth = startOfMonth(month);
    setPanelMonth((current) => (current.getTime() === nextMonth.getTime() ? current : nextMonth));
  }, []);
  // Refresh the current time when the panel reopens or the type changes.
  // The React Query key should not change on every millisecond.
  const openedAt = React.useMemo(
    () => new Date(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Read `new Date()` only when the panel's open state or type changes.
    [bookingOpen, eventType?.id],
  );
  const slotQueryRange = React.useMemo(() => {
    const { de: start, ate: end } = janelaDoMesVisivel(panelMonth, openedAt);
    return { de: start.toISOString(), ate: end.toISOString() };
  }, [panelMonth, openedAt]);

  // The slots query is below (#3709): it needs the duration of the appointment
  // being rescheduled, which is available only after loading the appointment list.


  // Read real appointments and update them without reloading the page.
  const gridRange = React.useMemo(() => {
    const { de: start, ate: end } = recorteDaGradeDe(view, anchorDate);
    return { de: start.toISOString(), ate: end.toISOString() };
  }, [view, anchorDate]);

  // The "Deal dates" layer (#3221) uses the same range of days as the grid columns.
  const layerDateRange = React.useMemo(() => diasDoRecorte(view, anchorDate), [view, anchorDate]);

  // The range from the server render. Without comparing it, navigating to another
  // week would briefly show this week's appointments as a fallback.
  const [serverRange] = React.useState(() => gridRange);
  const matchesServerRange =
    gridRange.de === serverRange.de && gridRange.ate === serverRange.ate;

  const { data: liveAppointments } = useAgendamentos(gridRange);
  const allAppointments: Agendamento[] =
    liveAppointments ?? (matchesServerRange ? initialAppointments : []);

  const appointments = React.useMemo(
    () => (filteredStaffId === null ? allAppointments : allAppointments.filter((a) => estaNaAgendaDe(a, filteredStaffId))),
    [filteredStaffId, allAppointments],
  );

  /** Duration of the appointment being rescheduled (#3709). */
  const reschedulingDuration = React.useMemo(() => {
    if (!reschedulingId) return null;
    const appointment = appointments.find((a) => a.id === reschedulingId);
    if (!appointment) return null;
    const minutes = Math.round(
      (new Date(appointment.termina).getTime() - new Date(appointment.comeca).getTime()) / 60_000,
    );
    return duracaoEscolhidaValida(minutes) ? minutes : null;
  }, [reschedulingId, appointments]);

  // Use the same route as the AI so the screen and agent offer exactly
  // the same time slots.
  const { data: slots, isError: slotsFailed } = useHorariosLivres(
    bookingOpen && eventType
      ? {
          event_type_id: eventType.id,
          // The selected staff member controls the query (#4186). Without this,
          // selecting Ana showed her blocks but offered the event owner's slots.
          owner_user_id: bookingOwnerId ?? undefined,
          de: slotQueryRange.de,
          ate: slotQueryRange.ate,
          // Pass duration to the query (#3709): the server determines availability
          // and needs to know how long the slot must be.
          duracao_minutos: eventType.servico
            ? undefined
            : (selectedDuration ?? reschedulingDuration ?? eventType.duracaoMin),
        }
      : null,
  );

  const slotsByDay = React.useMemo(() => {
    const byDay: Record<string, Array<{ instante: string; rotulo: string }>> = {};
    for (const s of slots?.slots ?? []) {
      const d = new Date(s.inicio);
      // Derive the key and label in the organization's time zone: a clinic's 09:00
      // slot belongs to that day and time at the clinic, not in the viewer's zone.
      const key = diaLocalISO(d, calendarTimeZone);
      const p = partesNoFuso(d, calendarTimeZone);
      const twoDigits = (n: number) => String(n).padStart(2, "0");
      (byDay[key] ??= []).push({
        instante: s.inicio,
        rotulo: `${twoDigits(p.hora)}:${twoDigits(p.minuto)}`,
      });
    }
    return byDay;
  }, [slots, calendarTimeZone]);

  // Keep canceled appointments out of the grid. The history reads the full
  // appointment list and moves them to its "Canceled" tab via `separar()`.
  const gridAppointments = React.useMemo(
    () => appointments.filter((a) => a.situacao !== "cancelled"),
    [appointments],
  );

  // Read closed time blocks from "Days outside the routine", filtered to the
  // same staff member as the appointments.
  const { data: liveClosures } = useFechamentosDaGrade(gridRange, calendarTimeZone);
  const gridClosures = React.useMemo(
    () =>
      (liveClosures ?? []).filter((f) => filteredStaffId === null || f.responsavelId === filteredStaffId),
    [liveClosures, filteredStaffId],
  );

  /** Actions the "Upcoming" list can offer buttons for. */
  const actionableAppointments = React.useMemo(
    () => appointments.filter((a) => a.origem !== "google_sync"),
    [appointments],
  );

  const dayStep = view === "mes" ? 30 : view === "semana" ? 7 : 1;
  // The format pattern changes with the language as well as the locale.
  const period =
    view === "mes"
      ? format(anchorDate, t("MMMM yyyy"), { locale: dateLocale })
      : view === "semana"
        ? `${format(startOfWeek(anchorDate, { weekStartsOn: 0 }), t("MMM d"), { locale: dateLocale })} — ${format(addDays(startOfWeek(anchorDate, { weekStartsOn: 0 }), 6), t("MMM d"), { locale: dateLocale })}`
        : format(anchorDate, t("EEEE, MMMM d"), { locale: dateLocale });

  return (
    <div
      data-testid="tela-agenda"
      data-fonte={initialAppointments.length > 0 ? "api" : "api-sem-dado"}
      data-fuso={displayTimeZone ?? "organizacao"}
      className="flex h-full flex-col gap-4 p-6"
    >
      {initialEventTypes.some((eventType) => eventType.servicoColetivo) && <ReservasColetivas today={todayInOrganization} zone={calendarTimeZone} canWrite={canBook}/>}
      {/*
        `useSearchParams` requires Suspense; without the boundary, Next fails
        the route build. Use a null fallback because visitors arriving through
        normal navigation have no query string and no notice.
      */}
      <React.Suspense fallback={null}>
        <AvisoDaConexaoGoogle />
        <EntradaDaAgenda onContext={onContext} />
      </React.Suspense>

      <CartaoDaConexaoGoogle
        configurado={googleConfigured}
        falta={missingGoogleSettings}
        linkDeConfiguracao={googleSettingsLink}
        contaConectada={connectedAccount}
        enderecoDeRetorno={redirectUri}
      />

      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{tituloDaAgenda ?? t("Appointments")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("What's booked, with whom, and who's attending — yours and your team's.")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* "Today" means today for the organization. With `new Date()`, the
              button undid the server anchor and jumped to the browser's week,
              bringing the same bug back in one click. */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAnchorDate(ancoraLocalDoDia(todayInOrganization))}
          >
            {t("Today")}
          </Button>
          {/*
            Disable the control and show why instead of wiring an empty `onClick`.
            Until workstream 1 exposes `/api/v1/agenda`, there is nothing to book.
            An enabled primary action that does nothing when clicked is worse
            than no button: people assume the product is broken and can only
            report that it does not open. This codebase has already seen the
            cost of such decorative controls.

            Show the reason next to the button, not only in `title`. Hover
            does not help someone using a touch screen, such as a clinic owner
            on a phone.
          */}
          {canBook && !eventType && (
            // Without any registered event type, there is nothing to book.
            // This is different from the API being unavailable.
            <span
              data-testid="motivo-novo-agendamento"
              className="hidden text-xs text-text-subtle sm:inline"
            >
              {t("Register an appointment type to get started")}
            </span>
          )}
          {/* First booking entry point on this screen. Hide it from read-only
              users rather than offering an action that returns 403. Keep the label
              stable for the E2E spec that finds it by role and label. */}
          {canBook && (
            <Button
              size="sm"
              disabled={!eventType}
              // Use `data-testid` because the label is no longer a stable literal
              // for `agenda-escopo-da-organizacao.spec.ts`.
              data-testid="novo-agendamento"
              title={eventType ? undefined : t("Register an appointment type to get started")}
              onClick={openBooking}
            >
              <CalendarPlus size={16} weight="bold" aria-hidden />
              <span>{t("New appointment")}</span>
            </Button>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Previous period")}
              data-testid="periodo-anterior"
              onClick={() => setAnchorDate((d) => addDays(d, -dayStep))}
            >
              <CaretLeft size={16} weight="bold" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Next period")}
              data-testid="periodo-seguinte"
              onClick={() => setAnchorDate((d) => addDays(d, dayStep))}
            >
              <CaretRight size={16} weight="bold" aria-hidden />
            </Button>
          </div>
          {/*
            Use `first-letter:uppercase`, not `capitalize`: CSS `capitalize`
            uppercases every word, turning date-fns's pt-BR "23 de ago" into
            "23 De Ago". Capitalizing the preposition looks unnatural,
            especially right on the first line below the title.
          */}
          <span
            data-testid="periodo"
            /* Wrap to two lines on mobile instead of clipping. */
            className="text-sm font-semibold text-balance first-letter:uppercase lg:truncate"
          >
            {period}
          </span>
        </div>

        {/* Use `flex-wrap` for the same reason as in the showcase. Fix the layout,
            not just this instance: the test passed only because its organization
            had five people and happened to fit. With more people in the filter,
            the row overflows and `overflow-x: hidden` silently clips the
            view switcher. */}
        <div className="flex flex-wrap items-center gap-3">
          <FiltroDePessoas pessoas={staff} isolada={filteredStaffId} onIsolar={setFilteredStaffId} />
          <div
            data-testid="alternador-de-visao"
            className="flex items-center gap-0.5 rounded-md border border-border bg-surface p-0.5"
          >
            {VIEWS.filter((v) => v.id !== "quadro" || canShowBoard).map((v) => (
              <button
                key={v.id}
                type="button"
                data-testid={`visao-${v.id}`}
                aria-pressed={view === v.id}
                onClick={() => setView(v.id)}
                className={cn(
                  // Use `min-h-11 px-3` up to `lg`. The view switcher was
                  // only 24px tall at 360px (`py-1` around `text-xs`).
                  "min-h-11 rounded-sm px-3 py-1 text-xs transition-colors duration-fast ease-out lg:min-h-0 lg:px-2.5",
                  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
                  view === v.id
                    ? "bg-accent font-semibold text-accent-foreground"
                    : "text-text-muted hover:bg-surface-elevated hover:text-text",
                )}
              >
                {t(v.rotulo)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/*
        The "Deal dates" layer (#3221) belongs above the grid, not inside it.

        ─── Why the layer is above the grid, not inside its cells ────────────

        The grid crosses times with people: each cell is an instant and holds
        appointments with a start and end. A shipping date is a day, not a time.
        Putting it in an hourly cell would invent a time nobody booked (09:00?
        The first available slot?) and make it look like an appointment. The
        layer is not an appointment: it does not occupy slots, affect
        `crm_find_free_slots`, or send reminders.

        ─── What the layer leaves unchanged ────────────────────────────────

        When off (the default), only the toggle shows. The grid's appointment
        list is unchanged, no request is sent, and no layer items are rendered.
        The control test verifies this by comparing the grid region with and
        without the layer.

        If no pipeline has a date field, the prop is empty and the component
        returns `null`. In that case this change leaves the previous screen
        untouched.
      */}
      <CamadaDatasDosNegocios
        funis={pipelinesWithDates ?? []}
        janela={layerDateRange}
        escolhaInicial={layerSelection}
        aoEscolher={saveLayerSelection}
      />

      {/*
        Keep history on the product screen, not just in the showcase. Even
        without data, four tabs with zero counts tell users there is nothing
        there without a click. Hiding them would make the feature harder to find.
      */}
      <Sheet
        open={bookingOpen}
        onOpenChange={(open) => {
          setBookingOpen(open);
          // Closing without confirmation returns to new-booking mode. Otherwise,
          // "New appointment" would silently reschedule the previous one.
          if (!open) {
            setReschedulingId(null);
            setSelectedSlot(null);
            // Also clear an unused guest so it does not appear in the next
            // booking, which may be for a different customer.
            setGuestEmail("");
            setEditedLocation(null);
            setNotes("");
            // Clear any unused free-text title for the same reason.
            setCustomTitle("");
            // Clear the linked customer too; carrying that over would be worse.
            resetLink();
            // Move the grid to the appointment that was just created.
            const target = ancoraAoFecharPainel(bookedAt, startOfDay);
            if (target) setAnchorDate(target);
            setBookedAt(null);
          }
        }}
      >
        {/*
          `lg:max-w-[1040px]`: the booking panel needs 980px for three columns
          (context 280 + calendar 420 + slots 280). A 768px Sheet previously
          clipped 239px without warning.

          Keep `sm:max-w-3xl` on smaller screens intentionally. Slots stack below
          the calendar there, so 768px is enough and a wider Sheet would only
          cover more of the screen behind it.
        */}
        {/*
          The Sheet is the panel's vertical scroll container at every breakpoint.

          Previously, `lg:overflow-hidden` and `lg:flex-1` made the panel share
          the Sheet's height with the `shrink-0` form above it. That form grew
          (linked contact, types, guest, address, notes) and took nearly all the
          height in wide, short windows. Below ~560px, even the form overflowed.
          `overflow-hidden` silently clipped slots and the Confirm button with
          no scrollbar.

          Now the panel has its natural height and the Sheet scrolls. The slot
          list independently scrolls within its own height limit
          (`lg:max-h` in `PainelDeMarcacao`).

          ⚠️ `lg:px-3` + `overflow-x-hidden`: at `lg` the panel is ~982px wide.
          With the default `p-6`, 1024px − 1px border − 48px padding − 15px for
          a classic vertical scrollbar leaves 960px. CSS computes `overflow-x:
          visible` as `auto` when `overflow-y` is not `visible`, which would add
          a horizontal scrollbar right at the three-column breakpoint. With
          12px per side, 984px remain. `overflow-x-hidden` handles scrollbars
          wider than 15px; `tests/e2e/agenda-painel-cabe-na-tela.spec.ts` still
          measures the panel against the Sheet, so real overflow still fails.
        */}
        <SheetContent
          side="right"
          className="flex w-full flex-col overflow-x-hidden overflow-y-auto sm:max-w-3xl lg:max-w-[1040px] lg:px-3"
        >
          <SheetHeader>
            <SheetTitle>
              {reschedulingId ? t("Reschedule appointment") : t("New appointment")}
            </SheetTitle>
          </SheetHeader>
          <div className="grid shrink-0 gap-3 rounded-lg border p-3 lg:grid-cols-2">
            {!reschedulingId ? (
              <div className="lg:col-span-2">
                <VinculoDaMarcacao
                  contactId={contactId}
                  conversationId={conversationId}
                  onChange={(contact, conversation) => selectLink({ contact, conversation })}
                />
              </div>
            ) : null}
            {initialEventTypes.length > 1 && (
              <div className="lg:col-span-2" data-testid="tipos-de-agendamento">
                <p className="mb-2 text-sm font-medium">{t("Appointment type")}</p>
                <div className="flex flex-wrap gap-1.5">
                  {initialEventTypes.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      data-testid={`tipo-${option.id}`}
                      aria-pressed={option.id === eventType?.id}
                      onClick={() => {
                        selectType(option.id);
                        // Reset the location on type change so Room 2 from the
                        // previous type does not carry over to an online appointment.
                        setEditedLocation(null);
                      }}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs transition-colors duration-fast",
                        option.id === eventType?.id
                          ? "border-transparent bg-accent text-accent-foreground"
                          : "border-border text-text-muted hover:border-border-strong hover:text-text",
                      )}
                    >
                      {option.nome}
                      <span className="ml-1 tabular-nums opacity-70">{option.duracaoMin}min</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!reschedulingId ? (
              /*
               * Free-text title (#3766). It goes before the other optional
               * fields because the grid displays it in the appointment block.
               */
              <div className="lg:col-span-2">
                <label className="block" htmlFor="titulo-do-compromisso">
                  {t("Appointment title")}{" "}
                  <span className="font-normal opacity-70">({t("optional")})</span>
                </label>
                <input
                  id="titulo-do-compromisso"
                  data-testid="titulo-do-compromisso"
                  type="text"
                  autoComplete="off"
                  // Match the route schema's 200-character cap (`marcarSchema`)
                  // to avoid a 422 for one extra character.
                  maxLength={200}
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  className="mt-1 w-full rounded-md border border-border bg-surface p-2 outline-hidden focus:border-border-strong"
                  placeholder={t("WO 1234 · Appointment for John")}
                  aria-describedby="ajuda-do-titulo"
                />
                <p id="ajuda-do-titulo" className="mt-1 text-xs text-text-muted">
                  {t("Appears on the calendar and also to the customer, in the reminder and the invitation. When blank, it uses the appointment type's name.")}
                </p>
              </div>
            ) : null}
            {/*
              Optional guest. The customer email already goes into the Google
              invitation; this field is for someone else accompanying them.
              Without either email, the event goes only on the staff member's
              calendar; the customer still receives the WhatsApp reminder.

              Keep this above the slots. People decide whom to invite before
              choosing the time, and a field after a scrolling list of slots
              is easy to miss.
            */}
            <div>
              <label className="block" htmlFor="email-do-convidado">
                {t("Guest email")}{" "}
                <span className="font-normal opacity-70">({t("optional")})</span>
              </label>
              <input
                id="email-do-convidado"
                data-testid="email-do-convidado"
                type="email"
                inputMode="email"
                autoComplete="off"
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                className={cn(
                  // Use `outline-hidden`, not `outline-none`: their meaning
                  // changed in Tailwind 4, and `outline-none` removes the outline.
                  "mt-1 w-full rounded-md border bg-surface p-2 outline-hidden",
                  invalidGuestEmail
                    ? "border-danger focus:border-danger"
                    : "border-border focus:border-border-strong",
                )}
                placeholder={t("client@company.com")}
                aria-invalid={invalidGuestEmail || undefined}
                aria-describedby="ajuda-do-convidado"
              />
              <p id="ajuda-do-convidado" className="mt-1 text-xs text-text-muted">
                {invalidGuestEmail
                  ? t("Invalid address — check it before scheduling.")
                  : t(
                      "The client with an email on file already gets the invite. Fill this in only if you want to invite someone else.",
                    )}
              </p>
            </div>
            {/*
              Team guests (#4006). Keep the minimal picker just below the email
              field for the same reason: select attendees before the time.

              Also show it when rescheduling (the edit flow). Preselect the
              appointment's current team guests, and PATCH only changes
              (`equipeParaSalvar`). Sending the default list would silently
              uninvite everyone on every reschedule with a 200; sending the
              whole unchanged list would make Google republish the event.

              Do not offer it for services: the booking does not store team
              guests and the route rejects it with `agenda_equipe_no_servico`.
            */}
            {!eventType?.servico ? (
              <fieldset>
                <legend className="block">
                  {t("Team on the appointment")}{" "}
                  <span className="font-normal opacity-70">({t("optional")})</span>
                </legend>
                <p className="mt-1 text-xs text-text-muted">
                  {t(
                    "The owner already gets the invitation. Check who else needs to attend: each person sees the appointment on their own calendar.",
                  )}
                </p>
                <div className="mt-2 flex flex-wrap gap-2" data-testid="convidados-da-equipe">
                  {staff.map((pessoa) => {
                    const selected = teamGuestIds.includes(pessoa.id);
                    const atCapacity =
                      !selected && teamGuestIds.length >= MAXIMO_DE_CONVIDADOS_DA_EQUIPE;
                    return (
                      <label
                        key={pessoa.id}
                        className={cn(
                          "inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 py-1 text-xs lg:min-h-0",
                          selected
                            ? "border-border-strong bg-surface-elevated"
                            : "border-border bg-surface",
                          atCapacity && "cursor-not-allowed opacity-50",
                        )}
                        title={atCapacity ? t("The invitation fits up to 20 team members.") : undefined}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={selected}
                          disabled={atCapacity}
                          onChange={() => toggleTeamGuest(pessoa.id)}
                        />
                        {pessoa.nome}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
            {!reschedulingId ? (
              <>
                <EnderecoDaMarcacao value={location} onChange={setEditedLocation} />
                <div>
                  <label className="block" htmlFor="observacao-do-compromisso">
                    {t("Note")}{" "}
                    <span className="font-normal opacity-70">({t("optional")})</span>
                  </label>
                  <textarea
                    id="observacao-do-compromisso"
                    data-testid="observacao-do-compromisso"
                    rows={1}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="mt-1 w-full resize-none rounded-md border bg-surface p-2 outline-hidden"
                    placeholder={t("What the team needs to remember for this time slot")}
                    aria-describedby="ajuda-da-observacao"
                  />
                  <p id="ajuda-da-observacao" className="mt-1 text-xs text-text-muted">
                    {t("Appears in the appointment description.")}
                  </p>
                </div>
              </>
            ) : null}
          </div>
          {eventType && (
            <div className="mt-4 shrink-0">
              <PainelDeMarcacao
                // Open in the organization's current month, like the adjacent grid.
                ancora={ancoraLocalDoDia(todayInOrganization)}
                agora={new Date()}
                responsavel={
                  // Use the event type owner, not the first person in the list.
                  // The label used to name one person while offering another's slots.
                  resolverResponsavelDoPainel({
                    pessoas: staff,
                    donoId: eventType.donoId,
                    usuarioId: userId,
                    isoladaId: bookingOwnerId,
                  })
                }
                tipo={eventType.nome}
                tipoId={eventType.id}
                duracaoMin={reschedulingDuration ?? eventType.duracaoMin}
                /*
                 * Choose the duration here for both booking and rescheduling
                 * (issues #3709 and #4450).
                 */
                permiteEscolherDuracao={!eventType.servico}
                onDuracaoMudar={setSelectedDuration}
                // Pass the actual location and time zone already held by the screen.
                local={rotuloDoLocal(eventType.localKind, location.trim() || eventType.localDetalhes)}
                fuso={slots?.fuso_da_regra}
                horariosPorDia={slotsByDay}
                publicouHorarios={slots?.publicou_horarios ?? true}
                erroAoCarregar={slotsFailed}
                fusoSuposto={slots?.fuso_suposto ?? false}
                fontesDefasadas={slots?.fontes_defasadas}
                googleCoberturaParcial={slots?.google_cobertura_parcial}
                onMesVisivel={onVisibleMonthChange}
                // React Query `data` belongs to the current key (no `placeholderData`),
                // so any data that arrives is for the month shown in the panel.
                mesCarregado={slots ? panelMonth : null}
                horarioInicial={selectedSlot ?? undefined}
                // Only this screen offers an override: the booking is made by
                // a signed-in team member, the actor eligible for it.
                permiteEncaixe={canBook}
                // Persist the booking. Without this, "Booked ✓" was only
                // local React state and no database row was created.
                onConfirmar={(instante, appointmentDuration) => {
                  // ⚠️ Omit `owner_user_id` unless a particular staff member
                  // is selected in the filter (#4186).
                  if (invalidGuestEmail) {
                    return Promise.reject(new Error(t("invalid guest email")));
                  }
                  // Use `|| undefined` to omit blanks from the body. A PATCH
                  // would interpret an empty string as a request to clear the field.
                  const guest = trimmedGuestEmail || undefined;
                  if (reschedulingId) {
                    return reschedule
                      .mutateAsync({
                        id: reschedulingId,
                        revision: appointments.find((a) => a.id === reschedulingId)?.revision,
                        starts_at: instante,
                        // ⚠️ Include duration (#4450). PATCH used to keep the old
                        // duration and the screen hid it.
                        duration_minutes: eventType.servico ? undefined : appointmentDuration,
                        guest_email: guest,
                        // Send only changes (#4006): `undefined` keeps the list,
                        // while `[]` removes everyone.
                        team_guest_user_ids: equipeParaSalvar(
                          initialTeamGuestIds,
                          teamGuestIds,
                          staff.map((pessoa) => pessoa.id),
                        ),
                      })
                      .then((r) => {
                        setReschedulingId(null);
                        setBookingOpen(false);
                        setGuestEmail("");
                        setTeamGuestIds([]);
                        setInitialTeamGuestIds([]);
                        setEditedLocation(null);
                        setNotes("");
                        return r;
                      });
                  }
                  return book
                    .mutateAsync({
                      event_type_id: eventType.id,
                      // Staff member selected by the filter (#4186). `null`
                      // means all, so omit the field to avoid the 422 in #3709.
                      owner_user_id: bookingOwnerId ?? undefined,
                      contact_id: contactId || undefined,
                      conversation_id: conversationId || undefined,
                      starts_at: instante,
                      // ⚠️ Include duration (issue #3709). The slot list uses it,
                      // and the route checks that the selected time is free for it.
                      duration_minutes: eventType.servico ? undefined : appointmentDuration,
                      guest_email: guest,
                      // Use `undefined`, not `[]`, if no team guests were selected.
                      team_guest_user_ids:
                        teamGuestIds.length && !eventType.servico
                          ? teamGuestIds
                          : undefined,
                      location_details: location.trim(),
                      description: notes.trim() || undefined,
                      // Free-text title (#3766): when entered, use it as the row's `title`.
                      title: customTitle.trim() || undefined,
                    })
                    .then((r) => {
                      setGuestEmail("");
                      setTeamGuestIds([]);
                      setEditedLocation(null);
                      setNotes("");
                      setCustomTitle("");
                      // Save this so closing the panel knows where to move the grid.
                      setBookedAt(instante);
                      return r;
                    });
                }}
                // "View in calendar" used to do nothing.
                onVerNaAgenda={(instante) => {
                  setAnchorDate(startOfDay(new Date(instante)));
                  setBookingOpen(false);
                  setReschedulingId(null);
                }}
              />
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Cancellation requires a reason of at least 3 characters. The team needs
          it when they see the open slot. Without a reason, they may call the
          customer just to find out what happened or, worse, not follow up
          at all. */}
      <Sheet
        open={cancelingId !== null}
        onOpenChange={(open) => {
          if (!open) setCancelingId(null);
        }}
      >
        <SheetContent side="right" className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{t("Cancel appointment")}</SheetTitle>
          </SheetHeader>
          <div className="mt-4 space-y-3" data-testid="painel-de-cancelamento">
            <p className="text-sm text-text-muted">
              {(() => {
                const appointment = allAppointments.find((a) => a.id === cancelingId);
                if (!appointment) return t("This appointment is no longer on the list.");
                const customerLabel = appointment.quemSeraAtendido ? ` ${t("of")} ${appointment.quemSeraAtendido}` : "";
                return `${appointment.titulo}${customerLabel}, ${format(
                  dataDeParede(new Date(appointment.comeca), calendarTimeZone),
                  t("MMMM d, HH:mm"),
                  { locale: dateLocale },
                )}.`;
              })()}
            </p>
            <label
              className="block text-xs font-medium text-text-muted"
              htmlFor="motivo-do-cancelamento"
            >
              {t("Why are you canceling?")}
            </label>
            <textarea
              id="motivo-do-cancelamento"
              data-testid="motivo-do-cancelamento"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-border bg-surface p-2 text-sm outline-hidden focus:border-border-strong"
              placeholder={t("The patient asked to reschedule by phone")}
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setCancelingId(null)}>
                {t("Back")}
              </Button>
              <Button
                size="sm"
                data-testid="confirmar-cancelamento"
                // Match the route's minimum of 3 characters. The disabled
                // button signals what is missing and avoids a surprising 422.
                disabled={reason.trim().length < 3 || cancel.isPending}
                onClick={() => {
                  const id = cancelingId;
                  if (!id) return;
                  void cancel
                    .mutateAsync({
                      id,
                      revision: appointments.find((a) => a.id === id)?.revision,
                      reason: reason.trim(),
                    })
                    .then(
                      () => setCancelingId(null),
                      () => undefined,
                    );
                }}
              >
                {cancel.isPending ? t("Canceling…") : t("Cancel appointment")}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/*
        ⚠️ This list differs from the grid's by one filter.

        `GradeDaAgenda` uses `origem` to render a noninteractive Google block
        (`disabled`, no dragging, labeled "Busy"). `HistoricoDaAgenda` ignores
        the source and uses `disabled={!onRemarcar}`, set for the whole component,
        not per row. Passing the same list to both would show Google busy blocks
        in "Upcoming" with Reschedule and Cancel enabled. Canceling returns 404
        because the ID is from `calendar_external_events`, but the route looks
        in `calendar_appointments`.

        Observed in the UI on 2026-09-03 while reviewing PR #474:

          DELETE /api/v1/agenda/agendamentos
          → 404 {"error":{"code":"not_found","message":"Agendamento não encontrado."}}
          A red toast appears after 1.5s, the panel stays open, the row stays
          in the list, and `calendar_external_events.status` remains `confirmed`.

        This is the same nonfunctional control already documented in
        `GradeDaAgenda`, now in a sibling component. #474 made it persistent:
        before that, the row appeared only on the current week's initial server
        render and disappeared on the first refetch.

        Filter it because a Google busy block is not an appointment in our
        system. There is nothing to reschedule or cancel. "Busy · 15:00–16:00"
        in an upcoming appointment list adds nothing to the grid, which already
        draws the block at the right time. Busy time remains visible where it
        is useful.
      */}
      <HistoricoDaAgenda
        agendamentos={actionableAppointments}
        pessoas={staff}
        agora={new Date()}
        // Use the same time zone as the grid. Otherwise the list uses the
        // browser's clock and shows a different time for the same appointment.
        fuso={calendarTimeZone}
        className="max-h-[320px]"
        // ⚠️ These two missing props made the issue look like a permission problem.
        // `HistoricoDaAgenda` usa `disabled={!onRemarcar}`;
        onRemarcar={(id) => {
          // Preselect existing team guests when editing. An empty picker
          // would uninvite everyone when the appointment is saved.
          const appointment = appointments.find((a) => a.id === id);
          const team = appointment?.convidadosDaEquipe ?? [];
          setInitialTeamGuestIds(team);
          setTeamGuestIds(team);
          setReschedulingEventTypeId(appointment?.tipoId ?? null);
          setReschedulingId(id);
          setBookingOpen(true);
        }}
        onCancelar={(id) => {
          setReason("");
          setCancelingId(id);
        }}
        // These two were also missing. The earlier fix reached only 2 of 4
        // buttons, leaving "Completed" and "No-show" disabled.
        onConfirmar={(id) =>
          recordOutcome.mutate({
            id,
            revision: appointments.find((a) => a.id === id)?.revision,
            status: "confirmed",
          })
        }
        onRealizado={(id) =>
          recordOutcome.mutate({
            id,
            revision: appointments.find((a) => a.id === id)?.revision,
            status: "completed",
          })
        }
        onFaltou={(id) =>
          recordOutcome.mutate({
            id,
            revision: appointments.find((a) => a.id === id)?.revision,
            status: "no_show",
          })
        }
      />

      {/* ⚠️ Keep the grid visible even when empty, a bug found in CI.
          A ternary used to show `EmptyAgenda` in place of `GradeDaAgenda`
          with zero appointments. On a fresh installation, the first visit
          showed no calendar at all: no week, no time slots, and a view
          switcher that did nothing.

          Keep the message because it explains where the next appointment
          comes from instead of merely stating you have none. Show it above
          the grid without removing the grid.

          The new check for all three views passed locally with data from
          earlier runs but failed in CI against a clean database. It was the
          same false pass from leftover data already seen in
          `agenda-tela-do-produto`. */}
      {appointments.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-4">
          <EmptyAgenda />
        </div>
      ) : null}
      {/* Read-only day panel (#4029, outcome 3), only in day view. It shows
          bookings and expected and confirmed attendees per group in one place;
          confirmation and rescheduling remain on the booking card. These counts
          are for a day. In week view, a row for each day's total would no
          longer answer the question this summary is meant to answer. */}
      {view === "dia" && initialEventTypes.some((eventType) => eventType.servicoColetivo) ? (
        <PainelDoDia dia={diaLocalISO(anchorDate, calendarTimeZone)} fuso={calendarTimeZone} />
      ) : null}
      {/* Interactive grid: click a free block to book, or drag a card to
          reschedule. `AgendaInterativa` handles slot queries for the visible
          range, rescheduling proposals, and optimistic updates with rollback.
          This screen only supplies the context it already has. */}
      <AgendaInterativa
        fuso={calendarTimeZone}
        visao={view}
        ancora={anchorDate}
        agora={new Date()}
        pessoas={staff}
        agendamentos={gridAppointments}
        fechamentos={gridClosures}
        recorte={gridRange}
        tipos={initialEventTypes.map((t) => ({ id: t.id, nome: t.nome, duracaoMin: t.duracaoMin }))}
        tipo={selectedType ? { id: selectedType.id, duracaoMin: selectedType.duracaoMin } : null}
        // The staff filter also determines availability in the grid (#4186).
        // With Ana selected, free blocks are from her working hours.
        donoId={filteredStaffId}
        onEscolherTipo={selectType}
        // Second booking entry point: clicking a free block in the grid.
        // Without `onMarcarEm`, `AgendaInterativa` leaves the grid read-only.
        onMarcarEm={
          canBook
            ? (instante) => {
                setSelectedSlot({
                  instante,
                  // HH:mm in the same time zone as the grid's clicked block.
                  rotulo: format(dataDeParede(new Date(instante), calendarTimeZone), "HH:mm"),
                });
                setReschedulingId(null);
                setClickedStaffId(null);
                // Open a fresh booking instead of just opening the panel.
                // Clicking a free block uses the route's linked contact.
                openBooking();
              }
            : undefined
        }
        // Board entry point (#4186): the same click on a free block, but the
        // row determines which staff member handles the appointment.
        onMarcarComProfissional={
          canBook
            ? (instante, pessoaId) => {
                setSelectedSlot({
                  instante,
                  rotulo: format(dataDeParede(new Date(instante), calendarTimeZone), "HH:mm"),
                });
                setReschedulingId(null);
                openBooking();
                setClickedStaffId(pessoaId);
              }
            : undefined
        }
        /*
         * Tapping a card opens details. The prop was already passed through
         * `AgendaInterativa` and `GradeDaAgenda` but was `undefined` here.
         */
        onAbrirAgendamento={(id) => {
          const params = new URLSearchParams();
          if (selectedType) params.set("tipo", selectedType.id);
          params.set("compromisso", id);
          router.push(`/app/agenda?${params.toString()}`);
        }}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
