import { combine } from '../src/statistics.ts'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})

try {
  const site = await browser.newPage()
  const fixture = await readFile('tests/service.html', 'utf8')
  await site.route('**/*', route => route.fulfill({ contentType: 'text/html', body: fixture }))
  await site.addInitScript({ path: 'src-tauri/src/bridge.js' })
  await site.goto('https://twostrangers.social/')

  const page = await browser.newPage({ viewport: { width: 1000, height: 680 } })
  const errors = []
  site.on('pageerror', e => errors.push(e.message))
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(7000)
  const store = new Map()
  const statistics = []
  const modes = []
  let fullscreen = false
  let offline = true
  let pendingLoad
  let closed = 0
  let opened = 0
  let generation = 0
  let active
  let clears = 0
  const alerts = []
  let alertClears = 0
  let clearanceSaves = 0
  const stages = new Set()
  async function waitForStage(stage) {
    const deadline = Date.now() + 5000
    while (!stages.has(stage) && Date.now() < deadline) await page.waitForTimeout(50)
    assert(stages.has(stage), 'Missing verification stage ' + stage)
  }
  let holdRead
  let releaseRead
  let loseReadAfterSend = false
  let loseReply = false
  let forcedReads = 0
  let autoClicks = 0
  let capacityRequests = 0
  await page.exposeFunction('testInvoke', async (name, args) => {
    if (name === 'plugin:window|is_fullscreen') {
      assert.equal(args.label, 'main')
      return fullscreen
    }
    if (name === 'privacy_status') return { ready: true, legacy: true, site: { current: 'https://twostrangers.social/' } }
    if (name === 'check_compatibility') {
      assert.equal(active, undefined)
      return { start: 'label' }
    }
    if (name === 'check_site') return 'https://new.example.org/'
    if (name === 'switch_site') {
      assert.equal(args.approved, 'https://new.example.org/')
      return { current: args.approved, previous: 'https://twostrangers.social/' }
    }
    if (name === 'mini_mode') { modes.push(args); return }
    if (name === 'record_statistics') { statistics.push(args.delta); return }
    if (name === 'read_statistics') return statistics.length ? [combine(statistics)] : []
    if (name === 'reset_statistics') { statistics.length = 0; return }
    if (name === 'update_metadata') {
      Object.assign(store.get(args.id),{customTitle:args.title,bookmarked:args.bookmarked})
      return
    }
    if (name === 'open_history') return null
    if (name === 'save_clearance') {
      clearanceSaves++
      return 0
    }
    if (name === 'save_history') {
      const row = store.get(args.id) || { id: args.id, messages: [] }
      row.messages.push(...args.messages)
      row.country = args.country
      store.set(row.id, row)
      return
    }
    if (name === 'list_history') {
      return [...store.values()].filter(row =>
        [row.country, row.customTitle, ...row.messages.map(m => m.text)].join(' ').toLowerCase().includes(args.query.toLowerCase())
      ).reverse().map(row => ({
        bookmarked:row.bookmarked, customTitle:row.customTitle, id: row.id, country: row.country, text: row.messages.at(-1).text, at: row.messages.at(-1).at,
        mine: row.messages.at(-1).mine, count: row.messages.length, started: row.messages[0].at,
      }))
    }
    if (name === 'read_history') return store.get(args.id)?.messages || []
    if (name === 'delete_history') {
      if (args.id) store.delete(args.id)
      else store.clear()
      return
    }
    if (name === 'clear_website_data') {
      assert.equal(active, undefined)
      clears++
      return site.evaluate(() => localStorage.clear())
    }
    if (name === 'prepare_chat') {
      assert.equal(active, undefined)
      active = ++generation
      return active
    } else if (name === 'await_chat') {
      assert.equal(args.generation, active)
      if (offline) throw new Error('offline')
      if (pendingLoad) return pendingLoad
      await site.evaluate(() => localStorage.clear())
      await site.reload()
    } else if (name === 'chat_action') {
      assert.equal(args.generation, active)
      if (args.action.kind === 'read' && holdRead) {
        const held = holdRead
        holdRead = undefined
        return new Promise(resolve => {
          releaseRead = () => resolve({ state: { phase: 'error' } })
          held()
        })
      }
      const update = await site.evaluate(action => window.__twoChat(action), args.action)
      if (args.action.kind === 'retryCapacity') capacityRequests++
      if (args.action.kind === 'auto' && update.accepted) autoClicks++
      if (args.action.kind === 'send' && loseReadAfterSend) {
        loseReadAfterSend = false
        loseReply = true
      }
      if (args.action.kind === 'read') {
        if (args.action.force) forcedReads++
        if (loseReply) {
          // The site already consumed its dirty flag before the callback timed out.
          loseReply = false
          throw new Error('No response')
        }
      }
      if (update.state?.verification) stages.add(update.state.verification.stage)
      return update
    } else if (name === 'close_chat') {
      assert.equal(args.generation, active)
      await site.evaluate(() => { find('#app').replaceChildren(); localStorage.clear() })
      active = undefined
      closed++
    } else if (name === 'open_site') {
      opened++
    } else if (name === 'alert') {
      assert.equal(typeof args.alert.title, 'string')
      alerts.push(args.alert)
      return false
    } else if (name === 'clear_alerts') {
      alertClears++
    } else throw new Error('Unexpected command ' + name)
  })
  await page.addInitScript(() => {
    window.isTauri = true
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      invoke: (...args) => window.testInvoke(...args),
    }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const start = page.locator('.launch-arrow')
  const row = page.locator('.launch-row')
  const picker = button('Filter by country')
  const menu = page.locator('.country-menu')
  const pending = async () => {
    await page.locator('.start button[aria-busy=true]').waitFor()
    await site.locator('.verify-slot').waitFor()
    assert.equal(await page.locator('.waiting').count(), 0)
    assert(await page.locator('.launch-country').isHidden())
    assert.equal(await start.getAttribute('aria-label'), 'Verifying')
  }
  const input = page.locator('.conversation input')
  const flight = page.locator('.search-art .flight')
  const caught = symbol => page.locator('.search-art.catching .flight', { hasText: symbol }).waitFor()
  const wait = text => page.getByText(text, { exact: true }).first().waitFor()
  const screenshot = async name => {
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png' })
  }

  page.on('pageerror', e => console.log(e.message))
  page.on('console', msg => { if (msg.type() === 'error') console.log(msg.text().slice(0,200)) })
  await page.goto('http://localhost:1420/')
  await button('Show history').waitFor()
  if (process.env.FEATURES) {
    offline = false
    await button('About TwoStrangers').click()
    await page.getByRole('switch',{ name:'Any country' }).click()
    await page.keyboard.press('Escape')
    await start.click()
    await pending()
    await site.evaluate(() => { search(); match(); bubble('One') })
    await caught('🇯🇵')
    assert(await input.isEditable(), 'direct catch leaves typing available')
    await wait('Stranger connected')
    await input.fill('Unsent')
    await button('Enter Mini Mode').click()
    await button('Unpin window').click()
    await page.setViewportSize({width:360,height:440})
    await page.waitForTimeout(450)
    await screenshot('mini-v2')
    assert.equal(await input.inputValue(),'Unsent')
    assert.equal(modes.at(-1).pinned,false)
    await button('Expand window').click()
    await page.setViewportSize({width:1000,height:680})
    await button('Bookmark chat').click()
    await button('Remove bookmark').waitFor()
    await site.evaluate(() => end())
    await button('Stay').click()
    await page.waitForTimeout(3200)
    await wait('Stranger disconnected')
    await button('Next').click()
    await wait('Looking for a stranger…')
    const person = page.locator('.search-art .person')
    assert.equal(await page.locator('.ambient .country-flag').count(), 4)
    assert.equal(await person.evaluate(el => getComputedStyle(el).animationDuration), '4s')
    await page.waitForTimeout(350)
    await screenshot('search-any')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await person.evaluate(el => getComputedStyle(el).animationName), 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await site.evaluate(() => match())
    await caught('🇯🇵')
    await wait('Stranger connected')
    await page.locator('.search-art').waitFor({ state: 'detached' })
    await site.evaluate(() => end())
    await button('Next now').click()
    await wait('Looking for a stranger…')
    await button('Show history').click()
    await page.getByRole('radio',{name:'Bookmarks'}).click()
    await page.locator('nav a[data-id]').click()
    await button('Rename chat').click()
    await page.getByRole('textbox',{name:'Chat name'}).fill('Tokyo')
    await button('Save').click()
    await wait('Tokyo')
    await page.waitForTimeout(400)
    await screenshot('bookmarks-v2')
    await button('Personal statistics').click()
    await wait('Conversations')
    await page.waitForTimeout(400)
    await screenshot('statistics-v2')
    await button('Reset statistics').click()
    await button('Reset').click()
    await wait('No activity recorded for this period.')
    await page.locator('[role=alertdialog]').waitFor({state:'detached'})
    await page.keyboard.press('Escape')
    await button('Stop search').click()
    await button('About TwoStrangers').click()
    await page.getByRole('switch',{name:'Save chat history'}).click()
    await page.keyboard.press('Escape')
    await start.click()
    await pending()
    await site.evaluate(() => {search();match();bubble('private')})
    await button('Show history').waitFor()
    await wait('Stranger connected')
    assert.equal(statistics.length,0)
    await button('Leave and return home').click()
    await button('Show history').click()
    await page.locator('nav a[data-id]').click()
    await button('History options').click()
    await page.getByText('Clear history',{exact:true}).click()
    await button('Delete').click()
    await wait('History saving is off')
    await button('Hide history').click()
    await start.click()
    await pending()
    await site.evaluate(() => {search();match();bubble('private')})
    await wait('Stranger connected')
    await button('Show history').click()
    await button('Turn on').click()
    await site.evaluate(() => bubble('public'))
    await page.waitForFunction(() => document.querySelectorAll('.conversation .bubble').length === 2)
    await page.waitForTimeout(400)
    assert.deepEqual([...store.values()][0].messages.map(m=>m.text),['public'])
    assert.equal(JSON.stringify(statistics).includes('private'),false)
    assert.deepEqual(errors,[])
    console.log('Passed mini, rematch, bookmarks, stats and mid-chat privacy checks.')
  } else {
  await page.evaluate(async () => {
    const { toast } = await import('/src/controls.tsx')
    toast.success('History cleared', { duration: 30000 })
  })
  const notification = page.locator('[data-glass-toast]').first()
  await notification.waitFor()
  async function checkLayout(open) {
    await page.locator(fullscreen ? 'main.fullscreen' : 'main:not(.fullscreen)').waitFor()
    await button(open ? 'Hide history' : 'Show history').waitFor()
    await page.waitForTimeout(400)
    const { width } = page.viewportSize()
    await screenshot('layout-' + width + (open ? '-open' : '-closed'))
    // Measure the layout boxes independently of the glass hover animation.
    const toggle = await page.locator('.toggle').boundingBox()
    assert.equal(toggle.x, fullscreen ? 16 : 92)
    assert.equal(toggle.y + toggle.height / 2, 32)
    const box = await notification.boundingBox()
    assert(Math.abs(box.y - 76) < 1, 'Toast top ' + box.y)
    assert(Math.abs(box.x + box.width / 2 - (width + (open ? 260 : 0)) / 2) < 1, 'Toast left ' + box.x)
    if (open) {
      assert(box.x >= 276)
      const title = await page.locator('.side-title h2').boundingBox()
      const menu = await page.locator('.side-title > div').boundingBox()
      assert.equal(menu.y + menu.height / 2, 32)
      assert.equal(title.x + title.width / 2, (toggle.x + toggle.width + menu.x) / 2)
    }
  }
  await checkLayout(false)
  await button('Show history').click()
  await checkLayout(true)
  fullscreen = true
  await page.setViewportSize({ width: 1680, height: 1050 })
  await checkLayout(true)
  await button('Hide history').click()
  await checkLayout(false)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // Native fullscreen can end shortly after the final WebKit resize.
  await page.setViewportSize({ width: 660, height: 560 })
  await page.waitForTimeout(60)
  fullscreen = false
  await button('Show history').click()
  await checkLayout(true)
  await button('Hide history').click()
  await page.setViewportSize({ width: 1000, height: 680 })
  await page.evaluate(async () => { (await import('/src/controls.tsx')).toast.dismiss() })
  await notification.waitFor({ state: 'hidden' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  if (process.env.HISTORY_ONLY) {
    offline = false
    store.set('test', { id: 'test', country: '🇮🇩 Indonesia', messages: [{ id: 1, at: Date.now(), text: 'Hi there!' }] })
  } else {
    await button('About TwoStrangers').click()
    await wait('How it works')
    await wait('Cloudflare cookies may persist after quit · Analytics blocked')
    await screenshot('privacy')
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: text => { window.copied = text } }
    }))
    const details = page.locator('.compatibility summary')
    await details.click()
    await button('Check compatibility').click()
    await wait('Start detected')
    await button('Copy diagnostics').click()
    await page.waitForFunction(() => !!window.copied)
    assert.deepEqual(await page.evaluate(() => JSON.parse(window.copied).results), { start: 'label' })
    await details.click()
    const toggle = name => page.getByRole('switch', { name })
    await toggle('Save chat history').click()
    assert.equal(await page.evaluate(() => localStorage.saveHistory), 'off')
    await toggle('Save chat history').click()
    assert(await toggle('Notifications').isChecked())
    assert(!(await toggle('Show message text').isChecked()))
    await wait('A sound plays when you connect. Banners appear only in the background.')
    await toggle('Show message text').click()
    await wait('A sound plays when you connect. Banners appear only in the background. Message text can appear on your lock screen.')
    assert.equal(await page.evaluate(() => localStorage.notificationPreviews), 'on')
    await toggle('Notifications').click()
    assert.equal(await page.evaluate(() => localStorage.notifications), 'off')
    assert(await toggle('Show message text').isDisabled())
    assert.equal(alertClears, 1)
    await toggle('Notifications').click()
    await toggle('Show message text').click()
    assert.equal(await page.evaluate(() => localStorage.notificationPreviews), 'off')
    await button('Check website address').click()
    await wait('TwoStrangers may have moved')
    await button('Cancel').click()
    await page.locator('[role=alertdialog]').waitFor({state:'detached'})
    await page.keyboard.press('Escape')
    await button('Start Chatting').waitFor()
    await page.waitForTimeout(700)
    await screenshot('launcher')
    await button('Start Chatting').click()
    await page.locator('p.error').waitFor()
    await wait('TwoStrangers may have moved')
    await button('Check and switch').click()
    await wait('Website address updated')
    await page.locator('[role=alertdialog]').waitFor({state:'detached'})
    offline = false
    let release
    pendingLoad = new Promise(resolve => { release = resolve })
    await button('Start Chatting').focus()
    await page.keyboard.press('Enter')
    await page.locator('.start button[aria-busy=true]').waitFor()
    assert.equal(await start.getAttribute('aria-label'), 'Verifying')
    assert.equal(await page.locator('.waiting').count(), 0)
    const original = await start.elementHandle()
    await page.keyboard.press('Space')
    await page.waitForTimeout(350)
    assert.equal(generation, 2)
    await screenshot('connecting')
    await page.keyboard.press('Escape')
    await button('Start Chatting').waitFor()
    pendingLoad = undefined
    await page.locator('.launch-arrow').click()
    await pending()
    release()
    await page.waitForTimeout(250)
    assert.equal(await start.getAttribute('aria-busy'), 'true')
    assert(await original.evaluate(node => node === document.querySelector('.launch-arrow')))
    await button('Leave and return home').waitFor()
    await screenshot('verifying')
    assert.equal(await site.locator('#promo').isVisible(), false)
    assert.equal(await site.locator('.verify-slot').isVisible(), true)
    await site.setViewportSize({width: 400, height: 240})
    const widget = site.locator('.verify-widget')
    assert.equal(await widget.evaluate(node => getComputedStyle(node, '::before').content), 'none')
    await widget.evaluate(node => {
      const frame = document.createElement('iframe')
      frame.height = '65'
      frame.srcdoc = '<p>Local check</p>'
      node.append(frame)
    })
    assert.equal(await widget.evaluate(node => getComputedStyle(node, '::before').content), 'none')
    const frame = await widget.locator('iframe').boundingBox()
    assert(frame.y >= 0 && frame.y < 20 && frame.y + frame.height <= 160)
    assert.equal(await site.locator('#app').evaluate(el => getComputedStyle(el).visibility), 'visible')
    const beforeRetry = active
    await waitForStage('challenge')
    await site.evaluate(() => {
      const status = document.createElement('p')
      status.className = 'verify-status'
      status.textContent = 'Verifying…'
      find('.verify-slot').append(status)
    })
    await waitForStage('validating')
    assert(await site.locator('.verify-status').isHidden())
    await site.evaluate(() => { find('.verify-status').textContent = 'Please complete the check' })
    await site.locator('.verify-status').waitFor()
    await site.evaluate(() => {
      localStorage.test = 'stored'
      window.retries = 0
      const retry = document.createElement('button')
      retry.className = 'verify-retry'
      retry.onclick = () => {
        window.retries++
        find('.verify-error').remove()
        find('.verify-status').remove()
        retry.remove()
      }
      find('.verify-slot').append(retry)
      const error = document.createElement('p')
      error.className = 'verify-error'
      error.textContent = 'Verification failed. Error code: 200500'
      document.querySelector('.verify-slot').append(error)
    })
    await page.getByText(/Verification failed/).waitFor()
    await page.setViewportSize({width: 660, height: 560})
    await site.setViewportSize({width: 400, height: 160})
    const bounds = await row.boundingBox()
    assert(bounds.y + bounds.height <= 400, JSON.stringify(bounds))
    assert((await page.locator('.mark').boundingBox()).y >= 64)
    assert(await widget.locator('iframe').isVisible())
    assert(await site.locator('.verify-retry').isHidden())
    await page.waitForTimeout(550)
    await screenshot('recovery')
    await picker.click()
    await menu.waitFor()
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await button('Try again').waitFor()
    assert.equal(active, beforeRetry)
    await page.setViewportSize({width: 1000, height: 680})
    await page.getByText(/Error 200500/).waitFor()
    assert.deepEqual([...stages], ['loading', 'challenge', 'validating', 'rejected'])
    await button('Try again').click()
    await pending()
    assert.equal(await site.evaluate(() => window.retries), 1)
    assert.equal(active, beforeRetry)
    assert.equal(closed, 2)
    // A failure without a retry control offers a manual fresh session.
    await site.evaluate(() => find('.verify-slot').insertAdjacentHTML('beforeend', '<p class="verify-error">Failed</p>'))
    await page.getByText(/Try another network/).waitFor()
    await button('Try again').click()
    await pending()
    assert.notEqual(active, beforeRetry)
    assert.equal(await site.evaluate(() => localStorage.test), undefined)
    assert.equal(closed, 3)
    await button('Reload site').waitFor({ timeout: 19000 })
    await page.getByText(/Taking longer than usual/).waitFor()
    assert.equal(opened, 0)
    assert.equal(closed, 3)
    await site.evaluate(() => search())
    await page.locator('.launch-row[data-state=success]').waitFor()
    const verifiedAt = Date.now()
    assert.equal(await start.getAttribute('aria-label'), 'Verified')
    await wait('Looking for a stranger…')
    // The success check holds for LANDING_MS (450 ms), then search appears.
    assert(Date.now() - verifiedAt < 1200, 'search appears soon after the success check')
    assert.equal(await button('Reload site').count(), 0)
    await site.evaluate(() => match())
    await wait('Stranger connected')
    await wait('🇯🇵 Japan')
    // Count actual entrances, including the ones too short for a polling assertion.
    await page.evaluate(() => {
      window.entered = []
      const animate = Element.prototype.animate
      Element.prototype.animate = function (...args) {
        // Entrances fade in; the typewriter's size tweens do not.
        if (this.matches('.bubble') && args[0]?.[0]?.opacity !== undefined) window.entered.push(this.classList.contains('mine'))
        return animate.apply(this, args)
      }
    })
    await site.evaluate(() => bubble('Hey! What are you listening to?'))
    await input.fill('A jazz playlist. You?')
    const liveGeneration = active
    const readsBeforeSend = forcedReads
    loseReadAfterSend = true
    await input.press('Enter')
    await page.locator('.mine').waitFor()
    assert(forcedReads > readsBeforeSend)
    assert.equal(active, liveGeneration)
    assert.equal(await site.locator('.msg--me').count(), 1)
    await site.evaluate(() => bubble('The rain outside my window.'))
    await input.fill('That sounds pretty good too 🙂')
    await button('Send').click()
    await page.locator('.mine').nth(1).waitFor()
    await site.evaluate(() => find('.typing').classList.add('is-on'))
    await page.locator('.dots').waitFor()
    await input.fill('Is it raining hard?')
    assert.equal(await site.locator('.composer__input').inputValue(), '')
    // Type anywhere to type: a letter pressed outside the field lands in it.
    await page.locator('.conversation .transcript').focus()
    await page.keyboard.press('x')
    assert.equal(await input.inputValue(), 'Is it raining hard?x')
    assert(await input.evaluate(el => el === document.activeElement))
    await input.fill('Is it raining hard?')
    // A brief gap in the site's controls should not unmount the composer.
    const readsBeforeGap = forcedReads
    await site.evaluate(() => {
      const send = find('.composer__send')
      const form = send.parentNode
      send.remove()
      setTimeout(() => form.append(send), 250)
    })
    await page.waitForTimeout(550)
    assert(forcedReads > readsBeforeGap)
    assert.equal(await input.inputValue(), 'Is it raining hard?')
    assert.equal(active, liveGeneration)
    // A complete layout gap must not replace the composer or queue a Send.
    await site.evaluate(() => { find('#app').inert = true })
    await wait('Checking the website again…')
    assert(await button('Next').isDisabled())
    assert(await button('Send').isDisabled())
    await input.press('Enter')
    await site.evaluate(() => { find('#app').inert = false })
    await page.waitForFunction(() => document.querySelector('.composer button[type=submit]:enabled'))
    assert.equal(await input.inputValue(), 'Is it raining hard?')
    assert.equal(active, liveGeneration)
    assert.equal(await site.locator('.msg--me').count(), 2)
    // A second possible Send must disable sending without losing the draft.
    await site.evaluate(() => find('form').insertAdjacentHTML('beforeend','<button id="extra">Send</button>'))
    await wait('Send paused. Your draft is safe while we check the controls.')
    assert(await button('Send').isDisabled())
    assert(await button('Next').isEnabled())
    await input.press('Enter')
    assert.equal(await input.inputValue(), 'Is it raining hard?')
    assert.equal(await site.locator('.msg--me').count(), 2)
    await site.evaluate(() => find('#extra').remove())
    await page.waitForFunction(() => document.querySelector('.composer button[type=submit]:enabled'))
    assert.equal(await input.inputValue(), 'Is it raining hard?')
    await screenshot('chat')
    assert.equal((await page.locator('header').boundingBox()).y, 0)
    assert.equal(await page.locator('.composer').evaluate(el => el.offsetHeight), 40)
    const transcript = page.locator('.conversation .transcript')
    const lastSent = page.locator('.mine').last()
    assert.equal(await lastSent.evaluate(el => el.getAnimations().length), 0)
    await site.evaluate(() => find('.typing').classList.remove('is-on'))
    await page.locator('.dots').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.bubble').count(), 4)
    assert.deepEqual(await page.evaluate(() => window.entered), [false, true, false, true])
    const unsafe = '<img src=x onerror=alert(1)>'
    await site.evaluate(text => {
      bubble(text)
      bubble(text)
      for (let i = 0; i < 35; i++) bubble('long'.repeat(210))
    }, unsafe)
    await page.locator('.bubble').nth(40).waitFor()
    assert.equal(await page.locator('.bubble img').count(), 0)
    await page.setViewportSize({ width: 660, height: 560 })
    assert(await page.locator('.transcript').evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth))
    await page.waitForFunction(() => {
      const el = document.querySelector('.conversation .transcript')
      return el.scrollHeight - el.clientHeight - el.scrollTop < 2
    })
    await transcript.evaluate(el => { el.scrollTop = 0 })
    await button('Jump to latest').waitFor()
    await site.evaluate(() => { bubble('One more'); find('.typing').classList.add('is-on') })
    await page.locator('.dots').waitFor()
    await page.waitForTimeout(350)
    assert.equal(await transcript.evaluate(el => el.scrollTop), 0)
    await button('Jump to latest').click()
    await page.waitForFunction(() => {
      const el = document.querySelector('.conversation .transcript')
      return el.scrollHeight - el.clientHeight - el.scrollTop < 2
    })
    const manualAlerts = alerts.length
    await page.keyboard.press('Escape')
    await button('Skip?').waitFor()
    await wait('🇯🇵 Japan')
    await page.keyboard.press('Escape')
    await wait('Looking for a stranger…')
    assert(!alerts.slice(manualAlerts).some(alert => alert.sound), 'manual skip is silent')
    await site.evaluate(() => match('🏳️ Unknown'))
    await caught('🌍')
    await wait('Stranger connected')
    await wait('🏳️ Unknown')
    await site.evaluate(() => { find('.peer').textContent = 'Connected to a stranger in 🇮🇩 Indonesia! Say hi!' })
    await wait('🇮🇩 Indonesia')
    assert.equal(await input.inputValue(), '')
    assert.equal(await page.locator('.bubble').count(), 0)
    await site.evaluate(() => end())
    await wait('Stranger disconnected')
    await wait('🇮🇩 Indonesia')
    await page.waitForTimeout(350)
    assert.equal(await page.getByText('Can’t read the chat. Checking again…').count(), 0)
    assert(await button('Next').isEnabled())
    await screenshot('disconnected')
    assert.equal((await page.locator('header').boundingBox()).y, 0)
    assert(await input.isDisabled())
    await button('Next').click()
    await wait('Looking for a stranger…')
    await site.evaluate(() => find('#app').insertAdjacentHTML('afterbegin',
      '<div id="view-chat"><header class="topbar"><span id="onlineCount"><bdi class="online__n">765+</bdi></span></header></div>'))
    await wait('765+ online')
    await site.evaluate(() => { match(); find('.peer').remove() })
    await wait('Country unknown')
    await site.evaluate(() => lost())
    await wait('Connection lost')
    await button('Try again').click()
    await wait('Looking for a stranger…')
    const brokenAt = Date.now()
    await site.evaluate(() => find('#app').replaceChildren())
    await wait('Checking the website again…')
    assert(Date.now() - brokenAt >= 2900)
    await page.getByText('Website compatibility issue').waitFor({ timeout: 9000 })
    assert(Date.now() - brokenAt >= 9900)
    await button('Try again').click()
    await pending()
    await site.evaluate(() => document.querySelector('.verify-slot div').className = 'verify-error')
    await button('Open in browser').click()
    await button('Start Chatting').waitFor()
    assert.equal(opened, 1)
    assert.equal(closed, 5)
    // A read that finishes after leaving must not overwrite the new view.
    await button('Start Chatting').click()
    await pending()
    const old = active
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Expected a poll')), 5000)
      holdRead = () => { clearTimeout(timeout); resolve() }
    })
    await button('Leave and return home').click()
    await button('Start Chatting').click()
    await pending()
    assert.notEqual(active, old)
    releaseRead()
    await page.waitForTimeout(400)
    assert.equal(await start.getAttribute('aria-busy'), 'true')
    await button('Leave and return home').click()
    await button('Start Chatting').waitFor()
    assert.equal(active, undefined)
    assert.equal(closed, 7)
    // A slow navigation has no bridge yet. Reload without waiting for
    // the old page, then accept a direct match with reduced motion.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    let finishNavigation
    pendingLoad = new Promise(resolve => { finishNavigation = resolve })
    await button('Start Chatting').click()
    await button('Reload site').waitFor({ timeout: 19000 })
    const loadingGeneration = active
    pendingLoad = undefined
    await button('Reload site').click()
    await page.locator('.recovery').waitFor({state: 'detached'})
    await pending()
    assert.notEqual(active, loadingGeneration)
    finishNavigation()
    await site.evaluate(() => { search(); match() })
    await wait('Stranger connected')
    assert.equal(await page.locator('.welcome').count(), 0)
    await site.evaluate(() => find('.typing').classList.add('is-on'))
    await page.locator('.dots').waitFor()
    assert.equal(await page.locator('.dots').evaluate(el => el.getAnimations({ subtree: true }).length), 0)
    await button('Leave and return home').click()
    await button('Start Chatting').waitFor()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    assert(alerts.some(a => a.title === 'Stranger connected' && a.sound === 'match' && a.attention), 'match alert requested')
    assert(alerts.every(a => !/secret|Hi there/.test(a.body)), 'no message text by default')
    console.log('Passed launcher, verification recovery, matching, chat controls, resize, reconnect and cleanup.')
  }
  await page.setViewportSize({ width: 1000, height: 680 })
  // Leaving after the check passed reloads the site at once, ready for the next Start.
  for (const deadline = Date.now() + 5000; !(active && active === generation) && Date.now() < deadline;) await page.waitForTimeout(25)
  assert(active && active === generation, 'leaving a chat preloads the site')
  // Heading for Start below reuses that page rather than opening another.
  const beforePicker = generation - 1
  const countries = page.getByRole('combobox', { name: 'Search countries' })
  assert.deepEqual(await row.evaluate(el => [el.offsetWidth, el.offsetHeight]), [316, 48])
  assert.equal(await start.evaluate(el => el.offsetWidth), 48)
  await picker.focus()
  await page.keyboard.press('Enter')
  await countries.waitFor()
  await page.waitForTimeout(350)
  assert(await countries.evaluate(el => document.activeElement === el))
  const dropdown = await menu.boundingBox()
  const anchor = await picker.boundingBox()
  assert(dropdown.y >= 0 && dropdown.y + dropdown.height < anchor.y)
  await screenshot('dropdown')
  const list = menu.getByRole('listbox')
  await list.evaluate(el => { el.scrollTop = el.scrollHeight })
  assert(await list.evaluate(el => el.scrollTop > 0))
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await picker.click()
  await countries.fill('zzzzzz')
  await menu.getByText('No countries found').waitFor()
  await countries.fill('GS')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => localStorage.country === 'GS')
  await menu.waitFor({ state: 'hidden' })
  assert.equal(await picker.evaluate(el => el.offsetWidth), 256)
  await picker.click()
  await countries.waitFor()
  await page.mouse.click(20, 160)
  await menu.waitFor({ state: 'hidden' })
  await picker.click()
  await countries.fill('JP')
  await page.waitForTimeout(550)
  await screenshot('filter')
  await page.getByRole('option').filter({ hasText: 'Japan' }).first().click()
  await page.waitForFunction(() => localStorage.country === 'JP')
  await menu.waitFor({ state: 'hidden' })
  // Heading for Start preloads the site once, however many times the picker opens.
  assert.equal(generation, beforePicker + 1)
  assert.equal(active, generation)
  for (const confirm of [false, true]) {
    await button('About TwoStrangers').click()
    await button('Clear Website Data').click()
    await wait('Clear website data?')
    await button(confirm ? 'Clear Data' : 'Cancel').click()
    await page.locator('[role=alertdialog]').waitFor({ state: 'detached' })
    if (confirm) await wait('Website data cleared')
    assert.equal(clears, Number(confirm))
    // Clearing closes the preloaded view first (the mock asserts no view is open).
    assert.equal(active, confirm ? undefined : generation)
    assert.equal(store.size, 1)
    assert.equal(await page.evaluate(() => localStorage.country), 'JP')
  }
  assert.equal(await site.evaluate(() => localStorage.test), undefined)
  await page.reload()
  await page.locator('.welcome').getByText('Japan', {exact: true}).waitFor()
  const until = async (check, what) => {
    const deadline = Date.now() + 5000
    while (!check() && Date.now() < deadline) await page.waitForTimeout(25)
    assert(check(), what)
  }
  // An unused preload is closed once the user moves away for long enough.
  await page.evaluate(() => { window.__twoWarmMs = 300 })
  await page.mouse.move(5, 300)
  const beforeIdle = generation
  await row.hover()
  await until(() => active === beforeIdle + 1, 'hovering Start preloads the site')
  await page.mouse.move(5, 300)
  await until(() => active === undefined, 'an unused preload is closed')
  await page.evaluate(() => { delete window.__twoWarmMs })
  // Start adopts the preload: the site view is created once, not again on the press.
  const beforeStart = generation
  const savesBeforeStart = clearanceSaves
  await button('Start Chatting').click()
  await pending()
  assert.equal(generation, beforeStart + 1)
  assert.equal(clearanceSaves, savesBeforeStart, 'nothing is saved before the check passes')
  const filterGeneration = active
  const clicksBeforeMatch = autoClicks
  const beforeSkip = alerts.length
  await site.evaluate(() => { search(); match('🇦🇺 Australia'); bubble('Skipped message') })
  await wait('Finding someone in Japan')
  await until(() => clearanceSaves === savesBeforeStart + 1, 'a passed check saves Cloudflare cookies once')
  await page.locator('.skip-count .sr-only', { hasText: /^1$/ }).waitFor()
  assert.equal(await flight.textContent(), '🇦🇺')
  assert.equal(await site.evaluate(() => localStorage.getItem('ts.sound')), '0')
  await page.getByRole('timer', { name: '00:01' }).waitFor()
  assert(!alerts.slice(beforeSkip).some(a => a.sound === 'match'), 'a filtered match stays silent')
  const readsBeforeSearchGap = forcedReads
  await site.evaluate(() => find('.messages').remove())
  await page.waitForTimeout(550)
  assert(forcedReads > readsBeforeSearchGap)
  await site.evaluate(() => search())
  await page.getByRole('timer', { name: '00:02' }).waitFor()
  assert.equal(active, filterGeneration)
  assert.equal(autoClicks - clicksBeforeMatch, 2)
  assert.equal(await page.locator('.skip-count .sr-only').textContent(), '1')
  await screenshot('searching')
  await button('Filter by country').click()
  await countries.fill('Indonesia')
  await page.getByRole('option').filter({ hasText: 'Indonesia' }).first().click()
  await page.locator('.country-dialog').waitFor({ state: 'detached' })
  await wait('Finding someone in Indonesia')
  await page.locator('.skip-count .sr-only', { hasText: /^0$/ }).waitFor()
  await page.getByRole('timer', { name: '00:00' }).waitFor()
  const flag = button('Filter by country').locator('.country-flag')
  assert.equal(await flag.evaluate(el => el.firstChild.nodeValue), '🇮🇩')
  await screenshot('indonesia')
  await button('Filter by country').click()
  await countries.fill('United Arab Emirates')
  await page.getByRole('option').filter({ hasText: 'United Arab Emirates' }).click()
  await page.locator('.country-dialog').waitFor({ state: 'detached' })
  await button('Enter Mini Mode').click()
  await page.setViewportSize({width:360,height:440})
  await wait('Finding someone in United Arab Emirates')
  await page.locator('main.mini').waitFor()
  await screenshot('search-mini')
  assert(await page.locator('.waiting').evaluate(el =>
    el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
  await site.evaluate(() => match('🏳️ Unknown'))
  await page.locator('.waiting p[role=status]').waitFor()
  assert(await page.locator('.waiting').evaluate(el =>
    el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
  await site.evaluate(() => search())
  await page.locator('.waiting p[role=status]').waitFor({ state: 'detached' })
  await button('Expand window').click()
  await page.setViewportSize({width:1000,height:680})
  await button('Any country').click()
  await wait('Looking for a stranger…')
  await button('Filter by country').click()
  await countries.fill('JP')
  await page.getByRole('option').filter({ hasText: 'Japan' }).first().click()
  await wait('Finding someone in Japan')
  assert.equal(store.size, 1)
  // Back-to-back skips must keep up with the filter without delaying a match.
  for (const [country, icon] of [['🇧🇷 Brazil', '🇧🇷'], ['🇨🇦 Canada', '🇨🇦']]) {
    await site.evaluate(country => match(country), country)
    await flight.filter({ hasText: icon }).waitFor()
    assert(await flight.count() <= 2)
  }
  await site.evaluate(() => match('🏳️ Unknown'))
  await page.waitForTimeout(650)
  assert.equal(await flight.count(), 0)
  assert(await page.locator('.search-art.still').isVisible())
  await site.evaluate(() => { find('.peer').textContent = 'Connected to a stranger in 🇯🇵 Japan! Say hi!' })
  await caught('🇯🇵')
  await wait('Stranger connected')
  await input.fill('Draft to keep')
  assert.equal(alerts.slice(beforeSkip).filter(a => a.sound === 'match').length, 1)
  await button('Filter by country').click()
  await countries.fill('Indonesia')
  await page.getByRole('option').filter({ hasText: 'Indonesia' }).first().click()
  await page.locator('.country-dialog').waitFor({ state: 'detached' })
  await page.waitForFunction(() => localStorage.country === 'ID')
  await page.waitForTimeout(1100)
  assert.equal(await input.inputValue(), 'Draft to keep')
  assert.equal(await site.locator('.btn-next--confirm').count(), 0)
  await button('Filter by country').click()
  await countries.fill('JP')
  await page.getByRole('option').filter({ hasText: 'Japan' }).first().click()
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await page.keyboard.press('Meta+s')
  // Opening history from the keyboard puts the caret in its search field.
  await page.waitForFunction(() => document.activeElement?.matches('aside .search input'))
  // Saved chats sit under day headers; "You: " marks the ones you had the last word in.
  await page.locator('nav .section', { hasText: 'Today' }).waitFor()
  const mineLast = [...store.values()].filter(row => row.messages.at(-1).mine).length
  assert.equal(await page.locator('nav .you').count(), mineLast)
  // ↓ steps from the empty search into the list, then through it; Delete asks first.
  await page.keyboard.press('ArrowDown')
  assert(await page.evaluate(() => document.activeElement?.matches('nav a[href="#current"]')))
  await page.keyboard.press('ArrowDown')
  assert(await page.evaluate(() => document.activeElement?.matches('nav a[data-id]')))
  await page.keyboard.press('Backspace')
  await wait('Delete this chat?')
  await button('Cancel').click()
  await page.locator('[role=alertdialog]').waitFor({ state: 'detached' })
  assert.equal(store.size, 1)
  await page.locator('nav a').nth(1).click()
  await page.locator('.archive').waitFor()
  // A saved chat's header says when it was, how long and how many messages.
  await page.locator('.identity small', { hasText: /· (< 1 min|\d+ min) · \d+ messages?$/ }).waitFor()
  assert.equal(await page.locator('.archive .bubble').first().evaluate(el => el.getAnimations().length), 0)
  // Escape leaves the saved transcript for the live chat, and never skips the stranger.
  await page.keyboard.press('Escape')
  await page.locator('.archive').waitFor({ state: 'detached' })
  assert.equal(await site.locator('.btn-next--confirm').count(), 0)
  await page.locator('nav a').nth(1).click()
  await page.locator('.archive').waitFor()
  await site.evaluate(() => bubble('Still here?'))
  await page.locator('.toggle.unread').waitFor()
  assert.equal(await input.isVisible(), false)
  assert.equal(await site.locator('.btn-next--confirm').count(), 0)
  await button('Return to live chat').click()
  assert.equal(await input.inputValue(), 'Draft to keep')
  await page.locator('.current .bubble').filter({hasText:'Still here?'}).waitFor()
  assert.equal(await page.locator('.toggle.unread').count(), 0)
  await site.evaluate(() => end())
  await wait('Finding someone in Japan')
  assert.equal(store.size, 2)
  await page.getByRole('combobox', { name: 'Search history' }).fill('Still here')
  await page.getByRole('option').filter({ hasText: 'Still here' }).first().click()
  await page.locator('.archive').waitFor()
  await page.waitForTimeout(500)
  await screenshot('history')
  await button('History options').click()
  await page.getByText('Delete chat', { exact: true }).click()
  await button('Delete').click()
  await page.locator('[role=alertdialog]').waitFor({ state: 'detached' })
  // Deleting the chat being read opens the next one rather than an empty view.
  await until(() => store.size === 1, 'the chat is deleted')
  await page.locator('nav a.active[data-id]').waitFor()
  await page.locator('.archive').waitFor()
  await page.keyboard.press('Escape')
  await wait('Finding someone in Japan')
  await button('History options').click()
  await page.getByText('Clear history', { exact: true }).click()
  await button('Delete').click()
  await page.locator('[role=alertdialog]').waitFor({ state: 'detached' })
  await wait('No saved chats yet')
  assert.equal(store.size, 0)
  await button('Hide history').click()
  await button('Show history').waitFor()
  // Keep the same search mounted through repeated capacity responses.
  const clock = await page.getByRole('timer').elementHandle()
  const beforeRetry = autoClicks
  await site.evaluate(() => match('🇦🇺 Australia'))
  await until(() => autoClicks === beforeRetry + 2, 'a miss before capacity')
  await page.locator('.skip-count .sr-only', { hasText: /^1$/ }).waitFor()
  await site.evaluate(() => {
    lost()
    find('.hint__text').textContent = 'The server is full right now.'
    window.retries = []
    find('.hint__btn').onclick = () => {
      window.retries.push(performance.now())
      if (window.retries.length === 2) search()
    }
  })
  await site.waitForFunction(() => window.retries.length === 2, null, { timeout: 6500 })
  const attempts = await site.evaluate(() => window.retries)
  assert(attempts[1] - attempts[0] > 1800)
  assert(await clock.evaluate(el => el.isConnected), 'no transition to error or verification')
  assert.equal(await page.locator('.skip-count .sr-only').textContent(), '1')
  await wait('Finding someone in Japan')
  const beforeFastSkip = autoClicks
  await site.evaluate(() => match('🇦🇺 Australia'))
  await until(() => autoClicks === beforeFastSkip + 2, 'normal skipping resumes automatically')
  // A missing retry control offers an exit without guessing or dropping the filter.
  await site.evaluate(() => {
    lost()
    find('.hint__text').textContent = 'Server full'
    find('.hint__btn').disabled = true
  })
  await button('Restart search').waitFor({ timeout: 13500 })
  assert.equal(capacityRequests, 2)
  await wait('Finding someone in Japan')
  assert.equal(active, filterGeneration)
  await button('Stop search').click()
  await button('Start Chatting').waitFor()
  assert.equal(await site.locator('.btn-next--confirm').count(), 0)
  // Stopping reloads the site in the background, so the next Start goes straight to the check.
  await until(() => !!active && active === generation && active !== filterGeneration, 'stopping preloads the site')
  const afterStop = generation
  await page.setViewportSize({width: 660, height: 560})
  await button('Filter by country').click()
  await page.waitForTimeout(500)
  await screenshot('select')
  const smallMenu = await menu.boundingBox()
  assert(smallMenu.y >= 64 && smallMenu.y + smallMenu.height < (await picker.boundingBox()).y)
  await page.getByRole('option').filter({ hasText: 'Any country' }).first().click()
  await page.waitForFunction(() => localStorage.country === '')
  await menu.waitFor({ state: 'hidden' })
  await button('Show history').click()
  await wait('No saved chats yet')
  await page.keyboard.press('Meta+s')
  await button('Show history').waitFor()
  await button('About TwoStrangers').click()
  await page.getByRole('switch', { name: 'Save chat history' }).click()
  await page.keyboard.press('Escape')
  await start.click()
  await pending()
  assert.equal(generation, afterStop, 'Start adopts the page reloaded after Stop')
  // No filter: a capacity response right after verification also stays in search.
  await site.evaluate(() => {
    lost()
    find('.hint__text').textContent = 'The server is currently full.'
  })
  await wait('Looking for a stranger…')
  await site.waitForFunction(() => !find('.hint__btn'), null, { timeout: 4000 })
  assert.equal(capacityRequests, 3)
  await site.evaluate(() => { search(); match(); bubble('Do not save') })
  await page.locator('.conversation .bubble').filter({hasText:'Do not save'}).waitFor()
  await button('Leave and return home').click()
  await button('Start Chatting').waitFor()
  assert.equal(store.size, 0)
  // With saving off, the empty history says so and can turn it back on.
  await button('Show history').click()
  await wait('History saving is off')
  await button('Turn on').click()
  await wait('No saved chats yet')
  assert.equal(await page.evaluate(() => localStorage.saveHistory), 'on')
  await button('Hide history').click()
  // Exercise both clock boundaries without spending an hour in matchmaking.
  const times = await page.evaluate(async () => {
    const { searchClock } = await import('/src/controls.tsx')
    const host = document.createElement('div')
    document.body.append(host)
    const clock = searchClock(host, { seconds: 59 })
    const times = []
    for (const seconds of [59, 60, 3599, 3600]) {
      clock.update({ seconds })
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const el = host.querySelector('[role=timer]')
      times.push([el.ariaLabel, el.querySelectorAll('.clock-colon').length])
    }
    clock.destroy()
    host.remove()
    return times
  })
  assert.deepEqual(times, [['00:59', 1], ['01:00', 1], ['59:59', 1], ['01:00:00', 2]])
  assert.deepEqual(errors, [])
  console.log('Passed country selection, persistence, auto-skip, late flag, history, draft, unread, auto-resume, deletion and stop.')
  }
 } catch (error) {
  const page = browser.contexts().at(-1).pages()[0]
  console.log((await page.locator('body').innerText()).slice(0,400))
  await page.screenshot({ path: '/tmp/failed.png' })
  throw error
} finally {
  await browser.close()
}
