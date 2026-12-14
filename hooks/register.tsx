import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Status, View } from '../types'

const PANE = 'arc-status'
const EVERY_MS = 60_000
const SLOW_MINUTES = 5
const PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
const view = atom(
  { plugin: 'arc-status', key: 'view' } as const,
  { status: null, step: '', error: '', updatedAt: 0 } as View,
  { shape: 'view-1' },
)

const clean = (line: string) => line.replace(/\u001b\[[0-9;]*m/g, '').replace(/^==> /, '').trim()

const runUrl = (repo: string, run: number) => `https://github.com/${repo}/actions/runs/${run}`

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
      await update($, view, () => ({ status, step: '', error: '', updatedAt: now }))

      const running = status.runners.filter(r => r.job).length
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

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'arc', description: 'Watch the ARC runners in a pane' })
    void $.ui.open({ id: PANE, title: 'ARC runners' })
    watch($, script)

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
    const { status, step, error, updatedAt } = await read($, view)
    const running = status?.runners.filter(r => r.job).length ?? 0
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

        {status?.scaleSets.map(set => {
          const runners = status.runners.filter(r => r.namespace === set.namespace)
          const used = Math.min(runners.length, set.max)

          return (
            <Box key={set.namespace} flexDirection="column">
              <Text weight="bold">
                {set.namespace.replace(/^arc-/, '')} {'█'.repeat(used)}
                {'░'.repeat(Math.max(0, set.max - used))} {runners.length}/{set.max}
              </Text>
              {runners.map(r => {
                const pr = r.workflow?.match(/refs\/pull\/(\d+)\//)?.[1]

                return (
                  <Text dimColor={!r.job}>
                    {'  '}
                    {r.job ? `● ${r.job}${pr ? '  ' : ''}` : '○ waiting for a job'}
                    {r.job && pr && r.repo && r.run ? (
                      <Link href={runUrl(r.repo, r.run)} label={`PR #${pr}`} />
                    ) : r.job && pr ? (
                      `PR #${pr}`
                    ) : null}
                  </Text>
                )
              })}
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
