#!/bin/bash
set -euo pipefail
export LANG=C.UTF-8 GTK_A11Y=atspi GDK_BACKEND=x11 GSK_RENDERER=cairo
openbox >/tmp/taiga-openbox.log 2>&1 &
manager=$!
trap 'kill "$manager" 2>/dev/null || true' EXIT
"$1" >"$2" 2>&1 &
pid=$!
trap 'kill "$pid" "$manager" 2>/dev/null || true; cat "$2"' EXIT
timeout 30 bash -c 'until grep -Fxq ready "$1"; do kill -0 "$2"; sleep .1; done' _ "$2" "$pid"
id=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$id"
python3 - "$pid" "$id" <<'PY'
import pyatspi,sys,time,subprocess
pid=int(sys.argv[1]); wid=sys.argv[2]; desktop=pyatspi.Registry.getDesktop(0)
def walk(n):
    yield n
    for c in n: yield from walk(c)
def find(role,name=None):
    end=time.monotonic()+10
    while time.monotonic()<end:
        for app in desktop:
            if app.get_process_id()!=pid: continue
            for n in walk(app):
                if n.getRoleName()==role and (name is None or n.name.strip()==name) and n.getState().contains(pyatspi.STATE_SHOWING):return n
        time.sleep(.1)
    raise AssertionError((role,name))
def click(n):
    b=n.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    assert b.width>0 and b.height>0
    subprocess.run(['xdotool','mousemove','--window',wid,str(b.x+b.width//2),str(b.y+b.height//2),'click','1'],check=True)
label=find('label','Включить приложение:')
b=label.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
subprocess.run(['xdotool','mousemove','--window',wid,str(b.x+b.width//2),str(b.y+b.height//2)],check=True)
find('label','Когда приложение включено, обои меняются с выбранной периодичностью.')
subprocess.run(['xdotool','mousemove','--window',wid,'1','1'],check=True)
time.sleep(.35)
click(find('check box'))
time.sleep(.3)
click(find('combo box'))
time.sleep(.3)
subprocess.run(['xdotool','key','Down','Return'],check=True)
time.sleep(.3)
click(find('push button','Сохранить'))
find('label','Все настройки успешно сохранены. Приложение может быть закрыто.')
click(find('push button','Закрыть'))
subprocess.run(['xdotool','key','alt+F4'],check=True)
PY
wait "$pid"
grep -Fx 'SAVE true EVERY_3_HOURS' "$2"
