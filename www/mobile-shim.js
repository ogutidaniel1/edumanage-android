/* EduManage for Android: gives the page the same interface the desktop app provides (window.claude, window.EDU).
   Data is kept in the phone's IndexedDB. Cloud calls use fetch (native HTTP inside the app). Printing becomes an in-app
   preview with "Save as PDF" and "Share". Cloud backup runs automatically when the phone is online. */
(function () {
  'use strict';
  var CAP = window.Capacitor || null, PL = {};
  // Native plugins are reached by name (works without a bundler).
  ['Filesystem', 'Share', 'App'].forEach(function (n) { Object.defineProperty(PL, n, { get: function () { try { return (CAP && CAP.Plugins && CAP.Plugins[n]) || (CAP && CAP.registerPlugin ? CAP.registerPlugin(n) : null); } catch (e) { return null; } } }); });
  var NATIVE = !!(CAP && CAP.isNativePlatform && CAP.isNativePlatform());
  window.EDUMANAGE_MOBILE = true;

  // ---------- local database (IndexedDB) ----------
  var OK = /^[A-Za-z0-9_\-\/]{1,200}$/, dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var q = indexedDB.open('edumanage', 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('kv'); q.result.createObjectStore('safety'); };
      q.onsuccess = function () { res(q.result); };
      q.onerror = function () { rej(q.error); };
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return idb().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(store, mode), out = fn(t.objectStore(store));
        t.oncomplete = function () { res(out && out.result !== undefined ? out.result : undefined); };
        t.onerror = t.onabort = function () { rej(t.error); };
      });
    });
  }
  var kvGet = function (p) { if (!OK.test(p) || p.indexOf('..') >= 0) throw new Error('Invalid storage path'); return tx('kv', 'readonly', function (s) { return s.get(p); }).then(function (v) { return v === undefined ? null : v; }); };
  var kvSet = function (p, v) { if (!OK.test(p) || p.indexOf('..') >= 0) throw new Error('Invalid storage path'); return tx('kv', 'readwrite', function (s) { s.put(JSON.parse(JSON.stringify(v)), p); }); };
  function exportAll() {
    return idb().then(function (d) {
      return new Promise(function (res, rej) {
        var files = {}, s = d.transaction('kv', 'readonly').objectStore('kv'), c = s.openCursor();
        c.onsuccess = function () { var x = c.result; if (x) { files[String(x.key).replace(/\//g, '__')] = x.value; x.continue(); } else res({ app: 'EduManage', format: 1, exported: new Date().toISOString(), files: files }); };
        c.onerror = function () { rej(c.error); };
      });
    });
  }
  function importAll(bundle) {
    if (!bundle || bundle.app !== 'EduManage' || typeof bundle.files !== 'object') return Promise.reject(new Error('This is not an EduManage backup file.'));
    var names = Object.keys(bundle.files);
    if (!names.every(function (n) { return /^[A-Za-z0-9_\-]{1,200}$/.test(n); })) return Promise.reject(new Error('The backup file is damaged.'));
    return exportAll().then(function (cur) {
      return tx('safety', 'readwrite', function (s) { s.put(cur, 'before-cloud-restore'); });
    }).then(function () {
      return tx('kv', 'readwrite', function (s) { s.clear(); names.forEach(function (n) { s.put(bundle.files[n], n.replace(/__/g, '/')); }); });
    }).then(function () { return names.length; });
  }
  window.claude = {
    use: function (name) {
      if (name === 'db') return Promise.resolve({ doc: function (p) { return {
        get: function () { return kvGet(p).then(function (d) { return { exists: d !== null, data: function () { return d; } }; }); },
        set: function (v) { return kvSet(p, v).then(function () { poke(); }); },
      }; } });
      if (name === 'user') return Promise.resolve({ id: function () { return Promise.resolve('local-user'); } });
      return Promise.resolve(null);
    },
  };

  // ---------- files ----------
  function b64ToBlob(b64, mime) { var bin = atob(b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: mime || 'application/octet-stream' }); }
  function safeName(n) { return String(n || 'file').split(/[\\/]/).pop().replace(/[^A-Za-z0-9._ -]/g, '_'); }
  function saveFile(o, data, b64) {
    if (typeof o === 'string') o = { name: o, data: data, base64: b64 !== false }; // tolerate saveFile(name, data)
    var name = safeName(o.name), isB64 = !!o.base64;
    var mime = /\.pdf$/i.test(name) ? 'application/pdf' : /\.csv$/i.test(name) ? 'text/csv' : /\.xlsx$/i.test(name) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream';
    if (NATIVE && PL.Filesystem && PL.Share) {
      var payload = isB64 ? String(o.data) : btoa(unescape(encodeURIComponent(String(o.data))));
      return PL.Filesystem.writeFile({ path: name, data: payload, directory: 'CACHE' }).then(function (w) {
        return PL.Share.share({ title: name, files: [w.uri], dialogTitle: 'Save or share ' + name });
      }).then(function () { return { saved: true, path: name }; }, function (e) {
        if (/cancel/i.test(String(e && e.message))) return { saved: false };
        throw e;
      });
    }
    var blob = isB64 ? b64ToBlob(String(o.data), mime) : new Blob([String(o.data)], { type: mime });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return Promise.resolve({ saved: true, path: name });
  }

  // ---------- PDF (HTML to PDF in the page) ----------
  function cover(msg) { var c = document.createElement('div'); c.id = 'pdfcover'; c.style.cssText = 'position:fixed;inset:0;background:#fff;color:#0a2c36;z-index:99999;display:flex;align-items:center;justify-content:center;font:600 16px system-ui,sans-serif'; c.textContent = msg; document.body.appendChild(c); return c; }
  function makePdf(html) {
    if (!window.html2pdf) return Promise.reject(new Error('PDF engine not loaded'));
    var doc = new DOMParser().parseFromString(String(html), 'text/html');
    doc.querySelectorAll('script,iframe,object,embed').forEach(function (n) { n.remove(); });
    var box = document.createElement('div');
    box.style.cssText = 'width:794px;box-sizing:border-box;padding:24px 28px;background:#fff;color:#000';
    box.innerHTML = Array.prototype.map.call(doc.querySelectorAll('style'), function (s) { return s.outerHTML; }).join('') + doc.body.innerHTML;
    var cv = cover('Preparing PDF...');
    document.body.appendChild(box);
    return new Promise(function (r) { setTimeout(r, 120); }).then(function () {
      return window.html2pdf().set({ margin: 0, image: { type: 'jpeg', quality: 0.95 }, html2canvas: { scale: 2, useCORS: true, windowWidth: 794 }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'] } }).from(box).outputPdf('datauristring');
    }).then(function (uri) { return String(uri).replace(/^data:application\/pdf;(?:filename=[^;]*;)?base64,/, ''); })
      .then(function (r) { box.remove(); cv.remove(); return r; }, function (e) { box.remove(); cv.remove(); throw e; });
  }

  // ---------- printing: window.open() becomes an in-app preview ----------
  var viewer = null;
  function closeViewer() { if (viewer) { viewer.remove(); viewer = null; } }
  function showViewer(html) {
    closeViewer();
    var v = document.createElement('div'); v.id = 'printview';
    v.innerHTML = '<div class="pvbar"><button class="pvx" type="button">Close</button><span>Preview</span><button class="pvs" type="button">Save as PDF</button></div><iframe sandbox="allow-same-origin" title="Preview"></iframe>';
    document.body.appendChild(v); viewer = v;
    v.querySelector('iframe').srcdoc = html;
    v.querySelector('.pvx').onclick = closeViewer;
    v.querySelector('.pvs').onclick = function () {
      var b = this; b.disabled = true;
      makePdf(html).then(function (pdf) { return saveFile({ name: 'EduManage-' + new Date().toISOString().slice(0, 10) + '.pdf', data: pdf, base64: true }); })
        .catch(function (e) { alert('Could not create the PDF: ' + (e && e.message || e)); }).then(function () { b.disabled = false; });
    };
  }
  window.open = function () {
    var buf = '', t = null;
    var go = function () { clearTimeout(t); t = setTimeout(function () { if (buf) showViewer(buf); }, 60); };
    return { document: { write: function (h) { buf += h; go(); }, writeln: function (h) { buf += h + '\n'; go(); }, close: go }, focus: function () {}, close: function () {}, print: go, closed: false };
  };
  window.print = function () { var t = document.getElementById('toast'); if (t) { t.textContent = 'Use the Print or PDF buttons on the document.'; t.style.display = 'block'; setTimeout(function () { t.style.display = ''; }, 2500); } };

  // ---------- geography and HTTP ----------
  var EDU = window.EDU = {
    http: function (r) { return fetch(r.url, { method: r.method, headers: r.headers, body: r.body }).then(function (x) { return x.text().then(function (t) { return { status: x.status, text: t }; }); }); },
    geo: function () { return fetch('geo.json').then(function (r) { return r.json(); }); },
    pdf: makePdf,
    saveFile: saveFile,
    _exportAll: exportAll, _importAll: importAll,
  };

  // ---------- automatic cloud backup ----------
  var CFG = 'edu_cloud_cfg';
  var rd = function () { try { return JSON.parse(localStorage.getItem(CFG)) || {}; } catch (e) { return {}; } };
  var wr = function (c) { localStorage.setItem(CFG, JSON.stringify(c)); };
  var hex = function (buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); };
  var sha = function (buf) { return crypto.subtle.digest('SHA-256', buf).then(hex); };
  var shaStr = function (s) { return sha(new TextEncoder().encode(s)); };
  function pipe(bytes, stream) { return new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer(); }
  var clean = function (u) { var x = new URL(String(u).trim()), local = /^(localhost|127\.0\.0\.1)$/.test(x.hostname); if (x.protocol !== 'https:' && !(x.protocol === 'http:' && local)) throw new Error('Use an https:// server address'); return x.origin; };
  function call(cfg, method, p, o) {
    o = o || {};
    return fetch(cfg.url + p, { method: method, headers: Object.assign({ 'X-API-Key': cfg.key }, o.headers || {}), body: o.body }).then(function (res) {
      if (!res.ok) return res.json().catch(function () { return {}; }).then(function (j) { var e = new Error(j.error || 'Server error ' + res.status); e.status = res.status; throw e; });
      return res;
    }, function () { var e = new Error('Cannot reach the server'); e.offline = true; throw e; });
  }
  function status() {
    var c = rd(); if (!c.url) return Promise.resolve({ configured: false });
    return exportAll().then(function (b) { return shaStr(JSON.stringify(b.files)); }).then(function (fp) {
      return { configured: true, url: c.url, code: c.code, connectedAt: c.connectedAt, lastBackupAt: c.lastBackupAt || null, lastStatus: c.lastStatus || 'never', lastError: c.lastError || null, pending: fp !== c.lastFp, protected: true };
    });
  }
  function post(base, p, body, token) {
    return fetch(base + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: JSON.stringify(body) })
      .catch(function () { throw new Error('Cannot reach the server. Check the address and your internet connection.'); })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Server error ' + r.status); return j; }); });
  }
  function connect(o) {
    var base = clean(o.url), login;
    return post(base, '/v1/auth/login', { code: String(o.code).trim(), email: String(o.email).trim(), password: o.password }).then(function (l) {
      login = l; return post(base, '/v1/api-keys', { name: 'Android backup', scopes: ['backups:write', 'backups:read'] }, l.token);
    }).then(function (k) { wr({ url: base, code: String(o.code).trim().toLowerCase(), key: k.key, connectedAt: new Date().toISOString(), lastStatus: 'never' }); return status(); });
  }
  var busy = false;
  function backupNow(opt) {
    var cfg = rd(); if (!cfg.url) return Promise.reject(new Error('Cloud backup is not set up'));
    if (busy) return Promise.resolve({ skipped: true });
    busy = true;
    var fp, gz;
    return exportAll().then(function (b) {
      return shaStr(JSON.stringify(b.files)).then(function (f) {
        fp = f;
        if (!(opt && opt.force) && fp === cfg.lastFp) return null;
        return pipe(new TextEncoder().encode(JSON.stringify(b)), new CompressionStream('gzip'));
      });
    }).then(function (g) {
      if (!g) { busy = false; return { skipped: true }; }
      gz = g;
      return sha(gz).then(function (h) {
        return call(cfg, 'PUT', '/v1/backups', { body: gz, headers: { 'Content-Type': 'application/octet-stream', 'X-Backup-Sha256': h, 'X-Backup-Label': 'EduManage Android ' + new Date().toISOString() } });
      }).then(function (res) { return res.json(); }).then(function (j) {
        busy = false; wr(Object.assign(rd(), { lastFp: fp, lastBackupAt: new Date().toISOString(), lastStatus: 'ok', lastError: null, failures: 0, nextTryAt: 0 }));
        return { uploaded: true, id: j.id, size: j.size };
      });
    }).catch(function (e) {
      busy = false; var c = rd(), f = (c.failures || 0) + 1;
      wr(Object.assign(c, { lastStatus: e.offline ? 'offline' : 'error', lastError: e.message, failures: f, nextTryAt: Date.now() + Math.min(30 * 60000, 60000 * Math.pow(2, Math.min(f - 1, 5))) }));
      throw e;
    });
  }
  function auto() {
    var c = rd(); if (!c.url || (c.nextTryAt && Date.now() < c.nextTryAt) || navigator.onLine === false) return Promise.resolve({ idle: true });
    return backupNow().catch(function (e) { return { failed: e.message }; });
  }
  function restore(id) {
    var cfg = rd();
    if (!confirm('Replace all data on this phone with this cloud backup? A copy of your current data is kept first.')) return Promise.resolve({ cancelled: true });
    return call(cfg, 'GET', '/v1/backups/' + encodeURIComponent(id)).then(function (res) {
      var want = res.headers.get('x-backup-sha256');
      return res.arrayBuffer().then(function (buf) {
        return sha(buf).then(function (h) {
          if (h !== want) throw new Error('The downloaded backup is damaged. Try again.');
          return pipe(new Uint8Array(buf), new DecompressionStream('gzip'));
        });
      });
    }).then(function (txt) { var bundle = JSON.parse(new TextDecoder().decode(txt)); return importAll(bundle).then(function (n) { return shaStr(JSON.stringify(bundle.files)).then(function (fp) { wr(Object.assign(rd(), { lastFp: fp })); setTimeout(function () { location.reload(); }, 400); return { files: n }; }); }); });
  }
  EDU.backup = {
    status: status, connect: connect, now: function () { return backupNow({ force: true }); },
    disconnect: function () { try { localStorage.removeItem(CFG); } catch (e) {} return Promise.resolve({ configured: false }); },
    list: function () { return call(rd(), 'GET', '/v1/backups').then(function (r) { return r.json(); }); },
    restore: restore, _auto: auto,
  };
  var pt = null;
  function poke() { clearTimeout(pt); pt = setTimeout(function () { auto(); }, 60000); }
  setInterval(function () { auto(); }, 5 * 60 * 1000);
  setTimeout(function () { auto(); }, 20000);
  window.addEventListener('online', function () { setTimeout(auto, 3000); });

  // ---------- phone behaviour ----------
  document.addEventListener('DOMContentLoaded', function () {
    var st = document.createElement('style');
    st.textContent = [
      'html{-webkit-text-size-adjust:100%;touch-action:manipulation}',
      'body{padding-bottom:env(safe-area-inset-bottom,0)}',
      'input,select,textarea{font-size:16px!important;max-width:100%}',
      'button{min-height:40px}',
      '.tw{overflow-x:auto;-webkit-overflow-scrolling:touch}',
      '@media(max-width:760px){main{padding:12px 12px calc(20px + env(safe-area-inset-bottom,0))}#mb{position:sticky;top:0;z-index:9;margin:0;padding:calc(8px + env(safe-area-inset-top,0)) 14px 8px}.fg{grid-template-columns:1fr!important}.bar{flex-wrap:wrap}.bar>*{flex:1 1 auto}table{font-size:13px}h2{font-size:20px}}',
      '#printview{position:fixed;inset:0;z-index:9999;background:#e9ecef;display:flex;flex-direction:column}',
      '#printview .pvbar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:calc(8px + env(safe-area-inset-top,0)) 12px 8px;background:#0a2c36;color:#fff;font:600 15px system-ui,sans-serif}',
      '#printview .pvbar button{background:#fff;color:#0a2c36;border:0;border-radius:8px;padding:8px 14px;font-weight:600}',
      '#printview .pvbar button:disabled{opacity:.6}',
      '#printview iframe{flex:1;border:0;background:#fff;width:100%}',
    ].join('\n');
    document.head.appendChild(st);
  });
  if (PL.App && PL.App.addListener) {
    PL.App.addListener('backButton', function () {
      if (viewer) { closeViewer(); return; }
      var nav = document.querySelector('nav.open'); if (nav) { nav.classList.remove('open'); return; }
      if (history.length > 1) history.back(); else if (PL.App.minimizeApp) PL.App.minimizeApp();
    });
  }
})();
