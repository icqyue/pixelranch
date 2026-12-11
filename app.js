'use strict';

/* ================= 基础 ================= */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

function pad2(n) { return String(n).padStart(2, '0'); }
function pad3(n) { return String(n).padStart(3, '0'); }

function group(s) {
  return String(s).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function money3(v) {
  const n = Number(v) || 0;
  const fixed = Math.abs(n).toFixed(3);
  const parts = fixed.split('.');
  return group(parts[0]) + '.' + parts[1];
}

function moneyHtml(v) {
  const n = Math.max(0, Number(v) || 0);
  const fixed = n.toFixed(3);
  const i = fixed.slice(0, fixed.length - 4);
  const d = fixed.slice(fixed.length - 3);
  return group(i) + '<span class="dec">.' + d + '</span>';
}

function hour(v) { return (Number(v) || 0).toFixed(1); }

function dayKeyOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const CAT = {
  work: { label: '工作', c: '#3C5A7A' },
  life: { label: '生活', c: '#3F6B39' },
  family: { label: '家庭', c: '#8A5218' }
};

/* ================= 鉴权键 ================= */
let KEY = '';
(function initKey() {
  try {
    const u = new URL(location.href);
    const k = u.searchParams.get('k');
    if (k) {
      KEY = k;
      localStorage.setItem('pr_key', k);
      u.searchParams.delete('k');
      const clean = u.pathname + (u.search ? u.search : '') + (u.hash || '');
      history.replaceState(null, '', clean);
    } else {
      KEY = localStorage.getItem('pr_key') || '';
    }
  } catch (e) {
    KEY = localStorage.getItem('pr_key') || '';
  }
})();

async function api(path, opts) {
  if (typeof mode === 'string' && mode !== 'none' && mode !== 'direct') {
    toast('云端只读模式，改动请回电脑上做');
    throw new Error('readonly');
  }
  const url = path + (path.indexOf('?') >= 0 ? '&' : '?') + 'k=' + encodeURIComponent(KEY);
  const o = opts || {};
  o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {});
  const r = await fetch(url, o);
  if (r.status === 401) {
    localStorage.removeItem('pr_key');
    location.replace('pair');
    throw new Error('unauthorized');
  }
  return r.json();
}

/* ================= 全局状态 ================= */
let state = null;
let memoData = { items: [], prefs: {}, cats: [] };
let recordsMap = {};
let settings = {};

let rmode = 'day';
const todayK = dayKeyOf(Date.now());
let curMonth = todayK.slice(0, 7);
let curYear = todayK.slice(0, 4);
let mFilter = 'all';

let es = null;
let lastMsgAt = 0;

/* ================= 连接状态 ================= */
function setConn(ok, txt) {
  const el = $('#conn');
  if (!el) return;
  el.className = ok ? 'on' : 'off';
  el.textContent = txt || (ok ? '已连接' : '断开');
}

/* ================= 提示 ================= */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 1800);
}

let alertTimer = null;
function showAlert(txt, ms) {
  const el = $('#alert');
  $('#alertTxt').textContent = txt;
  el.classList.add('on');
  if (navigator.vibrate) { try { navigator.vibrate([60, 40, 60]); } catch (e) { /* ignore */ } }
  if (alertTimer) clearTimeout(alertTimer);
  alertTimer = setTimeout(() => el.classList.remove('on'), ms || 12000);
}

$('#alertX').addEventListener('click', () => $('#alert').classList.remove('on'));

/* ================= 工资 ================= */
const STATUS_CLS = {
  work: 'work', break: 'work', before: 'work',
  ot: 'ot', otfree: 'ot',
  off: 'off',
  rest: 'rest'
};

function renderState(s) {
  state = s;
  lastMsgAt = Date.now();

  $('#wWeekday').textContent = s.weekdayName || '';
  const st = $('#wStatus');
  st.textContent = s.statusText || '';
  st.className = 'badge ' + (STATUS_CLS[s.statusCode] || '');

  $('#wToday').textContent = (s.today || '').slice(5).replace('-', '-');
  $('#wTarget').textContent = '/ ¥' + money3(s.target);

  $('#wNum').innerHTML = moneyHtml(s.earned);

  const pct = Math.max(0, Math.min(100, s.percent || 0));
  $('#wBar').style.width = pct + '%';
  $('#wPct').textContent = (s.percent || 0).toFixed(0) + '%';
  $('#wSeg').textContent = s.segmentText || '';

  $('#wNormal').textContent = hour((s.normalMs || 0) / 3600000);
  $('#wOt').textContent = hour(((s.otMs || 0) + (s.manualOtMs || 0)) / 3600000);
  $('#wLeave').textContent = hour(s.leaveHours || 0);

  renderTotals();
}

function renderTotals() {
  const ym = todayK.slice(0, 7);
  const y = todayK.slice(0, 4);
  let mo = 0;
  let ye = 0;
  for (const k of Object.keys(recordsMap)) {
    const r = recordsMap[k] || {};
    const v = Number(r.earned) || 0;
    if (k.slice(0, 7) === ym) mo += v;
    if (k.slice(0, 4) === y) ye += v;
  }
  $('#mSum').textContent = '¥' + money3(mo);
  $('#ySum').textContent = '¥' + money3(ye);
}

/* ================= 记录表 ================= */
function allRecordKeys() {
  return Object.keys(recordsMap).sort();
}

function sumPrefix(prefix) {
  let normal = 0;
  let ot = 0;
  let leave = 0;
  let earned = 0;
  let days = 0;
  for (const k of Object.keys(recordsMap)) {
    if (k.slice(0, prefix.length) !== prefix) continue;
    const r = recordsMap[k] || {};
    normal += (r.normalMs || 0) / 3600000;
    ot += ((r.otMs || 0) + (r.manualOtMs || 0)) / 3600000;
    leave += r.leaveHours || 0;
    earned += Number(r.earned) || 0;
    days++;
  }
  return { normal, ot, leave, earned, days };
}

function ensureRHead() {
  let h = $('#rHead');
  if (!h) {
    h = document.createElement('div');
    h.id = 'rHead';
    h.className = 'rrow sum';
    h.style.cursor = 'default';
    $('#rList').parentNode.insertBefore(h, $('#rList'));
  }
  return h;
}

function renderRecords() {
  const list = $('#rList');
  const head = ensureRHead();
  list.innerHTML = '';

  $$('#rmodes button').forEach(b => b.classList.toggle('on', b.dataset.rmode === rmode));

  if (rmode === 'day') {
    const [y, m] = curMonth.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const sum = sumPrefix(curMonth);

    head.innerHTML =
      `<span class="d" data-nav="-1" style="cursor:pointer">‹ ${curMonth.slice(2)}</span>` +
      `<span class="h">${sum.days} 天</span>` +
      `<span class="v">¥${money3(sum.earned)}</span>` +
      `<span class="d" data-nav="1" style="cursor:pointer;text-align:right">›</span>`;

    for (let d = 1; d <= last; d++) {
      const key = curMonth + '-' + pad2(d);
      const r = recordsMap[key];
      const wd = WD[new Date(y, m - 1, d).getDay()];
      const row = document.createElement('div');
      row.className = 'rrow';
      const cls = (r && r.frozen) ? '<span class="tagm">改</span>' : '';
      const nh = r ? ((r.normalMs || 0) / 3600000).toFixed(1) : '—';
      const oh = r ? (((r.otMs || 0) + (r.manualOtMs || 0)) / 3600000).toFixed(1) : '—';
      row.innerHTML =
        `<span class="d">${pad2(d)}日 ${wd}</span>` +
        `<span class="h">${r ? (nh + 'h / 加' + oh + 'h') : '没有记录'}${cls}</span>` +
        `<span class="v">${r ? '¥' + money3(r.earned) : '—'}</span>`;
      if (r) row.addEventListener('click', () => openDaySheet(key));
      else row.style.opacity = '.55';
      list.appendChild(row);
    }
    head.querySelectorAll('[data-nav]').forEach(el => {
      el.addEventListener('click', () => {
        const [yy, mm] = curMonth.split('-').map(Number);
        const d = new Date(yy, mm - 1 + Number(el.dataset.nav), 1);
        curMonth = d.getFullYear() + '-' + pad2(d.getMonth() + 1);
        renderRecords();
      });
    });
    return;
  }

  if (rmode === 'month') {
    head.innerHTML =
      `<span class="d">${curYear} 年</span>` +
      `<span class="h">按月汇总</span>` +
      `<span class="v">¥${money3(sumPrefix(curYear).earned)}</span>`;

    for (let m = 12; m >= 1; m--) {
      const ym = curYear + '-' + pad2(m);
      const s = sumPrefix(ym);
      const row = document.createElement('div');
      row.className = 'rrow';
      row.innerHTML =
        `<span class="d">${m} 月</span>` +
        `<span class="h">${s.days ? s.days + ' 天 · ' + s.normal.toFixed(1) + 'h' : '无记录'}</span>` +
        `<span class="v">${s.days ? '¥' + money3(s.earned) : '—'}</span>`;
      if (s.days) {
        row.addEventListener('click', () => {
          curMonth = ym;
          rmode = 'day';
          renderRecords();
        });
      } else {
        row.style.opacity = '.5';
      }
      list.appendChild(row);
    }
    return;
  }

  // 按年
  const years = new Set(allRecordKeys().map(k => k.slice(0, 4)));
  years.add(curYear);
  const ys = Array.from(years).sort().reverse();
  const total = sumPrefix('');

  head.innerHTML =
    `<span class="d">全部</span>` +
    `<span class="h">${total.days} 天</span>` +
    `<span class="v">¥${money3(total.earned)}</span>`;

  for (const y of ys) {
    const s = sumPrefix(y);
    const row = document.createElement('div');
    row.className = 'rrow';
    row.innerHTML =
      `<span class="d">${y} 年</span>` +
      `<span class="h">${s.days} 天 · ${(s.normal + s.ot).toFixed(0)}h</span>` +
      `<span class="v">¥${money3(s.earned)}</span>`;
    row.addEventListener('click', () => {
      curYear = y;
      rmode = 'month';
      renderRecords();
    });
    list.appendChild(row);
  }
}

/* ================= 底部弹层 ================= */
let sheetOpen = false;

function openSheet(html) {
  $('#sheetBody').innerHTML = html;
  $('#sheet').classList.add('on');
  $('#sheetMask').classList.add('on');
  sheetOpen = true;
  const x = $('#sheetBody .x');
  if (x) x.addEventListener('click', closeSheet);
}

function closeSheet() {
  $('#sheet').classList.remove('on');
  $('#sheetMask').classList.remove('on');
  sheetOpen = false;
}

$('#sheetMask').addEventListener('click', closeSheet);

/* 某一天详情 / 编辑 */
function openDaySheet(date) {
  const r = recordsMap[date] || {};
  const nH = +(((r.normalMs || 0) / 3600000).toFixed(2));
  const oH = +(((((r.otMs || 0) + (r.manualOtMs || 0)) / 3600000)).toFixed(2));
  const lH = +(r.leaveHours || 0).toFixed(2);
  const note = r.note || '';
  const edits = Array.isArray(r.edits) ? r.edits.slice(-6).reverse() : [];

  const editHtml = edits.length
    ? `<div class="sec-title" style="margin-top:14px">修改记录<span class="rline"></span></div>` +
      edits.map(e => {
        const t = new Date(e.at);
        const hm = pad2(t.getMonth() + 1) + '-' + pad2(t.getDate()) + ' ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes());
        const f = e.from || {};
        const to = e.to || {};
        return `<div style="font-size:11px;color:#9A7B4C;padding:5px 0;border-bottom:1px dashed rgba(206,164,96,.3)">` +
          `<b style="color:#6B4A18">${hm} · ${e.src || ''}</b>${e.reverted ? ' <span style="color:#C0281F">已撤回</span>' : ''}<br>` +
          `${f.normalHours}→${to.normalHours}h ／ 加 ${f.otHours}→${to.otHours}h ／ 假 ${f.leaveHours}→${to.leaveHours}h` +
          `</div>`;
      }).join('')
    : '';

  openSheet(`
    <h3>${date} ${WD[new Date(date + 'T00:00:00').getDay()]}<span class="x">×</span></h3>
    <div class="field">
      <label>正常工时（小时）</label>
      <input id="fN" type="number" inputmode="decimal" step="0.5" min="0" max="24" value="${nH}">
    </div>
    <div class="field row2">
      <div>
        <label>加班（小时）</label>
        <input id="fO" type="number" inputmode="decimal" step="0.5" min="0" max="24" value="${oH}">
      </div>
      <div>
        <label>请假（小时）</label>
        <input id="fL" type="number" inputmode="decimal" step="0.5" min="0" max="24" value="${lH}">
      </div>
    </div>
    <div class="field">
      <label>备注</label>
      <input id="fNote" type="text" maxlength="60" value="${escapeAttr(note)}" placeholder="随便写一句">
    </div>
    <div class="btnrow">
      <button class="primary" id="fSave">保存</button>
    </div>
    ${r.frozen ? `<div class="btnrow" style="margin-top:8px"><button id="fAuto">恢复自动累计</button></div>` : ''}
    <div style="text-align:center;font-size:11px;color:#BBA47E;margin-top:10px">
      当前 ¥${money3(r.earned)}　·　改完立刻生效
    </div>
    ${editHtml}
  `);

  $('#fSave').addEventListener('click', async () => {
    const body = {
      date,
      normalHours: Number($('#fN').value) || 0,
      otHours: Number($('#fO').value) || 0,
      leaveHours: Number($('#fL').value) || 0,
      note: $('#fNote').value || ''
    };
    const res = await api('api/records/update', { method: 'POST', body: JSON.stringify(body) });
    if (res && res.ok) {
      toast('已保存 ¥' + money3(res.earned));
      closeSheet();
      await reloadRecords();
    } else {
      toast((res && res.msg) || '保存失败');
    }
  });

  const bAuto = $('#fAuto');
  if (bAuto) {
    bAuto.addEventListener('click', async () => {
      const res = await api('api/records/unfreeze', { method: 'POST', body: JSON.stringify({ date }) });
      if (res && res.ok) {
        toast('已恢复自动累计');
        closeSheet();
        await reloadRecords();
      }
    });
  }
}

function escapeAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function reloadRecords() {
  const j = await api('api/records');
  if (j && j.ok) {
    recordsMap = (j.data && j.data.records) || {};
    settings = (j.data && j.data.settings) || settings;
    renderRecords();
    renderTotals();
  }
}

/* ================= 备忘录 ================= */
function sortItems(list) {
  return list.slice().sort((a, b) => {
    if (!!a.done !== !!b.done) return a.done ? 1 : -1;
    const aa = a.at || Number.MAX_SAFE_INTEGER;
    const bb = b.at || Number.MAX_SAFE_INTEGER;
    if (aa !== bb) return aa - bb;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}

function fmtWhen(at, it) {
  if (!at) return { text: '', cls: '' };
  const now = Date.now();
  const d = new Date(at);
  const hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  const t0 = new Date(now); t0.setHours(0, 0, 0, 0);
  const t1 = new Date(at); t1.setHours(0, 0, 0, 0);
  const diff = Math.round((t1 - t0) / 86400000);
  let text;
  if (diff === 0) text = '今天 ' + hm;
  else if (diff === 1) text = '明天 ' + hm;
  else if (diff === -1) text = '昨天 ' + hm;
  else text = (d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + hm;

  if (it && it.done) return { text, cls: '' };
  if (at <= now) return { text: '已过期 ' + text, cls: 'over' };
  if (at - now <= 10 * 60000) return { text, cls: 'soon' };
  return { text, cls: '' };
}

function renderMemo() {
  const list = $('#mList');
  if (!list) return;
  const items = memoData.items || [];
  let view = items.slice();
  if (mFilter === 'done') view = view.filter(x => x.done);
  else if (mFilter !== 'all') view = view.filter(x => x.cat === mFilter);
  view = sortItems(view);

  $$('#mFilters button').forEach(b => b.classList.toggle('on', b.dataset.mcat === mFilter));

  list.innerHTML = '';

  if (!view.length) {
    const d = document.createElement('div');
    d.className = 'empty';
    d.innerHTML = mFilter === 'done'
      ? '还没有完成的事项'
      : (mFilter === 'all' ? '还没有记录<br>在上面输入框写一句，回车就存下来了' : '这一类里还没有东西');
    list.appendChild(d);
    return;
  }

  for (const it of view) {
    const meta = CAT[it.cat] || CAT.work;
    const w = fmtWhen(it.at, it);
    const div = document.createElement('div');
    div.className = 'mitem' + (it.done ? ' done' : '');
    div.style.setProperty('--catc', meta.c);

    div.innerHTML =
      `<button class="mbullet" data-act="toggle"></button>` +
      `<div class="mbody">` +
        `<div class="mt">${escapeHtml(it.text)}</div>` +
        (it.detail ? `<div class="mdesc">${escapeHtml(it.detail)}</div>` : '') +
        `<div class="mmeta">` +
          `<span class="mtag">${meta.label}</span>` +
          (it.at ? `<span class="mwhen ${w.cls}">${w.text}</span>` : '') +
        `</div>` +
      `</div>` +
      `<div class="macts">` +
        `<button data-act="edit">改</button>` +
        `<button data-act="del" class="del">删</button>` +
      `</div>`;

    list.appendChild(div);

    div.querySelector('[data-act="toggle"]').addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const res = await api('api/memo/update', { method: 'POST', body: JSON.stringify({ id: it.id, done: !it.done }) });
      if (res && res.data) { memoData = res.data; renderMemo(); }
    });

    div.querySelector('[data-act="edit"]').addEventListener('click', (ev) => {
      ev.stopPropagation();
      openMemoSheet(it);
    });

    div.querySelector('[data-act="del"]').addEventListener('click', async (ev) => {
      ev.stopPropagation();
      if (!confirm('删掉这条？')) return;
      const res = await api('api/memo/remove', { method: 'POST', body: JSON.stringify({ id: it.id }) });
      if (res && res.data) { memoData = res.data; renderMemo(); }
    });

    div.querySelector('.mbody').addEventListener('click', () => openMemoSheet(it));
  }
}

function toLocalInput(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function openMemoSheet(it) {
  const isNew = !it;
  const cur = it || { text: '', detail: '', cat: 'work', at: 0 };

  openSheet(`
    <h3>${isNew ? '新事项' : '改这条'}<span class="x">×</span></h3>
    <div class="field">
      <label>内容</label>
      <input id="mEditText" type="text" maxlength="200" value="${escapeAttr(cur.text)}">
    </div>
    <div class="field">
      <label>分类</label>
      <select id="mEditCat">
        <option value="work"${cur.cat === 'work' ? ' selected' : ''}>工作</option>
        <option value="life"${cur.cat === 'life' ? ' selected' : ''}>生活</option>
        <option value="family"${cur.cat === 'family' ? ' selected' : ''}>家庭</option>
      </select>
    </div>
    <div class="field">
      <label>提醒（可留空）</label>
      <input id="mEditAt" type="datetime-local" value="${cur.at ? toLocalInput(cur.at) : ''}">
      <div style="display:flex;gap:6px;margin-top:7px;flex-wrap:wrap">
        <button class="quickbtn" data-q="1h" style="padding:5px 10px;font-size:11px;border-radius:7px;border:1px solid #D8BE8C;background:#FFF9EC;color:#8A5E20">1 小时后</button>
        <button class="quickbtn" data-q="today17" style="padding:5px 10px;font-size:11px;border-radius:7px;border:1px solid #D8BE8C;background:#FFF9EC;color:#8A5E20">今天 17:00</button>
        <button class="quickbtn" data-q="tom9" style="padding:5px 10px;font-size:11px;border-radius:7px;border:1px solid #D8BE8C;background:#FFF9EC;color:#8A5E20">明天 9:00</button>
        <button class="quickbtn" data-q="clear" style="padding:5px 10px;font-size:11px;border-radius:7px;border:1px solid #D8BE8C;background:#FFF9EC;color:#8A5E20">清除</button>
      </div>
    </div>
    <div class="field">
      <label>备注（可选）</label>
      <textarea id="mEditDetail" maxlength="500">${escapeHtml(cur.detail || '')}</textarea>
    </div>
    <div class="btnrow">
      <button class="primary" id="mSave">${isNew ? '添加' : '保存'}</button>
    </div>
  `);

  $$('#sheetBody .quickbtn').forEach(b => {
    b.addEventListener('click', () => {
      const q = b.dataset.q;
      const el = $('#mEditAt');
      if (q === 'clear') { el.value = ''; return; }
      const d = new Date();
      if (q === '1h') d.setTime(Date.now() + 3600000);
      if (q === 'today17') { d.setHours(17, 0, 0, 0); if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1); }
      if (q === 'tom9') { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); }
      el.value = toLocalInput(d.getTime());
    });
  });

  $('#mSave').addEventListener('click', async () => {
    const text = $('#mEditText').value.trim();
    if (!text) { toast('内容不能为空'); return; }
    const atv = $('#mEditAt').value;
    const at = atv ? new Date(atv).getTime() : 0;
    const body = {
      text,
      detail: $('#mEditDetail').value,
      cat: $('#mEditCat').value,
      at: at > 0 ? at : 0
    };
    let res;
    if (isNew) {
      res = await api('api/memo/add', { method: 'POST', body: JSON.stringify(body) });
    } else {
      body.id = cur.id;
      res = await api('api/memo/update', { method: 'POST', body: JSON.stringify(body) });
    }
    if (res && res.ok && res.data) {
      memoData = res.data;
      renderMemo();
      closeSheet();
      toast(isNew ? '已添加' : '已保存');
    } else {
      toast((res && res.msg) || '保存失败');
    }
  });
}

async function addMemo() {
  const el = $('#mText');
  const text = (el.value || '').trim();
  if (!text) return;
  const res = await api('api/memo/add', { method: 'POST', body: JSON.stringify({ text, cat: 'work' }) });
  if (res && res.ok && res.data) {
    memoData = res.data;
    el.value = '';
    renderMemo();
    toast('已添加');
  }
}

/* ================= 提醒（页面内） ================= */
const firedLocal = new Set();

function checkAlerts() {
  const items = (memoData.items || []);
  const now = Date.now();
  for (const it of items) {
    if (it.done || !it.at) continue;
    if (it.at <= now && !firedLocal.has(it.id)) {
      firedLocal.add(it.id);
      const late = now - it.at;
      if (late < 5 * 60000) {
        showAlert('到点：' + it.text, 12000);
      }
    }
    if (it.at > now && it.at - now <= 10 * 60000 && !firedLocal.has('w:' + it.id)) {
      firedLocal.add('w:' + it.id);
      showAlert('还有 10 分钟：' + it.text, 8000);
    }
  }
}

setInterval(checkAlerts, 15000);

/* ================= 实时连接 ================= */
function connect() {
  if (es) { try { es.close(); } catch (e) { /* ignore */ } }
  const url = 'events?k=' + encodeURIComponent(KEY);
  es = new EventSource(url);

  es.onopen = () => setConn(true);

  es.onmessage = (ev) => {
    lastMsgAt = Date.now();
    let j;
    try { j = JSON.parse(ev.data); } catch (e) { return; }
    if (j.type === 'state') {
      renderState(j.data);
      setConn(true);
    } else if (j.type === 'memo' && j.data) {
      memoData = j.data;
      renderMemo();
      checkAlerts();
    }
  };

  es.onerror = () => {
    if (Date.now() - lastMsgAt > 12000) setConn(false, '重连中');
  };
}

/* ================= 启动 ================= */
let mode = 'none';
let bootTimer = null;
let cloudTimer = null;
let visBound = false;

/* 只看门狗：仅本机直连（有 SSE 心跳）需要；云端模式是定时拉取，不能套用 */
setInterval(() => {
  if (mode !== 'local') return;
  if (lastMsgAt && Date.now() - lastMsgAt > 15000) setConn(false, '重连中');
}, 5000);

function applySnapshot(snap, src) {
  if (!snap) return;
  if (snap.state) renderState(snap.state);
  settings = snap.settings || {};
  const m = snap.memo || {};
  memoData = { items: m.items || [], prefs: m.prefs || {}, cats: m.cats || [] };
  recordsMap = snap.records || {};
  renderMemo();
  renderRecords();
  renderTotals();
  $('#offline').style.display = 'none';
  let when = '';
  const at = snap.at || 0;
  if (at) {
    const d = new Date(at);
    when = ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  setConn(true, (src === 'cloud' ? '云端' : '缓存') + when);
}

function scheduleCloud() {
  if (cloudTimer) clearInterval(cloudTimer);
  cloudTimer = setInterval(refreshCloud, 180000);
  if (!visBound) {
    visBound = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && mode === 'cloud') refreshCloud();
    });
  }
}

async function refreshCloud() {
  if (mode !== 'cloud') return;
  try {
    const snap = await Cloud.pull();
    applySnapshot(snap, 'cloud');
  } catch (e) {
    const c = Cloud.loadCache();
    let when = '';
    if (c && c.at) {
      const d = new Date(c.at);
      when = ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    setConn(true, '离线缓存' + when);
  }
}

async function boot() {
  if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }

  const cached = Cloud.loadCache();
  if (cached) applySnapshot(cached, 'cache');

  try {
    const j = await api('api/bootstrap');
    if (!j || !j.ok) throw new Error('bad');
    mode = 'direct';
    renderState(j.state);
    settings = j.settings || {};
    if (j.memo) memoData = j.memo;
    recordsMap = (j.records && j.records.records) || {};
    renderMemo();
    renderRecords();
    renderTotals();
    $('#offline').style.display = 'none';
    setConn(true);
    connect();
    checkAlerts();
    setTimeout(() => checkAlerts(), 800);
    return;
  } catch (e) {
    if (e && e.message === 'unauthorized') return;
  }

  if (Cloud.has()) {
    mode = 'cloud';
    try {
      const snap = await Cloud.pull();
      applySnapshot(snap, 'cloud');
      checkAlerts();
      setTimeout(() => checkAlerts(), 800);
      scheduleCloud();
      return;
    } catch (e) {
      const c2 = Cloud.loadCache();
      if (c2) {
        applySnapshot(c2, 'cache');
        scheduleCloud();
        return;
      }
      mode = 'none';
      setConn(false, '云端失败');
      $('#offline').style.display = 'block';
      const msg = $('#offlineMsg');
      if (msg) msg.textContent = (e && e.message) || '云端读不到数据';
      bootTimer = setTimeout(boot, 30000);
      return;
    }
  }

  mode = 'none';
  setConn(false, '未配置');
  $('#offline').style.display = 'block';
  const msg = $('#offlineMsg');
  if (msg) msg.textContent = '没连上电脑，也没设置云端同步。在电脑上点「手机」页签，扫码一次就能远程看。';
  bootTimer = setTimeout(boot, 15000);
}

/* ================= 交互绑定 ================= */
$$('#tabs button').forEach(b => {
  b.addEventListener('click', () => {
    $$('#tabs button').forEach(x => x.classList.toggle('on', x === b));
    const tab = b.dataset.tab;
    $('#tab-wage').hidden = tab !== 'wage';
    $('#tab-memo').hidden = tab !== 'memo';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

$$('#rmodes button').forEach(b => {
  b.addEventListener('click', () => {
    rmode = b.dataset.rmode;
    renderRecords();
  });
});

$$('#mFilters button').forEach(b => {
  b.addEventListener('click', () => {
    mFilter = b.dataset.mcat;
    renderMemo();
  });
});

$('#mBtn').addEventListener('click', addMemo);
$('#mText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); addMemo(); }
});

$('#btnOt').addEventListener('click', async () => {
  const res = await api('api/ot', { method: 'POST', body: JSON.stringify({ hours: 0.5 }) });
  if (res && res.ok) { toast('已补报加班 +0.5h'); if (state) renderState(state); reloadRecords(); }
  else toast((res && res.msg) || '补报失败');
});

$('#btnLeave').addEventListener('click', async () => {
  const res = await api('api/leave', { method: 'POST', body: JSON.stringify({ hours: 0.5 }) });
  if (res && res.ok) { toast('已记请假 0.5h'); if (state) renderState(state); reloadRecords(); }
  else toast((res && res.msg) || '请假失败');
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    lastMsgAt = Date.now();
    if (!es || es.readyState === 2) connect();
  }
});

/* PWA */
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
} else if ('serviceWorker' in navigator && location.hostname === 'localhost') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

Cloud.initFromUrl();
boot();
