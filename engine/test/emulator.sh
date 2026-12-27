#!/usr/bin/env bash
# Installs the APK on an emulator and checks the behaviour a user would notice.
# No pipefail: grep -q stops reading early, which would make a match look like a failure.
set -u
apk=$1; pkg=$2; shots=$3
mkdir -p "$shots"
failures=0

# The dump fails while something is animating. Without removing the last one first,
# a failed dump would silently return what was on screen before.
screen() { adb shell 'rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml 2>/dev/null'; }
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
    echo "::error title=emulator::FAIL $name | front: $(front) | screen: $(screen | grep -oE 'text="[^"]+"' | head -12 | tr '\n' ' ') | events: $(adb logcat -d -b events | grep -E 'am_kill|am_proc_died|am_crash|am_anr|wm_finish_activity|wm_task_to_front|wm_task_moved|wm_set_resumed|am_proc_start' | tail -14 | cut -c1-170 | tr '\n' '~')"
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
    # When the network returns, the emulator's Play Services restart, and Android closes every app
    # that shows web pages with them. Only that exact case is started again.
    if ! in_front "$pkg" && adb logcat -d -b events | grep am_kill | grep "$pkg" | grep -q "in dying proc com.google"; then
      echo "::warning title=emulator::Play Services restarted and closed the app"
      launch
    fi
    tap "إعادة المحاولة"
    sleep 6
  done
  return 1
}
launch() { adb shell am start -W -n "$pkg/studio.web2apk.shell.MainActivity" >/dev/null; }
# Taps the element whose text matches the pattern.
tap() {
  local bounds
  bounds=$(screen | grep -oE "(text|content-desc)=\"($1)[^>]*bounds=\"[^\"]*\"" | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | head -1)
  [ -n "$bounds" ] || return 1
  read -r x1 y1 x2 y2 <<<"$(tr -c '0-9\n' ' ' <<<"$bounds")"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
}

adb install -r "$apk" || { echo "::error title=emulator::FAIL install"; exit 1; }

launch
check page_opens wait_for "Example Domain"
check app_in_front in_front "$pkg"

tap "مشاركة"
check share_button_opens_sheet wait_for "example.com"
adb shell input keyevent BACK; sleep 2
launch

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
# The browser that opened keeps starting up and could come back over the app.
adb shell pm disable-user --user 0 com.android.chrome >/dev/null

adb shell am force-stop "$pkg"
adb shell pm clear "$pkg" >/dev/null
adb shell svc wifi disable; adb shell svc data disable; sleep 5
launch
check offline_message wait_for "إعادة المحاولة"
adb shell svc wifi enable; adb shell svc data enable; sleep 5
check retry_recovers retry_until_open

adb shell input keyevent BACK
check back_exits_on_first_page not_in_front "$pkg"
# --- App lock, camera and location, in a second app -------------------------------------
if [ -n "${4:-}" ]; then
  pkg=com.web2apk.features
  adb install -r "$4"
  # Free hosting sleeps; wake the test page before opening it.
  curl -s -o /dev/null --retry 8 --retry-all-errors --max-time 90 https://web2apk-studio.onrender.com/device-check.html
  type_pin() { sleep 2; adb shell input text 1234; adb shell input keyevent ENTER; sleep 3; }
  hidden() {
    for _ in $(seq 1 10); do
      local s; s=$(screen)
      [ -n "$s" ] && { ! grep -q "CAMERA" <<<"$s"; return; }
      sleep 2
    done
    return 1
  }

  launch
  check lock_without_phone_pin_explains wait_for "إعدادات الأمان"
  check lock_hides_page hidden
  adb shell am force-stop "$pkg"
  adb shell locksettings set-pin 1234
  launch
  for _ in 1 2 3 4 5; do
    sleep 4
    now=$(screen)
    echo "lock step: $(front) $(grep -oE 'text="[^"]+"' <<<"$now" | tr '\n' ' ')" | tee -a "$shots/lock.txt"
    grep -q "التطبيق مقفل" <<<"$now" && break
    # Only when the phone's own prompt is really showing: BACK on our lock screen leaves the app.
    grep -q "افتحه ببصمتك" <<<"$now" && adb shell input keyevent BACK
  done
  echo "::notice title=lock steps::$(tr '\n' '~' < "$shots/lock.txt")"
  check lock_cancel_stays_locked wait_for "التطبيق مقفل"
  check lock_cancel_hides_page hidden
  tap "فتح التطبيق"
  type_pin
  check lock_opens_with_pin wait_for "CAMERA"

  tap "CAMERA"
  check camera_asks_first wait_for "While using the app"
  tap "While using the app"
  check camera_works wait_for "CAMERA_OK"
  sleep 8 # the video closes by itself and the buttons move up
  adb shell settings put secure location_mode 3
  tap "LOCATION"
  check location_asks_first wait_for "While using the app"
  tap "While using the app"
  # GPS only answers while positions keep arriving, and slightly different ones count as new.
  for i in $(seq 10 34); do adb emu geo fix "46.67$i" "24.71$i" >/dev/null; sleep 1; done
  check location_works wait_for "LOCATION_OK"

  adb shell input keyevent HOME; sleep 5; launch
  check no_lock_after_short_break wait_for "CAMERA"
  adb shell input keyevent HOME; sleep 35; launch; sleep 3
  check locks_after_long_break hidden
  tap "فتح التطبيق" # the prompt may have closed; the button brings it back
  type_pin
  check opens_again wait_for "CAMERA"
  adb shell locksettings clear --old 1234
fi

# --- Pages packed in the app, sharing, and remote updates, in a third app ----------------
if [ -n "${5:-}" ]; then
  pkg=com.web2apk.offline
  adb install -r "$5"
  adb shell svc wifi disable; adb shell svc data disable; sleep 5
  launch
  check offline_app_opens_without_network wait_for "OFFLINE_READY"
  tap "SHARE_NOW"
  check page_share_opens_sheet wait_for "SHARED_TEXT"
  if adb shell dumpsys vibrator_manager | grep -q "$pkg"; then echo "::notice title=emulator::PASS vibrates"; else echo "::error title=emulator::FAIL vibrates"; failures=$((failures + 1)); fi
  adb shell input keyevent BACK; sleep 2
  tap "ABOUT_PAGE"
  check offline_second_page wait_for "ABOUT_OPENED"
  adb shell am force-stop "$pkg"
  adb shell svc wifi enable; adb shell svc data enable; sleep 15
  launch
  check remote_message_shows wait_for "MESSAGE_OK"
  tap "تمام"
  check remote_banner_shows wait_for "BANNER_OK"
  adb shell am force-stop "$pkg"
  launch; sleep 5
  no_message() { local s; wait_for "BANNER_OK"; s=$(screen); grep -q "BANNER_OK" <<<"$s" && ! grep -q "MESSAGE_OK" <<<"$s"; }
  check message_only_once no_message
fi

# --- Updating itself ----------------------------------------------------------------------
if [ -n "${6:-}" ]; then
  pkg=com.web2apk.updates
  adb install -r "$6"
  version() { adb shell dumpsys package "$pkg" | grep -oE 'versionCode=[0-9]+' | head -1; }
  version_is() { for _ in $(seq 1 20); do [ "$(version)" = "versionCode=$1" ] && return 0; sleep 2; done; return 1; }
  adb shell svc wifi enable; adb shell svc data enable
  launch
  check update_is_offered wait_for "NEW_NOTES"
  tap "لاحقًا"
  sleep 2
  adb shell am force-stop "$pkg"; launch; sleep 8
  no_offer() { wait_for "Example Domain" && ! screen | grep -q "NEW_NOTES"; }
  check later_is_respected no_offer
  adb shell pm clear "$pkg" >/dev/null
  # The person allows this once, in the phone's settings.
  adb shell appops set "$pkg" REQUEST_INSTALL_PACKAGES allow
  launch
  wait_for "NEW_NOTES"
  tap "تحديث"
  check installer_opens wait_for "Update"
  tap "Update\""
  check new_version_installed version_is 2
  launch; sleep 8
  check no_offer_when_current no_offer
fi

adb logcat -d -b crash > "$shots/crash.txt"
if grep -q "com.web2apk" "$shots/crash.txt"; then
  echo "::error title=emulator::FAIL app crashed"
  failures=$((failures + 1))
fi
exit "$failures"
