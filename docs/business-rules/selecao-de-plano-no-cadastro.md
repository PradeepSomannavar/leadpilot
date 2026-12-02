# Plan selection via registration link

Destino: core. The common operation without query continues in one piece; It doesn’t depend on a brand.

/signup?plano=<UUID> suggests an ID from the list of active/offered plans that lerCadastroNaTela already resolves to for this installation. Never accept hidden price, range or plan from URL. selecionarPlanoDoLink validates unique UUID with Zod and presence in this list. Invitations take precedence; the native path does not change. Absent Query preserves the pattern; invalid/hidden/repeated shows alert and the existing selector, without silent switching. Without a plan offered, there is no selector: the query is ignored and the screen remains the same as without query, without alert. SignupForm maintains cobranca_plan_id and revalidation at signUp; global default is not changed.

Current Google does not carry plan choice. Only when the query resolves to the offered plan does the page only offer email/password and explain this condition. Without a query, with an invalid query, without a plan offered or by invitation, Google follows the previous rule (doc 146: only disappears when there is a plan offered without a standard). The callback, cookie, actionGoogle, invitation, gateway or financial entity are not changed.

## Living System Checklist

Entrada: public query and offered from native reading. Output: planoInicial on existing SignupForm -> cobranca_plan_id -> signUp. Registration: reading does not mutate or audit; registration maintains native audit. Screen/port: existing signup, reached via public link; no new screen. Failed: visible alert allows you to check/reselect or return, without creating a user. Configuration: offered/standard plans in existing administration, no query. AI/human continuity does not apply to anonymous reading. Loop: invalid choice returns to selector, action validation remains authority; no training or automatic re-decision. Map: selecao-plano-cadastro.architecture.json, concrete entrance and exit.

Validation: the pure test covers four options, absence, hidden, malformed, repeat, invitation and empty list (no warning and no hiding the Google). It does not replace types, build or proof for the screen. Check the selected value and period, the standard without query and the invalid link warning without creating an account or subscription. The currency uses the language resolved by IdiomaProvider, to maintain the same text in the server's HTML and in the browser.
