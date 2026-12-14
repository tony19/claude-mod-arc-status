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

/** One finished job: when it was seen to end, about how long it ran, and what started it. */
export type JobRun = { at: number; minutes: number; ref?: string }

/** One refresh's totals, for the chart. */
export type Sample = { at: number; running: number; queued: number }

export type View = {
  status: Status | null
  history: Sample[]
  /** Finished jobs the pane saw over the last 48 hours, oldest first, by repo and job name. */
  runs: Record<string, JobRun[]>
  /** The request in flight; empty when idle. */
  step: string
  error: string
  updatedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'arc-status': {
      view: Shaped<View>
      /** The job whose run times the pane shows instead of the list, by repo and job name. */
      selected: string | null
    }
  }
}
