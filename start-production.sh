#!/bin/bash
# Start Discord bot in background
pnpm --filter @workspace/discord-bot run start &
# Start API server in foreground (this is what Replit health-checks)
node --enable-source-maps artifacts/api-server/dist/index.mjs
