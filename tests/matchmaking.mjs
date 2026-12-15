import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { autoRoom, RegionalSearch, roomIDs, sitePrefs, topics } from '../src/matchmaking.ts'
import { Filter } from '../src/filter.ts'

assert.equal(autoRoom('ID'), 'sea')
assert.equal(autoRoom('JP'), 'eas')
assert.equal(autoRoom('AE'), 'mna')
assert.equal(autoRoom(''), 'glb')
assert.equal(sitePrefs('ID', { mode: 'eur', interests: [] }).r, 'eur')
const clock = new RegionalSearch()
assert(!clock.update('JP', true, false, 0))
assert(!clock.update('JP', false, false, 10000))
assert(!clock.update('JP', true, false, 60000))
assert(!clock.update('JP', true, false, 69999))
assert(clock.update('JP', true, false, 70000))
assert(!clock.update('JP', false, true, 70001))
const filter = new Filter()
const mismatch = { phase: 'live', country: '🇯🇵 Japan', epoch: 1, confirming: false }
assert.equal(filter.decide(mismatch, '🇮🇩', 0), 'hide')
assert.equal(filter.decide({ ...mismatch, guardMs: 1 }, '🇮🇩', 4000), 'hide')
assert.equal(filter.decide(mismatch, '🇮🇩', 4100).kind, 'auto')

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true, args: ['--enable-unsafe-swiftshader'],
})
try {
  const site = await browser.newPage({ viewport: { width: 400, height: 210 } })
  const page = await browser.newPage({ viewport: { width: 660, height: 560 } })
  const errors = []
  for (const p of [site, page]) {
    p.on('pageerror', e => errors.push(e.message))
    p.setDefaultTimeout(6000)
  }
  const fixture = await readFile('tests/service.html', 'utf8')
  await site.route('**/*', route => route.fulfill({ contentType: 'text/html', body: fixture }))
  await site.addInitScript({ path: 'src-tauri/src/bridge.js' })
  await site.goto('https://twostrangers.social/')
  await site.evaluate(({ rooms, topics }) => {
    const style = document.createElement('style')
    style.textContent = '@media(max-height:250px){.bar{display:none}}'
    document.head.append(style)
    const searchOld = search
    window.search = () => {
      searchOld()
      const bar = document.createElement('div')
      bar.className = 'bar'
      bar.innerHTML = '<div class="prefs-bar"><button class="prefs-chip">Region</button><button class="prefs-int-btn">Interests</button></div>'
      const view = document.createElement('section')
      view.id = 'view-chat'
      view.innerHTML = '<header class="topbar"><span id="onlineCount"><bdi class="online__n">1,248+</bdi> online</span></header>'
      view.append(bar)
      find('#app').prepend(view)
      const peer = find('.peer')
      peer.id = 'peerBanner'
      bar.append(peer)
      const prefs = () => JSON.parse(localStorage['ts.prefs'])
      function open() {
        const sheet = document.createElement('div')
        sheet.className = 'prefs-sheet'
        sheet.innerHTML = '<button class="sheet__close"></button>'
        sheet.firstChild.onclick = () => sheet.remove()
        document.body.append(sheet)
        return sheet
      }
      find('.prefs-chip').onclick = () => {
        const sheet = open()
        for (const id of rooms) {
          const button = document.createElement('button')
          button.className = 'prefs-room'
          button.ariaPressed = String(id === prefs().r)
          button.innerHTML = '<span class="prefs-room__count">123 online</span>'
          button.onclick = () => {
            localStorage['ts.prefs'] = JSON.stringify({ ...prefs(), r: id })
            sheet.remove()
          }
          sheet.append(button)
        }
      }
      find('.prefs-int-btn').onclick = () => {
        const sheet = open()
        const list = new Set(prefs().i)
        for (const id of topics) {
          const button = document.createElement('button')
          button.className = 'prefs-int'
          button.ariaPressed = String(list.has(id))
          button.onclick = () => {
            if (list.has(id)) list.delete(id)
            else if (list.size < 5) list.add(id)
            button.ariaPressed = String(list.has(id))
          }
          sheet.append(button)
        }
        const done = document.createElement('button')
        done.className = 'prefs-done'
        done.onclick = () => {
          localStorage['ts.prefs'] = JSON.stringify({ ...prefs(), i: [...list] })
          sheet.remove()
        }
        sheet.append(done)
      }
    }
    window.guard = on => {
      const next = find('.btn-next')
      next.id = 'actionBtn'
      next.classList.toggle('btn-next--guard', on)
      next.ariaDisabled = String(on)
      next.style.setProperty('--guard-ms', '1500ms')
    }
    window.connect = flag => {
      match()
      find('.peer').innerHTML = '<span class="peer__line">Terhubung <bdi class="peer__flag">' + flag +
        '</bdi><bdi>Nama</bdi></span><span class="peer__dist">400 km</span>'
      guard(true)
    }
  }, { rooms: roomIDs, topics: Object.values(topics).flatMap(group => Object.keys(group)) })
  const act = action => site.evaluate(a => __twoChat(a), action)
  const prefs = () => site.evaluate(() => JSON.parse(localStorage['ts.prefs']))
  const applied = []
  let clicks = 0
  let matchDuringSwitch = false
  await page.exposeFunction('fixture', async (name, args) => {
    if (name === 'prepare_chat') return 1
    if (name === 'list_history') return []
    if (name === 'privacy_status') return { ready: true, site: { current: 'https://twostrangers.social/' } }
    if (name !== 'chat_action') return false
    const a = args.action
    if (a.kind === 'preferences') {
      applied.push(a.prefs.r)
      if (matchDuringSwitch && a.prefs.r === 'glb') {
        matchDuringSwitch = false
        await site.evaluate(() => connect('🇮🇩'))
      }
    }
    if (['next','auto','retryCapacity'].includes(a.kind)) clicks++
    return act(a)
  })
  await page.addInitScript(() => {
    window.isTauri = true
    localStorage.country = 'ID'
    window.extra = 0
    const now = performance.now.bind(performance)
    performance.now = () => now() + window.extra
    window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'main' } }, invoke: window.fixture }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const wait = text => page.getByText(text, { exact: true }).first().waitFor()
  const shot = async name => {
    if (!process.env.SHOTS) return
    await page.waitForTimeout(400)
    await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png' })
  }
  await page.goto('http://localhost:1420/')
  await button('Interests').click()
  for (const name of ['Gaming', 'Football', 'Food', 'Pets', 'Art and drawing']) await button(name).click()
  assert(await button('Languages').isDisabled())
  await shot('topics')
  await button('Anyone').click()
  await button('Gaming').click()
  await button('Done').click()
  await button('Regions').click()
  await shot('regions')
  await button('Europe').click()
  await page.reload()
  await page.locator('.launch-arrow').click()
  await site.locator('.verify-slot').waitFor()
  assert.deepEqual(await prefs(), { r: 'eur', i: ['gaming'] })
  await site.evaluate(() => { search(); connect('🇯🇵') })
  await page.locator('.circling').waitFor().catch(async error => {
    console.log(errors, await page.locator('body').innerText(), await act({ kind: 'read', force: true }))
    throw error
  })
  await wait('1,248+ online')
  const clockNode = await page.locator('.search-clock').elementHandle()
  const setOnline = value => site.evaluate(value => { find('.online__n').textContent = value }, value)
  await setOnline('2,011')
  await wait('2,011 online')
  await setOnline('loading 123')
  await page.locator('.online-count').waitFor({ state: 'detached' })
  await setOnline('100+')
  await wait('100+ online')
  await site.evaluate(() => { find('#onlineCount').hidden = true })
  await page.locator('.online-count').waitFor({ state: 'detached' })
  await site.evaluate(() => { find('#onlineCount').hidden = false })
  await wait('100+ online')
  assert(await clockNode.evaluate(node => node.isConnected))
  const compact = (await act({ kind: 'read', force: true })).state
  assert.equal(compact.country, '🇯🇵 Japan')
  assert.equal(compact.compatibility.next, 'known')
  assert.equal((await act({ kind: 'auto', match: compact.epoch, confirm: false, ended: false, target: '🇮🇩' })).accepted, false)
  await site.setViewportSize({ width: 850, height: 620 })
  await button('Regions').click()
  await wait('123 online')
  await page.locator('.room-options button').first().click()
  await site.waitForFunction(() => JSON.parse(localStorage['ts.prefs']).r === 'sea')
  await page.evaluate(() => { window.extra += 20001 })
  await wait('Expanded to Global')
  assert.deepEqual(await prefs(), { r: 'glb', i: ['gaming'] })
  await shot('orbit')
  assert.equal(clicks, 0)
  await site.evaluate(() => guard(false))
  await page.locator('.skip-count .sr-only', { hasText: /^1$/ }).waitFor()
  assert.equal(clicks, 2)
  await site.evaluate(() => { find('.hint__text').textContent = 'You’re skipping too fast. Finding someone in 7 s…' })
  await wait('You’re skipping too fast. Finding someone in 7 s…')
  await site.evaluate(() => { search(); connect('🏳️') })
  await button('Show chat').waitFor()
  await button('Enter Mini Mode').click()
  await page.setViewportSize({ width: 360, height: 440 })
  await wait('1,248+ online')
  await shot('unknown')
  assert(await page.locator('.waiting').evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth))
  await button('More actions').click()
  await page.getByText('Interests', { exact: true }).click()
  await button('Travel').click()
  await button('Done').click()
  await site.waitForFunction(() => JSON.parse(localStorage['ts.prefs']).i.includes('travel'))
  await page.keyboard.press('Escape')
  assert.equal(clicks, 2)
  await site.evaluate(() => {
    find('.peer__flag').textContent = '🇮🇩'
    bubble('You both picked Gaming', 'card prefs-card')
  })
  await wait('🇮🇩 Indonesia')
  await wait('You both picked Gaming')
  await page.locator('.online-count').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.bubble').count(), 0)
  const input = page.locator('.composer input')
  await input.fill('draft')
  await page.keyboard.press('Escape')
  assert.equal(clicks, 2)
  await shot('guard')
  assert.deepEqual(await prefs(), { r: 'sea', i: ['gaming','travel'] })
  await site.evaluate(() => guard(false))
  await button('Next').click()
  await button('Skip?').click()
  await site.evaluate(() => connect('🏳️'))
  await button('Show chat').waitFor()
  await site.evaluate(() => guard(false))
  await button('Skip').click()
  await button('Skip?').click()
  await site.evaluate(() => connect('🏳️'))
  await button('Show chat').click()
  await input.waitFor()
  assert.equal(await page.evaluate(() => localStorage.country), 'ID')
  assert.equal(applied.filter(id => id === 'glb').length, 2)
  // A match arrives between the last searching snapshot and the room
  // action. The next read must reveal it and restore the preferred room.
  await site.evaluate(() => guard(false))
  await button('Next').click()
  await button('Skip?').click()
  await wait('Southeast Asia and Oceania')
  const before = clicks
  matchDuringSwitch = true
  await page.evaluate(() => { window.extra += 20001 })
  await wait('🇮🇩 Indonesia')
  assert(!matchDuringSwitch)
  assert.equal((await prefs()).r, 'sea')
  await input.fill('Keep this draft')
  await button('Expand window').click()
  await page.setViewportSize({ width: 660, height: 560 })
  await button('Regions').click()
  await page.locator('.room-options button').filter({ hasText: 'Europe' }).click()
  await site.waitForFunction(() => JSON.parse(localStorage['ts.prefs']).r === 'eur')
  assert.equal(await input.inputValue(), 'Keep this draft')
  assert.equal(clicks, before)
  assert.deepEqual(errors, [])
  console.log('Passed compact banner, protected Skip, active-time fallback, interests, late flags and Mini Mode.')
} finally { await browser.close() }
