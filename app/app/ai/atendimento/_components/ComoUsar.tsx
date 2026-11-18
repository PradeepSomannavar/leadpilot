import { Info } from "@/lib/ui/icons";

type Traduzir = (texto: string) => string;

/**
 * Guia rápido, em linguagem de quem NÃO programa. Fica na própria tela dos
 * roteiros: a função é nova e a explicação precisa estar onde ela é usada.
 *
 * Reescrito no port (PR 3): o guia do autor dizia que o roteiro SÓ começava
 * pelo roteador e que o Fim oferecia "nada, devolver à IA ou skill" — não
 * falava das palavras-gatilho nem de encadear (prova prática do #1130, J1). E
 * frases inteiras, não pedaços: tradução de fragmento sai sem concordância.
 */
export function ComoUsar({ t }: { t: Traduzir }) {
  return (
    <details className="group rounded-md border border-border bg-surface p-4" data-testid="como-usar">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
        <Info size={16} aria-hidden className="text-accent" />
        {t("How to use support flows (quick guide)")}
      </summary>
      <div className="mt-3 space-y-4 text-sm text-text-muted">
        <p>
          {t(
            "It's a question script the AI follows during the conversation: it asks one thing at a time, understands the answer, and saves the data in the client's record.",
          )}
        </p>

        <div>
          <p className="font-medium text-text">{t("Building the script")}</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>{t("Create the script and give it a name.")}</li>
            <li>
              {t(
                "In Start, write the trigger words: when the customer's message contains one of them, the script starts on its own. It also starts from an intent in AI › Routers, or when the customer's card enters a pipeline stage you check.",
              )}
            </li>
            <li>
              {t(
                "Add a Question for each piece of data, with a short key (e.g.: city), the type, and whether it's required. The CPF type checks the verification digit.",
              )}
            </li>
            <li>{t("If you want, add a Skill — a store procedure the AI uses at that step.")}</li>
            <li>
              {t(
                "Connect the boxes in a line, from Start to End. In End, choose what happens when it finishes: nothing, guide the AI, call a skill, or start another script.",
              )}
            </li>
            <li>{t("Publish.")}</li>
          </ol>
        </div>

        <div>
          <p className="font-medium text-text">{t("How the AI behaves")}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>{t("It only saves an answer that's written in the client's message.")}</li>
            <li>{t("If the client already gives a piece of data before being asked, it's recorded without asking.")}</li>
            <li>{t("If the client corrects a piece of data, the answer is updated (when the question allows correction).")}</li>
            <li>
              {t(
                "An unanswered question is repeated up to the maximum number of attempts; after that it's closed and doesn't block the script.",
              )}
            </li>
            <li>
              {t(
                "The script stops when a person takes over the conversation, when the client asks to stop, and after the no-reply deadline (72 hours, if you don't change it).",
              )}
            </li>
          </ul>
        </div>

        <p>
          {t(
            "The answers go into the customer's fields and appear on their record and in the conversation. When you mark the question for the deal, the value goes to the open deal's card — and the question is asked again for each new deal. What the customer already answered isn't asked again.",
          )}
        </p>
      </div>
    </details>
  );
}
