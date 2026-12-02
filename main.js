import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import clickAccount from "./Applications/clickAccount.js";
import leaveAccount from "./Applications/leaveAccount.js";
import {
  startCaptchaSolversPool,
  pingCaptchaSolverPool,
} from "./Applications/CaptchaProvider/index.js";
import { STATUS, normalizeStatus, isTerminalStatus } from "./Statuses.js";
import { CAPTCHA_HANDLING, MAX_CONCURRENCY } from "./config.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const ACCOUNTS_FILE = path.join(__dirname, "accounts.json");
const PROXIES_DIR = path.join(__dirname, "proxies");
const ROOT_PROXIES_FILE = path.join(__dirname, "theproxys.json");

const DEFAULT_F5_CYCLE_MS = 5000;
const STAGGER_START_MS = Math.max(0, Number(process.env.STAGGER_START_MS) || 120);
const STAGGER_JITTER_MIN_MS = 50;
const STAGGER_JITTER_MAX_MS = 150;
const CAPTCHA_POOL_ENABLED =
  String(process.env.CAPTCHA_POOL_ENABLED || "").toLowerCase() === "true" && CAPTCHA_HANDLING;

let proxyPoolCache = [];
let proxyPoolCursor = 0;

function getStaggerDelayMs(index = 0) {
  if (index <= 0) return 0;
  if (process.env.STAGGER_START_MS !== undefined) {
    return index * STAGGER_START_MS;
  }
  const step =
    STAGGER_JITTER_MIN_MS +
    Math.floor(Math.random() * (STAGGER_JITTER_MAX_MS - STAGGER_JITTER_MIN_MS + 1));
  return index * step;
}

function normalizeProxy(proxyUrl) {
  if (!proxyUrl || String(proxyUrl).trim() === "") return null;
  const p = String(proxyUrl).trim().split(/\s+/)[0];
  if (!p) return null;
  if (!p.includes("://")) {
    return `socks5://${p}`;
  }
  return p;
}

function parseProxiesContent(content) {
  const result = [];
  const trimmed = String(content || "").trim();
  if (!trimmed) return result;

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of arr) {
        if (typeof item === "string") {
          const norm = normalizeProxy(item);
          if (norm) result.push(norm);
        } else if (item && typeof item === "object" && item.proxyUrl) {
          const norm = normalizeProxy(item.proxyUrl);
          if (norm) result.push(norm);
        }
      }
      return result;
    } catch {}
  }

  for (const line of trimmed.split(/\r?\n/)) {
    const cleanLine = line.replace(/^\s*#.*$/, "").trim();
    if (!cleanLine) continue;
    const norm = normalizeProxy(cleanLine);
    if (norm) result.push(norm);
  }
  return result;
}

function loadProxiesFromFolder() {
  const collected = [];

  if (fs.existsSync(PROXIES_DIR) && fs.statSync(PROXIES_DIR).isDirectory()) {
    const files = fs
      .readdirSync(PROXIES_DIR)
      .filter((f) => /\.(json|txt)$/i.test(f) || !path.extname(f))
      .sort();

    for (const file of files) {
      const fullPath = path.join(PROXIES_DIR, file);
      try {
        if (fs.statSync(fullPath).isFile()) {
          const raw = fs.readFileSync(fullPath, "utf-8");
          collected.push(...parseProxiesContent(raw));
        }
      } catch (err) {
        console.error(`Error reading proxy file ${fullPath}:`, err.message);
      }
    }
  }

  if (collected.length === 0 && fs.existsSync(ROOT_PROXIES_FILE)) {
    try {
      const raw = fs.readFileSync(ROOT_PROXIES_FILE, "utf-8");
      collected.push(...parseProxiesContent(raw));
    } catch (err) {
      console.error("Error reading root theproxys.json:", err.message);
    }
  }

  proxyPoolCache = Array.from(new Set(collected));
  return proxyPoolCache;
}

function getNextProxyFromPool() {
  const pool = loadProxiesFromFolder();
  if (!pool.length) return null;
  const proxy = pool[proxyPoolCursor % pool.length];
  proxyPoolCursor = (proxyPoolCursor + 1) % pool.length;
  return proxy;
}

function ensureAccountHasProxy(accountObj) {
  const existing = normalizeProxy(accountObj?.proxyUrl);
  return { ...accountObj, proxyUrl: existing || "" };
}

function getAccounts({ autoAssign = false } = {}) {
  let accounts = [];
  if (fs.existsSync(ACCOUNTS_FILE)) {
    try {
      const data = fs.readFileSync(ACCOUNTS_FILE, "utf-8");
      const parsed = JSON.parse(data);
      if (Array.isArray(parsed)) {
        accounts = parsed;
      }
    } catch (err) {
      console.error("Error reading accounts.json:", err);
      return [];
    }
  }

  if (!autoAssign) return accounts;
  return accounts.map((acc) => ensureAccountHasProxy(acc));
}

function findStoredAccount(accountName) {
  if (!accountName) return null;
  const list = getAccounts({ autoAssign: false });
  return list.find((a) => a.account === accountName) || null;
}

function saveAccounts(accounts) {
  try {
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), "utf-8");
  } catch (err) {
    console.error("Error writing accounts.json:", err);
  }
}

const MIME_TYPES = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/accounts") {
    if (req.method === "GET") {
      const accounts = getAccounts({ autoAssign: true });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(accounts));
      return;
    } else if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        try {
          const newAccount = JSON.parse(body);
          if (!newAccount || typeof newAccount.account !== "string" || !newAccount.account.trim()) {
            throw new Error("account is required");
          }
          const accounts = getAccounts({ autoAssign: false });
          const existingIdx = accounts.findIndex((a) => a.account === newAccount.account);

          const { proxyUrl: incomingProxy, ...rest } = newAccount;
          const cleanIncomingProxy = normalizeProxy(incomingProxy);
          const merged = {
            ...(existingIdx >= 0 ? accounts[existingIdx] : {}),
            ...rest,
            proxyUrl: cleanIncomingProxy || "",
          };
          const preparedAccount = ensureAccountHasProxy(merged);

          if (existingIdx >= 0) {
            accounts[existingIdx] = preparedAccount;
          } else {
            accounts.push(preparedAccount);
          }
          saveAccounts(accounts);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(preparedAccount));
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid JSON payload" }));
        }
      });
      return;
    } else if (req.method === "DELETE") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        try {
          const { account } = JSON.parse(body);
          let accounts = getAccounts({ autoAssign: false });
          accounts = accounts.filter((a) => a.account !== account);
          saveAccounts(accounts);
          stopSingleAccount(account);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true }));
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid JSON payload" }));
        }
      });
      return;
    }
  }

  let filePath = path.join(PUBLIC_DIR, url.pathname === "/" ? "index.html" : url.pathname);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("404 Not Found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    fs.createReadStream(filePath).pipe(res);
  });
});

const maxConcurrency = Math.max(1, Number(MAX_CONCURRENCY) || 50);
const JOB_RETRY_DELAY_MS = Math.max(250, Number(process.env.RESTART_AFTER_ERROR_DELAY) || 600);

let activeRequests = 0;
let queueDispatchTimer = null;
const queue = [];
const queuedOrRunningAccounts = new Set();
const leavingAccounts = new Set();
const stoppedAccounts = new Set();
const lastAccountStatuses = new Map();
const controllers = new Map();

const generations = new Map();
const nextGeneration = (account) => {
  const g = (generations.get(account) || 0) + 1;
  generations.set(account, g);
  return g;
};
const isCurrent = (job) => generations.get(job.account) === job.gen && !stoppedAccounts.has(job.account);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

const originalEmit = io.emit.bind(io);
io.emit = (event, ...args) => {
  const payload = args[0];
  if (event === "update-status" && payload?.account) {
    const status = normalizeStatus(payload.status);
    if (status === STATUS.STANDBY) {
      lastAccountStatuses.delete(payload.account);
    } else {
      const prev = lastAccountStatuses.get(payload.account);
      const glitched =
        status === STATUS.GLITCHED ||
        (typeof payload.glitched === "boolean"
          ? payload.glitched
          : status === STATUS.REFRESHING && Boolean(prev?.glitched));
      lastAccountStatuses.set(payload.account, {
        ...prev,
        ...payload,
        status,
        stage: status,
        glitched,
        timestamp: typeof payload.timestamp === "number" ? payload.timestamp : Date.now(),
      });
    }
  }
  return originalEmit(event, ...args);
};

const PORT = process.env.PORT || 3006;
server.listen(PORT, () => {
  console.log(
    `Server started on http://localhost:${PORT} (MAX_CONCURRENCY=${maxConcurrency}, F5=${DEFAULT_F5_CYCLE_MS}ms)`
  );
  const loadedProxies = loadProxiesFromFolder();
  console.log(`Loaded ${loadedProxies.length} proxies from folder/config`);
  const allAccounts = getAccounts({ autoAssign: true });
  console.log(`Total stored accounts: ${allAccounts.length}`);
  if (CAPTCHA_POOL_ENABLED) {
    try {
      startCaptchaSolversPool();
    } catch (err) {
      console.error("Failed to start captcha pool on boot:", err);
    }
  }
});

function normalizeSide(side) {
  if (side === "Alpha" || side === "A") return "A";
  if (side === "Bravo" || side === "B") return "B";
  return "J";
}

function removeFromQueue(account) {
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].account === account) queue.splice(i, 1);
  }
}

function emitStatusUpdate(payload = {}) {
  if (!payload.account) return;
  const normalizedStatus = normalizeStatus(payload.status);
  const prev = lastAccountStatuses.get(payload.account);
  const now = typeof payload.timestamp === "number" ? payload.timestamp : Date.now();

  const glitched =
    normalizedStatus !== STATUS.STANDBY &&
    !["Queued", "Loading", "Clicking"].includes(normalizedStatus) &&
    (normalizedStatus === STATUS.GLITCHED ||
      (typeof payload.glitched === "boolean"
        ? payload.glitched
        : normalizedStatus === STATUS.REFRESHING && Boolean(prev?.glitched)));

  let glitchTime = null;
  if (glitched || normalizedStatus === STATUS.REFRESHING) {
    glitchTime =
      typeof payload.glitchTime === "number" && payload.glitchTime > 0
        ? payload.glitchTime
        : prev?.glitchTime || now;
  }

  const refreshDuration =
    Number(payload.refreshDuration) > 0
      ? Number(payload.refreshDuration)
      : Number(payload.refreshInMs) > 0
        ? Number(payload.refreshInMs)
        : prev?.refreshDuration || DEFAULT_F5_CYCLE_MS;

  const enriched = {
    ...prev,
    ...payload,
    status: normalizedStatus,
    stage: normalizedStatus,
    glitched,
    timestamp: now,
    glitchTime,
    refreshDuration,
  };

  if (normalizedStatus === STATUS.STANDBY) {
    lastAccountStatuses.delete(enriched.account);
  } else {
    lastAccountStatuses.set(enriched.account, enriched);
  }

  io.emit("update-status", enriched);
}

function markAccountGlitched(account, extra = {}) {
  if (!account) return;
  emitStatusUpdate({
    account,
    status: STATUS.GLITCHED,
    glitched: true,
    glitchTime: Date.now(),
    timestamp: Date.now(),
    ...extra,
  });
}

function parseTankiConfig(tankiConfig) {
  try {
    return typeof tankiConfig === "string" ? JSON.parse(tankiConfig) : tankiConfig || {};
  } catch {
    return {};
  }
}

function enqueueClickAccount(data = {}, { initialStatus = STATUS.QUEUED } = {}) {
  const { account, force } = data;
  if (!account) return;

  if (!force && (queuedOrRunningAccounts.has(account) || leavingAccounts.has(account))) return;

  const stored = findStoredAccount(account) || {};
  const password = data.password || stored.password;
  const rank = data.rank ?? stored.rank ?? 20;
  const battleLink = data.battleLink || stored.battleLink;
  const side = data.side || stored.side || "Alpha";
  const proxyUrl = normalizeProxy(data.proxyUrl) || normalizeProxy(stored.proxyUrl) || null;

  if (CAPTCHA_POOL_ENABLED) {
    try {
      pingCaptchaSolverPool();
    } catch {}
  }

  stoppedAccounts.delete(account);
  leavingAccounts.delete(account);
  const gen = nextGeneration(account);
  controllers.get(account)?.stop();
  io.emit(`stop-click-${account}`);
  removeFromQueue(account);
  queuedOrRunningAccounts.add(account);

  queue.push({
    account,
    password,
    rank,
    battleLink,
    side: normalizeSide(side),
    tankiConfig: parseTankiConfig(data.tankiConfig),
    proxyUrl,
    gen,
    attempts: 0,
  });

  emitStatusUpdate({
    account,
    status: initialStatus,
    glitched: false,
    clickCount: 0,
    timestamp: Date.now(),
    refreshDuration: DEFAULT_F5_CYCLE_MS,
  });
  processQueue();
}

function stopSingleAccount(account, { silent = false } = {}) {
  if (!account) return;
  stoppedAccounts.add(account);
  nextGeneration(account);
  removeFromQueue(account);
  queuedOrRunningAccounts.delete(account);
  leavingAccounts.delete(account);
  controllers.get(account)?.stop();
  io.emit(`stop-click-${account}`);
  if (silent) return;

  lastAccountStatuses.delete(account);
  io.emit("update-status", {
    account,
    status: STATUS.STANDBY,
    glitched: false,
    timestamp: Date.now(),
  });
  io.emit("close-click-session", account);
}

async function unglitchAccount(data) {
  const account = typeof data === "string" ? data : data?.account;
  if (!account) return;

  if (leavingAccounts.has(account)) return;

  const stored = findStoredAccount(account) || {};
  const password = data?.password || stored.password;
  const battleLink = data?.battleLink || stored.battleLink || "";
  const cleanProxy = normalizeProxy(data?.proxyUrl) || normalizeProxy(stored.proxyUrl) || null;

  if (!password) {
    io.emit("new-message", {
      color: "red",
      message: `${account}: missing password to login and leave battle`,
    });
    emitStatusUpdate({ account, status: STATUS.INVALID_CREDENTIALS, glitched: false, timestamp: Date.now() });
    return;
  }

  stopSingleAccount(account, { silent: true });
  leavingAccounts.add(account);
  const gen = nextGeneration(account);

  emitStatusUpdate({
    account,
    status: STATUS.UNGLITCHING,
    glitched: false,
    timestamp: Date.now(),
  });

  let failed = null;
  try {
    await leaveAccount(
      account,
      password,
      true,
      null,
      io,
      parseTankiConfig(data?.tankiConfig),
      cleanProxy,
      battleLink
    );
  } catch (err) {
    failed = err;
    console.error(`Error in leaveAccount for ${account}:`, err);
  } finally {
    leavingAccounts.delete(account);
  }

  if (generations.get(account) !== gen) return;

  if (failed) {
    io.emit("new-message", {
      color: "red",
      message: `${account}: failed to leave battle (${failed?.message || failed})`,
    });
    emitStatusUpdate({ account, status: STATUS.ERROR, glitched: false, timestamp: Date.now() });
    return;
  }

  lastAccountStatuses.delete(account);
  io.emit("update-status", {
    account,
    status: STATUS.STANDBY,
    glitched: false,
    timestamp: Date.now(),
  });
  io.emit("close-click-session", account);
}

io.on("connection", async (socket) => {
  console.log("New server connection");

  for (const cachedStatus of lastAccountStatuses.values()) {
    socket.emit("update-status", cachedStatus);
  }

  socket.on("click", async (data) => {
    enqueueClickAccount(data);
  });

  socket.on("start-all", (items = []) => {
    const list =
      Array.isArray(items) && items.length > 0 ? items : getAccounts({ autoAssign: true });
    console.log(`[start-all] Enqueueing ${list.length} accounts with light stagger`);
    list.forEach((item, index) => {
      const delay = getStaggerDelayMs(index);
      if (delay === 0) {
        enqueueClickAccount(item);
      } else {
        setTimeout(() => enqueueClickAccount(item), delay);
      }
    });
  });

  socket.on("stop-click", (data) => {
    const account = typeof data === "string" ? data : data?.account;
    stopSingleAccount(account);
  });

  socket.on("pause-account", (data) => {
    const account = typeof data === "string" ? data : data?.account;
    if (!account) return;
    controllers.get(account)?.pause();
  });

  socket.on("refresh-account", (data) => {
    const account = typeof data === "string" ? data : data?.account;
    if (!account) return;
    const entry = controllers.get(account);
    if (entry?.active && typeof entry.refresh === "function") {
      entry.refresh();
      return;
    }
    const stored = findStoredAccount(account);
    if (stored) {
      const prevGlitched = Boolean(lastAccountStatuses.get(account)?.glitched);
      enqueueClickAccount(stored, { force: true, initialStatus: STATUS.REFRESHING });
      if (prevGlitched) {
        emitStatusUpdate({ account, status: STATUS.REFRESHING, glitched: true, timestamp: Date.now() });
      }
    }
  });

  socket.on("refresh-all", (items = []) => {
    const list =
      Array.isArray(items) && items.length > 0
        ? items
        : getAccounts({ autoAssign: true }).filter((a) => queuedOrRunningAccounts.has(a.account));
    for (const item of list) {
      const name = typeof item === "string" ? item : item?.account;
      if (!name) continue;
      const entry = controllers.get(name);
      if (entry?.active && typeof entry.refresh === "function") {
        entry.refresh();
      } else {
        const prevGlitched = Boolean(lastAccountStatuses.get(name)?.glitched);
        enqueueClickAccount(typeof item === "string" ? { account: name } : item, {
          force: true,
          initialStatus: STATUS.REFRESHING,
        });
        if (prevGlitched) {
          emitStatusUpdate({ account: name, status: STATUS.REFRESHING, glitched: true, timestamp: Date.now() });
        }
      }
    }
  });

  socket.on("unglitch-account", (data) => unglitchAccount(data));

  socket.on("leave-account", (data) => {
    const account = typeof data === "string" ? data : data?.account;
    if (!account) return;
    const entry = controllers.get(account);
    if (entry?.active && typeof entry.leave === "function") {
      entry.leave();
      return;
    }
    unglitchAccount(typeof data === "string" ? { account } : data);
  });

  socket.on("stop-all", () => {
    const accounts = getAccounts({ autoAssign: false });
    for (const acc of accounts) {
      stopSingleAccount(acc.account);
    }
    for (const accName of Array.from(queuedOrRunningAccounts)) {
      stopSingleAccount(accName);
    }
    for (const accName of Array.from(leavingAccounts)) {
      stopSingleAccount(accName);
    }
  });

  socket.on("restart-clicker", async (data) => {
    io.emit("new-message", {
      color: "green",
      message: `Clicker ${data} was restarted.`,
    });
    process.exit(0);
  });
});

function requeueLoopJob(job, delayMs, { keepGlitched = false } = {}) {
  if (!isCurrent(job) || leavingAccounts.has(job.account)) return;
  const attempts = job.attempts + 1;
  const prevGlitched = keepGlitched || Boolean(lastAccountStatuses.get(job.account)?.glitched);
  if (prevGlitched) {
    emitStatusUpdate({
      account: job.account,
      status: STATUS.GLITCHED,
      glitched: true,
      timestamp: Date.now(),
      refreshDuration: DEFAULT_F5_CYCLE_MS,
    });
  }
  setTimeout(() => {
    if (!isCurrent(job) || leavingAccounts.has(job.account)) return;
    queue.unshift({
      ...job,
      attempts,
      proxyUrl: getNextProxyFromPool() || job.proxyUrl || null,
    });
    processQueue();
  }, Math.max(100, delayMs));
}

async function runJob(job) {
  const { account } = job;

  const prior = controllers.get(account);
  if (prior) {
    prior.stop();
    await prior.done;
  }
  if (!isCurrent(job)) return;

  let resolveDone;
  const entry = {
    active: true,
    stop: () => {},
    pause: () => {},
    refresh: () => {},
    leave: null,
    done: new Promise((resolve) => (resolveDone = resolve)),
  };
  controllers.set(account, entry);

  try {
    console.log(
      `Processing account: ${account} (Side: ${job.side}, Proxy: ${job.proxyUrl || "Direct"})`
    );

    const outcome = await clickAccount(
      account,
      job.password,
      job.rank,
      job.battleLink,
      job.side,
      io,
      job.tankiConfig,
      {
        proxyUrl: job.proxyUrl,
        onStatus: (acc, status, extra = {}) => {
          if (isCurrent(job)) {
            const norm = normalizeStatus(status);
            emitStatusUpdate({
              account: acc,
              status: norm,
              glitched: norm === STATUS.GLITCHED ? true : extra.glitched,
              timestamp: Date.now(),
              ...extra,
            });
          }
        },
        registerControls: (handlers) => {
          Object.assign(entry, handlers);
          return () => {};
        },
      }
    );
    console.log(`Finished account: ${account} (${outcome?.reason})`);

    if (!isCurrent(job)) return;

    if (isTerminalStatus(outcome?.status)) {
      emitStatusUpdate({ account, status: outcome.status, glitched: false, timestamp: Date.now() });
      queuedOrRunningAccounts.delete(account);
      return;
    }

    if (outcome?.reason === "left" || leavingAccounts.has(account)) {
      lastAccountStatuses.delete(account);
      io.emit("update-status", { account, status: STATUS.STANDBY, glitched: false, timestamp: Date.now() });
      io.emit("close-click-session", account);
      queuedOrRunningAccounts.delete(account);
      return;
    }

    const keepGlitched =
      outcome?.reason === "battle-refresh-rearm" ||
      outcome?.reason === "manual-refresh" ||
      Boolean(lastAccountStatuses.get(account)?.glitched);
    const delayMs = Number(outcome?.delay) > 0 ? Number(outcome.delay) : JOB_RETRY_DELAY_MS;
    requeueLoopJob(job, delayMs, { keepGlitched });
  } catch (error) {
    console.log(`Error processing account: ${account}`);
    console.error(error);

    if (!isCurrent(job)) return;
    const attempts = job.attempts + 1;
    requeueLoopJob(job, Math.min(5000, JOB_RETRY_DELAY_MS * Math.min(attempts, 5)));
  } finally {
    entry.active = false;
    if (controllers.get(account) === entry) controllers.delete(account);
    resolveDone();
  }
}

function processQueue() {
  if (queueDispatchTimer) return;
  const tick = () => {
    queueDispatchTimer = null;
    while (activeRequests < maxConcurrency && queue.length > 0) {
      const job = queue.shift();
      if (!job) continue;
      if (!isCurrent(job)) continue;
      activeRequests++;
      runJob(job)
        .catch((err) => console.error(`[runJob] ${job.account}:`, err))
        .finally(() => {
          activeRequests--;
          processQueue();
        });
      if (STAGGER_START_MS > 0 && queue.length > 0 && activeRequests < maxConcurrency) {
        queueDispatchTimer = setTimeout(tick, STAGGER_START_MS);
        break;
      }
    }
  };
  tick();
}

function updateStatus(account, status) {
  const norm = normalizeStatus(status);
  emitStatusUpdate({
    account,
    status: norm,
    glitched: norm === STATUS.GLITCHED ? true : undefined,
    timestamp: Date.now(),
  });
}

process.on("SIGINT", () => {
  console.log(
    `\n[SIGINT] Killing process immediately. Accounts: ${queuedOrRunningAccounts.size}, queue: ${queue.length}`
  );
  process.exit(0);
});

process.on("SIGTERM", () => {
  console.log("\n[SIGTERM] Killing process immediately.");
  process.exit(0);
});

process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
});

process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});

export { markAccountGlitched };
export default updateStatus;