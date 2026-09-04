'use strict';
// End-to-end check of the whole setup. Answers "what did I miss?" without
// guessing: config, role hierarchy, channel access, and whether the forum is
// actually locked.
//
//   npm run doctor
//
require('dotenv').config();
const { Client, GatewayIntentBits, Events, ChannelType, PermissionFlagsBits } = require('discord.js');
const { config, validate } = require('./config');

let failures = 0;
let warnings = 0;

const ok = (msg) => console.log('  [ ok ] ' + msg);
const bad = (msg, fix) => {
  failures++;
  console.log('  [FAIL] ' + msg);
  if (fix) console.log('         -> ' + fix);
};
const warn = (msg, fix) => {
  warnings++;
  console.log('  [warn] ' + msg);
  if (fix) console.log('         -> ' + fix);
};

const problems = validate();
if (problems.length) {
  console.log('\nCONFIG (.env)');
  for (const p of problems) bad(p);
  console.log('\nFix .env before anything else can be checked.\n');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

client.once(Events.ClientReady, async (c) => {
  console.log('\nForum gate check - logged in as ' + c.user.tag);

  const guild = await client.guilds.fetch(config.guildId).catch(() => null);
  console.log('\nSERVER');
  if (!guild) {
    bad('Bot is not in the server with GUILD_ID ' + config.guildId,
      'Invite it there (npm run invite), or fix GUILD_ID in .env.');
    return finish();
  }
  const full = await guild.fetch();
  ok('In "' + full.name + '" (' + full.id + ')');

  const me = await full.members.fetchMe();

  console.log('\nBOT PERMISSIONS');
  if (me.permissions.has(PermissionFlagsBits.ManageRoles)) ok('Has Manage Roles');
  else bad('Missing the Manage Roles permission', 'Re-invite with npm run invite, or grant it on the bot role.');

  console.log('\nROLES');
  const roleChecks = [
    ['TRUSTED_ROLE_ID', config.trustedRoleId, true],
    ['RESTRICTED_ROLE_ID', config.restrictedRoleId, false],
  ];
  for (const [key, id, required] of roleChecks) {
    if (!id) continue;
    const role = await full.roles.fetch(id).catch(() => null);
    if (!role) {
      bad(key + ' ' + id + ' does not exist in this server',
        'Copy the role ID from THIS server (npm run ids prints them).');
      continue;
    }
    if (me.roles.highest.comparePositionTo(role) <= 0) {
      bad(key + ' "' + role.name + '" sits above the bot\'s own role',
        'Server Settings > Roles: drag the bot\'s role ABOVE "' + role.name + '".');
    } else {
      ok(key + ' "' + role.name + '" exists and the bot can assign it');
    }
    if (!required) continue;
  }
  for (const id of config.staffRoleIds) {
    const role = await full.roles.fetch(id).catch(() => null);
    if (role) ok('Staff role "' + role.name + '"');
    else warn('STAFF_ROLE_IDS contains ' + id + ', which is not a role here', 'Remove or correct it in .env.');
  }

  console.log('\nFORUM CHANNELS');
  if (!config.forumChannelIds.length) bad('FORUM_CHANNEL_IDS is empty', 'Nothing is being gated.');

  for (const id of config.forumChannelIds) {
    const channel = await full.channels.fetch(id).catch(() => null);
    if (!channel) {
      bad('Channel ' + id + ' not found in this server',
        'Copy the forum channel ID from THIS server (npm run ids).');
      continue;
    }
    const isForum = channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia;
    if (!isForum) warn('"' + channel.name + '" is not a forum channel (type ' + channel.type + ')');

    if (!channel.permissionsFor(me).has(PermissionFlagsBits.ManageRoles)) {
      bad('Bot lacks Manage Permissions in "' + channel.name + '"',
        'Give the bot role Manage Permissions on that channel or category.');
      continue;
    }

    // The real question: has /guard setup actually been run here?
    const everyoneCanPost = channel.permissionsFor(full.roles.everyone).has(PermissionFlagsBits.SendMessages);
    const trustedRole = await full.roles.fetch(config.trustedRoleId).catch(() => null);
    const trustedCanPost = trustedRole
      ? channel.permissionsFor(trustedRole).has(PermissionFlagsBits.SendMessages)
      : false;

    if (everyoneCanPost) {
      bad('"' + channel.name + '" is NOT locked - anyone can post there',
        'Run /guard setup in Discord.');
    } else if (!trustedCanPost) {
      bad('"' + channel.name + '" is locked, but the trusted role cannot post either',
        'Run /guard setup to rewrite the overwrites.');
    } else {
      ok('"' + channel.name + '" is gated correctly (@everyone denied, trusted role allowed)');
    }
  }

  if (config.logChannelId) {
    console.log('\nLOG CHANNEL');
    const ch = await full.channels.fetch(config.logChannelId).catch(() => null);
    if (ch) ok('Logging to #' + ch.name);
    else warn('LOG_CHANNEL_ID ' + config.logChannelId + ' not found here', 'Clear it or fix it in .env.');
  }

  console.log('\nGATE');
  ok('Waiting period: ' + Math.round(config.waitMinutes) + ' minutes');
  if (config.minMessages > 0) ok('Also requires ' + config.minMessages + ' message(s)');

  finish();
});

function finish() {
  console.log('\n' + '-'.repeat(58));
  if (failures) console.log(failures + ' problem(s) to fix' + (warnings ? ', ' + warnings + ' warning(s)' : ''));
  else if (warnings) console.log('No blocking problems, ' + warnings + ' warning(s).');
  else console.log('Everything checks out - the gate is live.');
  console.log('-'.repeat(58) + '\n');
  process.exitCode = failures ? 1 : 0;
  Promise.resolve(client.destroy()).catch(() => {});
}

client.login(config.token).catch((err) => {
  console.error('Login failed: ' + err.message);
  process.exitCode = 1;
  Promise.resolve(client.destroy()).catch(() => {});
});
