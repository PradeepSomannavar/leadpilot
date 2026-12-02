import { useT } from "@/hooks/i18n/useT";
import type { OrigemDoContato } from "@/lib/leads/origem-do-contato";

function LevelOfSource({ rotulo: label, valor: value }: { rotulo: string; valor: string | null }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs uppercase text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words">{value}</dd>
    </div>
  );
}

export function NiveisDaOrigem({ origem: source }: { origem: OrigemDoContato }) {
  const t = useT();
  return (
    <>
      <LevelOfSource rotulo={t("Campaign")} valor={source.campanha} />
      <LevelOfSource
        rotulo={source.googleAds ? t("Ad group") : t("Ad set")}
        valor={source.conjunto}
      />
      <LevelOfSource rotulo={t("Ad")} valor={source.anuncio} />
      <LevelOfSource rotulo={t("Keyword")} valor={source.palavraChave} />
      <LevelOfSource rotulo={t("Google Ads account")} valor={source.contaGoogle} />
      <LevelOfSource rotulo={t("Placement")} valor={source.posicionamento} />
      {source.semPosicionamentoDeAnuncio && (
        <div>
          <dt className="text-xs uppercase text-muted-foreground">
            {t("Placement")}
          </dt>
          <dd className="mt-1 text-sm text-muted-foreground">
            {t("The platform doesn't report the placement of each ad click.")}
          </dd>
        </div>
      )}
    </>
  );
}
