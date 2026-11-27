"use client";

import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import type { ConfiguracaoDaCadencia, DiaDaSemana } from "@/lib/cadencias/tipos";
import { EnvelopeSimple, Lightning, StopCircle, Clock } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface Props {
  configuracao: ConfiguracaoDaCadencia;
  somenteLeitura: boolean;
  onMudar: (c: ConfiguracaoDaCadencia) => void;
}

const DAYS: DiaDaSemana[] = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];

export function AbaConfiguracoes({ configuracao: c, somenteLeitura: readOnly, onMudar: onChange }: Props) {
  const t = useT();
  const labels = { seg: t("Mon"), ter: t("Tue"), qua: t("Wed"), qui: t("Thu"), sex: t("Fri"), sab: t("Sat"), dom: t("Sun") };

  return (
    <div className="h-full overflow-y-auto bg-bg">
      <fieldset disabled={readOnly} className="mx-auto max-w-3xl space-y-6 p-6">
        <Section icone={<Lightning size={16} aria-hidden />} titulo={t("Enrollment")}>
          <p className="text-sm text-text-muted">{t("Enroll each deal in the Enrollments and activity tab. Tags don't enroll automatically; there's no integration with an email validator.")}</p>
          <Label htmlFor="tag-segmento">{t("Segment identifier (optional)")}</Label>
          <Input id="tag-segmento" value={c.tagDoSegmento} onChange={(e) => onChange({ ...c, tagDoSegmento: e.target.value })} maxLength={80} />
        </Section>
        <Section icone={<EnvelopeSimple size={16} aria-hidden />} titulo={t("Sender")}>
          <p className="text-sm text-text-muted">{t("Sending uses the installation's email transport. Replies go to the deal owner when they have an email on file.")}</p>
          <Label htmlFor="limite">{t("Limit for this sequence every 24 hours")}</Label>
          <Input id="limite" type="number" min={1} max={10000} value={c.limiteDiarioPorCaixa} className="w-32" onChange={(e) => onChange({ ...c, limiteDiarioPorCaixa: Number(e.target.value) })} />
          <p className="text-xs text-text-muted">{t("The installation's cap also applies. Attempts count toward the limit; once it's reached, the queue waits and checks again.")}</p>
        </Section>

        <Section icone={<Clock size={16} aria-hidden />} titulo={t("Sending window")}>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <Label htmlFor="inicio">{t("Of")}</Label>
              <Input
                id="inicio"
                type="time"
                value={c.janela.inicio}
                className="w-32"
                onChange={(e) => onChange({ ...c, janela: { ...c.janela, inicio: e.target.value } })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fim">{t("Until")}</Label>
              <Input
                id="fim"
                type="time"
                value={c.janela.fim}
                className="w-32"
                onChange={(e) => onChange({ ...c, janela: { ...c.janela, fim: e.target.value } })}
              />
            </div>
            <div className="space-y-2"><Label htmlFor="fuso">{t("Time zone")}</Label><Input id="fuso" value={c.fuso} onChange={(e) => onChange({ ...c, fuso: e.target.value })} /></div>
          </div>
          <div className="space-y-2">
            <Label>{t("Days of the week")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((day) => {
                const active = c.janela.dias.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onChange({
                        ...c,
                        janela: {
                          ...c.janela,
                          dias: active ? c.janela.dias.filter((d) => d !== day) : [...c.janela.dias, day],
                        },
                      })
                    }
                    className={cn(
                      "h-9 w-12 rounded-md border text-sm transition",
                      active
                        ? "border-accent bg-accent text-accent-foreground"
                        : "border-border bg-surface text-text-muted hover:border-accent",
                    )}
                  >
                    {labels[day]}
                  </button>
                );
              })}
            </div>
          </div>
        </Section>

        <Section icone={<StopCircle size={16} aria-hidden />} titulo={t("When the sequence stops")}>
          <SettingRow id="descadastro" rotulo={t("When the recipient unsubscribes")} ajuda={t("Unsubscribing stops all sequences for this contact in this company.")} marcado travado onMudar={() => {}} />
          <SettingRow id="ganho-perdido" rotulo={t("When the card moves to won or lost")} ajuda={t("Checked before running the next step.")} marcado={c.paradas.ganhoOuPerdido} onMudar={(v) => onChange({ ...c, paradas: { ...c.paradas, ganhoOuPerdido: v } })} />
          <p className="text-xs text-text-muted">{t("This module doesn't detect replies or bounces from the provider. Manual removal is in the Enrollments and activity tab.")}</p>
        </Section>
      </fieldset>
    </div>
  );
}

function Section({
  icone: icon,
  titulo,
  children,
}: {
  icone: React.ReactNode;
  titulo: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="space-y-4 p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-text">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-accent-soft text-accent">
          {icon}
        </span>
        {titulo}
      </h2>
      {children}
    </Card>
  );
}

function SettingRow({
  id,
  rotulo: label,
  ajuda: helpText,
  marcado,
  travado: locked,
  onMudar: onChange,
}: {
  id: string;
  rotulo: string;
  ajuda: string;
  marcado: boolean;
  travado?: boolean;
  onMudar: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs text-text-muted">{helpText}</p>
      </div>
      <Switch id={id} checked={marcado || !!locked} disabled={locked} onCheckedChange={onChange} />
    </div>
  );
}
