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

const DIAS: DiaDaSemana[] = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];

export function AbaConfiguracoes({ configuracao: c, somenteLeitura, onMudar }: Props) {
  const t = useT();
  const rotulos = { seg: t("Mon"), ter: t("Tue"), qua: t("Wed"), qui: t("Thu"), sex: t("Fri"), sab: t("Sat"), dom: t("Sun") };

  return (
    <div className="h-full overflow-y-auto bg-bg">
      <fieldset disabled={somenteLeitura} className="mx-auto max-w-3xl space-y-6 p-6">
        <Secao icone={<Lightning size={16} aria-hidden />} titulo={t("Enrollment")}>
          <p className="text-sm text-text-muted">{t("Enroll each deal in the Enrollments and activity tab. Tags don't enroll automatically; there's no integration with an email validator.")}</p>
          <Label htmlFor="tag-segmento">{t("Segment identifier (optional)")}</Label>
          <Input id="tag-segmento" value={c.tagDoSegmento} onChange={(e) => onMudar({ ...c, tagDoSegmento: e.target.value })} maxLength={80} />
        </Secao>
        <Secao icone={<EnvelopeSimple size={16} aria-hidden />} titulo={t("Sender")}>
          <p className="text-sm text-text-muted">{t("Sending uses the installation's email transport. Replies go to the deal owner when they have an email on file.")}</p>
          <Label htmlFor="limite">{t("Limit for this sequence every 24 hours")}</Label>
          <Input id="limite" type="number" min={1} max={10000} value={c.limiteDiarioPorCaixa} className="w-32" onChange={(e) => onMudar({ ...c, limiteDiarioPorCaixa: Number(e.target.value) })} />
          <p className="text-xs text-text-muted">{t("The installation's cap also applies. Attempts count toward the limit; once it's reached, the queue waits and checks again.")}</p>
        </Secao>

        <Secao icone={<Clock size={16} aria-hidden />} titulo={t("Sending window")}>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <Label htmlFor="inicio">{t("Of")}</Label>
              <Input
                id="inicio"
                type="time"
                value={c.janela.inicio}
                className="w-32"
                onChange={(e) => onMudar({ ...c, janela: { ...c.janela, inicio: e.target.value } })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fim">{t("Until")}</Label>
              <Input
                id="fim"
                type="time"
                value={c.janela.fim}
                className="w-32"
                onChange={(e) => onMudar({ ...c, janela: { ...c.janela, fim: e.target.value } })}
              />
            </div>
            <div className="space-y-2"><Label htmlFor="fuso">{t("Time zone")}</Label><Input id="fuso" value={c.fuso} onChange={(e) => onMudar({ ...c, fuso: e.target.value })} /></div>
          </div>
          <div className="space-y-2">
            <Label>{t("Days of the week")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {DIAS.map((dia) => {
                const ativo = c.janela.dias.includes(dia);
                return (
                  <button
                    key={dia}
                    type="button"
                    aria-pressed={ativo}
                    onClick={() =>
                      onMudar({
                        ...c,
                        janela: {
                          ...c.janela,
                          dias: ativo ? c.janela.dias.filter((d) => d !== dia) : [...c.janela.dias, dia],
                        },
                      })
                    }
                    className={cn(
                      "h-9 w-12 rounded-md border text-sm transition",
                      ativo
                        ? "border-accent bg-accent text-accent-foreground"
                        : "border-border bg-surface text-text-muted hover:border-accent",
                    )}
                  >
                    {rotulos[dia]}
                  </button>
                );
              })}
            </div>
          </div>
        </Secao>

        <Secao icone={<StopCircle size={16} aria-hidden />} titulo={t("When the sequence stops")}>
          <Linha id="descadastro" rotulo={t("When the recipient unsubscribes")} ajuda={t("Unsubscribing stops all sequences for this contact in this company.")} marcado travado onMudar={() => {}} />
          <Linha id="ganho-perdido" rotulo={t("When the card moves to won or lost")} ajuda={t("Checked before running the next step.")} marcado={c.paradas.ganhoOuPerdido} onMudar={(v) => onMudar({ ...c, paradas: { ...c.paradas, ganhoOuPerdido: v } })} />
          <p className="text-xs text-text-muted">{t("This module doesn't detect replies or bounces from the provider. Manual removal is in the Enrollments and activity tab.")}</p>
        </Secao>
      </fieldset>
    </div>
  );
}

function Secao({
  icone,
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
          {icone}
        </span>
        {titulo}
      </h2>
      {children}
    </Card>
  );
}

function Linha({
  id,
  rotulo,
  ajuda,
  marcado,
  travado,
  onMudar,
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
        <Label htmlFor={id}>{rotulo}</Label>
        <p className="text-xs text-text-muted">{ajuda}</p>
      </div>
      <Switch id={id} checked={marcado || !!travado} disabled={travado} onCheckedChange={onMudar} />
    </div>
  );
}
