#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# Puts earlier versions of the Lambda functions back, within seconds.
#
#   ./rollback.sh                                  list each function's live version
#   ./rollback.sh meetups-crud                     one function, to its previous version
#   ./rollback.sh meetups-crud 12                  one function, to version 12
#   ./rollback.sh --before 2026-12-25T10:00:00Z    every function, to what was live then
#
# This changes code and settings, not data or API routes. It lasts until the
# next deploy, so revert or fix the code before deploying again. After a data
# move has reached "new", do not go back to a version from before it.
#
# --prefix awsug-staging works on staging (default awsug, production); set AWS_PROFILE and
# AWS_REGION as usual.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""
PREFIX=awsug; BEFORE=""; NAME=""; VERSION=""
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) PREFIX="${2:?}"; shift ;;
    --before) BEFORE="${2:?--before needs a time}"; shift ;;
    -*) echo "Unknown option: $1"; exit 2 ;;
    *) if [ -z "$NAME" ]; then NAME="$1"; else VERSION="$1"; fi ;;
  esac
  shift
done

live() { aws lambda get-alias --function-name "$1" --name live --query FunctionVersion --output text 2>/dev/null || true; }
# Published versions, oldest first: "<number> <time>".
versions() { aws lambda list-versions-by-function --function-name "$1" --query "Versions[?Version!='\$LATEST'].[Version,LastModified]" --output text | sort -n; }
move() {
  echo "  $1: version $2 → $3"
  aws lambda update-alias --function-name "$1" --name live --function-version "$3" >/dev/null
}
# Production and staging share an account, and two functions end in the
# environment's name instead of starting with the project's.
case "$PREFIX" in *-staging) STAGE=staging; OTHER="none-" ;; *) STAGE=dev; OTHER="$PREFIX-staging-" ;; esac
functions() {
  aws lambda list-functions --query "Functions[?(starts_with(FunctionName, '$PREFIX-') && !starts_with(FunctionName, '$OTHER')) || FunctionName == 'AchievementsCRUD_$STAGE' || FunctionName == 'AWSEventsCRUD_$STAGE'].FunctionName" --output text | tr '\t' '\n' | sort
}

if [ -n "$NAME" ]; then
  FN="$NAME"
  case "$NAME" in "$PREFIX"-*|*_*) ;; *) FN="$PREFIX-$NAME" ;; esac
  NOW="$(live "$FN")"
  [ -n "$NOW" ] || { echo "✗ $FN has no live alias."; exit 1; }
  if [ -z "$VERSION" ]; then
    VERSION="$(versions "$FN" | awk -v now="$NOW" '$1 < now { v = $1 } END { print v }')"
    [ -n "$VERSION" ] || { echo "✗ $FN has no version before $NOW."; exit 1; }
  fi
  move "$FN" "$NOW" "$VERSION"
  exit 0
fi

PLAN=""
for FN in $(functions); do
  NOW="$(live "$FN")"
  [ -n "$NOW" ] || continue
  if [ -z "$BEFORE" ]; then echo "  $FN: version $NOW"; continue; fi
  # Both times are UTC in the same format, so they compare as text.
  TARGET="$(versions "$FN" | awk -v before="${BEFORE%Z}" 'substr($2, 1, 19) <= substr(before, 1, 19) { v = $1 } END { print v }')"
  if [ -z "$TARGET" ]; then echo "  $FN: nothing published before then, left at $NOW"; continue; fi
  [ "$TARGET" = "$NOW" ] || PLAN="$PLAN$FN $NOW $TARGET"$'\n'
done
[ -n "$BEFORE" ] || exit 0
[ -n "$PLAN" ] || { echo "Every function is already at that version."; exit 0; }
echo "To put back:"
printf '%s' "$PLAN" | awk '{ print "  " $1 ": version " $2 " → " $3 }'
read -rp "Go ahead? (yes/no): " reply
[ "$reply" = yes ] || { echo "Nothing was changed."; exit 0; }
printf '%s' "$PLAN" | while read -r FN NOW TARGET; do move "$FN" "$NOW" "$TARGET"; done
