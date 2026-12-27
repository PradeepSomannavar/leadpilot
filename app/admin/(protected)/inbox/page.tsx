import { ChatCircle } from "@/lib/ui/icons";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";

export default async function AdminInboxIndexPage() {
  const { user } = await requirePlatformAdmin();
  const idioma = normalizeLanguage((user.user_metadata?.locale as string | undefined) ?? null);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-muted-foreground">
      <ChatCircle size={40} weight="duotone" className="opacity-40" aria-hidden />
      <p className="text-sm font-medium">{translate("Select a conversation to view", idioma)}</p>
      <p className="max-w-xs text-xs opacity-70">
        {translate(
          "Read-only mode. Use “Impersonate” to reply as the tenant's agent.",
          idioma,
        )}
      </p>
    </div>
  );
}
