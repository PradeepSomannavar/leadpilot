import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";
import { AplicativoNoCelular } from "./_client";

export const dynamic = "force-dynamic";

/**
 * Instalar o sistema no celular (ADR-0006, fase F1).
 *
 * O servidor não sabe em que aparelho, navegador ou endereço a pessoa está —
 * tudo o que decide o passo a passo é lido no cliente, depois de montar.
 */
export default async function AplicativoPage() {
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <CabecalhoDaSubTela titulo={t("Mobile app")} idioma={user.idioma}>
        <p className="text-sm text-muted-foreground">
          {t("Install the system on your phone's home screen and receive alerts.")}
        </p>
      </CabecalhoDaSubTela>
      <AplicativoNoCelular />
    </div>
  );
}
