const vm = require('vm');

const DDD_URL = 'https://88l88.github.io/888/ddd.js';
const PILIO_URL = 'https://www.pilio.idv.tw/lto539/list.asp';
const BALL_URL = 'https://lotto.arclink.com.tw/css/inc/l539_ball.js';

const TARGETS = [
  { owner: '88l88',  repo: 'SA',  path: 'ss.js', tokenEnv: 'GH_TOKEN_88L88' },
  { owner: '88l88',  repo: 'SAA', path: 'ss.js', tokenEnv: 'GH_TOKEN_88L88' },
  { owner: '88ll88', repo: 'SA',  path: 'ss.js', tokenEnv: 'GH_TOKEN_88LL88' },
  { owner: '8lll8',  repo: 'SA',  path: 'ss.js', tokenEnv: 'GH_TOKEN_8LLL8' },
];

function getTodayTaipei() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
}

function getIdx(ddd, targetDate, myIdx = 115300, myIdxDate = '2026-12-12') {
  if (!Array.isArray(ddd)) return null;
  const basePos = ddd.findIndex(row => row[0] === myIdxDate);
  const targetPos = ddd.findIndex(row => row[0] === targetDate);
  if (basePos === -1 || targetPos === -1) return null;
  return myIdx + (basePos - targetPos);
}

async function fetchText(url) {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`Fetch failed ${res.status}: ${url}`);
  return await res.text();
}

async function fetchGitHubFileText(owner, repo, path, token) {
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'sa-ss-updater',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`GitHub GET failed ${owner}/${repo}/${path}: ${res.status}`);
  }
  const json = await res.json();
  return Buffer.from(json.content, 'base64').toString('utf8');
}

function evalJsVars(code, keys) {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { timeout: 5000 });
  const out = {};
  for (const k of keys) out[k] = sandbox[k];
  return out;
}

function parseNextDrawDateFromPilio(html) {
  const m = html.match(/var\s+Tday\s*=\s*new\s+Date\(\s*["'](\d{4})\/(\d{2})\/(\d{2})/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function formatSsJs(nextDay, rows) {
  const lines = rows.map(([date, nums]) => {
    const arrStr = nums.map(n => `'${String(n).padStart(2, '0')}'`).join(',');
    return `['${date}',[${arrStr}]],`;
  });
  return `var Nday = '${nextDay}';\nvar ss = [\n${lines.join('\n')}\n];\n`;
}

async function upsertGitHubFile({ owner, repo, path, token, content, message }) {
  if (!token) {
    console.warn(`Skip ${owner}/${repo}/${path}: missing token`);
    return;
  }
  const apiBase = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'sa-ss-updater',
  };

  let sha;
  const getRes = await fetch(apiBase, { headers });
  if (getRes.ok) {
    const json = await getRes.json();
    sha = json.sha;
  }

  const body = {
    message,
    content: Buffer.from(content, 'utf8').toString('base64'),
    ...(sha ? { sha } : {}),
  };

  const putRes = await fetch(apiBase, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  });
  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(`GitHub PUT failed ${owner}/${repo}/${path}: ${putRes.status} ${errText}`);
  }
  console.log(`Updated ${owner}/${repo}/${path}`);
}

async function main() {
  const [ssCode, dddCode] = await Promise.all([
    fetchGitHubFileText('88l88', 'SA', 'ss.js', process.env.GH_TOKEN_88L88),
    fetchText(DDD_URL),
  ]);

  const { Nday, ss } = evalJsVars(ssCode, ['Nday', 'ss']);
  const { ddd } = evalJsVars(dddCode, ['ddd']);

  const today = getTodayTaipei();
  if (today !== Nday) {
    console.log(`Skip: today=${today} !== Nday=${Nday}`);
    return;
  }

  const [pilioHtml, ballCode] = await Promise.all([
    fetchText(PILIO_URL),
    fetchText(BALL_URL),
  ]);

  const nextDay = parseNextDrawDateFromPilio(pilioHtml);
  if (!nextDay) {
    throw new Error('Cannot parse Tday date from pilio list.asp');
  }

  const { ball } = evalJsVars(ballCode, ['ball']);
  const expectedIdx = getIdx(ddd, today);
  const drawId = ball && ball[0] ? String(ball[0][0]).trim() : '';

  if (expectedIdx === null || drawId !== String(expectedIdx)) {
    console.log(`No match yet: today=${today}, expectedIdx=${expectedIdx}, ballId=${drawId}`);
    return;
  }

  const draw = String(ball[0][1] || '')
    .split(',')
    .slice(0, 5)
    .map(n => {
      const num = Number(n.trim());
      return num < 10 ? '0' + num : String(num);
    });

  if (draw.length !== 5 || draw.some(n => n === 'NaN' || Number.isNaN(Number(n)))) {
    throw new Error(`Invalid draw numbers: ${ball[0][1]}`);
  }

  const nextRows = Array.isArray(ss) ? ss.slice() : [];
  const lotto = [today, draw];
  const existsIdx = nextRows.findIndex(r => r[0] === today);
  if (existsIdx !== -1) {
    nextRows[existsIdx] = lotto;
  } else {
    nextRows.unshift(lotto);
  }

  const nextContent = formatSsJs(nextDay, nextRows);
  const commitMsg = `Update ss.js for ${today} (#${drawId}), next Nday=${nextDay}`;

  for (const t of TARGETS) {
    await upsertGitHubFile({
      owner: t.owner,
      repo: t.repo,
      path: t.path,
      token: process.env[t.tokenEnv],
      content: nextContent,
      message: commitMsg,
    });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
