'use strict';
const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');

const { config, validate } = require('./config');
const store = require('./store');
const gate = require('./gate');

const problems = validate();
if (problems.length) {
  console.error('Configuration problems found in .env:\n  - ' + problems.join('\n  - '));
  console.error('\nCopy .env.example to .env and fill it in, then run again.');
  process.exit(1);
}

store.load();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers, // privileged - enable in the Developer Portal
    GatewayIntentBits.GuildMessages, // used only to count messages; content is not read
  ],
});

/* ------------------------------------------------------------------ */
/* Slash commands                                                      */
/* ------------------------------------------------------------------ */

const commands = [
  new SlashCommandBuilder()
    .setName('guard')
    .setDescription('Manage the new-member forum gate')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName('setup')
        .setDescription('Write the forum permission overwrites that enforce the gate')
        .addBooleanOption((o) =>
          o.setName('preview').setDescription('Show what would change without applying it')))
    .addSubcommand((s) =>
      s
        .setName('status')
        .setDescription('Show gate status for a member (or yourself)')
        .addUserOption((o) => o.setName('member').setDescription('Member to check')))
    .addSubcommand((s) =>
      s
        .setName('approve')
        .setDescription('Grant forum access to a member right now, skipping the wait')
        .addUserOption((o) => o.setName('member').setDescription('Member to approve').setRequired(true)))
    .addSubcommand((s) =>
      s
        .setName('revoke')
        .setDescription('Remove forum access and put a member back under the gate')
        .addUserOption((o) => o.setName('member').setDescription('Member to re-gate').setRequired(true)))
    .addSubcommand((s) => s.setName('config').setDescription('Show the current gate settings'))
    .addSubcommand((s) => s.setName('sweep').setDescription('Re-check every member right now'))
    .addSubcommand((s) => s.setName('pending').setDescription('List members still waiting on the gate'))
    .toJSON(),
];

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commands });
  console.log('[bot] slash commands registered for guild ' + config.guildId);
}

/* ------------------------------------------------------------------ */
/* Command handling                                                    */
/* ------------------------------------------------------------------ */

async function handleStatus(interaction) {
  const user = interaction.options.getUser('member') || interaction.user;
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: 'That user is not in this server.', flags: MessageFlags.Ephemeral });

  const state = gate.evaluate(member);
  const embed = new EmbedBuilder()
    .setTitle('Forum gate - ' + member.user.tag)
    .setColor(state.trusted ? 0x2ecc71 : 0xe67e22)
    .addFields(
      { name: 'Access', value: state.trusted ? 'Unlocked' : 'Locked', inline: true },
      { name: 'Joined', value: '<t:' + Math.floor(state.joinedAt / 1000) + ':R>', inline: true },
      { name: 'Time remaining', value: state.msLeft > 0 ? gate.humanDuration(state.msLeft) : 'none', inline: true },
    );

  if (config.minMessages > 0) {
    embed.addFields({
      name: 'Messages',
      value: state.messages + ' / ' + config.minMessages,
      inline: true,
    });
  }
  if (!state.trusted) embed.setFooter({ text: 'Waiting on: ' + gate.reasonText(state) });
  if (state.approved && !state.trusted) embed.setFooter({ text: 'Approved by staff - will unlock on the next sweep.' });

  return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

async function handleApprove(interaction) {
  const user = interaction.options.getUser('member', true);
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: 'That user is not in this server.', flags: MessageFlags.Ephemeral });
  if (gate.hasTrusted(member)) {
    return interaction.reply({ content: user.tag + ' already has forum access.', flags: MessageFlags.Ephemeral });
  }

  store.setApproved(member.id, interaction.user.id);
  const ok = await gate.promote(member, 'approved by ' + interaction.user.tag);
  return interaction.reply({
    content: ok
      ? 'Forum access granted to ' + user.tag + '.'
      : 'Could not grant the role to ' + user.tag + ' - check the bot role position and permissions.',
    flags: MessageFlags.Ephemeral,
  });
}

async function handleRevoke(interaction) {
  const user = interaction.options.getUser('member', true);
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: 'That user is not in this server.', flags: MessageFlags.Ephemeral });

  const ok = await gate.demote(member, 'revoked by ' + interaction.user.tag);
  return interaction.reply({
    content: ok ? 'Forum access revoked for ' + user.tag + '.' : 'Could not change roles for ' + user.tag + '.',
    flags: MessageFlags.Ephemeral,
  });
}

async function handleSetup(interaction) {
  const preview = interaction.options.getBoolean('preview') || false;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const lines = await gate.lockForums(interaction.guild, { dryRun: preview });
  const health = await gate.healthCheck(interaction.guild);
  const body = lines.join('\n') || 'No forum channels configured (set FORUM_CHANNEL_IDS in .env).';
  const suffix = health.length ? '\n\n**Also fix:**\n- ' + health.join('\n- ') : '';
  return interaction.editReply({ content: (preview ? '**Preview only, nothing changed.**\n' : '') + body + suffix });
}

async function handleConfig(interaction) {
  const fmtRole = (id) => (id ? '<@&' + id + '>' : 'not set');
  const embed = new EmbedBuilder()
    .setTitle('Forum gate configuration')
    .setColor(0x5865f2)
    .addFields(
      { name: 'Waiting period', value: gate.humanDuration(config.waitMs), inline: true },
      { name: 'Messages required', value: String(config.minMessages || 0), inline: true },
      { name: 'Sweep interval', value: config.sweepIntervalMinutes + 'm', inline: true },
      { name: 'Trusted role', value: fmtRole(config.trustedRoleId), inline: true },
      { name: 'Restricted role', value: fmtRole(config.restrictedRoleId), inline: true },
      { name: 'Staff roles', value: config.staffRoleIds.map((id) => '<@&' + id + '>').join(' ') || 'none', inline: true },
      {
        name: 'Gated forums',
        value: config.forumChannelIds.map((id) => '<#' + id + '>').join('\n') || 'none',
      },
      { name: 'Delete posts from gated members', value: config.enforceDelete ? 'yes' : 'no', inline: true },
    );
  return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

async function handleSweep(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const r = await gate.sweep(interaction.guild);
  return interaction.editReply(
    'Checked ' + r.checked + ' members - unlocked ' + r.promoted + ', newly gated ' + r.restricted + '.',
  );
}

async function handlePending(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const members = await gate.fetchAllMembers(interaction.guild);
  const waiting = [];
  for (const member of members.values()) {
    if (member.user.bot) continue;
    const state = gate.evaluate(member);
    if (state.trusted || state.eligible) continue;
    waiting.push({ member, state });
  }
  waiting.sort((a, b) => a.state.msLeft - b.state.msLeft);

  if (!waiting.length) return interaction.editReply('Nobody is waiting on the gate right now.');

  const shown = waiting.slice(0, 25).map((w) => '- ' + w.member.user.tag + ' - ' + gate.reasonText(w.state));
  const extra = waiting.length > 25 ? '\n...and ' + (waiting.length - 25) + ' more.' : '';
  return interaction.editReply('**' + waiting.length + ' member(s) still gated:**\n' + shown.join('\n') + extra);
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'guard') return;
  const sub = interaction.options.getSubcommand();
  try {
    if (sub === 'status') return await handleStatus(interaction);
    if (sub === 'approve') return await handleApprove(interaction);
    if (sub === 'revoke') return await handleRevoke(interaction);
    if (sub === 'setup') return await handleSetup(interaction);
    if (sub === 'config') return await handleConfig(interaction);
    if (sub === 'sweep') return await handleSweep(interaction);
    if (sub === 'pending') return await handlePending(interaction);
  } catch (err) {
    console.error('[bot] command error:', err);
    const payload = { content: 'Something went wrong: ' + err.message, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

client.on(Events.GuildMemberAdd, async (member) => {
  if (member.guild.id !== config.guildId || member.user.bot) return;
  store.clearMember(member.id); // a rejoin restarts the clock
  await gate.applyRestricted(member);
  await gate.log(
    member.guild,
    'New member <@' + member.id + '> (' + member.user.tag + ') gated for ' + gate.humanDuration(config.waitMs) + '.',
  );
});

client.on(Events.GuildMemberRemove, (member) => {
  if (member.guild.id !== config.guildId) return;
  store.clearMember(member.id);
});

// Count messages toward MIN_MESSAGES (posts inside the gated forums do not count).
client.on(Events.MessageCreate, (message) => {
  if (config.minMessages <= 0) return;
  if (!message.guild || message.guild.id !== config.guildId) return;
  if (message.author.bot || !message.member) return;
  if (gate.hasTrusted(message.member)) return;
  if (gate.inGatedForum(message.channel)) return;
  store.bumpMessages(message.author.id);
});

// Safety net: if permissions are wrong, still stop a gated member's forum post.
client.on(Events.ThreadCreate, async (thread, newlyCreated) => {
  if (!config.enforceDelete || !newlyCreated) return;
  if (!thread.guild || thread.guild.id !== config.guildId) return;
  if (!gate.inGatedForum(thread)) return;

  const ownerId = thread.ownerId;
  if (!ownerId) return;
  const member = await thread.guild.members.fetch(ownerId).catch(() => null);
  if (!member || member.user.bot) return;
  const state = gate.evaluate(member);
  if (state.trusted || state.eligible || gate.isStaff(member)) return;

  await member
    .send(
      'Your post in **' + thread.guild.name + '** was removed because new members cannot post there yet. ' +
        'You can post once you have been in the server for ' + gate.humanDuration(config.waitMs) +
        ' (' + gate.reasonText(state) + ').',
    )
    .catch(() => {});
  await thread.delete('forum-gate: member has not met the waiting period').catch((err) => {
    console.warn('[bot] could not delete gated thread:', err.message);
  });
  await gate.log(
    thread.guild,
    'Removed a forum post by <@' + member.id + '> (' + member.user.tag + ') - ' + gate.reasonText(state) + '.',
  );
});

/* ------------------------------------------------------------------ */
/* Startup                                                             */
/* ------------------------------------------------------------------ */

client.once(Events.ClientReady, async (c) => {
  console.log('[bot] logged in as ' + c.user.tag);

  try {
    await registerCommands();
  } catch (err) {
    console.error('[bot] could not register slash commands:', err.message);
  }

  const guild = await client.guilds.fetch(config.guildId).catch(() => null);
  if (!guild) {
    console.error('[bot] not in guild ' + config.guildId + ' - invite the bot to that server first.');
    return;
  }

  const health = await gate.healthCheck(guild);
  if (health.length) console.warn('[bot] setup warnings:\n  - ' + health.join('\n  - '));

  const run = async () => {
    const r = await gate.sweep(guild);
    if (r.promoted || r.restricted) {
      console.log('[bot] sweep: checked ' + r.checked + ', unlocked ' + r.promoted + ', gated ' + r.restricted);
    }
  };
  await run();
  setInterval(run, config.sweepIntervalMinutes * 60 * 1000);
  console.log('[bot] gate active - ' + gate.humanDuration(config.waitMs) + ' wait, checking every ' +
    config.sweepIntervalMinutes + 'm');
});

process.on('SIGINT', () => {
  store.flush();
  process.exit(0);
});
process.on('SIGTERM', () => {
  store.flush();
  process.exit(0);
});

client.login(config.token).catch((err) => {
  if (err.code === 'TokenInvalid') {
    console.error('Login failed: DISCORD_TOKEN is not valid. Reset the token in the Developer Portal and paste the new one into .env.');
  } else if (err.message && err.message.includes('disallowed intents')) {
    console.error('Login failed: enable the SERVER MEMBERS INTENT (and MESSAGE CONTENT is NOT needed) under Developer Portal > Bot > Privileged Gateway Intents.');
  } else {
    console.error('Login failed:', err.message);
  }
  // Let the websocket shut itself down; forcing process.exit() here trips a libuv
  // assertion on Windows and buries the message above.
  process.exitCode = 1;
  Promise.resolve(client.destroy()).catch(() => {});
});
