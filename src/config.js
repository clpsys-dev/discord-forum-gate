'use strict';
require('dotenv').config();

function idList(raw) {
  return String(raw || '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d{15,25}$/.test(s));
}

function num(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function bool(raw, fallback = false) {
  if (raw === undefined || raw === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(raw).trim());
}

const config = {
  token: (process.env.DISCORD_TOKEN || '').trim(),
  clientId: (process.env.CLIENT_ID || '').trim(),
  guildId: (process.env.GUILD_ID || '').trim(),

  trustedRoleId: (process.env.TRUSTED_ROLE_ID || '').trim(),
  restrictedRoleId: (process.env.RESTRICTED_ROLE_ID || '').trim(),
  staffRoleIds: idList(process.env.STAFF_ROLE_IDS),

  forumChannelIds: idList(process.env.FORUM_CHANNEL_IDS),
  logChannelId: (process.env.LOG_CHANNEL_ID || '').trim(),

  waitMinutes: num(process.env.WAIT_MINUTES, 1440),
  minMessages: Math.floor(num(process.env.MIN_MESSAGES, 0)),
  enforceDelete: bool(process.env.ENFORCE_DELETE, false),
  sweepIntervalMinutes: Math.max(1, num(process.env.SWEEP_INTERVAL_MINUTES, 5)),
};

config.waitMs = config.waitMinutes * 60 * 1000;

function validate() {
  const problems = [];
  if (!config.token) problems.push('DISCORD_TOKEN is missing.');
  if (!/^\d{15,25}$/.test(config.clientId)) problems.push('CLIENT_ID is missing or not a valid ID.');
  if (!/^\d{15,25}$/.test(config.guildId)) problems.push('GUILD_ID is missing or not a valid ID.');
  if (!/^\d{15,25}$/.test(config.trustedRoleId)) problems.push('TRUSTED_ROLE_ID is missing or not a valid ID.');
  if (config.restrictedRoleId && !/^\d{15,25}$/.test(config.restrictedRoleId)) {
    problems.push('RESTRICTED_ROLE_ID is set but is not a valid ID.');
  }
  if (config.restrictedRoleId && config.restrictedRoleId === config.trustedRoleId) {
    problems.push('RESTRICTED_ROLE_ID and TRUSTED_ROLE_ID must be different roles.');
  }
  if (!config.forumChannelIds.length) {
    problems.push('FORUM_CHANNEL_IDS is empty — nothing would be gated.');
  }
  return problems;
}

module.exports = { config, validate, idList };
