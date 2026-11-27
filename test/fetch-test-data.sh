#!/bin/sh
# Downloads the user agent lists the test runs against into test-data/.
# Versions are pinned so results are repeatable; bump them on purpose.
set -eu
cd "$(dirname "$0")/.."
D=test-data
mkdir -p "$D/user-agents" "$D/isbot" "$D/crawler-detect"

# Real browsers seen in the wild (Intoli user-agents, BSD-2-Clause).
npm pack --silent --pack-destination "$D" user-agents@2.1.257 >/dev/null
tar -xzf "$D/user-agents-2.1.257.tgz" -C "$D/user-agents"

# isbot's browser and crawler fixtures (Unlicense).
ISBOT=https://raw.githubusercontent.com/omrilotan/isbot/v5.2.4/fixtures
curl -sSfL -o "$D/isbot/browsers.yml" "$ISBOT/browsers.yml"
curl -sSfL -o "$D/isbot/crawlers.yml" "$ISBOT/crawlers.yml"
for f in kikobeats matomo-org monperrus myip.ms stephenafamo ua-parser-js user-agents.net; do
  curl -sSfL -o "$D/isbot/$f.json" "$ISBOT/downloaded/$f.json"
done

# CrawlerDetect's device and crawler lists (MIT). devices.txt holds 168,000
# real browser, phone, TV and app user agents.
CD=https://raw.githubusercontent.com/JayBizzle/Crawler-Detect/76106ab9f9afb2c210d7c378da85519c119362a0/tests/data/user_agent
curl -sSfL -o "$D/crawler-detect/devices.txt" "$CD/devices.txt"
curl -sSfL -o "$D/crawler-detect/crawlers.txt" "$CD/crawlers.txt"

echo "test data ready in $D"
