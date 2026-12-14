#!/usr/bin/env bash
# Bump the plugin version in .claude-plugin/plugin.json.
#
# Usage: scripts/version.sh [VERSION]
#   With no argument, bumps to the next minor version (0.1.1 -> 0.2.0).
#   With VERSION (e.g. 1.0.0 or v1.0.0), sets that version.
# Prints the new version on stdout.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
manifest="$root/.claude-plugin/plugin.json"
semver='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'

current="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$manifest" | head -n1)"
if [[ -z "$current" ]]; then
  echo "error: no version found in $manifest" >&2
  exit 1
fi

if [[ $# -gt 1 ]]; then
  echo "usage: $0 [VERSION]" >&2
  exit 2
elif [[ $# -eq 1 && -n "$1" ]]; then
  next="${1#v}"
  if [[ ! "$next" =~ $semver ]]; then
    echo "error: '$1' is not a semantic version (MAJOR.MINOR.PATCH)" >&2
    exit 1
  fi
else
  core="${current%%[-+]*}"
  IFS=. read -r major minor _ <<<"$core"
  next="$major.$((minor + 1)).0"
fi

if [[ "$next" == "$current" ]]; then
  echo "error: version is already $current" >&2
  exit 1
fi

updated="$(sed -E "s/^([[:space:]]*\"version\":[[:space:]]*\")[^\"]+(\")/\1$next\2/" "$manifest")"
printf '%s\n' "$updated" >"$manifest"

echo "$next"
