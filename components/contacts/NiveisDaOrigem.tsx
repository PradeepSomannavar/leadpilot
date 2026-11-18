import { useT } from "@/hooks/i18n/useT";
import type { OrigemDoContato } from "@/lib/leads/origem-do-contato";

function NivelDaOrigem({ rotulo, valor }: { rotulo: string; valor: string | null }) {
  if (!valor) return null;
  return (
    <div>
      <dt className="text-xs uppercase text-muted-foreground">{rotulo}</dt>
      <dd className="mt-1 break-words">{valor}</dd>
    </div>
  );
}

export function NiveisDaOrigem({ origem }: { origem: OrigemDoContato }) {
  const t = useT();
  return (
    <>
      <NivelDaOrigem rotulo={t("Campaign")} valor={origem.campanha} />
      <NivelDaOrigem
        rotulo={origem.googleAds ? t("Ad group") : t("Ad set")}
        valor={origem.conjunto}
      />
      <NivelDaOrigem rotulo={t("Ad")} valor={origem.anuncio} />
      <NivelDaOrigem rotulo={t("Keyword")} valor={origem.palavraChave} />
      <NivelDaOrigem rotulo={t("Google Ads account")} valor={origem.contaGoogle} />
      <NivelDaOrigem rotulo={t("Placement")} valor={origem.posicionamento} />
      {origem.semPosicionamentoDeAnuncio && (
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
