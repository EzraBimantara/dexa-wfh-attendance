import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
// Errors that only mean "the page is between documents"; polling may retry them.
const transient = /context was destroyed|Cannot find context|Inspected target navigated|Execution context|Target closed/i
const endpointBusy = async port => {
  try { return (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) })).ok } catch { return false }
}

// options.port lets parallel sessions use distinct debugging ports (default 9331, as in S1);
// options.args adds Edge flags, e.g. --use-fake-device-for-media-stream for camera checks.
export async function browserSession(name = 's1', options = {}) {
  const output = resolve('.browser-artifacts', name)
  mkdirSync(output, { recursive: true })
  const port = options.port ?? 9331
  const extraArgs = options.args ?? []
  // Never attach to a browser this process did not start: wait until the port is free.
  for (let attempt = 0; await endpointBusy(port); attempt++) {
    if (attempt >= 60) throw new Error(`Port ${port} masih dipakai browser lain; sesi tidak dimulai.`)
    await pause(1000)
  }
  // The port is free, so no session browser still uses an older profile of this session name.
  for (const entry of readdirSync(output)) {
    if (entry.startsWith('profile-')) try { rmSync(`${output}/${entry}`, { recursive: true, force: true }) } catch { /* Best effort. */ }
  }
  const profile = `${output}/profile-${Date.now()}`
  const browser = spawn(process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`, ...extraArgs, 'about:blank'], { windowsHide: true, stdio: 'ignore' })
  const exited = new Promise(resolve => browser.once('exit', resolve))
  let socket
  try {
    let target
    for (let attempt = 0; attempt < 80; attempt++) {
      if (browser.exitCode !== null) throw new Error(`Edge berhenti saat start (exit ${browser.exitCode}).`)
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item => item.type === 'page') } catch { /* Wait for Edge. */ }
      if (target) break
      await pause(150)
    }
    if (!target) throw new Error('Edge debugging endpoint tidak tersedia.')
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
    let sequence = 0
    const pending = new Map(), errors = [], requests = []
    socket.onmessage = event => {
      const message = JSON.parse(event.data)
      if (message.id) {
        const handler = pending.get(message.id)
        if (handler) {
          clearTimeout(handler.timer); pending.delete(message.id)
          if (message.error) handler.reject(Object.assign(new Error(message.error.message ?? 'CDP error'), message.error))
          else handler.resolve(message.result)
        }
      }
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(message.params.args.map(arg => arg.value ?? arg.description).join(' '))
      if (message.method === 'Network.requestWillBeSent' && /^https?:/.test(message.params.request.url)) requests.push(message.params.request.url)
      if (message.method === 'Network.responseReceived' && message.params.response.status >= 400) errors.push(`${message.params.response.status}: ${message.params.response.url}`)
    }
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)) }, 15000)
      pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      return result.result.value
    }
    const waitFor = async (expression, timeout = 12000) => {
      const end = performance.now() + timeout
      let last
      while (performance.now() < end) {
        try {
          if (await evaluate(expression)) return
        } catch (error) {
          // A navigation can destroy the context mid-poll; anything else is a real failure.
          if (!transient.test(String(error?.message ?? error))) throw error
          last = error
        }
        await pause(80)
      }
      throw new Error(`Browser condition timed out: ${expression}${last ? ` (last error: ${last.message})` : ''}`)
    }
    await send('Runtime.enable'); await send('Network.enable'); await send('Page.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    return {
      output, errors, requests, send, evaluate, waitFor,
      async navigate(url) { await send('Page.navigate', { url }) },
      async viewport(width, height = 1000) { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }) },
      async screenshot(name) {
        await evaluate('document.fonts.ready.then(() => true)'); await pause(350)
        // Viewport capture only: captureBeyondViewport briefly resizes the page (to 1x1 in
        // headless Edge), which fires media-query changes and can close breakpoint-bound UI.
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
        writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'))
      },
      async key(key, code = key, windowsVirtualKeyCode = key === 'Tab' ? 9 : key === 'Enter' ? 13 : key === 'Escape' ? 27 : 32, shiftKey = false) {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers: shiftKey ? 8 : 0, ...(key === 'Enter' ? { text: '\r' } : {}) })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers: shiftKey ? 8 : 0 })
        await pause(50)
      },
      async close() {
        try { await send('Browser.close') } catch { /* Edge may already be gone. */ } finally {
          socket.close()
          if (browser.exitCode === null) await Promise.race([exited, pause(5000)])
          browser.kill()
          // Best effort: drop this session's own profile; screenshots and reports stay.
          try { rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch { /* Locked files are harmless. */ }
        }
      },
    }
  } catch (error) { socket?.close(); browser.kill(); throw error }
}
