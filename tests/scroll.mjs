import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

// Drive the actual launcher with synthetic messages. Keep all motion on
// the browser's real clock, including a long typewriter reveal.
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 620 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    window.isTauri = true
    const messages = []
    let dirty = true
    window.append = (text, mine = false) => {
      messages.push({ id: messages.length + 1, at: Date.now(), mine, text })
      dirty = true
    }
    window.append('Hello!')
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      invoke: async (name, args) => {
        if (name === 'privacy_status') return { ready: true, site: { current: 'https://twostrangers.social/' } }
        if (name === 'list_history') return [{ id: 'past', country: 'Japan', text: 'Saved conversation', at: Date.now() }]
        if (name === 'read_history') return structuredClone(messages)
        if (name === 'prepare_chat') return 1
        if (name === 'chat_action') {
          if (args.action.kind === 'start') return { accepted: true }
          if (!dirty) return {}
          dirty = false
          return { state: { epoch: 1, country: '🇮🇩 Indonesia', phase: 'live', limit: 1000,
            typing: false, confirming: false, messages: structuredClone(messages) } }
        }
        return false
      },
    }
  })
  await page.goto('http://localhost:1420/')
  await page.locator('.launch-arrow').click()
  const log = page.locator('.conversation .transcript')
  const bar = page.locator('.conversation .chat-rail')
  const jump = page.getByRole('button', { name: 'Jump to latest' })
  const atEnd = () => page.waitForFunction(() => {
    const el = document.querySelector('.conversation .transcript')
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 2
  })
  await log.waitFor()
  assert(await bar.isHidden())
  await page.evaluate(() => {
    for (let i = 0; i < 50; i++) window.append(i % 2 ? 'That sounds good! What time?' : 'How about a walk by the river?', i % 2 === 1)
  })
  await bar.waitFor()
  await atEnd()
  assert.equal(await bar.getAttribute('aria-valuenow'), '100')
  assert((await bar.locator('.chat-thumb').boundingBox()).height >= 32)
  // A burst types only the last incoming bubble. Check that the animated
  // text keeps graphemes intact and a click completes it immediately.
  const family = '👩‍👩‍👧‍👦'
  await page.evaluate(unit => {
    window.append('First'.repeat(90))
    window.append(unit.repeat(80))
  }, family)
  const typed = log.locator('.bubble span[aria-hidden=true]')
  await page.waitForFunction(() => document.querySelectorAll('.conversation .bubble').length === 53)
  assert.equal(await typed.nth(-2).textContent(), 'First'.repeat(90))
  const partial = await typed.last().textContent()
  assert(partial.length > 0 && partial.length < family.length * 80)
  assert.equal(partial.length % family.length, 0)
  await typed.last().evaluate(el => el.click())
  assert.equal(await typed.last().textContent(), family.repeat(80))
  await atEnd()
  await log.hover()
  await page.mouse.wheel(0, -36)
  await jump.waitFor()
  const top = await log.evaluate(el => el.scrollTop)
  await page.evaluate(() => window.append('Still reading? '.repeat(35)))
  await page.waitForTimeout(1600)
  assert.equal(await log.evaluate(el => el.scrollTop), top)
  if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + '/thread.png'})
  await jump.click()
  await atEnd()
  // A discrete mouse wheel step should have intermediate frames.
  const samples = await log.evaluate(async el => {
    const start = el.scrollTop
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, cancelable: true }))
    const values = []
    for (let n = 0; n < 20; n++) {
      await new Promise(requestAnimationFrame)
      values.push(start - el.scrollTop)
    }
    return values
  })
  assert(samples.some(n => n > 0 && n < 120))
  assert(Math.abs(samples.at(-1) - 120) <= 1)
  const thumb = await bar.locator('.chat-thumb').boundingBox()
  const rail = await bar.boundingBox()
  await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + 6)
  await page.mouse.down()
  await page.mouse.move(rail.x + 10, rail.y + 4, { steps: 6 })
  await page.mouse.up()
  assert.equal(await log.evaluate(el => el.scrollTop), 0)
  // Interrupt Jump to latest mid-flight. A new message must not undo it.
  await jump.click()
  await page.waitForFunction(() => document.querySelector('.transcript').scrollTop > 0)
  const interrupted = await log.evaluate(el => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, cancelable: true }))
    return el.scrollTop
  })
  await jump.waitFor()
  await page.evaluate(() => window.append('Another message', true))
  await page.waitForTimeout(500)
  assert(await log.evaluate(el => el.scrollTop) < interrupted)
  await jump.click()
  await atEnd()
  await bar.press('Home')
  await jump.waitFor()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await jump.click()
  assert(await log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight <= 2))
  await page.getByRole('button', { name: 'Show history' }).click()
  await page.locator('a[href="#past"]').click()
  const archive = page.locator('.archive .chat-rail')
  await archive.waitFor()
  await archive.press('Home')
  assert.equal(await page.locator('.archive .transcript').evaluate(el => el.scrollTop), 0)
  assert.deepEqual(errors, [])
  console.log('Passed wheel easing, thumb drag, keyboard, reading position, interrupted jump, Reduce Motion and saved chats.')
} finally { await browser.close() }
