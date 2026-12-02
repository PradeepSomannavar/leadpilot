# How to connect a server MCP with OAuth (each client authorizes their own account)

> For those who manage the organization. Feature delivered in migration 9095.
> Flow map: [`docs/architecture/mcp-por-agente-oauth.architecture.json`](../architecture/mcp-por-agente-oauth.architecture.json).

## What is it for?

Some systems store data **from the end customer**: their automated home, their account
at the database, the requests, the medical records. A unique organization key is not useful in this case, because
**the customer** needs to give access, and only to **their** data.

With the **OAuth per contact** mode, the agent sends a short link in the conversation. The customer opens, enters
with his login to the third party's system and authorizes it. From there the agent consults (and, if you
permit, acts) on that customer's account, and only on that account. Another customer receives their own link and never sees it
the data of the first.

The protocol is the open [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization):
OAuth 2.1 with PKCE S256, discovery by RFC 9728 and RFC 8414, dynamic client registration
(RFC 7591), resource indicator (RFC 8707), and revocation (RFC 7009). Any MCP server that
follow the spec works, no integration written for it.

## Step by step

0. The resource is an **optional module, switched off at the factory** (doc 252). Who manages the server
   Go to **Admin › System › External tools by agent**. Off, the agent section and the
   contact list do not appear, the agent does not use the registered servers and both
   public addresses (`/api/v1/mcp-oauth/iniciar/…` and `/callback/…`) respond 404. Revocation
   in the third it continues running: turning it off stops using the access, it still returns it.
1. Open **IA › Agents**, choose the agent, and scroll to **Agent Servers MCP**.
2. **Add server**. Fill in the name that will appear (e.g.: "My Home") and the address of the
   server MCP (Streamable HTTP, `https://…/mcp`). The address cannot have a password, `?parâmetros`
   neither `#fragmento`, nor point to internal network.
3. In **Authentication**, choose **OAuth — each client authorizes with their login**.
4. **Test connection**. The screen shows the authorization server found, whether it accepts registration
   automatic client, whether revocation is accepted, the available scopes and the hosts that this server
   achieves. If the authorization server does not accept PKCE S256, registration is refused.
5. Check the **scopes** that will be requested from the customer (only order what is necessary).
6. If the server **does not** support automatic registration, open **Client OAuth manual**, register on
   third party the return address shown there and fill in the `client_id` (and the `client_secret`, if the
   third party require). The address is **one per server**
   (`https://<sua-instalação>/api/v1/mcp-oauth/callback/<id-do-servidor>`) and appears after the
   **Test connection**: returns from one server are never accepted at another's address.
7. **Keep access after conversation ends**: `0` (default) revokes once conversation is over
   closed. Up to 720 hours.
8. **Allow actions (writing) during conversation**: off by default. Read the scratch on the screen
   before calling.
9. **Save server**. Then, in **Tools**, check what the agent can use. A server
   OAuth only lists tools with customer access: the list shows what has already appeared in
   conversations, and you can write the name of a tool by hand.
10. **Save the draft and publish** the agent: the choice of tools is in the version.

The limit is 5 servers per agent.

## What happens in the conversation

- **Client still without access**: the tools from that server do not appear to the agent. Node
Only one appears in their place, `solicitar_acesso_<servidor>`. The agent uses it, receives the link
(`https://<sua-instalação>/api/v1/mcp-oauth/iniciar/…`, valid for 10 minutes and single use) and the
sends it to the client through the normal response flow.
- **Client authorized**: the "Access authorized, you can return to the conversation" page appears. **The conversation
does not continue alone in this version**: the next message from the client already finds access. (THE
next step is for the callback to reopen the shift by `event_log`.)
- **Access expiring**: the system renews itself, without the customer noticing.
- **Access dropped** (the client revoked it on the third party, the refresh was refused): the agent once again has only
`solicitar_acesso_<servidor>` and you can ask again.
- **Action asks for more permission** (the server responds `insufficient_scope`): the agent is instructed to
generate a link asking for the missing scope, always within the scopes you marked.
- **Clientless shift** (Operator, automation): servers OAuth per contact are not used.

## Writing (actions) during the conversation

When turned off, any tool marked as **Writing** is rejected during the conversation with the customer,
as it always was. When turned on, it runs **with the client's own access**, within what he has authorized,
and only for tools that you marked as Writing. Every call is audited
(`mcp.tool_called`, with agent, contact and tool; arguments with sensitive fields redacted).
Only call for actions that the customer would ask an agent to do.

## Accesses in the contact form

In **Contacts › (the contact) › LGPD**, the **Access to external systems** section lists the server,
scopes, since when and last use. **Revoke** calls the third party to revoke (when he
offers) and deletes access from here. The token never appears on screen, log or audit.

## Access lifecycle

| Event | What happens |
|---|---|
| Conversation closed | Revocation scheduled for now + server retention; cron `mcp-oauth-revogacao` (every 5 min) revokes on the third and empties access |
| Authorization completed after conversation ends | Access comes with scheduled revocation (now + retention) |
| Anonymized contact (LGPD) | Pending orders deleted; immediate revocation; the line is deleted — including that of an access already revoked |
| Contact deleted | Access revoked in the third before; then everything was erased in cascade |
| Server removed | All his access revoked on the third and deleted |
| Server address, mode or `client_id` changed | Accesses issued by the old configuration are revoked there and deleted; customers authorize again |
| New authorization from the same customer | Replaces and revokes the previous one |

## The other two modes

- **No authentication** and **Fixed key (Bearer)**: the behavior of the organization's server,
now by agent server. In a shift with a client, they only work with **Use the server
external tools during service** turned on, and then the server receives the headers
`X-Deskcomm-Contato-Id`, `X-Deskcomm-Contato-Telefone` and `X-Deskcomm-Canal`.
- The organization's server (**Settings › External server MCP**) continues to run without
no action, as a server shared by all agents.

## Evidence

The test on the screen, on a fresh installation against a real MCP server with OAuth:

- `evidence/mcp-por-agente-oauth/01-descoberta-oauth-staging-beyond.png`: the registration with the discovery result (authorization server, automatic registration, revocation, hosts and scopes)
- `evidence/mcp-por-agente-oauth/02-acesso-na-ficha-do-contato.png`: authorized access on the contact file, with the Revoke button

## For VPS operators

Nothing to do: the migration enters at the usual `update.sh`, cron enters at `scheduler` and the
return address comes out of the `NEXT_PUBLIC_APP_URL` that the installation already has. No new variables.
