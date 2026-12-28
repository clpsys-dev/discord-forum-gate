'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { GatewayRateLimitError } = require('@discordjs/util');
const gate = require('../src/gate');

const member = {
  id: '1',
  user: { bot: false, tag: 'new#1' },
  joinedTimestamp: Date.now(),
  roles: { cache: new Map() },
};

/** Guild that, like Discord, refuses a full member request made too soon after the last one. */
function fakeGuild(blockedForMs) {
  let blockedUntil = Date.now() + blockedForMs;
  return {
    members: {
      async fetch() {
        const wait = blockedUntil - Date.now();
        if (wait > 0) {
          throw new GatewayRateLimitError({ opcode: 8, retry_after: wait / 1000, meta: {} }, {});
        }
        blockedUntil = Date.now() + 30000;
        return new Map([[member.id, member]]);
      },
    },
  };
}

test('sweep waits out a rate limit instead of reporting 0 members', async () => {
  const result = await gate.sweep(fakeGuild(50));
  assert.strictEqual(result.checked, 1);
});

test('requests made at the same time all succeed', async () => {
  const guild = fakeGuild(50);
  const [swept, members] = await Promise.all([gate.sweep(guild), gate.fetchAllMembers(guild)]);
  assert.strictEqual(swept.checked, 1);
  assert.strictEqual(members.size, 1);
});

test('other fetch errors are passed on without a retry', async () => {
  let calls = 0;
  const guild = { members: { fetch: async () => { calls++; throw new Error('boom'); } } };
  await assert.rejects(gate.fetchAllMembers(guild), /boom/);
  assert.strictEqual(calls, 1);
});
