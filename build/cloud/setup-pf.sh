#!/usr/bin/env bash
# The PF2e half of the Claude Code cloud environment's setup script (Docs/agents/cloud.md).
#
# The environment is shared with FGT_FVTT_v2, and an environment holds ONE setup script. That script is
# FGT's tools/cloud/setup.sh followed by this file. From Git Bash on the PC, this copies both to the clipboard:
#
#   cat ../FGT_FVTT_v2/tools/cloud/setup.sh build/cloud/setup-pf.sh | tr -d "\r" | clip
#
# Then paste over the old script (cloud environment menu in the session's title bar -> Edit -> Setup script).
# This file also works on its own in an environment that has no FGT half: it installs Node 24 and the
# no-credit files itself if they are missing.
#
# It runs as root before the session, and its result is cached as a snapshot, so it only installs: the
# pf2e system and the three modules world pf runs with, at the versions the PC and the VPS use, and the
# commands pf-up, pf-down and pf-world in /usr/local/bin. It cannot read the environment's variables, so
# the licence key is read later, by pf-up, from foundry_license.
#
# Safe to run twice.
set -euo pipefail

PF_NODE_VERSION="${PF_NODE_VERSION:-v24.22.2}"
PF_DATA=/opt/fvtt/data/Data

# Foundry 14.364 declares node >=24.13.1 <25; the image ships Node 22. FGT's half installs the same one.
if [ "$(/opt/node24/bin/node --version 2>/dev/null)" != "$PF_NODE_VERSION" ]; then
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/node.tar.xz" "https://nodejs.org/dist/$PF_NODE_VERSION/node-$PF_NODE_VERSION-linux-x64.tar.xz"
  rm -rf /opt/node24 && mkdir -p /opt/node24
  tar -xJf "$tmp/node.tar.xz" -C /opt/node24 --strip-components=1
  rm -rf "$tmp"
fi

mkdir -p "$PF_DATA/systems" "$PF_DATA/modules" "$PF_DATA/worlds"

# What world pf runs with on the VPS, pinned to the versions installed on the PC and the VPS. Each is
# installed from its release zip; a package already at its version is left alone. Raise a version here
# when the PC's is raised, or the cloud tests against a system the table no longer runs.
#   kind  id  version  zip
pf_packages() {
  cat <<'PACKAGES'
systems pf2e 8.4.1 https://github.com/foundryvtt/pf2e/releases/download/pf2e-8.4.1/system.zip
modules lib-wrapper 1.13.5.1 https://github.com/ruipin/fvtt-lib-wrapper/releases/download/v1.13.5.1/lib-wrapper-v1.13.5.1.zip
modules pf2e-toolbelt 3.54.1 https://github.com/reonZ/pf2e-toolbelt/releases/download/3.54.1/module.zip
modules xdy-pf2e-workbench 7.6.0 https://github.com/xdy/xdy-pf2e-workbench/releases/download/v7.6.0/xdy-pf2e-workbench.zip
PACKAGES
}

pf_installed_version() {
  local manifest="$PF_DATA/$1/$2/${1%s}.json"
  [ -f "$manifest" ] || return 0
  /opt/node24/bin/node -e 'console.log(require(process.argv[1]).version ?? "")' "$manifest"
}

# unzip where the image has it, Python's zipfile where it does not: no package manager is needed.
pf_unzip() {
  if command -v unzip > /dev/null; then unzip -q "$1" -d "$2"; else python3 -m zipfile -e "$1" "$2"; fi
}

while read -r kind id version url; do
  [ -n "$kind" ] || continue
  if [ "$(pf_installed_version "$kind" "$id")" = "$version" ]; then continue; fi
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/package.zip" "$url"
  rm -rf "${PF_DATA:?}/$kind/$id" && mkdir -p "$PF_DATA/$kind/$id"
  pf_unzip "$tmp/package.zip" "$PF_DATA/$kind/$id"
  # Some zips wrap everything in one folder; Foundry wants the manifest at the top.
  if [ ! -f "$PF_DATA/$kind/$id/${kind%s}.json" ]; then
    inner="$(dirname "$(find "$PF_DATA/$kind/$id" -maxdepth 2 -name "${kind%s}.json" | head -1)")"
    [ -n "$inner" ] && [ "$inner" != "." ] && { shopt -s dotglob; mv "$inner"/* "$PF_DATA/$kind/$id/"; rmdir "$inner"; shopt -u dotglob; }
  fi
  rm -rf "$tmp"
  echo "setup-pf: installed $kind/$id $version"
done < <(pf_packages)

cat > /usr/local/bin/pf-up <<'PF_UP'
#!/usr/bin/env bash
# Build this module's packs, link it and the automation into /opt/fvtt/data, bring world pf in if it is
# missing, start Foundry on :30000 and activate the licence from $foundry_license. Never prints the key.
# Exit 2: foundry_license is not set. Exit 3: activation failed. Exit 4: a repository is missing.
set -euo pipefail
export PATH="/opt/node24/bin:$PATH"

HB="${PF_HOMEBREW:-/home/user/isaacsHBPF2e}"
AUTOMATION="${PF_AUTOMATION:-/home/user/isaacs-pf2e-automation}"
APP="${FOUNDRY_APP:-/home/user/foundryVTT_copy/app}"
DATA=/opt/fvtt/data
LOG=/opt/fvtt/foundry.log
PIDFILE=/opt/fvtt/foundry.pid
URL=http://localhost:30000

landing() { curl -s -o /dev/null -w '%{redirect_url}' "$URL/"; }
up() { curl -s -o /dev/null "$URL/"; }
active_world() {
  curl -s "$URL/api/status" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).world??"")}catch{console.log("")}})'
}
need() {
  [ -d "$1" ] || { echo "pf-up: no $1; add zarex97/$2 to the session's repositories" >&2; exit 4; }
}

need "$HB" isaacsHBPF2e
need "$AUTOMATION" isaacs-pf2e-automation
need "$APP" foundryVTT_copy
[ -f "$DATA/Data/systems/pf2e/system.json" ] \
  || { echo "pf-up: pf2e is not installed; the environment's setup script lacks build/cloud/setup-pf.sh" >&2; exit 4; }

# Foundry's own packages. No lockfile: the copy does not track one.
if [ ! -d "$APP/node_modules" ]; then
  (cd "$APP" && npm install --omit=dev --no-package-lock --no-audit --no-fund)
fi
if [ ! -d "$HB/node_modules" ]; then
  (cd "$HB" && npm ci --no-audit --no-fund)
fi

# A launched world holds the pack LevelDB, and the build would fail with EPERM.
if up && [ -n "$(active_world)" ]; then
  echo "pf-up: a world is running, so the packs were not rebuilt (node build/world.mjs rebuild does it)"
else
  (cd "$HB" && npm run build > /opt/fvtt/build.log 2>&1) \
    || { echo "pf-up: npm run build failed; see /opt/fvtt/build.log" >&2; exit 1; }
fi

# Both repositories are the module layout already, so a link serves the working tree.
mkdir -p "$DATA/Data/modules"
ln -sfn "$HB" "$DATA/Data/modules/isaacs-hb-pf2e"
ln -sfn "$AUTOMATION" "$DATA/Data/modules/isaacs-pf2e-automation"

# Bring the world in before Foundry starts, which spares the restart a new world needs to be listed.
if [ ! -d "$DATA/Data/worlds/pf" ] && ! up; then
  pf-world pull pf
fi

if ! up; then
  # Node itself in the background, every stream off the caller's: a backgrounded
  # `cd && node` list leaves a shell holding the caller's stdout open.
  cd "$APP"
  nohup node main.js --dataPath="$DATA" --port=30000 --noupnp < /dev/null > "$LOG" 2>&1 &
  echo $! > "$PIDFILE"
  cd - > /dev/null
  for _ in $(seq 1 60); do up && break; sleep 1; done
fi

if [[ "$(landing)" == */license ]]; then
  if [ -z "${foundry_license:-}" ]; then
    echo "pf-up: foundry_license is not set" >&2
    exit 2
  fi
  # Two POSTs on one session (dist/server/views/license.mjs): the key, then
  # the EULA signature, which calls Foundry's licence server.
  jar="$(mktemp)"
  printf '%s' "$foundry_license" | curl -s -o /dev/null -c "$jar" -b "$jar" --data-urlencode 'licenseKey@-' "$URL/license"
  curl -s -o /dev/null -c "$jar" -b "$jar" --data 'agree=on' "$URL/license"
  rm -f "$jar"
fi

where="$(landing)"
case "$where" in
  */setup|*/auth|*/join|*/game) echo "pf-up: Foundry is up at ${where:-$URL}" ;;
  *) echo "pf-up: licence not active, Foundry redirects to ${where:-nothing}; see $LOG" >&2; exit 3 ;;
esac
PF_UP

cat > /usr/local/bin/pf-down <<'PF_DOWN'
#!/usr/bin/env bash
# Stop the Foundry that pf-up (or FGT's fvtt-up: the same server) started.
# A bracketed pattern, so the search does not find this shell.
pids="$(ps -eo pid,args | grep '[m]ain.js --dataPath=/opt/fvtt/data' | awk '{print $1}')"
[ -n "$pids" ] && kill $pids 2>/dev/null
rm -f /opt/fvtt/foundry.pid
# Foundry closes its databases before it lets go of the port; wait for that,
# or a pf-up straight after finds the old server still answering.
for _ in $(seq 1 30); do curl -s -o /dev/null http://localhost:30000/ || { echo "pf-down: stopped"; exit 0; }; sleep 1; done
echo "pf-down: Foundry still answers on :30000" >&2
exit 1
PF_DOWN

cat > /usr/local/bin/pf-world <<'PF_WORLD'
#!/usr/bin/env bash
# Move a world between this session and the private repo zarex97/pf-worlds, which holds one <world>.tgz
# per world, packed relative to Foundry's Data folder (worlds/<world>). The world does not merge: whoever
# pushes last wins, so close it everywhere first. Its system and modules come from the setup script and
# the two repositories, not from the archive.
#
#   pf-world pull [world]   repo -> /opt/fvtt/data/Data, restarts Foundry if up
#   pf-world push [world]   /opt/fvtt/data/Data -> repo, commit and push
#
# World defaults to pf. PF_WORLDS is the clone (/home/user/pf-worlds), PF_WORLDS_URL its remote.
set -euo pipefail

cmd="${1:-}"
WORLD="${2:-pf}"
DATA=/opt/fvtt/data/Data
CLONE="${PF_WORLDS:-/home/user/pf-worlds}"
REMOTE="${PF_WORLDS_URL:-https://github.com/zarex97/pf-worlds.git}"
ARCHIVE="$CLONE/$WORLD.tgz"
URL=http://localhost:30000
# GitHub refuses a file over 100 MB.
LIMIT=$((95 * 1024 * 1024))

die() { echo "pf-world: $*" >&2; exit 1; }
up() { curl -s -o /dev/null "$URL/"; }

# Foundry holds a launched world's databases open; copying them mid-write
# packs a torn world, and replacing them under it loses the session's writes.
closed() {
  up || return 0
  local active
  active="$(curl -s "$URL/api/status" | /opt/node24/bin/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).world??"")}catch{console.log("")}})')"
  [ "$active" != "$WORLD" ] || die "world $WORLD is running; return it to setup, or run pf-down, first"
}

# A session's harness clones the repo onto the session's own branch, with no
# upstream, so a bare `git pull` refuses. The world lives on main: fetch it and
# read the archive from origin/main, whatever is checked out.
sync_clone() {
  if [ -d "$CLONE/.git" ]; then
    git -C "$CLONE" fetch --quiet origin main
  else
    git clone --quiet "$REMOTE" "$CLONE" \
      || die "cannot clone $REMOTE; the session needs zarex97/pf-worlds among its repositories"
  fi
}

case "$cmd" in
  pull)
    closed
    sync_clone
    PULLED="$(mktemp)"
    git -C "$CLONE" show "origin/main:$WORLD.tgz" > "$PULLED" 2>/dev/null \
      || { rm -f "$PULLED"; die "no $WORLD.tgz on origin/main of $CLONE"; }
    rm -rf "${DATA:?}/worlds/$WORLD"
    tar -xzf "$PULLED" -C "$DATA"
    echo "pf-world: $WORLD pulled into $DATA from origin/main"
    rm -f "$PULLED"
    # Setup lists a newly copied world only after a restart.
    if up; then
      pf-down > /dev/null && pf-up > /dev/null 2>&1 \
        || die "Foundry did not come back; run pf-up and see /opt/fvtt/foundry.log"
      echo "pf-world: Foundry restarted"
    fi
    ;;
  push)
    closed
    [ -d "$DATA/worlds/$WORLD" ] || die "no world $WORLD in $DATA/worlds"
    sync_clone
    tar -czf "$ARCHIVE.tmp" -C "$DATA" "worlds/$WORLD"
    size=$(stat -c %s "$ARCHIVE.tmp")
    if [ "$size" -gt "$LIMIT" ]; then
      rm -f "$ARCHIVE.tmp"
      die "$WORLD packs to $((size / 1024 / 1024)) MB, over GitHub's 100 MB file limit; the repo needs Git LFS"
    fi
    mv "$ARCHIVE.tmp" "$ARCHIVE"
    git -C "$CLONE" add "$WORLD.tgz"
    if git -C "$CLONE" diff --cached --quiet; then echo "pf-world: $WORLD unchanged since the last push"; exit 0; fi
    git -C "$CLONE" commit --quiet -m "$WORLD from a cloud session ($(date -u +%F\ %H:%MZ))"
    git -C "$CLONE" push --quiet origin HEAD \
      || die "commit made in $CLONE but the push was refused; push it from there"
    echo "pf-world: $WORLD pushed ($((size / 1024)) KB) to $(git -C "$CLONE" rev-parse --abbrev-ref HEAD)"
    ;;
  *)
    echo "usage: pf-world pull|push [world]" >&2
    exit 2
    ;;
esac
PF_WORLD

chmod +x /usr/local/bin/pf-up /usr/local/bin/pf-down /usr/local/bin/pf-world

# No credit in any repository this environment opens. FGT's half writes the same two files.
mkdir -p ~/.claude
[ -f ~/.claude/CLAUDE.md ] || echo "Never credit Claude or Anthropic in commits or pull requests." > ~/.claude/CLAUDE.md
[ -f ~/.claude/settings.json ] || echo '{"attribution":{"commit":"","pr":"","sessionUrl":false}}' > ~/.claude/settings.json
