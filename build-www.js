// Builds www/ for the Android app from the desktop page (../edumanage-desktop/app/index.html).
// The page is the same code as the desktop app; mobile-shim.js supplies storage, PDF, printing and backup for the phone.
const fs = require('fs'), path = require('path');
const SRC = fs.existsSync(path.join(__dirname, 'source', 'index.html')) && !process.env.EDU_FROM_DESKTOP ? path.join(__dirname, 'source') : path.join(__dirname, '..', 'edumanage-desktop', 'app'), OUT = path.join(__dirname, 'www');
const testHosts = process.env.EDU_TEST_CONNECT || ''; // e.g. "http://localhost:4000" for browser tests only
let h = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src about: data: blob:; connect-src 'self' https://portal.youthignite.co.ke ${testHosts}; object-src 'none'; base-uri 'none'">`;
const old = h.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/);
if (!old) throw new Error('CSP meta not found');
h = h.replace(old[0], csp + '<meta name="theme-color" content="#0a2c36"><script src="html2pdf.bundle.min.js"></script><script src="mobile-shim.js"></script>');
const swaps = [['saved on this computer first, so the school can work without internet', 'saved on this phone first, so the school can work without internet'], ['available in the EduManage desktop app', 'available when you use the offline mode on this phone'], ['Use this computer only','Use this phone only (offline)'],['PDF creation is available in the desktop app. Use Print and choose Save as PDF.', 'Could not create the PDF. Use the Save as PDF button in the preview.']];
for (const [a, b] of swaps) h = h.split(a).join(b);
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), h);
fs.copyFileSync(path.join(__dirname, 'src', 'mobile-shim.js'), path.join(OUT, 'mobile-shim.js'));
fs.copyFileSync(path.join(__dirname, 'node_modules', 'html2pdf.js', 'dist', 'html2pdf.bundle.min.js'), path.join(OUT, 'html2pdf.bundle.min.js'));
for (const f of ['geo.json', 'logo.png', 'logo-mark.png', 'icon.png']) fs.copyFileSync(path.join(SRC, f), path.join(OUT, f));
console.log('Built www/', Math.round(h.length / 1024) + ' KB page');
