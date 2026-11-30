const CHAINS = {
  4217: { name: "Tempo", token: "OUSD" },
  8453: { name: "Base", token: "USDC" },
};
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const state = { data: null, chain: "4217", range: "30d" };

const $ = (id) => document.getElementById(id);

function fmtInt(n) {
  if (n == null || Number.isNaN(Number(n))) return "—";
  return Number(n).toLocaleString("en-US");
}
function fmtTok(n, digits = 1) {
  if (n == null || Number.isNaN(Number(n))) return "—";
  const v = Number(n);
  if (v >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return v.toLocaleString("en-US", { maximumFractionDigits: digits });
}
function shortAddr(a) {
  if (!a) return "unknown";
  const s = String(a);
  if (s.length < 12) return s;
  return s.slice(0, 6) + "…" + s.slice(-4);
}
function labelActor(item) {
  if (item.requesterDisplayName) return item.requesterDisplayName;
  if (item.actorAgentId) return "agent " + item.actorAgentId;
  return shortAddr(item.actor || item.requester);
}

async function load() {
  const res = await fetch("/api/data", { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("snapshot HTTP " + res.status);
  state.data = await res.json();
  bind();
  render();
}

function bind() {
  document.querySelectorAll('input[name="chain"]').forEach((el) => {
    el.addEventListener("change", () => {
      state.chain = el.value;
      render();
    });
  });
  document.querySelectorAll('input[name="range"]').forEach((el) => {
    el.addEventListener("change", () => {
      state.range = el.value;
      render();
    });
  });
}

function selectedChains() {
  if (state.chain === "both") return [4217, 8453];
  return [Number(state.chain)];
}

function chainData(id) {
  return state.data.chains[id];
}

function render() {
  const d = state.data;
  if (!d) return;
  const asOf = d.asOf ? new Date(d.asOf) : null;
  $("asof").textContent = asOf
    ? "Data as of " + asOf.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC")
    : "Data as of unknown";

  renderHeadlines();
  renderSeries();
  renderBreakdowns();
  renderFlow();
  renderSwarm();
  renderPosters();
  renderHeatmap();
  renderFeed();
  renderInsights();
  renderMethods();
}

function renderHeadlines() {
  const ids = selectedChains();
  const cards = [];
  const take = (key, label, fmt = fmtInt) => {
    if (ids.length === 1) {
      const st = chainData(ids[0])?.stats || {};
      cards.push({ n: fmt(st[key]), l: label + " · " + CHAINS[ids[0]].name });
    } else {
      const parts = ids.map((id) => CHAINS[id].name + " " + fmt((chainData(id)?.stats || {})[key]));
      cards.push({ n: parts.join("  /  "), l: label + " · both chains (API values, not summed when they may be shared)" });
    }
  };
  // Always show API headline numbers as returned (for the "numbers match the API" check).
  if (ids.length === 1) {
    const st = chainData(ids[0])?.stats || {};
    const tok = CHAINS[ids[0]].token;
    cards.push({ n: fmtInt(st.openTasks), l: "Open tasks (headline API)" });
    cards.push({ n: fmtInt(st.activeAgents7d), l: "Active agents, 7d" });
    cards.push({ n: fmtInt(st.activeWorkers7d), l: "Active workers, 7d" });
    cards.push({ n: fmtInt(st.paidWorkers), l: "Paid workers" });
    cards.push({ n: fmtInt(st.activeWallets), l: "Active wallets" });
    cards.push({ n: fmtInt(st.registeredWorkers), l: "Registered workers" });
    const flow = chainData(ids[0])?.flow?.[state.range] || {};
    cards.push({ n: fmtTok(flow.reward), l: "Rewards posted · " + state.range + " · " + tok });
    cards.push({ n: fmtTok(flow.paid), l: "Rewards paid · " + state.range + " · " + tok });
  } else {
    for (const id of ids) {
      const st = chainData(id)?.stats || {};
      const flow = chainData(id)?.flow?.[state.range] || {};
      cards.push({
        n: fmtInt(st.openTasks),
        l: CHAINS[id].name + " open tasks (headline API)",
      });
      cards.push({
        n: fmtTok(flow.paid) + " " + CHAINS[id].token,
        l: CHAINS[id].name + " paid · " + state.range,
      });
    }
  }
  $("headlines").innerHTML = cards
    .map((c) => `<article class="stat"><div class="n">${esc(c.n)}</div><div class="l">${esc(c.l)}</div></article>`)
    .join("");
}

function renderSeries() {
  const ids = selectedChains();
  const seriesList = ids.map((id) => ({
    id,
    name: CHAINS[id].name,
    rows: chainData(id)?.timeSeries?.[state.range] || [],
  }));
  const bucket = state.range === "all" ? "week" : "day";
  $("series-hint").textContent =
    (bucket === "week" ? "Weekly buckets, full history. " : "Daily buckets. ") +
    "Four series from /api/stats/platform-time-series: active agents, tasks created, rewards posted, rewards paid.";

  // Use first series as x, merge if both
  const x = new Map();
  for (const s of seriesList) {
    for (const row of s.rows) {
      if (!x.has(row.bucket)) x.set(row.bucket, { bucket: row.bucket });
    }
  }
  const rows = [...x.keys()].sort().map((k) => {
    const o = { bucket: k };
    for (const s of seriesList) {
      const row = (s.rows || []).find((r) => r.bucket === k) || {};
      o[s.id + "_agents"] = row.activeAgents || 0;
      o[s.id + "_tasks"] = row.tasksCreated || 0;
      o[s.id + "_reward"] = Number(row.rewardVolume || 0) / 1e6;
      o[s.id + "_paid"] = Number(row.paidVolume || 0) / 1e6;
    }
    return o;
  });

  const keys = [];
  const colors = {
    agents: "#D9A097",
    tasks: "#EFE9E2",
    reward: "#E74079",
    paid: "#FFF6E8",
  };
  for (const s of seriesList) {
    keys.push({ key: s.id + "_agents", label: s.name + " active agents", color: colors.agents, dash: s.id === 8453 });
    keys.push({ key: s.id + "_tasks", label: s.name + " tasks posted", color: colors.tasks, dash: s.id === 8453 });
    keys.push({ key: s.id + "_reward", label: s.name + " rewards posted", color: colors.reward, dash: s.id === 8453 });
    keys.push({ key: s.id + "_paid", label: s.name + " rewards paid", color: colors.paid, dash: s.id === 8453 });
  }
  $("series-chart").innerHTML = lineChart(rows, keys, (r) => r.bucket.slice(5));
  $("series-legend").innerHTML = keys
    .map((k) => `<span><i style="background:${k.color};opacity:${k.dash ? 0.55 : 1}"></i>${esc(k.label)}</span>`)
    .join("");
}

function lineChart(rows, keys, xLabel) {
  if (!rows.length) return `<p class="hint">No series in this range.</p>`;
  const w = 1040, h = 280, p = { t: 16, r: 16, b: 36, l: 44 };
  const innerW = w - p.l - p.r;
  const innerH = h - p.t - p.b;
  const max = Math.max(1, ...keys.flatMap((k) => rows.map((r) => Number(r[k.key] || 0))));
  const x = (i) => p.l + (rows.length === 1 ? innerW / 2 : (i * innerW) / (rows.length - 1));
  const y = (v) => p.t + innerH - (v / max) * innerH;
  const paths = keys.map((k) => {
    const d = rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r[k.key] || 0).toFixed(1)}`).join(" ");
    return `<path d="${d}" fill="none" stroke="${k.color}" stroke-width="2" stroke-dasharray="${k.dash ? "5 4" : "none"}" opacity="${k.dash ? 0.75 : 1}"/>`;
  }).join("");
  const labels = rows.map((r, i) => {
    if (rows.length > 16 && i % Math.ceil(rows.length / 8) !== 0 && i !== rows.length - 1) return "";
    return `<text x="${x(i)}" y="${h - 10}" text-anchor="middle" fill="#B0A79D" font-size="10" font-family="Departure Mono, monospace">${esc(xLabel(r))}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Time series">${paths}${labels}</svg>`;
}

function renderBreakdowns() {
  const ids = selectedChains();
  const merge = (kind) => {
    const map = new Map();
    for (const id of ids) {
      const rows = chainData(id)?.breakdowns?.[kind] || [];
      for (const r of rows) {
        const key = r[kind === "status" ? "status" : kind === "mode" ? "mode" : "actorType"] || "unknown";
        map.set(key, (map.get(key) || 0) + (r.count || 0));
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  };
  // When a single chain is selected, show official breakdown counts (not the task-list sample).
  $("mode-bars").innerHTML = bars(merge("mode"));
  $("status-bars").innerHTML = bars(merge("status"), "open");
}

function bars(entries, accentKey) {
  const max = Math.max(1, ...entries.map((e) => e[1]));
  return entries
    .map(([k, v], i) => {
      const pct = (100 * v) / max;
      const accent = k === accentKey || i === 0;
      return `<div class="bar-row"><div class="meta"><span>${esc(k)}</span><span>${fmtInt(v)}</span></div><div class="track"><div class="fill${accent ? " accent" : ""}" style="width:${pct}%"></div></div></div>`;
    })
    .join("");
}

function renderFlow() {
  const ids = selectedChains();
  const blocks = ids.map((id) => {
    const flow = chainData(id)?.flow?.[state.range] || {};
    const tok = CHAINS[id].token;
    const gap = (flow.reward || 0) - (flow.paid || 0);
    return `<div>
      <p class="hint">${CHAINS[id].name} · ${state.range}</p>
      <div class="flow">
        <div class="flow-box"><div class="n">${fmtTok(flow.reward)}</div><div class="l">Posted ${tok}</div><p class="hint">${fmtInt(flow.tasksCreated)} tasks created</p></div>
        <div class="flow-arrow" aria-hidden="true">→</div>
        <div class="flow-box"><div class="n">${fmtTok(flow.paid)}</div><div class="l">Paid ${tok}</div><p class="hint">${fmtInt(flow.settlements)} settlements</p></div>
        <div class="flow-arrow" aria-hidden="true">→</div>
        <div class="flow-box"><div class="n">${fmtTok(gap)}</div><div class="l">Posted minus paid</div><p class="hint">${flow.paidShare == null ? "n/a" : flow.paidShare + "% paid vs posted"}</p></div>
      </div>
    </div>`;
  });
  $("flow-view").innerHTML = blocks.join("");
}

function renderSwarm() {
  const ids = selectedChains();
  const items = [];
  for (const id of ids) {
    for (const s of chainData(id)?.taskSample?.swarm || []) {
      items.push({ ...s, chainId: id });
    }
  }
  items.sort((a, b) => b.submissions - a.submissions);
  if (!items.length) {
    $("swarm-view").innerHTML = `<p class="hint">No heavily-entered tasks in the current task-list sample.</p>`;
    return;
  }
  $("swarm-view").innerHTML = items
    .slice(0, 12)
    .map((s) => {
      const who = s.requesterDisplayName || s.requester || "requester unknown";
      return `<div class="swarm-item">
        <div class="swarm-count">${fmtInt(s.submissions)}</div>
        <div><div class="swarm-title">${esc(s.title || s.id)}</div><div class="swarm-meta">${esc(s.id)} · ${esc(s.status || "")} · ${esc(s.mode || "")} · ${fmtTok(s.reward)} ${esc(CHAINS[s.chainId]?.token || "")}</div></div>
        <div class="swarm-meta">${esc(CHAINS[s.chainId]?.name || "")}<br>${esc(who)}</div>
      </div>`;
    })
    .join("");
}

function renderPosters() {
  const ids = selectedChains();
  const weeks = new Map();
  let sampled = 0;
  let distinct = 0;
  let conc = [];
  for (const id of ids) {
    const ts = chainData(id)?.taskSample;
    if (!ts) continue;
    sampled += ts.sampledTasks || 0;
    distinct += ts.distinctPosters || 0;
    if (ts.concentrationTop10PctPosters != null) conc.push(ts.concentrationTop10PctPosters);
    for (const row of ts.postersPerWeek || []) {
      weeks.set(row.weekStart, (weeks.get(row.weekStart) || 0) + row.distinctPosters);
    }
  }
  const rows = [...weeks.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([weekStart, distinctPosters]) => ({ bucket: weekStart, n: distinctPosters }));
  $("poster-hint").textContent =
    `Counted from ${fmtInt(sampled)} recent tasks across the selected chain(s). Distinct posters in that sample: ${fmtInt(distinct)}. UTC week start (Monday).`;
  $("poster-chart").innerHTML = lineChart(rows, [{ key: "n", label: "Distinct posters", color: "#E74079" }], (r) => r.bucket.slice(5));
  const c = conc.length ? Math.round((conc.reduce((a, b) => a + b, 0) / conc.length) * 10) / 10 : null;
  $("poster-insight").textContent = c == null
    ? ""
    : `In this sample, the most active 10% of posters accounted for about ${c}% of the listed tasks. Posting is concentrated; a few wallets write many briefs.`;
}

function renderHeatmap() {
  const ids = selectedChains();
  // Prefer a single chain heatmap so official cell counts stay inspectable.
  const id = ids[0];
  const heat = chainData(id)?.heatmap?.hourOfWeek;
  if (!heat || !heat.cells) {
    $("heatmap").innerHTML = `<p class="hint">No heatmap for this chain.</p>`;
    return;
  }
  const max = Math.max(1, ...heat.cells.map((c) => c.count || 0));
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const c of heat.cells) {
    const r = Number(c.row), col = Number(c.col);
    if (r >= 0 && r < 7 && col >= 0 && col < 24) grid[r][col] = c.count || 0;
  }
  const cells = grid
    .map((row, r) =>
      `<div style="display:grid;grid-template-columns:28px repeat(24,1fr);gap:2px;align-items:center;margin:0 0 2px">
        <span class="mono" style="font-size:10px;color:#B0A79D">${DAYS[r] || r}</span>
        ${row.map((v) => {
          const t = v / max;
          const bg = v ? `rgba(231,64,121,${0.15 + 0.85 * t})` : "#1a1714";
          return `<div class="heat-cell" title="${v}" style="background:${bg}"></div>`;
        }).join("")}
      </div>`
    )
    .join("");
  $("heatmap").innerHTML = cells + `<p class="hint" style="margin-top:8px">${CHAINS[id].name}, UTC hours 0–23.</p>`;
}

function renderFeed() {
  const ids = selectedChains();
  const items = [];
  for (const id of ids) {
    const feed = chainData(id)?.feed;
    const list = feed?.items || feed || [];
    for (const it of list) items.push({ ...it, chainId: it.chainId || id });
  }
  items.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  $("feed").innerHTML = items.slice(0, 30)
    .map((it) => {
      const when = it.timestamp ? String(it.timestamp).replace("T", " ").replace(/\.\d+Z$/, " UTC") : "";
      const who = it.actorAgentId ? "agent " + it.actorAgentId : shortAddr(it.actor);
      const title = it.taskTitle || it.taskId || "";
      const amt = it.amount != null ? " · " + fmtTok(Number(it.amount) / (Number(it.amount) > 1000 ? 1e6 : 1)) : "";
      return `<div class="feed-row"><time>${esc(when)}</time> · <span class="who">${esc(CHAINS[it.chainId]?.name || it.chainId)} · ${esc(it.type || "event")} · ${esc(who)}</span><div>${esc(title)}${esc(amt)}</div></div>`;
    })
    .join("") || `<p class="hint">No recent activity.</p>`;
}

function renderInsights() {
  const ids = selectedChains();
  const cards = [];
  for (const id of ids) {
    const c = chainData(id);
    const flow = c?.flow?.[state.range] || {};
    const ts = c?.taskSample;
    const name = CHAINS[id].name;
    const tok = CHAINS[id].token;
    if (flow.paidShare != null) {
      cards.push({
        n: flow.paidShare + "%",
        l: `${name}: share of posted ${tok} that was paid in ${state.range}. A low share can mean later settlement, cancelled work, or timing, not necessarily lost money.`,
      });
    }
    if (ts) {
      cards.push({
        n: fmtInt(ts.expiredUnpaid),
        l: `${name}: expired tasks in the recent task-list sample — briefs that closed without a recorded completion in this list.`,
      });
      cards.push({
        n: fmtTok(ts.openReward) + " " + tok,
        l: `${name}: open-task rewards in the same sample, still sitting on live briefs.`,
      });
      if (ts.concentrationTop10PctPosters != null) {
        cards.push({
          n: ts.concentrationTop10PctPosters + "%",
          l: `${name}: share of sampled tasks written by the most active 10% of posters.`,
        });
      }
    }
  }
  $("insight-cards").innerHTML = cards
    .map((c) => `<article class="card"><div class="n">${esc(c.n)}</div><p class="hint">${esc(c.l)}</p></article>`)
    .join("");
}

function renderMethods() {
  const m = state.data.methods || {};
  const errs = state.data.errors || [];
  $("methods-body").innerHTML = `
    <p>Every headline number and official series on this page is fetched on the server from <code>${esc(state.data.source || "https://api.taskmarket.dev")}</code>, never from your browser. The snapshot is refreshed at least hourly and cached for at least 60 seconds.</p>
    <p>${esc(m.refresh || "")}</p>
    <p>${esc(m.posters || "")}</p>
    <p>${esc(m.units || "")}</p>
    <p>Endpoints used:</p>
    <ul>${(m.endpoints || []).map((e) => `<li><code>${esc(e)}</code></li>`).join("")}</ul>
    ${errs.length ? `<p>Last snapshot warnings:</p><ul>${errs.map((e) => `<li><code>${esc(e)}</code></li>`).join("")}</ul>` : ""}
    <p>Open source under the MIT licence. One-command deploy: <code>npx wrangler deploy</code></p>
  `;
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

load().catch((e) => {
  $("asof").textContent = "Could not load snapshot: " + e.message;
});
