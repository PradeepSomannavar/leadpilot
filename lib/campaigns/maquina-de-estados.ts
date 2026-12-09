
import { CAMPAIGN_STATUSES, type CampaignStatus } from "./tipos";


const ALLOWED: Record<CampaignStatus, readonly CampaignStatus[]> = {
  draft: ["preparing", "cancelled"],
  preparing: ["ready", "failed"],

  ready: ["draft", "scheduled", "running", "cancelled"],
  scheduled: ["running", "paused", "cancelled"],
  running: ["paused", "completed", "cancelled", "failed"],
  paused: ["running", "scheduled", "cancelled"],

  completed: [],
  cancelled: [],


  failed: ["draft"],
};

export type TransitionResult =
  | { pode: true }
  | { pode: false; motivo: string };


export function isCampaignStatus(value: string): value is CampaignStatus {
  return (CAMPAIGN_STATUSES as readonly string[]).includes(value);
}

export function canTransition(from: CampaignStatus, to: CampaignStatus): TransitionResult {
  if (from === to) {


    return { pode: false, motivo: `The campaign is already in "${from}".` };
  }
  if (ALLOWED[from].includes(to)) return { pode: true };
  return { pode: false, motivo: `A campaign in "${from}" can't move to "${to}".` };
}


export function isEditable(status: CampaignStatus): boolean {
  return status === "draft";
}


export function isTerminal(status: CampaignStatus): boolean {
  return ALLOWED[status].length === 0;
}


export function destinationsFor(status: CampaignStatus): readonly CampaignStatus[] {
  return ALLOWED[status];
}
