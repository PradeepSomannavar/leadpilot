import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";

// Supabase may be down during maintenance —
// this page cannot depend on it to determine which language to use.
const locale = IDIOMA_PADRAO;

export default function ServiceUnavailablePage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <Card className="w-full max-w-md p-8 text-center">
        <h1 className="text-2xl font-semibold">{translate("503 — Under maintenance", locale)}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {translate("We'll be back in a few minutes.", locale)}
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button asChild>
            <Link href="/">{translate("Back", locale)}</Link>
          </Button>
        </div>
      </Card>
    </main>
  );
}
