import assert from 'node:assert/strict'
import { Notifier, BURST_MS } from '../src/notify.ts'

let now = 0
let timers = []
let sent = []
let prefs = { enabled: true, previews: false }
let target = 'Japan'
const notifier = new Notifier(
  alert => sent.push(alert),
  () => prefs,
  () => target,
  () => now,
  (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t },
  t => { timers = timers.filter(x => x !== t) },
)
function advance(ms) {
  now += ms
  for (const t of timers.filter(t => t.at <= now)) { timers = timers.filter(x => x !== t); t.fn() }
}
const base = { epoch: 1, skipped: 0, phase: 'searching', country: null, messages: [], typing: false, confirming: false, limit: 1000 }
const msg = (id, text, mine = false) => ({ id, at: 0, mine, text })
const take = () => { const out = sent; sent = []; return out }

// Searching never notifies, even across many skip counter updates.
notifier.update(base, { ...base, skipped: 7 })
assert.equal(take().length, 0)

// Match found: sound + attention, includes the country.
const live = { ...base, phase: 'live', country: '🇯🇵 Japan' }
notifier.update(base, live)
let [a] = take()
assert.deepEqual([a.title, a.sound, a.attention, a.count], ['Stranger connected', 'match', true, 1])
assert.match(a.body, /Japan/)
// Neither a repeated snapshot nor typing should replay the answer sound.
notifier.update(live, live)
notifier.update(live, { ...live, typing: true })
assert.deepEqual(take(), [])

// A burst within 5 s right after connecting is combined into one silent alert.
let s1 = { ...live, messages: [msg(1, 'hi')] }
notifier.update(live, s1)
let s2 = { ...s1, messages: [...s1.messages, msg(2, 'me', true), msg(3, 'secret text')] }
notifier.update(s1, s2)
assert.equal(take().length, 0)
advance(BURST_MS)
;[a] = take()
assert.deepEqual([a.title, a.count, a.sound, a.attention], ['2 new messages', 2, null, false])
assert.doesNotMatch(a.body, /secret/, 'text hidden by default')
assert.match(a.body, /Japan/)

// After the window passes, one message goes out right away; previews show text.
now += BURST_MS
prefs = { ...prefs, previews: true }
const s3 = { ...s2, messages: [...s2.messages, msg(4, '  hello\n  there ')] }
notifier.update(s2, s3)
;[a] = take()
assert.deepEqual([a.title, a.body], ['New message', 'hello there'])
prefs = { ...prefs, previews: false }

// My own messages never notify.
now += BURST_MS
notifier.update(s3, { ...s3, messages: [...s3.messages, msg(5, 'mine', true)] })
assert.equal(take().length, 0)

// Stranger left flushes pending messages first, then says what happens next.
const s4 = { ...s3, messages: [...s3.messages, msg(6, 'bye')] }
notifier.update(s3, s4)
assert.equal(take().length, 1)
const s5 = { ...s4, messages: [...s4.messages, msg(7, 'really bye')] }
notifier.update(s4, s5)
notifier.update(s5, { ...s5, phase: 'ended', rematch: 3 })
const [flushed, left] = take()
assert.equal(flushed.title, 'New message')
assert.deepEqual([left.title, left.sound], ['Stranger left', null])
assert.match(left.body, /New search in 3s.*Japan/)
target = ''
notifier.update(live, { ...live, phase: 'ended' })
assert.match(take()[0].body, /Next/)
target = 'Japan'

// A new match in a new epoch counts its own messages from zero.
const next = { ...base, epoch: 2, phase: 'live', country: '🇯🇵 Japan', messages: [msg(1, 'yo')] }
now += BURST_MS
notifier.update({ ...s5, phase: 'ended' }, next)
assert.deepEqual(take().map(x => x.sound), ['match'])
advance(BURST_MS)
assert.deepEqual(take().map(x => x.title), ['New message'])

// The pause notification uses the actual count from the session.
notifier.update({ ...base, skipped: 499 }, { ...base, skipped: 500, phase: 'paused' })
;[a] = take()
assert.deepEqual([a.title, a.sound, a.attention], ['Search paused', 'default', true])
assert.match(a.body, /500 skips/)
notifier.update({ ...base, phase: 'paused' }, { ...base, phase: 'paused' })
assert.equal(take().length, 0)

// Disabled: nothing, and pending bursts are dropped.
now += BURST_MS
notifier.update(live, { ...live, messages: [msg(1, 'a')] })
notifier.update({ ...live, messages: [msg(1, 'a')] }, { ...live, messages: [msg(1, 'a'), msg(2, 'b')] })
take()
prefs = { enabled: false, previews: false }
notifier.update(base, live)
advance(BURST_MS * 2)
assert.equal(take().length, 0)

// reset() drops a waiting burst (chat closed).
prefs = { enabled: true, previews: false }
now += BURST_MS
notifier.update(live, { ...live, messages: [msg(1, 'a')] })
take()
notifier.update({ ...live, messages: [msg(1, 'a')] }, { ...live, messages: [msg(1, 'a'), msg(2, 'b')] })
notifier.reset()
advance(BURST_MS * 2)
assert.equal(take().length, 0)

console.log('Passed match, combined messages, hidden and shown previews, own messages, left, new epoch, pause, disabled and reset.')
