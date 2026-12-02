export const STATUS = Object.freeze({
  STANDBY: "Standby",
  QUEUED: "Queued",
  LOADING: "Loading",
  CLICKING: "Clicking",
  IN_BATTLE: "In Battle",
  PAUSED: "Paused",
  REFRESHING: "Refreshing",
  UNGLITCHING: "Unglitching",
  GLITCHED: "Glitched",
  INVALID_CREDENTIALS: "Invalid Credentials",
  BLOCKED: "Blocked",
  BATTLE_ENDED: "Battle Ended",
  ERROR: "Error",
});

export const TERMINAL_STATUSES = new Set([
  STATUS.INVALID_CREDENTIALS,
  STATUS.BLOCKED,
  STATUS.BATTLE_ENDED,
  STATUS.ERROR,
]);

const ALIASES = new Map([
  ["standby", STATUS.STANDBY],
  ["idle", STATUS.STANDBY],
  ["stopped", STATUS.STANDBY],
  ["left", STATUS.STANDBY],
  ["left battle", STATUS.STANDBY],
  ["queued", STATUS.QUEUED],
  ["loading", STATUS.LOADING],
  ["connecting", STATUS.LOADING],
  ["logging in", STATUS.LOADING],
  ["clicking", STATUS.CLICKING],
  ["in battle", STATUS.IN_BATTLE],
  ["in-battle", STATUS.IN_BATTLE],
  ["paused", STATUS.PAUSED],
  ["refreshing", STATUS.REFRESHING],
  ["auto-refresh", STATUS.REFRESHING],
  ["unglitching", STATUS.UNGLITCHING],
  ["leaving", STATUS.UNGLITCHING],
  ["exiting", STATUS.UNGLITCHING],
  ["glitched", STATUS.GLITCHED],
  ["glitch", STATUS.GLITCHED],
  ["invalid credentials", STATUS.INVALID_CREDENTIALS],
  ["invalid-credentials", STATUS.INVALID_CREDENTIALS],
  ["blocked", STATUS.BLOCKED],
  ["battle ended", STATUS.BATTLE_ENDED],
  ["battle-ended", STATUS.BATTLE_ENDED],
  ["error", STATUS.ERROR],
]);

export function normalizeStatus(raw) {
  if (!raw) return STATUS.STANDBY;
  const key = String(raw).trim().toLowerCase();
  return ALIASES.get(key) ?? STATUS.REFRESHING;
}

export const isTerminalStatus = (status) => TERMINAL_STATUSES.has(normalizeStatus(status));
