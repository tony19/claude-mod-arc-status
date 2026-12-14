import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Sample, Status, View } from '../types'
import { chartSvg, WINDOW_MS } from './chart'

const PANE = 'arc-status'
const EVERY_MS = 60_000
const SLOW_MINUTES = 5
const PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
const view = atom(
  { plugin: 'arc-status', key: 'view' } as const,
  { status: null, history: [], step: '', error: '', updatedAt: 0 } as View,
  { shape: 'view-2' },
)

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
      await update($, view, () => ({ status, history, step: '', error: '', updatedAt: now }))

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
    const { status, history, step, error, updatedAt } = await read($, view)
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

                return (
                  <Text>
                    {'  '}● {r.job}
                    {ref ? '  ' : ''}
                    {ref && r.repo && r.run ? <Link href={runUrl(r.repo, r.run)} label={ref} /> : ref}
                    {r.minutes != null ? ` (${r.minutes}m)` : ''}
                  </Text>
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
