import type { ToolSet } from "ai";


export function apresentacaoEncerraTurno(result: unknown): boolean {
  return !(
    typeof result === "object" &&
    result !== null &&
    "ok" in result &&
    result.ok === false &&
    (!("code" in result) || result.code !== "catalog_presentation_agent_paused")
  );
}


export function terminalizarApresentacaoNoTurno(
  tools: ToolSet,
  name: string,
  activated: () => void,
  terminalOnResult: (result: unknown) => boolean = () => true,
): ToolSet {
  let tail: Promise<unknown> = Promise.resolve();
  let terminal = false;
  return Object.fromEntries(
    Object.entries(tools).map(([toolName, definition]) => {
      if (typeof definition.execute !== "function") return [toolName, definition];
      const execute = definition.execute.bind(definition);
      return [
        toolName,
        {
          ...definition,
          execute: (input: never, options: never) => {
            const run = tail.then(async () => {
              if (terminal) {
                return {
                  ok: false,
                  error: { code: "catalog_presentation_terminal", message: "The turn ended." },
                };
              }
              if (toolName === name) {
                try {
                  const result = await execute(input, options);
                  if (terminalOnResult(result)) {
                    terminal = true;
                    activated();
                  }
                  return result;
                } catch (error) {


                  terminal = true;
                  activated();
                  throw error;
                }
              }
              return execute(input, options);
            });
            tail = run.catch(() => undefined);
            return run;
          },
        },
      ];
    }),
  );
}
