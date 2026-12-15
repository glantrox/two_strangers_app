import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { dayKey, empty } from '../src/statistics.ts'

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 680 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const today = { ...empty(), chats: 3, duration: 438000, longest: 315000, sent: 31,
    received: 33, search: 33000, matches: 3, skips: 41, countries: { ID: 3 } }
  await page.addInitScript(row => {
    window.rows = [row]
    window.isTauri = true
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      invoke: async name => {
        if (name === 'privacy_status') return { ready: true, site: { current: 'https://twostrangers.social/' } }
        if (name === 'list_history') return []
        if (name === 'read_statistics') {
          if (!window.rows) throw Error('read failed')
          return window.rows
        }
        return false
      },
    }
  }, today)
  await page.goto('http://localhost:1420/')
  await page.getByRole('button', { name: 'Show history' }).waitFor()
  const open = async rows => {
    if (rows !== undefined) {
      await page.keyboard.press('Escape')
      await page.locator('.statistics').waitFor({ state: 'detached' })
      await page.evaluate(rows => { window.rows = rows }, rows)
    }
    await page.keyboard.press('Meta+Shift+s')
    await page.locator('.statistics').waitFor()
    if (rows === undefined || rows?.length) await page.locator('.time-widget').waitFor()
  }
  const shot = async name => {
    if (!process.env.SHOTS) return
    await page.waitForTimeout(2500)
    await page.screenshot({ path: process.env.SHOTS + '/stats-' + name + '.png' })
  }
  const layout = async () => {
    const overflow = await page.locator('.stats-pane, .time-details, .message-legend, .stat-figure, .matching-widget dd').evaluateAll(
      nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => [n.className, n.scrollWidth, n.clientWidth]))
    assert.deepEqual(overflow, [])
  }
  await open()
  const stage = page.locator('.stats-stage[data-playing=true]')
  const rows = page.locator('[data-glass-marquee]')
  await stage.waitFor()
  await shot('default')
  await layout()
  assert.equal(await page.locator('.stats-widget').count(), 5)
  assert.equal(await page.locator('.daily-track i').count(), 1)
  assert.equal(await page.locator('.message-widget .stat-figure .sr-only').innerText(), '64')
  assert.equal(await page.locator('.matching-widget dd:last-child .sr-only').last().innerText(), '7')
  const positions = () => rows.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().x))
  const start = await positions()
  await page.waitForTimeout(350)
  const end = await positions()
  assert(end[0] < start[0] && end[1] > start[1])
  await page.getByRole('button', {name:'Pause background'}).click()
  await stage.waitFor({ state: 'detached' })
  // Wait for the compositor to apply the pause before comparing frames.
  await rows.evaluateAll(ns => Promise.all(ns.flatMap(n => n.getAnimations().map(a => a.ready.then(() => null)))))
  assert.deepEqual(await rows.evaluateAll(ns => ns.map(n => getComputedStyle(n).animationPlayState)), ['paused','paused'])
  const still = await positions()
  await page.waitForTimeout(250)
  assert.deepEqual(await positions(), still)
  await page.getByRole('button', {name:'Play background'}).click()
  await stage.waitFor()
  await page.emulateMedia({ reducedMotion:'reduce' })
  await stage.waitFor({ state:'detached' })
  assert.deepEqual(await rows.evaluateAll(ns => ns.map(n => getComputedStyle(n).animationName)), ['none','none'])
  await page.getByText('30 days', { exact:true }).first().click()
  assert.equal(await page.locator('.daily-track').count(), 30)
  await page.getByText('Today', { exact:true }).first().click()
  await page.locator('.stat-date').waitFor()
  await shot('today')
  await page.getByRole('radio', { name: 'All', exact: true }).click()
  await page.locator('.stat-date').waitFor()
  const week = [6,4,2,0,7,1,3].map((n,i) => {
    const d = new Date()
    d.setDate(d.getDate() - 6 + i)
    return { ...today, day:dayKey(d), chats:n, matches:n, countries: n ? { [['ID','FR','BR','US','JP','GB','ID'][i]]:n } : {} }
  })
  await page.emulateMedia({ reducedMotion:'no-preference' })
  await open(week)
  await page.locator('.country-widget li:nth-child(5)').waitFor()
  assert.equal(await page.locator('.country-widget li').count(), 5)
  await shot('week')
  assert(await page.locator('.stats-pane').evaluate(el => el.scrollHeight <= el.clientHeight))
  for (const [width,height,name] of [[1680,1050,'wide'],[660,560,'small'],[400,640,'stacked']]) {
    await page.setViewportSize({ width,height })
    await shot(name)
    await layout()
  }
  await page.setViewportSize({ width: 660, height: 560 })
  await open([{ ...today, countries: { GS: 3, GB: 2 }, sent: 12345678, received: 0, duration: 12345678000 }])
  await page.locator('.stat-figure[data-long=true]').first().waitFor()
  await shot('large')
  await layout()
  await open([])
  await page.getByText('No activity recorded for this period.').waitFor()
  await open(null)
  await page.getByText(/Statistics unavailable/).waitFor()
  assert.deepEqual(errors, [])
  console.log('Statistics cards, ranges, motion, layouts and empty/error states passed')
} finally {
  await browser.close()
}
