#!/data/data/com.termux/files/usr/bin/bash
# Restart MuseKnock node. If the supervisor is running, only kill the
# node and let the supervisor respawn it (it reloads .env on spawn);
# starting a second node here races the supervisor and can leave the
# stale-env supervisor child as the survivor (2026-12-21).
cd "$(dirname "$0")" || exit 1
old="$(cat museknock.pid 2>/dev/null)"
if pgrep -f "[m]useknock/supervisor.sh" >/dev/null; then
  [ -n "$old" ] && kill "$old" 2>/dev/null
  for i in $(seq 1 30); do
    sleep 1
    new="$(cat museknock.pid 2>/dev/null)"
    if [ -n "$new" ] && [ "$new" != "$old" ] && kill -0 "$new" 2>/dev/null; then
      sleep 2; echo "pid=$new (supervisor respawn)"; tail -3 museknock.log; exit 0
    fi
  done
  echo "supervisor respawn timeout" >&2; exit 1
fi
[ -n "$old" ] && kill "$old" 2>/dev/null; sleep 1
set -a; . ./.env; set +a
nohup node dist/node-server.js >> museknock.log 2>&1 &
echo $! > museknock.pid
sleep 2
echo "pid=$(cat museknock.pid)"
tail -3 museknock.log
