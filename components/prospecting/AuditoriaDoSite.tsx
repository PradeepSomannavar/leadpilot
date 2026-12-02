"use client";

import { format } from "date-fns";

import { useT } from "@/hooks/i18n/useT";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import {
  descreverProblema,
  type ClasseDeSite,
  type ItemDoRaioX,
} from "@/lib/prospecting/site-classify";
import {
  montarEstrategia,
  rotuloDaClasse,
  rotuloDoItem,
  ROTULOS_DO_CHECKLIST,
  type OfertaDaCampanha,
} from "@/lib/prospecting/estrategia-site";

export interface AuditoriaDoSiteDados {
  classe: ClasseDeSite;
  problemas: string[];
  checklist: { tem: string[]; falta: string[]; inconclusivo?: boolean };
  provisorio?: boolean;
  verificado_em?: string;
}
export function AuditoriaDoSite({
  site,
  nota: note,
  numAvaliacoes: countEvaluations,
  temInstagram: hasInstagram,
  ofertas: offers,
  nicho: niche,
  status,
  sobrescritaVocabulario: overrideVocabulary,
}: {
  site: AuditoriaDoSiteDados;
  nota: number | null;
  numAvaliacoes: number | null;
  temInstagram: boolean;
  ofertas: OfertaDaCampanha[];
  nicho: string;
  status: string;
  sobrescritaVocabulario?: Record<string, string> | null;
}) {
  const t = useT();
  const locale = useLocaleDeData();
  const verifiedIn = site.verificado_em ? new Date(site.verificado_em) : null;
  const has: ItemDoRaioX[] = (site.checklist?.tem ?? []).filter((i): i is ItemDoRaioX => i in ROTULOS_DO_CHECKLIST);
  const missing: ItemDoRaioX[] = (site.checklist?.falta ?? []).filter((i): i is ItemDoRaioX => i in ROTULOS_DO_CHECKLIST);
  const strategy = montarEstrategia(
    {
      classe: site.classe,
      problemas: site.problemas,
      checklist: { tem: has, falta: missing },
      nota: note,
      numAvaliacoes: countEvaluations,
      temInstagram: hasInstagram,
      ofertas: offers,
      nicho: niche,
      sobrescritaVocabulario: overrideVocabulary ?? null,
      provisorio: site.provisorio ?? false,
      status,
      followUpsEnviados: 0,
    },
    t,
  );
  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      <div>
        <h4 className="font-medium">{t("Website audit")}</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          {rotuloDaClasse(site.classe, t)}
          {site.provisorio === true
            ? ` — ${t("verification pending, don't mention in outreach")}`
            : site.classe === "nao-medido"
              ? ` — ${t("not measured, don't mention in outreach")}`
              : ""}
        </p>
        {verifiedIn && !Number.isNaN(verifiedIn.getTime()) && (
          <p className="text-xs text-muted-foreground">
            {t("Checked on")} {format(verifiedIn, "P", { locale })}
          </p>
        )}
      </div>
      {site.problemas.length > 0 && (
        <ul className="list-disc space-y-1 pl-4 text-xs">
          {site.problemas.map((problem) => (
            <li key={problem}>{descreverProblema(problem, t)}</li>
          ))}
        </ul>
      )}
      {site.checklist?.inconclusivo === true && (
        <p className="text-xs text-muted-foreground">
          {t(
            "Checklist not measured: the page is built by JavaScript and the downloaded HTML doesn't contain the content. Don't mention these items.",
          )}
        </p>
      )}
      {(has.length > 0 || missing.length > 0) && (
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div>
            <h5 className="text-muted-foreground">{t("What the website already has")}</h5>
            <ul className="mt-1 space-y-0.5">
              {has.map((item) => (
                <li key={item}>+ {rotuloDoItem(item, t)}</li>
              ))}
            </ul>
          </div>
          <div>
            <h5 className="text-muted-foreground">{t("What the website is missing")}</h5>
            <ul className="mt-1 space-y-0.5">
              {missing.map((item) => (
                <li key={item}>− {rotuloDoItem(item, t)}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <div className="text-xs leading-relaxed">
        <h4 className="font-medium">{t("Outreach strategy")}</h4>
        <p className="mt-1">{strategy.cenario}</p>
        <p className="mt-1 text-muted-foreground">{strategy.angulo}</p>
        {strategy.complementar && <p className="mt-1">{strategy.complementar}</p>}
        {strategy.ganchos.length > 0 && (
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {strategy.ganchos.map((hook, i) => (
              <li key={i}>{hook}</li>
            ))}
          </ul>
        )}
        {strategy.objecoes.length > 0 && (
          <div className="mt-2">
            <h5 className="text-muted-foreground">{t("Objections and answers")}</h5>
            <ul className="mt-1 space-y-2">
              {strategy.objecoes.map((o) => (
                <li key={o.objecao}>
                  <span className="font-medium">“{o.objecao}”</span>
                  <br />
                  <span className="text-muted-foreground">{o.resposta}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {strategy.proximoPasso && (
          <p className="mt-2">
            <span className="font-medium">{t("Next step")}: </span>
            {strategy.proximoPasso}
          </p>
        )}
      </div>
    </div>
  );
}
