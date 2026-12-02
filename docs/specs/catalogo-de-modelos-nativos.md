# Automatic discovery of native templates

Destino: core. The catalog serves common service, without extension activation.

O cron existente `/api/v1/cron/sync-model-catalog` continua conciliando a
OpenRouter and discover models from OpenAI and Anthropic. The cadence is
at `docker/scheduler/entrypoint.sh` (`rg -n sync-model-catalog`); the installer already
calls this same route in the first deploy. There is no new variable, key or schema.

The native source is the public API [Models.dev](https://github.com/anomalyco/models.dev#api),
in the records of providers `openai` and `anthropic`, with IDs their SDKs
receive. Aliases from OpenRouter/Vercel to manufacturer IDs are not converted.
Discovery depends on the source publishing the release; does not check access
account, nor does it replace SDK updates for protocol changes.

## Contract

- Zod validation before any writing; incomplete source, IDs divergent,
Invalid price or manufacturer without usable model refuse native round.
- Only chat with text input/output and tools, without `status=deprecated`.
Image, audio, embedding and toolless models do not enter this source.
- Price in USD per million becomes cents per million; absent continues `null`.
It is the published base rate, without representing all context/cache ranges.
- INSERT with conflict ignored in `(provider, model_id)` preserves inputs
manuals, existing prices, depreciation and organization choices. Repeat
the round does not duplicate or replace lines. Native cron discovers additions;
does not update prices of models already present nor decide on their retirement.
- `source=models.dev` and `synced_at` identify the origin and discovery.
Disappearing from the aggregator does not remove the manufacturer's model.
- The two sources run independently. Native error returns 500 to
scheduler even if OpenRouter completes; the result of the source that concluded
remains. The next round tries again, keeping the previous list.
- Novidades emitem `ai_models.synced`; falhas nativas, `ai_models.sync_failed`.
These are global events in `api_audit_log`, visible in `/admin/audit`. Round
native without additions does not issue an audit. Counts also come out in the logger.

## Living System Checklist

1. Input: Models.dev → `traduzirCatalogoNativo`, called by the authenticated cron.
2. Output: `ai_models` → GET of providers and selector `ModelPicker` of the agent.
3. Log: logger and audit events described above.
4. Screen: `/app/ai/providers`, agent editor and `/admin/audit`.
5. Port: existing hub `/app/ai` and administrative navigation.
6. Anti-death: daily round; error keeps the previous catalog and tries again.
7. Configuration: Choices remain in AI Providers; discovery is automatic.
8. Continuity: does not send messages or change agents; The decision remains with the operator.
9. Return: validation/error prevents invalid writing and the next round repeats the
reading. No preference learning: cron only discovers metadata.
10. Mapa: `docs/architecture/catalogo-de-modelos.architecture.json`.
