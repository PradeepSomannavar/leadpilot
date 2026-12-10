


export const START_NODE = "trigger-1";
export const WAIT_NODE = "wait-1";
export const MESSAGE_NODE = "action-1";
export const REPLY_NODE = "reply-1";
export const END_NODE = "end-1";
export const DECLINED_NODE = "end-2";

const DAY_MS = 24 * 60 * 60 * 1000;


export const WAIT_MS = DAY_MS;

export const REPLY_DEADLINE_MS = 2 * DAY_MS;


export const DEMO_GRAPH = {
  nodes: [
    { id: START_NODE, type: "trigger", label: "Início", position: { x: 0, y: 0 }, config: {} },
    {
      id: WAIT_NODE,
      type: "wait",
      label: "Espera 1 dia",
      position: { x: 240, y: 0 },
      config: { mode: "fixed", duration_ms: WAIT_MS },
    },
    {
      id: MESSAGE_NODE,
      type: "action",
      label: "Retoma o contato",
      position: { x: 480, y: 0 },
      config: {
        mode: "text",
        body: "Oi! Passando para saber se você ainda tem interesse. Posso ajudar em algo?",
      },
    },
    {
      id: REPLY_NODE,
      type: "match_reply",
      label: "Espera a resposta",
      position: { x: 720, y: 0 },
      config: {
        branches: [{ id: "quer-seguir", label: "Quer seguir", op: "contains", pattern: "sim" }],
        grace_timeout_ms: REPLY_DEADLINE_MS,
      },
    },
    {
      id: END_NODE,
      type: "end",
      label: "Encerra",
      position: { x: 960, y: 120 },
      config: { outcome: "exhausted" },
    },
    {
      id: DECLINED_NODE,
      type: "end",
      label: "Encerra: quis seguir",
      position: { x: 960, y: -120 },
      config: { outcome: "converted" },
    },
  ],
  edges: [
    { id: "e1", source: START_NODE, target: WAIT_NODE, priority: 0, condition: { type: "always" } },
    { id: "e2", source: WAIT_NODE, target: MESSAGE_NODE, priority: 0, condition: { type: "always" } },
    { id: "e3", source: MESSAGE_NODE, target: REPLY_NODE, priority: 0, condition: { type: "always" } },
    {
      id: "e4",
      source: REPLY_NODE,
      target: DECLINED_NODE,
      priority: 0,
      condition: { type: "branch", branch_id: "quer-seguir" },
    },
    {
      id: "e5",
      source: REPLY_NODE,
      target: END_NODE,
      priority: 0,
      condition: { type: "branch", branch_id: "no_reply" },
    },

    { id: "e6", source: REPLY_NODE, target: END_NODE, priority: 0, condition: { type: "always" } },
  ],
};
