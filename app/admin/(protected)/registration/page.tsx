import { notFound } from "next/navigation";

import { loadAuthUser } from "@/lib/auth/server";
import { hasModeSwitchNotice } from "@/lib/auth/mode-switch-notice";
import { signupMode } from "@/lib/auth/registration-policy";
import { listPendingRegistrationRequests } from "@/lib/auth/registration-requests";
import { translate } from "@/lib/i18n/dicionario";

import { RegistrationForm } from "./_form";
import { PendingRequests } from "./_requests";

export const metadata = { title: "Sign-up on the installation" };
export const dynamic = "force-dynamic";

/** The screen where the installation owner decides whether to allow open sign-up. */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();

  // The queue is read only when the setting is enabled; otherwise this remains the previous screen.
  const signupModeValue = await signupMode();
  const requests = signupModeValue === "com_aprovacao" ? await listPendingRegistrationRequests() : null;

  // Changes in the CRM do not apply to Supabase Auth's direct sign-up.
  const warning = await hasModeSwitchNotice(signupModeValue);
  const goTrueTarget = signupModeValue === "so_convite" ? "true" : "false";

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {translate("Sign-up", user.idioma)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {translate("Who can create an account on this installation.", user.idioma)}
        </p>
      </div>
      {warning && (
        <div
          role="status"
          className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          <p className="font-medium">
            {translate("The mode change hasn't reached the server yet.", user.idioma)}
          </p>
          <p className="mt-1">
            {translate(
              "The CRM already follows the new mode. Apply the matching sign-up setting in Supabase Auth.",
              user.idioma,
            )}
          </p>
          <p className="mt-2">
            {signupModeValue === "so_convite"
              ? translate(
                  'In the Supabase dashboard, under Authentication → Sign In / Up, turn off "Allow new users to sign up".',
                  user.idioma,
                )
              : translate(
                  'In the Supabase dashboard, under Authentication → Sign In / Up, turn on "Allow new users to sign up".',
                  user.idioma,
                )}
          </p>
          <p className="mt-2">
            {translate("On a self-hosted GoTrue, the equivalent key is:", user.idioma)}
          </p>
          <code className="mt-1 block overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs">
            DISABLE_SIGNUP={goTrueTarget}
          </code>
        </div>
      )}
      <RegistrationForm modoInicial={signupModeValue} />
      {requests && <PendingRequests pedidos={requests} />}
    </div>
  );
}
