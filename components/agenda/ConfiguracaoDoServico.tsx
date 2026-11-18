"use client";
import * as React from "react";
import { randomId } from "@/lib/random-id";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { apiClient } from "@/lib/api/client";
import { configuracaoDoServicoSchema, type ConfiguracaoDoServico as Config, type HorarioDoServico } from "@/lib/agenda/servicos/regras";
import type { DadosDoServico, DisponibilidadeDoServico } from "@/lib/agenda/servicos/consulta";
import { MOTIVOS_DO_SERVICO } from "@/lib/agenda/servicos/motivos";
import { instanteDe, diaLocalISO } from "@/lib/agenda/fuso";

type Resource = { id: string; name: string; capacity: number; is_active: boolean; revision: number };
type Calendar = { id: string; name: string; account_email: string; user_id: string; available: boolean; can_read: boolean; can_write: boolean };
type Block = { id: string; scope_kind: string; event_type_id: string | null; owner_user_id: string | null; resource_id: string | null; starts_at: string; ends_at: string; reason: string; revision: number };
type Data = { service: DadosDoServico; resources: Resource[]; calendars: Calendar[]; blocks: Block[]; preview: { availability: DisponibilidadeDoServico[] } | null };
const field = "rounded-md border border-border bg-surface-elevated p-2 text-sm w-full";
const hhmm = (m: number) => `${Math.floor(m / 60).toString().padStart(2, "0")}:${(m % 60).toString().padStart(2, "0")}`;
const minute = (s: string) => { const [h = Number.NaN, m = Number.NaN] = s.split(":").map(Number); return h * 60 + m; };
const NEW_ROW: HorarioDoServico = { weekday: 1, on_date: null, timing_kind: "fixed", start_minute: 840, end_minute: null, duration_minutes: null, capacity_rule: "inherit", capacity_limit: null };

/** Formulário real: salva no mesmo núcleo que serve ao operador e à IA. */
export function ConfiguracaoDoServico({ typeId, name, pessoas, onClose, onEditType }: {
  typeId: string; name: string; pessoas: Array<{ id: string; nome: string }>; onClose: () => void; onEditType?: () => void;
}) {
  const t = useT(); const locale = useTagDeIdioma();
  const days = [t("Sunday"), t("Monday"), t("Tuesday"), t("Wednesday"), t("Thursday"), t("Friday"), t("Saturday")];
  const router = useRouter();
  const [data, setData] = React.useState<Data | null>(null);
  const panelId = React.useId();
  const [tab, setTab] = React.useState("service");
  const tabs = [{ id: "service", label: t("Service") }, { id: "hours", label: t("Times") }, { id: "google", label: t("Google") }, { id: "blocks", label: t("Blocks") }];
  function revealField(target: HTMLElement) {
    const panel = target.closest<HTMLElement>("[data-service-panel]");
    if (panel) setTab(panel.dataset.servicePanel!);
    let parent = target.parentElement;
    while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
    requestAnimationFrame(() => requestAnimationFrame(() => target.focus()));
  }
  const loadGeneration = React.useRef(0);
  const [draft, setDraft] = React.useState<Config | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const [loadError, setLoadError] = React.useState(false);
  const [preview, setPreview] = React.useState<DisponibilidadeDoServico[] | null>(null);
  const [day, setDay] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [blockScope, setBlockScope] = React.useState("service");
  const [blockTarget, setBlockTarget] = React.useState("");
  const [blockPublication, setBlockPublication] = React.useState(false);
  const [blockKey, setBlockKey] = React.useState(() => randomId());
  const [blockImpact, setBlockImpact] = React.useState<{ signature: string; count: number } | null>(null);
  async function load(keepDraft = false) {
    const generation = ++loadGeneration.current;
    setLoadError(false);
    const result = (await apiClient.get<{ data: Data }>(`/api/v1/agenda/servicos?event_type_id=${typeId}`)).data;
    if (generation !== loadGeneration.current) return;
    setData(result);
    const s = result.service;
    if (!keepDraft) setDraft({ event_type_id: typeId, expected_revision: s.service_revision, service_enabled: s.service_enabled, is_active: s.is_active,
      requires_confirmation: s.requires_confirmation,
      booking_mode: s.booking_mode, service_capacity: s.service_capacity, service_timezone: s.service_timezone,
      destination_calendar_id: s.destination_calendar_id, service_publication_mode: s.service_publication_mode,
      professionals: s.professionals, resources: s.resources, calendar_sources: s.calendar_sources, schedule: s.schedule });
  }
  React.useEffect(() => { void Promise.resolve().then(() => load()).catch((e) => { setLoadError(true); showApiError(e); }); }, [typeId]); // eslint-disable-line react-hooks/exhaustive-deps
  async function execute(action: () => Promise<void>) {
    setBusy(true); setMessage("");
    try { await action(); } catch (e) { showApiError(e); } finally { setBusy(false); }
  }
  const change = (patch: Partial<Config>) => setDraft((d) => d ? { ...d, ...patch } : d);
  const rowChange = (i: number, patch: Partial<HorarioDoServico>) => change({ schedule: draft!.schedule.map((r, n) => n === i ? { ...r, ...patch } : r) });
  const toggle = (values: string[], value: string) => values.includes(value) ? values.filter((x) => x !== value) : [...values, value];
  const instanteLocal = (value: FormDataEntryValue | null) => {
    const parts = String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (!parts || !draft) throw new Error(t("Check the fields."));
    return instanteDe({ ano: Number(parts[1]), mes: Number(parts[2]), dia: Number(parts[3]), hora: Number(parts[4]), minuto: Number(parts[5]) }, draft.service_timezone).toISOString();
  };
  if (!data || !draft) return <section aria-label={t("Service and hours")}><p role={loadError ? "alert" : "status"}>{loadError ? t("We couldn't read the service settings.") : t("Loading…")}</p>{loadError && <Button onClick={() => void load().catch((e) => { setLoadError(true); showApiError(e); })}>{t("Try again")}</Button>}<Button onClick={onClose}>{t("Close")}</Button></section>;
  return <section className="space-y-4 rounded-lg border border-border bg-surface p-4" aria-label={t("Service and hours")} data-testid="service-configuration">
    <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 break-words text-lg font-semibold">{t("Configure")} {name}</h2><div className="flex flex-wrap gap-2">{onEditType && <Button type="button" variant="outline" onClick={onEditType}>{t("Name and duration")}</Button>}<Button type="button" variant="ghost" onClick={onClose}>{t("Close")}</Button></div></div>
    <div role="tablist" aria-label={t("Service settings")} className="flex gap-1 overflow-x-auto border-b border-border pb-2">
      {tabs.map((item, i) => <Button key={item.id} type="button" role="tab" id={`${panelId}-tab-${item.id}`} aria-controls={`${panelId}-${item.id}`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} variant={tab === item.id ? "default" : "ghost"} className="min-h-11 shrink-0" onClick={() => setTab(item.id)} onKeyDown={(e) => {
        const next = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
        const nextTab = next === null ? undefined : tabs[next];
        if (nextTab) { e.preventDefault(); setTab(nextTab.id); document.getElementById(`${panelId}-tab-${nextTab.id}`)?.focus(); }
      }}>{item.label}</Button>)}
    </div>
    <p className="text-sm text-text-muted">{t("Changing the schedule affects new bookings. Existing bookings stay.")}</p>
    <form className="space-y-4" onInvalidCapture={(e) => { e.preventDefault(); const target = e.target as HTMLInputElement; setMessage(target.validationMessage); revealField(target); }} onSubmit={(e) => { e.preventDefault(); void execute(async () => {
      const parsed = configuracaoDoServicoSchema.safeParse(draft);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        setMessage(t(issue?.message ?? "Check the fields."));
        const key = String(issue?.path[0] ?? "");
        const destination = key === "schedule" ? "hours" : ["destination_calendar_id", "service_publication_mode", "calendar_sources"].includes(key) ? "google" : "service";
        const panel = document.getElementById(`${panelId}-${destination}`);
        const rowIndex = key === "schedule" && typeof issue?.path[1] === "number" ? issue.path[1] : null;
        const area = rowIndex === null ? panel : panel?.querySelector(`[data-schedule-row="${rowIndex}"]`);
        const fieldKey = key === "schedule" ? String(issue?.path[2] ?? "") : key;
        const field = area?.querySelector<HTMLElement>(`[data-config-field="${fieldKey}"]`) ?? area?.querySelector<HTMLElement>("input, select, button");
        if (field) revealField(field); else setTab(destination);
        return;
      }
      const result = await apiClient.post<{ data: { future_reservations: number } }>("/api/v1/agenda/servicos", { action: "configure", config: parsed.data });
      await load(); setPreview(null); router.refresh(); setMessage(`${t("Settings saved. Future bookings kept:")} ${result.data.future_reservations}`);
    }); }}>
      <fieldset disabled={busy} className="min-w-0 space-y-4 border-0 p-0">
      <div role="tabpanel" id={`${panelId}-service`} aria-labelledby={`${panelId}-tab-service`} data-service-panel="service" hidden={tab !== "service"} className="space-y-4">
      <label className="flex items-center gap-2"><input type="checkbox" checked={draft.service_enabled} onChange={(e) => change({ service_enabled: e.target.checked })}/>{t("Use service schedule")}</label>
      {draft.service_enabled && <label className="flex items-center gap-2"><input type="checkbox" checked={draft.is_active !== false} onChange={(e) => change({ is_active: e.target.checked })}/>{t("Turn on bookings for this service")}</label>}
      {draft.service_enabled && draft.is_active === false && <p role="status">{t("Draft: new bookings are turned off.")}</p>}
      <label className="flex items-center gap-2"><input type="checkbox" checked={!!draft.requires_confirmation} onChange={(e) => change({ requires_confirmation: e.target.checked })}/>{t("Require human confirmation for this service")}</label>
      <p className="text-sm text-text-muted">{t("The booking holds the spot while it waits for confirmation. This option doesn't send messages.")}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block space-y-1">{t("How to book")}<select aria-label={t("How to book")} className={field} data-config-field="booking_mode" value={draft.booking_mode} onChange={(e) => change({ booking_mode: e.target.value as Config["booking_mode"], schedule: e.target.value === "individual" ? draft.schedule.map((r) => ({ ...r, capacity_rule: "inherit", capacity_limit: null })) : draft.schedule })}>
          <option value="individual">{t("Individual per professional")}</option><option value="collective_limited">{t("Group with capacity")}</option><option value="collective_unlimited">{t("Group with no automatic limit")}</option>
        </select></label>
        {draft.booking_mode === "collective_limited" && <label className="block space-y-1">{t("Default capacity")}<input className={field} type="number" min={1} max={100000} data-config-field="service_capacity" value={draft.service_capacity ?? ""} onChange={(e) => change({ service_capacity: Number(e.target.value) || null })}/></label>}
      </div>
      <details className="rounded-md border border-border p-3"><summary className="cursor-pointer font-medium">{t("Additional options")} · {draft.professionals.length} {t("professionals")} · {draft.resources.length} {t("resources")}</summary><div className="mt-3 space-y-4">
        <label className="block space-y-1">{t("Service time zone")}<input className={field} data-config-field="service_timezone" value={draft.service_timezone} onChange={(e) => change({ service_timezone: e.target.value })}/></label>
      <fieldset className="space-y-2"><legend className="font-medium">{t("Enabled professionals")}</legend><p className="text-sm text-text-muted">{t("When chosen, the booking also respects the professional's working hours and conflicts.")}</p><div className="flex flex-wrap gap-4">{pessoas.map((p) => <label className="flex gap-2" key={p.id}><input type="checkbox" checked={draft.professionals.includes(p.id)} onChange={() => change({ professionals: toggle(draft.professionals, p.id) })}/>{p.nome}</label>)}</div></fieldset>
      <fieldset className="space-y-2"><legend className="font-medium">{t("Optional features")}</legend>{data.resources.filter((r) => r.is_active || draft.resources.some((s) => s.resource_id === r.id)).map((r) => {
        const selected = draft.resources.find((s) => s.resource_id === r.id);
        return <div className="flex items-center gap-3" key={r.id}><label className="flex gap-2"><input type="checkbox" checked={!!selected} onChange={() => change({ resources: selected ? draft.resources.filter((s) => s.resource_id !== r.id) : [...draft.resources, { resource_id: r.id, units: 1 }] })}/>{r.name}</label>{selected && <label className="block space-y-1">{t("Required units")}<input className={field} type="number" min={1} max={r.capacity} value={selected.units} onChange={(e) => change({ resources: draft.resources.map((s) => s.resource_id === r.id ? { ...s, units: Number(e.target.value) } : s) })}/></label>}</div>;
      })}</fieldset>
      </div></details>
      </div>
      <div role="tabpanel" id={`${panelId}-hours`} aria-labelledby={`${panelId}-tab-hours`} data-service-panel="hours" hidden={tab !== "hours"} className="space-y-4">
      <fieldset className="space-y-3"><legend className="font-medium">{t("Schedule")}</legend>
        {draft.schedule.map((row, i) => <details className="rounded-md border border-border p-3" key={row.id ?? `new-${i}`} data-schedule-row={i} open={row.id ? undefined : true}>
          <summary className="cursor-pointer break-words font-medium">{row.on_date ?? days[row.weekday ?? 1]} · {hhmm(row.start_minute)}{row.timing_kind === "window" && `–${hhmm(row.end_minute ?? 1080)}`} · {row.duration_minutes ?? data.service.duration_minutes} {t("min")} · {draft.booking_mode === "individual" ? t("Individual per professional") : row.capacity_rule === "unlimited" || (row.capacity_rule === "inherit" && draft.booking_mode === "collective_unlimited") ? t("No automatic limit") : row.capacity_rule === "limited" ? row.capacity_limit : draft.service_capacity}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="block space-y-1">{t("When")}<select aria-label={t("When")} className={field} data-config-field="on_date" value={row.on_date ? "date" : "weekly"} onChange={(e) => rowChange(i, e.target.value === "date" ? { on_date: day, weekday: null } : { on_date: null, weekday: 1 })}><option value="weekly">{t("Every week")}</option><option value="date">{t("Only on this date")}</option></select></label>
          {row.on_date ? <label className="block space-y-1">{t("Date")}<input className={field} type="date" data-config-field="on_date" value={row.on_date} onChange={(e) => rowChange(i, { on_date: e.target.value })}/></label>
            : <label className="block space-y-1">{t("Day of the week")}<select aria-label={t("Day of the week")} className={field} value={row.weekday ?? 1} onChange={(e) => rowChange(i, { weekday: Number(e.target.value) })}>{days.map((label, n) => <option key={label} value={n}>{label}</option>)}</select></label>}
          <label className="block space-y-1">{t("Time or range")}<select aria-label={t("Time or range")} className={field} value={row.timing_kind} onChange={(e) => rowChange(i, { timing_kind: e.target.value as HorarioDoServico["timing_kind"], end_minute: e.target.value === "window" ? Math.min(1440, row.start_minute + 120) : null })}><option value="fixed">{t("Fixed time")}</option><option value="window">{t("Service window")}</option></select></label>
          <label className="block space-y-1">{t("Start")}<input className={field} type="time" value={hhmm(row.start_minute)} onChange={(e) => rowChange(i, { start_minute: minute(e.target.value) })}/></label>
          {row.timing_kind === "window" && <label className="block space-y-1">{t("End of window")}<input className={field} type="time" value={hhmm(row.end_minute ?? 1080)} onChange={(e) => rowChange(i, { end_minute: minute(e.target.value) })}/></label>}
          <label className="block space-y-1">{t("Different duration at this time (min)")}<input className={field} type="number" min={5} max={1440} data-config-field="duration_minutes" value={row.duration_minutes ?? ""} placeholder={String(data.service.duration_minutes)} onChange={(e) => rowChange(i, { duration_minutes: Number(e.target.value) || null })}/></label>
          {draft.booking_mode !== "individual" && <><label className="block space-y-1">{t("Capacity at this time")}<select aria-label={t("Capacity at this time")} className={field} data-config-field="capacity_rule" value={row.capacity_rule} onChange={(e) => rowChange(i, { capacity_rule: e.target.value as HorarioDoServico["capacity_rule"], capacity_limit: e.target.value === "limited" ? 1 : null })}><option value="inherit">{t("Use the service rule")}</option><option value="limited">{t("Set a limit for this time")}</option><option value="unlimited">{t("No automatic limit at this time")}</option></select></label>
            {row.capacity_rule === "limited" && <label className="block space-y-1">{t("Limit at this time")}<input className={field} type="number" min={1} data-config-field="capacity_limit" value={row.capacity_limit ?? ""} onChange={(e) => rowChange(i, { capacity_limit: Number(e.target.value) || null })}/></label>}</>}
          <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => change({ schedule: [...draft.schedule, { ...row, id: undefined, weekday: row.weekday == null ? null : (row.weekday + 1) % 7 }] })}>{t("Copy time")}</Button><Button type="button" variant="ghost" onClick={() => change({ schedule: draft.schedule.filter((_, n) => n !== i) })}>{t("Remove")}</Button></div>
        </div></details>)}
        <Button type="button" variant="outline" onClick={() => change({ schedule: [...draft.schedule, { ...NEW_ROW }] })}>{t("Add time")}</Button>
      </fieldset>
      </div>
      <div role="tabpanel" id={`${panelId}-google`} aria-labelledby={`${panelId}-tab-google`} data-service-panel="google" hidden={tab !== "google"} className="space-y-4">
      <fieldset className="space-y-2"><legend className="font-medium">{t("Google publishing")}</legend><select aria-label={t("Publishing destination")} className={field} data-config-field="service_publication_mode" value={draft.service_publication_mode} onChange={(e) => change({ service_publication_mode: e.target.value as Config["service_publication_mode"], destination_calendar_id: null })}><option value="none">{t("CRM only")}</option><option value="service">{t("Service's shared calendar")}</option><option value="professional">{t("Chosen professional's calendar")}</option></select>
        {draft.service_publication_mode === "service" && <label className="block space-y-1">{t("Destination calendar")}<select aria-label={t("Destination calendar")} className={field} data-config-field="destination_calendar_id" value={draft.destination_calendar_id ?? ""} onChange={(e) => change({ destination_calendar_id: e.target.value || null })}><option value="">{t("Choose a calendar")}</option>{draft.destination_calendar_id && !data.calendars.some((c) => c.id === draft.destination_calendar_id && c.can_write && c.available) && <option data-config-field="destination_calendar_id" value={draft.destination_calendar_id}>{data.calendars.find((c) => c.id === draft.destination_calendar_id)?.name ?? t("Destination calendar")} · {t("Not available")}</option>}{data.calendars.filter((c) => c.can_write && c.available).map((c) => <option key={c.id} value={c.id}>{c.name} · {c.account_email}</option>)}</select></label>}
        <p className="text-sm text-text-muted">{t("Bookings already published keep their destination. A CRM booking doesn't prove Google publishing.")}</p>
        <p>{t("Calendars that block this service")}</p><p className="text-sm text-text-muted">{t("Capacity is per service. Sharing a calendar doesn't create a global limit.")}</p>{data.calendars.filter((c) => draft.calendar_sources.includes(c.id)).map((c) => <label className="flex items-start gap-2" key={c.id}><input type="checkbox" checked onChange={() => change({ calendar_sources: toggle(draft.calendar_sources, c.id) })}/><span className="min-w-0 break-words">{c.name}<small className="block text-text-muted">{c.account_email}{(!c.can_read || !c.available) && ` · ${t("Not available")}`}</small></span></label>)}
        <details><summary className="cursor-pointer py-2">{t("Other available calendars")}</summary><div className="space-y-3 py-2">{data.calendars.filter((c) => c.can_read && c.available && !draft.calendar_sources.includes(c.id)).map((c) => <label className="flex items-start gap-2" key={c.id}><input type="checkbox" checked={false} onChange={() => change({ calendar_sources: toggle(draft.calendar_sources, c.id) })}/><span className="min-w-0 break-words">{c.name}<small className="block text-text-muted">{c.account_email}</small></span></label>)}</div></details>
      </fieldset>
      </div>
      <Button type="submit" hidden={tab === "blocks"} disabled={busy}>{busy ? t("Saving…") : t("Save schedule")}</Button>
      </fieldset>
    </form>
    {message && <p role="status" className="break-words rounded-md bg-surface-elevated p-3">{message}</p>}
    <div data-service-panel="hours" hidden={tab !== "hours"} className="space-y-2 border-t pt-3"><h3 className="font-medium">{t("Check saved times")}</h3><label className="block space-y-1">{t("Date")}<input className={field} type="date" value={day} onChange={(e) => setDay(e.target.value)}/></label><Button disabled={busy} variant="outline" onClick={() => void execute(async () => {
      await apiClient.post("/api/v1/agenda/servicos", { action: "refresh", event_type_id: typeId });
      const start = new Date(`${day}T00:00:00Z`), de = new Date(start.getTime() - 14 * 3600000), ate = new Date(start.getTime() + 38 * 3600000);
      const result = (await apiClient.get<{ data: Data }>(`/api/v1/agenda/servicos?event_type_id=${typeId}&de=${encodeURIComponent(de.toISOString())}&ate=${encodeURIComponent(ate.toISOString())}`)).data;
      setPreview((result.preview?.availability ?? []).filter((s) => diaLocalISO(new Date(s.starts_at), draft.service_timezone) === day));
    })}>{t("Refresh sources and check")}</Button>
      {preview && <ul aria-label={t("Time slot preview")}>{preview.map((s) => <li key={s.starts_at} className="border-b py-2">{new Date(s.starts_at).toLocaleString(locale, { timeZone: draft.service_timezone })} · {s.available ? t("Available") : t(MOTIVOS_DO_SERVICO[s.reason ?? ""] ?? "Not available")}{s.available && ` · ${s.duration_minutes} ${t("min")} · ${s.booking_mode === "individual" ? t("Individual per professional") : s.capacity_limit == null ? t("No automatic limit") : `${s.remaining_capacity} ${t("spots left")}`}`}</li>)}{preview.length === 0 && <li>{t("No time slots scheduled in this period.")}</li>}</ul>}
    </div>
    <div role="tabpanel" id={`${panelId}-blocks`} aria-labelledby={`${panelId}-tab-blocks`} data-service-panel="blocks" hidden={tab !== "blocks"} className="space-y-4">
    <form className="space-y-2 border-t pt-3" onChange={() => setBlockImpact(null)} onSubmit={(e) => { e.preventDefault(); const values = new FormData(e.currentTarget); void execute(async () => {
      const input = { operation_key: blockKey, scope_kind: blockScope,
        ...(blockScope === "service" ? { event_type_id: typeId } : blockScope === "professional" ? { owner_user_id: blockTarget } : { resource_id: blockTarget }),
        starts_at: instanteLocal(values.get("block_start")), ends_at: instanteLocal(values.get("block_end")), reason: values.get("block_reason"), publish_google: blockPublication && blockScope === "service" };
      const signature = JSON.stringify(input);
      if (blockImpact?.signature !== signature) {
        const preview = await apiClient.post<{ data: { existing_reservations_preserved: number } }>("/api/v1/agenda/servicos", { action: "block_preview", input });
        setBlockImpact({ signature, count: preview.data.existing_reservations_preserved }); return;
      }
      const result = await apiClient.post<{ data: { existing_reservations_preserved: number } }>("/api/v1/agenda/servicos", { action: "block", input });
      setBlockKey(randomId()); setBlockImpact(null); await load(true); setMessage(`${t("Block saved. Existing bookings kept:")} ${result.data.existing_reservations_preserved}`);
    }); }}><h3 className="font-medium">{t("Block new bookings")}</h3><p className="text-sm">{t("The block prevents new bookings in the chosen scope. It doesn't cancel bookings or send messages.")}</p>
      <label className="block space-y-1">{t("Block scope")}<select aria-label={t("Block scope")} className={field} value={blockScope} onChange={(e) => { setBlockScope(e.target.value); setBlockTarget(""); setBlockPublication(false); }}><option value="service">{t("Only this service")}</option><option value="professional">{t("Professional in all services")}</option><option value="resource">{t("Resource in all services")}</option></select></label>
      {blockScope !== "service" && <select aria-label={t("Block target")} className={field} required value={blockTarget} onChange={(e) => setBlockTarget(e.target.value)}><option value="">{t("Choose")}</option>{(blockScope === "professional" ? pessoas.map((p) => ({ id: p.id, name: p.nome })) : data.resources).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
      <div className="grid gap-2 sm:grid-cols-2"><label className="block space-y-1">{t("Starts at")}<input name="block_start" className={field} required type="datetime-local"/></label><label className="block space-y-1">{t("Ends at")}<input name="block_end" className={field} required type="datetime-local"/></label></div>
      <p className="text-xs text-text-muted">{t("Service time zone")}: {draft.service_timezone}</p>
      <label className="block space-y-1">{t("Reason")}<input name="block_reason" className={field} required maxLength={300}/></label>
      {blockScope === "service" && draft.service_publication_mode === "service" && <label className="flex gap-2"><input type="checkbox" checked={blockPublication} onChange={(e) => setBlockPublication(e.target.checked)}/>{t("Also publish to this service's calendar")}</label>}
      {blockImpact && <p role="status">{t("Existing bookings in this scope:")} {blockImpact.count}. {t("They will be kept. The count is checked again when applying.")}</p>}
      <Button type="submit" disabled={busy}>{t(blockImpact ? "Apply block to the scope above" : "Check block scope")}</Button>
    </form>
    <ul aria-label={t("Active blocks")}>{data.blocks.filter((b) => b.scope_kind !== "service" || b.event_type_id === typeId).map((b) => <li className="flex flex-wrap items-center justify-between gap-2 border-b py-2" key={b.id}><span>{t(b.scope_kind === "service" ? "Only this service" : b.scope_kind === "professional" ? "Professional in all services" : "Resource in all services")} · {b.scope_kind === "professional" ? pessoas.find((p) => p.id === b.owner_user_id)?.nome : b.scope_kind === "resource" ? data.resources.find((r) => r.id === b.resource_id)?.name : name} · {new Date(b.starts_at).toLocaleString(locale, { timeZone: draft.service_timezone })} · {b.reason}</span><Button variant="outline" disabled={busy} onClick={() => void execute(async () => { await apiClient.post("/api/v1/agenda/servicos", { action: "unblock", input: { archive_id: b.id, expected_revision: b.revision } }); await load(true); })}>{t("Remove block")}</Button></li>)}</ul>
    <details className="rounded-md border border-border p-3"><summary className="cursor-pointer font-medium">{t("Manage resources")}</summary><div className="mt-3 space-y-3">
    <form className="space-y-2 border-t pt-3" onSubmit={(e) => { e.preventDefault(); const values = new FormData(e.currentTarget); void execute(async () => {
      await apiClient.post("/api/v1/agenda/servicos", { action: "resource", input: { name: values.get("resource_name"), capacity: Number(values.get("resource_capacity")) } }); await load(true);
    }); }}><h3 className="font-medium">{t("Register resource")}</h3><div className="grid gap-2 sm:grid-cols-3"><label className="block space-y-1">{t("Resource name")}<input className={field} name="resource_name" required minLength={2}/></label><label className="block space-y-1">{t("Available units")}<input className={field} type="number" name="resource_capacity" required min={1} defaultValue={1}/></label><Button type="submit" disabled={busy}>{t("Add resource")}</Button></div></form>
    {data.resources.map((r) => <form key={`${r.id}:${r.revision}`} className="grid gap-2 rounded-md border p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); const values = new FormData(e.currentTarget); void execute(async () => {
      await apiClient.post("/api/v1/agenda/servicos", { action: "resource", input: { id: r.id, expected_revision: r.revision, name: values.get("name"), capacity: Number(values.get("capacity")), is_active: values.get("active") === "on" } }); await load(true);
    }); }}><label className="block space-y-1">{t("Resource name")}<input className={field} name="name" defaultValue={r.name} minLength={2} required/></label><label className="block space-y-1">{t("Available units")}<input className={field} type="number" min={1} name="capacity" defaultValue={r.capacity} required/></label><div className="flex items-center gap-2"><label className="flex gap-2"><input type="checkbox" name="active" defaultChecked={r.is_active}/>{t("Active")}</label><Button type="submit" variant="outline" disabled={busy}>{t("Save resource")}</Button></div></form>)}
    </div></details>
    </div>
  </section>;
}
