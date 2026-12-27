import { Card } from "@/components/ui/card";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { supportWriteError } from "@/lib/impersonate/support";
import { lockScreenContent } from "@/lib/schemas/settings";
import { createClient } from "@/lib/supabase/server";

import { LockScreenChoice } from "./_lock-screen-choice";

export async function LockScreenContent() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  if (error) {
    return (
      <Card className="p-4 text-sm" data-testid="tela-bloqueada-erro">
        {translate("I couldn't read this setting right now.", user.idioma)}
      </Card>
    );
  }

  return (
    <LockScreenChoice
      valorInicial={lockScreenContent(data?.settings)}
      podeEditar={activeOrg.role === "admin" && supportWriteError(user.support) === null}
    />
  );
}
