
const vm = require('vm');

const SS_URL = 'https://88l88.github.io/SA/ss.js';
const DDD_URL = 'https://88l88.github.io/888/ddd.js';
const BALL_URL = 'https://lotto.arclink.com.tw/css/inc/l539_ball.js';

const TARGETS = [
  { owner: '88l88',  repo: 'SA',  path: 'ss.js', tokenEnv: 'GH_TOKEN_88L88' },
  { owner: '88l88',  repo: 'SAA', path: 'ss.js', tokenEnv: 'GH_TOKEN_88L88' },
  { owner: '88ll88', repo: 'SA',  path: 'ss.js', tokenEnv: 'GH_TOKEN_88LL88' },
  { owner: '8lll8',  repo: 'SA',  path: 'ss.js', tokenEnv: 'GH_TOKEN_8LLL8' },
];

function getTaipeiDateStr(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  const d = parts.find(p => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

function nextDrawDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  do {
    dt.setUTCDate(dt.getUTCDate() + 1);
  } while (dt.getUTCDay() === 0); // 跳過週日
  return dt.toISOString().slice(0, 10);
}

function getIdx(ddd, targetDate, myIdx, myIdxDate) {
  if (!Array.isArray(ddd)) return null;
  const basePos = ddd.findIndex(row => row[0] === myIdxDate);
  const targetPos = ddd.findIndex(row => row[0] === targetDate);
  if (basePos === -1 || targetPos === -1) return null;
  return myIdx + (basePos - targetPos);
}

async function fetchText(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Fetch failed ${res.status}: ${url}`);
  return await res.text();
}

function evalJsVars(code, keys) {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { timeout: 5000 });
  const out = {};
  for (const k of keys) out[k] = sandbox[k];
  return out;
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
  const [ssCode, dddCode, ballCode] = await Promise.all([
    fetchText(SS_URL),
    fetchText(DDD_URL),
    fetchText(BALL_URL),
  ]);

  const { Nday: oldNday, ss } = evalJsVars(ssCode, ['Nday', 'ss']);
  const { ddd } = evalJsVars(dddCode, ['ddd']);
  const { ball } = evalJsVars(ballCode, ['ball']);

  const targetDate = process.env.TARGET_DATE || oldNday || getTaipeiDateStr(0);
  const baseIdx = Number(process.env.BASE_IDX || 115300);
  const baseDate = process.env.BASE_DATE || '2026-12-12';

  const expectedIdx = getIdx(ddd, targetDate, baseIdx, baseDate);
  const drawId = ball && ball[0] ? String(ball[0][0]).trim() : '';

  if (!expectedIdx || drawId !== String(expectedIdx)) {
    console.log(`No match yet. targetDate=${targetDate}, expectedIdx=${expectedIdx}, ballId=${drawId}`);
    return;
  }

  const rawNums = String(ball[0][1] || '')
    .split(',')
    .slice(0, 5)
    .map(n => n.trim())
    .filter(Boolean)
    .map(n => (Number(n) < 10 ? '0' + Number(n) : String(Number(n))));

  if (rawNums.length !== 5) {
    throw new Error(`Invalid draw numbers: ${ball[0][1]}`);
  }

  // 對齊你範例 ['36','19','04','34','06'] 的排序方向（數值大到小）
  rawNums.sort((a, b) => Number(b) - Number(a));

  const nextRows = Array.isArray(ss) ? ss.slice() : [];
  const existsIdx = nextRows.findIndex(r => r[0] === targetDate);
  if (existsIdx !== -1) {
    nextRows[existsIdx] = [targetDate, rawNums];
  } else {
    nextRows.unshift([targetDate, rawNums]);
  }

  const nextDay = nextDrawDate(targetDate);
  const nextContent = formatSsJs(nextDay, nextRows);
  const commitMsg = `Update ss.js for ${targetDate} (#${drawId})`;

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
