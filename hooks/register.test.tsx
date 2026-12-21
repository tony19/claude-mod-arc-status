import { expect, mock, test } from 'claude-code/testing'

const STATUS = JSON.stringify({
  vm: 'dev-ci',
  scaleSets: [{ namespace: 'arc-app', name: 'linux-arm64', min: 0, max: 8, phase: 'Running' }],
  runners: [
    { namespace: 'arc-app', name: 'r1', phase: 'Running', repo: 'o/app', job: 'Lint', minutes: 45, run: 1, workflow: 'o/app/ci.yml@refs/pull/57/merge' },
    { namespace: 'arc-app', name: 'r2', phase: 'Running', repo: 'o/app', job: 'deploy', run: 3, workflow: 'o/app/cd.yml@refs/heads/main' },
    { namespace: 'arc-app', name: 'r3', phase: 'Pending', repo: null, job: null, run: null, workflow: null },
    { namespace: 'arc-app', name: 'r4', phase: 'Running', repo: null, job: null, run: null, workflow: null },
  ],
  listeners: [{ name: 'l1', ready: true }],
  queuedState: 'ok',
  queued: [{ repo: 'o/app', ref: 'PR #57', job: 'Build', minutes: 7, run: 2 }],
})

const PANE = {
  plugin: 'arc-status',
  component: 'Pane',
  requestId: 'arc-status',
  props: {
    title: 'ARC runners',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

for (const [name, stdout, wanted] of [
  ['draws runners and queued jobs', STATUS, /Build \(7m\)/],
  ['says when linux-vm has no --json', 'NAMESPACE  NAME', /no --json yet/],
] as const) {
  test(name, async ($, on) => {
    mock.clock(on)
    on('command.register', () => ({ value: { command: 'arc' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.toast', () => ({ value: undefined }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('ui.panes', () => ({ value: [] }))
    let spawned = 0
    const kept: Record<string, unknown> = {}
    on('store.get', (_, e) => ({ value: kept[e.key] }))
    on('store.set', (_, e) => {
      kept[e.key] = e.value
      return { value: undefined }
    })
    on('process.spawn', async function* () {
      spawned += 1
      yield { stream: 'stderr' as const, text: '==> Reading the cluster\n' }
      yield { stream: 'stdout' as const, text: stdout }
      return { value: { code: 0, signal: null } }
    })

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    // Installed for every session, so starting one must not poll anything.
    expect(spawned).toBe(0)

    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'refresh' })
      expect((await ui.find({ type: 'Text', text: wanted }))?.text).toMatch(wanted)
      if (stdout === STATUS) {
        // A running job says how long it has run; one with no start time says nothing.
        expect((await ui.find({ type: 'Text', text: /PR #57 \(45m\)/ }))?.text).toMatch('PR #57 (45m)')
        expect((await ui.find({ type: 'Text', text: /main/ }))?.text).not.toMatch(/\dm\)/)
        // Each job's name is a button that opens its run times.
        expect(await ui.find({ type: 'Button', key: 'job:r1' })).toBeDefined()
        // Pods without a job are summed up apart, and count as neither running nor in the bar.
        const idle = /Runners without a job: 1 starting, 1 idle/
        expect((await ui.find({ type: 'Text', text: idle }))?.text).toMatch(idle)
        // The bar fills a slot for every pod, since ARC's maximum counts pods, not jobs.
        expect((await ui.find({ type: 'Text', text: /4\/8 runners/ }))?.text).toMatch('██▒▒░░░░ 4/8 runners')
        // The chart is for surfaces that draw SVG.
        const chart = await ui.find({ type: 'Svg' })
        if (surface === 'terminal') expect(chart).toBeUndefined()
        else {
          expect(chart?.props.alt).toMatch('2 running, 1 queued')
          expect(chart?.props.source).toMatch('VM full ≈ 12')
        }
        // One link for the running job's PR, one for the queued job's.
        const links = await ui.findAll({ type: 'Link' })
        expect(links.map(link => link.props.href)).toEqual([
          'https://github.com/o/app/actions/runs/1',
          'https://github.com/o/app/actions/runs/3',
          'https://github.com/o/app/actions/runs/2',
        ])
        // A job that no pull request started names its branch.
        expect(links.map(link => link.props.label)).toEqual(['PR #57', 'main', 'PR #57'])
      }
      await ui.unmount()
    }
  })
}

const lint = (name: string, run: number, minutes: number) => ({
  namespace: 'arc-app', name, phase: 'Running', repo: 'o/app', job: 'Lint', minutes, run, workflow: 'o/app/ci.yml@refs/heads/main',
})
const at = (...runners: object[]) => JSON.stringify({ ...JSON.parse(STATUS), runners, queued: [] })

test('averages how long a job ran, from the refreshes it was seen in', async ($, on) => {
  mock.clock(on)
  on('command.register', () => ({ value: { command: 'arc' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  const kept: Record<string, unknown> = {}
  on('store.get', (_, e) => ({ value: kept[e.key] }))
  on('store.set', (_, e) => {
    kept[e.key] = e.value
    return { value: undefined }
  })
  // Lint runs 6m, its pod goes, then Lint runs again on another pod.
  const outputs = [at(lint('r1', 1, 6)), at(), at(lint('r2', 2, 1))]
  on('process.spawn', async function* () {
    yield { stream: 'stdout' as const, text: outputs.shift() ?? '' }
    return { value: { code: 0, signal: null } }
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  // No run of Lint has finished yet, so there is no average.
  expect((await ui.find({ type: 'Text', text: /main \(/ }))?.text).toMatch(/main \(6m\)$/)
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'refresh' })
  const row = (await ui.find({ type: 'Text', text: /main \(/ }))?.text
  expect(row).toMatch(/main \(1m · avg [67]m\)$/)
  const avg = Number(row?.match(/avg (\d+)m/)?.[1])
  // Under three quarters of its average the uptime is dim; past that plain, at it green,
  // a minute over it orange, half again as long red.
  const uptime = async (minutes: number) => {
    const props = (await ui.find({ type: 'Text', text: new RegExp(`^${minutes}m$`) }))?.props
    return props?.dimColor ? 'dim' : props?.color
  }
  expect(await uptime(1)).toBe('dim')
  const pie = (await ui.findAll({ type: 'Svg' })).find(svg => /^1m of an average [67]m$/.test(svg.props.alt))
  expect(pie?.props.source).toMatch('<path class="dim"')
  outputs.push(at(lint('r2', 2, avg - 1)), at(lint('r2', 2, avg)))
  await ui.press({ key: 'refresh' })
  expect(await uptime(avg - 1)).toBeUndefined()
  await ui.press({ key: 'refresh' })
  expect(await uptime(avg)).toBe('success')

  // The job's name opens a chart of its runs, and Back returns to the list.
  await ui.press({ key: 'job:r2' })
  expect((await ui.find({ type: 'Text', text: /runs? seen/ }))?.text).toMatch(/o\/app · 1 run seen in the last 48 hours · avg [67]m/)
  const chart = await ui.find({ type: 'Svg' })
  expect(chart?.props.alt).toMatch(/each run of Lint took, oldest first: [67]m\./)
  expect(chart?.props.source).toMatch('Minutes per run')
  expect(await ui.find({ type: 'Button', key: 'refresh' })).toBeUndefined()
  await ui.press({ key: 'back' })
  expect(await ui.find({ type: 'Button', key: 'refresh' })).toBeDefined()
  outputs.push(at(lint('r2', 2, 8)), at(lint('r2', 2, 11)))
  await ui.press({ key: 'refresh' })
  expect(await uptime(8)).toBe('warning')
  await ui.press({ key: 'refresh' })
  expect(await uptime(11)).toBe('error')
  await ui.unmount()
})
