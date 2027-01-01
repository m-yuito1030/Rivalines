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

# "pid ticks" for every process (ticks = utime + stime), from one awk over the stat files.
# The name in stat may hold spaces and brackets, so the fields are read after the last ")"
ticks() {
  awk 'BEGIN {
    for (i = 1; i < ARGC; i++) {
      f = ARGV[i]
      if ((getline line < f) > 0) {
        p = 0
        while ((j = index(substr(line, p + 1), ")")) > 0) p += j
        split(substr(line, p + 2), x, " ")
        # x[1] is the state (field 3), so utime (field 14) is x[12] and stime (field 15) is x[13]
        n = split(f, parts, "/")
        print parts[n - 1], x[12] + x[13]
      }
      close(f)
    }
  }' "$PROC"/[0-9]*/stat
}

# The processes started by this script are measured too, so the work of looking at the processes stays outside the timed part
k0="$(ticks)"
t0="$(now_usec)"
c0="$(cpu_usec)"
sleep "$WAIT"
c1="$(cpu_usec)"
t1="$(now_usec)"
k1="$(ticks)"

memfd=""
for d in "$PROC"/[0-9]*; do
  memfd+="${d##*/} $( (find "$d/fd" -lname '/memfd:*' 2>/dev/null || true) | wc -l)"$'\n'
done
mem="$(cat "$CG/memory.stat")"
oom="$(awk '$1 == "oom_kill" { print $2 }' "$CG/memory.events" 2>/dev/null || true)"
tmpfs="$(df -P -k -t tmpfs 2>/dev/null | awk 'NR > 1 { print $6, $3 }' || true)"

awk -v time="$(date -Iseconds)" -v t0="$t0" -v t1="$t1" -v c0="$c0" -v c1="$c1" -v hz="$HZ" -v oom="${oom:-0}" \
  -v k0="$k0" -v k1="$k1" -v memfd="$memfd" -v mem="$mem" -v tmpfs="$tmpfs" -v proc="$PROC" -v self="$$" '
  function esc(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); return s }
  function pct(usec) { return el > 0 ? sprintf("%.1f", usec * 100 / el) : "null" }
  # True when the process is this script or was started by it
  function ours(pid,   n) {
    for (n = 0; n < 64 && pid != "" && pid != 0; n++) { if (pid == self) return 1; pid = ppid[pid] }
    return 0
  }
  BEGIN {
    el = t1 - t0
    n = split(mem, lines, "\n")
    for (i = 1; i <= n; i++) { split(lines[i], f, " "); m[f[1]] = f[2] + 0 }
    n = split(k0, lines, "\n")
    for (i = 1; i <= n; i++) { split(lines[i], f, " "); before[f[1]] = f[2] }
    n = split(memfd, lines, "\n")
    for (i = 1; i <= n; i++) { split(lines[i], f, " "); fds[f[1]] = f[2] + 0 }

    # The processes alive at the end of the timed part, with their status
    np = 0
    n = split(k1, lines, "\n")
    for (i = 1; i <= n; i++) {
      if (split(lines[i], f, " ") < 2) continue
      pid = f[1]; after[pid] = f[2]
      file = proc "/" pid "/status"
      got = 0; name[pid] = "?"; ppid[pid] = 0; anon[pid] = 0; shmem[pid] = 0
      while ((getline line < file) > 0) {
        got = 1
        t = index(line, "\t"); key = substr(line, 1, t - 1); val = substr(line, t + 1)
        if (key == "Name:") name[pid] = val
        else if (key == "PPid:") ppid[pid] = val + 0
        else if (key == "RssAnon:") anon[pid] = val + 0
        else if (key == "RssShmem:") shmem[pid] = val + 0
      }
      close(file)
      if (got) order[++np] = pid
    }

    printf "{\"time\":\"%s\",\"seconds\":%.1f,\"cpu_pct\":%s", time, el / 1e6, pct(c1 - c0)
    printf ",\"mem\":{\"anon\":%d,\"shmem\":%d,\"file\":%d,\"anon_shmem\":%d,\"anon_shmem_mib\":%.1f}", \
      m["anon"], m["shmem"], m["file"], m["anon"] + m["shmem"], (m["anon"] + m["shmem"]) / 1048576
    printf ",\"oom_kill\":%d", oom

    total = 0; out = ""
    for (i = 1; i <= np; i++) {
      pid = order[i]
      if (ours(pid)) continue
      total += fds[pid]
      # A process that started during the timed part has no CPU for it
      p = (pid in before) ? pct((after[pid] - before[pid]) * 1e6 / hz) : "null"
      out = out (out == "" ? "" : ",") sprintf("{\"pid\":%d,\"ppid\":%d,\"name\":\"%s\",\"rss_anon_kb\":%d,\"rss_shmem_kb\":%d,\"cpu_s\":%.2f,\"cpu_pct\":%s,\"memfd\":%d}", \
        pid, ppid[pid], esc(name[pid]), anon[pid], shmem[pid], after[pid] / hz, p, fds[pid])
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
