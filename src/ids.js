'use strict';
// Prints the numeric IDs of every server, role, and channel the bot can see,
// in the exact form the .env keys expect. Needs only DISCORD_TOKEN to be set.
//
//   npm run ids
//
require('dotenv').config();
const { Client, GatewayIntentBits, Events, ChannelType } = require('discord.js');

const token = (process.env.DISCORD_TOKEN || '').trim();
if (!token) {
  console.error('DISCORD_TOKEN is missing from .env - fill that in first.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  console.log('\nLogged in as ' + c.user.tag);

  const guilds = await client.guilds.fetch();
  if (!guilds.size) {
    console.log('\nThis bot is not in any server yet. Invite it first: npm run invite');
  }

  for (const [, partial] of guilds) {
    const guild = await partial.fetch();
    console.log('\n' + '='.repeat(60));
    console.log('SERVER: ' + guild.name);
    console.log('='.repeat(60));
    console.log('GUILD_ID=' + guild.id);

    const roles = await guild.roles.fetch();
    const usable = [...roles.values()]
      .filter((r) => r.id !== guild.id && !r.managed) // skip @everyone and bot-managed roles
      .sort((a, b) => b.position - a.position);
    console.log('\nROLES  (TRUSTED_ROLE_ID / RESTRICTED_ROLE_ID / STAFF_ROLE_IDS)');
    if (!usable.length) console.log('  (none)');
    for (const r of usable) console.log('  ' + r.id + '   ' + r.name);

    const channels = await guild.channels.fetch();
    const forums = [...channels.values()].filter(
      (ch) => ch && (ch.type === ChannelType.GuildForum || ch.type === ChannelType.GuildMedia),
    );
    console.log('\nFORUM CHANNELS  (FORUM_CHANNEL_IDS)');
    if (!forums.length) console.log('  (none found - is the bot able to see the forum?)');
    for (const ch of forums) console.log('  ' + ch.id + '   ' + ch.name);

    const texts = [...channels.values()].filter((ch) => ch && ch.type === ChannelType.GuildText);
    console.log('\nTEXT CHANNELS  (LOG_CHANNEL_ID, optional)');
    for (const ch of texts) console.log('  ' + ch.id + '   ' + ch.name);
  }

  console.log('\nPaste the numbers above into .env. Names will not work - only the numeric IDs.\n');
  await client.destroy();
});

client.login(token).catch((err) => {
  console.error('Login failed: ' + err.message);
  process.exitCode = 1;
  Promise.resolve(client.destroy()).catch(() => {});
});
