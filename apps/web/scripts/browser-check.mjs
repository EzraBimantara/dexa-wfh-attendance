import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Uses installed Edge and native Node WebSocket; no browser-test dependency.
// Node 20: node --experimental-websocket scripts/browser-check.mjs
// S1 moved the S0 foundation page to a DEV-only route; normal entry is now the app flow.
const url = process.argv[2] ?? 'http://127.0.0.1:5173/__dev/foundation'
const production = process.argv.includes('--production')
const httpMode = process.argv.includes('--http')
const edgePath = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
assert.ok(existsSync(edgePath), 'Edge tidak ditemukan; set EDGE_PATH bila berbeda.')
const output = resolve('.browser-artifacts')
mkdirSync(output, { recursive: true })
const port = 9327
const browser = spawn(edgePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, `--user-data-dir=${output}/edge-${Date.now()}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' })
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
let socket
try {
  let target
  for (let count = 0; count < 60; count++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item => item.type === 'page') } catch { /* Await browser startup. */ }
    if (target) break
    await pause(250)
  }
  assert.ok(target, 'Edge debugging endpoint tidak tersedia.')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let id = 0
  const pending = new Map()
  const errors = [], requests = []
  socket.onmessage = event => {
    const data = JSON.parse(event.data)
    if (data.id) {
      const handler = pending.get(data.id)
      if (handler) {
        clearTimeout(handler.timer)
        pending.delete(data.id)
        if (data.error) handler.reject(data.error)
        else handler.resolve(data.result)
      }
    }
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.text)
    if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') errors.push(data.params.args.map(arg => arg.value ?? arg.description).join(' '))
    if (data.method === 'Network.requestWillBeSent' && /^https?:/.test(data.params.request.url)) requests.push(data.params.request.url)
    if (data.method === 'Network.responseReceived' && data.params.response.status >= 400) errors.push(`${data.params.response.status}: ${data.params.response.url}`)
  }
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const next = ++id
      const timer = setTimeout(() => { pending.delete(next); reject(new Error(`CDP timeout: ${method}`)) }, 15000)
      pending.set(next, { resolve, reject, timer })
      socket.send(JSON.stringify({ id: next, method, params }))
    })
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
    return result.result.value
  }
  async function ready() {
    for (let index = 0; index < 100; index++) {
      if (await evaluate(`!!document.querySelector('${production ? 'h1' : '#sample-name'}')`)) {
        await evaluate('document.fonts.ready.then(() => true)')
        return
      }
      await pause(100)
    }
    console.error(JSON.stringify({ errors, requests, page: await evaluate('document.body.innerText'), location: await evaluate('location.href') }, null, 2))
    throw new Error('Aplikasi tidak siap dalam 10 detik.')
  }
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Page.enable')
  await send('Page.navigate', { url })
  await ready()
  const checks = []
  for (const width of [390, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false })
    await pause(150)
    const dimensions = await evaluate(`({ width: innerWidth, scroll: document.documentElement.scrollWidth,
      font: getComputedStyle(document.body).fontFamily, loaded: document.fonts.check('16px "Plus Jakarta Sans"'),
      theme: document.querySelector('meta[name="theme-color"]').content })`)
    assert.equal(dimensions.width, width)
    assert.ok(dimensions.scroll <= width, `Overflow pada ${width}px`)
    assert.ok(dimensions.font.includes('Plus Jakarta Sans'))
    assert.equal(dimensions.loaded, true)
    assert.equal(dimensions.theme, '#DF3131')
    if (!production) {
      const styles = await evaluate(`(() => {
        const css = selector => getComputedStyle(document.querySelector(selector));
        return { title: css('h1').fontSize, time: css('.text-time').fontSize, nums: css('.text-time').fontVariantNumeric,
          clock: css('.bg-clock').backgroundColor, padding: css('.p-clock').padding,
          green: css('.bg-chart-present').backgroundColor, sienna: css('.bg-chart-late').backgroundColor,
          stripe: css('.bg-chart-today').backgroundImage,
          emptyBg: css('.bg-tanpa-catatan').backgroundColor, emptyFg: css('.text-tanpa-catatan-fg').color };
      })()`)
      assert.equal(styles.title, width === 390 ? '26px' : '32px')
      assert.equal(styles.padding, width === 390 ? '20px' : '28px')
      assert.equal(styles.clock, 'rgb(15, 23, 42)')
      assert.equal(styles.nums, 'tabular-nums')
      assert.equal(styles.green, 'rgb(22, 163, 74)')
      assert.equal(styles.sienna, 'rgb(212, 147, 65)')
      assert.ok(styles.stripe.includes('repeating-linear-gradient'))
      assert.equal(styles.emptyBg, 'rgb(241, 245, 249)')
      assert.equal(styles.emptyFg, 'rgb(71, 85, 105)')
      checks.push({ width, dimensions, styles })
    } else checks.push({ width, dimensions })
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
    writeFileSync(`${output}/${production ? httpMode ? 'http' : 'production' : 'dev'}-${width}.png`, Buffer.from(screenshot.data, 'base64'))
  }
  const icons = await evaluate(`Promise.all([...document.querySelectorAll('link[rel*="icon"]')].map(async link => ({ href: link.href, status: (await fetch(link.href)).status })))`)
  assert.equal(icons.length, 5)
  icons.forEach(icon => assert.equal(icon.status, 200))
  assert.ok(requests.some(request => request.includes('.woff2')), 'Font harus dimuat dari file lokal.')
  const beforeReload = await evaluate(`localStorage.getItem('dexa.wfh.mock.v1')`)
  if (httpMode) {
    assert.equal(beforeReload, null)
    assert.equal(requests.some(request => /\/mock(?:\/|-)|\/seed[.-]/.test(request)), false)
  } else {
    assert.ok(beforeReload)
    const envelope = JSON.parse(beforeReload)
    const data = envelope.scenarios[production ? 'REAL' : 'ON_TIME']
    assert.equal(data.employees.length, 17)
    assert.equal(new Set(data.records.map(record => record.employeeId + record.date)).size, data.records.length)
    assert.equal(/"(?:session|password|token|photo|latitude|longitude)"/.test(beforeReload), false)
  }
  if (!production) {
    const previousDocument = await evaluate('performance.timeOrigin')
    await send('Page.reload')
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate('performance.timeOrigin') !== previousDocument) break
      await pause(50)
    }
    await ready()
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.equal(await evaluate(`localStorage.getItem('dexa.wfh.mock.v1')`), beforeReload)
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    const focus = await evaluate(`({ text: document.activeElement.textContent, outline: getComputedStyle(document.activeElement).outlineColor,
      style: getComputedStyle(document.activeElement).outlineStyle, shadow: getComputedStyle(document.activeElement).boxShadow })`)
    assert.equal(focus.text, 'Periksa focus')
    assert.equal(focus.outline, 'rgb(51, 65, 85)')
    assert.equal(focus.style, 'solid')
    assert.ok(focus.shadow.includes('rgb(255, 255, 255)'))
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.ok((await evaluate(`document.querySelector('[role="status"]').textContent`)).includes('dapat diakses'))
    const locked = await evaluate(`(() => { const buttons = [...document.querySelectorAll('button')].filter(button => ['Nonaktif','Memproses'].includes(button.textContent));
      buttons.forEach(button => button.click()); return buttons.map(button => ({ disabled: button.disabled, busy: button.getAttribute('aria-busy') })); })()`)
    assert.deepEqual(locked.map(button => button.disabled), [true, true])
    assert.equal(locked[1].busy, 'true')
    assert.equal((await evaluate('document.body.textContent')).includes('ERROR:'), false)
    const field = await evaluate(`(() => { const element = document.querySelector('#sample-error'); return { label: element.labels[0].textContent,
      invalid: element.getAttribute('aria-invalid'), described: document.getElementById(element.getAttribute('aria-describedby')).textContent }; })()`)
    assert.equal(field.invalid, 'true')
    assert.ok(field.described.includes('wajib'))
    assert.ok(field.label.includes('Contoh validasi'))
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    assert.equal(await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--duration-base').trim()`), '0ms')
    checks.push({ focus, locked, field, reloadStable: true, reducedMotion: true })
  } else {
    assert.equal(await evaluate('document.body.textContent.includes("Fondasi antarmuka")'), false)
    assert.equal(await evaluate('document.body.textContent.includes("Mode demo")'), false)
    assert.equal(requests.some(request => request.includes('Foundation')), false)
  }
  assert.deepEqual(errors, [])
  const report = { url, production, httpMode, checks, icons, consoleErrors: errors, requests }
  const reportFile = `${output}/${production ? httpMode ? 'http' : 'production' : 'dev'}-report.json`
  writeFileSync(reportFile, JSON.stringify(report, null, 2))
  console.log(`Browser checks PASS: ${reportFile}`)
  await send('Browser.close')
} finally {
  socket?.close()
  browser.kill()
}
