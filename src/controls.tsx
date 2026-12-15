import { GlassTabs } from '@/components/liquid-glass/glass-tabs'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { MapPin, Star, Pin, PinOff, Minimize2, Maximize2, ChartColumn, Pencil } from 'lucide-react'
import type { Rematch } from './filter'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Search, LoaderCircle, ChevronDown, X, Info, RotateCw, SkipForward, PanelLeft, Globe2, Ellipsis, MessagesSquare, Trash2 } from 'lucide-react'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { GlassLayer, GlassSwap, lightGlass } from '@/components/liquid-glass/glass-layer'
import { Button } from '@ui-sdk/react/button'
import { GlassButton } from '@/components/liquid-glass'
import { GlassCounter } from '@/components/liquid-glass/glass-counter'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassSearch } from '@/components/liquid-glass/glass-search'
import { GlassPopover, GlassPopoverClose, GlassPopoverTrigger, GlassPopoverTitle, GlassPopoverDescription, GlassPopoverContent } from '@/components/liquid-glass/glass-popover'
import { GlassDropdownMenu, GlassDropdownMenuTrigger, GlassDropdownMenuContent, GlassDropdownMenuItem } from '@/components/liquid-glass/glass-dropdown-menu'
import { GlassDialog, GlassDialogTrigger, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogFooter, GlassDialogClose, createConfirm } from '@/components/liquid-glass/glass-dialog'
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast'
import { countries, flag, countryName } from './countries'
import { components, diagnostics, keys, methods, reasons, summary, type Report } from './compatibility'
import type { Preview } from './history'
import type { Action, Snapshot } from './session'

// Keep the same React root across Svelte updates so the input retains focus.
export function control<T extends object>(Component: React.ComponentType<T>) {
  const View = memo(Component)
  return (node: HTMLElement, props: T) => {
    const root = createRoot(node)
    function update(next: T) {
      root.render(<View {...next} />)
    }
    update(props)
    return { update, destroy: () => root.unmount() }
  }
}

const icons = { 'Enter Mini Mode': Minimize2, 'Expand window': Maximize2, 'Pin window': Pin, 'Unpin window': PinOff,
  'Bookmark chat': Star, 'Remove bookmark': Star, 'Rename chat': Pencil, 'Personal statistics': ChartColumn, 'Show history': PanelLeft, 'Hide history': PanelLeft, 'Leave and return home': ArrowLeft }
export const toolButton = control(({ label, activate, disabled }: {
  label: keyof typeof icons, activate: () => void, disabled?: boolean
}) => {
  const Icon = icons[label]
  return (
    <GlassButton
      material="tinted" className="w-10 !px-0 bg-[#303137] text-white" 
      icon={<Icon fill={label === 'Remove bookmark' ? '#ffc35a' : 'none'} />} aria-label={label} title={label}
      disabled={disabled} onClick={activate}
    />
  )
})

export const retryButton = control(({ retry }: { retry: () => void }) => (
  <GlassButton material="tinted" className="bg-[#3478ed] text-white" icon={<RotateCw />} onClick={retry}>
    Try again
  </GlassButton>
))

const ClockPart = memo(GlassCounter)
const timeFormat = { minimumIntegerDigits: 2, useGrouping: false } as const

export const searchClock = control(({ seconds, compact }: { seconds: number, compact?: boolean }) => {
  const hours = Math.floor(seconds / 3600)
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (hours) parts.unshift(hours)
  const label = parts.map(n => String(n).padStart(2, '0')).join(':')
  return (
    <div className={compact ? 'search-clock compact' : 'search-clock'} role="timer" aria-label={label} aria-live="off">
      {parts.map((part, i) => (
        <span key={parts.length - i} aria-hidden="true">
          {i > 0 && <span className="clock-colon">:</span>}
          <ClockPart value={part} locales="en-US" format={timeFormat} />
        </span>
      ))}
    </div>
  )
})

// Plain text that changes the way glass labels do (letters out of a blur).
// ASCII only: it splits by code point, which would break flag emoji.
export const swapText = control(({ text }: { text: string }) => <GlassSwap>{text}</GlassSwap>)

export const skipCount = control(({ skipped }: { skipped: number }) => (
  <span className="skip-count">
    <GlassCounter value={skipped} locales="en-US" /> skipped
  </span>
))

export const latestButton = control(({ jump }: { jump: () => void }) => (
  <GlassButton size="sm" material="tinted" className="bg-[#393a41] text-white" icon={<ArrowDown />} onClick={jump}>
    Jump to latest
  </GlassButton>
))

// GlassButton (md, tinted) whose glass can swell on demand. GlassButton does not pass
// `pulse` to its GlassLayer, and the kit's files stay unchanged, so this mirrors its markup.
function SwellButton({ pulse, pulseHold, icon, children, className = '', ...rest }: {
  pulse: unknown, pulseHold?: number, icon?: React.ReactNode, children?: React.ReactNode, className?: string
} & Omit<React.ComponentProps<typeof Button>, 'children' | 'className' | 'render'>) {
  return (
    <Button data-glass-host="" type="button" className={'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-semibold whitespace-nowrap select-none outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:opacity-40 [&_svg]:shrink-0 h-10 gap-2 px-5 text-sm [&_svg]:size-4 ' + className} {...rest}>
      <GlassLayer material="tinted" pulse={pulse} pulseHold={pulseHold} />
      {/* The label stretches with the glass while it swells. */}
      <span className="inline-flex items-center gap-2" style={{ scale: 'var(--glass-bend, 1)' }}>
        <GlassSwap>{children}</GlassSwap>
        {icon && <GlassSwap>{icon}</GlassSwap>}
      </span>
    </Button>
  )
}

// Wait for the conversation's entrance and the glass's first frame before swelling.
const MATCH_SWELL_DELAY = 180

type Composer = {
  mini: boolean
  noSend: boolean
  noNext: boolean
  countdown: number
  visible: boolean
  live: boolean
  confirming: Snapshot['confirming']
  limit: number
  next: () => void
  act: (action: Action) => Promise<boolean>
}

// A draft changes every keystroke. Only the empty/nonempty boundary
// affects the buttons, so keep their glass and icon trees stable.
const NextButton = memo(function NextButton({ countdown, matched, mini, confirming, next, disabled }:
  Pick<Composer, 'countdown' | 'mini' | 'confirming' | 'next'> & { matched: number, disabled: boolean }) {
  return (
    <SwellButton
      pulse={matched} pulseHold={0.3} icon={countdown ? undefined : <SkipForward />} title={countdown ? "Waiting for Skip" : "Next stranger (Esc)"}
      aria-label={countdown ? 'Skip in ' + countdown + 's' : confirming ? 'Skip?' : 'Next'}
      className={(mini ? 'w-10 ' : 'w-24 ') + '!px-0 text-white ' + (confirming ? 'bg-[#a63449]' : 'bg-[#303137]')}
      onClick={next} disabled={disabled}
    >
      {countdown ? (mini ? '' : 'Skip ') + countdown + 's' : mini ? null : confirming ? 'Skip?' : 'Next'}
    </SwellButton>
  )
})

const SendButton = memo(function SendButton({ disabled }: { disabled: boolean }) {
  return (
    <GlassButton
      type="submit" size="sm" material="tinted" className="!absolute right-1 w-8 !px-0 bg-[#0879f9] text-white"
      disabled={disabled} aria-label="Send" icon={<ArrowUp />}
    />
  )
})

export const composer = control(({ mini, visible, live, noSend, noNext, countdown, confirming, limit, next, act }: Composer) => {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const focus = () => form.current?.querySelector('input')?.focus({ preventScroll: true })
  // Each composer belongs to one match (the conversation is keyed by epoch). When the
  // stranger connects and the chat is on screen, Next swells and the field lights up once.
  const [matched, setMatched] = useState(0)
  const greeted = useRef(false)
  useEffect(() => {
    if (!live || !visible || greeted.current) return
    greeted.current = true
    let played = false
    const timer = window.setTimeout(() => {
      played = true
      setMatched(n => n + 1)
      const field = form.current?.querySelector('[data-glass-host]:has(input)')
      if (field) lightGlass(field)
    }, MATCH_SWELL_DELAY)
    // Interrupted before it played (the chat was hidden): try again when it shows.
    return () => { clearTimeout(timer); if (!played) greeted.current = false }
  }, [live, visible])

  useEffect(() => {
    if (!live) setDraft('')
    else if (visible) focus()
  }, [live, visible])

  // Coming back to the window mid-chat: the caret is back in the field, ready to type.
  useEffect(() => {
    if (!live || !visible) return
    const refocus = () => {
      if (!document.activeElement?.closest('input, textarea, [contenteditable]')) focus()
    }
    window.addEventListener('focus', refocus)
    return () => window.removeEventListener('focus', refocus)
  }, [live, visible])

  async function send(event: React.FormEvent) {
    event.preventDefault()
    if (!visible || noSend || sending || !live || !draft.trim()) return
    setSending(true)
    const accepted = await act({ kind: 'send', text: draft })
    if (accepted) setDraft('')
    setSending(false)
    focus()
  }

  return (
    <form ref={form} className="composer" autoComplete="off" onSubmit={send}>
      <NextButton countdown={countdown} matched={matched} mini={mini} confirming={confirming} next={next} disabled={sending || noNext} />
      <Field name="message" className="min-w-0 flex-1">
        <FieldLabel className="sr-only">Message</FieldLabel>
        <GlassInput
          size="md" material="tinted" className="w-full bg-[#27282e] text-white" inputClassName="pr-8 !text-[15px]"
          placeholder={live ? 'Message a stranger…' : 'Conversation ended'}
          maxLength={limit} clearable={false} disabled={!live} readOnly={sending}
          value={draft} onValueChange={setDraft}
        />
      </Field>
      <SendButton disabled={!live || noSend || sending || !draft.trim()} />
    </form>
  )
})

export { toast }
export const notifications = control(() => (
  <GlassToaster className="app-toasts" side="top" align="center" offset={0} gather={false} />
))
export const actionButton = control(({ label, activate, primary, disabled }: {
  label: string, activate: () => void, primary?: boolean, disabled?: boolean
}) => (
  <GlassButton disabled={disabled} material="tinted" className={primary ? 'bg-[#0879f9] text-white' : 'bg-[#303137] text-white'} onClick={activate}>
    {label}
  </GlassButton>
))

const circle = '!h-10 w-10 !px-0'

type CompatibilityControls = {
  report?: Report
  probing: boolean
  checkCompatibility: () => Promise<void>
}
function CompatibilityPanel({ report, probing, checkCompatibility, site, disabled }: CompatibilityControls & {
  site?: string, disabled: boolean
}) {
  const [manualCopy, setManualCopy] = useState(false)
  async function copy() {
    if (!report || !site) return
    try {
      await navigator.clipboard.writeText(diagnostics(report, site))
      toast.success('Diagnostics copied')
    } catch { setManualCopy(true) }
  }
  const overall = summary(report)
  return <details className="compatibility">
    <summary>Website compatibility <span data-health={overall}>{overall}</span></summary>
    <div className="privacy-controls">
      <p>{site && new URL(site).hostname}</p>
      <p aria-live="polite">{report ? (report.source === 'session' ? 'Last session' : 'Landing page') +
        ' · ' + new Date(report.at).toLocaleString() : 'No check yet'}</p>
      {report?.incident && <p>
        {reasons[report.incident.reason]} · {report.incident.outcome}
        {report.incident.affected.length > 0 && <><br />{report.incident.affected.map(k => components[k]).join(', ')}</>}
        <br />{report.incident.attempts} recovery {report.incident.attempts === 1 ? 'attempt' : 'attempts'}
      </p>}
      <dl>{keys.map(key => {
        const method = report?.results[key]
        return <div key={key}><dt>{components[key]}</dt>
          <dd data-health={method}>{method ? methods[method] : 'Not observed'}</dd></div>
      })}</dl>
      <p>A check loads the home page without starting a chat. Other controls are checked during a session.</p>
      <button disabled={disabled || !site} onClick={checkCompatibility}>{probing ? 'Checking…' : 'Check compatibility'}</button>
      <button disabled={disabled || !report || !site} onClick={copy}>Copy diagnostics</button>
      {manualCopy && report && site && <label className="flex-col gap-2">Select the report and press ⌘C
        <textarea readOnly className="w-full select-text" rows={5} aria-label="Diagnostics"
          onFocus={event => event.target.select()} value={diagnostics(report, site)} />
      </label>}
    </div>
  </details>
}

export type Preferences = Rematch & { stats: boolean, privateStats: boolean }
type PrivacyControls = CompatibilityControls & {
  prefs: Preferences
  configure: (change: Partial<Preferences>) => void
  privacy?: { ready: boolean, legacy: boolean, site: { current: string, previous?: string } }
  encrypted?: boolean
  saving: boolean
  savePreference: (enabled: boolean) => void
  notifying: boolean
  previews: boolean
  notifyPreference: (key: 'notifications' | 'notificationPreviews', enabled: boolean) => void
  typewriter: boolean
  typewriterPreference: (enabled: boolean) => void
  clear: () => Promise<void>
  disabled: boolean
  checking: boolean
  check: () => void
  proposal: string
  switchSite: (approved: string | null) => Promise<void>
  cancel: () => void
}
export const help = control(({ prefs, configure, report, probing, checkCompatibility, clear, disabled, privacy, encrypted, saving, savePreference, notifying, previews, notifyPreference, typewriter, typewriterPreference, checking, check, proposal, switchSite, cancel }: PrivacyControls) => {
  const [ask] = useState(() => createConfirm())
  async function confirmClear() {
    if (await ask()) await clear()
  }
  return <>
    <GlassPopover tempo="quick">
      <GlassPopoverTrigger className={circle} aria-label="About TwoStrangers" title="About TwoStrangers"><Info /></GlassPopoverTrigger>
      <GlassPopoverContent over="edge" align="end" className="about-popup">
        <GlassPopoverTitle>How it works</GlassPopoverTitle>
        <GlassPopoverDescription>Country filters skip other matches. Choose when to search again below.</GlassPopoverDescription>
        <GlassPopoverDescription>Enter sends. Escape twice skips. ⌘S opens your chat history.</GlassPopoverDescription>
        <CompatibilityPanel report={report} site={privacy?.site.current} probing={probing}
          disabled={disabled || checking} checkCompatibility={checkCompatibility} />
        <div className="privacy-controls">
          <Switch theme="dark" size="sm" label="Typewriter effect" checked={typewriter} disabled={disabled} onChange={typewriterPreference} />
          <p>Stranger messages type out as they arrive.</p>
        </div>
        <div className="privacy-controls">
          <strong>Privacy</strong>
          <p>{!privacy ? 'Checking protections…' : privacy.ready ? 'Cloudflare cookies may persist after quit · Analytics blocked' : 'Website protections unavailable'}</p>
          <p>Drafts stay here until you send.</p>
          <Switch theme="dark" size="sm" label="Save chat history" checked={saving} disabled={disabled} onChange={savePreference} />
          <p>{encrypted === undefined ? 'Checking encryption…' : encrypted ? 'Encrypted on this Mac · Kept until you delete it' : 'History unavailable · Saving paused'}</p>
          <Switch theme="dark" size="sm" label="Notifications" checked={notifying} disabled={disabled} onChange={v => notifyPreference('notifications', v)} />
          <Switch theme="dark" size="sm" label="Show message text" checked={previews} disabled={disabled || !notifying} onChange={v => notifyPreference('notificationPreviews', v)} />
          <p>{notifying ? 'A sound plays when you connect. Banners appear only in the background.' + (previews ? ' Message text can appear on your lock screen.' : '') : 'Off'}</p>
        </div>
        <div className="preferences">
          <strong>Smart rematch</strong>
          <Switch theme="dark" size="sm" label="Filtered chats" checked={prefs.filtered} onChange={filtered => configure({ filtered })} />
          <Switch theme="dark" size="sm" label="Any country" checked={prefs.any} onChange={any => configure({ any })} />
          <span>Countdown</span>
          <GlassTabs size="sm" aria-label="Rematch delay" value={String(prefs.delay)} onValueChange={v => configure({delay:Number(v)})}
            options={[1,3,5,10].map(n => ({ value:String(n),label:n+'s' }))} />
          <strong>Personal statistics</strong>
          <Switch theme="dark" size="sm" label="Record totals" checked={prefs.stats} onChange={stats => configure({ stats })}/>
          <Switch theme="dark" size="sm" label="Also when history is off" disabled={!prefs.stats} checked={prefs.privateStats} onChange={privateStats => configure({ privateStats })}/>
          <p>Encrypted totals stay on this Mac until reset. No message text is included.</p>
        </div>
        <div className="privacy-controls">
          {privacy?.legacy && <p>Website data from a previous version is still on this Mac.</p>}
          <GlassPopoverClose disabled={disabled} onClick={confirmClear}>Clear Website Data</GlassPopoverClose>
          <button disabled={disabled || checking || !privacy} onClick={check}>{checking ? 'Checking…' : 'Check website address'}</button>
          {privacy?.site.previous && <GlassPopoverClose disabled={disabled || checking} onClick={() => switchSite(null)}>Return to {new URL(privacy.site.previous).hostname}</GlassPopoverClose>}
        </div>
      </GlassPopoverContent>
    </GlassPopover>
    <GlassDialog alert open={!!proposal} onOpenChange={open => { if (!open) cancel() }}>
      <GlassDialogContent>
        <GlassDialogTitle>TwoStrangers may have moved</GlassDialogTitle>
        <GlassDialogDescription className="break-all">Current address · {privacy?.site.current}</GlassDialogDescription>
        <GlassDialogDescription className="break-all">Proposed address · {proposal}</GlassDialogDescription>
        <GlassDialogDescription>Only continue if you trust this address. A redirect doesn’t prove ownership.</GlassDialogDescription>
        <GlassDialogFooter>
          <GlassDialogClose>Cancel</GlassDialogClose>
          <GlassDialogClose variant="solid" onClick={() => switchSite(proposal)}>Check and switch</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
    <GlassDialog alert controller={ask.controller}>
      <GlassDialogContent>
        <GlassDialogTitle>Clear website data?</GlassDialogTitle>
        <GlassDialogDescription>This removes the site’s cookies, cache and local storage from this app now instead of when you quit. Your chat history and country preference stay on this Mac.</GlassDialogDescription>
        <GlassDialogFooter>
          <GlassDialogClose>Cancel</GlassDialogClose>
          <GlassDialogClose variant="solid" value="confirm">Clear Data</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  </>
})

type Picker = { code: string, choose: (code: string) => void }
const anyCountry = { value: 'any', label: countryName(''), icon: flag(''), keywords: [] }

// Only an exact country code changes the ordering. The search controls
// still receive every keystroke for their own filtering.
function useCountryChoices(code: string, query: string) {
  const value = query.trim().toUpperCase()
  const exact = value.length === 2 ? value : ''
  return useMemo(() => countryChoices(code, exact), [code, exact])
}

function countryChoices(code: string, query: string) {
  const current = countries.find(c => c.value === code)
  const selected = { ...(current ?? anyCountry), description: 'Selected' }
  const items = current ? [selected, anyCountry, ...countries.filter(c => c !== current)] : [selected, ...countries]
  // Put exact two-letter codes before partial name matches in both pickers.
  const exact = items.find(c => c.value === query)
  return exact ? [{ ...exact, label: exact.value + ' · ' + exact.label }, ...items.filter(c => c !== exact)] : items
}

type Start = Picker & {
  start: () => void
  /** The user is heading for Start: the launcher may preload the site. */
  intent?: () => void
  disabled: boolean
  failed: boolean
  state: 'idle' | 'pending' | 'success'
}

// The two buttons share one glass surface. Only the right button starts work.
// Drive the droplet from session state so a site-initiated recheck looks the same.
export const startButton = control(({ code, choose, start, intent, state, failed, disabled }: Start) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const choices = useCountryChoices(code, query)
  const options = useMemo(() => choices.map(item => (
    <CommandItem key={item.value} value={item.value} label={item.label} keywords={item.keywords}
      title={item.label} className="country-option">
      <span className="country-flag" aria-hidden="true">{item.icon}</span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.value === (code || 'any') && <Check size={16} aria-label="Selected" />}
    </CommandItem>
  )), [choices, code])
  const merged = state !== 'idle'
  const status = state === 'success' ? 'Verified' : state === 'pending' ? 'Verifying' : ''
  const action = failed ? 'Try again' : 'Start Chatting'
  const country = countryName(code)
  return (
    <div className="launch-row" data-glass-host="" data-glass-tempo="quick" data-state={state}
      onPointerEnter={intent} onFocus={intent}>
      <GlassLayer material="tinted" droplet={merged ? 'merged' : 'apart'} pull={false} />
      <Popover open={open && !merged} onOpenChange={value => {
        if (value) { setQuery(''); toast.dismiss(); intent?.() }
        setOpen(value)
      }}>
        <PopoverTrigger className="launch-country" aria-label="Filter by country" aria-description={country}
          title={country} disabled={disabled || merged}>
          <GlassSwap><span className="country-flag" aria-hidden="true">{flag(code)}</span></GlassSwap>
          <span className="min-w-0 flex-1 truncate text-left"><GlassSwap>{country}</GlassSwap></span>
          <ChevronDown size={17} aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent className="country-menu" side="top" sideOffset={12} align="start"
          aria-label="Filter by country" initialFocus="input">
          <Command query={query} onQueryChange={setQuery} filter="contains"
            onAction={value => { choose(value === 'any' ? '' : value); setOpen(false) }}>
            <div className="country-query">
              <Search size={17} aria-hidden="true" />
              <CommandInput aria-label="Search countries" placeholder="Country or code" autoComplete="off" />
            </div>
            <CommandEmpty>
              <span className="block py-5 text-center text-sm text-neutral-400">No countries found</span>
            </CommandEmpty>
            <CommandList className="country-options">
              {options}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <span role="status" className="launch-status"><GlassSwap>{status}</GlassSwap></span>
      <button type="button" className="launch-arrow" data-glass-drop="" aria-label={status || action}
        title={merged ? undefined : action} aria-busy={state === 'pending'} aria-disabled={disabled || merged}
        onClick={() => { if (!merged && !disabled) { setOpen(false); start() } }}>
        <GlassSwap>
          {state === 'success' ? <Check size={19} data-glass-draw="" /> :
            state === 'pending' ? <LoaderCircle size={18} data-glass-spin="" /> : <ArrowRight size={19} />}
        </GlassSwap>
      </button>
    </div>
  )
})

export const filterButton = control(({ code, choose, live }: Picker & { live: boolean }) => {
  const [open, setOpen] = useState(false)
  const results = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  useEffect(() => {
    if (!open) return
    toast.dismiss()
    const box = results.current
    const surface = box?.querySelector('[data-glass-host]')
    if (!box || !surface) return
    // GlassSearch expands out of flow. Fit the sheet to it without moving
    // the input as the user narrows the results.
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      const height = Math.ceil(entry.contentRect.height) + 'px'
      cancelAnimationFrame(frame)
      if (box.style.height !== height) {
        frame = requestAnimationFrame(() => { box.style.height = height })
      }
    })
    observer.observe(surface)
    box.querySelector('input')?.focus()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [open])
  const choices = useCountryChoices(code, query)
  const title = (live ? 'Next search · ' : '') + countryName(code)
  return (
    <GlassDialog open={open} onOpenChange={value => { if (value) setQuery(''); setOpen(value) }}>
      <GlassDialogTrigger aria-label="Filter by country" title={title}
        size="md" material="tinted" className="w-10 !px-0 bg-[#303137] text-white">
        <span className="flex items-center">
          {!code ? <MapPin /> : <span className="country-flag" aria-hidden="true">{flag(code)}</span>}
        </span>
      </GlassDialogTrigger>
      <GlassDialogContent className="country-dialog text-left" tint={0.8}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col gap-4">
            <GlassDialogTitle>{live ? 'Next search' : 'Filter by country'}</GlassDialogTitle>
            <GlassDialogDescription className="!text-sm">
              {live ? 'Your current chat will stay connected.' : 'Other countries are skipped automatically.'}
            </GlassDialogDescription>
          </div>
          <GlassDialogClose className="w-12 !px-0" aria-label="Cancel"><X /></GlassDialogClose>
        </div>
        <div ref={results} className="country-results" onKeyDownCapture={e => {
          if (e.key === 'Escape' && e.target instanceof HTMLInputElement && !e.target.value) {
            e.stopPropagation()
            setOpen(false)
          }
        }}>
          <GlassSearch label="Search countries" placeholder="Country or code" tempo="quick"
            material="clear" tint={0.94} className="w-full" onQueryChange={setQuery}
            layers={[{ value: 'country', label: 'All', icon: <Globe2 />, items: choices }]}
            defaultLayer="country" limit={choices.length} empty="No countries found"
            onAction={item => { choose(item.value === 'any' ? '' : item.value); setOpen(false) }} />
        </div>
      </GlassDialogContent>
    </GlassDialog>
  )
})

export const historySearch = control(({ search, select }: {
  search: (query: string) => Promise<Preview[]>, select: (row: Preview) => void
}) => {
  const results = useRef(new Map<string, Preview>())
  return (
    <GlassSearch label="Search history" placeholder="Search history" tempo="quick" material="clear"
      className="w-full" layers={[{
        value: 'history', label: 'Chats', icon: <MessagesSquare />,
        search: async (query, signal) => {
          const rows = await search(query)
          if (signal.aborted) return []
          results.current = new Map(rows.map(row => [row.id, row]))
          return rows.map(row => ({ value: row.id, label: row.customTitle || row.country || 'Country unknown', description: row.text.slice(0, 60) }))
        },
      }]} onAction={item => {
        const row = results.current.get(item.value)
        if (row) select(row)
      }} />
  )
})

// Rows (context menu, Delete key) ask through the same confirm dialog as the ⋯ menu.
let deleteRequest: ((id: string | null) => void) | undefined
export function confirmDelete(id: string | null) { deleteRequest?.(id) }

export const historyMenu = control(({ selected, remove, rename, star, marked }: {
  rename: () => void, star: () => void, marked: boolean
  selected: string | null, remove: (id: string | null, reset: boolean) => void
}) => {
  const [ask] = useState(() => createConfirm())
  const [reset, setReset] = useState(false)
  const resetRef = useRef(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  async function confirm(id: string | null) {
    setDeleting(id)
    setReset(false)
    resetRef.current = false
    if (await ask()) remove(id, !id && resetRef.current)
  }
  useEffect(() => {
    const request = (id: string | null) => void confirm(id)
    deleteRequest = request
    return () => { if (deleteRequest === request) deleteRequest = undefined }
  })
  return <>
    <GlassDropdownMenu tempo="quick">
      <GlassDropdownMenuTrigger className={circle} aria-label="History options"><Ellipsis /></GlassDropdownMenuTrigger>
      <GlassDropdownMenuContent align="end">
        {selected && <GlassDropdownMenuItem onSelect={star}>{marked ? 'Remove bookmark' : 'Bookmark chat'}</GlassDropdownMenuItem>}
        {selected && <GlassDropdownMenuItem onSelect={rename}>Rename chat</GlassDropdownMenuItem>}
        {selected && <GlassDropdownMenuItem destructive onSelect={() => void confirm(selected)}>Delete chat</GlassDropdownMenuItem>}
        <GlassDropdownMenuItem destructive onSelect={() => void confirm(null)}>Clear history</GlassDropdownMenuItem>
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
    <GlassDialog alert controller={ask.controller}>
      <GlassDialogContent>
        <GlassDialogTitle>{deleting ? 'Delete this chat?' : 'Clear all history?'}</GlassDialogTitle>
        <GlassDialogDescription>{deleting ? 'This transcript will be removed from this Mac.' : 'All chats and bookmarks, including saved messages from the current chat, will be deleted. Statistics stay unless you reset them.'} This can’t be undone.</GlassDialogDescription>
        {!deleting && <Checkbox theme="dark" label="Also reset statistics" checked={reset} onChange={value => { resetRef.current = value; setReset(value) }} />}
        <GlassDialogFooter>
          <GlassDialogClose>Cancel</GlassDialogClose>
          <GlassDialogClose variant="destructive" value="confirm"><Trash2 size={16} /> Delete</GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  </>
})

export const historyTabs = control(({ saved, change }: { saved: boolean, change: (saved:boolean) => void }) =>
  <GlassTabs size="sm" aria-label="History filter" value={saved ? 'saved' : 'all'} onValueChange={v => change(v === 'saved')}
    options={[{value:'all',label:'All chats'}, {value:'saved',label:'Bookmarks',icon:<Star/>}]}/>)

export const renameDialog = control(({ row, close, save }: {
  row: Preview, close: () => void, save: (title:string) => void
}) => {
  const [title,setTitle] = useState(row.customTitle || '')
  return <GlassDialog open onOpenChange={open => { if (!open) close() }}>
    <GlassDialogContent>
      <GlassDialogTitle>Rename chat</GlassDialogTitle>
      <GlassDialogDescription>Leave blank to use the country name.</GlassDialogDescription>
      <form onSubmit={e => { e.preventDefault(); save(title.trim()) }}>
        <Field name="title"><FieldLabel className="sr-only">Chat name</FieldLabel>
          <GlassInput autoFocus maxLength={80} value={title} onValueChange={setTitle}
            placeholder={row.country || 'Country unknown'} className="w-full bg-[#27282e] text-white" material="tinted" />
        </Field>
        <GlassDialogFooter>
          <GlassDialogClose type="button">Cancel</GlassDialogClose>
          <GlassButton type="submit" className="bg-[#0879f9] text-white" material="tinted">Save</GlassButton>
        </GlassDialogFooter>
      </form>
    </GlassDialogContent>
  </GlassDialog>
})

export const compactMenu = control(({ open, history, stats, leave, star, marked, available }: {
  open: (sheet: 'Regions' | 'Interests') => void, history: () => void, stats: () => void, leave: () => void, star: () => void, marked: boolean, available: boolean
}) => <GlassDropdownMenu tempo="quick">
  <GlassDropdownMenuTrigger className={circle} aria-label="More actions"><Ellipsis/></GlassDropdownMenuTrigger>
  <GlassDropdownMenuContent align="end">
    {available && <GlassDropdownMenuItem onSelect={star}>{marked ? 'Remove bookmark' : 'Bookmark chat'}</GlassDropdownMenuItem>}
    <GlassDropdownMenuItem onSelect={() => open('Regions')}>Regions</GlassDropdownMenuItem>
    <GlassDropdownMenuItem onSelect={() => open('Interests')}>Interests</GlassDropdownMenuItem>
    <GlassDropdownMenuItem onSelect={history}>History</GlassDropdownMenuItem>
    <GlassDropdownMenuItem onSelect={stats}>Personal statistics</GlassDropdownMenuItem>
    <GlassDropdownMenuItem destructive onSelect={leave}>Leave and return home</GlassDropdownMenuItem>
  </GlassDropdownMenuContent>
</GlassDropdownMenu>)
