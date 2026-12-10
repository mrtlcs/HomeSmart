import type { DiscoveredEntity } from "./types/discovery";
import { CHILD_LOCK_BLOCKED } from "./childLock";

export interface Confirmation {
  id: string;
  command: string;
  expiresAt: number;
  label: string;
}

/** Only a repeat of the same command on the same device can confirm a tap. */
export function nextConfirmation(
  previous: Confirmation | undefined,
  entity: DiscoveredEntity,
  service: string,
  payload: Record<string, unknown> | undefined,
  now: number,
): Confirmation | undefined {
  if (!entity.confirm) return;
  const id = entity.entity_id;
  const command = JSON.stringify([service, payload]);
  if (previous?.id === id && previous.command === command && now < previous.expiresAt) return;
  const label = entity.domain === "scene" ? "confirmRun"
    : service === "turn_on" ? "confirmTurnOn"
    : service === "turn_off" ? "confirmTurnOff" : "confirmTapAgain";
  return { id, command, label, expiresAt: now + 3000 };
}

export const commandResult = (result: unknown): "blocked" | "accepted" =>
  result === CHILD_LOCK_BLOCKED ? "blocked" : "accepted";
