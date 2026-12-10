#!/bin/sh
set -eu

# Keep signatures current without opening a listener or logging document names.
while :; do
 if freshclam --stdout; then
  for batch in $(seq 1 60); do
   if ! node --import tsx backend/src/scan.ts; then
    printf '%s\n' 'Scanner batch failed. Pending documents will retry.'
   fi
   sleep 60
  done
 else
  printf '%s\n' 'Signature update failed. Scanning is paused.'
  sleep 300
 fi
done
