# Class 1 · From empty server to Coolify

**Delivery:** a VPS with Coolify installed, the panel closed to the internet and the reception
(the proxy) in the air.
**Reference Guide:** [`../coolify.md`](../coolify.md), Before You Begin and Steps 0 to 4.

## Prepare before recording

- New VPS, 8 GB of memory, with IP, SSH port and root password at hand.
- A test subdomain already pointed to the IP (DNS takes time; don't record waiting).

## Cenas

1. **The pieces in one sentence each:** VPS (the land), Coolify (the condominium, with concierge),
CRM (the house), domain (the address). Why 8GB: CRM, banking and Coolify live together.
2. **Join VPS** (Step 0). Show the password that does not appear when typing and the "yes" in the
first connection.
3. **Point out the domain** (Step 1) and check with `nslookup`.
4. **Install Coolify** (Step 2), **without version number at the end of the command**. Explain the
   `AUTOUPDATE=false`.
5. **Tunnel and account** (Step 3): why the panel cannot be open, the tunnel, the password rule.
6. **Close the panel out** (Step 3, item 4): the block, the numbers `3` and `3`, and the proof
from outside (the address with `:8000` no longer opens).
7. **A porta 22022** (Passo 4): a caixa "Server is not reachable", a troca da porta, o Check
   Again e o **Skip setup**.
8. **Wait for proxy**: command `docker ps --filter name=coolify-proxy …` until appears
   `(healthy)`.

## The error worth showing

The "Server is not reachable" box with port 22. Every student with HostGator will see it, and whoever
You've seen it happen in class, it doesn't stop.

## Student task

Get to `coolify-proxy … (healthy)` and send a print **without IP** of the panel after the
Skip setup.
