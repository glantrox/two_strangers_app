import { invoke } from '@tauri-apps/api/core'
import type { Snapshot } from './session'

export type Preview = { bookmarked?: boolean, customTitle?: string | null, id: string, country: string | null, at: number, text: string, mine?: boolean, count?: number, started?: number }
export type Archive = Preview & { messages: Snapshot['messages'] }

// Serialize writes and deletes. Keep the high water mark after Clear History
// so that a typing event doesn't put cleared messages back on disk.
export class History {
  private queue: Promise<unknown> = Promise.resolve()
  private epoch = -1
  private current = ''
  private last = 0
  private country: string | null = null

  private run<T>(operation: () => Promise<T>) {
    const result = this.queue.then(operation)
    this.queue = result.catch(() => {})
    return result
  }

  reset() {
    this.epoch = -1
    this.current = ''
  }

  get id() { return this.current }

  metadata(id: string, bookmarked: boolean, title?: string | null) {
    return this.run(() => invoke('update_metadata', { id, bookmarked, title: title || null }))
  }

  record(state: Snapshot, enabled = true) {
    if (state.phase !== 'live' && state.phase !== 'ended') {
      this.reset()
      return
    }
    if (state.epoch !== this.epoch) {
      this.epoch = state.epoch
      this.current = crypto.randomUUID()
      this.last = 0
      this.country = null
    }
    if (!enabled) {
      this.last = state.messages.at(-1)?.id ?? this.last
      this.country = state.country
      return
    }
    const id = this.current
    let first = state.messages.length
    while (first && state.messages[first - 1].id > this.last) first--
    const messages = state.messages.slice(first)
    if (!messages.length && (!this.last || state.country === this.country)) return
    this.last = messages.at(-1)?.id ?? this.last
    this.country = state.country
    return this.run(async () => {
      await invoke('save_history', { id, country: state.country, messages })
      return messages.length > 0
    })
  }

  list(query = '') {
    return this.run(async () => {
      const rows = await invoke<Preview[]>('list_history', { query })
      return rows.filter(row => row.id !== this.current)
    })
  }

  read(id: string) {
    return this.run(() => invoke<Snapshot['messages']>('read_history', { id }))
  }

  remove(id: string | null) {
    return this.run(() => invoke('delete_history', { id }))
  }

  open() {
    return this.run(() => invoke('open_history'))
  }
}
