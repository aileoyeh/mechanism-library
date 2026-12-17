// 從 Notion 資料庫同步「自動化機構動態圖解庫」到 data/items.js 與 svg/
// 用法：NOTION_TOKEN=secret_xxx node scripts/sync-notion.mjs
// 只用 Node 內建功能（Node 18 以上），不需要安裝套件。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TOKEN = process.env.NOTION_TOKEN;
const DB_ID = (process.env.NOTION_DATABASE_ID || '42562288bc138131b7a1c2bb33f0fc3d').replace(/-/g, '');
const API = process.env.NOTION_API_BASE || 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';
// 狀態是這些的項目不發布（逗號分隔）
const SKIP_STATUS = (process.env.SKIP_STATUS ?? '待製作').split(',').map(s => s.trim()).filter(Boolean);
// 含這些字的項目不發布，避免公司敏感字上網（逗號分隔）
const SENSITIVE = (process.env.SENSITIVE_WORDS ?? 'Garmin,GARMIN,garmin,台灣國際航電,國際航電').split(',').map(s => s.trim()).filter(Boolean);
const FULL = process.env.FULL_SYNC === '1';

const DATA_FILE = path.join(ROOT, 'data', 'items.js');
const BODY_FILE = path.join(ROOT, 'data', 'body.js'); // 內文另外放，網頁首頁載入比較快
const SVG_DIR = path.join(ROOT, 'svg');

if (!TOKEN) {
  console.log('沒有設定 NOTION_TOKEN，略過同步。');
  process.exit(0);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(method, url, body, tries = 0) {
  let res;
  try {
    res = await fetch(url.startsWith('http') ? url : API + url, {
      method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'Notion-Version': NOTION_VERSION,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    // 網路中斷或逾時：等一下再試
    if (tries >= 6) throw new Error(`連線失敗：${url}（${e.cause?.code || e.message}）`);
    await sleep(1000 * 2 ** tries);
    return api(method, url, body, tries + 1);
  }
  if (res.status === 429 || res.status >= 500) {
    if (tries >= 6) throw new Error(`Notion API ${res.status}：${url}`);
    const wait = Number(res.headers.get('retry-after') || 0) * 1000 || 1000 * 2 ** tries;
    await sleep(wait);
    return api(method, url, body, tries + 1);
  }
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Notion API ${res.status}：${url}\n${t}`);
  }
  return res.json();
}

const plain = arr => (arr || []).map(t => t.plain_text).join('');

function prop(p) {
  if (!p) return '';
  switch (p.type) {
    case 'title': return plain(p.title).trim();
    case 'rich_text': return plain(p.rich_text).trim();
    case 'select': return p.select ? p.select.name : '';
    case 'multi_select': return p.multi_select.map(o => o.name).join(', ');
    case 'url': return p.url || '';
    case 'number': return p.number ?? '';
    case 'files': return p.files.map(f => ({ name: f.name, url: f.type === 'file' ? f.file.url : f.external.url }));
    default: return '';
  }
}

async function queryAll() {
  const out = [];
  let cursor;
  do {
    const r = await api('POST', `/databases/${DB_ID}/query`, { page_size: 100, start_cursor: cursor });
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

async function children(id) {
  const out = [];
  let cursor;
  do {
    const q = cursor ? `?page_size=100&start_cursor=${cursor}` : '?page_size=100';
    const r = await api('GET', `/blocks/${id}/children${q}`);
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

// 把頁面內文轉成簡單結構：h 標題、p 段落、ul 項目、ol 編號、code 程式碼
async function pageBody(id, depth = 0) {
  const blocks = await children(id);
  const out = [];
  for (const b of blocks) {
    const d = b[b.type] || {};
    const x = plain(d.rich_text).trim();
    let row = null;
    if (/^heading_[123]$/.test(b.type)) row = { t: 'h', x };
    else if (b.type === 'paragraph' && x && !x.startsWith('▶')) row = { t: 'p', x };
    else if (b.type === 'bulleted_list_item') row = { t: 'ul', x };
    else if (b.type === 'numbered_list_item') row = { t: 'ol', x };
    else if (b.type === 'to_do') row = { t: 'ul', x };
    else if (b.type === 'quote' || b.type === 'callout') row = x ? { t: 'p', x } : null;
    else if (b.type === 'code') row = { t: 'code', x };
    else if (b.type === 'equation') row = { t: 'p', x: d.expression || '' };
    else if (b.type === 'table' && depth < 2) {
      const rows = await children(b.id);
      const cells = rows.filter(r => r.type === 'table_row').map(r => r.table_row.cells.map(c => plain(c).trim()));
      if (cells.length) out.push({ t: 'table', rows: cells });
    }
    if (row && (row.x || row.t === 'h')) {
      if (depth) row.d = depth;
      out.push(row);
    }
    if (b.has_children && depth < 2 && b.type !== 'table' && b.type !== 'child_page' && b.type !== 'child_database') {
      out.push(...await pageBody(b.id, depth + 1));
    }
  }
  return out;
}

function readJs(file) {
  if (!fs.existsSync(file)) return null;
  const s = fs.readFileSync(file, 'utf8');
  try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return null; }
}
function loadOld() {
  const d = readJs(DATA_FILE); if (!d) return {};
  const B = readJs(BODY_FILE) || {};
  return Object.fromEntries((d.items || []).map(i => [i.pid, { ...i, body: i.body || B[i.pid] || [] }]));
}

function safeId(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, '_'); }

async function download(url, file) {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (r.ok) { fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); return true; }
    } catch (e) { /* 網路錯誤，重試 */ }
    await sleep(1500 * (i + 1));
  }
  return false;
}

async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < list.length) { const k = i++; await fn(list[k], k); }
  }));
}

async function main() {
  fs.mkdirSync(SVG_DIR, { recursive: true });
  const old = FULL ? {} : loadOld();
  const pages = await queryAll();
  console.log(`Notion 資料庫共 ${pages.length} 頁`);

  // 編號重複時，圖檔名加上頁面代碼避免互相覆蓋
  const idCount = {};
  pages.forEach(p => { const v = prop(p.properties['編號']); if (v) idCount[v] = (idCount[v] || 0) + 1; });
  const dups = Object.keys(idCount).filter(k => idCount[k] > 1);
  if (dups.length) console.log(`注意：編號重複 ${dups.join(', ')}，請到 Notion 修正`);

  const items = [];
  const skipped = [];
  const failed = [];
  let updated = 0;

  await pool(pages, 3, async page => {
    const P = page.properties;
    const it = {
      pid: page.id,
      id: prop(P['編號']) || page.id.slice(0, 8),
      name: prop(P['名稱']),
      en: prop(P['英文關鍵字']),
      cat: prop(P['製程大類']),
      summary: prop(P['一句話說明']),
      app: prop(P['典型應用']),
      points: prop(P['設計重點']),
      video: prop(P['影片查詢']),
      status: prop(P['狀態']),
      edited: page.last_edited_time,
    };
    if (page.archived || page.in_trash) return;
    if (SKIP_STATUS.includes(it.status)) { skipped.push(`${it.id} ${it.name}（${it.status}）`); return; }
    if (!it.name) { skipped.push(`${it.id}（沒有名稱）`); return; }

    const prev = old[page.id];
    const files = prop(P['圖解']) || [];
    const f = files.find(x => /\.svg(\?|$)/i.test(x.name) || /\.svg(\?|$)/i.test(x.url)) || files[0];
    const ext = f ? ((f.name.match(/\.(svg|gif|png|jpe?g|webp)$/i) || [, 'svg'])[1].toLowerCase()) : '';
    const base = safeId(it.id) + (idCount[it.id] > 1 ? '_' + page.id.replace(/-/g, '').slice(0, 6) : '');
    const img = f ? `svg/${base}.${ext}` : '';

    if (prev && prev.edited === it.edited && (!img || fs.existsSync(path.join(ROOT, img)))) {
      it.body = prev.body || [];
      it.img = prev.img || img;
    } else {
      let retry = false;
      try {
        it.body = await pageBody(page.id);
      } catch (e) {
        retry = true;
        console.log(`  ${it.id} 內文讀取失敗，先沿用舊內容：${e.message}`);
        it.body = prev?.body || [];
      }
      // Notion 的檔案網址一小時後失效，下載失敗就重新取得網址再試一次
      let ok = f && await download(f.url, path.join(ROOT, img));
      if (f && !ok) {
        try {
          const fresh = prop((await api('GET', `/pages/${page.id}`)).properties['圖解']) || [];
          const g = fresh.find(x => x.name === f.name) || fresh[0];
          if (g) ok = await download(g.url, path.join(ROOT, img));
        } catch { /* 下次同步再試 */ }
      }
      if (ok) it.img = img;
      else { it.img = prev?.img && fs.existsSync(path.join(ROOT, prev.img)) ? prev.img : ''; if (f) { failed.push(it.id); retry = true; } }
      if (retry) it.edited = prev?.edited || ''; // 沒讀完整，下次同步再試
      updated++;
      if (updated % 100 === 0) console.log(`  已處理 ${updated} 項…`);
    }

    const text = JSON.stringify(it);
    const svgText = it.img && it.img.endsWith('.svg') && fs.existsSync(path.join(ROOT, it.img)) ? fs.readFileSync(path.join(ROOT, it.img), 'utf8') : '';
    const hit = SENSITIVE.find(w => text.includes(w) || svgText.includes(w));
    if (hit) { skipped.push(`${it.id} ${it.name}（含敏感字「${hit}」）`); return; }
    items.push(it);
  });

  // 編號排序（M0001、M0002…）
  items.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));

  // 刪掉 Notion 已經沒有的圖檔
  const keep = new Set(items.map(i => i.img).filter(Boolean).map(p => path.basename(p)));
  for (const fn of fs.readdirSync(SVG_DIR)) {
    if (!keep.has(fn) && fn !== '.gitkeep') fs.unlinkSync(path.join(SVG_DIR, fn));
  }

  const cats = [...new Set(items.map(i => i.cat).filter(Boolean))];
  const head = '/* 由 scripts/sync-notion.mjs 自動產生，請勿手動修改，改內容請到 Notion */\n';
  const bodies = Object.fromEntries(items.map(i => [i.pid, i.body || []]));
  const data = { generated: new Date().toISOString(), count: items.length, cats, items: items.map(({ body, ...r }) => r) };
  fs.writeFileSync(DATA_FILE, head + 'window.MECH_DATA = ' + JSON.stringify(data) + ';\n');
  fs.writeFileSync(BODY_FILE, head + 'window.MECH_BODY = ' + JSON.stringify(bodies) + ';\n');

  console.log(`發布 ${items.length} 項，本次更新 ${updated} 項，略過 ${skipped.length} 項`);
  if (skipped.length) console.log('略過：\n  ' + skipped.join('\n  '));
  if (failed.length) console.log(`圖檔下載失敗 ${failed.length} 項，下次同步會再試：${failed.join(', ')}`);
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
