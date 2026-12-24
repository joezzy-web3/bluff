#!/bin/bash
# Sets up Bluff AI's Cloudflare helper and Telegram bot, then stores what the site needs in Vercel.
# Run `npm run bluff-ai:setup` first. Safe to run again. Secrets are typed hidden and never printed.
set -u
cd "$(dirname "$0")/.." || exit 1
ENV_FILE=~/.bluff-ai.env
SITE=https://bluffvault.vercel.app
TELEGRAM=https://api.telegram.org
stop() { echo "STOPPED: $1"; exit 1; }
cf() { (cd cloudflare && npx -y wrangler@4 "$@"); }
secret() { sed -n "s/^$1=//p" "$ENV_FILE"; }
vercel_env() { # name, value, extra flag
  (cd web && npx vercel env rm "$1" production -y >/dev/null 2>&1
    printf %s "$2" | npx vercel env add "$1" production ${3:-} >/tmp/bluff-vercel.log 2>&1) &&
    echo "  saved $1" || { grep -i error /tmp/bluff-vercel.log; stop "Vercel did not take $1"; }
}

[ -f "$ENV_FILE" ] || stop "run npm run bluff-ai:setup first"
(cd web && npx vercel env ls production >/dev/null 2>&1) || stop "run npx vercel link in the web folder first"

echo "1/4 Cloudflare login"
cf whoami 2>&1 | grep -qi "you are logged in" || cf login || stop "Cloudflare login did not finish"

echo "2/4 Deploying the helper"
[ -n "$(secret BLUFF_AI_STORE_TOKEN)" ] || echo "BLUFF_AI_STORE_TOKEN=$(openssl rand -hex 32)" >>"$ENV_FILE"
OUT=$(mktemp)
# Not piped, so Wrangler can still ask a first-time account to pick its workers.dev name.
WRANGLER_OUTPUT_FILE_PATH="$OUT" cf deploy || stop "Cloudflare did not take the helper"
URL=$(grep -oE 'https://[a-z0-9.-]+\.workers\.dev' "$OUT" | head -1)
[ -n "$URL" ] || stop "no workers.dev address in the output above"
printf %s "$(secret BLUFF_AI_STORE_TOKEN)" | cf secret put STORE_TOKEN >/dev/null || stop "secret not saved"
printf %s "$(secret BLUFF_AI_CRON_SECRET)" | cf secret put CRON_SECRET >/dev/null || stop "secret not saved"
for try in 1 2 3 4 5 6 7 8 9 10; do
  curl -s -m 10 "$URL" -H "Authorization: Bearer $(secret BLUFF_AI_STORE_TOKEN)" -d '["PING"]' | grep -q PONG && break
  [ "$try" = 10 ] && stop "the helper does not answer yet; wait a minute and run this again"
  sleep 6
done
echo "  helper works: $URL"

echo "3/4 Telegram bot"
curl -s -m 15 -o /dev/null "$TELEGRAM" || stop "this network can't reach Telegram; try another, such as a phone hotspot"
read -rsp "  Bot token from @BotFather (hidden): " TOKEN
echo
TOKEN=$(tr -d '"\r\n ' <<<"$TOKEN")
[[ "$TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] ||
  stop "that is not a whole token (got ${#TOKEN} characters; it looks like 123456789:AA... and is about 46 long)"
BOT=$(curl -s -m 15 "$TELEGRAM/bot$TOKEN/getMe" | sed -n 's/.*"username":"\([^"]*\)".*/\1/p')
[ -n "$BOT" ] || stop "Telegram does not know that token; copy it again from @BotFather (/mybots, API Token)"
echo "  bot found: @$BOT"
curl -s -m 15 "$TELEGRAM/bot$TOKEN/setWebhook" -d "url=$SITE/api/bluff-ai/telegram" \
  -d "secret_token=$(secret BLUFF_AI_WEBHOOK_SECRET)" | grep -q '"ok":true' || stop "webhook not set"
echo "  webhook set"

echo "4/4 Saving to Vercel"
vercel_env BLUFF_AI_TELEGRAM_TOKEN "$TOKEN" --sensitive
vercel_env NEXT_PUBLIC_BLUFF_AI_BOT "$BOT"
vercel_env UPSTASH_REDIS_REST_URL "$URL" --sensitive
vercel_env UPSTASH_REDIS_REST_TOKEN "$(secret BLUFF_AI_STORE_TOKEN)" --sensitive
echo "ALL DONE. The site needs one redeploy to pick these up."
