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
 * Narrow One squad ID rules:
 *  - Exactly 4 alphanumeric characters
 *  - No vowels (A, E, I, O, U)
 *  - No digit 0
 *
 * Returns the uppercased code if valid, null otherwise.
 */
function extractAndValidate(raw: string): string | null {
  const code = raw.toUpperCase();
  // Only consonants (no vowels) and digits 1, 2, 3, 7, 8, 9
  // Excluded: vowels A E I O U and digits 0 4 5 6
  if (!/^[BCDFGHJKLMNPQRSTVWXYZ123789]{4}$/.test(code)) return null;
  return code;
}

/**
 * Parses a message and returns a valid squad ID, or null if not applicable.
 * Accepts:
 *  - Exactly a 4-char code
 *  - "join XXXX" (case-insensitive)
 */
function parseSquadId(text: string): string | null {
  const trimmed = text.trim();

  const exactMatch = trimmed.match(/^([A-Za-z0-9]{4})$/);
  if (exactMatch) return extractAndValidate(exactMatch[1]);

  const joinMatch = trimmed.match(/^join\s+([A-Za-z0-9]{4})$/i);
  if (joinMatch) return extractAndValidate(joinMatch[1]);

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

  const squadId = parseSquadId(message.content);
  if (!squadId) return;

  const channel = message.channel as TextChannel;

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
      content: `Is \`${squadId}\` a valid squad code?`,
      components: [row],
      allowedMentions: { repliedUser: true },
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
