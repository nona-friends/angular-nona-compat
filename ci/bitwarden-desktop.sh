#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} != --in-xvfb ]]; then
  [[ $# -le 1 ]]
  case "${1:-}" in
    --check-form|--sample) budget=1200 ;;
    --offline|--remote|--switch) budget=3300 ;;
    "") budget=11100 ;;
    *) exit 2 ;;
  esac
  source /etc/os-release
  [[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 && $(uname -m) == x86_64 ]]
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 \
    fonts-dejavu-core xdotool xclip dbus-x11 python3-pyatspi at-spi2-core file >/tmp/packages
  for exe in node nodejs npm chromium chromium-browser google-chrome firefox electron; do
    if command -v "$exe"; then
      echo "Unexpected executable in clean image: $exe" >&2
      exit 1
    fi
  done
  mkdir -p /receipts
  file /native | tee /receipts/file.txt
  grep -q 'ELF 64-bit.*x86-64' /receipts/file.txt
  sha256sum /native | tee /receipts/SHA256SUMS
  dpkg-query -W libgtk-4-1 xvfb python3-pyatspi | tee /receipts/packages.txt
  dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libgtk-4-1)" ge 4.14
  ldd /native | tee /receipts/libraries.txt
  if grep -q 'not found' /receipts/libraries.txt; then exit 1; fi
  export LANG=C.UTF-8 GTK_A11Y=atspi GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout --kill-after=5 "$budget" dbus-run-session -- xvfb-run -a \
    -s '-screen 0 1600x1200x24' bash /ci/bitwarden-desktop.sh --in-xvfb "$@"
fi

shift
[[ $# -le 1 ]]
case "${1:-}" in
  --check-form) phases=(form) ;;
  --sample) phases=(sample) ;;
  --offline) phases=(create reopen) ;;
  --remote) phases=(remote) ;;
  --switch) phases=(switch) ;;
  "") phases=(sample create reopen remote switch) ;;
  *) exit 2 ;;
esac
[[ ${DISPLAY:-} == :* && ${XAUTHORITY:-} == */xvfb-run.*/Xauthority ]]
openbox &
wm=$!
fixtures=()
cleanup() {
  local status=$? app_status=0
  if [[ -n ${pid:-} ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" || app_status=$?
    printf '%s interrupted_seconds=%s\n' "$phase" "$((SECONDS - phase_start))" >> /receipts/timing.log
    printf '%s interrupted test=%s ELF exit=%s\n' "$phase" "$status" "$app_status" >> /receipts/exit.txt
  fi
  for fixture in "${fixtures[@]}"; do
    kill "$fixture" 2>/dev/null || true
    wait "$fixture" || true
  done
  kill "$wm" 2>/dev/null || true
}
trap cleanup EXIT
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'

unset NONA_BITWARDEN_TEST_PORT NONA_BITWARDEN_TEST_ALT_PORT NONA_BITWARDEN_TEST_DIR
if [[ ${1:-} != --check-form && ${1:-} != --sample ]]; then
  export NONA_BITWARDEN_TEST_DIR
  NONA_BITWARDEN_TEST_DIR=$(mktemp -d)
  (
    umask 077
    printf '%s\n' 'folder,type,name,notes' 'Work/Test,note,Imported test note,Synthetic CSV entry' \
      > "$NONA_BITWARDEN_TEST_DIR/bitwarden-import-x11.csv"
  )
  profile="$NONA_BITWARDEN_TEST_DIR/nona-bitwarden-test-v1-x11fixture.enc"
fi
for phase in "${phases[@]}"; do
phase_start=$SECONDS
printf '%s started\n' "$phase" | tee -a /receipts/timing.log
if [[ $phase == remote || $phase == switch ]]; then
  # Both fixtures stay alive throughout this phase. Each binds its own
  # ephemeral loopback port and has independent in-memory registration state.
  ports=()
  for environment in A B; do
    port_file=$(mktemp)
    python3 -u /ci/bitwarden-desktop.server.py --authenticator --new-device \
      --registration-log "/receipts/$phase-signup-$environment.log" > "$port_file" &
    fixture=$!
    fixtures+=("$fixture")
    timeout 10 bash -c 'until grep -Eq "^[0-9]{4,5}$" "$2"; do kill -0 "$1" || exit 1; sleep .05; done' _ "$fixture" "$port_file"
    port=$(cat "$port_file")
    [[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]]
    ports+=("$port")
  done
  [[ ${ports[0]} != "${ports[1]}" ]]
  export NONA_BITWARDEN_TEST_PORT="${ports[0]}" NONA_BITWARDEN_TEST_ALT_PORT="${ports[1]}"
fi
# Both profile creation paths observe only fixed milestones. A separate
# stream keeps the existing ready/closed assertion intact.
unset NONA_BITWARDEN_TEST_PROFILE_TRACE
if [[ $phase == create || $phase == reopen || $phase == switch ]]; then
  export NONA_BITWARDEN_TEST_PROFILE_TRACE=1
  : >"/receipts/profile-$phase.log"
fi
# Never capture the GUI, raw application output or field contents.
events_dir=$(mktemp -d)
mkfifo "$events_dir/stream"
events=/receipts/events-"$phase".log
: >"$events"
while IFS= read -r event; do
  case "$event" in
    ready|closed) printf '%s\n' "$event" ;;
    profile-init|profile-initialized|profile-saved|profile-failed)
      if [[ $phase == create || $phase == reopen || $phase == switch ]]; then
        printf '%s\n' "$event" >>"/receipts/profile-$phase.log"
      fi
      ;;
  esac
done <"$events_dir/stream" >"$events" &
filter=$!
/native >"$events_dir/stream" 2>&1 &
pid=$!
timeout 40 bash -c 'until grep -Fxq ready "$2"; do kill -0 "$1" || exit 1; sleep .05; done' _ "$pid" "$events"
window=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$window"
timeout 10 bash -c 'until [[ $(xdotool getactivewindow) == "$1" ]]; do sleep .05; done' _ "$window"
driver_status=0
python3 -u /ci/bitwarden-desktop.py "$pid" "$window" "$phase" | tee -a /receipts/x11.log || driver_status=$?
printf '%s driver_seconds=%s\n' "$phase" "$((SECONDS - phase_start))" | tee -a /receipts/timing.log
printf '%s driver exit=%s\n' "$phase" "$driver_status" >> /receipts/exit.txt
if ((driver_status)); then exit "$driver_status"; fi
status=0
wait "$pid" || status=$?
printf '%s ELF exit=%s\n' "$phase" "$status" | tee -a /receipts/exit.txt
test ! -d "/proc/$pid"
unset pid
wait "$filter"
printf '%s total_seconds=%s\n' "$phase" "$((SECONDS - phase_start))" | tee -a /receipts/timing.log
test "$status" -eq 0
[[ $(cat "$events") == $'ready\nclosed' ]]
if [[ $phase == remote || $phase == switch ]]; then
  for index in "${!fixtures[@]}"; do
    fixture=${fixtures[index]}
    kill "$fixture"
    wait "$fixture" || [[ $? -eq 143 ]]
    test ! -d "/proc/$fixture"
    unset 'fixtures[index]'
  done
  unset NONA_BITWARDEN_TEST_PORT NONA_BITWARDEN_TEST_ALT_PORT
fi
if [[ $phase == switch ]]; then
  switched="$NONA_BITWARDEN_TEST_DIR/nona-bitwarden-test-v1-switch-fixture.enc"
  test -s "$switched"
  test "$(stat -c %a "$switched")" = 600
  if grep -qE 'otherFixtureOnly428|desktopFixtureOnly773|Synthetic GTK note body' "$switched"; then exit 1; fi
fi
if [[ $phase != create && $phase != reopen ]]; then continue; fi
test -s "$profile"
test "$(stat -c %a "$profile")" = 600
if grep -qE 'Private native note|Saved with PIN|desktopFixtureOnly773|alex@example.invalid|Imported test note|Synthetic CSV entry' "$profile"; then exit 1; fi
if [[ $phase == create ]]; then continue; fi
second_profile="$NONA_BITWARDEN_TEST_DIR/nona-bitwarden-test-v1-otherfixture.enc"
test -s "$second_profile"
test "$(stat -c %a "$second_profile")" = 600
if grep -qE 'otherFixtureOnly428|desktopFixtureOnly773|Private native note' "$second_profile"; then exit 1; fi
shopt -s nullglob
backups=("$NONA_BITWARDEN_TEST_DIR"/bitwarden-export-*.json)
test "${#backups[@]}" -eq 1
test "$(stat -c %a "${backups[0]}")" = 600
if grep -qE 'Private native note|Saved with PIN|desktopFixtureOnly773|exportFixtureOnly562|alex@example.invalid|Imported test note|Synthetic CSV entry' "${backups[0]}"; then exit 1; fi
done
printf 'PASS GTK X11 with normal shutdown for %s\n' "${phases[*]}" | tee -a /receipts/x11.log
