# AI service from a form source

In the source configuration, **Authorize AI for leads from this form** allows you to grant eligibility for AI to a contact received by a new capture, and renew that of those who had already expired authorization. Born disconnected; does not publish agent, connect channel or activate automation rule. Shutdown stops new grants, without rewriting existing permits. The configuration requires the same font management permission.

The source must have signature configured: the integrator on the server signs the raw body with HMAC-SHA256 and sends the header `X-Deskcomm-Signature`, as the existing signed capture. Do not expose the secret in the browser. Without subscription, the source continues to capture for human, but cannot enable AI granting. Do not remove the signature while the option is turned on.

The integrator must collect a specific acceptance for automated service, independent of the privacy acceptance, and send it at the top of the JSON:

```json
{
  "external_id": "identidade-estavel-da-submissao",
  "ai_service_consent": true,
  "ai_service_consent_version": "versao-do-aviso-aceito",
  "submission_status": "completed"
}
```

`ai_service_consent` requires boolean JSON; the string `"true"` does not grant authorization. Version is non-empty string, up to 120 characters. Form-urlencoded does not grant consent by coercion. Partial capture should not send `completed`. `external_id` is mandatory to grant or renew: without it, funding continues normally, but does not authorize AI. An explicit refusal (`false`) in a valid full submission revokes the authorization and blocks contact for human assistance, **with or without** `external_id` — revoking is the safe side. Absent field does not equate to refusal or concession. Previously refused marketing and automated service consents continue to prevent granting.

The server checks the database for the active source of type `lead_capture`, the organization, the destination pipeline, the card with origin `webhook` and the source's canonical identifier, the link to the contact and the history of the capture created in the same request, in the last five minutes. Without recorded history, there is no concession. Requires valid E.164 telephone and absence of blocking, anonymization, merge, human lock, active human responsible, handoff or silence in effect.

The operation uses a SECURITY INVOKER function restricted to `service_role`, with organization filters on all links. There is no trigger or backfill. HMAC proves that the body was signed by the integrator, not that the submission is new: the protection against repetition is idempotence by `external_id` (as long as the card exists, resubmission with the same `external_id` is registered as `duplicado` and does not reach authorization; deleting the card undoes this idempotency, and a resubmission after that counts as new submission), and not the age of the body. Therefore, without `external_id`, there is no concession or renewal. Current authorization is not overwritten; **expired** authorization is renewed by a new, complete, signed submission with explicit consent and `external_id` — the renewal rewrites `ai_authorized_at` and `ai_authorized_reason` and leaves the same note on the grant timeline. Competing attempts award once. The trail is at `contacts.ai_authorized_reason = formulario:<source_id>:<lead_id>` and in the acceptance fields of the capture history. The validity is that of the native gate, `AI_ALLOWLIST_TTL_DAYS` (default 21 days): the server reads the same knob and sends it to the function, which decides whether the existing authorization has expired.

When the option is turned off, existing paths remain, including legacy Respondi authorization. When linked, the source exclusively uses this strict agreement, with no fallback to Respondi's implicit acceptance. The three control fields are in the capture history, separate from the card's commercial responses.

To serve only these leads, the channel must use gate `allowlist`, with other automatic grants disabled depending on the operation. The first contact flow and human pass-through remain independent configurations. The function does not send a message. Before activating, check source and organization, form consent, published agent, connected channel, and eligible human recipient.

Operational rollback: keep the option turned off and rules inactive; roll back the code if necessary. Preserve the column and historic trail. Do not reprocess old forms to create or renew authorizations.
