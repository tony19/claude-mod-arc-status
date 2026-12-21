import { expect, test } from 'claude-code/testing'

import { chartSvg, paceOf, progressSvg, runsSvg } from './chart'

test('the chart stacks queued on running and keeps to the last hour', () => {
  const now = 10_000_000_000
  // Made-up data: the queue grows past a full VM, then drains.
  const samples = Array.from({ length: 70 }, (_, i) => ({
    at: now - (69 - i) * 60_000,
    running: Math.min(12, 3 + Math.floor(i / 3)),
    queued: i < 30 ? 0 : Math.max(0, 16 - Math.abs(i - 46)),
  }))
  const svg = chartSvg(samples, now, 12)
  expect(svg.match(/<title>/g)).toHaveLength(60)
  expect(svg).toMatch('16 queued')
})

test('the run chart draws a column per run with the average as a line', () => {
  const runs = [6, 7, 12, 5].map((minutes, i) => ({ at: 10_000_000_000 + i * 600_000, minutes, ref: 'PR #57' }))
  const svg = runsSvg(runs, 8)
  expect(svg.match(/<title>/g)).toHaveLength(4)
  expect(svg).toMatch('12m, PR #57')
  expect(svg).toMatch('Average 8m')
})

test('the progress pie fills to the average and takes the color of the uptime', () => {
  expect(progressSvg(2, 8)).toMatch('<path class="dim"')
  expect(progressSvg(7, 8)).toMatch('<path class="plain"')
  // At the average, or past it, the pie is full.
  expect(progressSvg(8, 8)).toMatch('<circle class="success"')
  expect(progressSvg(10, 8)).toMatch('<circle class="warning"')
  expect(progressSvg(12, 8)).toMatch('<circle class="error"')
  expect(progressSvg(0, 8)).not.toMatch('<path')
  expect(paceOf(6, 8)).toBe('plain')
  expect(paceOf(5, 8)).toBe('dim')
  expect(paceOf(null, 8)).toBeUndefined()
})
