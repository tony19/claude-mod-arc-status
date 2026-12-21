# arc-status

A Claude Code mod that shows GitHub Actions runners from
[Actions Runner Controller](https://github.com/actions/actions-runner-controller) in a live pane.

Mods are in early access, and the API they are written against can change between Claude Code
releases.

## What it shows

- A chart of the last hour: running jobs with queued jobs stacked on top, against the number of
  runners that fit on the VM (the `capacity` option, 12 by default). Hover a column for its counts.
  Points are recorded only while the pane is open, and are kept across sessions. The terminal
  draws no chart.
- A bar for each repo: its runner pods out of the scale set's maximum, which counts pods, not jobs.
  `█` runs a job, `▒` is starting, idle, finishing or failed, and `░` is a free slot.
- Each running job, with its pull request, or else its branch or tag, linked to the workflow run,
  how many minutes it has run, and how long that job has taken on average. GitHub's Actions
  performance metrics have no API, so the average comes from the jobs the pane saw finish in the
  last 48 hours, kept by repo and job name. A job counts only if the pane was open when it ended,
  to the nearest minute, and a cancelled job counts like one that finished.
- A job's uptime is dim while it is under three quarters of its average, plain from there, green at
  its average, orange once it runs a minute past it, and red once it has run half again as long.
  Beside it, a small pie fills to the average in the same color, and is full once the job passes it.
- A job's name opens a chart of how long each of its runs took, with the average as a line, and
  the last ten runs; the terminal draws a row of bars instead. `← Back` (or `b`) returns to the list.
- A count of the runners that have no job: starting, idle, finishing or failed.
- Queued jobs and how long each has waited. Their pull request or branch links to the run.
- The request in flight while it refreshes, the last error, and a warning if a listener is not ready.

It also puts the running and queued counts in the status line, and shows a pop-up once a job has
been queued for 5 minutes. Type `/arc` to open the pane. It refreshes every minute until the pane is
closed, and does nothing before you open it.

## Requirements

The mod only draws. The data comes from `linux-vm --ci arc-status --json`, a script from the
author's private dotfiles that manages ARC in a Tart Linux VM on an Apple Silicon Mac. The script is
not included here; any script that accepts those arguments and prints the same JSON will do (the
shape is `Status` in [`types/index.d.ts`](types/index.d.ts)). It needs:

- `linux-vm` at `~/bin/linux-vm`, or elsewhere and named in the mod's `script` option
- the CI VM running
- `gh` signed in, for queued jobs
- `jq`

Each refresh connects to the VM over SSH and calls the GitHub API from your Mac. Commands a mod
runs are not sandboxed.

## Install

```
/plugin install arc-status --marketplace tony19/claude-mod-arc-status
```

Answer `y` to add the marketplace, then pick a scope.

## Develop

```sh
claude --plugin-dir /path/to/arc-status
claude plugin validate /path/to/arc-status
claude plugin test /path/to/arc-status
```

## Release

Run the **Release** workflow from the Actions tab. It bumps the version in
`.claude-plugin/plugin.json` to the next minor version, or to the version you
enter, commits and tags it, and publishes a GitHub release whose notes come from
the Conventional Commit subjects since the last release.

Locally, `scripts/version.sh [VERSION]` does the bump and
`scripts/release-notes.sh` prints the notes.

## License

[MIT](LICENSE)
