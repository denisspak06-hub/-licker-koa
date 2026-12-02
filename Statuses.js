// Єдиний словник статусів акаунта. Його використовують і main.js, і clickAccount.js,
// щоб бекенд завжди віддавав клієнту одні й ті самі назви.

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

// Термінальні статуси: сесія завершилась, але користувач має їх бачити,
// поки сам не перезапустить акаунт (на відміну від Standby, який просто знімає картку з "активних").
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
  ["queued", STATUS.QUEUED],
  ["loading", STATUS.LOADING],
  ["connecting", STATUS.LOADING],
  ["clicking", STATUS.CLICKING],
  ["in battle", STATUS.IN_BATTLE],
  ["in-battle", STATUS.IN_BATTLE],
  ["paused", STATUS.PAUSED],
  ["refreshing", STATUS.REFRESHING],
  ["unglitching", STATUS.UNGLITCHING],
  ["glitched", STATUS.GLITCHED],
  ["invalid credentials", STATUS.INVALID_CREDENTIALS],
  ["invalid-credentials", STATUS.INVALID_CREDENTIALS],
  ["blocked", STATUS.BLOCKED],
  ["battle ended", STATUS.BATTLE_ENDED],
  ["battle-ended", STATUS.BATTLE_ENDED],
  ["error", STATUS.ERROR],
]);

/**
 * Приводить довільний рядок статусу до одного зі STATUS.*.
 * Порожнє значення -> Standby. Невідомі рядки від старих модулів (наприклад leaveAccount)
 * лишаються "Refreshing", як і було раніше.
 */
export function normalizeStatus(raw) {
  if (!raw) return STATUS.STANDBY;
  const key = String(raw).trim().toLowerCase();
  return ALIASES.get(key) ?? STATUS.REFRESHING;
}

export const isTerminalStatus = (status) => TERMINAL_STATUSES.has(normalizeStatus(status));