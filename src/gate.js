'use strict';
const { PermissionFlagsBits, ChannelType } = require('discord.js');
const { config } = require('./config');
const store = require('./store');

/** Human-readable duration, e.g. "2d 3h 10m". */
function humanDuration(ms) {
  if (ms <= 0) return '0m';
  const mins = Math.floor(ms / 60000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const parts = [];
  if (d) parts.push(d + 'd');
  if (h) parts.push(h + 'h');
  if (m || (!d && !h)) parts.push(m + 'm');
  return parts.join(' ');
}

function hasTrusted(member) {
  return member.roles.cache.has(config.trustedRoleId);
}

function isStaff(member) {
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return config.staffRoleIds.some((id) => member.roles.cache.has(id));
}

/**
 * Work out where a member stands against the gate.
 * Returns { trusted, eligible, msLeft, messages, messagesNeeded, approved, joinedAt }
 */
function evaluate(member) {
  const trusted = hasTrusted(member);
  const approved = store.isApproved(member.id);
  const joinedAt = member.joinedTimestamp || Date.now();
  const elapsed = Date.now() - joinedAt;
  const msLeft = Math.max(0, config.waitMs - elapsed);
  const messages = store.getMessages(member.id);
  const messagesNeeded = Math.max(0, config.minMessages - messages);
  const eligible = approved || (msLeft === 0 && messagesNeeded === 0);
  return { trusted, eligible, msLeft, messages, messagesNeeded, approved, joinedAt };
}

function reasonText(state) {
  if (state.approved) return 'manually approved by staff';
  const parts = [];
  if (state.msLeft > 0) parts.push(humanDuration(state.msLeft) + ' left on the timer');
  if (state.messagesNeeded > 0) parts.push(state.messagesNeeded + ' more message(s) needed');
  return parts.length ? parts.join(' and ') : 'all requirements met';
}

async function log(guild, message) {
  console.log('[gate] ' + message);
  if (!config.logChannelId) return;
  try {
    const ch = await guild.channels.fetch(config.logChannelId);
    if (ch && ch.isTextBased()) await ch.send({ content: message, allowedMentions: { parse: [] } });
  } catch (err) {
    console.warn('[gate] could not write to log channel:', err.message);
  }
}

/** Give a member the trusted role (and drop the restricted role). */
async function promote(member, why) {
  if (hasTrusted(member)) return false;
  try {
    await member.roles.add(config.trustedRoleId, 'forum-gate: ' + why);
    if (config.restrictedRoleId && member.roles.cache.has(config.restrictedRoleId)) {
      await member.roles.remove(config.restrictedRoleId, 'forum-gate: ' + why);
    }
    await log(member.guild, 'Unlocked forum access for <@' + member.id + '> (' + member.user.tag + ') - ' + why + '.');
    return true;
  } catch (err) {
    await log(member.guild, 'Failed to promote <@' + member.id + '>: ' + err.message);
    return false;
  }
}

/** Put a member back under the gate. */
async function demote(member, why) {
  try {
    if (hasTrusted(member)) await member.roles.remove(config.trustedRoleId, 'forum-gate: ' + why);
    if (config.restrictedRoleId && !member.roles.cache.has(config.restrictedRoleId)) {
      await member.roles.add(config.restrictedRoleId, 'forum-gate: ' + why);
    }
    store.clearApproved(member.id);
    await log(member.guild, 'Re-gated <@' + member.id + '> (' + member.user.tag + ') - ' + why + '.');
    return true;
  } catch (err) {
    await log(member.guild, 'Failed to re-gate <@' + member.id + '>: ' + err.message);
    return false;
  }
}

/** Apply the restricted role on join, if one is configured. */
async function applyRestricted(member) {
  if (!config.restrictedRoleId) return;
  if (member.roles.cache.has(config.restrictedRoleId)) return;
  try {
    await member.roles.add(config.restrictedRoleId, 'forum-gate: new member');
  } catch (err) {
    console.warn('[gate] could not add restricted role to ' + member.user.tag + ': ' + err.message);
  }
}

let pendingFetch = null;

/**
 * Fetch every member. Discord rate-limits this request, so callers that overlap share
 * one request, and a refused request is retried once after the wait Discord asks for.
 */
function fetchAllMembers(guild) {
  if (!pendingFetch) {
    pendingFetch = guild.members.fetch()
      .catch(async (err) => {
        if (err.name !== 'GatewayRateLimitError') throw err;
        await new Promise((r) => setTimeout(r, err.data.retry_after * 1000 + 250));
        return guild.members.fetch();
      })
      .finally(() => { pendingFetch = null; });
  }
  return pendingFetch;
}

/**
 * Re-check every member. Runs on a timer and at startup, so restarts, downtime,
 * and members who joined before the bot existed are all handled.
 */
async function sweep(guild) {
  const result = { checked: 0, promoted: 0, restricted: 0 };
  let members;
  try {
    members = await fetchAllMembers(guild);
  } catch (err) {
    console.error('[gate] member fetch failed (is the SERVER MEMBERS INTENT enabled?):', err.message);
    return result;
  }

  let acted = 0;
  for (const member of members.values()) {
    if (member.user.bot) continue;
    result.checked++;
    const state = evaluate(member);
    if (state.trusted) continue;
    if (state.eligible) {
      const ok = await promote(member, state.approved ? 'staff approval' : 'waiting period complete');
      if (ok) result.promoted++;
      acted++;
    } else if (config.restrictedRoleId && !member.roles.cache.has(config.restrictedRoleId)) {
      await applyRestricted(member);
      result.restricted++;
      acted++;
    }
    // Be gentle with the rate limiter on large servers.
    if (acted > 0 && acted % 5 === 0) await new Promise((r) => setTimeout(r, 250));
  }
  return result;
}

function isGatedForum(channel) {
  if (!channel) return false;
  return config.forumChannelIds.includes(channel.id);
}

/** True when the message or thread lives inside one of the gated forums. */
function inGatedForum(channel) {
  if (!channel) return false;
  if (isGatedForum(channel)) return true;
  if (channel.parentId && config.forumChannelIds.includes(channel.parentId)) return true;
  return false;
}

/**
 * Write the permission overwrites that actually do the gating:
 * @everyone (and the restricted role) lose posting rights in the forum;
 * the trusted role and staff roles keep them.
 */
async function lockForums(guild, options) {
  const dryRun = Boolean(options && options.dryRun);
  const lines = [];
  const me = guild.members.me;

  for (const id of config.forumChannelIds) {
    let channel = null;
    try {
      channel = await guild.channels.fetch(id);
    } catch (err) {
      channel = null;
    }
    if (!channel) {
      lines.push('FAIL `' + id + '` - channel not found (wrong ID, or the bot cannot see it).');
      continue;
    }
    const isForum = channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia;
    if (!isForum) {
      lines.push('WARN **' + channel.name + '** - not a forum channel (type ' + channel.type + '); gating it anyway.');
    }
    if (me && !channel.permissionsFor(me).has(PermissionFlagsBits.ManageRoles)) {
      lines.push('FAIL **' + channel.name + '** - bot lacks Manage Permissions in this channel.');
      continue;
    }
    if (dryRun) {
      lines.push('DRY **' + channel.name + '** - would deny posting for @everyone' +
        (config.restrictedRoleId ? ' and the restricted role' : '') +
        ', allow for the trusted role' + (config.staffRoleIds.length ? ' and staff roles' : '') + '.');
      continue;
    }

    try {
      const deny = { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false };
      const allow = { SendMessages: true, SendMessagesInThreads: true };

      await channel.permissionOverwrites.edit(guild.roles.everyone, deny, { reason: 'forum-gate setup' });
      if (config.restrictedRoleId) {
        await channel.permissionOverwrites.edit(config.restrictedRoleId, deny, { reason: 'forum-gate setup' });
      }
      await channel.permissionOverwrites.edit(config.trustedRoleId, allow, { reason: 'forum-gate setup' });
      for (const staffId of config.staffRoleIds) {
        await channel.permissionOverwrites.edit(staffId, allow, { reason: 'forum-gate setup' });
      }
      lines.push('OK **' + channel.name + '** locked - only the trusted role' +
        (config.staffRoleIds.length ? ' and staff roles' : '') + ' can post.');
    } catch (err) {
      lines.push('FAIL **' + channel.name + '** - ' + err.message);
    }
  }
  return lines;
}

/** Startup sanity checks, so misconfiguration shows up as a clear message rather than silence. */
async function healthCheck(guild) {
  const problems = [];
  const me = guild.members.me;

  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    problems.push('Bot is missing the Manage Roles permission.');
  }

  const roleIds = [config.trustedRoleId, config.restrictedRoleId].filter(Boolean);
  for (const id of roleIds) {
    const role = guild.roles.cache.get(id) || (await guild.roles.fetch(id).catch(() => null));
    if (!role) {
      problems.push('Role ' + id + ' does not exist in this server.');
      continue;
    }
    if (me.roles.highest.comparePositionTo(role) <= 0) {
      problems.push('The bot\'s highest role is not above "' + role.name +
        '", so it cannot assign that role. Move the bot\'s role up in Server Settings > Roles.');
    }
  }
  return problems;
}

module.exports = {
  humanDuration,
  hasTrusted,
  isStaff,
  evaluate,
  reasonText,
  log,
  promote,
  demote,
  applyRestricted,
  fetchAllMembers,
  sweep,
  isGatedForum,
  inGatedForum,
  lockForums,
  healthCheck,
};
