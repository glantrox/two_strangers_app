import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

// This fixture models the persistent views, reused composer and rebuilt
// transcript on twostrangers.social. All requests are fulfilled locally.
const fixture = `<!doctype html><meta charset="utf-8">
<div id="view-landing">
  <a id="startBtn" href="/chat">Start Chatting</a>
  <div class="verify-slot" hidden>
    <div class="verify-widget"></div>
    <p class="verify-status" hidden>Verifying…</p>
    <p class="verify-error" hidden>Error code: 200500</p>
    <button class="verify-retry" hidden>Try again</button>
  </div>
</div>
<div id="view-chat" hidden>
  <div class="peer" hidden></div>
  <div class="messages"></div>
  <div class="hint" hidden>
    <p class="hint__text"></p>
    <button class="hint__btn" hidden>Try again</button>
  </div>
  <div class="typing"></div>
  <form>
    <button type="button" class="btn-next" disabled>Skip</button>
    <input class="composer__input" maxlength="1000" disabled>
    <button class="composer__send" disabled>Send</button>
  </form>
</div>
<div class="crash" hidden></div>
<script>
const $ = s => document.querySelector(s)
const input = $('input'), next = $('.btn-next'), peer = $('.peer')
let rows = [], starts = 0
$('#startBtn').onclick = e => {
  e.preventDefault()
  starts++
  $('#startBtn').hidden = true
  $('.verify-slot').hidden = false
}
$('.verify-retry').onclick = () => {
  $('.verify-error').hidden = $('.verify-retry').hidden = true
}
function render() {
  $('.messages').replaceChildren(...rows.map(([kind, text]) => {
    const item = document.createElement('div')
    item.className = 'msg msg--' + kind
    item.textContent = text
    return item
  }))
}
function line(text, kind = 'them') { rows.push([kind, text]); render() }
function waitForPeer(hint = 'Looking for someone…', retry = false) {
  $('#view-landing').hidden = true
  $('#view-chat').hidden = $('.hint').hidden = false
  $('.hint__text').textContent = hint
  $('.hint__btn').hidden = !retry
  next.classList.remove('btn-next--confirm')
  peer.hidden = input.disabled = $('.composer__send').disabled = next.disabled = true
  if (!hint.startsWith('Reconnecting')) { rows = []; render() }
}
function match() {
  $('.hint').hidden = true
  peer.hidden = input.disabled = $('.composer__send').disabled = next.disabled = false
  peer.textContent = 'Connected to a stranger in 🇮🇩 Indonesia! Say hi!'
}
$('.hint__btn').onclick = () => waitForPeer()
next.onclick = () => {
  if (input.disabled || next.classList.contains('btn-next--confirm')) waitForPeer()
  else next.classList.add('btn-next--confirm')
}
$('form').onsubmit = e => { e.preventDefault(); line(input.value, 'me'); input.value = '' }
</script>`

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true,
})
try {
  const site = await browser.newPage()
  await site.route('**/*', route => route.fulfill({ contentType: 'text/html', body: fixture }))
  await site.addInitScript({ path: 'src-tauri/src/bridge.js' })
  await site.goto('https://twostrangers.social/')
  const act = action => site.evaluate(action => window.__twoChat(action), action)
  const read = async (force = false) => (await act({ kind: 'read', force })).state
  const click = async (kind, args = {}) => (await act({ kind, ...args })).accepted
  assert(await site.locator('.verify-slot').isHidden())
  assert(await click('start'))
  await site.waitForFunction(() => starts === 1, null, { timeout: 2500 })
  assert.equal(await click('start'), false)
  assert.equal((await read()).verification.stage, 'loading')
  await site.evaluate(() => { $('.verify-status').hidden = false })
  assert.equal((await read()).verification.stage, 'validating')
  await site.evaluate(() => { $('.verify-error').hidden = false })
  assert.deepEqual((await read()).verification, { stage: 'rejected', code: 200500, retryable: false })
  assert.equal(await click('retryVerification'), false)
  await site.evaluate(() => { $('.verify-retry').hidden = false })
  assert(await click('retryVerification'))
  assert.equal((await read()).phase, 'verify')
  await site.evaluate(() => waitForPeer())
  assert.equal((await read()).phase, 'searching')
  await site.evaluate(() => { match(); line('hello') })
  const first = await read()
  assert.equal(first.phase, 'live')
  assert.equal(first.country, '🇮🇩 Indonesia')
  await site.evaluate(() => { line('hello'); $('.typing').classList.add('is-on') })
  const second = await read()
  assert(second.typing && second.append)
  assert.equal(second.messages.length, 1)
  assert(second.messages[0].id > first.messages[0].id)
  assert(await click('send', { match: first.epoch, text: 'hello' }))
  const sent = await read()
  assert(sent.append && sent.messages.length === 1 && sent.messages[0].mine)
  const full = [...first.messages, ...second.messages, ...sent.messages]
  assert.deepEqual((await read(true)).messages, full)
  await site.evaluate(() => waitForPeer('Reconnecting…'))
  assert.equal(await read(), undefined)
  await site.evaluate(() => match())
  const resumed = await read(true)
  assert.equal(resumed.epoch, first.epoch)
  assert.deepEqual(resumed.messages, full)
  const skip = { match: first.epoch, target: '🇯🇵', ended: false }
  assert(await click('auto', { ...skip, confirm: false }))
  assert((await read()).confirming)
  assert(await click('auto', { ...skip, confirm: true }))
  await site.evaluate(() => { match(); line('hello') })
  const fresh = await read()
  assert(fresh.epoch > first.epoch)
  assert(fresh.messages[0].id > sent.messages[0].id)
  assert.equal(await click('send', { match: first.epoch, text: 'stale' }), false)
  // Site notices and cards can appear mid-chat, between ordinary messages.
  await site.evaluate(() => line('Contact sharing unlocked', 'sys msg--unlocked'))
  const notice = await read(true)
  assert.equal(notice.compatibility.messages, 'known')
  assert.deepEqual(notice.messages, fresh.messages)
  await site.evaluate(() => {
    line('Icebreaker prompt', 'card msg--ice')
    line('Still here')
    $('.msg--card').insertAdjacentHTML('beforeend', '<span data-direction="incoming">Card label</span>')
  })
  const afterCard = await read()
  assert.equal(afterCard.compatibility.messages, 'known')
  assert(afterCard.append)
  assert.deepEqual(afterCard.messages.map(m => m.text), ['Still here'])
  assert(await click('send', { match: fresh.epoch, text: 'yes' }))
  const reply = await read(true)
  assert.deepEqual(reply.messages.map(m => [m.mine, m.text]), [[false, 'hello'], [false, 'Still here'], [true, 'yes']])
  assert(await click('next', { match: fresh.epoch, confirm: false }))
  assert((await read()).confirming)
  await site.evaluate(() => line('Unknown row', 'unexpected'))
  // The old snapshot is healthy, but the page changed between polls.
  assert.equal(await click('next', { match: fresh.epoch, confirm: true }), false)
  assert.equal(await click('send', { match: fresh.epoch, text: 'stale' }), false)
  const unknown = await read()
  assert.equal(unknown.compatibility.messages, 'recovering')
  assert.deepEqual(unknown.messages, reply.messages)
  assert.equal(await click('next', { match: fresh.epoch, confirm: true }), false)
  await site.evaluate(() => { rows.pop(); render() })
  assert.equal((await read()).compatibility.messages, 'known')
  await site.evaluate(() => { waitForPeer(); match() })
  const rapid = await read()
  assert(rapid.epoch > fresh.epoch)
  await site.evaluate(() => waitForPeer('Reconnecting…'))
  assert.equal(await read(), undefined)
  await site.evaluate(() => { next.disabled = false; line('Left', 'end') })
  await site.evaluate(() => {
    $('.messages').insertAdjacentHTML('beforeend',
      '<div class="end-links"><a class="end-discord">X</a><a class="end-discord">Discord</a></div>')
  })
  const ended = await read()
  assert.equal(ended.compatibility.messages, 'known')
  assert.equal(ended.messages.length, 0)
  await site.evaluate(() => $('.messages').insertAdjacentHTML('beforeend', '<p>Unclassified</p>'))
  assert.equal(await click('next', { match: rapid.epoch, confirm: false }), false)
  await site.evaluate(() => $('.messages').lastChild.remove())
  assert.equal(ended.phase, 'ended')
  assert.equal(ended.country, first.country)
  assert(await click('next', { match: rapid.epoch, confirm: false }))
  await site.evaluate(() => waitForPeer('The server is full right now.', true))
  assert.equal((await read()).phase, 'busy')
  // A capacity-only retry must not click a reused button after the hint changes.
  assert(await site.evaluate(() => {
    const accepted = window.__twoChat({ kind: 'retryCapacity' }).accepted
    waitForPeer('Connection lost.', true)
    return accepted
  }))
  await site.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
  assert.equal((await read()).phase, 'lost')
  assert.equal(await click('retryCapacity'), false)
  await site.evaluate(() => { waitForPeer('Server is full', true); $('.hint__btn').disabled = true })
  assert.equal(await click('retryCapacity'), false)
  await site.evaluate(() => { $('.hint__btn').disabled = false })
  assert(await click('retryCapacity'))
  await site.waitForFunction(() => $('.hint__btn').hidden)
  assert.equal((await read()).phase, 'searching')
  await site.evaluate(() => { $('.crash').hidden = false })
  assert.equal((await read()).phase, 'error')
  console.log('Passed persistent views, verification, transcript rebuilds, resume, rapid rematching and recovery.')
} finally {
  await browser.close()
}
