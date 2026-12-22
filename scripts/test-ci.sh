#!/bin/sh
set -eu

project=${1:-all}
if [ "$#" -gt 0 ]; then shift; fi
case "$project" in
  all|chromium|firefox|webkit) ;;
  *) printf 'Usage: %s [all|chromium|firefox|webkit] [Playwright options]\n' "$0" >&2; exit 2 ;;
esac

export CI=true
results_dir=${CADENCE_CI_RESULTS_DIR:-"$PWD/test-results"}
workspace=$(mktemp -d)
trap 'rm -rf -- "$workspace"' EXIT

sh scripts/stage-site.sh "$workspace"
cp -R .npmrc package.json package-lock.json playwright.config.mjs tests "$workspace/"
cd "$workspace"
npm ci

if [ "$project" = all ] || [ "$project" = chromium ]; then
  npm run test:unit
fi
if [ "${CADENCE_CI_BROWSERS_PREINSTALLED:-0}" != 1 ]; then
  if [ "$project" = all ]; then
    npx playwright install
  else
    npx playwright install "$project"
  fi
fi
if [ "$project" != all ]; then
  set -- "--project=$project" "$@"
fi
npm run test:browser -- --reporter=dot --output="$results_dir/ci-$project" "$@"
