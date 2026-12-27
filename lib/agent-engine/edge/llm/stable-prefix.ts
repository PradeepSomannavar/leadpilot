
import { createHash } from 'node:crypto';

import {
  asSchema,
  jsonSchema,
  type FlexibleSchema,
  type JSONSchema7,
  type SystemModelMessage,
  type ToolSet,
} from 'ai';


export type CacheTtl = '5m' | '1h';


export const DEFAULT_SCHEMA_WITHOUT_DEFAULTS = false;


const SUBSCHEMA = new Set([
  'items',
  'additionalItems',
  'additionalProperties',
  'propertyNames',
  'contains',
  'not',
  'if',
  'then',
  'else',
  'anyOf',
  'allOf',
  'oneOf',
]);

const SUBSCHEMA_MAP = new Set(['properties', 'patternProperties', '$defs', 'definitions']);


function trimSchema(no: unknown, withoutPattern: boolean): unknown {
  if (Array.isArray(no)) return no.map((n) => trimSchema(n, withoutPattern));
  if (typeof no !== 'object' || no === null) return no;
  const hasFormat = 'format' in no;
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(no)) {
    if (key === '$schema') continue;
    if (key === 'pattern' && withoutPattern && hasFormat) continue;
    if (SUBSCHEMA_MAP.has(key) && typeof value === 'object' && value !== null) {
      output[key] = Object.fromEntries(
        Object.entries(value).map(([name, s]) => [name, trimSchema(s, withoutPattern)]),
      );
    } else if (SUBSCHEMA.has(key)) {
      output[key] = trimSchema(value, withoutPattern);
    } else {
      output[key] = value;
    }
  }
  return output;
}


export async function schemaForProvider(
  schema: FlexibleSchema<unknown> | undefined,
  options: { semPadrao: boolean },
): Promise<JSONSchema7> {
  return trimSchema(await asSchema(schema).jsonSchema, options.semPadrao) as JSONSchema7;
}

export interface StablePrefix {

  system: SystemModelMessage | undefined;

  tools: ToolSet | undefined;
}

type PrefixProviderOptions = NonNullable<SystemModelMessage['providerOptions']>;

function withAnthropicCache(
  existing: PrefixProviderOptions | undefined,
  ttl: CacheTtl,
): PrefixProviderOptions {
  return {
    ...existing,
    anthropic: {
      ...existing?.['anthropic'],
      cacheControl: { type: 'ephemeral', ttl },
    },
  };
}


export function buildStablePrefix(input: {
  system?: string | undefined;
  tools?: ToolSet | undefined;
  cacheTtl: CacheTtl;

  esquemaSemPadrao?: boolean | undefined;
}): StablePrefix {
  const withoutPattern = input.esquemaSemPadrao ?? DEFAULT_SCHEMA_WITHOUT_DEFAULTS;
  let tools: ToolSet | undefined;
  if (input.tools !== undefined && Object.keys(input.tools).length > 0) {
    const names = Object.keys(input.tools).sort();
    tools = {};
    for (const name of names) {
      const t = input.tools[name]!;


      tools[name] =
        t.type === 'provider'
          ? t
          : {
              ...t,
              inputSchema: jsonSchema(() => schemaForProvider(t.inputSchema, { semPadrao: withoutPattern }), {
                validate: async (value) => {
                  const validate = asSchema(t.inputSchema).validate;
                  return validate ? validate(value) : { success: true, value };
                },
              }),
            };
    }
    const last = names[names.length - 1]!;
    const lastTool = tools[last]!;
    tools[last] = {
      ...lastTool,
      providerOptions: withAnthropicCache(lastTool.providerOptions, input.cacheTtl),
    };
  }
  return {
    system:
      input.system === undefined
        ? undefined
        : {
            role: 'system',
            content: input.system,
            providerOptions: withAnthropicCache(undefined, input.cacheTtl),
          },
    tools,
  };
}


export async function serializeStablePrefix(input: {
  system?: string | undefined;
  tools?: ToolSet | undefined;
  esquemaSemPadrao?: boolean | undefined;
}): Promise<string> {
  const withoutPattern = input.esquemaSemPadrao ?? DEFAULT_SCHEMA_WITHOUT_DEFAULTS;
  const parts: string[] = [];
  if (input.tools !== undefined) {
    for (const name of Object.keys(input.tools).sort()) {
      const t = input.tools[name]!;
      const schema = await schemaForProvider(t.inputSchema, { semPadrao: withoutPattern });
      parts.push(
        `=== tool:${name} ===\n${JSON.stringify({ description: t.description ?? null, inputSchema: schema })}`,
      );
    }
  }
  if (input.system !== undefined) {
    parts.push(`=== system ===\n${input.system}`);
  }
  return parts.join('\n\n');
}


export async function stablePrefixHash(input: {
  system?: string | undefined;
  tools?: ToolSet | undefined;
  esquemaSemPadrao?: boolean | undefined;
}): Promise<string> {
  return createHash('sha256').update(await serializeStablePrefix(input), 'utf8').digest('hex');
}
