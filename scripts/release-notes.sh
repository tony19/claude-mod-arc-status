#!/usr/bin/env bash
# Print Markdown release notes built from Conventional Commit subjects.
#
# Usage: scripts/release-notes.sh [FROM_REF] [TO_REF]
#   FROM_REF defaults to the latest v* tag reachable from TO_REF, or, if there
#   is none, the latest "chore: release" commit; with neither, all history.
#   TO_REF defaults to HEAD.
set -euo pipefail

to="${2:-HEAD}"
from="${1:-}"
if [[ -z "$from" ]]; then
  from="$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$to" 2>/dev/null || true)"
fi
if [[ -z "$from" ]]; then
  from="$(git log --format=%H -n1 -E --grep='^chore(\(.+\))?: release' "$to" || true)"
fi
range="${from:+$from..}$to"

repo_url=""
if remote="$(git remote get-url origin 2>/dev/null)"; then
  repo_url="$(sed -E 's#^git@github\.com:#https://github.com/#; s#\.git$##' <<<"$remote")"
fi

breaking=() feat=() fix=() perf=() other=()
re='^([a-z]+)(\([^)]*\))?(!)?: (.+)$'

while IFS=$'\x1f' read -r -d $'\x1e' sha subject body; do
  sha="${sha//$'\n'/}"
  [[ -z "$sha" ]] && continue
  [[ "$subject" =~ $re ]] || continue
  type="${BASH_REMATCH[1]}" scope="${BASH_REMATCH[2]}" bang="${BASH_REMATCH[3]}" desc="${BASH_REMATCH[4]}"
  [[ "$type" == chore && "$desc" =~ ^release ]] && continue

  scope="${scope#(}" scope="${scope%)}"
  short="${sha:0:7}"
  link="$short"
  [[ -n "$repo_url" ]] && link="[$short]($repo_url/commit/$sha)"
  line="- ${scope:+**$scope:** }$desc ($link)"

  if [[ -n "$bang" || "$body" == *"BREAKING CHANGE"* || "$body" == *"BREAKING-CHANGE"* ]]; then
    breaking+=("$line")
  fi
  case "$type" in
    feat) feat+=("$line") ;;
    fix) fix+=("$line") ;;
    perf) perf+=("$line") ;;
    revert|refactor|docs) other+=("$line") ;;
  esac
done < <(git log --no-merges --format='%H%x1f%s%x1f%b%x1e' "$range")

section() {
  local title="$1"; shift
  [[ $# -eq 0 ]] && return
  printf '### %s\n\n' "$title"
  printf '%s\n' "$@"
  printf '\n'
}

out="$(
  section "⚠ Breaking Changes" ${breaking[@]+"${breaking[@]}"}
  section "Features" ${feat[@]+"${feat[@]}"}
  section "Bug Fixes" ${fix[@]+"${fix[@]}"}
  section "Performance" ${perf[@]+"${perf[@]}"}
  section "Other Changes" ${other[@]+"${other[@]}"}
)"

if [[ -z "$out" ]]; then
  echo "_No notable changes._"
else
  printf '%s\n' "$out"
fi
