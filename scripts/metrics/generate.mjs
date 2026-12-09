#!/usr/bin/env node
// Builds images/metrics-light.svg and images/metrics-dark.svg for the profile README.
// Needs GITHUB_TOKEN. Runs every day from .github/workflows/metrics.yml.
// Local run: GITHUB_TOKEN=$(gh auth token) node scripts/metrics/generate.mjs
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LOGIN = process.env.METRICS_USER || 'BaiGanio';
const TOKEN = process.env.GITHUB_TOKEN;
const OUT_DIR = process.env.METRICS_OUT || 'images';
const HERE = path.dirname(fileURLToPath(import.meta.url));

const THEMES = {
  light: { surf: '#ffffff', ink: '#191919', ink2: '#666666', grid: '#e7e7e7', axis: '#c2c2c2', border: 'rgba(11,11,11,0.12)',
    up: '#006c10', down: '#c62f30', series: ['#257de0', '#f47230', '#00b894', '#f2a600'], other: '#a3a3a3' },
  dark: { surf: '#0d1117', ink: '#efefef', ink2: '#9c9c9c', grid: '#262b33', axis: '#3d444d', border: 'rgba(255,255,255,0.12)',
    up: '#53c556', down: '#eb6263', series: ['#338ced', '#e76624', '#00a888', '#d28e05'], other: '#6b6b6b' },
};
const SERIES = [['commits', 'Commits'], ['prs', 'Pull requests'], ['issues', 'Issues'], ['reviews', 'Reviews'], ['other', 'Other']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const W = 880, H = 410;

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

async function fetchData(now) {
  const user = await gql('{ user(login:"' + LOGIN + '") { createdAt starredRepositories { totalCount } pullRequests { totalCount } issues { totalCount } } }');
  const first = new Date(user.createdAt).getUTCFullYear();
  const yearList = [];
  for (let y = first; y <= now.getUTCFullYear(); y++) yearList.push(y);

  // One query, one alias per year (a contributionsCollection can span one year at most).
  const fields = yearList.map(y => 'y' + y + ': contributionsCollection(from:"' + y + '-01-01T00:00:00Z", to:"' + y + '-12-31T23:59:59Z") { ' +
    'totalCommitContributions totalPullRequestContributions totalIssueContributions totalPullRequestReviewContributions contributionCalendar { totalContributions } }').join(' ');
  const perYear = await gql('{ user(login:"' + LOGIN + '") { ' + fields + ' } }');
  const years = yearList.map(y => {
    const c = perYear['y' + y];
    const row = { year: y, commits: c.totalCommitContributions, prs: c.totalPullRequestContributions,
      issues: c.totalIssueContributions, reviews: c.totalPullRequestReviewContributions, total: c.contributionCalendar.totalContributions };
    // "Other" = what the calendar counts beyond the four typed totals: private work, new repos.
    row.other = Math.max(0, row.total - row.commits - row.prs - row.issues - row.reviews);
    return row;
  });

  const prs = await paginate('pullRequests', '', 'additions deletions');
  const repos = await paginate('repositories', ', ownerAffiliations:OWNER, isFork:false',
    'stargazerCount languages(first:10, orderBy:{field:SIZE, direction:DESC}) { edges { size node { name } } }');
  const langBytes = {};
  for (const r of repos) for (const e of r.languages.edges) langBytes[e.node.name] = (langBytes[e.node.name] || 0) + e.size;

  return {
    years,
    total: years.reduce((s, y) => s + y.total, 0),
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    starred: user.starredRepositories.totalCount,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    reviews: years.reduce((s, y) => s + y.reviews, 0),
    additions: prs.reduce((s, p) => s + p.additions, 0),
    deletions: prs.reduce((s, p) => s + p.deletions, 0),
    langBytes,
  };
}

// Auto-fit: up to 20 years get one column each; past that, years are grouped so at most 10 columns remain.
function bucketYears(years) {
  const group = years.length > 20 ? Math.ceil(years.length / 10) : 1;
  const out = [];
  for (let i = 0; i < years.length; i += group) {
    const part = years.slice(i, i + group);
    const b = { total: part.reduce((s, y) => s + y.total, 0) };
    for (const [k] of SERIES) b[k] = part.reduce((s, y) => s + y[k], 0);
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

function topLanguages(langBytes) {
  const all = Object.entries(langBytes).sort((a, b) => b[1] - a[1]);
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
    esc(LOGIN + ' GitHub activity: ' + fmt(d.total) + ' contributions since ' + d.years[0].year) + '">');
  o.push('<style>' + fontCss + '</style>');
  o.push('<rect x="0.5" y="0.5" width="' + (W - 1) + '" height="' + (H - 1) + '" rx="12" fill="' + c.surf + '" stroke="' + c.border + '"/>');
  o.push('<text x="28" y="42" font-size="18" font-weight="600" fill="' + c.ink + '">' + esc(LOGIN) + ' · GitHub activity</text>');
  o.push('<text x="' + (W - 28) + '" y="42" font-size="12" fill="' + c.ink2 + '" text-anchor="end">Updated ' + updated + ' · since ' + d.years[0].year + '</text>');

  // Left: hero number + stat rows
  o.push('<text x="28" y="82" font-size="12" fill="' + c.ink2 + '">Total contributions</text>');
  o.push('<text x="26" y="128" font-size="46" font-weight="600" fill="' + c.ink + '">' + fmt(d.total) + '</text>');
  const rows = [['Stars earned', fmt(d.stars)], ['Starred repos', fmt(d.starred)], ['Pull requests', fmt(d.pullRequests)],
    ['PR code changes', null], ['Issues', fmt(d.issues)], ['Code reviews', fmt(d.reviews)]];
  rows.forEach(([label, value], i) => {
    const y = 168 + i * 26;
    o.push('<text x="28" y="' + y + '" font-size="13" fill="' + c.ink2 + '">' + label + '</text>');
    if (value !== null) {
      o.push('<text x="320" y="' + y + '" font-size="13" font-weight="600" fill="' + c.ink + '" text-anchor="end">' + value + '</text>');
    } else {
      o.push('<text x="320" y="' + y + '" font-size="13" font-weight="600" text-anchor="end"><tspan fill="' + c.up + '">+' + fmt(d.additions) +
        '</tspan><tspan fill="' + c.ink2 + '" font-weight="400"> / </tspan><tspan fill="' + c.down + '">−' + fmt(d.deletions) + '</tspan></text>');
    }
    o.push('<line x1="28" x2="320" y1="' + (y + 9) + '" y2="' + (y + 9) + '" stroke="' + c.grid + '"/>');
  });

  // Left bottom: language bar + legend
  const langs = topLanguages(d.langBytes);
  const langColor = i => (i < 4 ? c.series[i] : c.other);
  o.push('<text x="28" y="' + (H - 84) + '" font-size="12" fill="' + c.ink2 + '">Languages (by code size)</text>');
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
  o.push('<text x="' + (W - 28) + '" y="82" font-size="11" fill="' + c.ink2 + '" text-anchor="end">Other = private work, new repos</text>');
  let kx = 372;
  SERIES.forEach(([, label], i) => {
    o.push('<circle cx="' + (kx + 4) + '" cy="100" r="4" fill="' + colors[i] + '"/><text x="' + (kx + 13) + '" y="104" font-size="12" fill="' + c.ink2 + '">' + label + '</text>');
    kx += 13 + label.length * 6.3 + 18;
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
      o.push('<text x="' + cx + '" y="' + (base - 6) + '" font-size="11" fill="' + c.ink + '" text-anchor="middle">' + compact(b.total) + '</text>');
    }
    o.push('<text x="' + cx + '" y="' + (py1 + 18) + '" font-size="11" fill="' + c.ink2 + '" text-anchor="middle">' + (dense || grouped ? b.short : b.full) + '</text>');
  });

  o.push('</svg>');
  return o.join('\n');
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
  }
}

main().catch(err => { console.error(err); process.exit(1); });
