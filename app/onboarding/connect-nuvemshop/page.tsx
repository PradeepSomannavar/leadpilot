import { requireAuth } from "@/lib/auth/server";
import { ConnectNuvemshopClient } from "./_client";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export default async function ConnectNuvemshopPage() {
  const user = await requireAuth();
  const idioma = user.idioma;

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight">{translate("Connect Nuvemshop", idioma)}</h2>
        <p className="text-sm text-muted-foreground">
          {translate("Import orders, customers, and products from your Nuvemshop store.", idioma)}
        </p>
      </header>
      <ConnectNuvemshopClient />
    </div>
  );
}
