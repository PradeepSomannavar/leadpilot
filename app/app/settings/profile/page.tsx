import { SubpageHeader } from "@/components/settings/SubScreenHeader";
import { requireAuth } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { NO_LANGUAGE_PREFERENCE } from "@/lib/schemas/settings";
import { ProfileForm } from "./_form";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await requireAuth();
  const meta = user as unknown as {
    full_name: string | null;
    avatar_url: string | null;
    timezone?: string | null;
  };
  const idioma = user.idioma;
  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <SubpageHeader titulo={translate("Profile", idioma)} idioma={idioma}>
        <p className="text-sm text-muted-foreground">
          {translate("Personal information. You'll be able to change your email soon.", idioma)}
        </p>
      </SubpageHeader>
      <ProfileForm
        email={user.email}
        initialFullName={meta.full_name}
        initialAvatarUrl={meta.avatar_url}
        initialLocale={user.locale ? normalizeLanguage(user.locale) : NO_LANGUAGE_PREFERENCE}
        initialTimezone={meta.timezone ?? "America/Sao_Paulo"}
      />
    </div>
  );
}
