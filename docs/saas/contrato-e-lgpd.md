# Contract and LGPD with the end customer

This is a **script to review with a lawyer**, not a ready-made contract. Take it to whoever
takes care of your legal before the first paying client.

## Who is who

The **client company is the controller** of its customers' data: it is the one who decides what
the data serves. **You are the operator**: you store and process the data at her request. That's why the
The holder's LGPD report comes out with the corporate name and the person in charge (DPO) of the client company,
and **never** with your brand. The decision is recorded in the brand's own architecture map and
monitored by testing.

## For each client company

1. Sign in as a company administrator: **Settings › Your company › Organization**.
2. Check the **Corporate name**: it is printed in the legal document. If it was empty in creation
   of the company, was born the same as the trade name.
3. Fill in the **DPO email** (the email address of the person responsible for the data). Without it, the document comes out with
   the installation's DPO email, which is yours: the holder would write to the operator, and not to the
   controller.
4. Know where the data is: with the bank on the VPS itself ([`coolify.md`](coolify.md)), they
   are where the VPS is. VPS in Brazil leaves the CRM and the bank in Brazil.
5. If AI is on, notify the customer **in writing** that conversations will go to a
   AI provider outside Brazil.

## Clauses

| # | Clause | What to write |
|---|---|---|
| 1 | Object | License to use the system, hosted by you, with the modules of the contracted plan |
| 2 | Price and expiration | Amount, interval (monthly or annual), payment method, adjustment |
| 3 | Free trial | How many days and what happens at the end: without payment, it is included in the rule as a delay |
| 4 | Delay and suspension | The system's rule: warning on day 0, final warning 48 hours before, suspension on the day of tolerance (pattern 7), return when paying. Data is saved during sleep |
| 5 | Switching plans | The free trial is valid immediately; then, it is valid from the next charge paid. Only between plans of the same interval (monthly with monthly, annual with annual) |
| 6 | Cancellation | Access lasts until the end of the period already paid, without proportional refund |
| 7 | Roles at LGPD | The customer is controlling; you are an operator and only process data according to his instructions |
| 8 | Suboperators | The VPS company (where the CRM and bank are located), the email server, the AI providers and the payment provider (Stripe or Asaas) |
| 9 | International transfer | With AI turned on, conversations go to active providers, with each one's country (rules in `lib/legal/operador.ts`) |
| 10 | AI Cost | Customer's own key (BYOK) or AI included with monthly ceiling |
| 11 | Security and backup | Backup frequency and where the copy is stored |
| 12 | Invoice | Who issues and when (the system does not issue) |
| 13 | End of contract | Deadline to export the data; then anonymization |
| 14 | Support | Channel, time and response deadline |

In clause 9, list the AI providers that you **actually** use: these are the ones for the registered keys
in AI Agent › Credentials for each company and those of the AI keys in the `.env` of the installation. One
Generic list copied from another contract does not describe your treatment.

The list rules are encoded in `clausulaDeTransferenciaInternacional`, in
`lib/legal/operador.ts`, which makes up the clause from the provider catalog (fields `sede` and
`paisDeclarado` in `lib/ai/pontos/provedores.ts` and `lib/ai/pontos/provedores-de-servico.ts`) and the
which is active on this installation (`provedoresAtivosDaInstalacao` reads `ai_provider_credentials` —
active and validated — and `.env` platform keys). While no screen prints the clause,
write it by hand following the same rules:

- providers that **do not talk** but receive data from the conversation also enter: Jev (the
  TypeSafe AI receives each message) and the voice service (receives the audio from the client);
- provider **without active credential** does not enter: listing what is not used is frightening without informing;
- provider that **declares the country of processing** with a registered source appears with the declared country,
  the source and date of the consultation — today only DeepSeek (China, company's own policy, consulted on 11/12/2026);
- provider that **only has registered headquarters** (Anthropic, OpenAI, OpenAI by signature, Google,
  OpenRouter, TypeSafe) appears with the **seat**, in other words: its processing region must be
  given in the provider's policy, and regarding the region the contract only states what the catalog
  registra: to OpenAI declares data residency by project, Gemini does not publish the list of
  countries, the OpenRouter varies per call, and in the others the system did not register a statement — which
  line says so, never as "does not declare"; do not invent a source or date for any of them;
- provider **without headquarters and without declaration** (Requesty, ElevenLabs) appears like this, with "no
  declares the country; consult the provider's policy" — omitting hides a transfer that exists;
- own endpoint or local template appears as **"on operator's server"**.

The date follows the **line of the person who declared** (`fonteDoPais.consultadoEm`). The conference of
**headquarters** in the catalog have their own date (`CONSULTA_DOS_PAISES_EM`), and that is what the paragraph mentions
when a line talks about headquarters: it says when THIS catalog checked the headquarters, not that the
provider has declared where it processes. When changing a `sede` in the catalog, update the date in the same
commit. Example output, with Anthropic and Google active:

> With AI turned on, chat content is processed by: Anthropic (based in the United States —
> whoever receives the content; there is no declaration of the processing region registered in the system,
> see provider policy), Google (based in the United States — from whom you receive the content; no
> declares the processing region, see provider policy). The date follows the line of the
> provider who declared the country of processing; where the line says headquarters, the country is that of the company that
> receives the content and the processing region must be checked in the provider's policy. The headquarters
> were checked in the catalog on 11/13/2026. The CRM and the bank are located on the operator's server, in the
> Brazil. You, as controller, must indicate in your policy the transfer mechanism you adopt
> (Resolution CD/ANPD nº 19/2024).

## ANPD's argument, the right way

International data transfer is regulated by Resolution CD/ANPD nº 19/2024. To the
standard contractual clauses are one of the mechanisms it provides, and which one to use is up to your
attorney. With the CRM and the bank on a VPS in Brazil, the CRM and the bank stay in Brazil. **AI
transfer**: providers are outside Brazil. Also check out the other sub-operators of
clause 8 (email, payment): if someone is from outside, they also transfer.

Never say "complies with LGPD" or "server in Brazil = LGPD". Say what leaves the country and where
This is in the contract.
