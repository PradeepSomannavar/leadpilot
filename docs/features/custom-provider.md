# Custom provider (compatible with OpenAI)

Who routes the AI itself — **OmniRouter**, **9Router**, **FreellmAPI**, a
Hosted LiteLLM, an enterprise proxy — can point the CRM to your
endpoint without giving up anything: the **"Custom Provider" option
(compatible with OpenAI)"** appears in **IA › Credentials**, next to
Anthropic, OpenAI, Google, OpenRouter, DeepSeek and Requesty.

## What to fill in

| Field | What is |
|---|---|
| **Address (URL base)** | The OpenAI compatible API root, for example `https://seu-gateway.example/v1`. In production it needs to start with `https://`. |
| **Key** | The key that that endpoint accepts. Saved encrypted (AES-256-GCM), the same as other providers: only the last four characters appear on the screen. |

The address lives **in the credential itself**, not in an environment variable or in the
provider panel — registration, testing, validation and agent shift read the
same choice, and two screens commanding the same thing is how the
configuration that lies.

## The address must be public

The address is registered by a **company**, and the caller is the **server**.
Therefore, it passes through the same ruler as the other exits chosen by a
company (webhooks, view address): cannot point to internal network
server — `localhost`, `127.0.0.1`, IPs private (`10.x`, `172.16–31.x`,
`192.168.x`), `169.254.x` (cloud metadata), or a name that resolves to a
of these, such as the services of compose itself. In production, only `https://`. And
redirection is not followed: enter the final address.

The ruler is valid in the test before saving, in the background validation and in
**each** agent call, then a name that resolves to an IP
after registration is rejected at the time of the call.

A LiteLLM or vLLM running on the same machine as the CRM therefore does not enter
here: in an installation with several companies, open the internal network to the
address of one of them would let that company read the company's internal services
installation.

## Test before saving

When clicking on **Save and validate**, the screen first calls
`POST /api/v1/ai/credentials/test`, which does `GET {base}/models` with a timeout of
10 seconds:

- **it worked** → shows the confirmed connection and the number of models that the
  endpoint returned, and only then writes;
- **went wrong** → nothing is recorded, and the error phrase appears in the field, next to
  of the address.

After recording, background validation runs the SAME call over the
line saved and updates the card — if the key is changed later, it's it again
what a proof.

The endpoint needs to respond `GET /models` authenticated. If your gateway does not
has this route, the test will say this (`Este endereço não respondeu em /models`) —
is the sign that the base URL points to a path that does not exist.

## Using in the agent

Choose **Custom Provider** as the AI company on the wizard screen,
select the credential, enter the template id (the list comes from what the endpoint
returned in the test) and publish. The essay and the real message go to the
same address.

The four native providers do not change anything: what is still valid for them is
It was always worth it.
