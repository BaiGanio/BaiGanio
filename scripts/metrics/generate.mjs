#!/usr/bin/env node
// Builds images/metrics-light.svg and images/metrics-dark.svg for the profile README.
// Needs GITHUB_TOKEN. Runs every day from .github/workflows/metrics.yml.
// Sources: the GitHub GraphQL API (stars, PRs, issues, languages) and GH Archive through the free
// ClickHouse playground (public activity history, which survives deleted or private repos).
// Past years are cached in scripts/metrics/history.json, so the card keeps its history if that service goes away.
// Local run: GITHUB_TOKEN=$(gh auth token) node scripts/metrics/generate.mjs
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LOGIN = process.env.METRICS_USER || 'BaiGanio';
const TOKEN = process.env.GITHUB_TOKEN;
const OUT_DIR = process.env.METRICS_OUT || 'images';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const HISTORY_FILE = path.join(HERE, 'history.json');
const CLICKHOUSE = 'https://play.clickhouse.com/?user=play';
const COUNTRY = process.env.METRICS_COUNTRY || 'bulgaria';   // committers.top list for the rank card
// The two committers.top lists on the rank card; each keeps its own daily points in history.json under `key`.
const RANK_LISTS = [
  { key: 'rank', url: 'https://committers.top/' + COUNTRY, title: 'Public commits', unit: 'Commits', about: 'commits in the past 12 months' },
  { key: 'rankPublic', url: 'https://committers.top/' + COUNTRY + '_public', title: 'Public contributions', unit: 'Contributions', about: 'commits, PRs, issues and reviews in the past 12 months' },
];
if (!/^[A-Za-z0-9-]+$/.test(LOGIN)) throw new Error('Bad login: ' + LOGIN);
if (!/^[a-z_]+$/.test(COUNTRY)) throw new Error('Bad country: ' + COUNTRY);

// GitHub Octicons (MIT, https://github.com/primer/octicons), 16px.
const ICONS = {
  "star": "<path d=\"M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Zm0 2.445L6.615 5.5a.75.75 0 0 1-.564.41l-3.097.45 2.24 2.184a.75.75 0 0 1 .216.664l-.528 3.084 2.769-1.456a.75.75 0 0 1 .698 0l2.77 1.456-.53-3.084a.75.75 0 0 1 .216-.664l2.24-2.183-3.096-.45a.75.75 0 0 1-.564-.41L8 2.694Z\"/>",
  "repo": "<path d=\"M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z\"/>",
  "pr": "<path d=\"M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z\"/>",
  "diff": "<path d=\"M8.75 1.75V5H12a.75.75 0 0 1 0 1.5H8.75v3.25a.75.75 0 0 1-1.5 0V6.5H4A.75.75 0 0 1 4 5h3.25V1.75a.75.75 0 0 1 1.5 0ZM4 13h8a.75.75 0 0 1 0 1.5H4A.75.75 0 0 1 4 13Z\"/>",
  "issue": "<path d=\"M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z\"/><path d=\"M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z\"/>",
  "review": "<path d=\"M1.75 1h12.5c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 14.25 13H8.061l-2.574 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25v-8.5C0 1.784.784 1 1.75 1ZM1.5 2.75v8.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-8.5a.25.25 0 0 0-.25-.25H1.75a.25.25 0 0 0-.25.25Zm5.28 1.72a.75.75 0 0 1 0 1.06L5.31 7l1.47 1.47a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-2-2a.75.75 0 0 1 0-1.06l2-2a.75.75 0 0 1 1.06 0Zm2.44 0a.75.75 0 0 1 1.06 0l2 2a.75.75 0 0 1 0 1.06l-2 2a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L10.69 7 9.22 5.53a.75.75 0 0 1 0-1.06Z\"/>",
  "pulse": "<path d=\"M6 2c.306 0 .582.187.696.471L10 10.731l1.304-3.26A.751.751 0 0 1 12 7h3.25a.75.75 0 0 1 0 1.5h-2.742l-1.812 4.528a.751.751 0 0 1-1.392 0L6 4.77 4.696 8.03A.75.75 0 0 1 4 8.5H.75a.75.75 0 0 1 0-1.5h2.742l1.812-4.529A.751.751 0 0 1 6 2Z\"/>",
  "commit": "<path d=\"M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z\"/>",
  "push": "<path d=\"M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0V1.5h-8a1 1 0 0 0-1 1v6.708A2.493 2.493 0 0 1 4.5 9h2.25a.75.75 0 0 1 0 1.5H4.5a1 1 0 0 0 0 2h4.75a.75.75 0 0 1 0 1.5H4.5A2.5 2.5 0 0 1 2 11.5Zm12.23 7.79h-.001l-1.224-1.224v6.184a.75.75 0 0 1-1.5 0V9.066L10.28 10.29a.75.75 0 0 1-1.06-1.061l2.505-2.504a.75.75 0 0 1 1.06 0L15.29 9.23a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018Z\"/>"
};

const THEMES = {
  light: { surf: '#ffffff', ink: '#191919', ink2: '#666666', grid: '#e7e7e7', axis: '#c2c2c2', border: 'rgba(11,11,11,0.12)',
    up: '#006c10', down: '#c62f30', series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'], other: '#a3a3a3', violet: '#6a4ce2' },
  dark: { surf: '#0d1117', ink: '#efefef', ink2: '#9c9c9c', grid: '#262b33', axis: '#3d444d', border: 'rgba(255,255,255,0.12)',
    up: '#53c556', down: '#eb6263', series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'], other: '#6b6b6b', violet: '#9887ef' },
};
// Stacked columns. Pushes are not in the chart (one push holds many commits, so stacking both would count twice); they are a stat row.
const SERIES = [['commits', 'Commits'], ['prs', 'Pull requests'], ['issues', 'Issues'], ['reviews', 'Reviews'], ['comments', 'Comments']];
const LINE = ['pushes', 'Pushes'];
const HISTORY_VERSION = 3;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const W = 880, H = 480;

const fmt = n => n.toLocaleString('en-US');
const compact = n => (n >= 10000 ? Math.round(n / 100) / 10 + 'K' : fmt(n));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function gql(query) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: 'bearer ' + TOKEN, 'Content-Type': 'application/json', 'User-Agent': 'readme-metrics' },
    body: JSON.stringify({ query }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error('GitHub API: ' + JSON.stringify(body.errors || body));
  return body.data.user;
}

async function paginate(field, args, nodeFields) {
  const nodes = [];
  let after = null;
  do {
    const page = after ? ', after:"' + after + '"' : '';
    const conn = (await gql('{ user(login:"' + LOGIN + '") { ' + field + '(first:100' + args + page + ') { pageInfo { hasNextPage endCursor } nodes { ' + nodeFields + ' } } } }'))[field];
    nodes.push(...conn.nodes);
    after = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (after);
  return nodes;
}

async function clickhouse(sql) {
  const res = await fetch(CLICKHOUSE, { method: 'POST', body: sql + ' FORMAT JSON', signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('ClickHouse ' + res.status + ': ' + (await res.text()).slice(0, 300));
  return (await res.json()).data;
}

async function loadHistory() {
  try { return JSON.parse(await readFile(HISTORY_FILE, 'utf8')); } catch { return { years: {}, repos: [] }; }
}

// Re-reads the last two years from GH Archive (older years never change) and merges them into the cache.
async function refreshHistory(history, nowYear) {
  if (history.version !== HISTORY_VERSION) history = { years: {}, repos: [], rank: history.rank, rankPublic: history.rankPublic };   // old cache shape: read everything again (keep rank history)
  const known = Object.keys(history.years).map(Number);
  const from = known.length ? Math.min(Math.max(...known), nowYear - 1) : 2008;
  const where = "actor_login = '" + LOGIN + "' AND created_at >= '" + from + "-01-01 00:00:00'";
  const [rows, repos] = await Promise.all([
    clickhouse('SELECT toYear(created_at) AS y, ' +
      "countIf(event_type = 'PushEvent') AS pushes, " +
      "sumIf(push_distinct_size, event_type = 'PushEvent') AS commits, " +
      "countIf(event_type = 'PullRequestEvent' AND action = 'opened') AS prs, " +
      "countIf(event_type = 'IssuesEvent' AND action = 'opened') AS issues, " +
      // A review is one PullRequestReviewEvent; the inline comments inside a review are comments, not reviews.
      "countIf(event_type = 'PullRequestReviewEvent') AS reviews, " +
      "countIf(event_type IN ('IssueCommentEvent', 'CommitCommentEvent', 'PullRequestReviewCommentEvent')) AS comments " +
      'FROM github_events WHERE ' + where + ' GROUP BY y ORDER BY y'),
    clickhouse('SELECT DISTINCT repo_name AS r FROM github_events WHERE ' + where +
      " AND event_type IN ('PushEvent', 'PullRequestEvent', 'IssuesEvent', 'PullRequestReviewEvent', 'PullRequestReviewCommentEvent', 'IssueCommentEvent', 'CommitCommentEvent')"),
  ]);
  for (let y = from; y <= nowYear; y++) delete history.years[y];
  for (const r of rows) {
    history.years[r.y] = { pushes: Number(r.pushes), commits: Number(r.commits), prs: Number(r.prs), issues: Number(r.issues), reviews: Number(r.reviews), comments: Number(r.comments) };
  }
  history.repos = [...new Set([...history.repos, ...repos.map(x => x.r)])].sort();
  history.version = HISTORY_VERSION;
  history.source = 'GH Archive via ' + CLICKHOUSE;
  history.updated = new Date().toISOString();
  return history;
}

async function fetchData(now) {
  const nowYear = now.getUTCFullYear();
  let history = await loadHistory();
  try {
    history = await refreshHistory(history, nowYear);
  } catch (err) {
    if (!Object.keys(history.years).length) throw err;
    console.warn('GH Archive refresh failed, using cached history: ' + err.message);
  }
  for (const list of RANK_LISTS) {
    try {
      history[list.key] = await refreshRank(history[list.key], list.url, now);
    } catch (err) {
      console.warn(list.url + ' refresh failed, using cached rank: ' + err.message);
    }
  }
  await writeFile(HISTORY_FILE, JSON.stringify(history, null, 2) + '\n');

  const user = await gql('{ user(login:"' + LOGIN + '") { createdAt starredRepositories { totalCount } pullRequests { totalCount } issues { totalCount } } }');
  const prs = await paginate('pullRequests', '', 'additions deletions');
  // Issue and PR conversation comments, by year (the API has no per-year total for these)
  const apiComments = {};
  for (const n of await paginate('issueComments', '', 'createdAt')) {
    const y = n.createdAt.slice(0, 4);
    apiComments[y] = (apiComments[y] || 0) + 1;
  }
  const repos = await paginate('repositories', ', ownerAffiliations:OWNER, isFork:false', 'stargazerCount primaryLanguage { name }');
  const langCount = {};
  for (const r of repos) if (r.primaryLanguage) langCount[r.primaryLanguage.name] = (langCount[r.primaryLanguage.name] || 0) + 1;

  const first = Math.min(new Date(user.createdAt).getUTCFullYear(), ...Object.keys(history.years).map(Number));
  const yearList = [];
  for (let y = first; y <= nowYear; y++) yearList.push(y);

  // Commits, PRs, issues and reviews come from two places, and each one misses some:
  // GH Archive keeps work in deleted repos, but it misses many events from 2025 on (and has no commit counts after
  // GitHub changed push events); the GitHub API knows only repos that still exist. So each year takes the larger of the two.
  const API_FIELDS = { commits: 'totalCommitContributions', prs: 'totalPullRequestContributions',
    issues: 'totalIssueContributions', reviews: 'totalPullRequestReviewContributions' };
  const apiYears = await gql('{ user(login:"' + LOGIN + '") { ' + yearList.map(y => 'y' + y + ': contributionsCollection(from:"' + y +
    '-01-01T00:00:00Z", to:"' + y + '-12-31T23:59:59Z") { ' + Object.values(API_FIELDS).join(' ') + ' }').join(' ') + ' } }');

  const years = yearList.map(y => {
    const h = history.years[y] || {};
    const row = { year: y };
    for (const [k] of SERIES) row[k] = h[k] || 0;
    for (const [k, field] of Object.entries(API_FIELDS)) row[k] = Math.max(h[k] || 0, apiYears['y' + y][field]);
    row.comments = Math.max(h.comments || 0, apiComments[y] || 0);
    row.pushes = h.pushes || 0;
    row.total = SERIES.reduce((s, [k]) => s + row[k], 0);
    return row;
  });

  return {
    ranks: RANK_LISTS.filter(l => history[l.key]).map(l => ({ ...l, ...history[l.key] })),
    years,
    total: years.reduce((s, y) => s + y.total, 0),
    commits: years.reduce((s, y) => s + y.commits, 0),
    pushes: years.reduce((s, y) => s + y.pushes, 0),
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    starred: user.starredRepositories.totalCount,
    contributedTo: history.repos.length,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    reviews: years.reduce((s, y) => s + y.reviews, 0),
    additions: prs.reduce((s, p) => s + p.additions, 0),
    deletions: prs.reduce((s, p) => s + p.deletions, 0),
    langCount,
  };
}

// Reads one committers.top list (the first table on its page) and keeps one point per day.
async function refreshRank(previous, url, now) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'readme-metrics' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const page = await res.text();
  const table = page.slice(page.indexOf('<table'), page.indexOf('</table>'));
  const rows = [...table.matchAll(/<tr id="([^"]+)">\s*<td>(\d+)\.<\/td>[\s\S]*?<\/td>\s*<td>(\d+)<\/td>/g)]
    .map(m => ({ login: m[1], rank: Number(m[2]), contribs: Number(m[3]) }));
  if (!rows.length) throw new Error('no rows found (page layout changed?)');
  const i = rows.findIndex(r => r.login.toLowerCase() === LOGIN.toLowerCase());
  const users = Number((page.match(/There are (?:<b>)?(\d+)(?:<\/b>)? total users/) || [])[1]) || null;
  const generated = (page.match(/generated at (?:<code>)?(\d{4}-\d{2}-\d{2})/) || [])[1] || null;
  const rank = previous || { points: [] };
  const day = now.toISOString().slice(0, 10);
  const point = i < 0 ? { d: day, rank: null, contribs: null } : { d: day, rank: rows[i].rank, contribs: rows[i].contribs };
  rank.points = rank.points.filter(p => p.d !== day).concat(point).slice(-730);   // two years of daily points
  Object.assign(rank, {
    country: (page.match(/Most active GitHub users in ([^<]+)<\/title>/) || [])[1] || COUNTRY,
    url,
    listed: rows.length,
    users,
    generated,
    next: i > 0 ? { rank: rows[i - 1].rank, contribs: rows[i - 1].contribs } : null,
    best: Math.min(...rank.points.filter(p => p.rank).map(p => p.rank), rank.best || Infinity),
  });
  if (!isFinite(rank.best)) rank.best = null;
  return rank;
}

// Auto-fit: up to 20 years get one column each; past that, years are grouped so at most 10 columns remain.
function bucketYears(years) {
  const group = years.length > 20 ? Math.ceil(years.length / 10) : 1;
  const out = [];
  for (let i = 0; i < years.length; i += group) {
    const part = years.slice(i, i + group);
    const b = { total: part.reduce((s, y) => s + y.total, 0) };
    for (const k of [...SERIES.map(([key]) => key), LINE[0]]) b[k] = part.reduce((s, y) => s + y[k], 0);
    const a = String(part[0].year), z = String(part[part.length - 1].year);
    b.full = a === z ? a : a + '–' + z.slice(2);
    b.short = a === z ? "'" + a.slice(2) : "'" + a.slice(2) + '–' + z.slice(2);
    out.push(b);
  }
  return { buckets: out, grouped: group > 1, group };
}

function niceScale(max) {
  const rough = Math.max(max, 4) / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].find(m => m * mag >= rough) * mag;
  return { step, top: Math.ceil(Math.max(max, 1) / step) * step };
}

function topLanguages(langCount) {
  const all = Object.entries(langCount).sort((a, b) => b[1] - a[1]);
  const sum = all.reduce((s, [, v]) => s + v, 0) || 1;
  const top = all.slice(0, 4).map(([name, v]) => [name, v / sum]);
  const rest = all.slice(4).reduce((s, [, v]) => s + v, 0) / sum;
  if (rest > 0) top.push(['Other', rest]);
  return top;
}

function render(d, mode, fontCss, now) {
  const c = THEMES[mode];
  const colors = [...c.series, c.other];
  const N = 'class="n"';
  const updated = now.getUTCDate() + ' ' + MONTHS[now.getUTCMonth()] + ' ' + now.getUTCFullYear();
  const o = [];
  o.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" font-family="SG, system-ui, sans-serif" role="img" aria-label="' +
    esc(LOGIN + ' GitHub activity: ' + fmt(d.total) + ' public events since ' + d.years[0].year) + '">');
  o.push('<style>' + fontCss + '</style>');
  o.push('<rect x="0.5" y="0.5" width="' + (W - 1) + '" height="' + (H - 1) + '" rx="12" fill="' + c.surf + '" stroke="' + c.border + '"/>');
  o.push('<text x="28" y="42" font-size="18" font-weight="600" fill="' + c.ink + '">' + esc(LOGIN) + ' · GitHub activity</text>');
  o.push('<text x="' + (W - 28) + '" y="42" font-size="12" fill="' + c.ink2 + '" text-anchor="end">Updated ' + updated + ' · since ' + d.years[0].year + '</text>');

  // Left: hero number + stat rows
  const icon = (name, x, y, color) => '<g transform="translate(' + x + ',' + y + ')" fill="' + color + '">' + ICONS[name] + '</g>';
  o.push(icon('pulse', 28, 70, c.ink2));
  o.push('<text x="50" y="82" font-size="12" fill="' + c.ink2 + '">Total contributions</text>');
  o.push('<text x="26" y="128" font-size="46" font-weight="600" fill="' + c.ink + '">' + fmt(d.total) + '</text>');
  const rows = [
    ['commit', c.series[0], 'Commits', fmt(d.commits)],
    ['push', c.violet, 'Pushes', fmt(d.pushes)],
    ['star', c.series[3], 'Starred repos', fmt(d.starred)],
    ['star', c.series[3], 'Stars earned', fmt(d.stars)],
    ['repo', c.ink2, 'Repos worked in', fmt(d.contributedTo)],
    ['pr', c.series[1], 'Pull requests', fmt(d.pullRequests)],
    ['diff', c.series[1], 'PR code changes', null],
    ['issue', c.series[2], 'Issues', fmt(d.issues)],
    ['review', c.series[3], 'Code reviews', fmt(d.reviews)],
  ];
  rows.forEach(([ic, color, label, value], i) => {
    const y = 170 + i * 25;
    o.push(icon(ic, 28, y - 12, color));
    o.push('<text x="52" y="' + y + '" font-size="13" fill="' + c.ink2 + '">' + label + '</text>');
    if (value !== null) {
      o.push('<text x="320" y="' + y + '" font-size="13" font-weight="600" fill="' + c.ink + '" text-anchor="end">' + value + '</text>');
    } else {
      o.push('<text x="320" y="' + y + '" font-size="13" font-weight="600" text-anchor="end"><tspan fill="' + c.up + '">+' + fmt(d.additions) +
        '</tspan><tspan fill="' + c.ink2 + '" font-weight="400"> / </tspan><tspan fill="' + c.down + '">−' + fmt(d.deletions) + '</tspan></text>');
    }
    o.push('<line x1="28" x2="320" y1="' + (y + 9) + '" y2="' + (y + 9) + '" stroke="' + c.grid + '"/>');
  });

  // Left bottom: language bar + legend
  const langs = topLanguages(d.langCount);
  const langColor = i => (i < 4 ? c.series[i] : c.other);
  o.push('<text x="28" y="' + (H - 84) + '" font-size="12" fill="' + c.ink2 + '">Languages (main language per repo)</text>');
  let x = 28;
  langs.forEach(([, p], i) => {
    const w = Math.max(p * 292 - 2, 1);
    o.push('<rect x="' + x.toFixed(1) + '" y="' + (H - 70) + '" width="' + w.toFixed(1) + '" height="8" rx="' + (i === 0 || i === langs.length - 1 ? 4 : 0) + '" fill="' + langColor(i) + '"/>');
    x += p * 292;
  });
  let lx = 28, ly = H - 38;
  langs.forEach(([name, p], i) => {
    const w = 13 + (name.length + 4) * 6.6 + 16;
    if (lx + w > 330) { lx = 28; ly += 20; }
    o.push('<circle cx="' + (lx + 4) + '" cy="' + (ly - 4) + '" r="4" fill="' + langColor(i) + '"/><text x="' + (lx + 13) + '" y="' + ly + '" font-size="12" fill="' + c.ink + '">' +
      esc(name) + ' <tspan fill="' + c.ink2 + '">' + Math.round(p * 100) + '%</tspan></text>');
    lx += w;
  });

  // Right: stacked columns per year
  const px0 = 410, px1 = W - 28, py0 = 132, py1 = H - 48;
  const { buckets, grouped, group } = bucketYears(d.years);
  o.push('<text x="372" y="82" font-size="13" font-weight="600" fill="' + c.ink + '">Contributions per ' + (grouped ? group + ' years' : 'year') + '</text>');
  o.push('<text x="' + (W - 28) + '" y="82" font-size="11" fill="' + c.ink2 + '" text-anchor="end">GH Archive + GitHub API</text>');
  let kx = 372;
  SERIES.forEach(([, label], i) => {
    o.push('<circle cx="' + (kx + 4) + '" cy="100" r="4" fill="' + colors[i] + '"/><text x="' + (kx + 13) + '" y="104" font-size="12" fill="' + c.ink2 + '">' + label + '</text>');
    kx += 13 + label.length * 6.4 + 14;
  });

  const dense = buckets.length > 14;
  const { step, top } = niceScale(Math.max(...buckets.map(b => b.total)));
  const yOf = v => py1 - (v / top) * (py1 - py0);
  for (let t = 0; t <= top; t += step) {
    o.push('<line x1="' + px0 + '" x2="' + px1 + '" y1="' + yOf(t) + '" y2="' + yOf(t) + '" stroke="' + (t === 0 ? c.axis : c.grid) + '"/>');
    o.push('<text x="' + (px0 - 8) + '" y="' + (yOf(t) + 4) + '" font-size="11" fill="' + c.ink2 + '" text-anchor="end">' + compact(t) + '</text>');
  }
  const band = (px1 - px0) / buckets.length;
  const cw = Math.min(24, Math.floor(band * 0.6));
  const capLabels = [];
  const maxIdx = buckets.reduce((m, b, i) => (b.total > buckets[m].total ? i : m), 0);
  buckets.forEach((b, i) => {
    const cx = px0 + band * i + band / 2, x0 = cx - cw / 2;
    const segs = SERIES.map(([k], j) => [b[k], j]).filter(([v]) => v > 0);
    let base = py1;
    segs.forEach(([v, j], si) => {
      const gap = si > 0 ? 2 : 0;                       // 2px surface gap between stacked parts
      const h = (v / top) * (py1 - py0) - gap;
      if (h < 0.5) { base -= Math.max(h + gap, 0); return; }
      const yTop = base - gap - h;
      if (si === segs.length - 1) {                     // rounded 4px data-end on the top part only
        const r = Math.min(4, h);
        o.push('<path d="M' + x0 + ',' + (base - gap) + ' V' + (yTop + r) + ' Q' + x0 + ',' + yTop + ' ' + (x0 + r) + ',' + yTop + ' H' + (x0 + cw - r) +
          ' Q' + (x0 + cw) + ',' + yTop + ' ' + (x0 + cw) + ',' + (yTop + r) + ' V' + (base - gap) + ' Z" fill="' + colors[j] + '"/>');
      } else {
        o.push('<rect x="' + x0 + '" y="' + yTop.toFixed(1) + '" width="' + cw + '" height="' + h.toFixed(1) + '" fill="' + colors[j] + '"/>');
      }
      base = yTop;
    });
    if (!dense || i === buckets.length - 1 || i === maxIdx) {
      const labelY = base - 6;
      capLabels.push('<text x="' + cx + '" y="' + labelY + '" stroke="' + c.surf + '" stroke-width="4" stroke-linejoin="round" paint-order="stroke" font-size="11" fill="' + c.ink + '" text-anchor="middle">' + compact(b.total) + '</text>');
    }
    o.push('<text x="' + cx + '" y="' + (py1 + 18) + '" font-size="11" fill="' + c.ink2 + '" text-anchor="middle">' + (dense || grouped ? b.short : b.full) + '</text>');
  });

  o.push(...capLabels);
  o.push('</svg>');
  return o.join('\n');
}

const RW = 880, RH = 136;   // RH: height of one band; the card has one band per list

const shortDate = d => { const t = new Date(d + 'T00:00:00Z'); return t.getUTCDate() + ' ' + MONTHS[t.getUTCMonth()] + ' ' + t.getUTCFullYear(); };
const goldOf = mode => (mode === 'dark' ? ['#ffd666', '#d28e05'] : ['#f7c948', '#c98a00']);

// Rank card: one band per committers.top list, stacked in one frame.
function renderRanks(ranks, mode, fontCss, now) {
  const c = THEMES[mode], gold = goldOf(mode), height = RH * ranks.length;
  const label = ranks.map(r => {
    const last = r.points[r.points.length - 1];
    return r.title + ': ' + (last && last.rank ? '#' + last.rank : 'not listed');
  }).join(', ');
  const o = [];
  o.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + RW + '" height="' + height + '" viewBox="0 0 ' + RW + ' ' + height + '" font-family="SG, system-ui, sans-serif" role="img" aria-label="' +
    esc(LOGIN + ' among the most active GitHub users in ' + ranks[0].country + ' (committers.top). ' + label) + '">');
  o.push('<style>' + fontCss + '</style>');
  o.push('<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + gold[0] + '"/><stop offset="1" stop-color="' + gold[1] + '"/></linearGradient>' +
    '<radialGradient id="glow"><stop offset="0" stop-color="' + gold[0] + '" stop-opacity="' + (mode === 'dark' ? 0.22 : 0.28) + '"/><stop offset="1" stop-color="' + gold[0] + '" stop-opacity="0"/></radialGradient>' +
    '<clipPath id="band"><rect x="0.5" y="0.5" width="' + (RW - 1) + '" height="' + (RH - 1) + '" rx="12"/></clipPath></defs>');
  o.push('<rect x="0.5" y="0.5" width="' + (RW - 1) + '" height="' + (height - 1) + '" rx="12" fill="' + c.surf + '" stroke="' + c.border + '"/>');
  ranks.forEach((r, i) => {
    o.push('<g transform="translate(0,' + i * RH + ')">');
    if (i > 0) o.push('<line x1="1" x2="' + (RW - 1) + '" y1="0" y2="0" stroke="' + c.grid + '"/>');
    o.push(...rankBand(r, mode));
    o.push('</g>');
  });
  o.push('<text x="' + (RW - 28) + '" y="30" font-size="11" fill="' + c.ink2 + '" text-anchor="end">Updated ' + shortDate(now.toISOString().slice(0, 10)) + '</text>');
  o.push('</svg>');
  return o.join('\n');
}

// One band: medal, stats, and the daily trend line kept in history.json.
function rankBand(r, mode) {
  const c = THEMES[mode];
  const pts = r.points.filter(p => p.rank);
  const last = r.points[r.points.length - 1];
  const rank = last && last.rank;
  const gold = goldOf(mode);
  const o = [];
  // Medal: glow, two ribbons, gold disc with the rank
  const mx = 84, my = 74;
  o.push('<g clip-path="url(#band)"><circle cx="' + mx + '" cy="' + my + '" r="78" fill="url(#glow)"/>' +
    '<path d="M' + (mx - 30) + ',-2 L' + (mx - 6) + ',-2 L' + (mx + 10) + ',' + (my - 30) + ' L' + (mx - 10) + ',' + (my - 26) + ' Z" fill="' + c.violet + '"/>' +
    '<path d="M' + (mx + 30) + ',-2 L' + (mx + 6) + ',-2 L' + (mx - 10) + ',' + (my - 30) + ' L' + (mx + 10) + ',' + (my - 26) + ' Z" fill="' + c.series[0] + '"/></g>');
  o.push('<circle cx="' + mx + '" cy="' + my + '" r="44" fill="url(#g)"/>');
  o.push('<circle cx="' + mx + '" cy="' + my + '" r="37" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="2 3"/>');
  o.push('<text x="' + mx + '" y="' + (my - 13) + '" font-size="9" font-weight="600" letter-spacing="1.5" fill="#ffffff" fill-opacity="0.9" text-anchor="middle">RANK</text>');
  o.push('<text x="' + mx + '" y="' + (my + 17) + '" font-size="' + (rank && rank > 99 ? 24 : 30) + '" font-weight="600" fill="#ffffff" text-anchor="middle">' +
    (rank ? '<tspan font-size="18" fill-opacity="0.85">#</tspan>' + rank : '—') + '</text>');

  // Title
  const tx = 154;
  o.push('<text x="' + tx + '" y="46" font-size="18" font-weight="600" fill="' + c.ink + '">' + esc(r.title) + ' in ' + esc(r.country) + '</text>');
  o.push('<text x="' + tx + '" y="66" font-size="12" fill="' + c.ink2 + '">committers.top · ' + esc(r.about) + '</text>');

  // Stats
  const stats = [];
  if (last && last.contribs != null) stats.push([fmt(last.contribs), r.unit + ', 12 mo', c.ink]);
  if (rank && r.users) {
    const pct = rank / r.users * 100;
    stats.push(['Top ' + (pct < 1 ? pct.toFixed(1) : Math.round(pct)) + '%', 'of ' + fmt(r.users) + ' users', c.up]);
  }
  if (rank && r.next) stats.push(['+' + fmt(r.next.contribs - last.contribs + 1), 'to reach #' + r.next.rank, c.series[1]]);
  else if (rank === 1) stats.push(['Leader', 'Nobody ahead', c.series[3]]);
  if (r.best) stats.push(['#' + r.best, 'Best rank', gold[1]]);
  stats.forEach(([v, label, color], i) => {
    const x = tx + i * 128;
    if (i > 0) o.push('<line x1="' + (x - 14) + '" x2="' + (x - 14) + '" y1="86" y2="118" stroke="' + c.grid + '"/>');
    o.push('<text x="' + x + '" y="102" font-size="18" font-weight="600" fill="' + color + '">' + esc(v) + '</text>');
    o.push('<text x="' + x + '" y="118" font-size="11" fill="' + c.ink2 + '">' + esc(label) + '</text>');
  });

  // Trend: rank over time, #1 at the top
  const sx0 = 664, sx1 = RW - 28, sy0 = 54, sy1 = 104;
  o.push('<text x="' + sx0 + '" y="46" font-size="11" font-weight="600" fill="' + c.ink + '">Rank trend</text>');
  o.push('<line x1="' + sx0 + '" x2="' + sx1 + '" y1="' + sy1 + '" y2="' + sy1 + '" stroke="' + c.axis + '"/>');
  if (pts.length >= 2) {
    const lo = Math.min(...pts.map(p => p.rank)), hi = Math.max(...pts.map(p => p.rank));
    const t0 = Date.parse(pts[0].d), t1 = Date.parse(pts[pts.length - 1].d);
    const X = p => sx0 + (t1 > t0 ? (Date.parse(p.d) - t0) / (t1 - t0) : 1) * (sx1 - sx0);
    const Y = p => hi === lo ? (sy0 + sy1) / 2 : sy0 + 4 + (p.rank - lo) / (hi - lo) * (sy1 - sy0 - 8);
    const line = pts.map(p => X(p).toFixed(1) + ',' + Y(p).toFixed(1)).join(' ');
    o.push('<polygon points="' + sx0 + ',' + sy1 + ' ' + line + ' ' + sx1 + ',' + sy1 + '" fill="' + c.violet + '" fill-opacity="0.12"/>');
    o.push('<polyline points="' + line + '" fill="none" stroke="' + c.violet + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
    const e = pts[pts.length - 1];
    o.push('<circle cx="' + X(e).toFixed(1) + '" cy="' + Y(e).toFixed(1) + '" r="4" fill="' + c.violet + '" stroke="' + c.surf + '" stroke-width="2"/>');
    o.push('<text x="' + sx0 + '" y="' + (sy1 + 16) + '" font-size="10" fill="' + c.ink2 + '">' + shortDate(pts[0].d) + '</text>');
    o.push('<text x="' + sx1 + '" y="' + (sy1 + 16) + '" font-size="10" fill="' + c.ink2 + '" text-anchor="end">best #' + lo + ' · worst #' + hi + '</text>');
  } else {
    o.push('<text x="' + ((sx0 + sx1) / 2) + '" y="' + (sy0 + 28) + '" font-size="11" fill="' + c.ink2 + '" text-anchor="middle">A new point is added every day</text>');
    if (pts.length) o.push('<text x="' + sx0 + '" y="' + (sy1 + 16) + '" font-size="10" fill="' + c.ink2 + '">Tracking since ' + shortDate(pts[0].d) + '</text>');
  }
  return o;
}

async function fontCss() {
  const face = async weight => {
    const b64 = (await readFile(path.join(HERE, 'fonts', 'SpaceGrotesk-' + weight + '.woff2'))).toString('base64');
    return "@font-face{font-family:'SG';font-weight:" + weight + ";src:url(data:font/woff2;base64," + b64 + ") format('woff2')}";
  };
  return (await face(400)) + (await face(600));
}

async function main() {
  if (!TOKEN) throw new Error('GITHUB_TOKEN is not set');
  const now = new Date();
  const [data, css] = await Promise.all([fetchData(now), fontCss()]);
  for (const mode of ['light', 'dark']) {
    const file = path.join(OUT_DIR, 'metrics-' + mode + '.svg');
    await writeFile(file, render(data, mode, css, now) + '\n');
    console.log('wrote ' + file);
    if (data.ranks.length) {
      const rankFile = path.join(OUT_DIR, 'rank-' + mode + '.svg');
      await writeFile(rankFile, renderRanks(data.ranks, mode, css, now) + '\n');
      console.log('wrote ' + rankFile);
    }
  }
}

main().catch(err => { console.error(err); process.exit(1); });
