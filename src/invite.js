'use strict';
// Prints the invite URL with exactly the permissions this bot needs.
require('dotenv').config();

const clientId = (process.env.CLIENT_ID || '').trim();
if (!/^\d{15,25}$/.test(clientId)) {
  console.error('Set CLIENT_ID in .env first (Developer Portal > General Information > Application ID).');
  process.exit(1);
}

// Manage Roles + Manage Channels + View Channels + Send Messages + Manage Messages + Manage Threads
const permissions = (
  (1n << 28n) | // ManageRoles
  (1n << 4n) | // ManageChannels
  (1n << 10n) | // ViewChannel
  (1n << 11n) | // SendMessages
  (1n << 13n) | // ManageMessages
  (1n << 34n) | // ManageThreads
  (1n << 38n) // SendMessagesInThreads
).toString();

const url =
  'https://discord.com/api/oauth2/authorize?client_id=' +
  clientId +
  '&permissions=' +
  permissions +
  '&scope=bot%20applications.commands';

console.log('\nInvite the bot with this URL:\n\n' + url + '\n');
