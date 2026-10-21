import type { MissionState } from "@edr/protocol";

const ACTIVE_AFTER_DISPATCH: MissionState[] = [
  "EN_ROUTE",
  "ON_SCENE",
  "ASSESSING",
  "AWAITING_APPROVAL",
  "MITIGATING",
];

export const TRANSITIONS: Record<MissionState, readonly MissionState[]> = {
  IDLE: ["DETECTED", "ABORTED"],
  DETECTED: ["ANALYZING", "ABORTED"],
  ANALYZING: ["DISPATCH_READY", "ABORTED"],
  DISPATCH_READY: ["DISPATCHED", "ABORTED"],
  DISPATCHED: ["EN_ROUTE", "ABORTED"],
  EN_ROUTE: ["ON_SCENE", "CYBER_ALERT", "QUARANTINED", "ABORTED"],
  CYBER_ALERT: ["NAV_RECOVERY", "QUARANTINED", "ABORTED"],
  NAV_RECOVERY: [...ACTIVE_AFTER_DISPATCH, "CYBER_ALERT", "QUARANTINED", "ABORTED"],
  ON_SCENE: ["ASSESSING", "CYBER_ALERT", "QUARANTINED", "ABORTED"],
  ASSESSING: ["AWAITING_APPROVAL", "CYBER_ALERT", "QUARANTINED", "ABORTED"],
  AWAITING_APPROVAL: ["MITIGATING", "CYBER_ALERT", "QUARANTINED", "ABORTED"],
  MITIGATING: ["RESOLVED", "CYBER_ALERT", "QUARANTINED", "ABORTED"],
  QUARANTINED: ["REASSIGNING", "ABORTED"],
  REASSIGNING: ["DISPATCHED", "ABORTED"],
  RESOLVED: [],
  ABORTED: [],
};

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: MissionState,
    readonly to: MissionState,
  ) {
    super(`illegal mission transition ${from} -> ${to}`);
  }
}

export interface Transition {
  t: number;
  from: MissionState;
  to: MissionState;
  reason: string;
}

export class MissionMachine {
  private current: MissionState = "IDLE";
  readonly history: Transition[] = [];

  get state(): MissionState {
    return this.current;
  }

  get terminal(): boolean {
    return TRANSITIONS[this.current].length === 0;
  }

  can(to: MissionState): boolean {
    return TRANSITIONS[this.current].includes(to);
  }

  go(to: MissionState, t: number, reason: string): Transition {
    if (!this.can(to)) throw new IllegalTransitionError(this.current, to);
    const tr = { t, from: this.current, to, reason };
    this.current = to;
    this.history.push(tr);
    return tr;
  }
}
