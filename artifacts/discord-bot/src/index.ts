import {
  Client,
  GatewayIntentBits,
  Events,
  type TextChannel,
} from "discord.js";

const TOKEN = process.env.DISCORD_BOT_TOKEN;
if (!TOKEN) {
  console.error("DISCORD_BOT_TOKEN is not set");
  process.exit(1);
}

const WATCH_CHANNEL_ID = process.env.DISCORD_CHANNEL_ID;
if (!WATCH_CHANNEL_ID) {
  console.error("DISCORD_CHANNEL_ID is not set");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

/**
 * Validate a Narrow One squad ID.
 * Accepts:
 *  - A message that is exactly a 4-character alphanumeric code
 *  - A message like "join XXXX" or "Join XXXX" (case-insensitive)
 */
function isValidSquadId(text: string): string | null {
  const trimmed = text.trim();

  // Exact 4-char alphanumeric message
  const exactMatch = trimmed.match(/^([A-Za-z0-9]{4})$/);
  if (exactMatch) {
    return exactMatch[1].toUpperCase();
  }

  // "join XXXX" pattern (case-insensitive)
  const joinMatch = trimmed.match(/^join\s+([A-Za-z0-9]{4})$/i);
  if (joinMatch) {
    return joinMatch[1].toUpperCase();
  }

  return null;
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  console.log(`Watching channel ID: ${WATCH_CHANNEL_ID}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  if (message.channelId !== WATCH_CHANNEL_ID) return;

  const squadId = isValidSquadId(message.content);
  if (!squadId) return;

  const link = `https://narrow.one/${squadId}`;
  console.log(`Detected squad ID: ${squadId}`);

  const channel = message.channel as TextChannel;

  // React to confirm detection
  try {
    await message.react("✅");
  } catch (err) {
    console.error("Failed to react to message:", err);
  }

  // Update channel topic
  try {
    await channel.setTopic(link);
    console.log(`Set channel topic to: ${link}`);
  } catch (err) {
    console.error("Failed to set channel topic:", err);
    // Fall back to posting the link as a message
    try {
      await channel.send(`Squad link: ${link}`);
    } catch (sendErr) {
      console.error("Failed to send fallback message:", sendErr);
    }
  }
});

client.login(TOKEN);
