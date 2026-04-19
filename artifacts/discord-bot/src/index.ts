import {
  Client,
  GatewayIntentBits,
  Events,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type TextChannel,
  type ButtonInteraction,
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

const GENERAL_CHANNEL_ID = process.env.DISCORD_GENERAL_CHANNEL_ID;
if (!GENERAL_CHANNEL_ID) {
  console.error("DISCORD_GENERAL_CHANNEL_ID is not set");
  process.exit(1);
}

const WATCHED_CHANNELS = new Set([WATCH_CHANNEL_ID, GENERAL_CHANNEL_ID]);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

/**
 * Returns:
 *  - { squadId, confirmed: true }  — alphanumeric with at least one digit, treat as definite code
 *  - { squadId, confirmed: false } — all letters, ask for confirmation
 *  - null                          — not a squad ID pattern
 */
function parseSquadId(text: string): { squadId: string; confirmed: boolean } | null {
  const trimmed = text.trim();

  // Exact 4-char alphanumeric
  const exactMatch = trimmed.match(/^([A-Za-z0-9]{4})$/);
  if (exactMatch) {
    const code = exactMatch[1].toUpperCase();
    return { squadId: code, confirmed: /\d/.test(code) };
  }

  // "join XXXX" pattern (case-insensitive) — always treat as confirmed
  const joinMatch = trimmed.match(/^join\s+([A-Za-z0-9]{4})$/i);
  if (joinMatch) {
    const code = joinMatch[1].toUpperCase();
    return { squadId: code, confirmed: true };
  }

  return null;
}

async function setTopic(channel: TextChannel, squadId: string) {
  const link = `https://narrow.one/${squadId}`;
  try {
    await channel.send(`Squad code ${squadId} will be set as the topic`);
  } catch (err) {
    console.error("Failed to send notification message:", err);
  }
  try {
    await channel.setTopic(link);
    console.log(`Set channel topic to: ${link}`);
  } catch (err) {
    console.error("Failed to set channel topic:", err);
    try {
      await channel.send(`Squad link: ${link}`);
    } catch (sendErr) {
      console.error("Failed to send fallback message:", sendErr);
    }
  }
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  console.log(`Watching channel ID: ${WATCH_CHANNEL_ID}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  if (!WATCHED_CHANNELS.has(message.channelId)) return;

  const result = parseSquadId(message.content);
  if (!result) return;

  const { squadId, confirmed } = result;
  const channel = message.channel as TextChannel;

  if (confirmed) {
    await setTopic(channel, squadId);
    return;
  }

  // Pure letter word — ask for confirmation
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`confirm_yes_${squadId}_${message.id}`)
      .setLabel("Yes")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`confirm_no_${message.id}`)
      .setLabel("No")
      .setStyle(ButtonStyle.Danger),
  );

  try {
    await message.reply({
      content: `Is \`${squadId}\` a squad code?`,
      components: [row],
    });
  } catch (err) {
    console.error("Failed to send confirmation message:", err);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isButton()) return;

  const btn = interaction as ButtonInteraction;
  const { customId } = btn;

  if (customId.startsWith("confirm_yes_")) {
    const parts = customId.split("_");
    const squadId = parts[2];
    const channel = btn.channel as TextChannel;

    await btn.update({ content: `Setting squad link to https://narrow.one/${squadId}...`, components: [] });
    await setTopic(channel, squadId);
  } else if (customId.startsWith("confirm_no_")) {
    await btn.update({ content: "Ignored.", components: [] });
  }
});

client.login(TOKEN);
