/* 云端同步客户端：从 GitHub Gist 拉加密快照，本机不在线时用 */
(function () {
  'use strict';

  const GIST_FILE = 'pixelranch.bin';
  const LS_CFG = 'pr_cloud';
  const LS_SNAP = 'pr_snap';

  let cfg = null;

  function parseCfgStr(s) {
    if (!s || !/^pr1\./.test(s)) return null;
    const parts = s.split('.');
    if (parts.length < 3) return null;
    const gistId = parts[1];
    const key = parts.slice(2).join('.');
    if (!gistId || !key) return null;
    return { gistId, key };
  }

  function initFromUrl() {
    try {
      const u = new URL(location.href);
      const c = u.searchParams.get('c');
      if (c && parseCfgStr(c)) {
        localStorage.setItem(LS_CFG, c);
        u.searchParams.delete('c');
        history.replaceState(null, '', u.pathname + (u.search || '') + (u.hash || ''));
      }
    } catch (e) { /* ignore */ }
    try {
      cfg = parseCfgStr(localStorage.getItem(LS_CFG) || '');
    } catch (e) { cfg = null; }
    return !!cfg;
  }

  function decrypt(b64, keyB64) {
    const C = window.CryptoJS;
    if (!C) throw new Error('加密库没加载');
    const key = C.enc.Base64.parse(String(keyB64));
    if (key.sigBytes !== 32) throw new Error('同步码不对');
    const all = C.enc.Base64.parse(String(b64 || ''));
    if (all.sigBytes <= 48) throw new Error('云端数据损坏');
    const bodyLen = all.sigBytes - 32;
    const body = C.lib.WordArray.create(all.words.slice(0, bodyLen / 4), bodyLen);
    const tag = C.lib.WordArray.create(all.words.slice(bodyLen / 4), 32);
    const enc = C.lib.WordArray.create(key.words.slice(0, 4), 16);
    const mac = C.lib.WordArray.create(key.words.slice(4, 8), 16);
    const expect = C.HmacSHA256(body, mac);
    if (C.enc.Hex.stringify(tag) !== C.enc.Hex.stringify(expect)) {
      throw new Error('同步码和云端数据对不上');
    }
    const iv = C.lib.WordArray.create(body.words.slice(0, 4), 16);
    const ct = C.lib.WordArray.create(body.words.slice(4), bodyLen - 16);
    const pt = C.AES.decrypt({ ciphertext: ct }, enc, {
      iv,
      mode: C.mode.CBC,
      padding: C.pad.Pkcs7
    });
    const s = pt.toString(C.enc.Utf8);
    if (!s) throw new Error('解出来是空的');
    return s;
  }

  async function pull() {
    if (!cfg) throw new Error('还没设置同步码');
    const r = await fetch('https://api.github.com/gists/' + cfg.gistId, {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (r.status === 404) throw new Error('云端数据被删了');
    if (r.status === 403) throw new Error('GitHub 限流，等几分钟');
    if (!r.ok) throw new Error('云端读取失败 HTTP ' + r.status);
    const j = await r.json();
    const f = j.files && j.files[GIST_FILE];
    if (!f) throw new Error('云端没有数据文件');
    let content = f.content;
    if (f.truncated && f.raw_url) {
      const rr = await fetch(f.raw_url);
      if (!rr.ok) throw new Error('云端数据下载失败');
      content = await rr.text();
    }
    const snap = JSON.parse(decrypt(content, cfg.key));
    saveCache(snap);
    return snap;
  }

  function saveCache(snap) {
    try {
      localStorage.setItem(LS_SNAP, JSON.stringify({ at: Date.now(), snap }));
    } catch (e) { /* 存不下就算了 */ }
  }

  function loadCache() {
    try {
      const raw = localStorage.getItem(LS_SNAP);
      if (!raw) return null;
      const j = JSON.parse(raw);
      return j && j.snap ? j.snap : null;
    } catch (e) { return null; }
  }

  function cacheAt() {
    try {
      const raw = localStorage.getItem(LS_SNAP);
      if (!raw) return 0;
      const j = JSON.parse(raw);
      return j.at || 0;
    } catch (e) { return 0; }
  }

  function setCfgString(s) {
    const c = parseCfgStr(s);
    if (!c) return false;
    cfg = c;
    try { localStorage.setItem(LS_CFG, s); } catch (e) { /* ignore */ }
    return true;
  }

  function clear() {
    cfg = null;
    try {
      localStorage.removeItem(LS_CFG);
      localStorage.removeItem(LS_SNAP);
    } catch (e) { /* ignore */ }
  }

  window.Cloud = {
    initFromUrl,
    has: () => !!cfg,
    pull,
    loadCache,
    cacheAt,
    setCfgString,
    clear,
    gistId: () => (cfg ? cfg.gistId : '')
  };
})();
