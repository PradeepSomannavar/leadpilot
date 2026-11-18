import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { nomeDoOperador, resolverOperador } from "@/lib/legal/operador";
import { createClient } from "@/lib/supabase/server";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Privacy Policy" };

export default async function PrivacyPage() {
  const op = await resolverOperador();

  // O operador publicou a política dele: é a dele que vale. Sem isto, o campo
  // `privacy_policy_url` da tela de Organização continuaria sendo um controle
  // que o produto oferece e o código ignora. A URL já vem checada — valor cru
  // do banco nunca chega a um redirect.
  if (op.politicaPropria) redirect(op.politicaPropria);

  const operador = nomeDoOperador(op);

  // Rota fora da árvore de `app/app/layout.tsx` — sem `IdiomaProvider`, então
  // resolve o idioma direto, como `admin/forbidden/page.tsx`. Página legal
  // pública: pode ser lida sem sessão, por isso `user` é opcional.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const idioma = await idiomaDoVisitante(
    (user?.user_metadata?.locale as string | undefined) ?? null,
  );
  const t = (texto: string) => traduzir(texto, idioma);

  // O vocabulário legal desta política é o do PAÍS da organização ativa
  // (issue #2344): no Brasil "controlador", "CNPJ" e "LGPD"; em Portugal
  // "responsável pelo tratamento" (RGPD art. 4.º, n.º 7), "NIPC" e "RGPD".
  // Sem sessão ou com a coluna vazia vale o Brasil — o mesmo "vazio" da
  // coluna `organizations.country`. Cada ramo é um literal em `t()`: chave de
  // dicionário nas duas direções, nunca frase montada em runtime.
  const ePortugal = (op.pais ?? "").trim().toUpperCase() === "PT";

  return (
    <>
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Privacy Policy")}</h1>
        <p className="text-muted-foreground">
          {t("How this installation of")} {op.sistema} {t("handles personal data.")}
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">
          {ePortugal ? t("1. Who is the data controller") : t("1. Who is the data controller")}
        </h2>
        <p>
          {ePortugal
            ? t("The controller of the data processed here is")
            : t("The controller of the data processed here is")}{" "}
          <strong>{operador}</strong>
          {op.cnpj ? ` (${ePortugal ? "NIPC" : "CNPJ"} ${op.cnpj})` : ""} —{" "}
          {ePortugal
            ? t(
                "whoever installed and operates this system. The authors of the software don't have access to this server or the data stored on it, and are not controllers or processors of that data.",
              )
            : t(
                "whoever installed and operates this system. The authors of the software don't have access to this server or the data stored on it, and are not controllers or processors of that data.",
              )}
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("2. What data is processed")}</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>{t("From the person being served:")}</strong>{" "}
            {t(
              "name, phone, email when provided, conversation content, files sent (images, audio, documents), and deal history.",
            )}
          </li>
          <li>
            <strong>{t("From the person using the system:")}</strong>{" "}
            {t("name, email, access role, and a record of actions taken.")}
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("3. What they're used for")}</h2>
        <p>
          {t(
            "To assist, respond, record the progress of support, and organize the business relationship — including by artificial intelligence agents that act under the rules configured by the operator. Action records are kept for audit and security purposes.",
          )}
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("4. Who they're shared with")}</h2>
        <p>
          {t(
            "The data stays on the operator's server. To function, the system communicates with third parties chosen and contracted by the operator:",
          )}
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>{t("the messaging platform used to talk with the client;")}</li>
          <li>
            {t(
              "the artificial intelligence provider contracted by the operator, which receives the portion of the conversation needed to generate the response or evaluate the conversation;",
            )}
          </li>
          <li>
            {t(
              "when the operator turns on Jev (off by default), TypeSafe AI, in the United States, which receives each client message on its own and already stripped of CPF, phone, and email, to assess whether the client is upset, whether the message tries to manipulate automated support, which area of the company it's meant for, whether it asks to talk to a person or to stop receiving messages and, when it replies to a follow-up, which of the flow's outputs it fits;",
            )}
          </li>
          <li>
            {t(
              "when the operator registers a Maps key (off by default), Google, which receives the coordinates of the location the client shared, to return the approximate street and city;",
            )}
          </li>
          <li>{t("the infrastructure provider hosting the server.")}</li>
        </ul>
        <p>{t("Data is not sold or shared for third-party advertising.")}</p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("5. For how long")}</h2>
        <p>
          {t(
            "Conversations and deal records are kept for as long as the client relationship lasts or a legal retention obligation applies. Media files have their own retention period, set by the operator. Audit records are kept for a longer period, since they're proof of who did what.",
          )}
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("6. Your rights")}</h2>
        <p>
          {ePortugal
            ? t(
                "The GDPR guarantees your right to confirm whether your data is processed, access your data, correct incomplete or outdated data, request anonymization or deletion, know who it was shared with, and revoke consent.",
              )
            : t(
                "The LGPD guarantees your right to confirm whether your data is processed, access your data, correct incomplete or outdated data, request anonymization or deletion, know who it was shared with, and revoke consent.",
              )}
        </p>
        <p>
          {t(
            "The system handles these requests through its own workflow: the export gathers everything that exists about the person, and anonymization removes their identification while preserving the support history — which is why it",
          )}{" "}
          <strong>{t("cannot be undone")}</strong>.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t("7. Security")}</h2>
        <p>
          {t(
            "Access is controlled by account, password, and role. Two-step verification is optional for everyone and can only be required for administrators. Each hosted organization only sees its own data, and integration keys are stored encrypted.",
          )}
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">
          {ePortugal ? t("8. Data protection officer and contact") : t("8. Data protection officer and contact")}
        </h2>
        <p>
          {op.dpoEmail ? (
            <>
              {ePortugal
                ? t(
                    "To exercise your rights or ask questions about privacy, contact the data protection officer:",
                  )
                : t("To exercise your rights or ask questions about privacy, contact the data protection officer:")}{" "}
              <a className="underline underline-offset-2" href={`mailto:${op.dpoEmail}`}>
                {op.dpoEmail}
              </a>
              .
            </>
          ) : (
            <>
              {ePortugal
                ? t(
                    "The operator hasn't published a contact address for the data protection officer on this installation yet. Requests should be made through the organization's own support channels.",
                  )
                : t(
                    "The operator hasn't published a contact address for the data protection officer on this installation yet. Requests should be made through the organization's own support channels.",
                  )}
            </>
          )}
        </p>
      </section>

      {/* A seção que o Google exige de todo app que pede acesso a dados de conta
          Google: o que é lido, para quê, que não se vende nem treina modelo, o
          selo de Uso Limitado e como desfazer. Cada frase aqui descreve o que o
          código faz (escopos em `lib/agenda/google/oauth.ts` e
          `lib/plataformas-de-anuncio/google/oauth.ts`) — acrescentar acesso novo
          ao Google sem acrescentar a frase correspondente é descumprir a política
          de dados de usuário do Google. */}
      <section className="space-y-2" id="dados-do-google">
        <h2 className="text-base font-semibold">{t("9. Google data (Calendar, Meet and Google Ads)")}</h2>
        <p>
          {t(
            "When an authorized person in the organization connects a Google account to this system, the data received from Google is used only for the function they requested:",
          )}
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>{t("Google Calendar:")}</strong>{" "}
            {t(
              "show calendar availability, create, change and cancel appointments made by the user themselves, and avoid double bookings. The system stores the title and time of events on the operator's server to calculate availability, and the free-time calculation uses only their start, end and status. The system doesn't read emails.",
            )}
          </li>
          <li>
            <strong>{t("Google Meet:")}</strong>{" "}
            {t(
              "create Google Meet meeting spaces when the organization turns on Meet with open access; only the generated link is returned by Google and stored on the operator's server for the invitation.",
            )}
          </li>
          <li>
            <strong>{t("Google Ads:")}</strong>{" "}
            {t(
              "send Google Ads the sales an ad brought in, so it can learn from them, create and list conversion actions, and read campaign metrics from the user's own ad account.",
            )}
          </li>
        </ul>
        <p>
          {t(
            "Google data stays on the operator's server, isn't sold, isn't used for advertising and isn't used to train artificial intelligence models. The use and transfer of information received from Google APIs follow the Google API Services User Data Policy, including the Limited Use requirements.",
          )}
        </p>
        <p>
          {t(
            "The Calendar connection can be undone at any time in Calendar → Disconnect, and the Google Ads connection is removed by the operator on request. In any case, the person can also revoke access directly at",
          )}{" "}
          <a
            className="underline underline-offset-2"
            href="https://myaccount.google.com/permissions"
            target="_blank"
            rel="noreferrer"
          >
            myaccount.google.com/permissions
          </a>
          .
        </p>
      </section>
    </>
  );
}
