export type Runner = {
  namespace: string
  name: string
  phase: string | null
  repo: string | null
  job: string | null
  run: number | null
  workflow: string | null
  /** How long its job has run. Null or absent when GitHub or an older linux-vm did not say. */
  minutes?: number | null
}

export type Status = {
  vm: string
  scaleSets: { namespace: string; name: string; min: number; max: number; phase: string | null }[]
  runners: Runner[]
  listeners: { name: string; ready: boolean }[]
  queuedState: 'ok' | 'partial' | 'unavailable'
  queued: { repo: string; ref: string; job: string; minutes: number; run: number }[]
}

/** One refresh's totals, for the chart. */
export type Sample = { at: number; running: number; queued: number }

export type View = {
  status: Status | null
  history: Sample[]
  /** The request in flight; empty when idle. */
  step: string
  error: string
  updatedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'arc-status': { view: Shaped<View> }
  }
}
