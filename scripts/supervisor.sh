#!/data/data/com.termux/files/usr/bin/bash
# MuseKnock node supervisor (Pixel): flock single-instance, adopts running node via pidfile, restarts on exit.
termux-wake-lock
cd ~/museknock || exit 1
exec 9>~/museknock/supervisor.lock
if ! flock -n 9; then
  echo "[$(date -u +%FT%TZ)] supervisor already running, exit" >> ~/museknock/supervisor.log
  exit 0
fi
while true; do
  if [ -f museknock.pid ] && kill -0 "$(cat museknock.pid)" 2>/dev/null; then
    sleep 10
    continue
  fi
  # Reload .env on every spawn so config changes (e.g. poll interval)
  # apply without restarting the supervisor (2026-12-21).
  set -a; . ./.env; set +a
  node dist/node-server.js >> museknock.log 2>&1 9>&- &
  echo $! > museknock.pid
  wait $!
  echo "[$(date -u +%FT%TZ)] museknock node exited, restarting in 5s" >> ~/museknock/supervisor.log
  sleep 5
done
