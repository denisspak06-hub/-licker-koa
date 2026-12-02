import dotenv from "dotenv";
dotenv.config();

export const ENABLE_INCOMING = process.env.ENABLE_INCOMING;
export const ENABLE_OUTGOING = process.env.ENABLE_OUTGOING;
export const ENABLE_BASIC_INCOMING = process.env.ENABLE_BASIC_INCOMING;
export const ENABLE_BASIC_OUTGOING = process.env.ENABLE_BASIC_OUTGOING;
export const ENABLE_INFO = process.env.ENABLE_INFO;
export const ENABLE_ERROR = process.env.ENABLE_ERROR;
export const ENABLE_WARNING = process.env.ENABLE_WARNING;
export const IO_EMIT = process.env.IO_EMIT;
export const IO_ONEVENT = process.env.IO_ONEVENT;
export const CAPTCHA_HANDLING = process.env.CAPTCHA_HANDLING === "true";
export const CAPTCHA_THREADS = Number(process.env.CAPTCHA_THREADS) || 2;
export const CAPTCHA_POOL_SIZE = Number(process.env.CAPTCHA_POOL_SIZE) || 5;
export const CAPTCHA_MAX_THREADS = Number(process.env.CAPTCHA_MAX_THREADS) || 10;
// В .env ключ называется CAPMONSTER_API_KEY (CapMonster Cloud); CAPSOLVER_API_KEY оставляем для совместимости.
export const CAPSOLVER_API_KEY = process.env.CAPSOLVER_API_KEY || process.env.CAPMONSTER_API_KEY;
export const MAX_CLICKER_INTERVAL_TIMEOUT = Number(process.env.MAX_CLICKER_INTERVAL_TIMEOUT) || 120;
export const MIN_CLICKER_INTERVAL_TIMEOUT = Number(process.env.MIN_CLICKER_INTERVAL_TIMEOUT) || 70;
export const MAX_CONCURRENCY = Math.max(1, Number(process.env.MAX_CONCURRENCY) || 50);
// Глитч (перезаход без выхода из боя): пауза между перезаходами.
export const GLITCH_INTERVAL_MS = Math.max(2000, Number(process.env.GLITCH_INTERVAL_MS) || 5000);
export const IN_BATTLE_REFRESH_TIMEOUT = Number(process.env.IN_BATTLE_REFRESH_TIMEOUT) || 90000;

export const PORT = Number(process.env.PORT) || 3006;
export const MAX_CONCURRENT_ACCOUNTS = MAX_CONCURRENCY;
export const START_STAGGER_MS = Math.max(20, Number(process.env.STAGGER_START_MS) || 120);
export const TANKI_CONFIG = {
  locale: process.env.TANKI_LOCALE || "ru",
  clientType: process.env.TANKI_CLIENT_TYPE || "WEB",
};