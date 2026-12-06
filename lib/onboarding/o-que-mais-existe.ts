
import { NAV_DESTINATIONS } from "@/lib/navigation/registry";


const CURATION: {
  href: string;
  comoChamar: string;
  porQue: string;
  comoFunciona: string[];
}[] = [
  {
    href: "/app/inbox",
    comoChamar: "The conversations",
    porQue: "This is where conversations arrive, with you and it responding side by side.",
    comoFunciona: [
      "The client sends a message on WhatsApp",
      "It responds on its own, following the house rules you wrote",
      "If you join the conversation, it steps aside and lets you take over",
    ],
  },
  {
    href: "/app/kanban",
    comoChamar: "The client board",
    porQue: "Each client becomes a card, and it moves the card on its own as the conversation progresses.",
    comoFunciona: [
      "Each client becomes a card, in the first column",
      "As the conversation progresses, it moves the card between columns on its own",
      "You can drag the card by hand whenever you want — the board is yours",
    ],
  },
  {
    href: "/app/ai/followups",
    comoChamar: "Reconnect with people who disappeared",
    porQue: "So no client disappears into silence — it reaches back out on its own, at the right time.",


    comoFunciona: [
      "The client stops responding in the middle of the conversation",
      "After the time you set, it sends a message bringing up the topic again",
      "If the client responds, the follow-up stops right away — no one is chased",
      "If the client asks to stop, it stops and doesn't write again",
      "And you can pause, postpone, skip a step, or cancel whenever you want",
    ],
  },
  {
    href: "/app/radar",
    comoChamar: "What's going cold",
    porQue: "Who's gone cold and is still open, so you can act before losing them.",
    comoFunciona: [
      "It tracks how long each open deal has gone without a response",
      "The ones going cold rise to the top of this list",
      "You decide who deserves a nudge from you, instead of finding out too late",
    ],
  },
  {
    href: "/app/ai/inbox",
    comoChamar: "When it asks for help",
    porQue: "When it gets stuck on something only a person can solve, the request shows up here.",
    comoFunciona: [
      "It runs into something it can't decide on its own — a discount, an exception, a strange case",
      "Instead of making something up, it stops and opens a request here",
      "You decide, and it moves forward again with your answer",
    ],
  },
  {

    href: "/app/ai/cases/avisos",
    comoChamar: "Get notified on your WhatsApp",
    porQue: "You don't keep the system open all day — but you do keep WhatsApp open.",

    comoFunciona: [
      "You choose a team number to receive alerts",
      "When it gets stuck and opens a help request, a message arrives at that number, right away",
      "The message brings the subject and a link that opens the conversation — and never the client's phone number",
      "Replying to that number doesn't reach the client: it's for the team only",
      "If you turn the option on, the team can also guide the AI by replying to the alert with RESPONDER or PERGUNTAR",
    ],
  },
  {
    href: "/app/ai/proposals",
    comoChamar: "Its ideas",
    porQue: "Over time it suggests its own improvements — and you decide whether they go live.",


    comoFunciona: [
      "It tracks its own conversations and notices what could go better",
      "Writes the suggestion here, in Portuguese, and waits",
      "Nothing changes on its own: it only takes effect when YOU approve it",
    ],
  },
];

export interface SystemFeature {
  href: string;

  comoChamar: string;

  label: string;

  descricao: string;

  porQue: string;

  comoFunciona: string[];
}

export function otherSystemFeatures(): SystemFeature[] {
  const byHref = new Map(NAV_DESTINATIONS.map((d) => [d.href as string, d]));
  return CURATION.flatMap((c) => {
    const d = byHref.get(c.href);
    // Destino que saiu do registro não vira card órfão apontando para o vazio.
    if (!d) return [];
    return [
      {
        href: c.href,
        comoChamar: c.comoChamar,
        label: d.label,
        descricao: d.description,
        porQue: c.porQue,
        comoFunciona: c.comoFunciona,
      },
    ];
  });
}
