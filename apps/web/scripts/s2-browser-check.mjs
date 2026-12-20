// S2 browser verification · Dexa WFH: employee dashboard (ClockCard presets, calendar, arrival
// chart, monthly summary), the attendance dialog (location, camera, upload), success, receipt,
// privacy, failure/retry, motion, layout and the production / HTTP builds.
//
// Usage (Node with native WebSocket, e.g. the Node 24 portable runtime):
//   node scripts/s2-browser-check.mjs [baseUrl] [--production] [--http]
//     (default)     DEV + VITE_API_MODE=mock dev server, full S2 list (baseUrl http://127.0.0.1:5173)
//     --production  mock production preview (DEV false, scenario REAL), e.g. http://127.0.0.1:4173
//     --http        production preview built with VITE_API_MODE=http, e.g. http://127.0.0.1:4174
// The servers are not started here; see docs/frontend/s1-verification.md for the preview commands.
// Debug aid only: S2_ONLY=check-a,check-b runs a subset (a full run must not set it).
//
// Camera and location: Edge runs with --use-fake-device-for-media-stream (and, except for the
// camera-denied session, --use-fake-ui-for-media-stream); permissions and the geolocation
// override come from CDP. Photos are synthetic files generated into .browser-artifacts/s2/fixtures
// (an in-page canvas JPEG, a > 5 MiB file and a text file renamed .jpg), never personal photos.
// Writes .browser-artifacts/s2/<mode>-report.json plus PNG screenshots (git-ignored) and exits
// non-zero when a check fails. The accounts are the public synthetic mock accounts from
// src/api/mock/auth.ts; they are only typed into the page and are redacted from every output.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserSession, pause } from './browser-session.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))

const argv = process.argv.slice(2)
const flags = new Set(argv.filter(arg => arg.startsWith('--')))
for (const flag of flags) {
  if (!['--production', '--http'].includes(flag)) { console.error(`Opsi tidak dikenal: ${flag}`); process.exit(2) }
}
const httpMode = flags.has('--http')
const production = httpMode || flags.has('--production')
const mode = httpMode ? 'http' : production ? 'production' : 'dev'
const base = (argv.find(arg => !arg.startsWith('--')) ?? 'http://127.0.0.1:5173').replace(/\/+$/, '')
let origin
try { origin = new URL(base).origin } catch { console.error(`baseUrl tidak valid: ${base}`); process.exit(2) }
const only = process.env.S2_ONLY ? new Set(process.env.S2_ONLY.split(',').map(name => name.trim()).filter(Boolean)) : null

// ---------------------------------------------------------------------------------------------
// Fixtures (synthetic, mock adapter only)
const E = { email: 'nadia.putri@dexa.example', password: 'DemoKaryawan!2026', name: 'Nadia Putri', id: 'EMP-001', quick: 'Akun Karyawan', home: '/employee/dashboard' }
const H = { email: 'ratna.wulandari@dexa.example', password: 'DemoHRD!2026', name: 'Ratna Wulandari', quick: 'Akun HRD', home: '/admin/monitoring', title: 'Monitoring Absensi' }
const SECRETS = [E.password, H.password]
const redact = value => SECRETS.reduce((text, secret) => text.split(secret).join('[redacted]'), String(value))
const STORAGE_KEY = 'dexa.wfh.mock.v1'
const PORT = production ? 9333 : 9332
const FAKE_DEVICE = '--use-fake-device-for-media-stream'
const FAKE_UI = '--use-fake-ui-for-media-stream'
const GEO = { latitude: -7.2575, longitude: 112.7521, accuracy: 18 }
// The mock stores a coarse label only (src/api/mock/attendance.ts coarseLocationLabel): a fix that
// equals DEMO_LOCATION (-7.2575, 112.7521) is named as the DEV simulation, any other fix
// "Lokasi perangkat · akurasi ±N m". The prescribed CDP override uses exactly those coordinates,
// so a device GPS fix is stored as the simulation label too (reported as an observation).
const DEMO_COORDINATES = { latitude: -7.2575, longitude: 112.7521 }
const SIMULATED_LABEL = 'Lokasi simulasi (Surabaya)'
const GPS_LABEL = GEO.latitude === DEMO_COORDINATES.latitude && GEO.longitude === DEMO_COORDINATES.longitude
  ? SIMULATED_LABEL : `Lokasi perangkat · akurasi ±${GEO.accuracy} m`
const DEMO_TEXT = ['Akun Karyawan', 'Akun HRD', 'Mode demo']
const PRESET_DAY = '2026-12-18'
const SCENARIOS = {
  BEFORE_OPEN: { label: 'Sebelum buka', state: 'BELUM_DIBUKA', date: 'Jumat, 18 Desember 2026', time: '05.30', shot: '01-dashboard-before-open' },
  ON_TIME: { label: 'Tepat waktu', state: 'TEPAT_WAKTU', date: 'Jumat, 18 Desember 2026', time: '07.30', shot: '02-dashboard-on-time' },
  LATE: { label: 'Terlambat', state: 'TERLAMBAT', date: 'Jumat, 18 Desember 2026', time: '08.12', shot: '03-dashboard-late' },
  CLOSED: { label: 'Ditutup', state: 'DITUTUP', date: 'Jumat, 18 Desember 2026', time: '17.30', shot: '04-dashboard-closed' },
  WEEKEND: { label: 'Akhir pekan', state: 'LIBUR', date: 'Sabtu, 19 Desember 2026', time: '07.30', shot: '05-dashboard-weekend' },
  REAL: { label: 'Waktu aktual', real: true },
}
// DECISIONS 5–7 and 4: badge, button, pose and heading for every ClockCard state.
const CLOCK = {
  BELUM_DIBUKA: { badge: /^Belum dibuka · Buka 06\.00 WIB$/, button: 'Belum dibuka', disabled: true, pose: 'rest', tone: 'neutral', heading: 'Absensi hari ini' },
  TEPAT_WAKTU: { badge: /^Tepat waktu · \d{2}\.\d{2}\.\d{2}$/, button: 'Absen sekarang', disabled: false, pose: 'wave', tone: 'neutral', heading: 'Absensi hari ini' },
  TERLAMBAT: { badge: /^Terlambat \d+ menit$/, button: 'Absen sekarang', disabled: false, pose: 'working', tone: 'late', heading: 'Absensi hari ini' },
  DITUTUP: { badge: /^Ditutup · Batas waktu terlewati$/, button: 'Absensi ditutup', disabled: true, pose: 'rest', tone: 'neutral', heading: 'Absensi hari ini' },
  LIBUR: { badge: /^Libur · Hari kerja Senin–Jumat$/, button: 'Hari ini libur', disabled: true, pose: 'rest', tone: 'neutral', heading: 'Absensi hari ini' },
  SUDAH_ABSEN: { badge: /^Sudah absen · (Tepat waktu|Terlambat \d+ menit)$/, button: 'Lihat bukti', disabled: false, pose: 'success', heading: 'Waktu masuk' },
}
const WAITING_TILES = ['Lokasi Belum diperbarui', 'Foto Belum ada', 'Kirim Menunggu']
const GREETING = String.raw`/^(Selamat (pagi|siang|sore|malam)|Halo), Nadia!$/`
const FIXTURES = resolve('.browser-artifacts', 's2', 'fixtures')
const FILES = {
  valid: resolve(FIXTURES, 'synthetic-valid.jpg'),
  large: resolve(FIXTURES, 'synthetic-too-large.jpg'),
  text: resolve(FIXTURES, 'synthetic-not-an-image.jpg'),
}
const MESSAGES = {
  denied: 'Akses kamera ditolak. Izinkan kamera atau unggah foto.',
  tooLarge: 'Ukuran foto maksimal 5 MB.',
  notImage: 'Gunakan foto berformat JPG atau PNG.',
  both: 'Lengkapi lokasi dan foto terlebih dahulu.',
  photo: 'Lengkapi foto terlebih dahulu.',
  privacy: 'Foto bukti tersimpan untuk verifikasi dan hanya dapat dilihat Admin HRD.',
  retry: 'Absensi belum terkirim karena gangguan koneksi. Foto dan lokasi masih ada di formulir, silakan coba lagi.',
}

// WIB wall time of the test machine (for the REAL scenario only).
function wibNow(ms = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(ms)).map(part => [part.type, part.value]))
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}`,
    weekend: parts.weekday === 'Sat' || parts.weekday === 'Sun',
    long: new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ms)),
  }
}
// rules.ts windows (06:00 open, 08:00 cutoff inclusive, 17:00 close), without a record.
const stateAt = wib => wib.weekend ? 'LIBUR' : wib.time < '06:00:00' ? 'BELUM_DIBUKA' : wib.time <= '08:00:00' ? 'TEPAT_WAKTU' : wib.time >= '17:00:00' ? 'DITUTUP' : 'TERLAMBAT'
const longDate = date => new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`))
const lateFrom = instant => {
  const { time } = wibNow(Date.parse(instant))
  const [h, m, s] = time.split(':').map(Number)
  const delta = h * 3600 + m * 60 + s - 8 * 3600
  return delta > 0 ? Math.max(1, Math.floor(delta / 60)) : 0
}
const wibClock = instant => wibNow(Date.parse(instant)).time.replaceAll(':', '.')

// ---------------------------------------------------------------------------------------------
// Page-side helpers, prepended to every evaluation (no globals are added to the app).
const PRELUDE = String.raw`
  const $ = (selector, root = document) => root ? root.querySelector(selector) : null;
  const $$ = (selector, root = document) => root ? [...root.querySelectorAll(selector)] : [];
  const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const txt = el => norm(el?.textContent);
  // Visible text: drops .sr-only and separates element boundaries (<b>Tepat waktu</b><small>06.00</small>).
  const seen = el => { if (!el) return ''; const copy = el.cloneNode(true); copy.querySelectorAll('.sr-only').forEach(node => node.remove());
    copy.querySelectorAll('*').forEach(node => node.after(' ')); return norm(copy.textContent); };
  const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const byText = (selector, text, root = document) => $$(selector, root).filter(el => txt(el) === text);
  const visibleByText = (selector, text, root = document) => byText(selector, text, root).find(shown) ?? null;
  const desc = el => {
    if (!el) return 'null';
    if (el === document.body) return 'body';
    if (el.nodeType !== 1) return '#' + el.nodeName;
    const label = el.getAttribute('aria-label');
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (label ? ' [' + label + ']' : ' "' + txt(el).slice(0, 48) + '"');
  };
  const user = () => txt($('[data-user-name]')) || null;
  const dialogBy = title => $$('dialog[open]').find(dialog => txt(dialog.querySelector('h2')) === title) ?? null;
  const attendance = () => dialogBy('Absensi WFH');
  const success = () => dialogBy('Absensi berhasil');
  const receipt = () => dialogBy('Bukti absensi');
  const logoutDialog = () => dialogBy('Keluar dari akun?');
  const card = () => $('article.clock-card');
  const action = () => $('.clock-card__action button', card());
  const evidence = name => $$('section.evidence-card', attendance()).find(section => txt(section.querySelector('h4')) === name) ?? null;
  const confirmButton = () => $('.attendance-dialog__confirm', attendance());
  const within = (root, text, selector = 'button') => root ? visibleByText(selector, text, root) : null;
  const dayButton = date => $('.att-cal button[data-date="' + date + '"]');
  const chip = label => $$('.att-cal__chip').find(button => txt(button.querySelector('.att-cal__chip-label')) === label) ?? null;
  const coordinates = () => { const html = document.documentElement.outerHTML; return ['-7.2575', '112.7521', '-7,2575', '112,7521'].filter(needle => html.includes(needle)); };
  // Photo-like images: object URLs or raster data URIs (Vite inlines small decorative SVGs as data:image/svg+xml).
  const isPhotoSrc = src => /^blob:/i.test(src) || /^data:image\/(jpeg|jpg|png|webp|gif|bmp|avif)/i.test(src);
  const blobImages = (root = document) => $$('img, source', root).map(img => img.getAttribute('src') ?? img.getAttribute('srcset') ?? '').filter(isPhotoSrc);
`
// Records every getUserMedia / getCurrentPosition call and keeps the returned streams so the
// checks can prove that every track ended. Installed before any page script.
const MEDIA_SPY = String.raw`(() => {
  if (window.__s2media) return;
  const media = window.__s2media = { calls: 0, constraints: [], streams: [] };
  const geo = window.__s2geo = { calls: 0, options: [] };
  const devices = navigator.mediaDevices;
  if (devices && typeof devices.getUserMedia === 'function') {
    const original = devices.getUserMedia.bind(devices);
    devices.getUserMedia = constraints => {
      media.calls++;
      media.constraints.push(JSON.stringify(constraints));
      return original(constraints).then(stream => { media.streams.push(stream); return stream; });
    };
  }
  const geolocation = navigator.geolocation;
  if (geolocation && typeof geolocation.getCurrentPosition === 'function') {
    const original = geolocation.getCurrentPosition.bind(geolocation);
    geolocation.getCurrentPosition = (done, failed, options) => {
      geo.calls++;
      geo.options.push(JSON.stringify(options ?? null));
      return original(done, failed, options);
    };
  }
})()`

let b
let activeScenario = 'ON_TIME'
const results = []
const screenshots = []
const observations = []
const sessionErrors = []
const sessionRequests = []
class NotRun extends Error {}
const ensure = (condition, message) => { if (!condition) throw new Error(message) }
const json = value => JSON.stringify(value)
const short = text => (text.length > 220 ? `${text.slice(0, 217)}...` : text)

const ev = expression => b.evaluate(`(async () => { ${PRELUDE}; return (${expression}); })()`)
async function until(expression, { timeout = 10000, label = null, interval = 60 } = {}) {
  const end = performance.now() + timeout
  let last = null
  for (;;) {
    try {
      const value = await ev(expression)
      if (value) return value
      last = null
    } catch (error) {
      // Missing elements during a render are "not yet"; the last error is reported on timeout.
      last = error
    }
    if (performance.now() >= end) break
    await pause(interval)
  }
  throw new Error(`Timeout ${timeout} ms: ${label ?? short(expression)}${last ? ` (${short(String(last.message).split('\n')[0])})` : ''}`)
}
const attempt = async (promise, fallback = null) => { try { return await promise } catch { return fallback } }
const frame = () => ev('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
const animationsDone = (selector = null) => ev(`Promise.race([
  Promise.all((${selector ? `$(${json(selector)})?.getAnimations({ subtree: true }) ?? []` : 'document.getAnimations()'})
    .filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => null))),
  new Promise(resolve => setTimeout(resolve, 1500)),
]).then(() => true)`)

// Fresh document in a new history entry (see s1-browser-check.mjs). A new document also means a
// new mock client: the session is gone and the dev scenario is back to ON_TIME.
async function load(path, ready = `!!$('#login-heading, #page-heading') || !!$('main h1')`, { interval = 60 } = {}) {
  await b.navigate('about:blank')
  await until(`location.href === 'about:blank'`, { timeout: 10000, label: 'about:blank' })
  await ev('(window.__s2doc = true)')
  await b.navigate(base + path)
  await until(`window.__s2doc === undefined && document.readyState !== 'loading'`, { timeout: 15000, label: `new document for ${path}` })
  await b.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  activeScenario = production ? 'REAL' : 'ON_TIME'
  return until(ready, { timeout: 20000, interval, label: `app ready at ${path}` })
}
// Client-side navigation that keeps the memory-only session.
async function go(path) {
  await ev(`(history.pushState({ usr: null, key: 's2' + Math.random().toString(36).slice(2, 8), idx: (history.state?.idx ?? 0) + 1 }, '', ${json(path)}),
    dispatchEvent(new PopStateEvent('popstate', { state: history.state })), true)`)
}

async function locate(finder, label) {
  const box = await ev(`(() => {
    const el = ${finder};
    if (!el) return { error: 'not found' };
    if (!shown(el)) return { error: 'not visible' };
    const before = el.getBoundingClientRect();
    if (before.top < 0 || before.bottom > innerHeight || before.left < 0 || before.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const probe = () => { const rect = el.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2, hit = document.elementFromPoint(x, y);
      return { x, y, hit: !!hit && (hit === el || el.contains(hit)), cover: desc(hit), disabled: !!el.disabled }; };
    let box = probe();
    // Inside the viewport but under a sticky header/footer (sectioned dialogs): scroll it to the
    // middle of its scroll container, as a user would, and test again.
    if (!box.hit) { el.scrollIntoView({ block: 'center', inline: 'nearest' }); box = probe(); }
    return box;
  })()`)
  if (box.error) throw new Error(`${label}: ${box.error}`)
  if (!box.hit) throw new Error(`${label}: covered by ${box.cover}`)
  return box
}
async function mouse(type, x, y, clickCount = 1) {
  await b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount })
}
// Real pointer click (pointerdown, focus, click) at the element centre.
async function click(finder, label = finder) {
  const { x, y } = await locate(finder, label)
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await mouse('mousePressed', x, y)
  await mouse('mouseReleased', x, y)
}
async function hover(finder, label = finder) {
  const { x, y } = await locate(finder, label)
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  return { x, y }
}
async function parkMouse() {
  const { width } = await ev('({ width: innerWidth })')
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 2, y: 2 })
}
// Touch tap through CDP touch events (touch emulation on for the gesture only). Reports the
// pointer type the page saw, so a tap that degraded to a mouse click is visible.
async function tap(finder, label = finder) {
  const { x, y } = await locate(finder, label)
  await ev(`(() => { const log = window.__s2pointer = []; const record = event => log.push(event.type + ':' + event.pointerType);
    for (const type of ['pointerdown', 'pointerup']) addEventListener(type, record, { capture: true, once: true }); return true })()`)
  await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  try {
    await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
    await pause(40)
    await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await pause(150)
  } finally {
    await attempt(b.send('Emulation.setTouchEmulationEnabled', { enabled: false }))
  }
  return ev('(window.__s2pointer ?? []).join(" ")')
}
const KEYS = { Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35 }
const press = (key, shift = false) => b.key(key, key, KEYS[key] ?? 0, shift)
// Sequential keyboard navigation: Tab until the page expression holds; resolves to the number of
// presses. (A click on page content focuses main#main, so Tab starts at the top of the page.)
async function tabTo(predicate, label, max = 16) {
  for (let count = 1; count <= max; count++) {
    await press('Tab')
    if (await ev(predicate)) return count
  }
  throw new Error(`${label}: not reached in ${max} Tab presses (focus ${await ev('desc(document.activeElement)')})`)
}
async function shot(name, { park = true } = {}) {
  // Never capture a typed or revealed password.
  await attempt(ev(`(() => {
    const field = $('#login-password');
    if (field && (field.value || field.type !== 'password')) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  })()`))
  // Park the pointer in the top-right gutter so no hover state from the last click shows.
  if (park) await parkMouse()
  await b.screenshot(name)
  screenshots.push(`${b.output}\\${name}.png`)
}
// Whole-page capture: the helper only captures the viewport, so grow it to the page height.
async function pageShot(name, width) {
  const restore = await ev('({ height: innerHeight })')
  await ev('(scrollTo(0, 0), true)')
  // Overlay scrollbars for the capture only, so a 1 px late reflow never paints a scrollbar.
  await b.send('Emulation.setScrollbarsHidden', { hidden: true })
  let height = await ev('Math.ceil(document.documentElement.scrollHeight)')
  try {
    for (let pass = 0; pass < 3; pass++) {
      await b.viewport(width, Math.min(Math.max(height, 600), 5000))
      await frame()
      const next = await ev('Math.ceil(document.documentElement.scrollHeight)')
      if (next <= height) break
      height = next
    }
    await animationsDone()
    await shot(name)
  } finally {
    await b.send('Emulation.setScrollbarsHidden', { hidden: false })
    await b.viewport(width, restore.height)
    await frame()
  }
  return height
}
async function fill(selector, value) {
  const ready = await ev(`(() => {
    const el = $(${json(selector)});
    if (!el || el.disabled) return false;
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return document.activeElement === el && el.value === '';
  })()`)
  ensure(ready, `field ${selector} cannot be focused or cleared`)
  if (value) await b.send('Input.insertText', { text: value })
  ensure(await ev(`$(${json(selector)})?.value === ${json(value)}`), `field ${selector} did not receive the typed text`)
}

const SUBMIT = `$('.login-card form button[type="submit"]')`
const quick = label => `visibleByText('.login-card button', ${json(label)})`
const sidebar = label => `visibleByText('#app-sidebar button', ${json(label)})`
const LOGIN_READY = `location.pathname === '/login' && !!$('#login-heading') && !!$('#login-email') && !$('[data-user-name]')`
const LANDED_E = `location.pathname === '/employee/dashboard' && user() === ${json(E.name)} && ${GREETING}.test(txt($('#page-heading')))`
const LANDED_H = `location.pathname === ${json(H.home)} && user() === ${json(H.name)} && txt($('#page-heading')) === ${json(H.title)}`
const settleFocus = () => attempt(until(`document.activeElement?.id === 'page-heading'`, { timeout: 3000 }))
const widthInfo = () => ev(`({ scrollWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, innerWidth })`)
const noOverflow = info => info.scrollWidth <= info.innerWidth && info.bodyWidth <= info.innerWidth

// Dashboard ready: ClockCard, calendar, chart and summary loaded. Resolves to the card state.
const DASH_STATE = `(() => {
  const c = card();
  if (!c || c.getAttribute('aria-busy') === 'true') return null;
  const state = c.dataset.state;
  if (state === 'loading') return null;
  if (state === 'error') return 'error';
  if (!$('.att-cal [role="grid"]') || $('.att-cal__area[aria-busy="true"]')) return null;
  if (!$('.arrival-chart') || $('.arrival-chart[aria-busy="true"]') || $('.monthly-summary[aria-busy="true"]')) return null;
  return state;
})()`
async function dashboardReady(states = null, timeout = 15000) {
  const expression = states ? `(state => ${json(states)}.includes(state) ? state : null)(${DASH_STATE})` : DASH_STATE
  return until(expression, { timeout, label: `dashboard ready${states ? ` with ${states.join('/')}` : ''}` })
}
const CLOCK_READ = `(() => {
  const c = card();
  if (!c) return null;
  const badge = $('.clock-card__badge', c), button = action(), deka = $('img.clock-card__deka', c), time = $('.clock-card__time', c);
  return { state: c.dataset.state, heading: txt($('h2', c)), badge: seen(badge), hint: txt($('.sr-only', badge)), tone: badge?.dataset.tone ?? null,
    titleAttr: badge?.getAttribute('title') ?? null, live: $$('[aria-live], [role="status"], [role="timer"], [role="alert"]', c).length,
    date: txt($('.clock-card__date', c)), time: txt(time), dateTime: time?.getAttribute('datetime') ?? null,
    pose: deka?.dataset.pose ?? null, dekaSrc: deka?.getAttribute('src') ?? '', dekaDecorative: deka?.getAttribute('alt') === '' && deka?.getAttribute('aria-hidden') === 'true',
    button: txt(button), disabled: !!button?.disabled, buttonHeight: Math.round(button?.getBoundingClientRect().height ?? 0),
    tiles: $$('.clock-card__tiles > li', c).map(seen), tileStates: $$('.clock-card__tiles > li', c).map(li => li.dataset.state),
    rail: $('.clock-card__rail', c)?.getAttribute('aria-label') ?? '', now: txt($('.clock-card__now', c)),
    fraction: Number($('.clock-card__rail', c)?.style.getPropertyValue('--fraction') || NaN),
    segments: $$('.clock-card__segments li', c).map(seen), inkCards: $$('.bg-clock').length };
})()`
// Problems of a ClockCard reading against DECISIONS 4–7 (empty when it matches).
function clockProblems(s, state, scenario = null) {
  const expect = CLOCK[state]
  const problems = []
  if (!s) return ['no ClockCard']
  if (s.state !== state) problems.push(`data-state ${s.state}, expected ${state}`)
  if (!expect.badge.test(s.badge)) problems.push(`badge "${s.badge}"`)
  if (expect.tone && s.tone !== expect.tone) problems.push(`badge tone ${s.tone}, expected ${expect.tone}`)
  if (s.button !== expect.button) problems.push(`button "${s.button}", expected "${expect.button}"`)
  if (s.disabled !== expect.disabled) problems.push(`button disabled=${s.disabled}, expected ${expect.disabled}`)
  if (s.pose !== expect.pose || !s.dekaSrc.includes(`deka-${expect.pose}`)) problems.push(`Deka pose ${s.pose} (${s.dekaSrc}), expected ${expect.pose}`)
  if (!s.dekaDecorative) problems.push('Deka is not decorative (alt="" + aria-hidden)')
  if (s.heading !== expect.heading) problems.push(`heading "${s.heading}", expected "${expect.heading}"`)
  if (s.titleAttr) problems.push(`badge has a title attribute "${s.titleAttr}"`)
  if (s.live) problems.push(`${s.live} live region(s) inside the card`)
  if (s.buttonHeight < 44) problems.push(`button height ${s.buttonHeight}px < 44`)
  if (s.inkCards !== 1) problems.push(`${s.inkCards} ink cards on the page`)
  if (!/^Sekarang \d{2}\.\d{2} WIB\. Jadwal absensi: /.test(s.rail)) problems.push(`rail label "${s.rail}"`)
  if (!/^Sekarang \d{2}\.\d{2}$/.test(s.now)) problems.push(`rail marker "${s.now}"`)
  if (json(s.segments) !== json(['Tepat waktu 06.00–08.00', 'Terlambat Setelah 08.00', 'Ditutup 17.00–06.00'])) problems.push(`rail segments ${json(s.segments)}`)
  if (!(s.fraction >= 0 && s.fraction < 1)) problems.push(`rail fraction ${s.fraction} (must never be a full rail)`)
  if (state !== 'SUDAH_ABSEN' && json(s.tiles) !== json(WAITING_TILES)) problems.push(`tiles ${json(s.tiles)}`)
  if (scenario && !scenario.real) {
    if (s.date !== scenario.date) problems.push(`date "${s.date}", expected "${scenario.date}"`)
    if (state !== 'SUDAH_ABSEN' && !s.time.startsWith(scenario.time)) problems.push(`clock "${s.time}", expected ${scenario.time}.ss`)
  }
  return problems
}
const describeClock = s => `${s.state}: "${s.heading}" · badge "${s.badge}" (${s.tone}) · ${s.date} ${s.time} WIB · button "${s.button}"${s.disabled ? ' (disabled)' : ''} · Deka ${s.pose} · ${s.now}`

// Mode demo (sidebar popover at ≥ 1024 px, bottom sheet in the drawer below).
async function openDemo() {
  if (await ev('innerWidth >= 1024')) await click(sidebar('Mode demo'), 'Mode demo (sidebar)')
  else {
    await click(`$('#app-menu-trigger')`, 'menu trigger')
    await until(`!!$('dialog#app-drawer[open]')`, { label: 'drawer open' })
    await click(`visibleByText('#app-drawer button', 'Mode demo')`, 'Mode demo (drawer)')
  }
  await until(`!!$('dialog#demo-controls[open]') && /^Skenario aktif: /.test(txt($('[data-demo-scenario]'))) && /WIB$/.test(txt($('[data-demo-clock]')))`,
    { label: 'Mode demo loaded' })
}
async function closeDemo() {
  await until(`!$('dialog#demo-controls[aria-busy="true"]')`, { timeout: 15000, label: 'Mode demo idle' })
  await press('Escape')
  await until(`!$('dialog#demo-controls')`, { label: 'Mode demo closed' })
}
const DEMO_STATUS = `txt($('dialog#demo-controls [role="status"]'))`
async function selectScenario(value) {
  const { label } = SCENARIOS[value]
  if (await ev(`txt($('[data-demo-scenario]')) === ${json(`Skenario aktif: ${label}`)}`)) { activeScenario = value; return }
  await click(`$('input[name="demo-scenario"][value="${value}"]')?.closest('label')`, `scenario ${value}`)
  await until(`txt($('[data-demo-scenario]')) === ${json(`Skenario aktif: ${label}`)} && !$('dialog#demo-controls[aria-busy="true"]')
    && ${DEMO_STATUS} === ${json(`Skenario diubah ke ${label}. Data dimuat ulang.`)}`, { timeout: 15000, label: `scenario ${value} active` })
  activeScenario = value
}
async function resetActive() {
  const label = (await ev(`txt($('[data-demo-scenario]'))`)).replace('Skenario aktif: ', '')
  await click(`visibleByText('dialog#demo-controls button', 'Reset skenario aktif')`, 'Reset skenario aktif')
  await until(`!!visibleByText('dialog#demo-controls button', 'Ya, reset skenario')`, { label: 'reset confirmation' })
  await click(`visibleByText('dialog#demo-controls button', 'Ya, reset skenario')`, 'Ya, reset skenario')
  await until(`!$('dialog#demo-controls[aria-busy="true"]') && ${DEMO_STATUS} === ${json(`Data skenario ${label} dikembalikan ke awal.`)}`,
    { timeout: 15000, label: `reset of ${label}` })
}
const FAILURE_INPUT = `$$('dialog#demo-controls input[type="checkbox"]').find(input => txt(input.closest('label')).includes('Simulasikan gangguan jaringan'))`
async function setFailure(enabled) {
  const current = await ev(`${FAILURE_INPUT}?.checked ?? null`)
  ensure(current !== null, 'checkbox "Simulasikan gangguan jaringan" missing')
  if (current === enabled) return
  await click(`${FAILURE_INPUT}?.closest('label')`, 'failure toggle')
  await until(`${FAILURE_INPUT}?.checked === ${enabled} && !$('dialog#demo-controls[aria-busy="true"]')
    && ${DEMO_STATUS} === ${json(enabled ? 'Simulasi gangguan aktif.' : 'Simulasi gangguan nonaktif.')}`, { timeout: 20000, label: `failure toggle ${enabled}` })
}
// Scenario switch (and reset, so times and records are deterministic), then a ready dashboard.
async function useScenario(value, { reset = true, states = null } = {}) {
  await openDemo()
  await selectScenario(value)
  if (reset) await resetActive()
  await closeDemo()
  const expected = states ?? (SCENARIOS[value].state ? [SCENARIOS[value].state] : null)
  const state = await dashboardReady(expected)
  // Focus went back to the "Mode demo" trigger; a click on the page (its heading) moves it off,
  // as a user continuing on the dashboard would, so screenshots carry no stale focus ring.
  await click(`$('#page-heading')`, 'page heading')
  return state
}

async function loginForm(account) {
  await until(`!!$('#login-email') && !$('#login-email').disabled`, { label: 'login form ready' })
  await fill('#login-email', account.email)
  await fill('#login-password', account.password)
  await click(SUBMIT, 'Masuk')
}
async function signIn(account = E) {
  await load('/login')
  if (production) await loginForm(account)
  else await click(quick(account.quick), account.quick)
  await until(account === E ? LANDED_E : LANDED_H, { timeout: 15000, label: `landing as ${account.name}` })
  await settleFocus()
  if (account === E) await dashboardReady()
}
async function ensureEmployee() {
  const ok = await attempt(ev(`${LANDED_E} && !!card() && !$$('dialog[open]').length`), false)
  if (!ok) await signIn(E)
  else await dashboardReady()
}
async function logoutUi() {
  if (await ev('innerWidth >= 1024')) await click(sidebar('Keluar'), 'Keluar (sidebar)')
  else {
    await click(`$('#app-menu-trigger')`, 'menu trigger')
    await until(`!!$('dialog#app-drawer[open]')`, { label: 'drawer open' })
    await click(`visibleByText('#app-drawer button', 'Keluar')`, 'Keluar (drawer)')
  }
  await until(`!!logoutDialog()`, { label: 'logout dialog open' })
  await click(`within(logoutDialog(), 'Keluar')`, 'Keluar (dialog)')
  await until(`${LOGIN_READY} && !logoutDialog()`, { label: 'signed out to /login' })
}

// Attendance dialog steps.
async function openDialog() {
  await until(`txt(action()) === 'Absen sekarang' && !action().disabled`, { timeout: 10000, label: '"Absen sekarang" enabled' })
  await click('action()', 'Absen sekarang')
  await until(`!!attendance() && attendance().matches(':modal') && !!confirmButton() && !!evidence('Lokasi') && !!evidence('Foto')`, { timeout: 15000, label: 'attendance dialog open' })
  await animationsDone('dialog[open]')
}
async function useGps() {
  await click(`within(evidence('Lokasi'), 'Gunakan lokasi saat ini')`, 'Gunakan lokasi saat ini')
  await until(`evidence('Lokasi')?.dataset.state === 'ready'`, { timeout: 15000, label: 'location ready' })
}
async function useSimulatedLocation() {
  await click(`within(evidence('Lokasi'), 'Gunakan lokasi simulasi')`, 'Gunakan lokasi simulasi')
  await until(`evidence('Lokasi')?.dataset.state === 'ready'`, { timeout: 5000, label: 'simulated location ready' })
}
async function openCamera() {
  await click(`within(evidence('Foto'), 'Buka kamera')`, 'Buka kamera')
  await until(`(() => { const video = $('video', evidence('Foto')); return evidence('Foto')?.dataset.state === 'live' && !!video && video.readyState >= 2 && video.videoWidth > 0 })()`,
    { timeout: 15000, label: 'camera live with frames' })
}
const PREVIEW_READY = `(() => { const img = $('img[alt="Pratinjau foto absensi"]', evidence('Foto')); return evidence('Foto')?.dataset.state === 'preview' && !!img && img.complete && img.naturalWidth > 0 })()`
async function takePhoto() {
  await click(`within(evidence('Foto'), 'Ambil foto')`, 'Ambil foto')
  await until(PREVIEW_READY, { timeout: 15000, label: 'photo preview' })
}
// Attaches a fixture to the labelled file input (as a user picking a file would).
async function upload(file) {
  const { result } = await b.send('Runtime.evaluate', { expression: `(() => { ${PRELUDE}; return $('input[type="file"]', evidence('Foto')); })()`, returnByValue: false })
  ensure(result?.objectId && result.subtype !== 'null', 'file input of "Unggah foto" not found')
  try { await b.send('DOM.setFileInputFiles', { files: [file], objectId: result.objectId }) } finally {
    await attempt(b.send('Runtime.releaseObject', { objectId: result.objectId }))
  }
}
const DIALOG_READ = `(() => {
  const d = attendance();
  if (!d) return null;
  const location = evidence('Lokasi'), photo = evidence('Foto'), confirm = confirmButton(), reason = $('.attendance-dialog__reason', d);
  return {
    name: txt($('.attendance-identity__name', d)), sub: txt($('.attendance-identity__who p', d)), avatar: txt($('.attendance-identity__who', d)).slice(0, 2),
    date: txt($('.attendance-identity__stamp p', d)), time: txt($('.attendance-identity__time', d)),
    context: txt($('.attendance-identity__bottom > span', d)), prediction: txt($('.attendance-identity__bottom > span:last-child', d)),
    requirements: txt($('.attendance-dialog__requirements [role="status"]', d)),
    location: { state: location?.dataset.state, chip: txt($('.evidence-status', location)), title: txt($('.evidence-position b', location)),
      meta: $$('.evidence-position small', location).map(txt), error: txt($('.evidence-error', location)),
      accuracy: Math.round(($('.evidence-map__accuracy', location)?.getBoundingClientRect().width ?? 0) * 10) / 10, pin: !!$('.evidence-map__pin', location),
      buttons: $$('button', location).filter(shown).map(txt) },
    photo: { state: photo?.dataset.state, chip: txt($('.evidence-status', photo)), video: !!$('video', photo), preview: $('img[alt="Pratinjau foto absensi"]', photo)?.getAttribute('src') ?? null,
      error: txt($('.evidence-error', photo)), hint: txt($('.evidence-foot', photo)), buttons: $$('button', photo).filter(shown).map(txt),
      upload: txt($('label.evidence-btn', photo)), stage: getComputedStyle($('.evidence-stage', photo)).backgroundColor },
    confirm: { disabled: !!confirm?.disabled, busy: confirm?.getAttribute('aria-busy') === 'true', describedBy: confirm?.getAttribute('aria-describedby'), text: txt(confirm) },
    reason: txt(reason), reasonId: reason?.id ?? null, reasonVisible: shown(reason) && txt(reason) !== '',
    banner: txt($('.attendance-dialog__banner', d)), busy: d.getAttribute('aria-busy') === 'true',
    dialogBg: getComputedStyle(d).backgroundColor, width: Math.round(d.getBoundingClientRect().width),
  };
})()`
const OUTCOME = `(() => {
  if (success() && !attendance()) return 'success';
  const d = attendance();
  if (!d || d.getAttribute('aria-busy') === 'true') return null;
  const banner = $('.attendance-dialog__banner', d);
  if (banner) return within(banner, 'Coba lagi') ? 'retry' : 'banner: ' + txt(banner);
  return null;
})()`
const SUCCESS_READ = `(() => {
  const d = success();
  if (!d) return null;
  const heading = $('h3', d), summary = heading?.parentElement, lines = $$('p', summary);
  const deka = $('img.attendance-success__deka', d);
  return { heading: txt(heading), line: txt(lines[0]), badge: txt(lines[1]), deka: deka?.getAttribute('src') ?? '', decorative: deka?.getAttribute('alt') === '' && deka?.getAttribute('aria-hidden') === 'true',
    buttons: $$('.overlay-foot button', d).map(txt), focus: txt(document.activeElement), blobs: blobImages(d), width: Math.round(d.getBoundingClientRect().width) };
})()`
const RECEIPT_READ = `(() => {
  const d = receipt();
  if (!d) return null;
  return { ready: !!$('.attendance-receipt__cards', d), name: txt($('.attendance-identity__name', d)), sub: txt($('.attendance-identity__who p', d)),
    date: txt($('.attendance-identity__stamp p', d)), time: txt($('.attendance-identity__time', d)), status: txt($('.attendance-identity__bottom', d)),
    location: txt($('.attendance-receipt__value', d)), privacy: txt($('.attendance-receipt__privacy p', d)), cards: $$('.attendance-receipt__card h3', d).map(txt),
    images: $$('img', d).map(img => img.getAttribute('src') ?? ''), media: $$('video, canvas, iframe, a[href]', d).length,
    coords: coordinates(), text: norm(d.innerText) };
})()`
// Ready means the details (the skeleton reuses .attendance-receipt__cards); a missing or error
// state ends the wait with its text so the failure says what the receipt showed.
async function waitReceipt() {
  const state = await until(`(() => { const d = receipt(); if (!d) return null;
    if ($('.attendance-receipt__privacy', d) && txt($('.attendance-identity__name', d))) return 'ready';
    const message = $('.attendance-receipt__state', d); return message ? 'state: ' + txt(message) : null })()`, { timeout: 12000, label: 'receipt details' })
  ensure(state === 'ready', `receipt shows ${state}`)
  await animationsDone('dialog[open]')
  return ev(RECEIPT_READ)
}
// Receipt problems: metadata only (DECISIONS 21, RCPT-02).
function receiptProblems(r, { date, time, status, location }) {
  const problems = []
  if (!r?.ready) return ['receipt not ready']
  if (r.name !== E.name || r.sub !== 'EMP-001 · IT') problems.push(`identity "${r.name}" / "${r.sub}"`)
  if (r.date !== date) problems.push(`date "${r.date}", expected "${date}"`)
  if (time && r.time !== `${time} WIB`) problems.push(`time "${r.time}", expected "${time} WIB"`)
  if (!r.status.endsWith(status)) problems.push(`status "${r.status}", expected …${status}`)
  if (location && r.location !== location) problems.push(`location "${r.location}", expected "${location}"`)
  if (r.privacy !== MESSAGES.privacy) problems.push(`privacy card "${r.privacy}"`)
  const photos = r.images.filter(src => /^blob:/i.test(src) || /^data:image\/(jpeg|jpg|png|webp|gif|bmp|avif)/i.test(src))
  if (photos.length) problems.push(`photo-like images ${json(photos)}`)
  if (r.media) problems.push(`${r.media} video/canvas/iframe/link element(s)`)
  if (r.coords.length) problems.push(`coordinates in the DOM: ${json(r.coords)}`)
  if (/latitude|longitude|lintang|bujur/i.test(r.text)) problems.push('coordinate words in the receipt text')
  return problems
}
// Records of EMP-001 on one date in one scenario, plus anything that must never be persisted.
const RECORDS = (scenario, date = PRESET_DAY) => `(() => {
  const raw = localStorage.getItem(${json(STORAGE_KEY)});
  if (raw === null) return { count: 0, rows: [], leaks: [], length: 0, missing: true };
  const rows = (JSON.parse(raw).scenarios?.[${json(scenario)}]?.records ?? []).filter(row => row.employeeId === 'EMP-001' && row.date === ${json(date)});
  const leaks = ['data:image', 'blob:', 'base64', '-7.2575', '112.7521', 'latitude', 'longitude', 'accuracyMeters', 'capturedAt', 'idempotency', 'photo'].filter(needle => raw.includes(needle));
  return { count: rows.length, rows, leaks, length: raw.length };
})()`
const MEDIA = `(() => { const m = window.__s2media, g = window.__s2geo; if (!m) return null;
  const tracks = m.streams.flatMap(stream => stream.getTracks());
  return { calls: m.calls, constraints: m.constraints, streams: m.streams.length, tracks: tracks.length, live: tracks.filter(track => track.readyState === 'live').length,
    geoCalls: g?.calls ?? 0, geoOptions: g?.options ?? [] }; })()`
// Same module instance as the app (Vite dev serves /src/api/index.ts, possibly with ?t=…).
const API = `(async () => {
  const url = performance.getEntriesByType('resource').map(entry => entry.name)
    .find(name => { try { return new URL(name).pathname === '/src/api/index.ts' } catch { return false } }) ?? '/src/api/index.ts';
  return { url, api: await (await import(url)).getApiClient() };
})()`

// Evidence for a submit: location (GPS or the labelled DEV simulation) and photo (camera or upload).
async function prepareEvidence({ location = 'gps', photo = 'camera' } = {}) {
  if (location === 'gps') await useGps()
  else await useSimulatedLocation()
  if (photo === 'camera') { await openCamera(); await takePhoto() }
  else { await upload(FILES.valid); await until(PREVIEW_READY, { timeout: 10000, label: 'uploaded photo preview' }) }
  await until(`!!confirmButton() && !confirmButton().disabled && txt($('.attendance-dialog__requirements [role="status"]', attendance())) === '2 dari 2 terpenuhi'`,
    { timeout: 5000, label: 'confirm enabled (2 dari 2 terpenuhi)' })
}
async function waitSuccess(timeout = 15000) {
  await until(`!!success() && !attendance() && !!$('h3', success())`, { timeout, label: 'success dialog' })
  await animationsDone('dialog[open]')
  return ev(SUCCESS_READ)
}
async function closeOverlay(title, button) {
  await click(`within(dialogBy(${json(title)}), ${json(button)})`, `${button} (${title})`)
  await until(`!dialogBy(${json(title)})`, { label: `${title} closed` })
}

// MutationObserver recorder (reads mutation records, so content inserted and removed within one
// task is still seen).
async function watch(name, selector) {
  await ev(`(() => {
    const store = window.__s2watch ??= {};
    store[${json(name)}]?.observer.disconnect();
    const record = { hits: [] };
    record.process = items => { for (const item of items) for (const node of item.addedNodes) {
      if (node.nodeType !== 1) continue;
      const match = node.matches(${json(selector)}) ? node : node.querySelector(${json(selector)});
      if (match && record.hits.length < 20) record.hits.push(desc(match));
    } };
    record.observer = new MutationObserver(record.process);
    record.observer.observe(document, { subtree: true, childList: true });
    store[${json(name)}] = record;
    return true;
  })()`)
}
const watchHits = name => ev(`(() => { const record = window.__s2watch?.[${json(name)}]; if (!record) return null;
  record.process(record.observer.takeRecords()); record.observer.disconnect(); return record.hits; })()`)

async function snapshot() {
  return attempt(ev(`({
    url: location.pathname + location.search + location.hash,
    title: document.title,
    active: desc(document.activeElement),
    user: user(),
    headings: $$('h1, h2').filter(shown).map(txt).slice(0, 8),
    alerts: $$('[role="alert"], [role="status"]').map(txt).filter(Boolean).slice(0, 6),
    dialogs: $$('dialog[open]').map(dialog => (dialog.id || txt(dialog.querySelector('h2'))) + (dialog.matches(':modal') ? ' (modal)' : ' (non-modal)')),
    clock: card() ? card().dataset.state + ' · ' + seen($('.clock-card__badge', card())) + ' · ' + txt(action()) : null,
    text: norm(document.body.innerText).slice(0, 360),
  })`), { error: 'snapshot unavailable' })
}
async function recover() {
  await attempt(b.send('Emulation.setEmulatedMedia', { features: [] }))
  await attempt(b.send('Emulation.setTouchEmulationEnabled', { enabled: false }))
  await attempt(b.send('Emulation.setScrollbarsHidden', { hidden: false }))
  await attempt(press('Escape'))
  await attempt(press('Escape'))
  await attempt(b.viewport(1440, 900))
  await attempt(load('/login', '!!document.body'))
}

function printRow(entry, index) {
  const row = `${String(index).padStart(2)}  ${entry.status.padEnd(7)} ${entry.name.padEnd(40)} ${(entry.ms / 1000).toFixed(1).padStart(5)}s`
  console.log(redact(entry.status === 'PASS' ? row : `${row}  ${short(entry.detail)}`))
}
async function check(name, run) {
  if (only && !only.has(name)) return
  const started = performance.now()
  const errorCount = b.errors.length
  let entry
  try {
    entry = { name, status: 'PASS', detail: (await run()) ?? '' }
  } catch (error) {
    const detail = String(error?.message ?? error)
    if (error instanceof NotRun) entry = { name, status: 'NOT_RUN', detail }
    else {
      entry = { name, status: 'FAIL', detail, state: await snapshot() }
      const failShot = `fail-${mode}-${name}`
      if (await attempt(shot(failShot).then(() => true), false)) entry.screenshot = `${failShot}.png`
    }
  }
  entry.ms = Math.round(performance.now() - started)
  if (b.errors.length > errorCount) entry.consoleErrors = b.errors.slice(errorCount)
  results.push(entry)
  printRow(entry, results.length)
  if (entry.status !== 'PASS') await recover()
}

// ---------------------------------------------------------------------------------------------
// Synthetic fixtures: a JPEG drawn by an in-page canvas (saved via Node), the same JPEG padded
// beyond 5 MiB, and a text file renamed .jpg.
async function makeFixtures() {
  const data = await ev(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 480;
    const g = canvas.getContext('2d');
    const gradient = g.createLinearGradient(0, 0, 640, 480);
    gradient.addColorStop(0, '#1e293b'); gradient.addColorStop(1, '#94a3b8');
    g.fillStyle = gradient; g.fillRect(0, 0, 640, 480);
    g.fillStyle = '#e2e8f0'; g.beginPath(); g.arc(320, 200, 96, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#0f172a'; g.fillRect(170, 340, 300, 70);
    g.fillStyle = '#f8fafc'; g.font = 'bold 28px sans-serif'; g.textAlign = 'center'; g.fillText('FOTO SINTETIS', 320, 386);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  })()`)
  const valid = Buffer.from(data, 'base64')
  ensure(valid.length > 1000 && valid[0] === 0xff && valid[1] === 0xd8 && valid[2] === 0xff, 'the canvas did not produce a JPEG')
  mkdirSync(FIXTURES, { recursive: true })
  writeFileSync(FILES.valid, valid)
  const large = Buffer.alloc(5 * 1024 * 1024 + 512 * 1024)
  valid.copy(large)
  writeFileSync(FILES.large, large)
  writeFileSync(FILES.text, 'File teks sintetis untuk uji S2 Dexa WFH. Ini bukan gambar.\n')
  return { valid: valid.length, large: large.length }
}
function fixturesPresent() {
  try { return readFileSync(FILES.valid).length > 1000 && readFileSync(FILES.text).length > 0 && readdirSync(FIXTURES).includes('synthetic-too-large.jpg') } catch { return false }
}

async function grantMedia() {
  await b.send('Browser.grantPermissions', { origin, permissions: ['geolocation', 'videoCapture'] })
  await b.send('Emulation.setGeolocationOverride', { latitude: GEO.latitude, longitude: GEO.longitude, accuracy: GEO.accuracy })
}
async function startSession(args) {
  b = await browserSession('s2', { port: PORT, args })
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: MEDIA_SPY })
}
async function endSession() {
  if (!b) return
  sessionErrors.push(...b.errors)
  sessionRequests.push(...b.requests)
  await attempt(b.close())
}

// ---------------------------------------------------------------------------------------------
// Dev mode (DEV + mock), main session: fake camera accepted, geolocation granted.
async function devChecks() {
  await check('fixtures-synthetic', async () => {
    await b.viewport(1440, 900)
    await load('/login')
    const sizes = await makeFixtures()
    return `${FILES.valid} (${sizes.valid} B JPEG 640×480 drawn by an in-page canvas), ${FILES.large} (${sizes.large} B: that JPEG + zero padding), ${FILES.text} (text renamed .jpg)`
  })

  await check('login-dashboard-focus', async () => {
    await b.viewport(1440, 900)
    await load('/login')
    await click(quick(E.quick), E.quick)
    await until(LANDED_E, { timeout: 15000, label: 'employee dashboard via Akun Karyawan' })
    await until(`document.activeElement?.id === 'page-heading'`, { timeout: 5000, label: 'greeting heading focused after login' })
    const state = await dashboardReady()
    const s = await ev(`(() => {
      const c = card().getBoundingClientRect(), cal = $('.att-cal').getBoundingClientRect();
      return { heading: txt($('#page-heading')), focused: document.activeElement?.id === 'page-heading', title: document.title, topbar: txt($('.app-topbar p')),
        h1: $$('h1').map(txt), h2: $$('main h2').map(txt), h3: $$('main h3').map(txt), subtitle: txt($('#page-heading')?.nextElementSibling),
        sideBySide: Math.abs(c.top - cal.top) < 1 && c.right <= cal.left, equal: Math.abs(c.height - cal.height) < 1.5,
        heights: [Math.round(c.height), Math.round(cal.height)], ink: $$('.bg-clock').length, crimson: $$('.monthly-summary .bg-brand').length,
        summaryMonth: txt($('.dashboard-summary__head span')), stats: $$('.monthly-summary li').length };
    })()`)
    ensure(state === 'TEPAT_WAKTU', `dev starts on ON_TIME but the ClockCard is ${state}`)
    ensure(s.focused, 'focus is not on #page-heading')
    ensure(s.heading === 'Selamat pagi, Nadia!', `h1 "${s.heading}", expected "Selamat pagi, Nadia!" at 07.30 WIB`)
    ensure(s.title === 'Dashboard · Dexa WFH' && s.topbar === 'Dashboard', `title "${s.title}", topbar "${s.topbar}"`)
    ensure(s.h1.length === 1, `${s.h1.length} h1 elements`)
    ensure(json(s.h2) === json(['Absensi hari ini', 'Kalender kehadiran', 'Ringkasan bulanan']), `h2 ${json(s.h2)}`)
    ensure(s.h3.includes('Jam masuk 7 hari terakhir'), `h3 ${json(s.h3)}`)
    ensure(s.sideBySide && s.equal, `ClockCard | calendar not side by side with equal height at 1440 (${s.heights.join('/')})`)
    ensure(s.ink === 1 && s.crimson === 1, `${s.ink} ink card(s), ${s.crimson} crimson stat card(s)`)
    ensure(s.stats === 4 && s.summaryMonth === 'Desember 2026', `${s.stats} stat cards, month "${s.summaryMonth}"`)
    return `Akun Karyawan -> /employee/dashboard, focus on h1 "${s.heading}" ("${s.subtitle}"); title "${s.title}"; h2 ${s.h2.join(' / ')}; h3 ${s.h3.join(' / ')}; `
      + `ClockCard | calendar side by side ${s.heights.join('/')} px; 1 ink + 1 crimson card; 4 stat cards (${s.summaryMonth})`
  })

  // Six presets (DECISIONS 5–7). Each is reset first so its clock starts at the anchor.
  for (const value of ['BEFORE_OPEN', 'ON_TIME', 'LATE', 'CLOSED', 'WEEKEND']) {
    const scenario = SCENARIOS[value]
    await check(`clock-${value.toLowerCase().replace('_', '-')}`, async () => {
      await b.viewport(1440, 900)
      await ensureEmployee()
      await useScenario(value)
      let s = await ev(CLOCK_READ)
      const problems = clockProblems(s, scenario.state, scenario)
      let extra = ''
      if (value === 'ON_TIME') {
        // The countdown lives in the badge and runs to 08.00.
        const read = text => { const match = /^Tepat waktu · (\d{2})\.(\d{2})\.(\d{2})$/.exec(text); return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null }
        const first = read(s.badge)
        await pause(2100)
        const later = await ev(CLOCK_READ)
        const second = read(later.badge)
        if (first === null || second === null) problems.push(`countdown unreadable "${s.badge}" -> "${later.badge}"`)
        else if (!(second < first && first - second >= 1 && first - second <= 4 && first <= 1800)) problems.push(`countdown "${s.badge}" -> "${later.badge}" over 2.1 s`)
        if (s.hint !== 'menuju batas 08.00 WIB') problems.push(`hidden badge hint "${s.hint}"`)
        if (later.time === s.time) problems.push(`big clock did not tick (${s.time})`)
        extra = `; countdown "${s.badge}" -> "${later.badge}" after 2.1 s, big clock ${s.time} -> ${later.time}`
        s = later
      }
      if (value === 'LATE') {
        const minutes = Number(/^Terlambat (\d+) menit$/.exec(s.badge)?.[1])
        if (!(minutes >= 12)) problems.push(`late minutes ${minutes} < 12`)
      }
      if (value === 'CLOSED') {
        const today = await ev(`dayButton(${json(PRESET_DAY)})?.getAttribute('aria-label') ?? ''`)
        if (!today.includes('Absensi ditutup')) problems.push(`calendar today "${today}" (expected CLOSED_TODAY "Absensi ditutup")`)
        extra = `; calendar today "${today}"`
      }
      ensure(problems.length === 0, `${value}: ${problems.join('; ')} | ${describeClock(s)}`)
      await pageShot(scenario.shot, 1440)
      return `${describeClock(s)}${extra}`
    })
  }

  await check('clock-real', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await useScenario('REAL', { states: Object.keys(CLOCK) })
    const before = wibNow(Date.now() - 2000), after = wibNow(Date.now() + 2000)
    const s = await ev(CLOCK_READ)
    const accepted = [...new Set([stateAt(before), stateAt(after)])]
    const problems = accepted.includes(s.state) ? clockProblems(s, s.state) : [`state ${s.state}, expected ${accepted.join('/')} for WIB ${wibNow().date} ${wibNow().time}`]
    const now = wibNow()
    if (s.date !== now.long) problems.push(`date "${s.date}", WIB today "${now.long}"`)
    const [hh, mm] = s.time.split('.').map(Number)
    const [nh, nm] = now.time.split(':').map(Number)
    const drift = Math.abs(((hh * 60 + mm) - (nh * 60 + nm) + 720 + 1440) % 1440 - 720)
    if (!(drift <= 1)) problems.push(`clock ${s.time} vs WIB ${now.time}`)
    ensure(problems.length === 0, `REAL: ${problems.join('; ')} | ${describeClock(s)}`)
    await shot('extra-dashboard-real-1440')
    return `${describeClock(s)} (WIB now ${now.long} ${now.time}; rules.ts expects ${accepted.join('/')})`
  })

  await check('dialog-initial', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await useScenario('ON_TIME')
    const mediaBefore = await ev(MEDIA)
    await openDialog()
    await until(`txt($('.attendance-identity__name', attendance())) === ${json(E.name)}`, { label: 'identity loaded' })
    const s = await ev(DIALOG_READ)
    await pause(1100)
    const later = await ev(DIALOG_READ)
    const mediaAfter = await ev(MEDIA)
    const extra = await ev(`(() => { const d = attendance(); return { modal: d.matches(':modal'), size: d.className, focus: desc(document.activeElement), note: txt($('.attendance-dialog__note', d)),
      simulate: !!within(evidence('Lokasi'), 'Gunakan lokasi simulasi'), osm: /openstreetmap/i.test(d.innerHTML), stepper: !!$('ol', d) } })()`)
    const problems = []
    if (s.name !== E.name || s.sub !== 'EMP-001 · IT' || s.avatar !== 'NP') problems.push(`identity "${s.avatar}" "${s.name}" "${s.sub}"`)
    if (s.date !== 'Jumat, 18 Desember 2026') problems.push(`date "${s.date}"`)
    if (!/^07\.3\d\.\d{2} WIB$/.test(s.time) || later.time === s.time) problems.push(`running time "${s.time}" -> "${later.time}"`)
    if (s.context !== 'Mode demo') problems.push(`header context "${s.context}" (DEV + mock shows "Mode demo")`)
    if (s.prediction !== 'Akan tercatat: Hadir') problems.push(`prediction "${s.prediction}"`)
    if (s.requirements !== '0 dari 2 terpenuhi') problems.push(`requirements "${s.requirements}"`)
    if (s.location.state !== 'idle' || s.location.chip !== 'Diperlukan' || !s.location.buttons.includes('Gunakan lokasi saat ini')) problems.push(`location ${json(s.location)}`)
    if (s.photo.state !== 'idle' || s.photo.chip !== 'Diperlukan' || !s.photo.buttons.includes('Buka kamera') || s.photo.upload !== 'Unggah foto') problems.push(`photo ${json(s.photo)}`)
    if (!s.confirm.disabled || s.confirm.text !== 'Konfirmasi absensi') problems.push(`confirm ${json(s.confirm)}`)
    if (s.reason !== MESSAGES.both || !s.reasonVisible || s.confirm.describedBy !== s.reasonId) problems.push(`reason "${s.reason}" (visible ${s.reasonVisible}, describedby ${s.confirm.describedBy} vs id ${s.reasonId})`)
    if (mediaAfter.calls !== mediaBefore.calls || mediaAfter.geoCalls !== mediaBefore.geoCalls) problems.push(`camera/location requested on open (${json(mediaAfter)})`)
    if (!extra.modal || !extra.size.includes('overlay-size-lg') || s.width !== 858) problems.push(`dialog ${extra.size}, ${s.width}px wide`)
    if (!extra.simulate) problems.push('DEV + mock offers no labelled "Gunakan lokasi simulasi"')
    if (extra.osm || extra.stepper) problems.push(`OpenStreetMap link ${extra.osm} / numbered stepper ${extra.stepper}`)
    // dismissOnBackdrop is false for the evidence form (DECISIONS 16): a backdrop click keeps it.
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 40, y: 450 })
    await mouse('mousePressed', 40, 450)
    await mouse('mouseReleased', 40, 450)
    await pause(300)
    if (!(await ev('!!attendance()'))) problems.push('a backdrop click closed the attendance dialog')
    ensure(problems.length === 0, problems.join('; '))
    await shot('07-attendance-modal-initial')
    return `modal "Absensi WFH" ${s.width}px (focus ${extra.focus}): ${s.avatar} ${s.name} · ${s.sub} · ${s.date} · ${s.time} -> ${later.time} · "${s.context}" · "${s.prediction}"; `
      + `"${s.requirements}"; Lokasi/Foto "Diperlukan"; confirm disabled, reason "${s.reason}" linked by aria-describedby; no camera or location request on open; backdrop click keeps the dialog`
  })

  await check('dialog-location-ready', async () => {
    if (!(await ev('!!attendance()'))) { await ensureEmployee(); if ((await dashboardReady()) !== 'TEPAT_WAKTU') await useScenario('ON_TIME'); await openDialog() }
    const before = await ev(MEDIA)
    await useGps()
    const s = await ev(DIALOG_READ)
    const media = await ev(MEDIA)
    const problems = []
    if (media.geoCalls !== before.geoCalls + 1) problems.push(`${media.geoCalls - before.geoCalls} getCurrentPosition call(s)`)
    if (media.geoOptions.at(-1) !== json({ enableHighAccuracy: true, timeout: 9000, maximumAge: 0 })) problems.push(`options ${media.geoOptions.at(-1)}`)
    if (s.location.chip !== 'Tersedia' || s.location.title !== '-7.25750, 112.75210') problems.push(`location "${s.location.chip}" "${s.location.title}"`)
    if (s.location.meta[0] !== 'GPS perangkat · Akurasi ±18 m' || !/^Diambil \d{2}\.\d{2}\.\d{2} WIB$/.test(s.location.meta[1] ?? '')) problems.push(`meta ${json(s.location.meta)}`)
    if (!s.location.pin || !(s.location.accuracy >= 52 && s.location.accuracy <= 108)) problems.push(`map pin ${s.location.pin}, accuracy circle ${s.location.accuracy}px`)
    if (!s.location.buttons.includes('Perbarui')) problems.push(`buttons ${json(s.location.buttons)}`)
    if (s.requirements !== '1 dari 2 terpenuhi' || s.reason !== MESSAGES.photo || !s.confirm.disabled) problems.push(`"${s.requirements}", reason "${s.reason}", confirm disabled ${s.confirm.disabled}`)
    ensure(problems.length === 0, problems.join('; '))
    await shot('08-attendance-modal-location-ready')
    return `getCurrentPosition ${media.geoOptions.at(-1)} -> "${s.location.chip}" ${s.location.title} · ${s.location.meta.join(' · ')}; accuracy circle ${s.location.accuracy}px; `
      + `"${s.requirements}"; reason "${s.reason}"`
  })

  await check('dialog-camera-capture', async () => {
    if (!(await ev('!!attendance()'))) { await ensureEmployee(); if ((await dashboardReady()) !== 'TEPAT_WAKTU') await useScenario('ON_TIME'); await openDialog(); await useGps() }
    const before = await ev(MEDIA)
    await openCamera()
    const live = await ev(DIALOG_READ)
    const media = await ev(MEDIA)
    const problems = []
    if (media.calls !== before.calls + 1 || media.constraints.at(-1) !== json({ video: { facingMode: 'user' }, audio: false })) problems.push(`getUserMedia ${json(media.constraints.slice(before.calls))}`)
    if (live.photo.chip !== 'Kamera aktif' || !live.photo.video || json(live.photo.buttons) !== json(['Kembali', 'Ambil foto'])) problems.push(`live ${json(live.photo)}`)
    const dark = rgb => { const [r, g, bl] = (rgb.match(/\d+(\.\d+)?/g) ?? []).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * bl < 60 }
    if (!dark(live.photo.stage) || dark(live.dialogBg)) problems.push(`stage ${live.photo.stage}, dialog ${live.dialogBg} (only the camera viewport is dark)`)
    await shot('09-attendance-modal-camera-preview')
    await takePhoto()
    const s = await ev(DIALOG_READ)
    const after = await ev(MEDIA)
    if (after.live !== 0) problems.push(`${after.live} camera track(s) still live after the capture`)
    if (!s.photo.preview?.startsWith('blob:') || s.photo.chip !== 'Siap' || json(s.photo.buttons) !== json(['Ganti foto', 'Ambil ulang'])) problems.push(`preview ${json(s.photo)}`)
    if (s.photo.hint !== 'Kamera · Periksa foto sebelum konfirmasi.') problems.push(`hint "${s.photo.hint}"`)
    if (s.photo.video) problems.push('a <video> remains after the capture')
    if (s.requirements !== '2 dari 2 terpenuhi' || s.confirm.disabled || s.reason !== '') problems.push(`"${s.requirements}", confirm disabled ${s.confirm.disabled}, reason "${s.reason}"`)
    ensure(problems.length === 0, problems.join('; '))
    await shot('10-attendance-modal-ready-to-submit')
    return `getUserMedia ${media.constraints.at(-1)} -> "Kamera aktif" (dark stage only, Kembali/Ambil foto); Ambil foto -> blob: preview, "Siap", `
      + `${after.tracks} track(s) all ended; "${s.requirements}", confirm enabled, no reason`
  })

  await check('dialog-escape-batal-focus', async () => {
    if (!(await ev('!!attendance()'))) { await ensureEmployee(); if ((await dashboardReady()) !== 'TEPAT_WAKTU') await useScenario('ON_TIME'); await openDialog(); await prepareEvidence() }
    const url = await ev(`$('img[alt="Pratinjau foto absensi"]', evidence('Foto'))?.getAttribute('src') ?? null`)
    ensure(await ev('!attendance().getAttribute("aria-busy")'), 'dialog busy before Escape')
    await press('Escape')
    await until('!attendance()', { label: 'Escape closes the idle dialog' })
    await until(`document.activeElement === action() && txt(action()) === 'Absen sekarang'`, { timeout: 3000, label: 'focus returns to "Absen sekarang"' })
    const s = await ev(`(async () => ({ video: $$('video').length, blobs: blobImages(), coords: coordinates(),
      revoked: ${json(url)} ? await fetch(${json(url)}).then(() => false, () => true) : null, media: ${MEDIA} }))()`)
    ensure(s.video === 0 && s.blobs.length === 0 && s.coords.length === 0, `after Escape: ${json(s)}`)
    ensure(s.revoked === true, `preview URL ${url} still fetchable after close (revoked ${s.revoked})`)
    ensure(s.media.live === 0, `${s.media.live} live track(s) after close`)
    await openDialog()
    const fresh = await ev(DIALOG_READ)
    ensure(fresh.requirements === '0 dari 2 terpenuhi' && fresh.location.state === 'idle' && fresh.photo.state === 'idle', `reopened dialog kept evidence: ${json(fresh)}`)
    await click(`within($('.overlay-foot', attendance()), 'Batal')`, 'Batal')
    await until('!attendance()', { label: 'Batal closes the dialog' })
    await until(`document.activeElement === action()`, { timeout: 3000, label: 'focus returns after Batal' })
    return `Escape (idle) closes, focus back on "Absen sekarang"; no <video>, blob image or coordinates left; preview object URL revoked (fetch fails); all tracks ended; `
      + `reopened dialog starts at "0 dari 2 terpenuhi"; Batal closes and restores focus`
  })

  await check('submit-on-time-double-click', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    if (activeScenario !== 'ON_TIME' || (await dashboardReady()) !== 'TEPAT_WAKTU') await useScenario('ON_TIME')
    const before = await ev(RECORDS('ON_TIME'))
    ensure(before.count === 0, `ON_TIME already holds ${before.count} record(s) for EMP-001 before the submit`)
    await openDialog()
    await prepareEvidence({ location: 'gps', photo: 'camera' })
    // Count ApiClient submits on the app's own client instance (Vite module graph).
    const probe = await ev(`(async () => { const { url, api } = await ${API}; const me = await api.auth.me().catch(() => null);
      if (me?.id !== 'EMP-001') return { ok: false, url };
      api.attendance.__s2submit ??= api.attendance.submit; window.__s2submits = 0;
      api.attendance.submit = (...args) => { window.__s2submits++; return api.attendance.__s2submit(...args) };
      return { ok: true, url }; })()`)
    const { x, y } = await locate('confirmButton()', 'Konfirmasi absensi')
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await ev(`(() => { const log = window.__s2clicks = []; const button = confirmButton();
      for (const type of ['pointerdown', 'click']) button.addEventListener(type, event => log.push(type), true); return true })()`)
    const started = performance.now()
    const sent = [mouse('mousePressed', x, y, 1), mouse('mouseReleased', x, y, 1)]
    sent.forEach(promise => promise.catch(() => null))
    await pause(15)
    sent.push(mouse('mousePressed', x, y, 2), mouse('mouseReleased', x, y, 2))
    const spread = Math.round(performance.now() - started)
    await Promise.all(sent)
    // Escape while the submit is busy must not close the dialog (Overlay busy).
    const phase = await until(`attendance()?.getAttribute('aria-busy') === 'true' ? 'busy' : success() ? 'done' : null`, { timeout: 3000, label: 'busy or done after confirm' })
    let escapeNote = 'submit finished before Escape could be sent'
    if (phase === 'busy') {
      const busy = await ev(`({ label: txt(confirmButton()), ariaBusy: confirmButton().getAttribute('aria-busy'), reason: txt($('.attendance-dialog__reason', attendance())),
        close: $('.overlay-head button', attendance())?.disabled, cancel: within($('.overlay-foot', attendance()), 'Batal')?.disabled })`)
      await press('Escape')
      const kept = await ev('!!attendance() || !!success()')
      ensure(kept, 'Escape while busy closed the dialog')
      ensure(busy.label === 'Konfirmasi absensi' && busy.ariaBusy === 'true' && busy.close && busy.cancel, `busy state ${json(busy)}`)
      escapeNote = `while busy: label kept, aria-busy, close/Batal disabled, reason "${busy.reason}"; Escape ignored`
    }
    const s = await waitSuccess()
    const clicks = await ev('window.__s2clicks ?? []')
    await pause(1200) // longer than the 700 ms mock latency: a second submit would have committed
    const after = await ev(RECORDS('ON_TIME'))
    const calls = probe.ok ? await ev('window.__s2submits') : null
    if (probe.ok) await ev(`(async () => { const { api } = await ${API}; api.attendance.submit = api.attendance.__s2submit; delete api.attendance.__s2submit; return true })()`)
    else observations.push(`submit-on-time-double-click: could not attach the submit counter to the app client (${probe.url}); only records were counted`)
    const record = after.rows[0]
    ensure(spread <= 30 && clicks.filter(type => type === 'pointerdown').length === 2, `clicks ${json(clicks)} dispatched within ${spread} ms`)
    ensure(after.count === 1, `${after.count} record(s) for EMP-001 on ${PRESET_DAY} after the double click`)
    ensure(calls === null || calls === 1, `${calls} attendance.submit request(s) for the double click`)
    ensure(record.status === 'HADIR' && record.lateMinutes === 0, `record ${json(record)}`)
    ensure(s.heading === 'Absensimu sudah tercatat!' && s.line === `Jumat, 18 Desember 2026 · ${wibClock(record.checkedInAt)} WIB` && s.badge === 'Hadir',
      `success "${s.heading}" / "${s.line}" / "${s.badge}" (record ${record.checkedInAt})`)
    ensure(s.deka.includes('deka-success') && s.decorative, `success Deka ${s.deka}`)
    ensure(json(s.buttons) === json(['Kembali', 'Lihat bukti absensi']) && s.focus === 'Lihat bukti absensi', `footer ${json(s.buttons)}, focus "${s.focus}"`)
    await shot('11-attendance-success-on-time')
    return `2 real clicks within ${spread} ms (${clicks.join(', ')}); ${escapeNote}; ${calls ?? '?'} submit request; exactly 1 record ${record.id} `
      + `${record.status} at ${wibClock(record.checkedInAt)}; success "${s.heading}" · "${s.line}" · "${s.badge}", Deka success, focus "${s.focus}"`
  })

  await check('success-privacy', async () => {
    if (!(await ev('!!success()'))) throw new NotRun('precondition: the success dialog of submit-on-time-double-click is not open')
    const s = await ev(`(async () => {
      const values = [...Object.entries(localStorage), ...Object.entries(sessionStorage)].map(([key, value]) => key + '=' + value).join('\\n');
      const databases = indexedDB.databases ? (await indexedDB.databases()).map(db => db.name) : [];
      return { video: $$('video').length, canvas: $$('canvas').length, blobs: blobImages(), coords: coordinates(), media: ${MEDIA},
        local: Object.keys(localStorage), session: Object.keys(sessionStorage), databases, url: location.href,
        storageLeaks: ['data:image', 'blob:', 'base64', '-7.2575', '112.7521', 'latitude', 'longitude'].filter(needle => values.includes(needle)) };
    })()`)
    const stored = await ev(RECORDS('ON_TIME'))
    const problems = []
    if (s.video || s.canvas) problems.push(`${s.video} video / ${s.canvas} canvas element(s)`)
    if (s.blobs.length) problems.push(`blob/data images ${json(s.blobs)}`)
    if (s.coords.length) problems.push(`coordinates in the DOM ${json(s.coords)}`)
    if (s.media.live) problems.push(`${s.media.live} live camera track(s)`)
    if (stored.leaks.length || s.storageLeaks.length) problems.push(`storage contains ${json([...stored.leaks, ...s.storageLeaks])}`)
    if (s.databases.length) problems.push(`IndexedDB databases ${json(s.databases)}`)
    if (/latitude|longitude|-7\.25|112\.75|blob:/.test(s.url)) problems.push(`URL ${s.url}`)
    if (stored.rows[0]?.locationLabel !== GPS_LABEL) problems.push(`locationLabel ${json(stored.rows[0]?.locationLabel)}`)
    ensure(problems.length === 0, problems.join('; '))
    if (GPS_LABEL === SIMULATED_LABEL) {
      observations.push(`success-privacy: the dialog showed the device fix as "GPS perangkat · Akurasi ±18 m", but the stored and receipt label is "${stored.rows[0].locationLabel}": `
        + 'the mock (src/api/mock/attendance.ts coarseLocationLabel) names any fix equal to DEMO_LOCATION as the simulation, and the prescribed CDP override uses exactly those coordinates')
    }
    return `after success: no <video>/<canvas>, no blob:/data: image, no coordinates in the DOM or URL; ${s.media.tracks} track(s) ended; `
      + `${STORAGE_KEY} (${stored.length} chars) holds metadata only (locationLabel "${stored.rows[0].locationLabel}"); `
      + `localStorage keys ${json(s.local)}, sessionStorage ${json(s.session)}, IndexedDB ${json(s.databases)}: no photo, blob or coordinates`
  })

  await check('receipt-from-success', async () => {
    if (!(await ev('!!success()'))) throw new NotRun('precondition: the success dialog is not open')
    const record = (await ev(RECORDS('ON_TIME'))).rows[0]
    await click(`within(success(), 'Lihat bukti absensi')`, 'Lihat bukti absensi')
    const r = await waitReceipt()
    const problems = receiptProblems(r, { date: 'Jumat, 18 Desember 2026', time: wibClock(record.checkedInAt), status: 'Hadir', location: GPS_LABEL })
    if (json(r.cards) !== json(['Lokasi', 'Foto bukti'])) problems.push(`cards ${json(r.cards)}`)
    ensure(problems.length === 0, problems.join('; '))
    await shot('13-attendance-receipt')
    await closeOverlay('Bukti absensi', 'Tutup')
    const focus = await until(`document.activeElement === action() ? txt(action()) : null`, { timeout: 4000, label: 'focus back on the ClockCard action' })
    return `receipt "${r.name}" · ${r.sub} · ${r.date} · ${r.time} · "${r.status}"; Lokasi "${r.location}"; photo card "${r.privacy}"; no image, coordinates, map or link; `
      + `Tutup -> focus on the ClockCard button "${focus}"`
  })

  await check('clock-already-submitted', async () => {
    await ensureEmployee()
    const stored = await ev(RECORDS('ON_TIME'))
    if (activeScenario !== 'ON_TIME' || stored.count !== 1) throw new NotRun(`precondition: ON_TIME record missing (scenario ${activeScenario}, ${stored.count} record(s))`)
    await dashboardReady(['SUDAH_ABSEN'])
    const record = stored.rows[0]
    const s = await ev(CLOCK_READ)
    await pause(1500)
    const later = await ev(CLOCK_READ)
    const problems = clockProblems(s, 'SUDAH_ABSEN')
    if (s.badge !== 'Sudah absen · Tepat waktu' || s.tone !== 'done') problems.push(`badge "${s.badge}" (${s.tone})`)
    if (s.time !== wibClock(record.checkedInAt) || later.time !== s.time) problems.push(`frozen time ${s.time} -> ${later.time}, record ${wibClock(record.checkedInAt)}`)
    const recorded = wibClock(record.checkedInAt).slice(0, 5)
    if (json(s.tiles) !== json(['Lokasi Terkirim', 'Foto Terkirim', `Kirim Tercatat ${recorded}`]) || s.tileStates.some(state => state !== 'done')) problems.push(`tiles ${json(s.tiles)} ${json(s.tileStates)}`)
    ensure(problems.length === 0, `${problems.join('; ')} | ${describeClock(s)}`)
    await pageShot('06-dashboard-already-submitted', 1440)
    await click('action()', 'Lihat bukti')
    const r = await waitReceipt()
    ensure(r.status.endsWith('Hadir'), `receipt from ClockCard status "${r.status}"`)
    await press('Escape')
    await until('!receipt()', { label: 'Escape closes the receipt' })
    await until(`document.activeElement === action()`, { timeout: 3000, label: 'focus back on "Lihat bukti"' })
    return `${describeClock(s)}; frozen ${s.time} (rail "${later.now}" live); tiles ${s.tiles.join(' / ')}; "Lihat bukti" opens the receipt, Escape restores focus`
  })

  await check('calendar-tooltip-hover', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await parkMouse()
    const date = '2026-12-17'
    await hover(`dayButton(${json(date)})`, '17 Desember')
    const tip = await until(`(() => { const tip = $('.att-cal [role="tooltip"]'); if (!tip || !shown(tip)) return null;
      const facts = Object.fromEntries($$('dl > div', tip).map(row => [txt($('dt', row)), txt($('dd', row))]));
      return { id: tip.id, title: txt($('.att-cal__panel-title', tip)), facts, buttons: $$('button', tip).length,
        describedBy: dayButton(${json(date)}).getAttribute('aria-describedby'), label: dayButton(${json(date)}).getAttribute('aria-label') } })()`,
    { timeout: 3000, label: 'tooltip on hover' })
    await animationsDone('.att-cal')
    const problems = []
    if (tip.title !== 'Kamis, 17 Desember 2026') problems.push(`title "${tip.title}"`)
    if (tip.facts['Jam masuk'] !== '08.10 WIB' || tip.facts.Status !== 'Terlambat 10 menit' || tip.facts.Keterlambatan !== '10 menit') problems.push(`facts ${json(tip.facts)}`)
    if (tip.buttons) problems.push(`${tip.buttons} button(s) inside the tooltip`)
    if (tip.describedBy !== tip.id) problems.push(`aria-describedby ${tip.describedBy} vs tooltip ${tip.id}`)
    ensure(problems.length === 0, problems.join('; '))
    await shot('14-calendar-tooltip', { park: false })
    await parkMouse()
    await until(`!$('.att-cal [role="tooltip"]')`, { timeout: 2000, label: 'tooltip hides when the pointer leaves' })
    return `hover 17 Des -> role=tooltip "${tip.title}": Jam masuk ${tip.facts['Jam masuk']}, Status ${tip.facts.Status}, Keterlambatan ${tip.facts.Keterlambatan}; `
      + `linked by aria-describedby, no controls; hides on leave. Day label "${tip.label}"`
  })

  await check('calendar-keyboard', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await parkMouse()
    await click(`$('.att-cal h2')`, 'calendar heading (focuses main#main)')
    const presses = await tabTo(`!!document.activeElement?.closest?.('.att-cal [role="grid"]')`, 'calendar day grid')
    const start = await ev('document.activeElement.dataset.date')
    const stops = await ev(`$$('.att-cal button[data-date]').filter(button => button.tabIndex === 0).map(button => button.dataset.date)`)
    // Expected roving moves (Monday-first; December 2026 starts on a Tuesday).
    const move = (date, key) => {
      const day = Number(date.slice(8)), column = (1 + day - 1) % 7
      const target = key === 'ArrowLeft' ? day - 1 : key === 'ArrowRight' ? day + 1 : key === 'ArrowUp' ? day - 7 : key === 'ArrowDown' ? day + 7
        : key === 'Home' ? Math.max(1, day - column) : Math.min(31, day + 6 - column)
      return target >= 1 && target <= 31 ? `2026-12-${String(target).padStart(2, '0')}` : date
    }
    const TIP = `(() => { const tip = $('.att-cal [role="tooltip"]'), active = document.activeElement;
      return tip && shown(tip) && active?.getAttribute('aria-describedby') === tip.id ? { date: active.dataset.date, title: txt($('.att-cal__panel-title', tip)),
        visible: active.matches(':focus-visible'), stops: $$('.att-cal button[data-date]').filter(button => button.tabIndex === 0).length } : null })()`
    const first = await until(TIP, { timeout: 2000, label: `tooltip for the focused day ${start}` })
    const path = [`Tab -> ${start} (${first.title})`]
    ensure(first.title === longDate(start) && first.visible, `first focus ${json(first)}`)
    let current = start
    for (const key of ['ArrowLeft', 'ArrowUp', 'Home', 'End', 'ArrowDown', 'ArrowRight']) {
      const expected = move(current, key)
      await press(key)
      const s = await until(`(s => s && s.date === ${json(expected)} ? s : null)(${TIP})`, { timeout: 2000, label: `${key} from ${current} -> ${expected}` })
      ensure(s.title === longDate(expected) && s.stops === 1, `${key}: ${json(s)}`)
      path.push(`${key} -> ${expected}`)
      current = expected
    }
    await press('Escape')
    await until(`!$('.att-cal [role="tooltip"]') && document.activeElement?.dataset.date === ${json(current)}`, { timeout: 2000, label: 'Escape hides the tooltip, focus stays' })
    await press('Enter')
    const pop = await until(`(() => { const pop = $('.att-cal [role="dialog"]'); const day = dayButton(${json(current)});
      return pop && day.getAttribute('aria-expanded') === 'true' && day.getAttribute('aria-controls') === pop.id ? { title: txt($('.att-cal__panel-title', pop)),
        proof: !!within(pop, 'Lihat bukti'), close: !!$('button[aria-label="Tutup detail hari"]', pop), recorded: /jam masuk \\d/.test(day.getAttribute('aria-label')) } : null })()`,
    { timeout: 2000, label: `Enter pins the popover on ${current}` })
    ensure(pop.close && pop.proof === pop.recorded, `popover ${json(pop)} ("Lihat bukti" only for RECORDED days)`)
    await press('Escape')
    await until(`!$('.att-cal [role="dialog"]') && document.activeElement?.dataset.date === ${json(current)}`, { timeout: 2000, label: 'Escape closes the popover, focus on the day' })
    return `Tab ×${presses} from main reaches the grid; one tab stop (${stops.join(', ')}); ${path.join(', ')}; tooltip follows focus (:focus-visible, aria-describedby); Escape hides it; `
      + `Enter pins a popover on ${current} ("${pop.title}", Lihat bukti ${pop.proof ? 'shown' : 'absent'} for a ${pop.recorded ? 'RECORDED' : 'non-recorded'} day); Escape closes, focus stays on the day`
  })

  await check('calendar-touch-popover', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await parkMouse()
    const date = '2026-12-16'
    const POP = `(() => { const pop = $('.att-cal [role="dialog"]'); const day = dayButton(${json(date)});
      return pop && shown(pop) && day.getAttribute('aria-controls') === pop.id ? { title: txt($('.att-cal__panel-title', pop)),
        facts: Object.fromEntries($$('dl > div', pop).map(row => [txt($('dt', row)), txt($('dd', row))])), proof: !!within(pop, 'Lihat bukti') } : null })()`
    let pointers = await tap(`dayButton(${json(date)})`, '16 Desember (tap)')
    let pop = await attempt(until(POP, { timeout: 2000 }))
    let via = 'touch'
    if (!pop) {
      via = 'click (touch tap produced no popover)'
      await click(`dayButton(${json(date)})`, '16 Desember (click)')
      pop = await until(POP, { timeout: 2000, label: 'popover after click' })
    }
    ensure(pop.title === 'Rabu, 16 Desember 2026' && pop.facts['Jam masuk'] === '07.00 WIB' && pop.facts.Status === 'Hadir' && pop.proof, `popover ${json(pop)}`)
    await press('Escape')
    await until(`!$('.att-cal [role="dialog"]') && document.activeElement === dayButton(${json(date)})`, { timeout: 2000, label: 'Escape closes the popover and focuses the day' })
    const again = await tap(`dayButton(${json(date)})`, '16 Desember (tap again)')
    if (!(await attempt(until(POP, { timeout: 2000 })))) await click(`dayButton(${json(date)})`, '16 Desember (click again)')
    await until(POP, { timeout: 2000, label: 'popover again' })
    const proofTap = await tap(`within($('.att-cal [role="dialog"]'), 'Lihat bukti')`, 'Lihat bukti (tap)')
    if (!(await attempt(until('!!receipt()', { timeout: 2500 })))) await click(`within($('.att-cal [role="dialog"]'), 'Lihat bukti')`, 'Lihat bukti (click)')
    const r = await waitReceipt()
    const problems = receiptProblems(r, { date: 'Rabu, 16 Desember 2026', time: '07.00.00', status: 'Hadir', location: 'Lokasi tidak tersedia' })
    ensure(problems.length === 0, `receipt from the calendar: ${problems.join('; ')}`)
    await closeOverlay('Bukti absensi', 'Tutup')
    await until(`document.activeElement === dayButton(${json(date)})`, { timeout: 3000, label: 'focus back on 16 Des after the receipt' })
    pointers = [pointers, again, proofTap].join(' | ')
    if (!/pointerdown:touch/.test(pointers)) observations.push(`calendar-touch-popover: CDP touch taps reached the page as "${pointers}"`)
    return `tap (${via}; page saw ${pointers}) on 16 Des -> popover "${pop.title}" Jam masuk ${pop.facts['Jam masuk']} · ${pop.facts.Status} + "Lihat bukti"; Escape closes, focus on the day; `
      + `tap again -> "Lihat bukti" -> receipt ${r.date} ${r.time} "${r.status}" "${r.location}"; Tutup -> focus back on the day`
  })

  await check('calendar-filter', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await parkMouse()
    const READ = `(() => ({ pressed: $$('.att-cal__chip').map(button => txt(button.querySelector('.att-cal__chip-label')) + '=' + button.getAttribute('aria-pressed')),
      counts: $$('.att-cal__chip').map(seen), summary: $$('.monthly-summary li').map(seen), chart: $$('.arrival-column').map(column => column.getAttribute('aria-label') + '|' + column.style.getPropertyValue('--h')),
      days: $$('.att-cal button[data-date]').map(button => ({ date: button.dataset.date, status: (button.getAttribute('aria-label') ?? '').split(', ')[2] ?? '',
        dimmed: button.classList.contains('is-dimmed'), opacity: Number(getComputedStyle(button.querySelector('.att-cal__circle')).opacity), label: !!button.getAttribute('aria-label') })) }))()`
    const before = await ev(READ)
    await click(`chip('Terlambat')`, 'legend Terlambat')
    await until(`chip('Terlambat')?.getAttribute('aria-pressed') === 'true'`, { timeout: 2000, label: 'aria-pressed=true' })
    await pause(300) // 150 ms opacity transition
    const on = await ev(READ)
    const problems = []
    const wrong = on.days.filter(day => day.dimmed !== (day.status !== 'Terlambat'))
    if (wrong.length) problems.push(`dimming mismatch ${json(wrong.slice(0, 4))}`)
    const late = on.days.filter(day => day.status === 'Terlambat')
    if (late.length < 2 || late.some(day => day.opacity !== 1)) problems.push(`Terlambat days ${json(late)}`)
    const dim = on.days.filter(day => day.dimmed)
    if (dim.some(day => !(day.opacity < 0.5) || !day.label)) problems.push(`dimmed days not faded or without label ${json(dim.filter(day => !(day.opacity < 0.5) || !day.label).slice(0, 3))}`)
    if (json(on.pressed) !== json(['Hadir=false', 'Terlambat=true', 'Belum absen=false', 'Tidak ada catatan=false'])) problems.push(`pressed ${json(on.pressed)}`)
    if (json(on.summary) !== json(before.summary) || json(on.chart) !== json(before.chart) || json(on.counts) !== json(before.counts)) problems.push('summary, chart or legend counts changed with the filter')
    ensure(problems.length === 0, problems.join('; '))
    await shot('15-calendar-filter-active')
    await click(`chip('Terlambat')`, 'legend Terlambat (again)')
    await until(`chip('Terlambat')?.getAttribute('aria-pressed') === 'false' && !$('.att-cal .is-dimmed')`, { timeout: 2000, label: 'second press resets the filter' })
    return `legend ${before.counts.join(' · ')}; "Terlambat" -> aria-pressed=true, ${dim.length} other days dimmed to ${dim[0]?.opacity} (labels kept), `
      + `${late.map(day => day.date.slice(8)).join('/')} Des at full opacity; summary, chart and counts unchanged; pressing again resets`
  })

  await check('calendar-month-bounds', async () => {
    await ensureEmployee()
    const READ = `({ prev: $('button[aria-label="Bulan sebelumnya"]')?.disabled, next: $('button[aria-label="Bulan berikutnya"]')?.disabled,
      month: txt($('.att-cal__month')), note: txt($('.att-cal__note')), summary: txt($('.dashboard-summary__head span')), url: location.pathname + location.search })`
    const s = await ev(READ)
    ensure(s.prev === true && s.next === true, `month buttons disabled prev=${s.prev} next=${s.next} (data 5–18 Des 2026)`)
    ensure(s.month === 'Desember 2026' && s.note === 'Data tersedia mulai 5 Desember 2026', `month "${s.month}", note "${s.note}"`)
    const seen = []
    for (const query of ['?month=2026-11', '?month=bogus', '?month=2027-01']) {
      await go(`/employee/dashboard${query}`)
      await until(`location.search === ${json(query)}`, { label: `URL ${query}` })
      await pause(200)
      const t = await until(`(s => s.month === 'Desember 2026' && s.summary === 'Desember 2026' && !!$('.att-cal [role="grid"]') ? s : null)(${READ})`, { timeout: 5000, label: `${query} falls back to Desember 2026` })
      seen.push(`${query} -> ${t.month}`)
    }
    await go('/employee/dashboard')
    await until(`location.search === ''`, { label: 'back to the plain URL' })
    return `Bulan sebelumnya/berikutnya disabled in Desember 2026 (data from 5 Des); note "${s.note}"; ${seen.join(', ')}`
  })

  await check('arrival-chart-pill', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await parkMouse()
    const COLUMNS = `$$('.arrival-column').map(column => ({ label: column.getAttribute('aria-label'), active: column.hasAttribute('data-active'), empty: column.hasAttribute('data-empty'),
      pill: txt($('.arrival-pill', column)), opacity: Number(getComputedStyle($('.arrival-pill', column)).opacity), bg: getComputedStyle($('.arrival-pill', column)).backgroundColor }))`
    const columns = await ev(COLUMNS)
    ensure(columns.length === 7, `${columns.length} chart columns`)
    ensure(columns.every(column => !column.active && column.opacity === 0), 'a pill is visible by default')
    const index = columns.findIndex(column => column.label.startsWith('Kamis, 17 Desember 2026'))
    ensure(index >= 0, `no column for 17 Des: ${json(columns.map(column => column.label))}`)
    await hover(`$$('.arrival-column')[${index}]`, 'chart column 17 Des')
    await pause(300)
    const hovered = (await ev(COLUMNS))[index]
    const dark = rgb => { const [r, g, bl] = (rgb.match(/\d+(\.\d+)?/g) ?? []).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * bl < 60 }
    ensure(hovered.active && hovered.opacity === 1 && hovered.pill === '08.10' && dark(hovered.bg), `hover pill ${json(hovered)}`)
    await parkMouse()
    await until(`!$('.arrival-column[data-active]')`, { timeout: 2000, label: 'pill hides on pointer leave' })
    const table = await ev(`$$('.arrival-chart table tbody tr').map(row => $$('th, td', row).map(txt).join(' | '))`)
    ensure(table.length === 7, `table equivalent has ${table.length} rows`)
    // Keyboard: start after the chart heading, Tab onto the first column.
    await ev(`($('.dashboard-summary').scrollIntoView({ block: 'start' }), true)`)
    await click(`$('.arrival-chart h3')`, 'chart heading (focuses main#main)')
    const presses = await tabTo(`!!document.activeElement?.classList.contains('arrival-column')`, 'first chart column')
    const focused = await until(`document.activeElement?.classList.contains('arrival-column') ? { label: document.activeElement.getAttribute('aria-label'), active: document.activeElement.hasAttribute('data-active') } : null`,
      { timeout: 2000, label: 'Tab focuses the first chart column' })
    await press('Tab')
    await pause(300)
    const second = await ev(`(() => { const el = document.activeElement; return { label: el.getAttribute('aria-label'), active: el.hasAttribute('data-active'), pill: txt($('.arrival-pill', el)), opacity: Number(getComputedStyle($('.arrival-pill', el)).opacity), count: $$('.arrival-column[data-active]').length } })()`)
    ensure(focused.active && second.active && second.opacity === 1 && second.count === 1, `keyboard pills ${json({ focused, second })}`)
    await ev(`(window.scrollTo(0, document.documentElement.scrollHeight), $('.dashboard-summary').scrollIntoView({ block: 'start' }), true)`)
    await shot('16-monthly-summary-and-arrival-chart')
    await press('Escape')
    await until(`!$('.arrival-column[data-active]')`, { timeout: 2000, label: 'Escape hides the pill' })
    return `no pill by default; hover 17 Des -> dark pill "${hovered.pill}" (${hovered.bg}); leave hides it; Tab ×${presses} -> "${focused.label}" pill, Tab -> "${second.label}" pill "${second.pill}" (one at a time); `
      + `Escape hides; hidden table ${table.length} rows (e.g. "${table[0]}")`
  })

  await check('privacy-probe-api', async () => {
    await ensureEmployee()
    const s = await ev(`(async () => {
      const { url, api } = await ${API};
      const me = await api.auth.me().then(user => ({ id: user.id, role: user.role }), error => ({ error: error?.status ?? String(error) }));
      const outcome = promise => promise.then(value => ({ resolved: true, keys: Object.keys(value ?? {}).sort() }), error => ({ status: error?.status ?? null, code: error?.code ?? error?.name }));
      const photo = await outcome(api.monitoring.photo(${json(`EMP-001:${PRESET_DAY}`)}));
      const other = await outcome(api.attendance.receipt('EMP-002:2026-12-17'));
      const own = await api.attendance.receipt(${json(`EMP-001:${PRESET_DAY}`)}).then(record => ({ keys: Object.keys(record).sort(), json: JSON.stringify(record) }), error => ({ status: error?.status }));
      return { url, me, photo, other, own };
    })()`)
    ensure(s.me.id === E.id && s.me.role === 'EMPLOYEE', `the probe did not reach the app's client session (${json(s.me)} via ${s.url})`)
    ensure(s.photo.status === 403, `monitoring.photo as EMPLOYEE -> ${json(s.photo)}`)
    ensure(s.other.status === 403, `attendance.receipt of EMP-002 -> ${json(s.other)}`)
    const leaks = ['blob:', 'data:', '-7.2575', '112.7521', 'latitude', 'longitude', 'photo', 'url'].filter(needle => String(s.own.json).includes(needle))
    ensure(s.own.keys && json(s.own.keys) === json(['checkedInAt', 'date', 'employeeId', 'id', 'lateMinutes', 'locationLabel', 'status']) && !leaks.length,
      `own receipt ${json(s.own)} leaks ${json(leaks)}`)
    return `app client via ${s.url} (session ${s.me.id}/${s.me.role}): monitoring.photo -> ${s.photo.status} ${s.photo.code}; receipt of EMP-002 -> ${s.other.status} ${s.other.code}; `
      + `own receipt keys ${s.own.keys.join(',')} (no photo, URL or coordinates)`
  })

  await check('hrd-switch-persists', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    const stored = await ev(RECORDS('ON_TIME'))
    if (activeScenario !== 'ON_TIME' || stored.count !== 1) throw new NotRun(`precondition: ON_TIME record missing (scenario ${activeScenario}, ${stored.count})`)
    const before = await ev(CLOCK_READ)
    await logoutUi()
    await click(quick(H.quick), H.quick)
    await until(LANDED_H, { timeout: 15000, label: 'HRD lands on monitoring' })
    await settleFocus()
    await watch('dash', '.clock-card, .att-cal, .employee-dashboard, .arrival-chart')
    await go('/employee/dashboard')
    await until(`location.pathname === '/403' && txt($('#page-heading')) === 'Akses ditolak'`, { label: 'HRD /employee/dashboard -> /403' })
    await pause(400)
    const hits = await watchHits('dash')
    ensure(hits?.length === 0, `dashboard content rendered for HRD: ${json(hits)}`)
    await logoutUi()
    await click(quick(E.quick), E.quick)
    await until(LANDED_E, { timeout: 15000, label: 'employee lands again' })
    await settleFocus()
    await dashboardReady(['SUDAH_ABSEN'])
    const after = await ev(CLOCK_READ)
    ensure(after.time === before.time && after.badge === before.badge && after.time === wibClock(stored.rows[0].checkedInAt), `before ${describeClock(before)} | after ${describeClock(after)}`)
    return `employee SUDAH_ABSEN ${before.time} -> logout -> Akun HRD -> ${H.home}; /employee/dashboard as HRD -> /403 with no dashboard content; logout -> Akun Karyawan -> still "${after.badge}" ${after.time} (same ON_TIME scenario)`
  })

  await check('submit-late', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await useScenario('LATE')
    await openDialog()
    const prediction = await ev(`txt($('.attendance-identity__bottom > span:last-child', attendance()))`)
    await useGps()
    await upload(FILES.valid)
    await until(PREVIEW_READY, { timeout: 10000, label: 'uploaded preview' })
    const hint = await ev(`txt($('.evidence-foot', evidence('Foto')))`)
    await until(`!confirmButton().disabled`, { timeout: 3000, label: 'confirm enabled' })
    await click('confirmButton()', 'Konfirmasi absensi')
    const s = await waitSuccess()
    const stored = await ev(RECORDS('LATE'))
    const record = stored.rows[0]
    const expected = lateFrom(record?.checkedInAt ?? '')
    const problems = []
    if (!/^Akan tercatat: Terlambat 1\d menit$/.test(prediction)) problems.push(`prediction "${prediction}"`)
    if (hint !== 'Unggahan · Periksa foto sebelum konfirmasi.') problems.push(`upload hint "${hint}"`)
    if (stored.count !== 1 || record.status !== 'TERLAMBAT' || record.lateMinutes !== expected || expected < 12) problems.push(`record ${json(record)} (commit-time minutes ${expected})`)
    if (s.badge !== `Terlambat ${record?.lateMinutes} menit` || s.line !== `Jumat, 18 Desember 2026 · ${wibClock(record?.checkedInAt ?? '')} WIB`) problems.push(`success "${s.line}" / "${s.badge}"`)
    if (!s.deka.includes('deka-working') || !s.decorative) problems.push(`success Deka ${s.deka} (expected the working/reminder pose)`)
    ensure(problems.length === 0, problems.join('; '))
    await shot('12-attendance-success-late')
    await closeOverlay('Absensi berhasil', 'Kembali')
    await dashboardReady(['SUDAH_ABSEN'])
    // RULE-08: the same record minutes everywhere.
    const label = `Terlambat ${record.lateMinutes} menit`
    const views = await ev(`(() => ({ clock: seen($('.clock-card__badge', card())), day: dayButton(${json(PRESET_DAY)})?.getAttribute('aria-label') ?? '',
      chart: $$('.arrival-column').map(column => column.getAttribute('aria-label')).find(name => name?.startsWith('Jumat, 18 Desember 2026')) ?? '',
      table: $$('.arrival-chart table tbody tr').map(row => $$('th, td', row).map(txt).join(' | ')).find(row => row.startsWith('Jumat, 18 Desember 2026')) ?? '',
      tone: $('.arrival-column[data-today] .arrival-bar')?.className ?? '' }))()`)
    await parkMouse()
    await hover(`dayButton(${json(PRESET_DAY)})`, 'today in the calendar')
    const tip = await until(`(() => { const tip = $('.att-cal [role="tooltip"]'); return tip && shown(tip) ? Object.fromEntries($$('dl > div', tip).map(row => [txt($('dt', row)), txt($('dd', row))])) : null })()`,
      { timeout: 3000, label: 'tooltip of today' })
    await parkMouse()
    const mismatch = []
    if (views.clock !== `Sudah absen · ${label}`) mismatch.push(`ClockCard "${views.clock}"`)
    if (!views.day.includes(`keterlambatan ${record.lateMinutes} menit`)) mismatch.push(`calendar label "${views.day}"`)
    if (tip.Status !== label || tip.Keterlambatan !== `${record.lateMinutes} menit` || tip['Jam masuk'] !== `${wibClock(record.checkedInAt).slice(0, 5)} WIB`) mismatch.push(`calendar details ${json(tip)}`)
    if (!views.chart.endsWith(label) || !views.table.endsWith(label)) mismatch.push(`chart "${views.chart}" / table "${views.table}"`)
    if (!views.tone.includes('bg-chart-today')) mismatch.push(`today's bar "${views.tone}"`)
    ensure(mismatch.length === 0, `record ${label}: ${mismatch.join('; ')}`)
    return `LATE reset -> prediction "${prediction}"; GPS + uploaded synthetic JPEG ("${hint}"); commit ${wibClock(record.checkedInAt)} -> record TERLAMBAT ${record.lateMinutes} menit `
      + `(= commit-time minutes); success "${s.badge}" with the reminder pose; ClockCard, calendar details, chart and table all show "${label}"; today's bar crimson hatched`
  })

  await check('logout-camera-live', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await useScenario('ON_TIME')
    // A private history entry behind the dashboard, so Back after logout has something to restore.
    await go('/employee/history')
    await until(`location.pathname === '/employee/history' && txt($('#page-heading')) === 'Riwayat Absensi'`, { label: 'history page' })
    await go('/employee/dashboard')
    await until(LANDED_E, { label: 'dashboard again' })
    await dashboardReady(['TEPAT_WAKTU'])
    await openDialog()
    await openCamera()
    const live = await ev(MEDIA)
    ensure(live.live >= 1, `no live track while the camera is open (${json(live)})`)
    // The attendance dialog is modal (page inert), so the sidebar "Keluar" is activated from
    // script; the logout itself is the real dialog and button.
    const inert = await ev(`(() => { const button = ${sidebar('Keluar')}; const rect = button.getBoundingClientRect(); const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const blocked = !(hit === button || button.contains(hit)); button.click(); return blocked })()`)
    await until('!!logoutDialog()', { timeout: 5000, label: 'logout dialog over the attendance dialog' })
    await click(`within(logoutDialog(), 'Keluar')`, 'Keluar (dialog)')
    await until(`${LOGIN_READY} && !logoutDialog() && !attendance()`, { timeout: 10000, label: 'signed out to /login' })
    await pause(300)
    const s = await ev(`(() => ({ video: $$('video').length, blobs: blobImages(), coords: coordinates(), media: ${MEDIA} }))()`)
    ensure(s.video === 0 && s.blobs.length === 0 && s.coords.length === 0, `after logout: ${json(s)}`)
    ensure(s.media.live === 0, `${s.media.live} camera track(s) still live after logout`)
    await watch('private', '.app-shell, [data-user-name], #page-heading, .clock-card, .att-cal')
    const target = await ev(`(() => { const index = navigation.currentEntry.index, entry = navigation.entries()[index - 1]; return entry ? { index: index - 1, path: new URL(entry.url).pathname } : null })()`)
    await ev('(history.back(), true)')
    if (target) await until(`navigation.currentEntry.index === ${target.index}`, { label: `Back to ${target.path}` })
    await until(LOGIN_READY, { timeout: 8000, label: 'login form after Back' })
    await pause(400)
    const hits = await watchHits('private')
    ensure(hits?.length === 0, `private content after Back: ${json(hits)}`)
    return `camera live (${live.live} track) -> sidebar Keluar (behind the modal: ${inert ? 'inert to pointers, activated from script' : 'reachable'}) -> real logout dialog -> /login; `
      + `no <video>, preview or coordinates; all ${s.media.tracks} tracks ended; Back to ${target?.path ?? '(no entry)'} shows the login form, no dashboard content`
  })

  await check('failure-retry-single-record', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await useScenario('ON_TIME')
    await openDemo()
    await setFailure(true)
    await closeDemo()
    let attempts = 0, outcome = null, notes = []
    try {
      while (attempts < 25) {
        attempts++
        // A failed GET leaves the ClockCard in its error state; "Coba lagi" there refetches.
        const state = await dashboardReady(['TEPAT_WAKTU', 'error', 'SUDAH_ABSEN'], 20000)
        if (state === 'error') { await click('action()', 'ClockCard Coba lagi'); notes.push('state retry'); continue }
        if (state === 'SUDAH_ABSEN') { await openDemo(); await resetActive(); await closeDemo(); continue }
        await openDialog()
        await prepareEvidence({ location: 'simulated', photo: 'upload' })
        await click('confirmButton()', 'Konfirmasi absensi')
        outcome = await until(OUTCOME, { timeout: 15000, label: `submit attempt ${attempts} outcome` })
        if (outcome === 'retry') break
        ensure(outcome === 'success', `unexpected outcome with simulated failure: ${outcome}`)
        // Committed on the first try: start over from a reset (Mode demo is exempt from failures).
        await closeOverlay('Absensi berhasil', 'Kembali')
        await openDemo(); await resetActive(); await closeDemo()
      }
      if (outcome !== 'retry') throw new NotRun(`no simulated submit failure in ${attempts} attempts (20% each)`)
      const banner = await ev(`({ text: txt($('.attendance-dialog__banner', attendance())), open: !!attendance(), evidence: txt($('.attendance-dialog__requirements [role="status"]', attendance())),
        records: ${RECORDS('ON_TIME')}.count })`)
      ensure(banner.open && banner.text.startsWith(MESSAGES.retry) && banner.evidence === '2 dari 2 terpenuhi' && banner.records === 0, `after the failure ${json(banner)}`)
      let retries = 0
      while (retries < 30) {
        retries++
        await click(`within($('.attendance-dialog__banner', attendance()), 'Coba lagi')`, 'Coba lagi')
        outcome = await until(`(() => { const d = attendance(); if (d?.getAttribute('aria-busy') === 'true') return null; return ${OUTCOME} })()`, { timeout: 15000, label: `retry ${retries} outcome` })
        if (outcome === 'success') break
        ensure(outcome === 'retry', `unexpected retry outcome: ${outcome}`)
      }
      ensure(outcome === 'success', `"Coba lagi" did not succeed in ${retries} tries`)
      await waitSuccess()
      await pause(1200)
      const stored = await ev(RECORDS('ON_TIME'))
      ensure(stored.count === 1, `${stored.count} record(s) after failure + retry`)
      await closeOverlay('Absensi berhasil', 'Kembali')
      return `failure on; ${attempts} attempt(s) until a simulated failure (${notes.length ? notes.join(', ') + '; ' : ''}banner "${banner.text.slice(0, 60)}…" + "Coba lagi", evidence kept, 0 records); `
        + `${retries} retry click(s) -> success; exactly 1 record (${stored.rows[0].status} ${wibClock(stored.rows[0].checkedInAt)})`
    } finally {
      await attempt((async () => {
        if (await ev('!!$$("dialog[open]").length')) { await press('Escape'); await pause(300) }
        await openDemo(); await setFailure(false); await closeDemo()
      })())
    }
  })

  await check('reduced-motion', async () => {
    await b.viewport(1440, 900)
    await ensureEmployee()
    await useScenario('ON_TIME')
    const RUNNING = selector => `(${selector})?.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running' && Number(animation.effect?.getTiming().duration) > 0)
      .map(animation => (animation.animationName ?? animation.transitionProperty ?? 'animation') + '@' + (animation.effect?.target?.className?.baseVal ?? animation.effect?.target?.className ?? '')) ?? []`
    const baseline = await ev(RUNNING('card()'))
    let clock, calendar, dialog, events, reduce
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    try {
      await frame()
      reduce = await ev(`matchMedia('(prefers-reduced-motion: reduce)').matches`)
      await ev(`(() => { const log = window.__s2motion = []; for (const type of ['animationstart', 'transitionrun']) document.addEventListener(type, event => log.push(type + ':' + (event.animationName ?? event.propertyName) + '@' + String(event.target?.className?.baseVal ?? event.target?.className ?? '').slice(0, 40)), true); return true })()`)
      clock = await ev(RUNNING('card()'))
      await parkMouse()
      await hover(`dayButton('2026-12-17')`, '17 Desember')
      await until(`!!$('.att-cal [role="tooltip"]')`, { timeout: 2000, label: 'tooltip under reduced motion' })
      calendar = await ev(RUNNING(`$('.att-cal')`))
      await parkMouse()
      await openDialog()
      dialog = await ev(RUNNING('attendance()'))
      events = await ev('window.__s2motion')
      await press('Escape')
      await until('!attendance()', { label: 'dialog closed' })
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [] })
    }
    ensure(reduce, 'prefers-reduced-motion emulation not applied')
    ensure(baseline.length > 0, `sanity: no running ClockCard animation with default motion (${json(baseline)})`)
    ensure(clock.length === 0 && calendar.length === 0 && dialog.length === 0, `running animations under reduce: ClockCard ${json(clock)}, calendar ${json(calendar)}, dialog ${json(dialog)}`)
    ensure(events.length === 0, `animation/transition events under reduce: ${json(events.slice(0, 6))}`)
    return `default motion: ${baseline.length} running ClockCard animation(s) (${baseline.join(', ')}); reduce: none on the ClockCard, calendar (tooltip open) and dialog (opened), `
      + `no animationstart/transitionrun events`
  })

  await check('overflow', async () => {
    await ensureEmployee()
    if ((await dashboardReady()) !== 'TEPAT_WAKTU') await useScenario('ON_TIME')
    const seen = []
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]]) {
      await b.viewport(width, height)
      await frame()
      const page = await widthInfo()
      ensure(noOverflow(page), `dashboard ${width}: ${json(page)}`)
      await openDialog()
      const d = await ev(`(() => { const d = attendance(), rect = d.getBoundingClientRect(); return { left: Math.round(rect.left), right: Math.round(rect.right), scroll: d.scrollWidth, client: d.clientWidth,
        page: document.documentElement.scrollWidth, innerWidth, cards: $$('.evidence-card', d).map(section => Math.round(section.getBoundingClientRect().left)) } })()`)
      ensure(d.left >= 0 && d.right <= d.innerWidth && d.scroll <= d.client + 1 && d.page <= d.innerWidth, `dialog ${width}: ${json(d)}`)
      const stacked = new Set(d.cards).size === 1
      ensure(width >= 640 ? !stacked : stacked, `Lokasi/Foto cards ${stacked ? 'stacked' : 'side by side'} at ${width}`)
      await press('Escape')
      await until('!attendance()', { label: 'dialog closed' })
      seen.push(`${width}: page ${page.scrollWidth}/${page.innerWidth}, dialog ${d.left}–${d.right} (${stacked ? 'stacked' : 'two columns'})`)
    }
    await b.viewport(1440, 900)
    return seen.join('; ')
  })

  await check('short-viewport-dialog', async () => {
    await ensureEmployee()
    if ((await dashboardReady()) !== 'TEPAT_WAKTU') await useScenario('ON_TIME')
    await b.viewport(390, 600)
    await frame()
    await openDialog()
    const REACH = `(() => { const d = attendance(), foot = $('.overlay-foot', d);
      const hit = el => { if (!el) return false; const rect = el.getBoundingClientRect(); const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return rect.top >= 0 && rect.bottom <= innerHeight && !!target && (target === el || el.contains(target)) };
      const rect = d.getBoundingClientRect();
      return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), innerHeight, scrollable: d.scrollHeight > d.clientHeight + 1, scrollTop: Math.round(d.scrollTop),
        confirm: hit(confirmButton()), cancel: hit(within(foot, 'Batal')), close: hit($('.overlay-head button', d)) } })()`
    const top = await ev(REACH)
    await ev('(attendance().scrollTop = attendance().scrollHeight, true)')
    await frame()
    const end = await ev(REACH)
    const controls = []
    for (const [finder, label] of [[`within(evidence('Lokasi'), 'Gunakan lokasi saat ini')`, 'Gunakan lokasi saat ini'], [`within(evidence('Foto'), 'Buka kamera')`, 'Buka kamera'], [`$('label.evidence-btn', evidence('Foto'))`, 'Unggah foto']]) {
      await locate(finder, label)
      controls.push(label)
    }
    await press('Escape')
    await until('!attendance()', { label: 'dialog closed' })
    await b.viewport(1440, 900)
    ensure(top.top >= 0 && top.bottom <= top.innerHeight && top.scrollable, `dialog box ${json(top)}`)
    ensure(top.confirm && top.cancel && top.close && end.confirm && end.cancel && end.close, `footer/header reachability top ${json(top)}, scrolled ${json(end)}`)
    return `390×600: dialog ${top.top}–${top.bottom}px scrolls internally; header close, Batal and Konfirmasi reachable at scrollTop 0 and ${end.scrollTop}; ${controls.join(', ')} reachable by scrolling`
  })

  await check('mobile-flow-390', async () => {
    await b.viewport(390, 844)
    await ensureEmployee()
    await useScenario('ON_TIME')
    const height = await pageShot('17-dashboard-mobile', 390)
    const order = await ev(`(() => { const c = card().getBoundingClientRect(), cal = $('.att-cal').getBoundingClientRect(); return c.bottom <= cal.top })()`)
    ensure(order, 'ClockCard and calendar are not stacked (ClockCard first) at 390')
    await openDialog()
    const s = await ev(DIALOG_READ)
    ensure(s.width === 374, `dialog width ${s.width}px at 390 (expected 100% - 16px = 374)`)
    await shot('18-attendance-modal-mobile')
    await prepareEvidence({ location: 'gps', photo: 'camera' })
    await click('confirmButton()', 'Konfirmasi absensi')
    const done = await waitSuccess()
    ensure(done.badge === 'Hadir' && done.heading === 'Absensimu sudah tercatat!', `success ${json(done)}`)
    await shot('19-attendance-success-mobile')
    await click(`within(success(), 'Lihat bukti absensi')`, 'Lihat bukti absensi')
    const r = await waitReceipt()
    const problems = receiptProblems(r, { date: 'Jumat, 18 Desember 2026', status: 'Hadir', location: GPS_LABEL })
    ensure(problems.length === 0, problems.join('; '))
    await shot('20-attendance-receipt-mobile')
    await closeOverlay('Bukti absensi', 'Tutup')
    await b.viewport(1440, 900)
    return `390 wide: dashboard ${height}px tall (ClockCard above calendar); dialog ${s.width}px; GPS + camera -> success "${done.badge}" (${done.width}px) -> receipt metadata only (${r.time})`
  })

  await check('console-clean', async () => {
    ensure(b.errors.length === 0, `${b.errors.length} console error(s)/exception(s)/HTTP>=400: ${json(b.errors.slice(0, 5))}`)
    return `no exceptions, console.error or HTTP >= 400 across ${b.requests.length} requests (main session)`
  })
}

// Dev mode, second session: camera permission denied (no fake-UI auto-accept).
async function deniedChecks() {
  await check('camera-denied-message', async () => {
    await b.viewport(1440, 900)
    await signIn(E)
    await dashboardReady(['TEPAT_WAKTU'])
    await openDialog()
    await click(`within(evidence('Foto'), 'Buka kamera')`, 'Buka kamera')
    await until(`evidence('Foto')?.dataset.state === 'denied'`, { timeout: 10000, label: 'camera denied state' })
    const s = await ev(DIALOG_READ)
    const media = await ev(MEDIA)
    ensure(s.photo.error === MESSAGES.denied, `message "${s.photo.error}"`)
    ensure(s.photo.chip === 'Diperlukan' && s.photo.upload === 'Unggah foto' && s.confirm.disabled && s.reason === MESSAGES.both, `after denial ${json(s.photo)}, confirm ${json(s.confirm)}, reason "${s.reason}"`)
    ensure(media.calls === 1 && media.streams === 0, `getUserMedia ${json(media)}`)
    return `Browser.setPermission camera=denied: "Buka kamera" -> "${s.photo.error}"; photo "Diperlukan", upload still offered, confirm disabled ("${s.reason}")`
  })

  await check('upload-rejects-large-and-non-image', async () => {
    if (!(await ev('!!attendance()'))) { await ensureEmployee(); await openDialog() }
    await upload(FILES.large)
    await until(`txt($('.evidence-error', evidence('Foto'))) === ${json(MESSAGES.tooLarge)}`, { timeout: 8000, label: '> 5 MiB rejected' })
    const large = await ev(DIALOG_READ)
    await shot('extra-upload-too-large-1440')
    await upload(FILES.text)
    await until(`txt($('.evidence-error', evidence('Foto'))) === ${json(MESSAGES.notImage)}`, { timeout: 8000, label: 'non-image rejected' })
    const text = await ev(DIALOG_READ)
    const input = await ev(`({ invalid: $('input[type="file"]', evidence('Foto'))?.getAttribute('aria-invalid'), accept: $('input[type="file"]', evidence('Foto'))?.getAttribute('accept'),
      describedBy: $('input[type="file"]', evidence('Foto'))?.getAttribute('aria-describedby') ?? '', errorId: $('.evidence-error', evidence('Foto'))?.id })`)
    for (const [name, s] of [['> 5 MiB', large], ['text .jpg', text]]) {
      ensure(s.photo.state === 'invalid' && !s.photo.preview && s.photo.chip === 'Diperlukan' && s.confirm.disabled && s.requirements === '0 dari 2 terpenuhi', `${name}: ${json(s.photo)}, ${s.requirements}`)
    }
    ensure(input.invalid === 'true' && input.accept === 'image/jpeg,image/png' && input.describedBy.split(' ').includes(input.errorId), `file input ${json(input)}`)
    return `${FILES.large.split('\\').pop()} -> "${large.photo.error}"; ${FILES.text.split('\\').pop()} -> "${text.photo.error}"; nothing accepted (state invalid, "0 dari 2 terpenuhi", confirm disabled); `
      + `input accept="${input.accept}", aria-invalid, error linked by aria-describedby`
  })

  await check('upload-valid-after-denied', async () => {
    if (!(await ev('!!attendance()'))) { await ensureEmployee(); await openDialog() }
    await upload(FILES.valid)
    await until(PREVIEW_READY, { timeout: 10000, label: 'uploaded preview' })
    const s = await ev(DIALOG_READ)
    ensure(s.photo.chip === 'Siap' && s.photo.hint === 'Unggahan · Periksa foto sebelum konfirmasi.' && s.photo.preview?.startsWith('blob:') && !s.photo.error, `upload ${json(s.photo)}`)
    await useSimulatedLocation()
    const sim = await ev(DIALOG_READ)
    ensure(sim.location.title === 'Lokasi simulasi (Surabaya)' && sim.location.meta[0] === 'Bukan lokasi perangkat · Akurasi ±18 m' && /^Dipilih /.test(sim.location.meta[1] ?? ''), `simulated location ${json(sim.location)}`)
    ensure(!sim.confirm.disabled && sim.requirements === '2 dari 2 terpenuhi', `confirm ${json(sim.confirm)} ${sim.requirements}`)
    await shot('extra-upload-after-camera-denied-1440')
    await click('confirmButton()', 'Konfirmasi absensi')
    const done = await waitSuccess()
    const stored = await ev(RECORDS('ON_TIME'))
    ensure(done.badge === 'Hadir' && stored.count === 1 && stored.rows[0].locationLabel === 'Lokasi simulasi (Surabaya)' && !stored.leaks.length, `submit ${json(done)} ${json(stored)}`)
    await closeOverlay('Absensi berhasil', 'Kembali')
    return `valid synthetic JPEG accepted after the denial ("${s.photo.chip}", "${s.photo.hint}"); labelled simulated location "${sim.location.title}" (${sim.location.meta[0]}); `
      + `submit -> "${done.badge}", 1 record with locationLabel "${stored.rows[0].locationLabel}"`
  })

  await check('console-clean-denied-session', async () => {
    ensure(b.errors.length === 0, `${b.errors.length} console error(s)/exception(s)/HTTP>=400: ${json(b.errors.slice(0, 5))}`)
    return `no exceptions, console.error or HTTP >= 400 across ${b.requests.length} requests (camera-denied session)`
  })
}

// ---------------------------------------------------------------------------------------------
// Production preview (mock build, DEV false, scenario REAL).
async function productionChecks() {
  await check('production-login-clean', async () => {
    await b.viewport(1440, 900)
    await load('/login')
    await until(LOGIN_READY, { label: 'login page' })
    const leaks = await ev(`${json(DEMO_TEXT)}.filter(text => document.documentElement.textContent.includes(text))`)
    ensure(leaks.length === 0, `demo text present: ${json(leaks)}`)
    if (!fixturesPresent()) await makeFixtures()
    return 'login without "Akun Karyawan", "Akun HRD" or "Mode demo"'
  })

  await check('production-dashboard-real', async () => {
    await b.viewport(1440, 900)
    await load('/login')
    await loginForm(E)
    await until(LANDED_E, { timeout: 15000, label: 'employee dashboard via manual login' })
    await settleFocus()
    const state = await dashboardReady()
    const s = await ev(CLOCK_READ)
    const now = wibNow()
    const accepted = [...new Set([stateAt(wibNow(Date.now() - 3000)), stateAt(wibNow(Date.now() + 3000))])]
    const problems = accepted.includes(state) ? clockProblems(s, state) : [`state ${state}, expected ${accepted.join('/')}`]
    if (s.date !== now.long) problems.push(`date "${s.date}" vs WIB "${now.long}"`)
    const demo = await ev(`({ text: ${json(DEMO_TEXT)}.filter(text => document.documentElement.textContent.includes(text)), button: !!visibleByText('button', 'Mode demo'), focus: document.activeElement?.id })`)
    if (demo.text.length || demo.button) problems.push(`demo UI ${json(demo)}`)
    ensure(problems.length === 0, `${problems.join('; ')} | ${describeClock(s)}`)
    await pageShot('extra-production-dashboard-1440', 1440)
    return `manual login (synthetic credentials, redacted) -> dashboard, focus #${demo.focus}; REAL ${describeClock(s)} (WIB ${now.long} ${now.time}); no demo text or Mode demo control`
  })

  await check('production-dialog-no-simulation', async () => {
    await b.viewport(1440, 900)
    // REAL follows the wall clock. Outside a weekday 06.00–17.00 WIB window the dialog cannot be
    // opened, so the test wall clock (Date.now only, before the app loads) is moved to Monday
    // 21 Dec 2026 07.30 WIB. The mock reads Date.now once to anchor its REAL server clock.
    const now = wibNow()
    const open = ['TEPAT_WAKTU', 'TERLAMBAT'].includes(stateAt(now)) && now.time < '16:50:00'
    let script = null
    if (!open) {
      const target = Date.parse('2026-12-21T07:30:00+07:00')
      ;({ identifier: script } = await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const real = Date.now.bind(Date); const shift = ${target} - real(); Date.now = () => real() + shift; })()` }))
    }
    try {
      await load('/login')
      await loginForm(E)
      await until(LANDED_E, { timeout: 15000, label: 'employee dashboard via manual login' })
      await settleFocus()
      const state = await dashboardReady(['TEPAT_WAKTU', 'TERLAMBAT'])
      await openDialog()
      const s = await ev(DIALOG_READ)
      const leaks = await ev(`({ simulate: $$('button', attendance()).filter(button => /simulasi/i.test(txt(button))).map(txt), demo: ${json(DEMO_TEXT)}.filter(text => document.documentElement.textContent.includes(text)) })`)
      ensure(leaks.simulate.length === 0, `simulation control in production: ${json(leaks.simulate)}`)
      ensure(leaks.demo.length === 0 && s.context === 'Absensi WFH', `demo text ${json(leaks.demo)}, header context "${s.context}"`)
      ensure(json(s.location.buttons) === json(['Gunakan lokasi saat ini']), `location buttons ${json(s.location.buttons)}`)
      await shot('extra-production-dialog-1440')
      // The production flow end to end: device location, camera, submit, receipt metadata.
      await prepareEvidence({ location: 'gps', photo: 'camera' })
      await click('confirmButton()', 'Konfirmasi absensi')
      const done = await waitSuccess()
      await click(`within(success(), 'Lihat bukti absensi')`, 'Lihat bukti absensi')
      const r = await waitReceipt()
      const problems = receiptProblems(r, { date: r.date, status: done.badge, location: GPS_LABEL })
      ensure(problems.length === 0, `production receipt: ${problems.join('; ')}`)
      await closeOverlay('Bukti absensi', 'Tutup')
      const after = await dashboardReady(['SUDAH_ABSEN'])
      return `${open ? 'real wall clock' : 'test wall clock Mon 21 Des 2026 07.30 WIB (Date.now shift)'}: ${state}; dialog without "Gunakan lokasi simulasi" or "Mode demo" (context "${s.context}"); `
        + `GPS + camera -> "${done.badge}" -> receipt metadata only (${r.date} ${r.time}); ClockCard ${after}`
    } finally {
      if (script) await attempt(b.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script }))
    }
  })

  await check('production-s2-lab-absent', async () => {
    await load('/__dev/s2-lab?lab=ClockCard')
    await until(`txt($('main h1')) === 'Halaman tidak ditemukan'`, { label: '/__dev/s2-lab -> 404' })
    const s = await ev(`({ lab: /component lab|Fixture sintetis/i.test(document.body.innerText), title: document.title })`)
    ensure(!s.lab, 'lab content rendered')
    return `/__dev/s2-lab -> "Halaman tidak ditemukan" (${s.title}), no lab content`
  })

  await check('production-overflow', async () => {
    const seen = []
    await b.viewport(1440, 900)
    await load('/login')
    await loginForm(E)
    await until(LANDED_E, { timeout: 15000, label: 'dashboard' })
    await dashboardReady()
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]]) {
      await b.viewport(width, height)
      await frame()
      const info = await widthInfo()
      ensure(noOverflow(info), `dashboard ${width}: ${json(info)}`)
      seen.push(`${width}: ${info.scrollWidth}/${info.innerWidth}`)
    }
    await b.viewport(1440, 900)
    return `dashboard ${seen.join(', ')}`
  })

  await check('production-no-dev-chunks', async () => {
    const all = [...sessionRequests, ...b.requests]
    // Only script/style requests count: the document navigation to /__dev/s2-lab (made by the
    // production-no-lab-route check to prove it is a 404) is not a chunk.
    const bad = all.filter(url => {
      try { const { pathname } = new URL(url); return /\.(m?js|css)$/.test(pathname) && /DemoControls|Foundation|S2Lab|\.lab[-.]|s2-lab/.test(pathname) } catch { return false }
    })
    ensure(bad.length === 0, `dev-only chunks requested: ${json(bad)}`)
    const scripts = [...new Set(all.filter(url => { try { const u = new URL(url); return u.origin === origin && /\.m?js$/.test(u.pathname) } catch { return false } }))]
    const found = await ev(`Promise.all(${json(scripts)}.map(async url => {
      try { const text = await (await fetch(url, { cache: 'force-cache' })).text(); return /Gunakan lokasi simulasi|Mode demo · |__dev\\/s2-lab/.test(text) ? url : null } catch { return null }
    })).then(list => list.filter(Boolean))`)
    ensure(found.length === 0, `loaded chunks contain the simulation button or lab route: ${json(found)}`)
    return `no DemoControls/Foundation/S2Lab chunk among ${all.length} requests; ${scripts.length} loaded script(s) without "Gunakan lokasi simulasi" or the lab route`
  })

  await check('console-clean', async () => {
    ensure(b.errors.length === 0, `${b.errors.length} console error(s)/exception(s)/HTTP>=400: ${json(b.errors.slice(0, 5))}`)
    return 'no exceptions, console.error or HTTP >= 400'
  })
}

// HTTP preview (VITE_API_MODE=http): the explicit error screen only.
async function httpChecks() {
  await check('http-error-screen', async () => {
    const seen = []
    for (const path of ['/', '/login', '/employee/dashboard', '/employee/dashboard?month=2026-12']) {
      await b.viewport(1440, 900)
      await load(path)
      await until(`txt($('main h1')) === 'Layanan belum tersedia'`, { label: `explicit error screen at ${path}` })
      await pause(300)
      const s = await ev(`({ retry: !!visibleByText('button', 'Coba lagi'), form: !!$('form, #login-email'), shell: !!$('.app-shell'), user: user(),
        dashboard: !!$('.employee-dashboard, .clock-card, .att-cal, .arrival-chart, .monthly-summary'), dialog: $$('dialog[open]').length,
        demo: ${json(DEMO_TEXT)}.filter(text => document.documentElement.textContent.includes(text)), title: document.title })`)
      ensure(s.retry && !s.form && !s.shell && !s.user && !s.dashboard && !s.dialog && s.demo.length === 0, `${path}: ${json(s)}`)
      seen.push(`${path} -> "${s.title}"`)
    }
    await shot('extra-http-1440')
    const chunks = b.requests.filter(url => /EmployeeDashboardPage|AttendanceDialog|AttendanceReceipt|AttendanceSuccess/.test(url))
    if (chunks.length) observations.push(`http-error-screen: S2 chunks requested in HTTP mode: ${json(chunks)}`)
    return `${seen.join(', ')}: "Layanan belum tersedia" + "Coba lagi"; no login form, shell, dashboard, dialog or demo text; S2 chunks requested: ${chunks.length}`
  })
  await check('http-no-mock-storage', async () => {
    const stored = await ev(`localStorage.getItem(${json(STORAGE_KEY)})`)
    ensure(stored === null, `${STORAGE_KEY} was created (${String(stored).length} chars)`)
    return `${STORAGE_KEY} never created`
  })
  await check('http-no-mock-chunks', async () => {
    const mockish = b.requests.filter(url => { try { return /(^|\/)(mock|seed)([-./]|$)/i.test(new URL(url).pathname) } catch { return false } })
    const scripts = [...new Set(b.requests.filter(url => { try { return /\.m?js$/.test(new URL(url).pathname) } catch { return false } }))]
    const withMockCode = await ev(`Promise.all(${json(scripts)}.map(async url => {
      try { return (await (await fetch(url, { cache: 'force-cache' })).text()).includes(${json(STORAGE_KEY)}) ? url : null } catch { return null }
    })).then(list => list.filter(Boolean))`)
    ensure(mockish.length === 0, `mock/seed chunks requested: ${json(mockish)}`)
    ensure(withMockCode.length === 0, `loaded scripts contain mock store code: ${json(withMockCode)}`)
    return `no mock/seed request; ${scripts.length} loaded script(s) free of mock store code`
  })
  await check('console-clean', async () => {
    const expected = b.errors.filter(entry => /^501: /.test(String(entry)))
    const unexpected = b.errors.filter(entry => !/^501: /.test(String(entry)))
    ensure(unexpected.length === 0, `${unexpected.length} console error(s)/exception(s)/HTTP>=400: ${json(unexpected.slice(0, 5))}`)
    return `no exceptions, console.error or unexpected HTTP >= 400${expected.length ? `; expected API 501 responses: ${json([...new Set(expected)])}` : ''}`
  })
}

// ---------------------------------------------------------------------------------------------
const startedAt = new Date()
let fatal = null
let browserVersion = null
const output = resolve('.browser-artifacts', 's2')
mkdirSync(output, { recursive: true })
// Failure screenshots of an earlier run of this mode would be misleading next to a new report.
for (const file of readdirSync(output)) if (file.startsWith(`fail-${mode}-`) && file.endsWith('.png')) rmSync(`${output}\\${file}`, { force: true })
console.log(`S2 browser check · ${mode} · ${base}`)
try {
  if (mode === 'dev') {
    await startSession([FAKE_DEVICE, FAKE_UI])
    browserVersion = (await b.send('Browser.getVersion')).product
    await grantMedia()
    await b.viewport(1440, 900)
    await devChecks()
    await endSession()
    // Camera denied: a separate Edge without the fake-UI auto-accept, camera permission denied.
    await startSession([FAKE_DEVICE])
    await b.send('Browser.setPermission', { permission: { name: 'camera' }, setting: 'denied', origin })
    await b.send('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'granted', origin })
    await b.send('Emulation.setGeolocationOverride', { latitude: GEO.latitude, longitude: GEO.longitude, accuracy: GEO.accuracy })
    await b.viewport(1440, 900)
    if (!fixturesPresent()) { await load('/login'); await makeFixtures() }
    await deniedChecks()
  } else {
    await startSession(mode === 'production' ? [FAKE_DEVICE, FAKE_UI] : [])
    browserVersion = (await b.send('Browser.getVersion')).product
    if (mode === 'production') await grantMedia()
    await b.viewport(1440, 900)
    if (mode === 'production') await productionChecks()
    else await httpChecks()
  }
} catch (error) {
  fatal = String(error?.stack ?? error)
} finally {
  await endSession()
}

const count = status => results.filter(entry => entry.status === status).length
const report = {
  mode, baseUrl: base, browser: browserVersion, node: process.version, only: only ? [...only] : null,
  startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(),
  summary: { pass: count('PASS'), fail: count('FAIL'), notRun: count('NOT_RUN'), fatal },
  checks: results, observations, screenshots, fixtures: mode === 'dev' ? FILES : undefined, consoleErrors: sessionErrors,
  requestCount: sessionRequests.length, requests: [...new Set(sessionRequests)],
}
const reportFile = `${output}\\${mode}-report.json`
writeFileSync(reportFile, redact(JSON.stringify(report, null, 2)))
console.log(redact(`\n${report.summary.pass} PASS, ${report.summary.fail} FAIL, ${report.summary.notRun} NOT_RUN${fatal ? `, fatal: ${fatal}` : ''}`))
for (const line of observations) console.log(redact(`note: ${line}`))
console.log(`report: ${reportFile}`)
process.exit(report.summary.fail || fatal ? 1 : 0)
