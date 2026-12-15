// Run the real launcher, filter and site bridge with accelerated polling and
// synthetic matches. No service, user profile or actual chats are involved.
import { SKIP_LIMIT, SEARCH_POLL_MS } from '../src/filter.ts'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true, args: ['--enable-unsafe-swiftshader'],
})
try {
  const site = await browser.newPage()
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  const fixture = await readFile('tests/service.html', 'utf8')
  await site.route('**/*', route => route.fulfill({ contentType: 'text/html', body: fixture }))
  await site.addInitScript({ path: 'src-tauri/src/bridge.js' })
  let active, generation = 0, closes = 0, starts = 0, skips = 0
  const errors = []
  for (const p of [site, page]) p.on('pageerror', e => errors.push(e.message))
  await page.exposeFunction('invokeFixture', async (name, args) => {
    if (name === 'prepare_chat') {
      assert.equal(active, undefined)
      active = ++generation
      return active
    }
    if (name === 'await_chat') {
      await site.goto('https://twostrangers.social/')
      await site.evaluate(round => {
        let button = find('#startBtn')
        if (round === 2) {
          const link = document.createElement('a')
          link.id = 'startBtn'
          link.href = '/chat'
          button.replaceWith(link)
          button = link
        }
        window.clicks = 0
        button.onclick = event => {
          event.preventDefault()
          window.clicks++
          button.remove()
          search()
          match(round > 3 ? '🇮🇩 Indonesia' : '🇯🇵 Japan')
        }
        if (round === 2) {
          button.remove()
          setTimeout(() => document.body.append(button), 450)
        }
        if (round === 3) {
          button.disabled = true
          setTimeout(() => { button.disabled = false }, 450)
        }
        if (round === 4) {
          button.remove()
          search()
          match('🇮🇩 Indonesia')
        }
      }, active)
      return
    }
    if (name === 'close_chat') {
      assert.equal(args.generation, active)
      await new Promise(resolve => setTimeout(resolve, 120))
      assert.equal(await site.evaluate(() => window.clicks), active > 3 ? 0 : 1)
      active = undefined
      closes++
      return
    }
    if (name === 'chat_action') {
      assert.equal(args.generation, active)
      const a = args.action
      if (a.kind === 'start') starts++
      const update = await site.evaluate(action => window.__twoChat(action), a)
      if (a.kind === 'auto' && a.confirm && update.accepted) {
        skips++
        if (skips % SKIP_LIMIT) await site.evaluate(() => match())
      }
      return update
    }
    if (name === 'list_history') return []
    if (name === 'privacy_status') return { ready:true, legacy:false, site:{current:'https://twostrangers.social/'} }
    return false
  })
  await page.addInitScript(poll => {
    window.isTauri = true
    localStorage.country = 'ID'
    let extra = 0
    const monotonic = performance.now.bind(performance)
    performance.now = () => monotonic() + extra
    const now = Date.now
    Date.now = () => now() + extra
    const delay = window.setTimeout.bind(window)
    window.setTimeout = (fn, ms, ...args) => delay(fn, ms === poll ? 1 : ms, ...args)
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      invoke: (name,args) => {
        if (args?.action?.kind === 'read' && document.querySelector('.waiting')) extra += 500
        return window.invokeFixture(name,args)
      },
    }
  }, SEARCH_POLL_MS)
  await page.goto('http://localhost:1420/')
  await page.locator('.launch-arrow').click()
  // The accelerated search crosses both digit boundaries. Check that the
  // artwork stays mounted and the controls don't shift under the pointer.
  const art = await page.locator('.search-art').elementHandle()
  const stop = page.getByRole('button', { name: 'Stop search' })
  const first = await stop.boundingBox()
  await page.locator('.skip-count .sr-only', { hasText: /^\d{3}$/ }).waitFor()
  assert.deepEqual(await stop.boundingBox(), first)
  assert(await art.evaluate(el => el.isConnected))
  for (let n = 1; n <= 3; n++) {
    const resume = page.getByRole('button', {name:'Continue'})
    await resume.waitFor({ timeout: 90000 })
    assert.deepEqual([closes, starts, skips, active], [n,n,SKIP_LIMIT*n,undefined])
    assert.match(await page.locator('.waiting p').innerText(), /^500 matches skipped/)
    assert(await page.locator('.search-art.still').isVisible())
    await resume.evaluate(el => { el.click(); el.click() })
    await resume.waitFor({state:'hidden'})
  }
  await page.getByText('Stranger connected').waitFor({timeout: 5000})
  assert.equal(active,4)
  assert.equal(starts,4)
  assert.equal(await page.evaluate(() => localStorage.country),'ID')
  assert.equal(await site.evaluate(() => window.clicks),0)
  assert.deepEqual(errors,[])
  console.log('Passed 3 × 500 skips, slow teardown, double Continue, late/disabled Start and direct Indonesia match.')
} finally {
  await browser.close()
}
