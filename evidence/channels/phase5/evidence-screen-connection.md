# Official channel connection screen — what's proven and what's not

Journey at `tests/journeys/official-channel.spec.ts`, against production build and the
Real Graph API.

## Proved (2 of 3)

| | |
|---|---|
| 1 | The admin gets to the screen by **clicking** through the settings hub. |
| 2 | **Wrong credential is refused with 422** and the existing connection remains intact — the real number remains on the screen and the invented ID is nowhere to be found. |

Case 2 is what separates "validate" from "accept and twist": it talks to the Graph API of
true, without mocking, because mocking the validation would test the mock.

## NOT proven (1 of 3), and the reason is a finding

Case 3 (connecting with real credential) returns **422**, and the code is right:

```
token na Meta        → válido ("Test Number")
app.nuvemshop_oauth_key → GUC AUSENTE neste banco
```

The route refuses to write when the cipher is not available — because writing a
Clear access would be worse than refusing. 422 brings the exact message
(`cifra indisponível nesta instalação … o token não foi gravado`).

I was unable to provision the key locally: local Supabase refuses
`ALTER DATABASE ... SET` as `postgres`, and `supabase_admin` asks for a password that I don't have.

## ⚠️ The find, which is greater than the test

**`hostgator-setup-kit/install.sh` does not provision `app.nuvemshop_oauth_key`** — nor does the
`update.sh`. Measured with `grep`.

Consequence in **every self-host installation today**, not just on the official channel:

- `fn_encrypt_oauth` levanta erro;
- webhook secret and Nuvemshop token OAuth are not encrypted at-rest;
- Meta's credential cannot be written.

The repo doctrine already tells how to inject (`docs/specs/06-spec-nuvemshop-lgpd.md:491`:
`ALTER DATABASE ... SET`, never in versioned SQL). What's missing is the kit to do this in
installation — today the step exists in the spec and not in the script.

This predates this epic and affects features already in `main`. Registered here because it was
the Phase 5 guard who made him visible.
