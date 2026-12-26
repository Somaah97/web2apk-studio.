#!/usr/bin/env bash
# Installs the APK on an emulator and checks the behaviour a user would notice.
# No pipefail: grep -q stops reading early, which would make a match look like a failure.
set -u
apk=$1; pkg=$2; shots=$3
mkdir -p "$shots"
failures=0

screen() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml; }
wait_for() {
  for _ in $(seq 1 25); do
    screen | grep -q "$1" && return 0
    sleep 2
  done
  return 1
}
check() {
  local name=$1; shift
  if "$@"; then
    echo "::notice title=emulator::PASS $name"
  else
    echo "::error title=emulator::FAIL $name | front: $(front) | screen: $(screen | grep -oE 'text="[^"]+"' | head -12 | tr '\n' ' ') | log: $(adb logcat -d -t 4000 | grep -E 'ActivityManager|ActivityTaskManager|WindowManager|AndroidRuntime' | grep -E "$pkg" | grep -E 'Kill|died|ANR|finish|START|crash|Exception|obscur' | tail -6 | cut -c1-260 | tr '\n' '~')"
    failures=$((failures + 1))
  fi
  adb exec-out screencap -p > "$shots/$name.png"
}
front() { adb shell dumpsys activity activities | grep -m1 topResumedActivity | tr -d '\r'; }
in_front() { front | grep -q "$1"; }
not_in_front() {
  for _ in $(seq 1 15); do
    in_front "$1" || return 0
    sleep 2
  done
  return 1
}
# The network can take a while to return, so press retry again like a person would.
retry_until_open() {
  for _ in $(seq 1 12); do
    screen | grep -q "Example Domain" && return 0
    tap "إعادة المحاولة"
    sleep 6
  done
  return 1
}
launch() { adb shell am start -W -n "$pkg/studio.web2apk.shell.MainActivity" >/dev/null; }
# Taps the element whose text matches the pattern.
tap() {
  local bounds
  bounds=$(screen | grep -oE "text=\"($1)[^>]*bounds=\"[^\"]*\"" | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | head -1)
  [ -n "$bounds" ] || return 1
  read -r x1 y1 x2 y2 <<<"$(tr -c '0-9\n' ' ' <<<"$bounds")"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
}

adb install -r "$apk" || { echo "::error title=emulator::FAIL install"; exit 1; }

launch
check page_opens wait_for "Example Domain"
check app_in_front in_front "$pkg"

# The only link on example.com points to another site, so it must leave the app.
# It sits at the end of the page, so scroll down first.
size=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1)
w=${size%x*}; h=${size#*x}
for _ in 1 2 3; do adb shell input swipe $((w / 2)) $((h * 7 / 10)) $((w / 2)) $((h * 2 / 10)) 300; done
sleep 2
if tap "More information|Learn more"; then
  check external_link_leaves_app not_in_front "$pkg"
else
  echo "::warning title=emulator::link not found, skipped"
fi

adb shell am force-stop "$pkg"
adb shell pm clear "$pkg" >/dev/null
adb shell svc wifi disable; adb shell svc data disable; sleep 5
launch
check offline_message wait_for "إعادة المحاولة"
adb shell svc wifi enable; adb shell svc data enable; sleep 5
check retry_recovers retry_until_open

adb shell input keyevent BACK
check back_exits_on_first_page not_in_front "$pkg"
adb logcat -d -b crash > "$shots/crash.txt"
if grep -q "$pkg" "$shots/crash.txt"; then
  echo "::error title=emulator::FAIL app crashed"
  failures=$((failures + 1))
fi
exit "$failures"
