import {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ApplicationCommandOptionType,
  type TextChannel,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { readFileSync, writeFileSync, existsSync } from "fs";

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

// --- Strike roles ---

const STRIKE_ROLES: Record<number, string> = {
  1: "1460738100232716328",
  2: "1460739177812459705",
  3: "1460739376479866953",
  4: "1460739446172418121",
  5: "1460739611851493438",
};

// Roles allowed to use /add strike
const ALLOWED_ROLES = new Set([
  "1489083635494551552",
  "1453539133044691106",
  "1439720773077045349",
  "1439720100801548328",
]);

// Timeout durations in milliseconds for each strike level
const STRIKE_TIMEOUTS: Record<number, number> = {
  1: 10 * 60 * 1000,           // 10 minutes
  2: 30 * 60 * 1000,           // 30 minutes
  3: 2 * 60 * 60 * 1000,       // 2 hours
  4: 12 * 60 * 60 * 1000,      // 12 hours
  5: 24 * 60 * 60 * 1000,      // 1 day
};

// --- Strike storage ---

const STRIKES_FILE = "strikes.json";

function loadStrikes(): Record<string, number> {
  if (!existsSync(STRIKES_FILE)) return {};
  try {
    return JSON.parse(readFileSync(STRIKES_FILE, "utf-8"));
  } catch {
    return {};
  }
}

function saveStrikes(strikes: Record<string, number>) {
  writeFileSync(STRIKES_FILE, JSON.stringify(strikes, null, 2));
}

// --- Strike role expiration storage (336 hours) ---

const STRIKE_EXPIRY_MS = 336 * 60 * 60 * 1000;

type RoleExpiration = { roleId: string; guildId: string; expiresAt: number };
const EXPIRATIONS_FILE = "role_expirations.json";

function loadExpirations(): Record<string, RoleExpiration> {
  if (!existsSync(EXPIRATIONS_FILE)) return {};
  try {
    return JSON.parse(readFileSync(EXPIRATIONS_FILE, "utf-8"));
  } catch {
    return {};
  }
}

function saveExpirations(data: Record<string, RoleExpiration>) {
  writeFileSync(EXPIRATIONS_FILE, JSON.stringify(data, null, 2));
}

function scheduleRoleRemoval(userId: string, roleId: string, guildId: string, expiresAt: number) {
  const delay = Math.max(0, expiresAt - Date.now());
  setTimeout(async () => {
    // If the stored expiry no longer matches, a newer strike was added — abort
    const expirations = loadExpirations();
    if (!expirations[userId] || expirations[userId].expiresAt !== expiresAt) {
      console.log(`Skipping stale role removal timer for user ${userId}.`);
      return;
    }

    try {
      const guild = await client.guilds.fetch(guildId);
      const member = await guild.members.fetch(userId);
      await member.roles.remove(roleId);

      const strikes = loadStrikes();
      if ((strikes[userId] ?? 0) > 0) {
        strikes[userId] -= 1;
        if (strikes[userId] === 0) delete strikes[userId];
        saveStrikes(strikes);
      }

      delete expirations[userId];
      saveExpirations(expirations);

      console.log(`Auto-removed strike role for user ${userId} after 336 hours.`);
    } catch (err) {
      console.error(`Failed to auto-remove strike role for ${userId}:`, err);
    }
  }, delay);
}

// --- Code history storage ---

const CODES_FILE = "codes.json";

function loadCodes(): string[] {
  if (!existsSync(CODES_FILE)) return [];
  try {
    return JSON.parse(readFileSync(CODES_FILE, "utf-8"));
  } catch {
    return [];
  }
}

function saveCode(code: string) {
  const codes = loadCodes();
  codes.push(code);
  writeFileSync(CODES_FILE, JSON.stringify(codes, null, 2));
}

// --- Discord client ---

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// --- Squad ID validation ---

function extractAndValidate(raw: string): string | null {
  const code = raw.toUpperCase();
  // Only consonants and digits 1, 2, 3, 7, 8, 9
  if (!/^[BCDFGHJKLMNPQRSTVWXYZ123789]{4}$/.test(code)) return null;
  return code;
}

function parseSquadId(text: string): string | null {
  const trimmed = text.trim();

  const exactMatch = trimmed.match(/^([A-Za-z0-9]{4})$/);
  if (exactMatch) return extractAndValidate(exactMatch[1]);

  const joinMatch = trimmed.match(/^join\s+([A-Za-z0-9]{4})$/i);
  if (joinMatch) return extractAndValidate(joinMatch[1]);

  return null;
}

// --- Topic setter ---

async function setTopic(channel: TextChannel, squadId: string) {
  const link = `https://narrow.one/${squadId}`;
  saveCode(squadId);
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

// --- Register slash commands ---

async function registerCommands(clientId: string, guildId: string) {
  const rest = new REST().setToken(TOKEN!);
  const commands = [
    {
      name: "add",
      description: "Add something to a user",
      options: [
        {
          name: "strike",
          description: "Add a strike to a user",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "user",
              description: "The user to add a strike to",
              type: ApplicationCommandOptionType.User,
              required: true,
            },
            {
              name: "rule",
              description: "Which rule was broken",
              type: ApplicationCommandOptionType.Integer,
              required: true,
              choices: [
                { name: "Rule 1 – Respectful Communication", value: 1 },
                { name: "Rule 2 – No Offensive Content", value: 2 },
                { name: "Rule 3 – No Spam", value: 3 },
                { name: "Rule 4 – Respect Privacy", value: 4 },
                { name: "Rule 5 – Participate", value: 5 },
                { name: "Rule 6 – Follow Discord's Terms of Service", value: 6 },
              ],
            },
            {
              name: "message_id",
              description: "ID of the message that caused the strike (bot will reply to it)",
              type: ApplicationCommandOptionType.String,
              required: false,
            },
          ],
        },
      ],
    },
    {
      name: "remove",
      description: "Remove something from a user",
      options: [
        {
          name: "strike",
          description: "Remove strikes from a user",
          type: ApplicationCommandOptionType.Subcommand,
          options: [
            {
              name: "user",
              description: "The user to remove strikes from",
              type: ApplicationCommandOptionType.User,
              required: true,
            },
            {
              name: "amount",
              description: "How many strikes to remove",
              type: ApplicationCommandOptionType.Integer,
              required: true,
              min_value: 1,
            },
          ],
        },
      ],
    },
    {
      name: "previous",
      description: "Get previous information",
      options: [
        {
          name: "code",
          description: "Show the previous squad code",
          type: ApplicationCommandOptionType.Subcommand,
        },
      ],
    },
  ];

  try {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
      body: commands,
    });
    console.log("Slash commands registered.");
  } catch (err) {
    console.error("Failed to register slash commands:", err);
  }
}

// --- Ready ---

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  console.log(`Watching channels: ${[...WATCHED_CHANNELS].join(", ")}`);

  // Get guild ID from the watched channel
  try {
    const channel = await readyClient.channels.fetch(WATCH_CHANNEL_ID!);
    if (channel && "guildId" in channel) {
      await registerCommands(readyClient.user.id, channel.guildId);
    }
  } catch (err) {
    console.error("Failed to fetch channel for guild ID:", err);
  }

  // Re-schedule any pending strike role removals that survived a restart
  const expirations = loadExpirations();
  for (const [userId, { roleId, guildId, expiresAt }] of Object.entries(expirations)) {
    scheduleRoleRemoval(userId, roleId, guildId, expiresAt);
    console.log(`Re-scheduled role removal for ${userId} (expires at ${new Date(expiresAt).toISOString()})`);
  }

  // --- Auto-counting: every 2 minutes, read the last number and send +1 ---
  const COUNTING_CHANNEL_ID = "1467213436957233444";

  async function doCount() {
    try {
      const channel = await readyClient.channels.fetch(COUNTING_CHANNEL_ID);
      if (!channel || !("messages" in channel)) return;
      const textChannel = channel as TextChannel;

      const messages = await textChannel.messages.fetch({ limit: 20 });
      const lastNumberMsg = messages.find((m) => /^\d+$/.test(m.content.trim()));
      if (!lastNumberMsg) {
        console.log("Counting channel: no number found in recent messages.");
        return;
      }

      const lastNumber = parseInt(lastNumberMsg.content.trim(), 10);
      if (isNaN(lastNumber)) return;

      await textChannel.send(String(lastNumber + 1));
      console.log(`Counting: sent ${lastNumber + 1}`);
    } catch (err) {
      console.error("Counting loop error:", err);
    }
  }

  setInterval(doCount, 2 * 60 * 1000);
});

// --- Message handler (squad codes) ---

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

// --- Interaction handler (buttons + slash commands) ---

client.on(Events.InteractionCreate, async (interaction) => {
  // Buttons
  if (interaction.isButton()) {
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
    return;
  }

  // Slash commands
  if (interaction.isChatInputCommand()) {
    const cmd = interaction as ChatInputCommandInteraction;

    if (cmd.commandName === "add" && cmd.options.getSubcommand() === "strike") {
      await cmd.deferReply({ ephemeral: true });

      // Check if the invoker has an allowed role
      const member = await cmd.guild?.members.fetch(cmd.user.id);
      const hasPermission = member?.roles.cache.some((r) => ALLOWED_ROLES.has(r.id));
      if (!hasPermission) {
        await cmd.editReply({ content: "You don't have permission to use this command." });
        return;
      }

      const target = cmd.options.getUser("user", true);
      const ruleNumber = cmd.options.getInteger("rule", true);
      const messageId = cmd.options.getString("message_id");
      const ruleDescriptions: Record<number, string> = {
        1: "Respectful Communication",
        2: "No Offensive Content",
        3: "No Spam",
        4: "Respect Privacy",
        5: "Participate",
        6: "Follow Discord's Terms of Service",
      };
      const strikes = loadStrikes();
      const current = strikes[target.id] ?? 0;
      const newCount = current + 1;
      strikes[target.id] = newCount;
      saveStrikes(strikes);

      // Helper: reply to a specific message or send standalone
      const sendStrikeMessage = async (content: string) => {
        const channel = cmd.channel as TextChannel;
        if (messageId) {
          try {
            const targetMsg = await channel.messages.fetch(messageId);
            await targetMsg.reply({ content, allowedMentions: { users: [target.id] } });
            return;
          } catch {
            console.error(`Could not fetch message ${messageId}, sending standalone instead.`);
          }
        }
        await channel.send({ content, allowedMentions: { users: [target.id] } });
      };

      const guild = cmd.guild;
      if (guild) {
        try {
          const member = await guild.members.fetch(target.id);

          // If already at strike 5, kick them
          if (current >= 5) {
            await member.kick(`Reached maximum strikes (${current} strikes)`);
            strikes[target.id] = 0;
            saveStrikes(strikes);
            await sendStrikeMessage(`Strike was added to ${target} for breaking Rule ${ruleNumber}: **${ruleDescriptions[ruleNumber]}**! They had **Strike ${current}** and have been **kicked** from the server.`);
            await cmd.deleteReply();
            return;
          }

          // Remove previous strike role
          if (current >= 1 && STRIKE_ROLES[current]) {
            await member.roles.remove(STRIKE_ROLES[current]);
          }
          // Add new strike role
          if (STRIKE_ROLES[newCount]) {
            await member.roles.add(STRIKE_ROLES[newCount]);
          }
          // Apply timeout
          if (STRIKE_TIMEOUTS[newCount]) {
            await member.timeout(STRIKE_TIMEOUTS[newCount], `Strike ${newCount}`);
          }

          // Schedule automatic role removal after 336 hours
          if (STRIKE_ROLES[newCount]) {
            const expiresAt = Date.now() + STRIKE_EXPIRY_MS;
            const expirations = loadExpirations();
            expirations[target.id] = { roleId: STRIKE_ROLES[newCount], guildId: guild.id, expiresAt };
            saveExpirations(expirations);
            scheduleRoleRemoval(target.id, STRIKE_ROLES[newCount], guild.id, expiresAt);
          }
        } catch (err) {
          console.error("Failed to apply strike:", err);
        }
      }

      const timeoutLabels: Record<number, string> = {
        1: "10 minute timeout",
        2: "30 minute timeout",
        3: "2 hour timeout",
        4: "12 hour timeout",
        5: "1 day timeout",
      };
      const timeoutNote = timeoutLabels[newCount] ? ` — ${timeoutLabels[newCount]} applied` : "";
      await sendStrikeMessage(`Strike was added to ${target} for breaking Rule ${ruleNumber}: **${ruleDescriptions[ruleNumber]}**! They now have **Strike ${newCount}**.${timeoutNote}`);
      await cmd.deleteReply();
    }

    if (cmd.commandName === "remove" && cmd.options.getSubcommand() === "strike") {
      await cmd.deferReply({ ephemeral: true });

      const member = await cmd.guild?.members.fetch(cmd.user.id);
      const hasPermission = member?.roles.cache.some((r) => ALLOWED_ROLES.has(r.id));
      if (!hasPermission) {
        await cmd.editReply({ content: "You don't have permission to use this command." });
        return;
      }

      const target = cmd.options.getUser("user", true);
      const amount = cmd.options.getInteger("amount", true);
      const strikes = loadStrikes();
      const current = strikes[target.id] ?? 0;

      if (current === 0) {
        await cmd.editReply({ content: `${target} has no strikes to remove.` });
        return;
      }

      const newCount = Math.max(0, current - amount);
      strikes[target.id] = newCount;
      saveStrikes(strikes);

      const guild = cmd.guild;
      if (guild) {
        try {
          const targetMember = await guild.members.fetch(target.id);

          // Remove old strike role
          if (STRIKE_ROLES[current]) {
            await targetMember.roles.remove(STRIKE_ROLES[current]);
          }
          // Add new strike role if applicable
          if (newCount >= 1 && STRIKE_ROLES[newCount]) {
            await targetMember.roles.add(STRIKE_ROLES[newCount]);
          }
          // Remove timeout if back to 0
          if (newCount === 0) {
            await targetMember.timeout(null, "Strikes cleared");
          }

          // Update or clear the expiration entry
          const expirations = loadExpirations();
          if (newCount === 0) {
            delete expirations[target.id];
          } else if (STRIKE_ROLES[newCount]) {
            // Keep the existing expiry time but update the role ID to the new level
            if (expirations[target.id]) {
              expirations[target.id].roleId = STRIKE_ROLES[newCount];
            }
          }
          saveExpirations(expirations);
        } catch (err) {
          console.error("Failed to update roles after removing strikes:", err);
        }
      }

      const removed = current - newCount;
      await (cmd.channel as TextChannel).send({
        content: `Removed **${removed}** strike${removed !== 1 ? "s" : ""} from ${target}. They now have **${newCount}** strike${newCount !== 1 ? "s" : ""}.`,
        allowedMentions: { users: [target.id] },
      });
      await cmd.deleteReply();
    }

    if (cmd.commandName === "previous" && cmd.options.getSubcommand() === "code") {
      const codes = loadCodes();
      if (codes.length < 2) {
        await cmd.reply({ content: "There is no previous code on record yet.", ephemeral: true });
        return;
      }
      const previousCode = codes[codes.length - 2];
      await cmd.reply({
        content: `The previous squad code was \`${previousCode}\` — https://narrow.one/${previousCode}`,
        ephemeral: true,
      });
    }
  }
});

client.login(TOKEN);
