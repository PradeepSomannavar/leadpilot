# Server MCP external (#2147)

The organization can register **an external MCP server** (an ERP, a
stock, anything that speaks the MCP protocol over Streamable HTTP) and each
AI agent chooses which tools it can use. The code lives in
`lib/mcp/servidor-externo/`; the explanation of each decision is in the header of
each file.

## How it works

| Ask | Where |
|---|---|
| **Record** — address in `organizations.settings.mcp_externo`, encrypted key in columns `mcp_externo_chave_*`. Only those who manage the installation record. | `app/actions/settings/definirServidorMcpExterno.ts` |
| **Choose by agent** — ids `mcp_externo:<leitura\|escrita>:<nome>` in `tool_ids` of the version. Without a choice, nothing opens the network. | `lib/mcp/servidor-externo/ids.ts` |
| **Call** — SDK client MCP, key `Authorization: Bearer` in every request, output by the webhooks anti-SSRF guard. | `lib/mcp/servidor-externo/chamada.ts` |
| **Shift load** — reads the log, discovers the tools, decides whether the shift gets a server. | `lib/mcp/servidor-externo/carregar.ts` |

Every remote call goes through the same `wrapMcpTool` of the
product and is at `api_audit_log` with `action = 'mcp.tool_called'`.

## Use during service

By default, a **service** shift (conversation with a customer) is **not**
loads the external server: the server would not know which client it is
conversation, and the model could ask for data from someone else.

Anyone who is an **admin** can select, per agent, the option **"Use the
external tools during service"** (agent screen; records
`ai_agents.config.mcp_externo_no_atendimento`, off at the factory). Connected,
every request to the server in that turn — list and call tools — takes
three headers that Deskcomm assembles from the database, never from what
the model writes:

| Header | Value |
|---|---|
| `X-Deskcomm-Contato-Id` | id (uuid) of the conversation contact |
| `X-Deskcomm-Contato-Telefone` | contact telephone number in E.164 digits, without `+` (e.g.: `5511987654321`). Absent if the contact does not have a telephone number. |
| `X-Deskcomm-Canal` | shift conversation channel (e.g.: `whatsapp`, `instagram`); absent when the shift does not inform you |

**The external server MUST filter data by these headers and ignore
any identifier that comes from the conversation** (tool arguments such as
"my number is..."). The tool's arguments travel only in the body of the
chamada: they do not overwrite, remove or add headers, and names
`X-Deskcomm-*` are reserved for Deskcomm. Authentication remains the
registration key (`Authorization: Bearer`).

If the contact cannot be confirmed in the database during that turn, the server is
out of turn. Each service call made is audited with the
`contact_id` da conversa (`metadata.contact_id`).

## Escrita durante o atendimento (#4445)

Writing is born **closed**. Query the system from outside and change the system
outside are different decisions, and the second is a list, not a key:

```
organizations.settings.mcp_externo_escrita = {
  "conexoes": { "compartilhado": ["criar_agendamento"] }
}
```

The release is valid **strictly per connection**: a name released on a connection does not
applies elsewhere (`escrita-liberada.ts`). The shared server connection
organization is `compartilhado`; that of an agent server is its id in
`ai_agent_mcp_servers`. There is no "for every connection" list: one key
`organizacao` recorded by previous version is ignored.

The external server (admin) screen has **one field**, the connection field
`compartilhado`, and opens with the list already saved — just change the address or key
does not delete releases. The "Test connection" button shows the names that the
server announces, which are the names to write to the list. There is still no screen that
write the list to an agent server (`conexoes.<id>`); without this list, he
doesn't write.

Regras:

| Situation | What happens |
|---|---|
| Tool named in list | writing runs within the turn, with the contact's identity in the headers; failure of the third party becomes text for the model, not an exception |
| Tool not listed | refuse **named** `escrita_nao_liberada` (with tool and connection), without network byte; the model completes what it gives and passes the rest to the team |
| Wildcard in list (`*`, `all`, `todos`, `erp_*`) | **is not expanded or written**: reading discards it and nothing is freed. The screen refuses to save with `curinga_nao_aceito` |
| System failure from outside (timeout, 5xx, ERP error) | the turn **continues**: the model receives `erro_externo` and the instruction not to confirm the action; the trail keeps the technical reason |

All remote writing goes into `api_audit_log` with `metadata.conexao` and
`metadata.desfecho` = `ok` | `negado` | `erro_externo`, in addition to
`tool_name`, `contact_id` and `args` **summarized** (system identifier will
whole; name, address and document become type and size — see
`auditoria-da-escrita.ts`). The call payload is never recorded.

Writing **delegated to contact** (`ai_agent_mcp_servers` in mode
`oauth_por_contato` with `escrita_delegada`) does not pass through this list: who
authorizes there is the owner of the account on the third party, through the step-up, and the token used is the
his — not the key to the company.
