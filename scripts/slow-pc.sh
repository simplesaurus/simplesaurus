#!/usr/bin/env bash
# Run Simplesaurus as it would run on a very bad computer, and record the
# session: what was pressed and typed in, how long the screen took to
# answer each time, every command to the backend and how long it took, and
# how short of processor and memory the app was, second by second. For
# finding what to make faster for people whose computers are slow. Linux
# with systemd only.
#
#   scripts/slow-pc.sh              run it (the dash launcher's build)
#   scripts/slow-pc.sh --app FILE   run this build of the app
#   scripts/slow-pc.sh --cpu 25     percent of one processor it may use
#   scripts/slow-pc.sh --ram 350    megabytes of memory before it is squeezed
#   scripts/slow-pc.sh --write 2 --read 10 --seek 25
#                                   the disk: megabytes a second written and
#                                   read, milliseconds for each open and sync
#   scripts/slow-pc.sh --fresh      start from an empty home folder again
#   scripts/slow-pc.sh --welcome    as the first run on a new computer
#   scripts/slow-pc.sh --last       where the last session's record is
#
# What makes it a bad computer:
# - the processor: every process of the app shares one processor and may
#   use a part of it (a systemd scope's CPUQuota, and taskset);
# - memory: past --ram the system takes memory back from the app and it
#   swaps (MemoryHigh); at twice that it is killed, as on a computer
#   that has run out (MemoryMax);
# - the disk: scripts/slow-disk.c, loaded into the app, makes file reads,
#   writes, opens and syncs take as long as a worn hard disk's;
# - no graphics card: the window is drawn by the processor.
#
# It runs in a home folder of its own (~/.cache/simplesaurus-dev/slow-pc/home)
# with a library of sample documents: your own library, settings and agents
# are not touched, and it runs beside a copy of the app that is already open.
#
# The record of each session is a folder in ~/.cache/simplesaurus-dev/slow-pc/sessions:
#   app.log    the app's own lines: "record:" (src/record.ts: everything
#              done, timed) and "freeze-log:" (freezes over 300 ms)
#   stats.log  each second: memory used and swapped, processor time used and
#              time spent held back by the limit, times memory ran short
#   threads    the processor time each of the app's processes and threads
#              had used by the end (process / thread, seconds)
#   limits     what the computer was
set -u
REPO=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
SIM=${SIMPLESAURUS_SLOW_DIR:-$HOME/.cache/simplesaurus-dev/slow-pc}
APP=$HOME/.local/lib/simplesaurus/simplesaurus
CPU=25 RAM=350 WRITE=2 READ=10 SEEK=25 FRESH= WELCOME=

while [ $# -gt 0 ]; do
  case "$1" in
    --app) APP=$(readlink -f "$2"); shift ;;
    --cpu) CPU=$2; shift ;;
    --ram) RAM=$2; shift ;;
    --write) WRITE=$2; shift ;;
    --read) READ=$2; shift ;;
    --seek) SEEK=$2; shift ;;
    --fresh) FRESH=1 ;;
    --welcome) WELCOME=1 FRESH=1 ;;
    --last) ls -d "$SIM"/sessions/* 2>/dev/null | tail -1; exit 0 ;;
    -h|--help) sed -n '2,/^set -u/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option $1 (see --help)"; exit 1 ;;
  esac
  shift
done
[ -x "$APP" ] || { echo "No app at $APP: build it (the dash launcher does), or name one with --app."; exit 1; }
command -v systemd-run >/dev/null || { echo "This needs systemd (systemd-run)."; exit 1; }

# The disk's slowness, built when its source is newer.
mkdir -p "$SIM"
SHIM=$SIM/slow-disk.so
if [ ! -f "$SHIM" ] || [ "$REPO/scripts/slow-disk.c" -nt "$SHIM" ]; then
  cc -O2 -shared -fPIC -o "$SHIM" "$REPO/scripts/slow-disk.c" -ldl || { echo "Couldn't build the slow disk (a C compiler is needed)."; exit 1; }
fi

# Its own home folder, with a library: the guide, a long document, the
# sample, and enough small ones to fill the home page.
SIMHOME=$SIM/home
[ -n "$FRESH" ] && rm -rf "$SIMHOME"
if [ ! -d "$SIMHOME" ]; then
  LIBRARY=$SIMHOME/Simplesaurus
  mkdir -p "$LIBRARY/Notes" "$LIBRARY/Reports" "$SIMHOME/.config/simplesaurus"
  cp "$REPO/src/docs/guide.md" "$LIBRARY/Simplesaurus guide.md"
  cp "$REPO/perf/long-doc.md" "$LIBRARY/Reports/A long report.md"
  cp "$REPO/src/docs/sample.md" "$LIBRARY/Welcome.md"
  for i in $(seq 1 24); do
    { echo "# Note $i"; echo; sed -n "$((i * 40)),$((i * 40 + 60))p" "$REPO/src/docs/guide.md"; } >"$LIBRARY/Notes/Note $i.md"
  done
  # Settings already there: no welcome, unless it was asked for.
  [ -n "$WELCOME" ] || printf '{ "library": "%s" }\n' "$LIBRARY" >"$SIMHOME/.config/simplesaurus/config.json"
fi

SESSION=$SIM/sessions/$(date +%Y-%m-%d_%H-%M-%S)
mkdir -p "$SESSION"
UNIT=simplesaurus-slow-$$
{
  echo "app: $APP ($(stat -c %y "$APP" | cut -d. -f1))"
  echo "processor: $CPU% of one"
  echo "memory: squeezed past $RAM MB, killed at $((RAM * 2)) MB"
  echo "disk: $WRITE MB/s written, $READ MB/s read, $SEEK ms each open and sync"
  echo "graphics card: none"
} >"$SESSION/limits"

echo "Simplesaurus on a very bad computer:"
sed 's/^/  /' "$SESSION/limits"
echo "Use it as you would; close its window when you're done."
echo "The record: $SESSION"

# Each second, how short of processor and memory it is.
(
  cg=
  for _ in $(seq 1 100); do
    cg=$(systemctl --user show -p ControlGroup --value "$UNIT.scope" 2>/dev/null)
    [ -n "$cg" ] && [ -d "/sys/fs/cgroup$cg" ] && break
    sleep 0.1
  done
  cg=/sys/fs/cgroup$cg
  echo "time memory_MB swap_MB cpu_used_ms cpu_held_back_ms memory_squeezed memory_full killed" >"$SESSION/stats.log"
  while [ -d "$cg" ]; do
    mem=$(($(cat "$cg/memory.current" 2>/dev/null || echo 0) / 1048576))
    swap=$(($(cat "$cg/memory.swap.current" 2>/dev/null || echo 0) / 1048576))
    used=$(($(awk '/^usage_usec/{print $2}' "$cg/cpu.stat" 2>/dev/null || echo 0) / 1000))
    held=$(($(awk '/^throttled_usec/{print $2}' "$cg/cpu.stat" 2>/dev/null || echo 0) / 1000))
    ev=$(awk '/^high /{h=$2} /^max /{m=$2} /^oom_kill /{k=$2} END{print h+0, m+0, k+0}' "$cg/memory.events" 2>/dev/null)
    echo "$(date +%H:%M:%S) $mem $swap $used $held $ev" >>"$SESSION/stats.log"
    # Which of its processes and threads the processor time went to, so
    # far (seconds; the newest count replaces the last, as they end with it).
    for pid in $(cat "$cg/cgroup.procs" 2>/dev/null); do
      for t in /proc/"$pid"/task/*/stat; do
        [ -r "$t" ] && echo "$(cat "/proc/$pid/comm" 2>/dev/null) $(sed 's/^[0-9]* (\(.*\)) . \(.*\)$/\1\t\2/' "$t" 2>/dev/null | awk -F'\t' '{split($2, f, " "); gsub(/ /, "_", $1); print $1, f[11] + f[12]}')"
      done
    done 2>/dev/null | awk -v hz="$(getconf CLK_TCK)" '{t[$1 " / " $2] += $3} END{for (k in t) if (t[k] / hz >= 0.2) printf "%8.1f s  %s\n", t[k] / hz, k}' | sort -rn >"$SESSION/threads.new" && [ -s "$SESSION/threads.new" ] && mv -f "$SESSION/threads.new" "$SESSION/threads"
    sleep 1
  done
) &
SAMPLER=$!

# The app's lines go through a pipe, not to a file of the slow disk's.
systemd-run --user --scope --quiet --unit "$UNIT" \
  -p CPUQuota="$CPU%" -p MemoryHigh="${RAM}M" -p MemoryMax="$((RAM * 2))M" -p MemorySwapMax=4G \
  env -u XDG_CONFIG_HOME -u XDG_DATA_HOME -u XDG_CACHE_HOME -u XDG_STATE_HOME -u XDG_DOCUMENTS_DIR \
  HOME="$SIMHOME" SIMPLESAURUS_RECORD=1 SIMPLESAURUS_NO_UPDATE=1 \
  WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 \
  LD_PRELOAD="$SHIM" SLOW_DISK_WRITE="$((WRITE * 1000000))" SLOW_DISK_READ="$((READ * 1000000))" SLOW_DISK_SEEK="$SEEK" \
  taskset -c 0 dbus-run-session -- "$APP" 2> >(cat >"$SESSION/app.log")
STATUS=$?
kill "$SAMPLER" 2>/dev/null
wait 2>/dev/null

echo
[ "$STATUS" = 0 ] || echo "The app ended with status $STATUS (137 or 'Killed': it ran out of memory)."
echo "Recorded: $(grep -c '^record: ' "$SESSION/app.log" 2>/dev/null || echo 0) things done, $(grep -c 'freeze-log: .*frozen\|blocked' "$SESSION/app.log" 2>/dev/null || echo 0) freezes, $(($(wc -l <"$SESSION/stats.log" 2>/dev/null || echo 1) - 1)) seconds."
echo "In $SESSION"
