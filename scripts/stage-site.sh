#!/bin/sh
set -eu

site_dir=${1:?Pass a directory for the Pages site}
mkdir -p "$site_dir"
cp -R index.html styles.css app.mjs timer.mjs cues.mjs pwa.mjs version.js sw.js manifest.webmanifest assets "$site_dir/"
