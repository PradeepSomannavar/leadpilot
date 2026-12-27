"use client";

import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { useSystemVersion } from "@/hooks/system/useSystemVersion";
import { markdownToPlainText } from "@/lib/system/changelog";

const MANUAL = "https://github.com/PradeepSomannavar/leadpilot/blob/main/docs/runbooks/manual-docker-updates.md";

export function UpdatePanel() {
  const t = useT();
  const { data, isError } = useSystemVersion();
  const attention = data?.notes?.requires_attention ?? [];
  const sections = data?.notes?.sections ?? [];

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 pb-6 pt-4">
      <Card className="gap-3 p-5">
        <h2 className="font-semibold">{t("Manual Docker updates")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Updates and rollbacks are performed on the server by the installation owner.")}
        </p>
        <a className="w-fit text-sm font-medium underline underline-offset-4" href={MANUAL}>
          {t("Read the deployment instructions")}
        </a>
      </Card>
      <Card className="gap-3 p-5">
        <h2 className="font-semibold">{t("Version")}</h2>
        <p className="text-sm">
          {isError
            ? t("Couldn't read the installed version.")
            : data?.current_version || t("Version not confirmed yet")}
        </p>
        {data?.identity && data.identity.status !== "confirmed" && (
          <p className="text-sm text-muted-foreground">{t("Execution not confirmed")}</p>
        )}
        {data?.compare_failed && (
          <p className="text-sm text-muted-foreground">{t("Couldn't check for a newer release.")}</p>
        )}
        {data?.update_available && data.latest_version && (
          <p className="text-sm">{t("New version")}: {data.latest_version}</p>
        )}
        {data?.smtp_configured === false && (
          <p className="text-sm text-muted-foreground">
            {t("Check SMTP configuration for sign-up confirmation and password recovery.")}
          </p>
        )}
      </Card>
      {attention.length > 0 && (
        <Card className="gap-3 p-5">
          <h2 className="font-semibold">{t("Requires attention")}</h2>
          <ul className="list-disc space-y-2 pl-5 text-sm">
            {attention.map(({ version, texto }) => (
              <li key={`${version}:${texto}`}>
                <strong>{version}:</strong> {markdownToPlainText(texto)}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data?.notes && (sections.length > 0 || !data.notes.complete) && (
        <Card className="gap-3 p-5">
          <h2 className="font-semibold">{t("Release notes")}</h2>
          {!data.notes.complete && (
            <p className="text-sm text-muted-foreground">
              {t("Some release notes could not be loaded. Check the published changelog before updating.")}
            </p>
          )}
          {sections.map(({ version, body }) => (
            <section key={version}>
              <h3 className="text-sm font-medium">{version}</h3>
              <p className="mt-2 whitespace-pre-wrap text-sm">{markdownToPlainText(body)}</p>
            </section>
          ))}
        </Card>
      )}
    </div>
  );
}
