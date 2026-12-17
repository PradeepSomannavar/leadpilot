"use client";
import * as React from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { PHONE_ADDRESS_BOOK_SOURCE } from "@/lib/leads/contact-source";
import { DEFAULT_TIME_ZONE } from "@/lib/time/time-zones";

export interface BusinessHoursValue {
  timezone: string;
  start: string;
  end: string;
  weekdays: number[];
  /**
   * Out-of-hours notice (#1926) — fixed text sent IMMEDIATELY when the
   * customer writes outside the window, once per contact per closed period. …
   */
  notice?: string | null;
  /**
   * CUSTOM national-holiday notice (#3877) — the key is optional: when blank,
   * the holiday uses the `notice` above, with no new text.
   */
  notice_feriado?: string | null;
  /**
   * "Do not serve on national holidays" (#3877, decision doc 316 A). Disabled
   * by default (absent = `false`):
   */
  fechado_em_feriado_nacional?: boolean;
}

export interface TriggerValue {
  events: ("message")[];
  filters: {
    ignore_groups: boolean;
    ignore_self: boolean;
    keyword_regex: string | null;
    business_hours: BusinessHoursValue | null;
    /**
     * Agent AUDIENCE (#3722). `include_` = serves only those who match;
     * `exclude_` = does not serve those who match, and exclusion takes precedence.
     */
    include_tags?: string[];
    exclude_tags?: string[];
    include_pipeline_ids?: string[];
    exclude_pipeline_ids?: string[];
    /** Contact source (`contacts.source`) — e.g. `prospecting`, `whatsapp`. */
    include_sources?: string[];
    exclude_sources?: string[];
  };
  concurrency: "one_per_conversation" | "one_per_contact";
}

interface Props {
  value: TriggerValue;
  onChange: (v: TriggerValue) => void;
  disabled?: boolean;
  organizationTimezone?: string;
  /**
   * The organization's pipelines, so the audience can be selected by PIPELINE. Passed as a prop
   * for the same reason as scope selection (the page is already a server component) …
   */
  funis?: readonly { id: string; name: string }[];
}

/** Labels entered as a list: split on commas, remove empty and duplicate values. */
function listLabels(text: string): string[] {
  const vistas = new Set<string>();
  const saida: string[] = [];
  for (const crua of text.split(",")) {
    const name = crua.trim();
    if (name === "") continue;
    const key = name.toLowerCase();
    if (vistas.has(key)) continue;
    vistas.add(key);
    saida.push(name);
  }
  return saida;
}

/**
 * Field for comma-separated labels. The entered TEXT lives here, and the
 * list is sent to the parent on every keystroke:
 */
function LabelsField({
  id,
  valor: value,
  onChange,
  placeholder,
  disabled,
}: {
  id: string;
  valor: readonly string[];
  onChange: (list: string[]) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const [text, setText] = React.useState(() => value.join(", "));
// The parent can replace the list externally ("Discard changes" restores
  // the saved value):
  const displayValue =
    JSON.stringify(listLabels(text)) === JSON.stringify(value)
      ? text
      : value.join(", ");
  return (
    <Input
      id={id}
      value={displayValue}
      onChange={(e) => {
        setText(e.target.value);
        onChange(listLabels(e.target.value));
      }}
      placeholder={placeholder}
      disabled={disabled}
      spellCheck={false}
    />
  );
}

/**
 * Pipeline checklist — the audience's "only these" / "not these" (#3722).
 * Deliberately no `t()` here:
 */
function PipelineList({
  id,
  rotulo: label,
  ajuda: helpText,
  funis: pipelines,
  selecionados: selected,
  onChange,
  disabled,
}: {
  id: string;
  rotulo: string;
  ajuda: string;
  funis?: readonly { id: string; name: string }[];
  selecionados: readonly string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  if (!pipelines || pipelines.length === 0) return null;
  const checkedItems = new Set(selected);
  return (
    <div className="space-y-1" id={id}>
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-2">
        {pipelines.map((f) => {
          const marcado = checkedItems.has(f.id);
          return (
            <label
              key={f.id}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-border/60 px-2 py-1 text-xs"
            >
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-primary"
                checked={marcado}
                disabled={disabled}
                aria-label={f.name}
                onChange={() =>
                  onChange(
                    marcado ? selected.filter((x) => x !== f.id) : [...selected, f.id],
                  )
                }
              />
              {f.name}
            </label>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{helpText}</p>
    </div>
  );
}

/**
 * Sources offered by the screen: those in the contact list's source filter
 * (`app/app/contacts/_client.tsx`) plus `prospecting`, for contacts created from a …
 */
const OFFERED_SOURCES = [
  "whatsapp",
  "prospecting",
  "site",
  "meta_ads",
  "google_ads",
  "manual",
  "import_csv",
  PHONE_ADDRESS_BOOK_SOURCE,
  "nuvemshop",
] as const;

function sourceLabel(source: string, t: (text: string) => string): string {
  switch (source) {
    case "whatsapp":
      return t("Came through WhatsApp");
    case "prospecting":
      return t("Prospecting");
    case "site":
      return t("Website (landing page)");
    case "meta_ads":
      return t("Meta ad");
    case "google_ads":
      return t("Google ad");
    case "manual":
      return t("Manual");
    case "import_csv":
      return t("Imported (CSV)");
    case PHONE_ADDRESS_BOOK_SOURCE:
      return t("Phone contacts");
    case "nuvemshop":
      return "Nuvemshop";
    default:
      return source;
  }
}

/**
 * Source checklist — the audience's "only these" / "not these".
 */
function SourceList({
  id,
  rotulo: label,
  ajuda: helpText,
  selecionados: selected,
  onChange,
  disabled,
}: {
  id: string;
  rotulo: string;
  ajuda: string;
  selecionados: readonly string[];
  onChange: (origens: string[]) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const checkedItems = new Set(selected.map((o) => o.toLowerCase()));
  const conhecidas: readonly string[] = OFFERED_SOURCES;
  const extras = selected.filter((o) => !conhecidas.includes(o.toLowerCase()));
  const options = [...conhecidas, ...extras];
  return (
    <div className="space-y-1" id={id}>
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-2">
        {options.map((origem) => {
          const marcado = checkedItems.has(origem.toLowerCase());
          const name = sourceLabel(origem, t);
          return (
            <label
              key={origem}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-border/60 px-2 py-1 text-xs"
            >
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-primary"
                checked={marcado}
                disabled={disabled}
                aria-label={name}
                onChange={() =>
                  onChange(
                    marcado
                      ? selected.filter((x) => x.toLowerCase() !== origem.toLowerCase())
                      : [...selected, origem],
                  )
                }
              />
              {name}
            </label>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{helpText}</p>
    </div>
  );
}

const WEEKDAYS = [
  { id: 0, label: "Sun" },
  { id: 1, label: "Mon" },
  { id: 2, label: "Tue" },
  { id: 3, label: "Wed" },
  { id: 4, label: "Thu" },
  { id: 5, label: "Fri" },
  { id: 6, label: "Sat" },
];

export function TriggerEditor({ value, onChange, disabled, organizationTimezone, funis: pipelines }: Props) {
  const t = useT();
  const defaultTimezone = organizationTimezone ?? DEFAULT_TIME_ZONE;

  function patchFilters(p: Partial<TriggerValue["filters"]>) {
    onChange({ ...value, filters: { ...value.filters, ...p } });
  }

  const bh = value.filters.business_hours;

  function setBhEnabled(enabled: boolean) {
    patchFilters({
      business_hours: enabled
        ? bh ?? {
            timezone: defaultTimezone,
            start: "08:00",
            end: "20:00",
            weekdays: [1, 2, 3, 4, 5],
          }
        : null,
    });
  }

  function patchBh(p: Partial<BusinessHoursValue>) {
    if (!bh) return;
    patchFilters({ business_hours: { ...bh, ...p } });
  }

  function toggleWeekday(d: number) {
    if (!bh) return;
    const has = bh.weekdays.includes(d);
    const next = has ? bh.weekdays.filter((x) => x !== d) : [...bh.weekdays, d].sort();
    patchBh({ weekdays: next });
  }

  return (
    <div className="space-y-4">
      <div>
        <Label>{t("What makes it respond")}</Label>
        <div className="mt-1 flex flex-wrap gap-2">
          {(["message"] as const).map((ev) => {
            const checked = value.events.includes(ev);
            return (
              <label
                key={ev}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-border/60 px-2 py-1 text-xs"
              >
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-primary"
                  checked={checked}
                  onChange={() =>
                    onChange({
                      ...value,
                      events: checked
                        ? (value.events.filter((e) => e !== ev) as TriggerValue["events"])
                        : ([...value.events, ev] as TriggerValue["events"]),
                    })
                  }
                  disabled={disabled}
                />
                {/* `message` is the event's wire name; the UI describes what it
                    means to the reader. */}
                {ev === "message" ? t("A new message from the client") : ev}
              </label>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex items-center gap-2">
          <Switch
            checked={value.filters.ignore_groups}
            onCheckedChange={(v) => patchFilters({ ignore_groups: v })}
            disabled={disabled}
            id="ignore_groups"
          />
          <Label htmlFor="ignore_groups">{t("Don't respond in groups")}</Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            checked={value.filters.ignore_self}
            onCheckedChange={(v) => patchFilters({ ignore_self: v })}
            disabled={disabled}
            id="ignore_self"
          />
          <Label htmlFor="ignore_self">{t("Don't respond to messages sent from your own number")}</Label>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="keyword_regex">{t("Only respond when the message is about something specific (optional)")}</Label>
        <Input
          id="keyword_regex"
          value={value.filters.keyword_regex ?? ""}
          onChange={(e) =>
            patchFilters({ keyword_regex: e.target.value.trim() === "" ? null : e.target.value })
          }
          placeholder={t("E.g.: order|status|quote")}
          disabled={disabled}
          spellCheck={false}
        />
        <p className="text-xs text-muted-foreground">
          {t(
            "Leave it blank for the agent to respond to everything. If filled in, it only kicks in when the message contains one of these words — separate them with a vertical bar (|). Accepts regular expressions, for those who already know them.",
          )}
        </p>
      </div>

      {/* AGENT AUDIENCE (#3722) — whom this agent serves on the SAME number
          where another serves everyone else. Alongside the keyword filter
          because it belongs to the same family: an ENTRY rule. The difference is
          that it checks the CONTACT (tags and open-deal pipelines), not message
          text — allowing a sales agent and a customer-service agent
          to share the number. */}
      <div className="space-y-3 rounded-md border border-border/60 p-3">
        <div>
          <Label>{t("Agent audience")}</Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "When blank, it serves everyone. When filled in, it only serves those who meet ALL the criteria — and anyone with a \"don't serve\" item is left out even if they meet the \"serve\" ones.",
            )}
          </p>
        </div>

        <div className="space-y-1">
          <Label htmlFor="include_tags">{t("Only serve those with these tags")}</Label>
          <LabelsField
            id="include_tags"
            valor={value.filters.include_tags ?? []}
            onChange={(list) => patchFilters({ include_tags: list })}
            placeholder={t("E.g.: active customer, contract")}
            disabled={disabled}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="exclude_tags">{t("Don't serve those with these tags")}</Label>
          <LabelsField
            id="exclude_tags"
            valor={value.filters.exclude_tags ?? []}
            onChange={(list) => patchFilters({ exclude_tags: list })}
            placeholder={t("E.g.: active customer, contract")}
            disabled={disabled}
          />
        </div>

        <PipelineList
          id="include_pipeline_ids"
          rotulo={t("Only serve those in these pipelines")}
          ajuda={t("Being in a pipeline means having an OPEN deal in it. Someone who doesn't have a card yet isn't included in \"only these pipelines\".")}
          funis={pipelines}
          selecionados={value.filters.include_pipeline_ids ?? []}
          onChange={(ids) => patchFilters({ include_pipeline_ids: ids })}
          disabled={disabled}
        />
        <PipelineList
          id="exclude_pipeline_ids"
          rotulo={t("Don't serve those in these pipelines")}
          ajuda={t("Being in a pipeline means having an OPEN deal in it. Someone who doesn't have a card yet is NOT blocked by this list.")}
          funis={pipelines}
          selecionados={value.filters.exclude_pipeline_ids ?? []}
          onChange={(ids) => patchFilters({ exclude_pipeline_ids: ids })}
          disabled={disabled}
        />

        <SourceList
          id="include_sources"
          rotulo={t("Only serve those who came from these sources")}
          ajuda={t("The source is how the contact entered the CRM. When blank, any source works.")}
          selecionados={value.filters.include_sources ?? []}
          onChange={(origens) => patchFilters({ include_sources: origens })}
          disabled={disabled}
        />
        <SourceList
          id="exclude_sources"
          rotulo={t("Don't serve those who came from these sources")}
          ajuda={t("E.g.: check Prospecting so replies to a campaign stay with the agent that did the outreach.")}
          selecionados={value.filters.exclude_sources ?? []}
          onChange={(origens) => patchFilters({ exclude_sources: origens })}
          disabled={disabled}
        />

        <p className="text-xs text-muted-foreground">
          {t(
            "With two agents on this number, the first one in priority order that accepts the contact replies. If none accepts, the system doesn't reply: the message stays in the inbox for a person.",
          )}
        </p>
      </div>

      <div className="space-y-1">
        <Label>{t("How many conversations at once")}</Label>
        <Select
          value={value.concurrency}
          onValueChange={(v) => onChange({ ...value, concurrency: v as TriggerValue["concurrency"] })}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="one_per_conversation">{t("One at a time per conversation")}</SelectItem>
            <SelectItem value="one_per_contact">{t("One at a time per client")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2 rounded-md border border-border/60 p-3">
        <div className="flex items-center gap-2">
          <Switch
            checked={!!bh}
            onCheckedChange={setBhEnabled}
            disabled={disabled}
            id="bh_enabled"
          />
          <Label htmlFor="bh_enabled">{t("Only respond during business hours")}</Label>
        </div>
        {bh ? (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label htmlFor="bh_tz">{t("Time zone")}</Label>
                <Input
                  id="bh_tz"
                  value={bh.timezone}
                  onChange={(e) => patchBh({ timezone: e.target.value })}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bh_start">{t("Start")}</Label>
                <Input
                  id="bh_start"
                  type="time"
                  value={bh.start}
                  onChange={(e) => patchBh({ start: e.target.value })}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bh_end">{t("End")}</Label>
                <Input
                  id="bh_end"
                  type="time"
                  value={bh.end}
                  onChange={(e) => patchBh({ end: e.target.value })}
                  disabled={disabled}
                />
              </div>
            </div>
            <div>
              <Label className="mb-1 block">{t("Days")}</Label>
              <div className="flex flex-wrap gap-1">
                {WEEKDAYS.map((d) => {
                  const active = bh.weekdays.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleWeekday(d.id)}
                      disabled={disabled}
                      className={`rounded-md border px-2 py-1 text-xs ${
                        active
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border/60 text-muted-foreground"
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {t(d.label)}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Switch
                  checked={bh.fechado_em_feriado_nacional === true}
                  onCheckedChange={(v) => patchBh({ fechado_em_feriado_nacional: v })}
                  disabled={disabled}
                  id="bh_fechado_em_feriado_nacional"
                />
                <Label htmlFor="bh_fechado_em_feriado_nacional">{t("Don't serve on national holidays")}</Label>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "When on, a national holiday counts as a closed day: whoever writes gets the after-hours message and the agent replies on the next business day. When off, the holiday is a regular day.",
                )}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="bh_notice">{t("After-hours message (optional)")}</Label>
              <Textarea
                id="bh_notice"
                rows={3}
                maxLength={1000}
                value={bh.notice ?? ""}
                onChange={(e) => patchBh({ notice: e.target.value })}
                disabled={disabled}
                placeholder={t(
                  "E.g.: Our support runs Monday to Friday, 8 a.m. to 6 p.m. We've received your message and will reply during our next business hours.",
                )}
              />
              <p className="text-xs text-muted-foreground">
                {t(
                  "When the customer writes after hours, this message is sent right away — once per customer per closed period, and never to those who asked to stop. Leave blank to not send.",
                )}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="bh_notice_feriado">{t("National holiday message (optional)")}</Label>
              <Textarea
                id="bh_notice_feriado"
                rows={3}
                maxLength={1000}
                value={bh.notice_feriado ?? ""}
                onChange={(e) => patchBh({ notice_feriado: e.target.value })}
                disabled={disabled}
                placeholder={t(
                  "E.g.: Today is a national holiday and we're closed. We've received your message and will reply on the next business day.",
                )}
              />
              <p className="text-xs text-muted-foreground">
                {t(
                  "Sent instead of the message above when today is a national holiday. When blank, the usual message still applies.",
                )}
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
