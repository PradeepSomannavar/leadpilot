"use client";

import { useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/i18n/useT";
import { SiteAudit } from "@/components/prospecting/SiteAudit";
import { describeProblem, type SiteClass } from "@/lib/prospecting/site-classify";
import { effectiveSite } from "@/lib/prospecting/site-effective";
import {
  scoreCandidate,
  classLabel,
  type LeadStrategy,
  type CampaignOffer,
  type Score,
} from "@/lib/prospecting/strategy-site";
import type { Prospect } from "@/lib/prospecting/schema";

const SEM_REDE: ReadonlySet<SiteClass> = new Set(["sem-site", "agregador"]);

export interface OutreachPreview {
  mensagem: string;
  estrategia: LeadStrategy;
  score: Score;
}

export function CandidateAudit({
  candidateId,
  data,
  ofertas,
  nicho,
  status,
  disabled,
  temAgente,
  sobrescritaVocabulario,
  onReanalisar,
  onPrevia,
}: {
  candidateId: string;
  data: Prospect;
  ofertas: CampaignOffer[];
  nicho: string;
  status: string;
  disabled: boolean;
  temAgente: boolean;
  sobrescritaVocabulario?: Record<string, string> | null;
  onReanalisar: (candidateId: string) => Promise<void>;
  onPrevia: (candidateId: string) => Promise<OutreachPreview | null>;
}) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const [previa, setPrevia] = useState<OutreachPreview | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erroDaPrevia, setErroDaPrevia] = useState<string | null>(null);
  const previaRef = useRef<HTMLDivElement | null>(null);
  const site = effectiveSite(data, new Date().toISOString());
  useEffect(() => {
    if (previa) previaRef.current?.scrollIntoView({ block: "nearest" });
  }, [previa]);
  if (!site) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">{t("To check")}</p>
        <Skeleton className="h-4 w-32" />
      </div>
    );
  }
  const temInstagram = /instagram/i.test((data.socials ?? []).join(","));
  const score = scoreCandidate(data.rating, data.reviews, site.classe, ofertas[0] ?? "site", site.provisorio ?? false, t);
  const rotulo = classLabel(site.classe, t);
  const veredito = [rotulo, ...site.problemas.slice(0, 2).map((p) => describeProblem(p, t))].join(" · ");
  const mostraMotivo = score.motivo !== rotulo && score.motivo.toLowerCase() !== rotulo.toLowerCase();
  const auditoria = (
    <SiteAudit
      site={data.site && !SEM_REDE.has(site.classe) ? site : { ...site, verificado_em: undefined }}
      nota={data.rating}
      numAvaliacoes={data.reviews}
      temInstagram={temInstagram}
      ofertas={ofertas}
      nicho={nicho}
      status={status}
      sobrescritaVocabulario={sobrescritaVocabulario}
    />
  );
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          Score {score.valor}
        </Badge>
        {mostraMotivo && (
          <span className="text-xs text-muted-foreground" title={score.motivo}>
            {score.motivo}
          </span>
        )}
      </div>
      <p className="truncate text-xs" title={veredito}>
        {veredito}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setPrevia(null);
          setErroDaPrevia(null);
          setAberto(true);
        }}
      >
        {t("View details")}
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Website audit")}</DialogTitle>
            <DialogDescription>{data.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm leading-relaxed">{auditoria}</div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => void onReanalisar(candidateId)}
            >
              {t("Reanalyze website")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || gerando || !temAgente}
              onClick={() => {
                setGerando(true);
                setErroDaPrevia(null);
                void onPrevia(candidateId)
                  .then(setPrevia)
                  .catch((erro: unknown) =>
                    setErroDaPrevia(
                      erro instanceof Error ? erro.message : t("We couldn't generate the preview."),
                    ),
                  )
                  .finally(() => setGerando(false));
              }}
            >
              {gerando ? t("Generating preview…") : t("Outreach preview")}
            </Button>
          </div>
          {!temAgente && (
            <p className="text-xs text-muted-foreground">
              {t("Choose the agent in step 2 to see the preview.")}
            </p>
          )}
          {erroDaPrevia && (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
            >
              {erroDaPrevia}
            </p>
          )}
          {previa && (
            <div ref={previaRef} className="rounded-md border p-3 text-xs leading-relaxed">
              <p className="whitespace-pre-wrap">{previa.mensagem}</p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
