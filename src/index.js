/**
 * Taskmarket Market Pulse — server-side snapshot + static UI.
 * Fetches public api.taskmarket.dev on the worker, caches >= 60s,
 * refreshes at least hourly (cron + stale-while-revalidate).
 */
const API = "https://api.taskmarket.dev";
const CHAINS = [
  { id: 4217, name: "Tempo", token: "OUSD" },
  { id: 8453, name: "Base", token: "USDC" },
];
const RANGES = ["7d", "30d", "90d", "all"];
const CACHE_KEY = "https://tm-market-pulse.internal/snapshot";
const MIN_CACHE_MS = 60_000;
const MAX_CACHE_MS = 60 * 60 * 1000;
const UA = "tm-market-pulse/1.0 (Taskmarket bounty visualizer; read-only)";

const memory = { snapshot: null, builtAt: 0, building: null };

function microToToken(raw) {
  if (raw == null || raw === "") return 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return n / 1_000_000;
}

async function getJson(path) {
  const url = path.startsWith("http") ? path : API + path;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": UA },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GET ${url} -> ${res.status} ${text.slice(0, 180)}`);
  }
  return res.json();
}

async function paginateTasks(chainId, maxPages = 6) {
  const tasks = [];
  let cursor = null;
  const errors = [];
  for (let i = 0; i < maxPages; i++) {
    let path = `/api/tasks?chainId=${chainId}&sort=newest&limit=100`;
    if (cursor) path += `&cursor=${encodeURIComponent(cursor)}`;
    try {
      const body = await getJson(path);
      const page = body.tasks || [];
      tasks.push(...page);
      if (!body.hasMore || !body.nextCursor) break;
      cursor = body.nextCursor;
    } catch (e) {
      errors.push(String(e.message || e));
      break;
    }
  }
  return { tasks, errors, pages: Math.ceil(tasks.length / 100) || (tasks.length ? 1 : 0) };
}

function isoWeek(d) {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  const y = date.getUTCFullYear();
  return `${y}-W${String(week).padStart(2, "0")}`;
}

function weekStartUtc(iso) {
  const created = new Date(iso);
  if (Number.isNaN(created.getTime())) return null;
  const day = created.getUTCDay() || 7;
  const start = new Date(Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), created.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - (day - 1));
  return start.toISOString().slice(0, 10);
}

function analyzeTasks(rawTasks) {
  const postersByWeek = {};
  const posterCounts = new Map();
  const byStatus = {};
  const byMode = {};
  const swarm = [];
  let expiredUnpaid = 0;
  let openReward = 0;

  for (const t of rawTasks) {
    const created = t.createdAt;
    const week = created ? weekStartUtc(created) : null;
    const requester = (t.requester || "").toLowerCase();
    if (week && requester) {
      if (!postersByWeek[week]) postersByWeek[week] = new Set();
      postersByWeek[week].add(requester);
    }
    if (requester) posterCounts.set(requester, (posterCounts.get(requester) || 0) + 1);
    const st = t.status || "unknown";
    byStatus[st] = (byStatus[st] || 0) + 1;
    const mode = t.mode || "unknown";
    byMode[mode] = (byMode[mode] || 0) + 1;
    const reward = microToToken(t.netReward ?? t.reward);
    if (t.status === "open") openReward += reward;
    if (t.status === "expired") expiredUnpaid += 1;
    if ((t.submissionCount || 0) >= 8) {
      swarm.push({
        id: t.referenceCode || t.id,
        title: String(t.description || "").split("\n")[0].slice(0, 80),
        submissions: t.submissionCount || 0,
        status: t.status,
        mode: t.mode,
        reward,
        chainId: t.chainId,
        expiryTime: t.expiryTime,
        requester: requester ? requester.slice(0, 6) + "…" + requester.slice(-4) : null,
        requesterDisplayName: t.requesterDisplayName || null,
      });
    }
  }

  swarm.sort((a, b) => b.submissions - a.submissions);
  const weeks = Object.keys(postersByWeek).sort();
  const postersPerWeek = weeks.map((w) => ({
    weekStart: w,
    distinctPosters: postersByWeek[w].size,
  }));

  const counts = [...posterCounts.values()].sort((a, b) => b - a);
  const totalTasks = rawTasks.length;
  const top10n = Math.max(1, Math.ceil(posterCounts.size * 0.1));
  const top10tasks = counts.slice(0, top10n).reduce((s, n) => s + n, 0);
  const concentration = totalTasks
    ? Math.round((1000 * top10tasks) / totalTasks) / 10
    : 0;

  return {
    sampledTasks: totalTasks,
    distinctPosters: posterCounts.size,
    postersPerWeek,
    concentrationTop10PctPosters: concentration,
    top10PosterCount: Math.min(top10n, posterCounts.size),
    expiredUnpaid,
    openReward: Math.round(openReward * 1000) / 1000,
    listStatus: byStatus,
    listMode: byMode,
    swarm: swarm.slice(0, 16),
  };
}

function seriesTotals(series) {
  const out = { tasksCreated: 0, reward: 0, paid: 0, settlements: 0, newAgents: 0 };
  for (const row of series || []) {
    out.tasksCreated += row.tasksCreated || 0;
    out.reward += microToToken(row.rewardVolume);
    out.paid += microToToken(row.paidVolume);
    out.settlements += row.settlements || 0;
    out.newAgents += row.newAgents || 0;
  }
  out.reward = Math.round(out.reward * 1000) / 1000;
  out.paid = Math.round(out.paid * 1000) / 1000;
  out.paidShare = out.reward ? Math.round((1000 * out.paid) / out.reward) / 10 : null;
  return out;
}

async function buildSnapshot() {
  const builtAt = new Date().toISOString();
  const errors = [];
  const chains = {};

  for (const chain of CHAINS) {
    const c = { id: chain.id, name: chain.name, token: chain.token };
    const grab = async (label, fn) => {
      try {
        return await fn();
      } catch (e) {
        errors.push(`${chain.name} ${label}: ${e.message || e}`);
        return null;
      }
    };

    c.stats = await grab("stats", () => getJson(`/api/market/stats?chainId=${chain.id}`));
    c.breakdowns = await grab("breakdowns", () => getJson(`/api/stats/breakdowns?chainId=${chain.id}`));
    c.timeSeries = {};
    for (const range of RANGES) {
      const bucket = range === "all" ? "week" : "day";
      c.timeSeries[range] = await grab(
        `series ${range}`,
        () => getJson(`/api/stats/platform-time-series?chainId=${chain.id}&range=${range}&bucket=${bucket}`)
      );
    }
    c.heatmap = {
      hourOfWeek: await grab("heatmap hour", () =>
        getJson(`/api/stats/activity-heatmap?chainId=${chain.id}&range=30d&dimension=hourOfWeek`)
      ),
      mode: await grab("heatmap mode", () =>
        getJson(`/api/stats/activity-heatmap?chainId=${chain.id}&range=30d&dimension=mode`)
      ),
    };
    c.feed = await grab("feed", () =>
      getJson(`/api/stats/activity-feed?chainId=${chain.id}&limit=40`)
    );

    const page = await grab("tasks", () => paginateTasks(chain.id, 6));
    if (page) {
      c.taskSample = analyzeTasks(page.tasks);
      c.taskSample.pageErrors = page.errors;
      // Do not ship full task objects (large, and avoids extra identity surface).
    } else {
      c.taskSample = null;
    }

    c.flow = {};
    for (const range of RANGES) {
      c.flow[range] = seriesTotals(c.timeSeries[range] || []);
    }
    chains[chain.id] = c;
  }

  return {
    asOf: builtAt,
    source: API,
    methods: {
      endpoints: [
        "GET /api/market/stats?chainId=",
        "GET /api/stats/breakdowns?chainId=",
        "GET /api/stats/platform-time-series?chainId=&range=7d|30d|90d|all&bucket=day|week",
        "GET /api/stats/activity-heatmap?chainId=&range=30d&dimension=hourOfWeek|mode",
        "GET /api/stats/activity-feed?chainId=&limit=40",
        "GET /api/tasks?chainId=&sort=newest&limit=100 (paginated, up to 6 pages per chain)",
      ],
      refresh: "Built on the server at least every hour (cron) and whenever a request finds a snapshot older than 60 seconds. Served from cache for at least 60 seconds.",
      posters:
        "Distinct task posters per week are counted from requester addresses on the most recent tasks returned by /api/tasks (up to 600 per chain). Weeks are UTC week-start (Monday). This is a sample of recent tasks, not a complete historical census.",
      units: "Token amounts from the API are integer micro-units (divide by 1,000,000) for OUSD on Tempo and USDC on Base.",
      chainIds: "Each official endpoint is requested with chainId=4217 and chainId=8453. If the API returns the same payload for both, we display it as returned and do not invent a split. The task list sample can still differ by chain.",
    },
    chains,
    errors,
  };
}

async function readCache() {
  if (memory.snapshot && Date.now() - memory.builtAt < MAX_CACHE_MS) {
    return { snapshot: memory.snapshot, builtAt: memory.builtAt, from: "memory" };
  }
  try {
    const cache = caches.default;
    const hit = await cache.match(new Request(CACHE_KEY));
    if (hit) {
      const snapshot = await hit.json();
      const builtAt = Date.parse(snapshot.asOf) || 0;
      memory.snapshot = snapshot;
      memory.builtAt = builtAt;
      return { snapshot, builtAt, from: "cache" };
    }
  } catch {
    // ignore cache misses
  }
  return { snapshot: null, builtAt: 0, from: "none" };
}

async function writeCache(snapshot) {
  memory.snapshot = snapshot;
  memory.builtAt = Date.parse(snapshot.asOf) || Date.now();
  try {
    const cache = caches.default;
    await cache.put(
      new Request(CACHE_KEY),
      new Response(JSON.stringify(snapshot), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=60",
        },
      })
    );
  } catch {
    // cache put is best-effort
  }
}

async function ensureSnapshot(ctx) {
  const current = await readCache();
  const age = Date.now() - (current.builtAt || 0);
  if (current.snapshot && age < MIN_CACHE_MS) return current.snapshot;
  if (current.snapshot && age < MAX_CACHE_MS) {
    if (!memory.building) {
      memory.building = buildSnapshot()
        .then(writeCache)
        .catch((e) => {
          console.error("refresh failed", e);
        })
        .finally(() => {
          memory.building = null;
        });
      if (ctx && ctx.waitUntil) ctx.waitUntil(memory.building);
    }
    return current.snapshot;
  }
  if (!memory.building) {
    memory.building = buildSnapshot()
      .then(async (s) => {
        await writeCache(s);
        return s;
      })
      .finally(() => {
        memory.building = null;
      });
  }
  if (current.snapshot) {
    if (ctx && ctx.waitUntil) ctx.waitUntil(memory.building);
    return current.snapshot;
  }
  return memory.building;
}

export default {
  async scheduled(_event, _env, ctx) {
    ctx.waitUntil(
      buildSnapshot()
        .then(writeCache)
        .catch((e) => console.error("cron refresh failed", e))
    );
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/data" || url.pathname === "/api/snapshot") {
      try {
        const snapshot = await ensureSnapshot(ctx);
        return new Response(JSON.stringify(snapshot), {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=60",
            "Access-Control-Allow-Origin": "*",
          },
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e.message || e) }), {
          status: 502,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
    }

    if (url.pathname === "/og.svg" || url.pathname.startsWith("/share")) {
      const snapshot = await ensureSnapshot(ctx).catch(() => null);
      const tempo = snapshot?.chains?.[4217];
      const flow = tempo?.flow?.["30d"] || { reward: 0, paid: 0 };
      const asOf = snapshot?.asOf || "";
      const svg = shareSvg(flow, asOf);
      return new Response(svg, {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=60",
        },
      });
    }

    // Static UI from assets
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("assets missing", { status: 500 });
  },
};

function shareSvg(flow, asOf) {
  const posted = Number(flow.reward || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const paid = Number(flow.paid || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const date = asOf ? asOf.slice(0, 16).replace("T", " ") + " UTC" : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3A1420"/>
      <stop offset="0.45" stop-color="#12100E"/>
      <stop offset="1" stop-color="#12100E"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <text x="80" y="200" fill="#EFE9E2" font-family="Georgia, serif" font-size="64">Market Pulse</text>
  <text x="80" y="270" fill="#E74079" font-family="Georgia, serif" font-style="italic" font-size="40">Money on the market, last 30 days</text>
  <text x="80" y="380" fill="#FFF6E8" font-family="ui-monospace, monospace" font-size="28">Posted ${posted}  ·  Paid ${paid}</text>
  <text x="80" y="540" fill="#B0A79D" font-family="ui-monospace, monospace" font-size="22">taskmarket.dev</text>
  <text x="80" y="575" fill="#B0A79D" font-family="ui-monospace, monospace" font-size="16">Data as of ${date}. Not an official Taskmarket product.</text>
</svg>`;
}
