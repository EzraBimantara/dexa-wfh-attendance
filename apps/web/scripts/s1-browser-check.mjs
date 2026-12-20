// S1 browser verification · Dexa WFH: login, guards, session, logout, app shell and Mode demo.
//
// Usage (Node with native WebSocket, e.g. the Node 24 portable runtime):
//   node scripts/s1-browser-check.mjs [baseUrl] [--production] [--http]
//     (default)     DEV + VITE_API_MODE=mock dev server, full S1 list (baseUrl http://127.0.0.1:5173)
//     --production  mock production preview (DEV false, scenario REAL): no demo controls anywhere
//     --http        production preview built with VITE_API_MODE=http: explicit error screen only
// Writes .browser-artifacts/s1/<mode>-report.json plus PNG screenshots (git-ignored) and exits
// non-zero when a check fails. The accounts are the public synthetic mock accounts from
// src/api/mock/auth.ts; they are only typed into the page and are redacted from every output.
import { readdirSync, rmSync, writeFileSync } from 'node:fs'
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
try { new URL(base) } catch { console.error(`baseUrl tidak valid: ${base}`); process.exit(2) }

// ---------------------------------------------------------------------------------------------
// Fixtures (synthetic, mock adapter only)
const E = {
  key: 'employee', email: 'nadia.putri@dexa.example', password: 'DemoKaryawan!2026', name: 'Nadia Putri',
  quick: 'Akun Karyawan', home: '/employee/dashboard', homeTitle: 'Dashboard',
  menu: [['Dashboard', '/employee/dashboard', 'Dashboard'], ['Riwayat Absensi', '/employee/history', 'Riwayat Absensi'],
    ['Profil Saya', '/employee/profile', 'Profil Saya']],
}
const H = {
  key: 'hrd', email: 'ratna.wulandari@dexa.example', password: 'DemoHRD!2026', name: 'Ratna Wulandari',
  quick: 'Akun HRD', home: '/admin/monitoring', homeTitle: 'Monitoring Absensi',
  menu: [['Monitoring', '/admin/monitoring', 'Monitoring Absensi'], ['Master Karyawan', '/admin/employees', 'Master Karyawan']],
}
const WRONG_PASSWORD = 'BukanSandi!2026'
const TOGGLE_SAMPLE = '  contoh sandi 123  '
const SECRETS = [E.password, H.password, WRONG_PASSWORD, TOGGLE_SAMPLE.trim()]
const redact = value => SECRETS.reduce((text, secret) => text.split(secret).join('[redacted]'), String(value))
const GENERIC_ERROR = 'Email atau kata sandi salah. Periksa huruf besar dan kecil, lalu coba lagi. Jika masih gagal, hubungi Admin HRD.'
const NETWORK_ERROR = 'Server absensi tidak dapat dihubungi. Periksa koneksi Anda, lalu pilih Coba lagi.'
const SIGNED_OUT = 'Anda sudah keluar.'
const STORAGE_KEY = 'dexa.wfh.mock.v1'
const DEMO_TEXT = ['Akun Karyawan', 'Akun HRD', 'Mode demo', 'akun demo']
const SCENARIOS = {
  BEFORE_OPEN: { label: 'Sebelum buka', day: 'Jumat, 18 Desember 2026', time: '05.30' },
  ON_TIME: { label: 'Tepat waktu', day: 'Jumat, 18 Desember 2026', time: '07.30' },
  LATE: { label: 'Terlambat', day: 'Jumat, 18 Desember 2026', time: '08.12' },
  CLOSED: { label: 'Ditutup', day: 'Jumat, 18 Desember 2026', time: '17.30' },
  WEEKEND: { label: 'Akhir pekan', day: 'Sabtu, 19 Desember 2026', time: '07.30' },
  REAL: { label: 'Waktu aktual', real: true },
}

// ---------------------------------------------------------------------------------------------
// Page-side helpers, prepended to every evaluation (no globals are added to the app).
const PRELUDE = String.raw`
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const txt = el => norm(el?.textContent);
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
  const logoutDialog = () => $$('dialog[open]').find(dialog => txt(dialog.querySelector('h2')) === 'Keluar dari akun?') ?? null;
`

let b
const results = []
const screenshots = []
const observations = []
class NotRun extends Error {}
const ensure = (condition, message) => { if (!condition) throw new Error(message) }
const json = value => JSON.stringify(value)
const short = text => (text.length > 160 ? `${text.slice(0, 157)}...` : text)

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
  Promise.all((${selector ? `$(${json(selector)})?.getAnimations({ subtree: true }) ?? []` : 'document.getAnimations()'}).map(animation => animation.finished.catch(() => null))),
  new Promise(resolve => setTimeout(resolve, 1500)),
]).then(() => true)`)

// Fresh document in a new history entry. Going through about:blank matters: Chrome turns a
// navigation to the current URL into a reload, which keeps the old history.state (returnTo).
async function load(path, ready = `!!$('#login-heading, #page-heading') || !!$('main h1')`, { interval = 60 } = {}) {
  await b.navigate('about:blank')
  await until(`location.href === 'about:blank'`, { timeout: 10000, label: 'about:blank' })
  await ev('(window.__s1doc = true)')
  await b.navigate(base + path)
  await until(`window.__s1doc === undefined && document.readyState !== 'loading'`, { timeout: 15000, label: `new document for ${path}` })
  await b.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  return until(ready, { timeout: 15000, interval, label: `app ready at ${path}` })
}
// Client-side navigation (what a signed-in user does without a full reload, which would end
// the memory-only session): push a history entry and let React Router react to popstate.
async function go(path) {
  await ev(`(history.pushState({ usr: null, key: 's1' + Math.random().toString(36).slice(2, 8), idx: (history.state?.idx ?? 0) + 1 }, '', ${json(path)}),
    dispatchEvent(new PopStateEvent('popstate', { state: history.state })), true)`)
}

async function locate(finder, label) {
  const box = await ev(`(() => {
    const el = ${finder};
    if (!el) return { error: 'not found' };
    if (!shown(el)) return { error: 'not visible' };
    const before = el.getBoundingClientRect();
    if (before.top < 0 || before.bottom > innerHeight || before.left < 0 || before.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, hit: !!hit && (hit === el || el.contains(hit)), cover: desc(hit), disabled: !!el.disabled };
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
async function shot(name) {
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
  const { width } = await ev('({ width: innerWidth })')
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 2, y: 2 })
  await b.screenshot(name)
  screenshots.push(`${b.output}\\${name}.png`)
}

const SUBMIT = `$('.login-card form button[type="submit"]')`
const quick = label => `visibleByText('.login-card button', ${json(label)})`
const sidebar = label => `visibleByText('#app-sidebar button', ${json(label)})`
const inDialog = (label, dialog = 'dialog[open]') => `visibleByText(${json(`${dialog} button`)}, ${json(label)})`
const navLink = (label, root = '#app-sidebar') => `visibleByText(${json(`${root} nav a`)}, ${json(label)})`
const LOGIN_READY = `location.pathname === '/login' && !!$('#login-heading') && !!$('#login-email') && !$('[data-user-name]')`
// S2 replaced the employee dashboard placeholder: its h1 is now the 04D greeting, while the
// route title (topbar, document.title, menu, "Kembali ke Dashboard") stays "Dashboard".
const S2_GREETING = String.raw`/^(Selamat (pagi|siang|sore|malam)|Halo), Nadia!$/`
const headingIs = title => title === 'Dashboard'
  ? `${S2_GREETING}.test(txt($('#page-heading')))`
  : `txt($('#page-heading')) === ${json(title)}`
const landed = (account, path = account.home, title = account.homeTitle) =>
  `location.pathname === ${json(path)} && user() === ${json(account.name)} && ${headingIs(title)}`
const settleFocus = () => attempt(until(`document.activeElement?.id === 'page-heading'`, { timeout: 1500 }))
const widthInfo = () => ev(`({ scrollWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, innerWidth })`)
const noOverflow = info => info.scrollWidth <= info.innerWidth && info.bodyWidth <= info.innerWidth

async function loginForm(account, submit = 'click') {
  await until(`!!$('#login-email') && !$('#login-email').disabled`, { label: 'login form ready' })
  await fill('#login-email', account.email)
  await fill('#login-password', account.password)
  if (submit === 'enter') {
    await ev(`($('#login-password').focus(), true)`)
    await b.key('Enter')
  } else await click(SUBMIT, 'Masuk')
}
async function signIn(account) {
  await load('/login')
  if (production) await loginForm(account)
  else await click(quick(account.quick), account.quick)
  await until(landed(account), { label: `landing as ${account.name}` })
  await settleFocus()
}
async function logoutUi() {
  if (await ev('innerWidth >= 1024')) await click(sidebar('Keluar'), 'Keluar (sidebar)')
  else {
    await click(`$('#app-menu-trigger')`, 'menu trigger')
    await until(`!!$('dialog#app-drawer[open]')`, { label: 'drawer open' })
    await click(`visibleByText('#app-drawer button', 'Keluar')`, 'Keluar (drawer)')
  }
  await until(`!!logoutDialog()`, { label: 'logout dialog open' })
  await click(inDialog('Keluar'), 'Keluar (dialog)')
  // Used as a step: only "signed out on /login" is required here; the signed-out status
  // message itself is asserted by logout-confirm-back.
  await until(`${LOGIN_READY} && !logoutDialog()`, { label: 'signed out to /login' })
}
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
  await b.key('Escape')
  await until(`!$('dialog#demo-controls')`, { label: 'Mode demo closed' })
}
const DEMO_STATUS = `txt($('dialog#demo-controls [role="status"]'))`
async function selectScenario(value) {
  const { label } = SCENARIOS[value]
  if (await ev(`txt($('[data-demo-scenario]')) === ${json(`Skenario aktif: ${label}`)}`)) return
  await click(`$('input[name="demo-scenario"][value="${value}"]')?.closest('label')`, `scenario ${value}`)
  await until(`txt($('[data-demo-scenario]')) === ${json(`Skenario aktif: ${label}`)} && !$('dialog#demo-controls[aria-busy="true"]')
    && ${DEMO_STATUS} === ${json(`Skenario diubah ke ${label}. Data dimuat ulang.`)}`, { timeout: 15000, label: `scenario ${value} active` })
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

// MutationObserver recorders. They read mutation records (not only the live DOM), so content
// that is inserted and removed within one task is still seen.
async function watch(name, { added = null, into = null, attr = null, text = null }) {
  await ev(`(() => {
    const opts = ${json({ added, into, attr, text })};
    const store = window.__s1watch ??= {};
    store[${json(name)}]?.observer.disconnect();
    const record = { hits: [], observer: null };
    const add = value => { if (record.hits.length < 40) record.hits.push(value) };
    const scanText = node => {
      const nodes = node.nodeType === 3 ? [node] : [];
      if (node.nodeType === 1) { const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); while (walker.nextNode()) nodes.push(walker.currentNode) }
      for (const textNode of nodes) {
        if (!textNode.data.includes(opts.text)) continue;
        const parent = textNode.parentElement;
        const heading = parent?.closest('h1, h2, h3, h4, h5, h6, [role="heading"]');
        add((parent?.closest('title') ? 'title' : heading ? 'heading' : 'text') + ' ' + desc(heading ?? parent));
      }
    };
    record.process = records => {
      for (const item of records) {
        if (item.type === 'childList') {
          if (opts.into && item.addedNodes.length && item.target.nodeType === 1 && item.target.matches(opts.into))
            add('into ' + desc(item.target) + ' "' + norm([...item.addedNodes].map(node => node.textContent).join(' ')).slice(0, 90) + '"');
          for (const node of item.addedNodes) {
            if (opts.added && node.nodeType === 1) {
              const match = node.matches(opts.added) ? node : node.querySelector(opts.added);
              if (match) add('added ' + desc(match));
            }
            if (opts.text) scanText(node);
          }
        } else if (item.type === 'characterData') {
          if (opts.text) scanText(item.target);
        } else if (item.type === 'attributes' && opts.attr && (item.oldValue === opts.attr[1] || item.target.getAttribute(opts.attr[0]) === opts.attr[1])) {
          add('attr ' + opts.attr[0] + '=' + opts.attr[1] + ' on ' + desc(item.target));
        }
      }
    };
    record.observer = new MutationObserver(record.process);
    const config = { subtree: true, childList: true };
    if (opts.text) config.characterData = true;
    if (opts.attr) Object.assign(config, { attributes: true, attributeOldValue: true, attributeFilter: [opts.attr[0]] });
    record.observer.observe(document, config);
    store[${json(name)}] = record;
    return true;
  })()`)
}
const watchHits = name => ev(`(() => {
  const record = window.__s1watch?.[${json(name)}];
  if (!record) return null;
  record.process(record.observer.takeRecords());
  record.observer.disconnect();
  return record.hits;
})()`)
// Records [method, path, router state] for every history.pushState/replaceState from now on;
// resolves to history.length at install time.
const recordNavigation = () => ev(`(() => {
  const log = window.__s1nav = [];
  for (const method of ['pushState', 'replaceState']) {
    const original = History.prototype[method];
    history[method] = function (state, title, url) {
      log.push([method, url == null ? location.pathname : new URL(String(url), location.href).pathname, state?.usr ?? null]);
      return original.call(this, state, title, url);
    };
  }
  return history.length;
})()`)
const navigationLog = () => ev('window.__s1nav ?? []')
const landingsOf = log => log.map(([, path]) => path).filter((path, index, list) => index === 0 || path !== list[index - 1])
const storageDigest = () => ev(`(async () => {
  const value = localStorage.getItem(${json(STORAGE_KEY)});
  if (value === null) return null;
  if (!crypto.subtle) return { length: value.length, hash: value };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return { length: value.length, hash: [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
})()`)
const describeActive = () => ev('desc(document.activeElement)')

async function snapshot() {
  return attempt(ev(`({
    url: location.pathname + location.search + location.hash,
    title: document.title,
    active: desc(document.activeElement),
    user: user(),
    headings: $$('h1, h2').filter(shown).map(txt).slice(0, 8),
    alerts: $$('[role="alert"], [role="status"]').map(txt).filter(Boolean).slice(0, 6),
    dialogs: $$('dialog[open]').map(dialog => (dialog.id || txt(dialog.querySelector('h2'))) + (dialog.matches(':modal') ? ' (modal)' : ' (non-modal)')),
    text: norm(document.body.innerText).slice(0, 360),
  })`), { error: 'snapshot unavailable' })
}
async function recover() {
  await attempt(b.send('Emulation.setEmulatedMedia', { features: [] }))
  await attempt(b.key('Escape'))
  await attempt(b.viewport(1440, 900))
  await attempt(load('/login', '!!document.body'))
}

function printRow(entry, index) {
  const row = `${String(index).padStart(2)}  ${entry.status.padEnd(7)} ${entry.name.padEnd(38)} ${(entry.ms / 1000).toFixed(1).padStart(5)}s`
  console.log(redact(entry.status === 'PASS' ? row : `${row}  ${short(entry.detail)}`))
}
async function check(name, run) {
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
// Dev mode (DEV + mock)
async function devChecks() {
  await check('root-guest-redirect', async () => {
    await b.viewport(1440, 900)
    await load('/')
    await until(`${LOGIN_READY} && document.title === 'Masuk · Dexa WFH'`, { label: '"/" ends on /login with title "Masuk · Dexa WFH"' })
    const s = await ev(`({ path: location.pathname, heading: txt($('h1#login-heading')), title: document.title })`)
    ensure(s.heading === 'Masuk ke Absensi WFH', `h1#login-heading is "${s.heading}"`)
    return `/ -> ${s.path}, h1 "${s.heading}", title "${s.title}"`
  })

  await check('login-geometry', async () => {
    const measure = () => ev(`(() => {
      const card = $('.login-card'), style = getComputedStyle(card), deka = $('span.deka-peek');
      return { width: Math.round(card.getBoundingClientRect().width * 100) / 100,
        padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
        radius: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
        shadow: style.boxShadow, deka: deka ? Math.round(deka.getBoundingClientRect().width * 100) / 100 : null,
        dekaImage: !!$('span.deka-peek img'), botanical: !!$('img.login-botanical'),
        scrollWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, innerWidth };
    })()`)
    await b.viewport(1440, 900)
    await load('/login')
    await animationsDone()
    const wide = await measure()
    ensure(wide.width === 440, `card width at 1440 is ${wide.width}px, expected 440px`)
    ensure(wide.padding.every(value => value === '40px'), `card padding at 1440 is ${wide.padding.join(' ')}`)
    ensure(json(wide.radius) === json(['48px', '12px', '48px', '12px']), `card radius at 1440 is ${wide.radius.join(' ')}`)
    ensure(wide.shadow.includes('rgba(15, 23, 42, 0.08)'), `card shadow at 1440 is ${wide.shadow}`)
    ensure(wide.deka === 120, `Deka width at 1440 is ${wide.deka}px`)
    ensure(wide.dekaImage && wide.botanical, 'Deka image or botanical illustration missing')
    ensure(noOverflow(wide), `horizontal overflow at 1440: ${wide.scrollWidth}/${wide.bodyWidth} > ${wide.innerWidth}`)
    await shot('login-1440')
    await b.viewport(390, 844)
    await frame()
    await animationsDone()
    const narrow = await measure()
    ensure(narrow.padding.every(value => value === '24px'), `card padding at 390 is ${narrow.padding.join(' ')}`)
    ensure(json(narrow.radius) === json(['32px', '10px', '32px', '10px']), `card radius at 390 is ${narrow.radius.join(' ')}`)
    ensure(narrow.deka === 88, `Deka width at 390 is ${narrow.deka}px`)
    ensure(noOverflow(narrow), `horizontal overflow at 390: ${narrow.scrollWidth}/${narrow.bodyWidth} > ${narrow.innerWidth}`)
    await shot('login-390')
    await b.viewport(1440, 900)
    return `1440: card ${wide.width}px, padding 40px, radius 48px 12px, shadow "${wide.shadow}", Deka ${wide.deka}px; `
      + `390: card ${narrow.width}px, padding 24px, radius 32px 10px, Deka ${narrow.deka}px; no horizontal overflow`
  })

  await check('login-validation-empty', async () => {
    await load('/login')
    await click(SUBMIT, 'Masuk')
    await until(`!!$('#login-email-error') && !!$('#login-password-error')`, { label: 'both field errors rendered' })
    await attempt(until(`document.activeElement?.id === 'login-email'`, { timeout: 2000 }))
    const s = await ev(`({ path: location.pathname, email: txt($('#login-email-error')), password: txt($('#login-password-error')),
      visible: shown($('#login-email-error')) && shown($('#login-password-error')),
      invalid: [$('#login-email').getAttribute('aria-invalid'), $('#login-password').getAttribute('aria-invalid')],
      describedBy: [$('#login-email').getAttribute('aria-describedby'), $('#login-password').getAttribute('aria-describedby')],
      active: desc(document.activeElement), activeId: document.activeElement?.id ?? null, alert: txt($('.login-card form [role="alert"]')) })`)
    ensure(s.visible, 'field errors are not visible')
    ensure(s.invalid.every(value => value === 'true'), `aria-invalid is ${s.invalid.join('/')}`)
    ensure(s.activeId === 'login-email', `focus is on ${s.active}, expected #login-email`)
    ensure(s.path === '/login', `URL changed to ${s.path}`)
    ensure(!s.alert, `form alert shown for empty submit: "${s.alert}"`)
    return `errors "${s.email}" / "${s.password}", aria-invalid true/true, aria-describedby ${s.describedBy.join(' | ')}, focus ${s.active}`
  })

  await check('login-invalid-credentials', async () => {
    await load('/login')
    await fill('#login-email', E.email)
    await fill('#login-password', WRONG_PASSWORD)
    await click(SUBMIT, 'Masuk')
    await until(`!$('.login-card form[aria-busy="true"]') && !!txt($('.login-card form [role="alert"]'))`, { label: 'login alert' })
    await attempt(until(`document.activeElement?.id === 'login-password'`, { timeout: 1500 }))
    const s = await ev(`({ alert: txt($('.login-card form [role="alert"]')), path: location.pathname, user: user(), active: desc(document.activeElement),
      retry: !!visibleByText('.login-card form [role="alert"] button', 'Coba lagi'), fieldErrors: $$('#login-email-error, #login-password-error').length })`)
    await fill('#login-password', '')
    ensure(s.alert === GENERIC_ERROR, `alert text is "${s.alert}"`)
    ensure(s.path === '/login' && !s.user, `left the login page: ${s.path}, user ${s.user}`)
    ensure(!s.retry, 'credentials error offered "Coba lagi"')
    return `alert "${s.alert}", still /login, no [data-user-name], focus ${s.active}`
  })

  await check('password-toggle', async () => {
    const TOGGLE = `$('button[aria-controls="login-password"]')`
    const state = () => ev(`({ type: $('#login-password').type, pressed: ${TOGGLE}?.getAttribute('aria-pressed'),
      label: ${TOGGLE}?.getAttribute('aria-label'), same: $('#login-password').value === ${json(TOGGLE_SAMPLE)} })`)
    await load('/login')
    await fill('#login-password', TOGGLE_SAMPLE)
    const hidden = await state()
    ensure(hidden.type === 'password' && hidden.pressed === 'false' && hidden.label === 'Tampilkan kata sandi', `initial state ${json(hidden)}`)
    await click(TOGGLE, 'password toggle')
    await until(`$('#login-password').type === 'text'`, { timeout: 3000, label: 'password revealed' })
    const revealed = await state()
    await click(TOGGLE, 'password toggle')
    await until(`$('#login-password').type === 'password'`, { timeout: 3000, label: 'password hidden again' })
    const again = await state()
    await fill('#login-password', '')
    ensure(revealed.pressed === 'true' && revealed.label === 'Sembunyikan kata sandi', `revealed state ${json({ ...revealed, same: undefined })}`)
    ensure(again.pressed === 'false' && again.label === 'Tampilkan kata sandi', `hidden-again state ${json({ ...again, same: undefined })}`)
    ensure(hidden.same && revealed.same && again.same, 'typed value (with leading/trailing spaces) changed while toggling')
    return 'type password→text→password, aria-pressed false→true→false, aria-label Tampilkan→Sembunyikan→Tampilkan kata sandi, value incl. spaces unchanged'
  })

  await check('login-enter-submits', async () => {
    await load('/login')
    await loginForm(E, 'enter')
    await until(landed(E), { label: 'employee dashboard after Enter' })
    await until(`document.activeElement?.id === 'page-heading'`, { timeout: 3000, label: 'focus on #page-heading after login' })
    const s = await ev(`({ path: location.pathname, heading: txt($('#page-heading')), user: user(), title: document.title, active: desc(document.activeElement) })`)
    ensure(s.title === 'Dashboard · Dexa WFH', `document.title is "${s.title}"`)
    return `Enter -> ${s.path}, h1 "${s.heading}", user "${s.user}", title "${s.title}", focus ${s.active}`
  })

  await check('login-tab-order', async () => {
    await load('/login')
    const seen = []
    for (let index = 0; index < 6; index++) {
      await b.key('Tab')
      seen.push(await ev(`(el => !el || el === document.body ? 'body' : el.id || el.getAttribute('aria-label') || txt(el))(document.activeElement)`))
    }
    const expected = ['login-email', 'login-password', 'Tampilkan kata sandi', 'Masuk', 'Akun Karyawan', 'Akun HRD']
    ensure(json(seen) === json(expected), `Tab order ${seen.join(' → ')}; expected ${expected.join(' → ')}`)
    return seen.join(' → ')
  })

  await check('demo-buttons-empty-and-invalid-form', async () => {
    await load('/login')
    await watch('fieldErrors', { added: '#login-email-error, #login-password-error', attr: ['aria-invalid', 'true'] })
    await click(quick('Akun Karyawan'), 'Akun Karyawan')
    await until(landed(E), { label: 'employee dashboard via quick login' })
    const first = await watchHits('fieldErrors')
    await settleFocus()
    await logoutUi()
    await watch('fieldErrors', { added: '#login-email-error, #login-password-error', attr: ['aria-invalid', 'true'] })
    await fill('#login-email', 'bukan-email')
    await click(quick('Akun HRD'), 'Akun HRD')
    await until(landed(H), { label: 'HRD monitoring via quick login' })
    const second = await watchHits('fieldErrors')
    ensure(first?.length === 0, `field errors appeared on quick employee login: ${json(first)}`)
    ensure(second?.length === 0, `field errors appeared on quick HRD login with "bukan-email": ${json(second)}`)
    return 'empty form + Akun Karyawan -> /employee/dashboard (Nadia Putri); logout; "bukan-email" + Akun HRD -> /admin/monitoring (Ratna Wulandari); no field error observed'
  })

  await check('demo-double-click', async () => {
    await load('/login')
    const errorCount = b.errors.length
    const historyBefore = await recordNavigation()
    await watch('shell', { added: '.app-shell' })
    await watch('loginAlert', { into: '.login-card [role="alert"]' })
    await ev(`(() => { const log = window.__s1clicks = [];
      for (const type of ['pointerdown', 'click']) addEventListener(type, event => {
        const button = event.target.closest?.('button');
        log.push({ type, at: event.timeStamp, target: button ? txt(button) + (button.disabled ? ' (disabled)' : '') : desc(event.target) });
      }, true);
      return true; })()`)
    const { x, y } = await locate(quick('Akun HRD'), 'Akun HRD')
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    // Pipelined: the commands leave ~15 ms apart without waiting for the first click's work.
    const started = performance.now()
    const sent = [mouse('mousePressed', x, y, 1), mouse('mouseReleased', x, y, 1)]
    sent.forEach(promise => promise.catch(() => null)) // rejections are re-raised by Promise.all below
    await pause(15)
    sent.push(mouse('mousePressed', x, y, 2), mouse('mouseReleased', x, y, 2))
    const spread = Math.round(performance.now() - started)
    await Promise.all(sent)
    await until(landed(H), { label: 'HRD landing after double click' })
    await pause(1500) // longer than the 700 ms mock latency: a second login would have finished
    const s = await ev(`(() => { const downs = window.__s1clicks.filter(entry => entry.type === 'pointerdown');
      return { path: location.pathname, user: user(), historyLength: history.length,
        clicks: window.__s1clicks.map(entry => entry.type + ':' + entry.target),
        gap: downs.length > 1 ? Math.round(downs[1].at - downs[0].at) : null,
        alerts: $$('[role="alert"]').map(txt).filter(Boolean) } })()`)
    const log = await navigationLog()
    const shells = await watchHits('shell')
    const alerts = await watchHits('loginAlert')
    const landings = landingsOf(log)
    const pushes = log.filter(([method]) => method === 'pushState')
    const newErrors = b.errors.slice(errorCount)
    ensure(spread <= 30, `the two clicks were dispatched ${spread} ms apart`)
    ensure(s.clicks.filter(entry => entry.startsWith('pointerdown')).length === 2, `page saw ${json(s.clicks)}`)
    ensure(s.path === H.home && s.user === H.name, `ended on ${s.path} as ${s.user}`)
    ensure(json(landings) === json([H.home]), `navigation sequence ${json(log)}`)
    ensure(pushes.length === 0 && s.historyLength === historyBefore, `history grew: ${historyBefore} -> ${s.historyLength}, pushes ${json(pushes)}`)
    ensure(shells?.length === 1, `app shell inserted ${shells?.length} times`)
    ensure(alerts?.length === 0 && s.alerts.length === 0, `error alert observed: ${json([...alerts ?? [], ...s.alerts])}`)
    ensure(newErrors.length === 0, `console errors: ${json(newErrors)}`)
    return `2 clicks dispatched within ${spread} ms (page pointerdown gap ${s.gap} ms); events ${s.clicks.join(', ')}; `
      + `history calls ${json(log)} -> one landing on ${H.home}; shell mounted once; no alert, no console error`
  })

  await check('guest-deeplink-returnto', async () => {
    await load('/employee/history')
    await until(LOGIN_READY, { label: 'guest /employee/history redirected to /login' })
    const returnTo = await ev('history.state?.usr?.returnTo ?? null')
    await recordNavigation()
    await loginForm(E)
    await until(landed(E, '/employee/history', 'Riwayat Absensi'), { label: 'employee lands on /employee/history' })
    const employeeLog = await navigationLog()
    await load('/employee/profile')
    await until(LOGIN_READY, { label: 'guest /employee/profile redirected to /login' })
    const returnTo2 = await ev('history.state?.usr?.returnTo ?? null')
    await recordNavigation()
    await loginForm(H)
    await until(landed(H), { label: 'HRD lands on /admin/monitoring' })
    await pause(300)
    const hrdLog = await navigationLog()
    ensure(json(landingsOf(employeeLog)) === json(['/employee/history']), `employee navigation ${json(employeeLog)}`)
    ensure(json(landingsOf(hrdLog)) === json([H.home]), `HRD navigation ${json(hrdLog)} (returnTo must be ignored without a detour)`)
    return `/employee/history -> /login (returnTo ${returnTo}) -> employee login -> /employee/history; `
      + `/employee/profile -> /login (returnTo ${returnTo2}) -> HRD login -> ${H.home} (no detour: ${json(hrdLog.map(([, path]) => path))})`
  })

  await check('cross-role-403', async () => {
    const forbidden = async (account, path, needle, back) => {
      await watch('leak', { text: needle })
      // Per-frame sample of the top bar title and document.title: shows whether a forbidden
      // title is only inserted (MutationObserver) or also painted.
      await ev(`(() => { const frames = window.__s1frames = [], end = performance.now() + 1200;
        const tick = () => { frames.push(txt($('.app-topbar p')) + ' | ' + document.title); if (performance.now() < end) requestAnimationFrame(tick) };
        requestAnimationFrame(tick); return true })()`)
      await go(path)
      await until(`location.pathname === '/403' && txt($('#page-heading')) === 'Akses ditolak' && !!$('.app-shell')`, { label: `${path} -> /403` })
      await pause(250)
      const hits = await watchHits('leak')
      const s = await ev(`({ title: document.title, user: user(), back: !!visibleByText('main button', ${json(back)}), headings: $$('h1, h2').map(txt),
        painted: window.__s1frames.filter(frame => frame.includes(${json(needle)})).length, frames: window.__s1frames.length })`)
      return { hits, ...s }
    }
    await signIn(E)
    const employee = await forbidden(E, '/admin/employees', 'Master Karyawan', 'Kembali ke Dashboard')
    await shot('forbidden-1440')
    ensure(!employee.hits.some(hit => hit.startsWith('heading')), `"Master Karyawan" rendered as a heading: ${json(employee.hits)}`)
    ensure(employee.back, `button "Kembali ke Dashboard" missing (headings ${json(employee.headings)})`)
    await click(`visibleByText('main button', 'Kembali ke Dashboard')`, 'Kembali ke Dashboard')
    await until(landed(E), { label: 'back to /employee/dashboard' })
    await settleFocus()
    await logoutUi()
    await click(quick(H.quick), H.quick)
    await until(landed(H), { label: 'HRD landing' })
    await settleFocus()
    const hrd = await forbidden(H, '/employee/profile', 'Profil Saya', 'Kembali ke Monitoring Absensi')
    ensure(!hrd.hits.some(hit => hit.startsWith('heading')), `"Profil Saya" rendered as a heading: ${json(hrd.hits)}`)
    ensure(hrd.back, `button "Kembali ke Monitoring Absensi" missing (headings ${json(hrd.headings)})`)
    await click(`visibleByText('main button', 'Kembali ke Monitoring Absensi')`, 'Kembali ke Monitoring Absensi')
    await until(landed(H), { label: 'back to /admin/monitoring' })
    for (const [who, data, needle] of [['employee', employee, 'Master Karyawan'], ['HRD', hrd, 'Profil Saya']]) {
      if (data.hits.length) {
        observations.push(`cross-role-403 (${who}): "${needle}" never became a heading, but was briefly inserted outside headings: ${data.hits.join('; ')}`
          + ` (present in ${data.painted} of ${data.frames} sampled animation frames)`)
      }
    }
    return `employee /admin/employees -> /403 (title "${employee.title}"), back -> dashboard; HRD /employee/profile -> /403, back -> monitoring; `
      + `no forbidden heading; non-heading sightings: employee ${json(employee.hits)} in ${employee.painted}/${employee.frames} frames, `
      + `HRD ${json(hrd.hits)} in ${hrd.painted}/${hrd.frames} frames`
  })

  await check('not-found', async () => {
    const inShell = async (account, back) => {
      await go('/tidak-ada')
      await until(`txt($('#page-heading')) === 'Halaman tidak ditemukan' && !!$('.app-shell') && user() === ${json(account.name)}`, { label: `404 in shell (${account.key})` })
      return ev(`({ path: location.pathname, title: document.title, back: !!visibleByText('main button', ${json(back)}) })`)
    }
    await signIn(H)
    const hrd = await inShell(H, 'Kembali ke Monitoring Absensi')
    await shot('notfound-1440')
    ensure(hrd.path === '/tidak-ada' && hrd.back, `HRD 404 ${json(hrd)}`)
    await click(`visibleByText('main button', 'Kembali ke Monitoring Absensi')`, 'Kembali ke Monitoring Absensi')
    await until(landed(H), { label: 'HRD back to monitoring' })
    await settleFocus()
    await logoutUi()
    await click(quick(E.quick), E.quick)
    await until(landed(E), { label: 'employee landing' })
    await settleFocus()
    const employee = await inShell(E, 'Kembali ke Dashboard')
    ensure(employee.back, `employee 404 ${json(employee)}`)
    await click(`visibleByText('main button', 'Kembali ke Dashboard')`, 'Kembali ke Dashboard')
    await until(landed(E), { label: 'employee back to dashboard' })
    await load('/tidak-ada')
    await until(`txt($('main h1')) === 'Halaman tidak ditemukan' && document.title === 'Halaman tidak ditemukan · Dexa WFH'`, { label: 'guest 404' })
    const guest = await ev(`({ shell: !!$('.app-shell'), user: user(), link: !!visibleByText('main a', 'Ke halaman masuk'), path: location.pathname })`)
    ensure(!guest.shell && !guest.user && guest.link, `guest 404 ${json(guest)}`)
    await shot('notfound-guest-1440')
    await click(`visibleByText('main a', 'Ke halaman masuk')`, 'Ke halaman masuk')
    await until(LOGIN_READY, { label: 'guest 404 link -> /login' })
    return `signed-in 404 inside shell (title "${hrd.title}") with "Kembali ke Monitoring Absensi"/"Kembali ke Dashboard" -> role home; guest 404 standalone with "Ke halaman masuk" -> /login`
  })

  await check('active-menu', async () => {
    const state = () => ev(`(() => {
      const current = $$('#app-sidebar nav a.nav-item[aria-current="page"]');
      return { path: location.pathname, count: current.length, href: current[0]?.getAttribute('href') ?? null, label: txt(current[0]),
        title: document.title, heading: txt($('#page-heading')), focus: document.activeElement?.id ?? null };
    })()`)
    const visits = []
    for (const account of [E, H]) {
      await signIn(account)
      const home = await state()
      ensure(home.count === 1 && home.href === home.path, `${account.key} home: ${json(home)}`)
      visits.push(`${home.path}=${home.label}`)
      for (const [label, path, title] of [...account.menu.slice(1), account.menu[0]]) {
        await click(navLink(label), `menu ${label}`)
        await until(`location.pathname === ${json(path)} && ${headingIs(title)}`, { label: `menu ${label} -> ${path}` })
        await until(`document.activeElement?.id === 'page-heading'`, { timeout: 3000, label: `focus #page-heading after ${label}` })
        const s = await state()
        ensure(s.count === 1 && s.href === path && s.title === `${title} · Dexa WFH`, `after ${label}: ${json(s)}`)
        visits.push(`${s.path}=${s.label}`)
      }
    }
    return `exactly one aria-current link matching the URL on ${visits.join(', ')}; heading focused after each menu click`
  })

  await check('skip-link', async () => {
    await signIn(E)
    // Observed behaviour from the landing focus (#page-heading), kept for the report.
    const natural = []
    for (let index = 0; index < 2; index++) { await b.key('Tab'); natural.push(await describeActive()) }
    // "After load": start sequential focus navigation from the top of the document.
    await ev(`(() => { const body = document.body; body.setAttribute('tabindex', '-1'); body.focus(); body.removeAttribute('tabindex'); return true })()`)
    await b.key('Tab')
    const first = await ev(`(() => { const el = document.activeElement, rect = el.getBoundingClientRect();
      return { skip: el.matches('a.skip-link'), text: txt(el), desc: desc(el), visible: rect.top >= 0 && rect.bottom <= innerHeight && rect.height > 0 } })()`)
    ensure(first.skip, `first Tab focused ${first.desc}, expected a.skip-link`)
    ensure(first.text === 'Lewati ke konten utama', `skip link text "${first.text}"`)
    ensure(first.visible, 'skip link is not visible while focused')
    await b.key('Enter')
    await until(`document.activeElement?.matches('main#main')`, { timeout: 3000, label: 'skip link moves focus to main#main' })
    const hash = await ev('location.hash')
    observations.push(`skip-link: from the landing focus on #page-heading, Tab goes to ${natural[0]} and then ${natural[1]} (focus leaves the document first)`)
    return `first Tab from document start -> a.skip-link "${first.text}" (visible); Enter -> main#main focused${hash ? `, hash ${hash}` : ''}; from #page-heading: Tab -> ${natural.join(' -> ')}`
  })

  await check('drawer-390', async () => {
    await b.viewport(390, 844)
    await signIn(E)
    const initial = await ev(`({ trigger: shown($('#app-menu-trigger')), sidebar: shown($('#app-sidebar')), expanded: $('#app-menu-trigger').getAttribute('aria-expanded') })`)
    ensure(initial.trigger && !initial.sidebar && initial.expanded === 'false', `initial 390 state ${json(initial)}`)
    await click(`$('#app-menu-trigger')`, 'menu trigger')
    await until(`!!$('dialog#app-drawer[open]')`, { label: 'drawer open' })
    const open = await ev(`({ modal: $('dialog#app-drawer').matches(':modal'), expanded: $('#app-menu-trigger').getAttribute('aria-expanded'),
      links: $$('#app-drawer nav a').map(txt), active: desc(document.activeElement) })`)
    ensure(open.modal, 'drawer is not modal')
    ensure(open.expanded === 'true', `aria-expanded is ${open.expanded} while open`)
    await animationsDone('dialog#app-drawer')
    await shot('drawer-390')
    await b.key('Escape')
    await until(`!$('dialog#app-drawer')`, { label: 'drawer closed by Escape' })
    await until(`document.activeElement?.id === 'app-menu-trigger'`, { timeout: 2000, label: 'focus returns to #app-menu-trigger' })
    const closed = await ev(`$('#app-menu-trigger').getAttribute('aria-expanded')`)
    ensure(closed === 'false', `aria-expanded after Escape is ${closed}`)
    await click(`$('#app-menu-trigger')`, 'menu trigger')
    await until(`!!$('dialog#app-drawer[open]')`, { label: 'drawer reopened' })
    await click(navLink('Riwayat Absensi', '#app-drawer'), 'drawer link Riwayat Absensi')
    await until(`location.pathname === '/employee/history' && !$('dialog#app-drawer') && txt($('#page-heading')) === 'Riwayat Absensi'`, { label: 'drawer link navigates and closes' })
    await settleFocus()
    const after = await ev(`({ focus: desc(document.activeElement), expanded: $('#app-menu-trigger').getAttribute('aria-expanded') })`)
    await b.viewport(1440, 900)
    return `modal drawer (focus ${open.active}), aria-expanded true; Escape closes, focus #app-menu-trigger, aria-expanded false; `
      + `link "Riwayat Absensi" -> /employee/history and closes (focus ${after.focus})`
  })

  await check('sidebar-collapse-1440', async () => {
    await b.viewport(1440, 900)
    await signIn(H)
    const TOGGLE = `$$('.app-topbar button').find(el => shown(el) && ['Ciutkan navigasi', 'Perluas navigasi'].includes(el.getAttribute('aria-label')))`
    const state = () => ev(`(() => {
      const toggle = ${TOGGLE};
      return { collapsed: $('.app-shell').hasAttribute('data-collapsed'), width: Math.round($('#app-sidebar').getBoundingClientRect().width * 100) / 100,
        label: toggle?.getAttribute('aria-label'), expanded: toggle?.getAttribute('aria-expanded'),
        items: $$('#app-sidebar .nav-item').map(item => { const span = item.querySelector('span'), rect = span.getBoundingClientRect();
          return { name: txt(item), title: item.getAttribute('title'), hidden: rect.width <= 1 && rect.height <= 1 && getComputedStyle(span).position === 'absolute' } }) };
    })()`)
    const before = await state()
    ensure(!before.collapsed && before.width === 218 && before.label === 'Ciutkan navigasi', `expanded state ${json(before)}`)
    await click(TOGGLE, 'Ciutkan navigasi')
    await until(`$('.app-shell').hasAttribute('data-collapsed')`, { timeout: 3000, label: 'data-collapsed set' })
    const collapsed = await state()
    await click(TOGGLE, 'Perluas navigasi')
    await until(`!$('.app-shell').hasAttribute('data-collapsed')`, { timeout: 3000, label: 'data-collapsed removed' })
    const expanded = await state()
    ensure(collapsed.width === 74, `collapsed sidebar width ${collapsed.width}px`)
    ensure(collapsed.label === 'Perluas navigasi' && collapsed.expanded === 'false', `collapsed toggle ${collapsed.label}/${collapsed.expanded}`)
    ensure(collapsed.items.every(item => item.hidden && item.name && item.title === item.name), `collapsed items ${json(collapsed.items)}`)
    ensure(expanded.width === 218 && expanded.items.every(item => !item.hidden && !item.title), `expanded again ${json(expanded)}`)
    return `218px -> 74px (data-collapsed, labels sr-only, names kept: ${collapsed.items.map(item => item.name).join(', ')}) -> 218px; toggle label Ciutkan/Perluas navigasi`
  })

  await check('logout-cancel', async () => {
    await signIn(E)
    await click(sidebar('Keluar'), 'Keluar (sidebar)')
    await until(`!!logoutDialog()`, { label: 'logout dialog' })
    await attempt(until(`txt(document.activeElement) === 'Batal'`, { timeout: 2000 }))
    const open = await ev(`({ modal: logoutDialog().matches(':modal'), active: desc(document.activeElement), batal: txt(document.activeElement) === 'Batal' })`)
    ensure(open.modal, 'logout dialog is not modal')
    ensure(open.batal, `initial focus on ${open.active}, expected "Batal"`)
    await animationsDone()
    await shot('logout-1440')
    await click(inDialog('Batal'), 'Batal')
    await until(`!logoutDialog()`, { label: 'dialog closed by Batal' })
    await until(`document.activeElement === ${sidebar('Keluar')}`, { timeout: 2000, label: 'focus returns to the "Keluar" trigger' })
    const afterCancel = await ev(`({ user: user(), path: location.pathname })`)
    ensure(afterCancel.user === E.name && afterCancel.path === E.home, `after Batal ${json(afterCancel)}`)
    await click(sidebar('Keluar'), 'Keluar (sidebar)')
    await until(`!!logoutDialog()`, { label: 'logout dialog reopened' })
    await b.key('Escape')
    await until(`!logoutDialog()`, { label: 'dialog closed by Escape' })
    await pause(800)
    const afterEscape = await ev(`({ user: user(), path: location.pathname, active: desc(document.activeElement) })`)
    ensure(afterEscape.user === E.name && afterEscape.path === E.home, `after Escape ${json(afterEscape)}`)
    return `modal dialog, focus "Batal"; Batal closes, still signed in, focus back on Keluar; Escape closes, still signed in (focus ${afterEscape.active})`
  })

  await check('logout-confirm-back', async () => {
    await signIn(E)
    await click(navLink('Riwayat Absensi'), 'menu Riwayat Absensi')
    await until(`location.pathname === '/employee/history'`, { label: 'history entry created' })
    await settleFocus()
    await recordNavigation()
    await click(sidebar('Keluar'), 'Keluar (sidebar)')
    await until(`!!logoutDialog()`, { label: 'logout dialog' })
    await click(inDialog('Keluar'), 'Keluar (dialog)')
    await until(`${LOGIN_READY} && !logoutDialog()`, { label: 'signed out to /login' })
    await attempt(until(`txt($('.login-card [role="status"]')) === ${json(SIGNED_OUT)}`, { timeout: 2000 }))
    await pause(300) // let any follow-up redirect settle before judging the signed-out page
    const out = await ev(`({ status: $('.login-card [role="status"]') ? txt($('.login-card [role="status"]')) : null, usr: history.state?.usr ?? null })`)
    const logoutLog = await navigationLog()
    // Back must never bring private content back. The entry behind the login page (read from
    // the Navigation API before traversing) must be a private URL for this to mean anything.
    const target = await ev(`(() => { const index = navigation.currentEntry.index, entry = navigation.entries()[index - 1];
      return entry ? { index: index - 1, path: new URL(entry.url).pathname } : null })()`)
    ensure(target && /^\/(employee|admin)\//.test(target.path), `no private history entry behind the signed-out page: ${json(target)}`)
    await watch('private', { added: '.app-shell, [data-user-name], #page-heading' })
    await ev('(history.back(), true)')
    await until(`navigation.currentEntry.index === ${target.index}`, { label: `Back traversed to ${target.path}` })
    await until(LOGIN_READY, { label: 'login form after Back' })
    await pause(400)
    const hits = await watchHits('private')
    const s = await ev(`({ path: location.pathname, user: user(), heading: $('#page-heading') ? txt($('#page-heading')) : null,
      form: !!$('#login-email') && !!$('#login-password'), stored: localStorage.getItem(${json(STORAGE_KEY)}) !== null })`)
    const backOk = hits?.length === 0 && !s.user && !s.heading && s.form
    const back = `Back to the private entry ${target.path} -> ${s.path}: ${backOk ? 'login form, no private content observed' : `PRIVATE CONTENT ${json({ hits, ...s })}`}`
    const problems = []
    if (out.status !== SIGNED_OUT) {
      problems.push(`status after logout is ${json(out.status)}, expected "${SIGNED_OUT}" (history calls during logout ${json(logoutLog)}; history.state.usr ${json(out.usr)})`)
    }
    if (!backOk) problems.push(back)
    if (!s.stored) problems.push(`localStorage ${STORAGE_KEY} missing after logout`)
    ensure(problems.length === 0, `${problems.join(' | ')}${backOk ? ` | (${back}; ${STORAGE_KEY} ${s.stored ? 'kept' : 'missing'})` : ''}`)
    return `logout -> /login with "${SIGNED_OUT}"; ${back}; ${STORAGE_KEY} kept`
  })

  await check('reload-memory-session', async () => {
    await signIn(E)
    const before = await storageDigest()
    ensure(before, `${STORAGE_KEY} missing before reload`)
    await ev('(window.__s1doc = true)')
    await b.send('Page.reload')
    await until(`window.__s1doc === undefined && document.readyState !== 'loading'`, { timeout: 15000, label: 'reloaded document' })
    await b.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await until(LOGIN_READY, { timeout: 15000, label: 'reload returns to /login' })
    const after = await storageDigest()
    const s = await ev(`({ path: location.pathname, returnTo: history.state?.usr?.returnTo ?? null })`)
    ensure(after && after.hash === before.hash && after.length === before.length, `${STORAGE_KEY} changed across reload (${before.length} -> ${after?.length} chars)`)
    return `reload on ${E.home} -> ${s.path} (returnTo ${s.returnTo}); ${STORAGE_KEY} byte-identical (${before.length} chars, sha256 ${String(before.hash).slice(0, 12)}…)`
  })

  await check('switch-role-same-tab', async () => {
    await signIn(E)
    await openDemo()
    await selectScenario('LATE')
    await closeDemo()
    await logoutUi()
    await click(quick(H.quick), H.quick)
    await until(landed(H), { label: 'HRD landing' })
    await settleFocus()
    await openDemo()
    const label = await ev(`txt($('[data-demo-scenario]'))`)
    await selectScenario('ON_TIME')
    const reset = await ev(`txt($('[data-demo-scenario]'))`)
    await closeDemo()
    ensure(label === 'Skenario aktif: Terlambat', `after switching to HRD the panel shows "${label}"`)
    return `employee chose LATE, logout, quick HRD -> "${label}"; reset to "${reset}"`
  })

  await check('demo-popover-1440', async () => {
    await b.viewport(1440, 900)
    await signIn(H)
    await click(sidebar('Mode demo'), 'Mode demo (sidebar)')
    await until(`!!$('dialog#demo-controls[open]') && /WIB$/.test(txt($('[data-demo-clock]')))`, { label: 'Mode demo popover' })
    await animationsDone('dialog#demo-controls')
    const s = await ev(`(() => { const dialog = $('dialog#demo-controls'), rect = dialog.getBoundingClientRect(), side = $('#app-sidebar').getBoundingClientRect();
      return { modal: dialog.matches(':modal'), left: Math.round(rect.left), sidebarRight: Math.round(side.right), bottom: Math.round(rect.bottom), innerHeight,
        scenario: txt($('[data-demo-scenario]')), clock: txt($('[data-demo-clock]')), expanded: ${sidebar('Mode demo')}?.getAttribute('aria-expanded') } })()`)
    ensure(!s.modal, 'Mode demo is modal at 1440px')
    ensure(s.left >= s.sidebarRight, `popover left ${s.left}px overlaps the sidebar (right ${s.sidebarRight}px)`)
    ensure(/^Skenario aktif: \S/.test(s.scenario), `scenario label "${s.scenario}"`)
    ensure(/WIB$/.test(s.clock), `clock "${s.clock}"`)
    await until(`txt($('[data-demo-clock]')) !== ${json(s.clock)} && /WIB$/.test(txt($('[data-demo-clock]')))`, { timeout: 2500, label: 'clock advances within 2.5 s' })
    const later = await ev(`txt($('[data-demo-clock]'))`)
    await shot('demo-popover-1440')
    await b.key('Escape')
    await until(`!$('dialog#demo-controls')`, { label: 'Escape closes Mode demo' })
    await until(`document.activeElement === ${sidebar('Mode demo')}`, { timeout: 2000, label: 'focus returns to "Mode demo"' })
    await click(sidebar('Mode demo'), 'Mode demo (open)')
    await until(`!!$('dialog#demo-controls[open]')`, { label: 'Mode demo reopened' })
    await click(sidebar('Mode demo'), 'Mode demo (toggle close)')
    await until(`!$('dialog#demo-controls')`, { timeout: 3000, label: 'trigger click closes Mode demo' })
    return `non-modal at x=${s.left}px (sidebar ends ${s.sidebarRight}px), bottom ${s.bottom}/${s.innerHeight}, aria-expanded ${s.expanded}; "${s.scenario}"; `
      + `clock "${s.clock}" -> "${later}"; Escape closes, focus on Mode demo; trigger toggles closed`
  })

  await check('demo-sheet-390', async () => {
    await b.viewport(390, 844)
    await signIn(E)
    await click(`$('#app-menu-trigger')`, 'menu trigger')
    await until(`!!$('dialog#app-drawer[open]')`, { label: 'drawer open' })
    await click(`visibleByText('#app-drawer button', 'Mode demo')`, 'Mode demo (drawer)')
    await until(`!!$('dialog#demo-controls[open]') && !$('dialog#app-drawer') && /WIB$/.test(txt($('[data-demo-clock]')))`, { label: 'Mode demo sheet' })
    await animationsDone('dialog#demo-controls')
    const s = await ev(`(() => { const dialog = $('dialog#demo-controls'), rect = dialog.getBoundingClientRect();
      return { modal: dialog.matches(':modal'), top: Math.round(rect.top), bottom: Math.round(rect.bottom * 100) / 100, left: Math.round(rect.left),
        width: Math.round(rect.width), innerHeight, innerWidth, scenario: txt($('[data-demo-scenario]')) } })()`)
    ensure(s.modal, 'Mode demo is not modal at 390px')
    ensure(Math.abs(s.bottom - s.innerHeight) <= 1, `sheet bottom ${s.bottom}px, viewport ${s.innerHeight}px`)
    await shot('demo-sheet-390')
    await b.key('Escape')
    await until(`!$('dialog#demo-controls')`, { label: 'Escape closes the sheet' })
    const focus = await describeActive()
    await b.viewport(1440, 900)
    return `modal bottom sheet ${s.left},${s.top} ${s.width}px wide, bottom ${s.bottom}=${s.innerHeight}; Escape closes (focus ${focus})`
  })

  await check('six-presets', async () => {
    await signIn(H)
    await openDemo()
    const seen = []
    // Problem with a clock text, or null when it shows the expected anchor (REAL: WIB now ±1 min).
    const clockProblem = (scenario, clock) => {
      const time = /(\d{2})\.(\d{2})\.(\d{2}) WIB$/.exec(clock)
      if (!time) return `clock "${clock}" has no hh.mm.ss WIB`
      if (!scenario.real) {
        return clock.startsWith(scenario.day) && `${time[1]}.${time[2]}` === scenario.time ? null
          : `clock "${clock}", expected ${scenario.day} … ${scenario.time}.ss WIB`
      }
      const now = new Date()
      const day = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now)
      const [hour, minute] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number)
      const drift = Math.abs(((Number(time[1]) * 60 + Number(time[2])) - (hour * 60 + minute) + 720 + 1440) % 1440 - 720)
      return clock.startsWith(day) && drift <= 1 ? null
        : `clock "${clock}" vs WIB now ${day} ${String(hour).padStart(2, '0')}.${String(minute).padStart(2, '0')}`
    }
    for (const value of ['BEFORE_OPEN', 'LATE', 'CLOSED', 'WEEKEND', 'REAL', 'ON_TIME']) {
      const scenario = SCENARIOS[value]
      await selectScenario(value)
      // The label switches with the new snapshot; the clock re-ticks from it one effect later.
      let s, problem
      for (const end = performance.now() + 3000; ;) {
        s = await ev(`({ label: txt($('[data-demo-scenario]')), clock: txt($('[data-demo-clock]')),
          checked: $('input[name="demo-scenario"]:checked')?.value ?? null, user: user(), path: location.pathname })`)
        problem = clockProblem(scenario, s.clock)
        if (!problem || performance.now() > end) break
        await pause(100)
      }
      ensure(s.label === `Skenario aktif: ${scenario.label}`, `${value}: label "${s.label}"`)
      ensure(s.checked === value, `${value}: checked radio ${s.checked}`)
      ensure(s.user === H.name && s.path === H.home, `${value}: session lost (${s.path}, ${s.user})`)
      ensure(!problem, `${value}: ${problem}`)
      seen.push(`${value} "${s.clock}"`)
    }
    await closeDemo()
    return `${seen.join('; ')}; stayed signed in as ${H.name}`
  })

  await check('failure-and-retry', async () => {
    await signIn(E)
    await openDemo()
    await setFailure(true)
    await closeDemo()
    await logoutUi()
    const OUTCOME = `(() => {
      if (${landed(E)}) return 'landed';
      if ($('.login-card form[aria-busy="true"]')) return null;
      const alert = txt($('.login-card form [role="alert"]'));
      if (!alert) return null;
      if (alert.startsWith(${json(NETWORK_ERROR)}) && visibleByText('.login-card form [role="alert"] button', 'Coba lagi')) return 'network';
      return 'other: ' + alert;
    })()`
    let attempts = 0, landings = 0, outcome = null
    while (attempts < 60) {
      attempts++
      await loginForm(E)
      outcome = await until(OUTCOME, { timeout: 10000, label: `login attempt ${attempts} outcome` })
      if (outcome === 'network') break
      ensure(outcome === 'landed', `unexpected login outcome with simulated failure on: ${outcome}`)
      landings++
      await settleFocus()
      await logoutUi() // logout is exempt from simulated failure
    }
    if (outcome !== 'network') throw new NotRun(`no simulated network error in ${attempts} manual login attempts (20% each)`)
    const retryFocus = await attempt(until(`txt(document.activeElement) === 'Coba lagi'`, { timeout: 1500 }).then(() => true), false)
    let retries = 0
    while (retries < 40) {
      retries++
      await click(`visibleByText('.login-card form [role="alert"] button', 'Coba lagi')`, 'Coba lagi')
      // !! keeps the result serializable: a matched <form> cannot be returned by value (React's
      // cyclic expando props), and until() would swallow that CDP error as "not yet". Without it
      // a retry that hits the simulated failure again (20%) timed out here.
      await until(`!!($('.login-card form[aria-busy="true"]') || !txt($('.login-card form [role="alert"]')) || (${landed(E)}))`, { timeout: 3000, label: 'retry started' })
      outcome = await until(OUTCOME, { timeout: 10000, label: `retry ${retries} outcome` })
      if (outcome === 'landed') break
      ensure(outcome === 'network', `unexpected retry outcome: ${outcome}`)
    }
    ensure(outcome === 'landed', `"Coba lagi" did not succeed in ${retries} tries`)
    await settleFocus()
    await openDemo()
    const stillOn = await ev(`${FAILURE_INPUT}?.checked`)
    await setFailure(false)
    await closeDemo()
    const banner = await ev(`$$('.app-content > [role="alert"]').map(txt).filter(Boolean)`)
    if (banner.length) observations.push(`failure-and-retry: session refresh banner shown: ${banner.join(' | ')}`)
    ensure(stillOn === true, `failure toggle was ${stillOn} when Mode demo reopened`)
    return `failure on; logout ok; ${attempts} login attempt(s) (${landings} succeeded + logged out) until network error with "Coba lagi"`
      + ` (focus on retry: ${retryFocus}); ${retries} retry click(s) -> dashboard; Mode demo reopened and failure switched off`
  })

  await check('reset-active-scenario', async () => {
    await signIn(E)
    await openDemo()
    const scenario = (await ev(`txt($('[data-demo-scenario]'))`)).replace('Skenario aktif: ', '')
    const RESET = `visibleByText('dialog#demo-controls button', 'Reset skenario aktif')`
    await click(RESET, 'Reset skenario aktif')
    await until(`!!visibleByText('dialog#demo-controls button', 'Batal reset') && !!visibleByText('dialog#demo-controls button', 'Ya, reset skenario')`, { label: 'reset confirmation' })
    const confirmFocus = await attempt(until(`txt(document.activeElement) === 'Batal reset'`, { timeout: 1500 }).then(() => true), false)
    await click(`visibleByText('dialog#demo-controls button', 'Batal reset')`, 'Batal reset')
    await until(`!!${RESET}`, { label: 'Batal reset restores the reset button' })
    await click(RESET, 'Reset skenario aktif')
    await until(`!!visibleByText('dialog#demo-controls button', 'Ya, reset skenario')`, { label: 'reset confirmation again' })
    await click(`visibleByText('dialog#demo-controls button', 'Ya, reset skenario')`, 'Ya, reset skenario')
    await until(`!$('dialog#demo-controls[aria-busy="true"]') && ${DEMO_STATUS} === ${json(`Data skenario ${scenario} dikembalikan ke awal.`)}`, { timeout: 15000, label: 'reset status message' })
    const s = await ev(`({ status: ${DEMO_STATUS}, user: user(), path: location.pathname, focus: desc(document.activeElement) })`)
    await closeDemo()
    ensure(s.user === E.name && s.path === E.home, `session after reset ${json(s)}`)
    return `"Reset skenario aktif" -> "Batal reset" (focused: ${confirmFocus}) / "Ya, reset skenario" -> status "${s.status}"; still signed in as ${s.user} (focus ${s.focus})`
  })

  await check('reduced-motion', async () => {
    const READ = `(() => {
      const card = $('.login-card'), image = $('.deka-peek img');
      if (!card || !image) return null;
      const cardStyle = getComputedStyle(card), imageStyle = getComputedStyle(image);
      return { reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, card: [cardStyle.animationName, cardStyle.animationDuration],
        image: [imageStyle.animationName, imageStyle.animationDuration], opacity: cardStyle.opacity };
    })()`
    const still = ([name, duration]) => name === 'none' || duration === '0s'
    await b.viewport(1440, 900)
    let reduced
    try {
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
      reduced = await load('/login', READ, { interval: 10 }) // first read as soon as the card exists
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [] })
    }
    await load('/login')
    const normal = await until(READ, { label: 'login card with default motion' })
    ensure(reduced.reduce, 'prefers-reduced-motion emulation not applied')
    ensure(still(reduced.card) && still(reduced.image), `animations under reduce: card ${reduced.card.join(' ')}, Deka ${reduced.image.join(' ')}`)
    ensure(reduced.opacity === '1', `card opacity at first paint ${reduced.opacity}`)
    return `reduce: card ${reduced.card.join(' ')}, Deka ${reduced.image.join(' ')}, opacity ${reduced.opacity} at first read; default: card ${normal.card.join(' ')}, Deka ${normal.image.join(' ')}`
  })

  await check('short-viewport', async () => {
    const reach = (finder, label) => ev(`(() => {
      const el = ${finder};
      if (!el) return { label: ${json(label)}, found: false };
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const rect = el.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2, hit = document.elementFromPoint(x, y);
      return { label: ${json(label)}, found: true, inView: rect.top >= 0 && rect.bottom <= innerHeight + 0.5 && rect.left >= 0 && rect.right <= innerWidth + 0.5,
        hit: !!hit && (hit === el || el.contains(hit)), scrollY: Math.round(scrollY), scrollHeight: document.scrollingElement.scrollHeight, innerHeight };
    })()`)
    const notes = []
    for (const [width, height] of [[390, 560], [1440, 600]]) {
      await b.viewport(width, height)
      await load('/login')
      await animationsDone()
      for (const [finder, label] of [[SUBMIT, 'Masuk'], [quick('Akun Karyawan'), 'Akun Karyawan'], [quick('Akun HRD'), 'Akun HRD']]) {
        const r = await reach(finder, label)
        ensure(r.found && r.inView && r.hit, `${width}x${height} ${label}: ${json(r)}`)
        notes.push(`${width}x${height} ${label} scrollY ${r.scrollY}/${r.scrollHeight - r.innerHeight}`)
      }
      await ev('(scrollTo(0, 0), true)')
    }
    await click(quick(E.quick), E.quick)
    await until(landed(E), { label: 'employee landing at 1440x600' })
    await settleFocus()
    const logout = await reach(sidebar('Keluar'), 'Keluar (sidebar)')
    const sidebarBox = await ev(`(() => { const side = $('#app-sidebar'); return { scrollHeight: side.scrollHeight, clientHeight: side.clientHeight, overflowY: getComputedStyle(side).overflowY } })()`)
    ensure(logout.found && logout.inView && logout.hit, `1440x600 sidebar Keluar: ${json(logout)}`)
    await b.viewport(1440, 900)
    return `${notes.join('; ')}; signed in 1440x600 sidebar "Keluar" reachable (sidebar ${sidebarBox.scrollHeight}/${sidebarBox.clientHeight}px, overflow-y ${sidebarBox.overflowY})`
  })

  await check('overflow', async () => {
    const seen = []
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await b.viewport(width, height)
      await load('/login')
      const info = await widthInfo()
      ensure(noOverflow(info), `login ${width}: ${json(info)}`)
      seen.push(`login ${width}: ${info.scrollWidth}/${info.innerWidth}`)
    }
    for (const account of [E, H]) {
      await b.viewport(1440, 900)
      await signIn(account)
      for (const [width, height] of [[1440, 900], [390, 844]]) {
        await b.viewport(width, height)
        await frame()
        const info = await widthInfo()
        await shot(`${account.key}-${width}`)
        ensure(noOverflow(info), `${account.key} shell ${width}: ${json(info)}`)
        seen.push(`${account.key} ${width}: ${info.scrollWidth}/${info.innerWidth}`)
      }
    }
    await b.viewport(1440, 900)
    return seen.join(', ')
  })

  await check('console-clean', async () => {
    ensure(b.errors.length === 0, `${b.errors.length} console error(s)/exception(s)/HTTP>=400: ${json(b.errors.slice(0, 5))}`)
    return `no exceptions, console.error or HTTP >= 400 across ${b.requests.length} requests`
  })
}

// ---------------------------------------------------------------------------------------------
// Production preview (mock, DEV false) and HTTP preview: reduced lists.
async function productionChecks() {
  await check('production-login-clean', async () => {
    await b.viewport(1440, 900)
    await load('/login')
    await until(LOGIN_READY, { label: 'login page' })
    const leaks = await ev(`${json(DEMO_TEXT)}.filter(text => document.documentElement.textContent.includes(text))`)
    ensure(leaks.length === 0, `demo text present: ${json(leaks)}`)
    await animationsDone()
    await shot('production-login-1440')
    await b.viewport(390, 844)
    await frame()
    await animationsDone()
    await shot('production-login-390')
    await b.viewport(1440, 900)
    return 'login without "Akun Karyawan", "Akun HRD", "Mode demo" or the demo separator'
  })
  await check('production-manual-login', async () => {
    await load('/login')
    await loginForm(E)
    await until(landed(E), { label: 'employee dashboard via manual login' })
    await settleFocus()
    const s = await ev(`({ demo: document.documentElement.textContent.includes('Mode demo'), button: !!visibleByText('button', 'Mode demo'), title: document.title })`)
    ensure(!s.demo && !s.button, 'shell shows "Mode demo"')
    await shot('production-employee-1440')
    return `manual login -> ${E.home} as ${E.name} ("${s.title}"); no "Mode demo" in the shell`
  })
  await check('production-overflow', async () => {
    const seen = []
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await b.viewport(width, height)
      await load('/login')
      const info = await widthInfo()
      ensure(noOverflow(info), `login ${width}: ${json(info)}`)
      seen.push(`login ${width}: ${info.scrollWidth}/${info.innerWidth}`)
    }
    await b.viewport(1440, 900)
    await signIn(E)
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await b.viewport(width, height)
      await frame()
      const info = await widthInfo()
      ensure(noOverflow(info), `employee shell ${width}: ${json(info)}`)
      seen.push(`employee ${width}: ${info.scrollWidth}/${info.innerWidth}`)
    }
    await b.viewport(1440, 900)
    return seen.join(', ')
  })
  await check('production-no-dev-chunks', async () => {
    const bad = b.requests.filter(url => /DemoControls|Foundation/.test(url))
    ensure(bad.length === 0, `dev-only chunks requested: ${json(bad)}`)
    return `no DemoControls/Foundation request among ${b.requests.length} requests`
  })
  await check('console-clean', async () => {
    ensure(b.errors.length === 0, `${b.errors.length} console error(s)/exception(s)/HTTP>=400: ${json(b.errors.slice(0, 5))}`)
    return 'no exceptions, console.error or HTTP >= 400'
  })
}

async function httpChecks() {
  await check('http-error-screen', async () => {
    const seen = []
    for (const path of ['/', '/login', '/employee/dashboard']) {
      await b.viewport(1440, 900)
      await load(path)
      await until(`txt($('main h1')) === 'Layanan belum tersedia'`, { label: `explicit error screen at ${path}` })
      const s = await ev(`({ path: location.pathname, retry: !!visibleByText('button', 'Coba lagi'), form: !!$('form, #login-email, #login-password'),
        welcome: document.documentElement.textContent.includes('Masuk ke Absensi WFH'), shell: !!$('.app-shell'), user: user(),
        demo: ${json(DEMO_TEXT)}.filter(text => document.documentElement.textContent.includes(text)), title: document.title, alert: txt($('main [role="alert"]')) })`)
      ensure(s.retry, `${path}: no "Coba lagi" button`)
      ensure(!s.form && !s.welcome, `${path}: login form shown`)
      ensure(!s.shell && !s.user, `${path}: private shell shown`)
      ensure(s.demo.length === 0, `${path}: demo text ${json(s.demo)}`)
      seen.push(`${path} -> "${s.title}"`)
      if (path === '/') {
        await shot('http-1440')
        await b.viewport(390, 844)
        await frame()
        await shot('http-390')
        await b.viewport(1440, 900)
      }
    }
    await click(`visibleByText('button', 'Coba lagi')`, 'Coba lagi')
    await pause(500)
    await until(`txt($('main h1')) === 'Layanan belum tersedia' && !$('main [aria-busy="true"]') && !!visibleByText('button', 'Coba lagi')`, { label: 'still the error screen after retry' })
    return `${seen.join(', ')}; "Coba lagi" keeps the explicit error screen; no login form, shell or demo text`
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
    // In this build every API call is expected to answer 501; any other entry is a failure.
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
try {
  b = await browserSession('s1')
} catch (error) {
  console.error(`Sesi browser gagal dimulai: ${error.message}`)
  process.exit(2)
}
// Failure screenshots of an earlier run of this mode would be misleading next to a new report.
for (const file of readdirSync(b.output)) if (file.startsWith(`fail-${mode}-`) && file.endsWith('.png')) rmSync(`${b.output}\\${file}`, { force: true })
console.log(`S1 browser check · ${mode} · ${base}`)
try {
  browserVersion = (await b.send('Browser.getVersion')).product
  await b.viewport(1440, 900)
  if (mode === 'dev') await devChecks()
  else if (mode === 'production') await productionChecks()
  else await httpChecks()
} catch (error) {
  fatal = String(error?.stack ?? error)
} finally {
  await attempt(b.close())
}

const count = status => results.filter(entry => entry.status === status).length
const report = {
  mode, baseUrl: base, browser: browserVersion, node: process.version,
  startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(),
  summary: { pass: count('PASS'), fail: count('FAIL'), notRun: count('NOT_RUN'), fatal },
  checks: results, observations, screenshots, consoleErrors: b.errors,
  requestCount: b.requests.length, requests: [...new Set(b.requests)],
}
const reportFile = `${b.output}\\${mode}-report.json`
writeFileSync(reportFile, redact(JSON.stringify(report, null, 2)))
console.log(redact(`\n${report.summary.pass} PASS, ${report.summary.fail} FAIL, ${report.summary.notRun} NOT_RUN${fatal ? `, fatal: ${fatal}` : ''}`))
for (const line of observations) console.log(redact(`note: ${line}`))
console.log(`report: ${reportFile}`)
process.exit(report.summary.fail || fatal ? 1 : 0)
