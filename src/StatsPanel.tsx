import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Clock3, Globe2, LockKeyhole, MessageCircle, MessagesSquare, Pause, Play, Shuffle } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassTabs } from '@/components/liquid-glass/glass-tabs'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { GlassCounter } from '@/components/liquid-glass/glass-counter'
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogFooter, GlassDialogClose, createConfirm } from '@/components/liquid-glass/glass-dialog'
import { control } from './controls'
import { combine, dayKey, type Totals } from './statistics'
import { countryName, flag } from './countries'
import './statistics.css'

const ranges = [
  { value: '1', label: 'Today' }, { value: '7', label: '7 days' },
  { value: '30', label: '30 days' }, { value: '0', label: 'All' },
]
const colours = ['#0a84ff', '#64d2ff', '#b8aaff', '#bf5af2', '#fbc4d7']
const widths = [116, 64, 144, 92, 72, 128, 84, 144, 64, 100, 132, 80]
const bubbles = [...widths, ...widths]
const fade = 'url("data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 1" preserveAspectRatio="none"><linearGradient id="f"><stop offset="0" stop-opacity="0"/><stop offset=".1"/><stop offset=".9"/><stop offset="1" stop-opacity="0"/></linearGradient><rect width="100" height="1" fill="url(#f)"/></svg>'
) + '")'

// Both copies have identical spacing, including the gap at the loop seam.
function Row({ reverse = false }: { reverse?: boolean }) {
  const style = {
    '--glass-marquee-duration': reverse ? '48s' : '40s',
    animationDirection: reverse ? 'reverse' : 'normal',
  } as CSSProperties
  return <div data-glass-marquee="" className="flex w-max" style={style}>
    {[0, 1].map(half => <div key={half} className="flex gap-3 pr-3 min-w-[100cqw] justify-around">
      {bubbles.map((width, i) =>
        <span key={i} className="drifting-message" style={{
          width, backgroundColor: colours[(i + (reverse ? 3 : 0)) % colours.length],
          borderRadius: reverse ? '24px 24px 24px 7px' : '24px 24px 7px 24px',
        }}>{width <= 72 && <><i/><i/><i/></>}</span>)}
    </div>)}
  </div>
}

const ConversationBackdrop = memo(function ConversationBackdrop() {
  return <div aria-hidden="true" className="conversation-backdrop" style={{
    maskImage: fade, WebkitMaskImage: fade, maskSize: '100% 100%', WebkitMaskSize: '100% 100%',
    maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat',
  }}>
    <Row/><Row reverse/>
  </div>
})

function Duration({ ms }: { ms: number }) {
  const seconds = Math.round(ms / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return <span className="stat-duration">
    {hours > 0 && <span><GlassCounter value={hours}/>h</span>}
    {seconds >= 60 && <span><GlassCounter value={minutes}/>m</span>}
    {!hours && <span><GlassCounter value={seconds % 60}/>s</span>}
  </span>
}

function past(n: number) {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d
}

const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

function ActivityChart({ rows, days }: { rows: Totals[], days: number }) {
  const counts = new Map(rows.map(row => [row.day, row.chats]))
  const dates = days ? Array.from({ length: days }, (_, i) => past(days - i - 1))
    : rows.map(({ day }) => new Date(Math.floor(day / 10000), Math.floor(day / 100) % 100 - 1, day % 100))
  const peak = rows.reduce((max, r) => Math.max(max, r.chats), 0)
  if (dates.length === 1) {
    return <p className="stat-date">{dates[0].toLocaleDateString(undefined, { dateStyle: 'full' })}</p>
  }
  const dense = days !== 7 && dates.length > 4
  const label = days ? 'Conversations by day' : 'Conversations by active day'
  return <div role="list" aria-label={label} className="daily-bars" data-dense={dense}>
    {dates.map((date, i) => {
      const key = dayKey(date)
      const count = counts.get(key) ?? 0
      const text = date.toLocaleDateString() + ' · ' + count
      const caption = days === 7 ? weekday.format(date) : shortDate.format(date)
      return <div key={key} role="listitem" aria-label={text} title={text}>
        <div className="daily-track">
          {count > 0 && <i data-peak={count === peak} style={{ height: 100 * count / peak + '%' }}/>}
        </div>
        {(!dense || i === 0 || i === dates.length - 1) && <span>{caption}</span>}
      </div>
    })}
  </div>
}

function Headlines({ rows, days, totals: t }: { rows: Totals[], days: number, totals: Totals }) {
  const stage = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(false)
  // The stage starts at the top of a newly opened panel. Mount its glass
  // with the correct playback mode so focus doesn't rebuild it on frame two.
  const [active, setActive] = useState(() => !document.hidden && document.hasFocus())
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let visible = true
    const sync = () => {
      setReduced(motion.matches)
      setActive(visible && !document.hidden && document.hasFocus())
    }
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync() })
    observer.observe(stage.current!)
    motion.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    window.addEventListener('blur', sync)
    sync()
    return () => {
      observer.disconnect()
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
      window.removeEventListener('blur', sync)
    }
  }, [])
  const live = active && !reduced && !paused
  return <div ref={stage} className="stats-stage" data-playing={live}>
    <ConversationBackdrop/>
    <div className="stats-width stats-pair">
      <GlassCard live={live} blur={11} tint={0.7} className="stats-widget p-5">
        <h3><MessagesSquare/>Conversations</h3>
        <div className="stat-figure"><GlassCounter value={t.chats}/></div>
        <ActivityChart rows={rows} days={days}/>
      </GlassCard>
      <GlassCard live={live} blur={11} tint={0.7} className="stats-widget time-widget p-5">
        <h3><Clock3/>Time chatting</h3>
        {!reduced && <div className="motion-toggle">
          <GlassButton material="tinted" size="sm" className="w-8 !px-0 bg-[#383940] text-white"
            aria-label={paused ? 'Play background' : 'Pause background'} title={paused ? 'Play background' : 'Pause background'}
            onClick={() => setPaused(!paused)} icon={paused ? <Play/> : <Pause/>}/>
        </div>}
        <div className="stat-figure" data-long={t.duration >= 3600000000}><Duration ms={t.duration}/></div>
        <dl className="time-details">
          <div><dt>Average chat</dt><dd>{t.chats ? <Duration ms={t.duration / t.chats}/> : '—'}</dd></div>
          <div><dt>Longest chat</dt><dd><Duration ms={t.longest}/></dd></div>
        </dl>
      </GlassCard>
    </div>
  </div>
}

function Countries({ totals }: { totals: Totals }) {
  const regions = Object.entries(totals.countries).sort((a, b) => b[1] - a[1])
  return <GlassCard className="stats-widget country-widget p-5" data-single={regions.length <= 1}>
    <h3><Globe2/>Countries <GlassCounter value={regions.length}/></h3>
    {regions.length <= 1 && <span className="country-art" aria-hidden="true"><Globe2 strokeWidth={0.45}/></span>}
    {!regions.length ? <p>No countries identified yet.</p> :
      <ol aria-label="Top countries">
        {regions.slice(0, 5).map(([code, n]) =>
          <li key={code}>
            <span aria-hidden="true">{flag(code)}</span>
            <span title={countryName(code)}>{countryName(code)}</span>
            {regions.length > 1 && <span className="region-meter"><i style={{ width: 100 * n / regions[0][1] + '%' }}/></span>}
            <span><GlassCounter value={n}/>{regions.length === 1 && (n === 1 ? ' match' : ' matches')}</span>
          </li>)}
      </ol>}
  </GlassCard>
}

function Details({ totals: t }: { totals: Totals }) {
  const messages = t.sent + t.received
  const attempts = t.matches + t.skips
  return <div className="stats-width stats-details">
    <div className="stats-pair">
      <GlassCard className="stats-widget message-widget p-5">
        <h3><MessageCircle/>Messages</h3>
        <div className="stat-figure" data-long={messages >= 10000000}><GlassCounter value={messages}/></div>
        <div className="message-split" aria-hidden="true">
          {!!t.sent && <i style={{ flex: t.sent }}/>}
          {!!t.received && <i className="received" style={{ flex: t.received }}/>}
        </div>
        <div className="message-legend">
          <span><GlassCounter value={t.sent}/> sent</span>
          <span><GlassCounter value={t.received}/> received</span>
        </div>
      </GlassCard>
      <Countries totals={t}/>
    </div>
    <GlassCard className="stats-widget matching-widget px-5 py-4">
      <h3><Shuffle/>Matchmaking</h3>
      <dl>
        <div><dt>Average search</dt><dd>{t.matches ? <Duration ms={t.search / t.matches}/> : '—'}</dd></div>
        <div><dt>Auto-skipped</dt><dd><GlassCounter value={t.skips}/></dd></div>
        <div><dt>Acceptance</dt><dd>{attempts ? <><GlassCounter value={Math.round(100 * t.matches / attempts)}/>%</> : '—'}</dd></div>
      </dl>
    </GlassCard>
  </div>
}

export const statistics = control(({ rows, reset, enabled, failed }: {
  rows: Totals[], reset: () => void, enabled: boolean, failed: boolean
}) => {
  const [range, setRange] = useState('7')
  const [ask] = useState(() => createConfirm())
  const days = Number(range)
  const from = days ? dayKey(past(days - 1)) : 0
  const data = rows.filter(row => row.day >= from)
  const totals = combine(data)
  return <section className="statistics" aria-label="Personal statistics">
    <GlassTabs aria-label="Statistics range" value={range} onValueChange={setRange} options={ranges} size="sm"/>
    {failed || !data.length ?
      <GlassCard className="stats-width stats-empty p-5">
        {failed ? <p role="alert">Statistics unavailable. Reopen this view to try again.</p>
          : <><MessagesSquare aria-hidden="true"/><p>No activity recorded for this period.</p></>}
      </GlassCard> :
      <>
        <Headlines rows={data} days={days} totals={totals}/>
        <Details totals={totals}/>
      </>}
    <div className="stats-width stats-footer">
      <p><LockKeyhole size={13}/>{enabled ? 'Encrypted on this Mac · No message text' : 'Recording paused · Change this in About'}</p>
      <GlassButton size="sm" disabled={!rows.length} material="tinted" className="bg-[#303137] text-white"
        onClick={async () => { if (await ask()) reset() }}>Reset statistics</GlassButton>
    </div>
    <GlassDialog alert controller={ask.controller}><GlassDialogContent>
      <GlassDialogTitle>Reset statistics?</GlassDialogTitle>
      <GlassDialogDescription>All recorded totals will be erased. Chats and bookmarks will stay on this Mac.</GlassDialogDescription>
      <GlassDialogFooter><GlassDialogClose>Cancel</GlassDialogClose>
      <GlassDialogClose variant="destructive" value="confirm">Reset</GlassDialogClose></GlassDialogFooter>
    </GlassDialogContent></GlassDialog>
  </section>
})
