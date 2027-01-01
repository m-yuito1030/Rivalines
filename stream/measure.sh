#!/usr/bin/env bash
# How heavy the stream is, as one line of JSON. Run inside the container: docker exec <container> measure.sh
# Reads only the cgroup files, and for each process its status, stat and the links in fd.
# It never reads a process's arguments or its variables: the stream keys are there.
set -euo pipefail

CG="${CGROUP_DIR:-/sys/fs/cgroup}"
PROC="${PROC_DIR:-/proc}"
WAIT="${MEASURE_SECONDS:-10}"
HZ="$(getconf CLK_TCK)"

now_usec() { echo $(($(date +%s%N) / 1000)); }
cpu_usec() { awk '$1 == "usage_usec" { print $2 }' "$CG/cpu.stat"; }

# "pid ticks" for every process, where ticks = utime + stime. The name in stat may hold spaces, so the fields are read after the last ")"
ticks() {
  local d line rest f
  for d in "$PROC"/[0-9]*; do
    [ "${d##*/}" = "$$" ] && continue
    { read -r line <"$d/stat"; } 2>/dev/null || continue
    rest="${line##*) }"
    read -r -a f <<<"$rest"
    # f[0] is the state (field 3), so utime (field 14) is f[11] and stime (field 15) is f[12]
    echo "${d##*/} $((f[11] + f[12]))"
  done
}

# "pid ppid name rss_anon_kb rss_shmem_kb memfd" for every process (spaces in the name become "_", so each line splits into 6 fields)
procs() {
  local d pid key val name ppid anon shmem memfd fd link
  for d in "$PROC"/[0-9]*; do
    pid="${d##*/}"
    [ "$pid" = "$$" ] && continue
    name="?" ppid=0 anon=0 shmem=0 memfd=0
    [ -r "$d/status" ] || continue
    while IFS=$'\t' read -r key val; do
      case "$key" in
        Name:) name="${val// /_}" ;;
        PPid:) ppid="$val" ;;
        RssAnon:) anon="${val%% kB}" ;;
        RssShmem:) shmem="${val%% kB}" ;;
      esac
    done <"$d/status" 2>/dev/null || continue
    # Children of this script (the subshells and awk) are not part of the stream
    [ "$ppid" = "$$" ] && continue
    for fd in "$d"/fd/*; do
      link="$(readlink "$fd" 2>/dev/null)" || continue
      case "$link" in /memfd:*) memfd=$((memfd + 1)) ;; esac
    done
    echo "$pid $ppid $name ${anon// /} ${shmem// /} $memfd"
  done
}

t0="$(now_usec)"
c0="$(cpu_usec)"
k0="$(ticks)"
sleep "$WAIT"
t1="$(now_usec)"
c1="$(cpu_usec)"
k1="$(ticks)"
p1="$(procs)"
mem="$(cat "$CG/memory.stat")"
oom="$(awk '$1 == "oom_kill" { print $2 }' "$CG/memory.events" 2>/dev/null || true)"
tmpfs="$(df -P -k -t tmpfs 2>/dev/null | awk 'NR > 1 { print $6, $3 }' || true)"

awk -v time="$(date -Iseconds)" -v t0="$t0" -v t1="$t1" -v c0="$c0" -v c1="$c1" -v hz="$HZ" -v oom="${oom:-0}" \
  -v k0="$k0" -v k1="$k1" -v procs="$p1" -v mem="$mem" -v tmpfs="$tmpfs" '
  function esc(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); return s }
  function pct(usec) { return el > 0 ? sprintf("%.1f", usec * 100 / el) : "null" }
  BEGIN {
    el = t1 - t0
    n = split(mem, lines, "\n")
    for (i = 1; i <= n; i++) { split(lines[i], f, " "); m[f[1]] = f[2] + 0 }
    n = split(k0, lines, "\n")
    for (i = 1; i <= n; i++) { split(lines[i], f, " "); before[f[1]] = f[2] }
    n = split(k1, lines, "\n")
    for (i = 1; i <= n; i++) { split(lines[i], f, " "); after[f[1]] = f[2] }

    printf "{\"time\":\"%s\",\"seconds\":%.1f,\"cpu_pct\":%s", time, el / 1e6, pct(c1 - c0)
    printf ",\"mem\":{\"anon\":%d,\"shmem\":%d,\"file\":%d,\"anon_shmem\":%d,\"anon_shmem_mib\":%.1f}", \
      m["anon"], m["shmem"], m["file"], m["anon"] + m["shmem"], (m["anon"] + m["shmem"]) / 1048576
    printf ",\"oom_kill\":%d", oom

    total = 0; out = ""
    n = split(procs, lines, "\n")
    for (i = 1; i <= n; i++) {
      if (split(lines[i], f, " ") < 6) continue
      pid = f[1]; total += f[6]
      cpu = (pid in after) ? sprintf("%.2f", after[pid] / hz) : "null"
      p = ((pid in after) && (pid in before)) ? pct((after[pid] - before[pid]) * 1e6 / hz) : "null"
      out = out (out == "" ? "" : ",") sprintf("{\"pid\":%d,\"ppid\":%d,\"name\":\"%s\",\"rss_anon_kb\":%d,\"rss_shmem_kb\":%d,\"cpu_s\":%s,\"cpu_pct\":%s,\"memfd\":%d}", \
        pid, f[2], esc(f[3]), f[4], f[5], cpu, p, f[6])
    }
    printf ",\"memfd\":%d", total

    t = ""
    n = split(tmpfs, lines, "\n")
    for (i = 1; i <= n; i++) {
      if (split(lines[i], f, " ") < 2) continue
      t = t (t == "" ? "" : ",") sprintf("{\"mount\":\"%s\",\"used_kb\":%d}", esc(f[1]), f[2])
    }
    printf ",\"tmpfs\":[%s],\"procs\":[%s]}\n", t, out
  }'
