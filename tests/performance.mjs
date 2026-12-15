// Run against the production preview on localhost:1420. Use the same machine
// and display for comparisons. Frame times are diagnostic, not CI thresholds.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

function fixture() {
  window.isTauri = true
  window.inputFrames = []
  document.addEventListener('input', event => {
    const start = event.timeStamp
    requestAnimationFrame(() => window.inputFrames.push(performance.now() - start))
  })
  const now = Date.now()
  const rows = Array.from({ length: 150 }, (_, i) => ({
    id: 'saved' + i, country: 'Japan', text: 'Saved conversation', at: now - i * 3600000,
  }))
  let id = 0
  let pending = []
  window.burst = count => {
    for (let i = 0; i < count; i++) pending.push({
      id: ++id, at: now + id, mine: false, text: 'A long message with several lines. '.repeat(24),
    })
  }
  window.burst(1)
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' } },
    invoke: async (name, args) => {
      if (name === 'privacy_status') return { ready: true, site: { current: 'https://twostrangers.social/' } }
      if (name === 'list_history') return structuredClone(rows)
      if (name === 'prepare_chat') return 1
      if (name === 'chat_action') {
        if (args.action.kind === 'start') return { accepted: true }
        if (!pending.length) return {}
        const messages = pending
        pending = []
        return { state: { epoch: 1, country: 'Japan', phase: 'live', limit: 1000,
          typing: false, confirming: false, append: messages[0].id > 1, messages } }
      }
      if (name === 'read_statistics') {
        const d = new Date()
        return [{ day: d.getFullYear()*10000 + (d.getMonth()+1)*100 + d.getDate(),
          countries: { ID: 3 }, sent: 31, received: 33, matches: 3, chats: 3,
          skips: 41, duration: 438000, longest: 315000, search: 33000 }]
      }
      return false
    },
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.addInitScript(fixture)
  const client = await page.context().newCDPSession(page)
  await client.send('Performance.enable')
  const metrics = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
  async function measure(test, action, duration) {
    const before = await metrics()
    await page.evaluate(() => {
      window.framesMs = []
      let last
      const sample = t => {
        if (last) window.framesMs.push(t - last)
        last = t
        window.sampleId = requestAnimationFrame(sample)
      }
      return new Promise(resolve => requestAnimationFrame(t => { sample(t); resolve() }))
    })
    await action()
    await page.waitForTimeout(duration)
    const frames = await page.evaluate(() => {
      cancelAnimationFrame(window.sampleId)
      return window.framesMs.sort((a,b) => a-b)
    })
    const after = await metrics()
    const ms = k => Math.round(1000 * (after[k] - before[k]))
    console.log({ test, layouts: after.LayoutCount - before.LayoutCount,
      layoutMs: ms('LayoutDuration'), taskMs: ms('TaskDuration'), heapMB: Math.round(after.JSHeapUsedSize / 1048576),
      p95: Math.round(frames[Math.floor(frames.length * .95)]), worst: Math.round(frames.at(-1)),
      over25ms: frames.filter(n => n > 25).length })
  }
  for (let i = 0; i < 3; i++) {
    await page.goto('http://localhost:1420/')
    await page.locator('.launch-arrow').waitFor()
    await page.waitForTimeout(1000)
    await measure('idle', () => {}, 750)
    await page.locator('.launch-arrow').click()
    await page.locator('.bubble').first().waitFor()
    await page.waitForTimeout(1600)
    await measure('burst', () => page.evaluate(() => window.burst(60)), 1750)
    assert.equal(await page.locator('.bubble').count(), 61)
    await measure('typing', () => page.locator('.composer input').pressSequentially('How is your day going?', {delay: 32}), 300)
    const delays = await page.evaluate(() => window.inputFrames)
    assert.equal(delays.length, 'How is your day going?'.length)
    console.log({ inputToFrameMaxMs: Math.round(Math.max(...delays)) })
    await measure('scroll', () => page.locator('.transcript').evaluate(el => {
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -2400, cancelable: true }))
    }), 700)
    const toggle = () => page.locator('.toggle button').evaluate(el => el.click())
    await measure('history', async () => {
      await toggle()
      await page.locator('nav a[data-id]').first().waitFor()
      await page.waitForTimeout(500)
      await toggle()
    }, 500)
    await measure('resize', async () => {
      for (const width of [840, 720, 600, 480, 400, 600, 840, 960]) await page.setViewportSize({ width, height: 640 })
    }, 500)
    await measure('stats', () => page.keyboard.press('Meta+Shift+s'), 1400)
    assert.equal(await page.locator('.stats-widget').count(), 5)
    assert.deepEqual(errors, [])
  }
} finally { await browser.close() }
