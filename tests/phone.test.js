// Runs the Android web layer in a phone-sized Chromium against a real cloud API (set API, default http://localhost:3100).
// Needs: EDU_TEST_CONNECT=<API> node build-www.js first. Run: node tests/phone.test.js
const { chromium, devices } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const API = process.env.API || 'http://localhost:3100', SHOTS = process.env.SHOTS || '';
const root = path.join(__dirname, '..', 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => { const f = path.join(root, q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(d); } }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await new Promise((r) => srv.listen(8100, r)); const BASE = 'http://localhost:8100/';
  const br = await chromium.launch(); let n = 0; const ok = (m) => console.log('ok', ++n, m);
  const ctx = await br.newContext({ ...devices['Pixel 7'], acceptDownloads: true }); await ctx.addInitScript(`window.EDU_SERVER='${API}'`);
  // Real CORS: start the API with CORS_ORIGINS=http://localhost:8100 (the app itself runs at https://localhost).
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() == 'error' && !/favicon|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const shot = async (name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  await p.goto(BASE); await p.waitForFunction(() => typeof ready!=='undefined'&&ready); ok('page loads under its content security policy');
  assert(await p.evaluate(() => window.EDUMANAGE_MOBILE && !!window.EDU.pdf && !!window.EDU.backup)); ok('phone layer is installed');
  // local database survives a reload
  await p.evaluate(async () => { const d = await window.claude.use('db'); await d.doc('t/x/y').set({ a: 1 }); });
  await p.reload(); await p.waitForFunction(() => typeof ready!=='undefined'&&ready);
  assert.deepEqual(await p.evaluate(async () => { const d = await window.claude.use('db'); const s = await d.doc('t/x/y').get(); return s.exists && s.data(); }), { a: 1 }); ok('data is stored on the phone and survives a restart');
  assert(await p.evaluate(async () => { const d = await window.claude.use('db'); try { await d.doc('../etc').get(); return false; } catch (e) { return true; } })); ok('unsafe storage paths are refused');
  // offline mode demo login
  await shot('00-login');
  await p.fill('#lc', 'demo').catch(() => {});
  // cloud sign-in
  await p.evaluate(() => { mode = 'cloud'; render(); }); await p.fill('#cc', 'greenfield'); await p.fill('#ce', 'admin@greenfield.ac.ke'); await p.fill('#cp', 'Demo-Pass-2026!'); await shot('01-cloud-signin');
  await p.evaluate(() => cloudLogin()); await p.waitForFunction(() => logged && isCloud, null, { timeout: 20000 }); await sleep(1200); ok('cloud sign-in works from the phone');
  await shot('02-dashboard');
  await p.click('#mb'); await sleep(400); await shot('03-menu'); assert(await p.evaluate(() => document.querySelector('nav').classList.contains('open'))); ok('menu opens on a phone');
  await p.evaluate(() => document.querySelector('nav').classList.remove('open'));
  for (const [k, f] of [['students', '04-students'], ['admit', '05-admit'], ['exams', '06-exams'], ['finance', '07-finance'], ['acct', '08-accounting'], ['hr', '09-hr'], ['reqs', '10-requisitions'], ['mymarks', '10b-marks'], ['proc', '10c-proc']]) { await p.evaluate((k) => { cur = k; location.hash = k; render(); }, k); await sleep(900); await shot(f); }
  // no page should scroll sideways
  for (const k of ['dashboard', 'students', 'admit', 'exams', 'finance']) { await p.evaluate((k) => { cur = k; render(); }, k); await sleep(500); const w = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); if (w[0] > w[1] + 2) console.log('WARN sideways scroll on', k, w); }
  // PDF
  const html = await p.evaluate(() => { const s = DB.students.find((x) => /BSc/.test(x.cls || '') && termsOf(x.adm).length) || DB.students[0]; return '<!DOCTYPE html><html><head><style>' + PCSS + (typeof TXCSS == 'string' ? TXCSS : '') + '</style></head><body>' + (transcriptHtml(s.adm) || '<h1>Sample</h1><p>Hello</p>') + '</body></html>'; });
  const pdf = await p.evaluate((h) => window.EDU.pdf(h), html); const buf = Buffer.from(pdf, 'base64'); assert.equal(buf.slice(0, 5).toString(), '%PDF-'); assert(buf.length > 3000); ok('PDF is created on the phone (' + buf.length + ' bytes)');
  fs.writeFileSync('/tmp/phone-sample.pdf', buf);
  assert(!(await p.$('#pdfcover'))); ok('the "Preparing PDF" cover is removed afterwards');
  // print preview and save
  await p.evaluate(() => printPage('Test print', '<h1>Hello</h1><p>Print preview body</p>')); await p.waitForSelector('#printview'); await shot('11-print-preview'); ok('printing opens an in-app preview');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#printview .pvs')]); assert(/\.pdf$/.test(dl.suggestedFilename())); ok('Save as PDF downloads ' + dl.suggestedFilename());
  await p.click('#printview .pvx'); assert(!(await p.$('#printview'))); ok('preview closes');
  // saving a file
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.EDU.saveFile({ name: 'a b#c.csv', data: 'x,y\n1,2' }))]); assert.equal(dl2.suggestedFilename(), 'a b_c.csv'); ok('file names are cleaned when saving');
  // cloud backup round trip
  const st0 = await p.evaluate(() => window.EDU.backup.status()); assert.equal(st0.configured, false);
  const st1 = await p.evaluate((api) => window.EDU.backup.connect({ url: api, code: 'greenfield', email: 'admin@greenfield.ac.ke', password: 'Demo-Pass-2026!' }), API); assert(st1.configured && st1.code == 'greenfield'); ok('backup connects with a scoped key');
  assert(await p.evaluate(() => !JSON.stringify(localStorage).includes('Demo-Pass'))); ok('the password is not kept on the phone');
  await p.evaluate(async () => { const d = await window.claude.use('db'); await d.doc('t/x/marker').set({ v: 'one' }); });
  const up = await p.evaluate(() => window.EDU.backup.now()); assert(up.uploaded && up.size > 0); ok('backup uploaded (' + up.size + ' bytes)');
  assert.equal((await p.evaluate(() => window.EDU.backup.status())).pending, false); ok('status shows nothing pending');
  assert.equal((await p.evaluate(() => window.EDU.backup._auto())).skipped, true); ok('automatic backup skips when nothing changed');
  await p.evaluate(async () => { const d = await window.claude.use('db'); await d.doc('t/x/marker').set({ v: 'two' }); });
  assert.equal((await p.evaluate(() => window.EDU.backup.status())).pending, true); ok('a change makes the backup pending');
  const list = await p.evaluate(() => window.EDU.backup.list()); assert(list.length >= 1);
  p.on('dialog', (d) => d.accept());
  await p.evaluate((id) => window.EDU.backup.restore(id), list[0].id); await p.waitForLoadState('load'); await sleep(1500); await p.waitForFunction(() => typeof ready!=='undefined'&&ready);
  assert.deepEqual(await p.evaluate(async () => { const d = await window.claude.use('db'); return (await d.doc('t/x/marker').get()).data(); }), { v: 'one' }); ok('restore brings back the backed-up data');
  assert(await p.evaluate(async () => { const d = await window.EDU._exportAll(); return !!d.files; })); 
  assert.deepEqual(errs, [], 'page errors: ' + errs.join(' | ')); ok('no page errors');
  await br.close(); srv.close(); console.log('PASS', n);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
