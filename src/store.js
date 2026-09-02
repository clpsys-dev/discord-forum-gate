'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'state.json');

let state = { messageCounts: {}, approvals: {} };
let dirty = false;
let timer = null;

function load() {
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    state = {
      messageCounts: parsed.messageCounts && typeof parsed.messageCounts === 'object' ? parsed.messageCounts : {},
      approvals: parsed.approvals && typeof parsed.approvals === 'object' ? parsed.approvals : {},
    };
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[store] could not read state, starting fresh:', err.message);
  }
  return state;
}

function flush() {
  if (!dirty) return;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(state));
    fs.renameSync(FILE + '.tmp', FILE);
    dirty = false;
  } catch (err) {
    console.error('[store] write failed:', err.message);
  }
}

function markDirty() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flush();
  }, 5000);
  if (timer.unref) timer.unref();
}

function getMessages(userId) {
  return state.messageCounts[userId] || 0;
}

function bumpMessages(userId) {
  state.messageCounts[userId] = (state.messageCounts[userId] || 0) + 1;
  markDirty();
  return state.messageCounts[userId];
}

function clearMember(userId) {
  delete state.messageCounts[userId];
  delete state.approvals[userId];
  markDirty();
}

/** Manual staff approval bypasses the time + message requirements. */
function isApproved(userId) {
  return Boolean(state.approvals[userId]);
}

function setApproved(userId, byId) {
  state.approvals[userId] = { by: byId, at: Date.now() };
  markDirty();
}

function clearApproved(userId) {
  delete state.approvals[userId];
  markDirty();
}

module.exports = {
  load,
  flush,
  getMessages,
  bumpMessages,
  clearMember,
  isApproved,
  setApproved,
  clearApproved,
};
