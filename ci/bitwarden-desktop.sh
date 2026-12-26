#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} != --in-xvfb ]]; then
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
  exec timeout --kill-after=5 150 dbus-run-session -- xvfb-run -a \
    -s '-screen 0 1600x1200x24' bash /ci/bitwarden-desktop.sh --in-xvfb
fi

openbox &
wm=$!
cleanup() {
  if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; fi
  kill "$wm" 2>/dev/null || true
}
trap cleanup EXIT
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'

# Keep only lifecycle markers. Never capture the GUI, raw application output or field contents.
events_dir=$(mktemp -d)
mkfifo "$events_dir/stream"
: >/receipts/events.log
while IFS= read -r event; do
  case "$event" in
    ready|closed) printf '%s\n' "$event" ;;
  esac
done <"$events_dir/stream" >/receipts/events.log &
filter=$!
/native >"$events_dir/stream" 2>&1 &
pid=$!
timeout 20 bash -c 'until grep -Fxq ready /receipts/events.log; do kill -0 "$1" || exit 1; sleep .05; done' _ "$pid"
window=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$window"
timeout 10 bash -c 'until [[ $(xdotool getactivewindow) == "$1" ]]; do sleep .05; done' _ "$window"
python3 -u /ci/bitwarden-desktop.py "$pid" "$window" | tee /receipts/x11.log
status=0
wait "$pid" || status=$?
printf 'ELF exit=%s\n' "$status" | tee /receipts/exit.txt
test ! -d "/proc/$pid"
unset pid
wait "$filter"
test "$status" -eq 0
[[ $(cat /receipts/events.log) == $'ready\nclosed' ]]
echo 'PASS Bitwarden sample session on GTK X11 with normal shutdown' | tee -a /receipts/x11.log
