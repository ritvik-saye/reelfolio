#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PORT=4173
site_url="http://127.0.0.1:$PORT"
is_reelfolio() {
  /usr/bin/curl --noproxy '*' -fsS --max-time 1 "$site_url/" 2>/dev/null | /usr/bin/grep -Fq '<title>Reelfolio'
}
if is_reelfolio; then
  /usr/bin/open "$site_url"
  exit $?
fi
if ! command -v node >/dev/null; then
  echo "Install Node.js 22.13 or newer to run Reelfolio."
  exit 1
fi
node serve.mjs &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null' EXIT
for attempt in {1..50}; do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    wait "$server_pid"
    exit $?
  fi
  if is_reelfolio; then
    /usr/bin/open "$site_url"
    echo "Keep this window open while using Reelfolio. Press Control-C to stop."
    wait "$server_pid"
    exit $?
  fi
  sleep 0.2
done
echo "Reelfolio did not respond at $site_url."
exit 1
