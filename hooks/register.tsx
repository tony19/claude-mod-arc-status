import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { JobRun, Runner, Sample, Status, View } from '../types'
import { chartSvg, paceOf, progressSvg, runsSvg, WINDOW_MS } from './chart'
import type { Pace } from './chart'

const PANE = 'arc-status'
const EVERY_MS = 60_000
const SLOW_MINUTES = 5
const KEEP_MS = 48 * 60 * 60_000
const PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
const view = atom(
  { plugin: 'arc-status', key: 'view' } as const,
  { status: null, history: [], runs: {}, step: '', error: '', updatedAt: 0 } as View,
  { shape: 'view-3' },
)
const selected = atom({ plugin: 'arc-status', key: 'selected' } as const, null as string | null)

const clean = (line: string) => line.replace(/\u001b\[[0-9;]*m/g, '').replace(/^==> /, '').trim()

const runUrl = (repo: string, run: number) => `https://github.com/${repo}/actions/runs/${run}`

// What a job was triggered by, from its workflow ref: the pull request, else the branch or tag.
const refName = (workflow: string | null) => {
  const pr = workflow?.match(/@refs\/pull\/(\d+)\//)?.[1]

  return pr ? `PR #${pr}` : workflow?.match(/@refs\/(?:heads|tags)\/(.+)$/)?.[1]
}

// A runner pod is not a running job: ARC keeps one while it starts, sits idle, finishes or fails.
const runnerState = (r: Status['runners'][number]) => {
  if (r.phase === 'Failed') return 'failed'
  if (r.phase === 'Succeeded') return 'finishing'
  if (r.job) return 'running'

  return r.phase === 'Running' ? 'idle' : 'starting'
}

// Job times are kept by repo and job name, so a job's runs on every branch and PR count together.
const jobKey = (r: Runner) => `${r.repo}\t${r.job}`

/** A job seen running at the last refresh, by runner pod: ARC's pods are ephemeral, one job each. */
type Seen = Record<string, { key: string; minutes: number; at: number; ref?: string }>
/** A job that finished, with about how long it ran. */
type Done = JobRun & { key: string }

// GitHub's Actions performance metrics have no API, so job times are kept here, for 48 hours, and only
// while the pane polls. A job seen at one refresh and gone at the next ended in between: GitHub's
// minutes are rounded down, so it ran about half a minute more, plus half the gap.
async function trackJobs($: EngineInterface, runners: Runner[], now: number) {
  const seen = ((await $.store.get('seen')) ?? {}) as Seen
  const done = (((await $.store.get('done')) ?? []) as Done[]).filter(d => d.at > now - KEEP_MS)
  const next: Seen = {}
  for (const r of runners) {
    if (runnerState(r) !== 'running') continue
    const key = jobKey(r)
    if (r.minutes != null) next[r.name] = { key, minutes: r.minutes, at: now, ref: refName(r.workflow) }
    // GitHub did not answer this time; the pod still runs the same job.
    else if (seen[r.name]?.key === key) next[r.name] = seen[r.name]
  }
  for (const [name, last] of Object.entries(seen)) {
    // After a longer gap (the pane was closed) there is no telling when the job ended.
    if (next[name]?.key !== last.key && now - last.at <= 3 * EVERY_MS) {
      const minutes = last.minutes + 0.5 + (now - last.at) / 120_000
      done.push({ at: now, key: last.key, minutes, ref: last.ref })
    }
  }
  await $.store.set('seen', next)
  await $.store.set('done', done)

  const runs: View['runs'] = {}
  for (const { key, ...run } of done) (runs[key] ??= []).push(run)

  return runs
}

// The uptime text's look for each pace; the colors are the pie's, see paceOf.
const PACE_PROPS: Record<Pace, { dimColor?: true; color?: 'success' | 'warning' | 'error' }> = {
  dim: { dimColor: true },
  plain: {},
  success: { color: 'success' },
  warning: { color: 'warning' },
  error: { color: 'error' },
}

const pace = (minutes: number | null | undefined, avg: number | undefined) => PACE_PROPS[paceOf(minutes, avg) ?? 'plain']

const average = (runs: JobRun[] | undefined) =>
  runs?.length ? Math.round(runs.reduce((sum, r) => sum + r.minutes, 0) / runs.length) : undefined

// A row of block glyphs for the terminal, which draws no SVG: one per run, as tall as its time.
const spark = (runs: JobRun[]) => {
  const peak = Math.max(...runs.map(r => r.minutes))

  return runs.map(r => '▁▂▃▄▅▆▇█'[Math.min(7, Math.floor((r.minutes / peak) * 7.999))]).join('')
}

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

// Module state: a reload starts it over, and the reload's session.start starts the timer again.
let timer: Timer | undefined
let isBusy = false
const warned = new Set<number>()

const stop = () => {
  timer?.cancel()
  timer = undefined
}

async function refresh($: EngineInterface, script: string) {
    if (isBusy) return
    isBusy = true
    try {
      await update($, view, v => ({ ...v, step: 'Starting', error: '' }))
      const child = $.process.spawn({
        argv: ['/bin/bash', '-c', 'exec "${0:-$HOME/bin/linux-vm}" --ci arc-status --json', script],
        env: { PATH },
      })
      let out = ''
      const said: string[] = []
      for await (const { stream, text } of child) {
        if (stream === 'stdout') {
          out += text
          continue
        }
        const lines = text.split(/[\r\n]+/).map(clean).filter(Boolean)
        said.push(...lines)
        const last = lines.at(-1)
        if (last) await update($, view, v => ({ ...v, step: last }))
      }
      const { code } = await child.result
      if (code !== 0) throw new Error(said.slice(-3).join('\n') || `linux-vm exited with ${code}`)

      let status: Status
      try {
        status = JSON.parse(out) as Status
      } catch {
        throw new Error('This linux-vm has no --json yet: apply the new version, then refresh.')
      }
      const now = await $.clock.now()
      const running = status.runners.filter(r => runnerState(r) === 'running').length

      // Kept across sessions. A refresh that could not count the queue adds no point.
      const kept = (await $.store.get('history')) as Sample[] | undefined
      const history = (kept ?? []).filter(s => s.at > now - WINDOW_MS)
      if (status.queuedState === 'ok') {
        history.push({ at: now, running, queued: status.queued.length })
        await $.store.set('history', history)
      }
      const runs = await trackJobs($, status.runners, now)
      await update($, view, () => ({ status, history, runs, step: '', error: '', updatedAt: now }))

      await $.ui.status(`ARC ${running} running, ${status.queued.length} queued`)
      for (const job of status.queued) {
        if (job.minutes >= SLOW_MINUTES && !warned.has(job.run)) {
          warned.add(job.run)
          await $.ui.toast(`${job.repo} ${job.ref}: ${job.job} has been queued ${job.minutes}m`)
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await update($, view, v => ({ ...v, step: '', error: message }))
    } finally {
      isBusy = false
    }
}

function watch($: EngineInterface, script: string) {
  stop()
  timer = $.clock.every(EVERY_MS, () => void refresh($, script))
  void refresh($, script)
}

export const register: Register = (on, options) => {
  const script = String(options.script ?? '')
  const capacity = Number(options.capacity ?? 12)

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'arc', description: 'Watch the ARC runners in a pane' })
    // Polling starts with /arc alone. A reload keeps an open pane but drops its timer.
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) watch($, script)

    return next(e)
  })

  on('command.run', { command: 'arc' }, async $ => {
    await $.ui.open({ id: PANE, title: 'ARC runners' })
    watch($, script)

    return { text: 'ARC runners pane opened.' }
  })

  // Nothing should keep polling the VM and GitHub once the pane is gone.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) {
      stop()
      await $.ui.status(undefined)
    }

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    // The terminal draws no SVG; it keeps the text view alone.
    const Svg = e.surface === 'terminal' ? undefined : $.ui.resolve(e).Svg
    const { status, history, runs, step, error, updatedAt } = await read($, view)
    const job = await read($, selected)
    if (job) {
      const [repo, name] = job.split('\t')
      const times = runs[job] ?? []
      const avg = average(times)

      return (
        <Box flexDirection="column" gap={1}>
          <Button key="back" label="← Back" hotkey="b" autoFocus onPress={() => update($, selected, () => null)} />
          <Box flexDirection="column">
            <Text weight="bold">{name}</Text>
            <Text dimColor>
              {repo} · {times.length} {times.length === 1 ? 'run' : 'runs'} seen in the last 48 hours
              {avg != null ? ` · avg ${avg}m` : ''}
            </Text>
          </Box>
          {times.length === 0 ? (
            <Text dimColor>No run of this job has finished while the pane was open.</Text>
          ) : Svg ? (
            <Svg
              source={runsSvg(times, avg ?? 0)}
              alt={`How long each run of ${name} took, oldest first: ${times.map(t => `${Math.round(t.minutes)}m`).join(', ')}.`}
              isInteractive
            />
          ) : (
            <Text>{spark(times)}</Text>
          )}
          {times.length > 0 && (
            <Box flexDirection="column">
              {times.slice(-10).reverse().map(t => (
                <Text>
                  {'  '}
                  {when(t.at)}  {Math.round(t.minutes)}m{t.ref ? `  ${t.ref}` : ''}
                </Text>
              ))}
            </Box>
          )}
        </Box>
      )
    }
    const running = status?.runners.filter(r => runnerState(r) === 'running').length ?? 0
    const at = updatedAt ? new Date(updatedAt).toLocaleTimeString() : 'never'

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text dimColor>{step ? `⟳ ${step}` : `Updated ${at}, refreshes every minute`}</Text>
          {error !== '' && <Text color="error">{error}</Text>}
          <Button key="refresh" label="Refresh" onPress={() => void refresh($, script)} />
        </Box>

        {status && (
          <Box flexDirection="column">
            <Text weight="bold">
              {running} running · {status.queuedState === 'ok' ? status.queued.length : '?'} queued
            </Text>
            {status.listeners.some(l => !l.ready) && <Text color="error">A listener is not ready</Text>}
          </Box>
        )}

        {Svg && history.length > 0 && (
          <Svg
            source={chartSvg(history, updatedAt, capacity)}
            alt={`Running and queued jobs over the last hour. Latest: ${history.at(-1)?.running} running, ${history.at(-1)?.queued} queued.`}
            isInteractive
          />
        )}

        {status?.scaleSets.map(set => {
          const runners = status.runners.filter(r => r.namespace === set.namespace)
          const jobs = runners.filter(r => runnerState(r) === 'running')
          // maxRunners caps pods, not jobs: a pod holds its slot from start until it is deleted.
          const used = Math.min(jobs.length, set.max)
          const held = Math.min(runners.length, set.max) - used
          const others = (['starting', 'idle', 'finishing', 'failed'] as const)
            .map(state => ({ state, count: runners.filter(r => runnerState(r) === state).length }))
            .filter(o => o.count > 0)

          return (
            <Box key={set.namespace} flexDirection="column">
              <Text weight="bold">
                {set.namespace.replace(/^arc-/, '')} {'█'.repeat(used)}
                {'▒'.repeat(held)}
                {'░'.repeat(Math.max(0, set.max - used - held))} {runners.length}/{set.max} runners
              </Text>
              {jobs.map(r => {
                const ref = refName(r.workflow)
                const avg = average(runs[jobKey(r)])
                const uptime = pace(r.minutes, avg)

                // The job's name opens its run times; the ref beside it stays a link to the run.
                return (
                  <Box key={r.name} flexDirection="row">
                    <Text>{'  '}● </Text>
                    {Svg && r.minutes != null && avg != null && (
                      <Svg
                        source={progressSvg(r.minutes, avg)}
                        alt={`${r.minutes}m of an average ${avg}m`}
                        width={18}
                        height={18}
                      />
                    )}
                    <Button key={`job:${r.name}`} plain label={r.job ?? ''} onPress={() => update($, selected, () => jobKey(r))} />
                    <Text>
                      {ref ? '  ' : ''}
                      {ref && r.repo && r.run ? <Link href={runUrl(r.repo, r.run)} label={ref} /> : ref}
                      {r.minutes != null || avg != null ? ' (' : ''}
                      {r.minutes != null && <Text {...uptime}>{r.minutes}m</Text>}
                      {r.minutes != null && avg != null ? ' · ' : ''}
                      {avg != null ? `avg ${avg}m` : ''}
                      {r.minutes != null || avg != null ? ')' : ''}
                    </Text>
                  </Box>
                )
              })}
              {others.length > 0 && (
                <Text dimColor={others.every(o => o.state !== 'failed')} color={others.some(o => o.state === 'failed') ? 'error' : undefined}>
                  {'  '}○ Runners without a job: {others.map(o => `${o.count} ${o.state}`).join(', ')}
                </Text>
              )}
            </Box>
          )
        })}

        {status && status.queued.length > 0 && (
          <Box flexDirection="column">
            <Text weight="bold">Queued</Text>
            {status.queued.map(job => (
              <Text color={job.minutes >= SLOW_MINUTES ? 'warning' : undefined}>
                {'  '}⏳ {job.repo.split('/')[1]} <Link href={runUrl(job.repo, job.run)} label={job.ref} /> {job.job} (
                {job.minutes}m)
              </Text>
            ))}
          </Box>
        )}
        {status?.queuedState === 'unavailable' && <Text color="warning">gh is not signed in on this Mac</Text>}
        {status?.queuedState === 'partial' && <Text color="warning">Some GitHub requests failed</Text>}
      </Box>
    )
  })
}
