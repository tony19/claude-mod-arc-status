import type { JobRun, Sample } from '../types'

export const WINDOW_MS = 60 * 60_000

const WIDTH = 360
const HEIGHT = 160
const LEFT = 26
const RIGHT = 6
const TOP = 30
const BOTTOM = 18
const PLOT_W = WIDTH - LEFT - RIGHT
const PLOT_H = HEIGHT - TOP - BOTTOM
// One column per minute of the window, with a 2px gap.
const BAR_W = PLOT_W / (WINDOW_MS / 60_000) - 2

const STYLE = `<style>
  text { font: 10px system-ui, sans-serif; fill: #666666 }
  .running { fill: #257de0 } .queued { fill: #f47230 } .avg { stroke: #f47230; stroke-dasharray: 4 3 }
  .grid { stroke: #e7e7e7 } .base { stroke: #c2c2c2 } .cap { stroke: #666666; stroke-dasharray: 4 3 }
  .dim { fill: #b0b0b0 } .plain { fill: #333333 } .success { fill: #2e9e5b } .warning { fill: #f47230 } .error { fill: #d93a3a } .track { fill: #e7e7e7 }
  .hit { fill: transparent } .hit:hover { fill: #88888822 }
  @media (prefers-color-scheme: dark) {
    text { fill: #9c9c9c }
    .running { fill: #338ced } .queued { fill: #e76624 } .avg { stroke: #e76624 }
    .dim { fill: #6f6f6f } .plain { fill: #e6e6e6 } .success { fill: #3cb371 } .warning { fill: #e76624 } .error { fill: #e05050 } .track { fill: #303030 }
    .grid { stroke: #303030 } .base { stroke: #474747 } .cap { stroke: #9c9c9c }
  }
</style>`

const clock = (at: number) => {
  const d = new Date(at)

  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Running jobs with queued jobs stacked on top, a column per sample over the last hour. */
export function chartSvg(samples: Sample[], now: number, capacity: number): string {
  const start = now - WINDOW_MS
  const shown = samples.filter(s => s.at > start && s.at <= now)
  const peak = Math.max(capacity, ...shown.map(s => s.running + s.queued))
  const top = Math.ceil(peak / 4) * 4
  const y = (n: number) => TOP + PLOT_H - (n / top) * PLOT_H
  const line = (cls: string, at: number) =>
    `<line class="${cls}" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${at}" y2="${at}"/>`
  const label = (x: number, at: number, text: string, anchor = 'start') =>
    `<text x="${x}" y="${at}" text-anchor="${anchor}">${text}</text>`
  const bar = (cls: string, x: number, from: number, to: number) =>
    to > from
      ? `<rect class="${cls}" x="${x.toFixed(1)}" y="${y(to).toFixed(1)}" width="${BAR_W}" height="${(y(from) - y(to)).toFixed(1)}" rx="1"/>`
      : ''

  const columns = shown.map(s => {
    const x = LEFT + ((s.at - start) / WINDOW_MS) * PLOT_W - BAR_W
    const bars = bar('running', Math.max(LEFT, x), 0, s.running)
    // The queued segment starts 2px above the running one, so the two never touch.
    const gap = s.running > 0 ? (2 / PLOT_H) * top : 0
    const queued = bar('queued', Math.max(LEFT, x), s.running + gap, s.running + s.queued)
    const tip = `${clock(s.at)}: ${s.running} running, ${s.queued} queued`

    return `${bars}${queued}<rect class="hit" x="${(Math.max(LEFT, x) - 1).toFixed(1)}" y="${TOP}" width="${BAR_W + 2}" height="${PLOT_H}"><title>${tip}</title></rect>`
  })

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    STYLE,
    `<rect class="running" x="${LEFT}" y="4" width="8" height="8" rx="2"/>${label(LEFT + 12, 12, 'Running')}`,
    `<rect class="queued" x="${LEFT + 66}" y="4" width="8" height="8" rx="2"/>${label(LEFT + 78, 12, 'Queued')}`,
    line('grid', y(top)),
    line('grid', y(top / 2)),
    ...columns,
    line('base', y(0)),
    line('cap', y(capacity)),
    // Named in the legend row: beside the line it would sit on the queued columns.
    `<line class="cap" x1="${LEFT + 132}" x2="${LEFT + 148}" y1="8" y2="8"/>${label(LEFT + 152, 12, `VM full ≈ ${capacity}`)}`,
    label(LEFT - 5, y(top) + 3, String(top), 'end'),
    label(LEFT - 5, y(top / 2) + 3, String(top / 2), 'end'),
    label(LEFT - 5, y(0) + 3, '0', 'end'),
    label(LEFT, HEIGHT - 4, '60m ago'),
    label(WIDTH - RIGHT, HEIGHT - 4, 'now', 'end'),
    '</svg>',
  ].join('')
}

/** How long each run of one job took, a column per run, oldest first, with the average as a line. */
export function runsSvg(runs: JobRun[], average: number): string {
  const shown = runs.slice(-60)
  const peak = Math.max(1, ...shown.map(r => r.minutes))
  const top = Math.ceil(peak / 4) * 4
  const y = (n: number) => TOP + PLOT_H - (n / top) * PLOT_H
  const step = PLOT_W / Math.max(shown.length, 12)
  const width = Math.max(2, step - 2)
  const label = (x: number, at: number, text: string, anchor = 'start') =>
    `<text x="${x}" y="${at}" text-anchor="${anchor}">${text}</text>`
  const grid = (n: number) => `<line class="grid" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y(n)}" y2="${y(n)}"/>`

  const columns = shown.map((r, i) => {
    const x = LEFT + i * step + 1
    const tip = `${clock(r.at)}: ${Math.round(r.minutes)}m${r.ref ? `, ${r.ref}` : ''}`

    return `<rect class="running" x="${x.toFixed(1)}" y="${y(r.minutes).toFixed(1)}" width="${width.toFixed(1)}" height="${(y(0) - y(r.minutes)).toFixed(1)}" rx="1"/><rect class="hit" x="${(x - 1).toFixed(1)}" y="${TOP}" width="${(width + 2).toFixed(1)}" height="${PLOT_H}"><title>${tip}</title></rect>`
  })

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    STYLE,
    `<rect class="running" x="${LEFT}" y="4" width="8" height="8" rx="2"/>${label(LEFT + 12, 12, 'Minutes per run')}`,
    `<line class="avg" x1="${LEFT + 110}" x2="${LEFT + 126}" y1="8" y2="8"/>${label(LEFT + 130, 12, `Average ${average}m`)}`,
    grid(top),
    grid(top / 2),
    ...columns,
    `<line class="base" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y(0)}" y2="${y(0)}"/>`,
    `<line class="avg" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y(average)}" y2="${y(average)}"/>`,
    label(LEFT - 5, y(top) + 3, `${top}m`, 'end'),
    label(LEFT - 5, y(top / 2) + 3, `${top / 2}m`, 'end'),
    label(LEFT - 5, y(0) + 3, '0', 'end'),
    label(LEFT, HEIGHT - 4, shown.length > 0 ? clock(shown[0].at) : ''),
    label(WIDTH - RIGHT, HEIGHT - 4, 'latest', 'end'),
    '</svg>',
  ].join('')
}

export type Pace = 'dim' | 'plain' | 'success' | 'warning' | 'error'

/**
 * How a job's uptime reads against its average: dim under three quarters of it, plain from there,
 * green at it, orange once it is a minute over, red once it is half again as long.
 * The minute keeps GitHub's rounding from coloring short jobs.
 */
export function paceOf(minutes: number | null | undefined, avg: number | undefined): Pace | undefined {
  if (minutes == null || avg == null) return undefined
  if (minutes < avg * 0.75) return 'dim'
  if (minutes < avg) return 'plain'
  if (minutes - avg < 1) return 'success'

  return minutes >= avg * 1.5 ? 'error' : 'warning'
}

const SIZE = 18

/** A job's uptime as a pie of its average, in the color its uptime has; past the average the pie is full. */
export function progressSvg(minutes: number, avg: number): string {
  const [c, r] = [SIZE / 2, SIZE / 2 - 1]
  const fraction = avg > 0 ? Math.min(minutes / avg, 1) : 1
  const cls = paceOf(minutes, avg) ?? 'plain'
  const end = -Math.PI / 2 + fraction * 2 * Math.PI
  // A full pie is a circle: an arc cannot start and end at the same point.
  const wedge =
    fraction >= 1
      ? `<circle class="${cls}" cx="${c}" cy="${c}" r="${r}"/>`
      : fraction > 0
        ? `<path class="${cls}" d="M ${c} ${c} L ${c} ${c - r} A ${r} ${r} 0 ${fraction > 0.5 ? 1 : 0} 1 ${(c + r * Math.cos(end)).toFixed(2)} ${(c + r * Math.sin(end)).toFixed(2)} Z"/>`
        : ''

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">`,
    STYLE,
    `<circle class="track" cx="${c}" cy="${c}" r="${r}"/>`,
    wedge,
    '</svg>',
  ].join('')
}
