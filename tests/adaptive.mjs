import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { diagnostics } from '../src/compatibility.ts'
import { Filter } from '../src/filter.ts'

const site = 'https://twostrangers.social/'
const script = await readFile('src-tauri/src/bridge.js', 'utf8')
const landing = `<!doctype html><meta charset="utf-8"><title>TwoStrangers</title>
  <aside><button>Start chat</button></aside>
  <main><section>
    <button aria-label="Start chatting" onclick="this.hidden=true;document.querySelector('[data-verification]').hidden=false">Go</button>
    <button style="display:none">Start chat</button>
    <div data-verification hidden><div class="verify-widget"></div><p role="status">Verifying…</p></div>
  </section></main>`
const chat = `<nav><button>Next</button><button>Send</button></nav>
  <aside><input placeholder="Message"><button>Send</button></aside>
  <div data-country-code="ID"></div>
  <section role="log"><div data-sender="stranger">Next</div></section>
  <div role="status">Stranger is typing</div>
  <form onsubmit="event.preventDefault(); window.sent++">
    <button type="button" aria-label="Next stranger" onclick="window.nextClicks++">→</button>
    <div><textarea placeholder="Write a message"></textarea></div>
    <div><button type="submit" aria-label="Send message">↑</button></div>
    <div hidden><button>Send</button></div>
  </form>`
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true,
})
try {
  async function setup(probe, html = landing) {
    const page = await browser.newPage()
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: html }))
    await page.addInitScript({ content: `(() => { const twoProbeOnly = ${probe}; ${script} })();` })
    await page.goto(site)
    return page
  }
  const probe = await setup(true)
  assert.equal(await probe.evaluate(() => localStorage.getItem('ts.sound')), null)
  assert.deepEqual(await probe.evaluate(() => window.__twoInspect()), { start: 'label', ready: true, branded: true })
  assert(await probe.evaluate(() => !window.__twoChat && document.querySelector('[data-verification]').hidden))
  const duplicate = await setup(false, landing + '<button>Start chat</button>')
  assert.equal(await duplicate.evaluate(() => window.__twoInspect().start), 'ambiguous')
  await duplicate.evaluate(() => window.__twoChat({ kind: 'start' }))
  await duplicate.waitForTimeout(180)
  assert(await duplicate.evaluate(() => document.querySelector('[data-verification]').hidden))

  const page = await setup(false)
  assert.equal(await page.evaluate(() => localStorage.getItem('ts.sound')), '0')
  const act = (kind, args = {}) => page.evaluate(action => window.__twoChat(action), { kind, ...args })
  const read = async () => (await act('read', { force: true })).state
  assert((await act('start')).accepted)
  await page.waitForFunction(() => !!document.querySelector('[data-two-panel]'), null, { timeout: 2000 })
  assert.equal((await read()).verification.stage, 'validating')
  await page.evaluate(html => { document.body.innerHTML = html; window.sent = window.nextClicks = 0 }, chat)
  const first = await read()
  assert.equal(first.phase, 'live')
  assert.equal(first.typing, true)
  assert.equal(first.country, '🇮🇩 Indonesia')
  assert.equal(first.messages[0].mine, false)
  assert.equal(first.compatibility.messages, 'structure')
  for (const key of ['input','next','send']) assert.equal(first.compatibility[key], 'label')
  const args = { text: 'private draft', match: first.epoch }
  await page.evaluate(() => { document.querySelector('textarea').disabled = true })
  assert.equal((await read()).compatibility.input, 'recovering')
  assert.equal((await act('send', args)).accepted, false)
  await page.evaluate(() => { document.querySelector('textarea').disabled = false })
  assert.equal((await read()).epoch, first.epoch)
  assert((await act('send', args)).accepted)
  await page.evaluate(() => document.querySelector('form').insertAdjacentHTML('beforeend', '<button id="other">Send</button>'))
  assert.equal((await read()).compatibility.send, 'ambiguous')
  assert.equal((await act('send', args)).accepted, false)
  assert.equal(await page.evaluate(() => window.sent), 1)
  assert((await act('next', { match: first.epoch, confirm: false })).accepted)
  await page.evaluate(() => {
    document.querySelector('#other').remove()
    document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" id="skip">Skip</button>')
    document.querySelector('textarea').remove()
  })
  const missing = await read()
  assert.equal(missing.phase, 'live')
  assert.equal(missing.compatibility.input, 'recovering')
  assert.equal(missing.compatibility.next, 'ambiguous')
  assert.equal((await act('next', { match: first.epoch, confirm: false })).accepted, false)
  assert.equal(await page.evaluate(() => window.nextClicks), 1)
  await page.evaluate(() => {
    document.querySelector('#skip').remove()
    document.querySelector('form').insertAdjacentHTML('beforeend', '<div contenteditable="true" aria-label="Message"></div>')
    const banner = document.querySelector('[data-country-code]')
    banner.dataset.countryCode = 'Japan'
  })
  const recovered = await read()
  assert.equal(recovered.epoch, first.epoch)
  assert.equal(recovered.country, '🇯🇵 Japan')
  assert.deepEqual(recovered.messages, first.messages)
  assert((await act('send', args)).accepted)
  await page.evaluate(() => {
    document.querySelector('[data-country-code]').remove()
    document.querySelector('[role=log]').innerHTML = '<p>Unrecognized message</p>'
  })
  const unknown = await read()
  assert.deepEqual(unknown.messages, first.messages)
  assert.equal(unknown.compatibility.messages, 'recovering')
  assert.equal((await act('send', args)).accepted, false)
  const filter = new Filter()
  filter.decide(unknown, '🇮🇩', 0)
  assert.equal(filter.decide(unknown, '🇮🇩', 6000), 'hide')
  assert.equal((await act('auto', { match: first.epoch, confirm:false, ended:false, target:'🇮🇩' })).accepted, false)
  const report = diagnostics({ at: 0, source:'session', results: { send:'known', input:args.text, draft:args.text } }, site + 'private')
  assert(!report.includes('private'))
  assert.deepEqual(JSON.parse(report).results, { send:'known' })
  // Measure inside the page to exclude Playwright serialization. Changing
  // a row forces real validation, whereas typing must reuse the transcript.
  const scans = await page.evaluate(async () => {
    const log = document.querySelector('[role=log]')
    const read = () => window.__twoChat({ kind: 'read', force: true }).state
    const contains = Node.prototype.contains
    let calls = 0
    Node.prototype.contains = function (node) { calls++; return contains.call(this, node) }
    const results = []
    try {
      for (const n of [100, 500, 1000, 2000]) {
        log.innerHTML = '<div class="msg msg--them">fixture</div>'.repeat(n)
        await Promise.resolve()
        calls = 0
        const first = read()
        const checks = calls
        const cost = change => {
          const times = []
          for (let k = 0; k < 9; k++) {
            if (change) log.lastChild.textContent = String(k)
            const t = performance.now()
            const current = read()
            times.push(performance.now() - t)
            if (change && current.messages.at(-1).text !== String(k)) throw Error('Stale transcript')
          }
          return +times.sort((a,b) => a-b)[4].toFixed(2)
        }
        results.push({ n, checks, length: first.messages.length, cachedMs: cost(false), changedMs: cost(true) })
      }
    } finally { Node.prototype.contains = contains }
    return results
  })
  for (const row of scans) {
    assert.equal(row.length, row.n)
    assert(row.checks < row.n * 4, 'Transcript scan must not compare all pairs of rows')
  }
  console.table(scans)
  console.log('Passed read-only checks, nested verification, semantic controls, ambiguous actions, draft safety and redaction.')
} finally {
  await browser.close()
}
