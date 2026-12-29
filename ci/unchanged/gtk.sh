#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" != "--xvfb" ]; then
  test -z "${DISPLAY:-}"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  if [[ "${1:-}" == guards || "${1:-}" == media ]]; then
    apt-get install -y -qq --no-install-recommends x11-utils >/tmp/focus-packages
  elif [[ "${1:-}" == host-values ]]; then
    apt-get install -y -qq --no-install-recommends locales >/tmp/locale-packages
    localedef -i ru_RU -f UTF-8 ru_RU.UTF-8
    locale -a | grep -Eix 'ru_RU\.utf-?8'
  elif [[ "${1:-}" == drops ]]; then
    apt-get install -y -qq --no-install-recommends python3-gi gir1.2-gtk-4.0 python3-xlib >/tmp/drop-packages
  fi
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool xclip dbus-x11 python3-pyatspi at-spi2-core scrot >/tmp/packages
  for exe in node nodejs npm chromium firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native | tee /receipts/libraries.txt
  if grep -Ei 'lib(node|webkit|cef)|not found' /receipts/libraries.txt; then exit 1; fi
  if [[ -x /registration ]]; then
    # The pinned SDK rejects these subscriptions before a display is needed.
    # Preserve the real failure separately from the interactive test result.
    result=0
    timeout 10 /registration > /receipts/registration.log 2>&1 || result=$?
    echo "$result" > /receipts/registration.exit
    cat /receipts/registration.log
    test "$result" = 1
    for kind in column entry; do
      grep -Fx "CONTROL $kind pointerdown registered and removed" /receipts/registration.log
      for event in dragover drop; do
        grep -Fx "UNSUPPORTED $kind $event Expected a GUI element event and listener" /receipts/registration.log
      done
    done
    grep -F 'No native dragover/drop registration for 4 cases' /receipts/registration.log
  fi
  export LANG=C.UTF-8 GTK_A11Y=atspi GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout 90 dbus-run-session -- xvfb-run -a bash /ci/gtk.sh --xvfb "${1:-todomvc}"
fi
[[ ${DISPLAY:-} == :* && ${XAUTHORITY:-} == */xvfb-run.*/Xauthority ]]
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
if [[ "$2" == major || "$2" == zone-major ]]; then
  /native >/receipts/events.log &
elif [[ "$2" == target ]]; then
  env -u APPIMAGE -u SNAP -u SNAP_NAME -u container /native >/receipts/events.log 2>&1 &
elif [[ "$2" == target-packaged ]]; then
  APPIMAGE='' SNAP=synthetic SNAP_NAME=bitwarden-beta container=flatpak /native >/receipts/events.log 2>&1 &
elif [[ "$2" == host-values ]]; then
  LC_ALL= LC_MESSAGES=ru_RU.UTF-8 /native >/receipts/events.log 2>&1 &
else
  /native >/receipts/events.log 2>&1 &
fi
pid=$!
waited=0
record_exit() {
  local result=0
  wait "$pid" || result=$?
  waited=1
  echo "$result" > /receipts/native.exit
  return "$result"
}
finish() {
  local status=$?
  if (( status != 0 )); then
    scrot -o /receipts/failure.png || true
    if (( ! waited )); then
      if kill "$pid" 2>/dev/null; then
        echo "GTK test terminated the native process" >&2
      fi
      record_exit || true
    fi
  fi
  cat /receipts/events.log
}
trap finish EXIT
id=$(timeout 15 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$id"
timeout 10 bash -c 'until [ "$(xdotool getactivewindow)" = "$1" ]; do sleep .05; done' _ "$id"
if [[ "$2" == drops ]]; then
  python3 /ci/gtk-drops.py "$pid" "$id"
else
  python3 /ci/gtk.py "$pid" "$id" "$2"
fi
record_exit
test ! -d "/proc/$pid"
if [[ "$2" == major ]]; then
  test "$(grep -Fxc 'PASS workspace destroy 2 4' /receipts/events.log)" = 1
  test "$(grep -c '^PASS workspace destroy' /receipts/events.log)" = 1
elif [[ "$2" == host-values ]]; then
  if grep -Fq 'Locale not supported' /receipts/events.log; then exit 1; fi
  test "$(grep -Fxc 'PASS host values destroy 1' /receipts/events.log)" = 1
  test "$(grep -c '^PASS host values destroy' /receipts/events.log)" = 1
elif [[ "$2" == drops ]]; then
  test "$(grep -Fxc 'PASS drops destroy 1' /receipts/events.log)" = 1
  test "$(grep -c '^PASS drops destroy' /receipts/events.log)" = 1
elif [[ "$2" == media ]]; then
  test "$(grep -Fxc 'PASS responsive destroyed' /receipts/events.log)" = 1
elif [[ "$2" == guards ]]; then
  test "$(grep -Fxc 'PASS window active' /receipts/events.log)" -ge 2
  test "$(grep -Fxc 'PASS window inactive' /receipts/events.log)" -ge 1
elif [[ "$2" == zone-major ]]; then
  test "$(grep -Fxc 'PASS zone major destroy 2 2 2' /receipts/events.log)" = 1
  test "$(grep -c '^PASS zone major destroy' /receipts/events.log)" = 1
fi
echo "PASS native GTK X11 $2 input, cleanup and exit 0"
