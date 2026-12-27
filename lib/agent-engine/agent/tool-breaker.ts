
import { createHash } from 'node:crypto';

import type { Logger } from '../obs/logger';
import type { ToolSet } from '../edge/llm/run-model-call';


export interface ToolBreakerThresholds {

  exactFailureWarn: number;

  exactFailureBlock: number;

  sameToolFailureWarn: number;

  sameToolFailureHalt: number;

  noProgressWarn: number;

  noProgressBlock: number;
}

export interface ToolBreakerOptions {
  thresholds: ToolBreakerThresholds;

  readOnlyTools: readonly string[];
  log: Logger;

  logFields?: Record<string, unknown>;
}


export const READ_ONLY_TOOLS = [
  'get_lead_context',
  'get_lead_note',
  'search_knowledge',

  'ler_documento',
  'read_skill_reference',


  'crm_describe_external_data',
  'crm_query_external_data',
] as const;


export interface BreakerBlockedResult {
  ok: false;
  error: {
    code: 'circuit_breaker_exact_failure' | 'circuit_breaker_same_tool' | 'circuit_breaker_no_progress';
    message: string;
  };
}


function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}


export function canonicalHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(value)) ?? 'undefined').digest('hex');
}


function isFailureResult(result: unknown): boolean {
  return typeof result === 'object' && result !== null && (result as { ok?: unknown }).ok === false;
}

type AnyExecute = (input: unknown, options: unknown) => unknown;
interface WrappableTool {
  execute?: AnyExecute;
}


export function wrapToolsWithBreaker(tools: ToolSet, opts: ToolBreakerOptions): ToolSet {
  const { thresholds: t, log } = opts;
  const readOnly = new Set(opts.readOnlyTools);


  const exactFailures = new Map<string, number>(); // `${tool}:${argsHash}` → falhas
  const toolFailures = new Map<string, number>(); // tool → falhas (args variados)
  const halted = new Set<string>(); // tools desativadas (same_tool_failure)
  const progress = new Map<string, { lastResultHash: string; repeats: number }>(); // read-only

  const logWarn = (msg: string, fields: Record<string, unknown>): void => {
    log.warn(msg, { ...opts.logFields, ...fields });
  };

  const blocked = (
    code: BreakerBlockedResult['error']['code'],
    message: string,
  ): BreakerBlockedResult => ({ ok: false, error: { code, message } });

  const wrapExecute = (toolName: string, execute: AnyExecute): AnyExecute => {
    return async (input: unknown, options: unknown): Promise<unknown> => {
      const argsHash = canonicalHash(input);
      const exactKey = `${toolName}:${argsHash}`;


      if (halted.has(toolName)) {
        const n = toolFailures.get(toolName) ?? 0;
        logWarn('breaker: chamada bloqueada (same_tool_failure halt)', {
          tool: toolName,
          mode: 'same_tool_failure',
          failures: n,
          args_hash: argsHash,
        });
        return blocked(
          'circuit_breaker_same_tool',
          `the tool ${toolName} was DISABLED by the circuit breaker this turn: it piled up ${n} failures with varied arguments. Don't call it again this turn — carry on with what you already have or end the turn explaining the deadlock.`,
        );
      }
      const exactCount = exactFailures.get(exactKey) ?? 0;
      if (exactCount >= t.exactFailureBlock) {
        logWarn('breaker: chamada bloqueada (exact_failure)', {
          tool: toolName,
          mode: 'exact_failure',
          failures: exactCount,
          args_hash: argsHash,
        });
        return blocked(
          'circuit_breaker_exact_failure',
          `call BLOCKED by the circuit breaker: ${toolName} has already failed ${exactCount}x with exactly these same arguments this turn — repeating won't work. Change the approach (different arguments or another tool) or end the turn explaining the deadlock.`,
        );
      }
      const prog = readOnly.has(toolName) ? progress.get(exactKey) : undefined;
      if (prog !== undefined && prog.repeats >= t.noProgressBlock) {
        logWarn('breaker: chamada bloqueada (idempotent_no_progress)', {
          tool: toolName,
          mode: 'idempotent_no_progress',
          repeats: prog.repeats,
          args_hash: argsHash,
        });
        return blocked(
          'circuit_breaker_no_progress',
          `call BLOCKED by the circuit breaker: ${toolName} has already returned the SAME result ${prog.repeats}x in a row — rereading brings no new information. Use the information you already have or end the turn.`,
        );
      }


      const result = await execute(input, options);
      const warnings: string[] = [];

      if (isFailureResult(result)) {
        const exact = exactCount + 1;
        exactFailures.set(exactKey, exact);
        const perTool = (toolFailures.get(toolName) ?? 0) + 1;
        toolFailures.set(toolName, perTool);

        if (perTool >= t.sameToolFailureHalt) {
          halted.add(toolName);
          logWarn('breaker: tool disabled for the rest of the run (same_tool_failure halt)', {
            tool: toolName,
            mode: 'same_tool_failure',
            failures: perTool,
          });
        }
        if (exact >= t.exactFailureWarn) {
          warnings.push(
            `${toolName} has already failed ${exact}x with these same arguments this turn; from ${t.exactFailureBlock} identical failures on, the call will be blocked — change the approach.`,
          );
          logWarn('breaker: warn (exact_failure)', {
            tool: toolName,
            mode: 'exact_failure',
            failures: exact,
            args_hash: argsHash,
          });
        }
        if (perTool >= t.sameToolFailureWarn && !halted.has(toolName)) {
          warnings.push(
            `${toolName} piled up ${perTool} failures this turn; at ${t.sameToolFailureHalt} failures the tool will be disabled.`,
          );
          logWarn('breaker: warn (same_tool_failure)', {
            tool: toolName,
            mode: 'same_tool_failure',
            failures: perTool,
          });
        }
      } else if (readOnly.has(toolName)) {
        const resultHash = canonicalHash(result);
        const prev = progress.get(exactKey);
        const repeats = prev !== undefined && prev.lastResultHash === resultHash ? prev.repeats + 1 : 1;
        progress.set(exactKey, { lastResultHash: resultHash, repeats });
        if (repeats >= t.noProgressWarn) {
          warnings.push(
            `${toolName} returned the same result ${repeats}x in a row — you're not making progress; don't repeat this reading unless needed.`,
          );
          logWarn('breaker: warn (idempotent_no_progress)', {
            tool: toolName,
            mode: 'idempotent_no_progress',
            repeats,
            args_hash: argsHash,
          });
        }
      }

      // ponytail: aviso só anexa em resultado-objeto (toda tool do run devolve
      // objeto); outro shape passa intocado — anexar mudaria o tipo do resultado.
      if (warnings.length > 0 && typeof result === 'object' && result !== null && !Array.isArray(result)) {
        return { ...(result as Record<string, unknown>), breaker_warning: warnings.join(' ') };
      }
      return result;
    };
  };

  const wrapped: ToolSet = {};
  for (const [name, def] of Object.entries(tools)) {
    const tool = def as WrappableTool;
    if (tool.execute === undefined) {
      wrapped[name] = def;
      continue;
    }
    wrapped[name] = { ...def, execute: wrapExecute(name, tool.execute.bind(def) as AnyExecute) } as typeof def;
  }
  return wrapped;
}
