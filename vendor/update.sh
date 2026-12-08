#!/usr/bin/env bash
# Updates a third-party mod to a newer upstream version, keeping local changes.
#
#   vendor/update.sh <mod> [ref]           fetch upstream (default: its default branch), merge into this branch
#   vendor/update.sh <mod> <ref> --adopt   first-time setup: record <ref> as the version mods/<mod> came from
#
# Each mod has a branch, upstream-<mod>, holding only untouched upstream copies of mods/<mod>/.
# Updating commits the new upstream copy there and merges it, so git carries local changes
# forward and only stops on conflicts. Upstream test files and Herdr's type files are left out.
set -euo pipefail
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
mod=${1:?usage: vendor/update.sh <mod> [ref] [--adopt]}
ref=${2:-}
adopt=${3:-}
line=$(awk -F'\t' -v m="$mod" '$1 == m' "$root/vendor/mods.tsv")
[ -n "$line" ] || { echo "unknown mod: $mod (see vendor/mods.tsv)" >&2; exit 1; }
repo=$(cut -f2 <<<"$line"); path=$(cut -f3 <<<"$line")
branch=upstream-$mod
! git -C "$root" rev-parse -q --verify MERGE_HEAD >/dev/null || { echo "a merge is in progress; finish or abort it first" >&2; exit 1; }

tmp=$(mktemp -d); trap 'git -C "$root" worktree remove --force "$tmp/wt" 2>/dev/null; rm -rf "$tmp"' EXIT
git clone -q "https://github.com/$repo" "$tmp/src"
commit=$(git -C "$tmp/src" rev-parse --short "${ref:-HEAD}")
[ -n "$(git -C "$tmp/src" ls-tree "$commit" "$path")" ] || { echo "$path not in $repo@$commit" >&2; exit 1; }

git -C "$root" fetch -q origin "$branch" 2>/dev/null && git -C "$root" branch -f "$branch" FETCH_HEAD 2>/dev/null || true
if git -C "$root" rev-parse -q --verify "refs/heads/$branch" >/dev/null; then
  [ -z "$adopt" ] || { echo "$branch already exists; drop --adopt" >&2; exit 1; }
  git -C "$root" worktree add -q "$tmp/wt" "$branch"
else
  [ -n "$adopt" ] || { echo "no $branch yet: run with <ref> --adopt first" >&2; exit 1; }
  git -C "$root" worktree add -q --orphan -b "$branch" "$tmp/wt"
fi

rm -rf "$tmp/wt/mods/$mod"; mkdir -p "$tmp/wt/mods/$mod"
mkdir -p "$tmp/x"; git -C "$tmp/src" archive "$commit" "$path" | tar -x -C "$tmp/x"
cp -r "$tmp/x/$path/." "$tmp/wt/mods/$mod/"
find "$tmp/wt/mods/$mod" \( -name '*.test.mjs' -o -name '*.test.js' -o -name gpui-kit.d.ts -o -name herdr.d.ts -o -name jsconfig.json \) -delete
git -C "$tmp/wt" add -A "mods/$mod"
if git -C "$tmp/wt" diff --cached --quiet && git -C "$tmp/wt" rev-parse -q --verify HEAD >/dev/null; then
  echo "$mod: already at $repo@$commit"
  exit 0
fi
git -C "$tmp/wt" commit -q -m "Upstream $mod: $repo@$commit ($path)"
git -C "$root" push -q origin "$branch" 2>&1 | grep -v "^remote:" || true

if [ -n "$adopt" ]; then
  git -C "$root" merge -q -s ours --allow-unrelated-histories --no-edit \
    -m "Adopt upstream-$mod ($repo@$commit) as the base of mods/$mod" "$branch"
  echo "$mod: adopted $repo@$commit"
else
  if git -C "$root" merge --no-edit -m "Update $mod to $repo@$commit" "$branch"; then
    echo "$mod: merged $repo@$commit; run herdr-app check on mods/$mod"
  else
    echo "$mod: conflicts; resolve them, then commit (or git merge --abort)" >&2; exit 1
  fi
fi
