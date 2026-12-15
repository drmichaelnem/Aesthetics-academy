const sessions = new Map(); // senderId -> { sentReplies }
// A conversation counts as "in the team's hands" for this long after the last
// team message (or media/story reply from the sender). After that the bot may
// answer normally again.
const HANDOFF_WINDOW_MS = 48 * 60 * 60 * 1000;

const manualHandoff = new Map(); // senderId -> when the last media/story reply came in
const humanTakeover = new Map(); // senderId -> when a team member last answered by hand
const historyChecked = new Set(); // conversations confirmed to have started with the bot
const pendingBotTexts = new Map(); // recipientId -> texts the bot sent, not yet seen as echoes

function getSession(senderId) {
  return sessions.get(senderId) || null;
}

function getOrCreateSession(senderId) {
  const existing = getSession(senderId);
  if (existing) return existing;
  const fresh = { sentReplies: new Set() };
  sessions.set(senderId, fresh);
  return fresh;
}

function hasSent(senderId, replyId) {
  const session = getSession(senderId);
  return session ? session.sentReplies.has(replyId) : false;
}

function markSent(senderId, replyId) {
  const session = getOrCreateSession(senderId);
  session.sentReplies.add(replyId);
}

function isFirstReply(senderId) {
  return !getSession(senderId);
}

function isKnown(senderId) {
  return (
    sessions.has(senderId) ||
    historyChecked.has(senderId) ||
    manualHandoff.has(senderId) ||
    humanTakeover.has(senderId)
  );
}

function markHistoryChecked(senderId) {
  historyChecked.add(senderId);
}

function markKnown(senderId) {
  getOrCreateSession(senderId);
}

function isRecent(map, senderId) {
  const at = map.get(senderId);
  return at !== undefined && Date.now() - at < HANDOFF_WINDOW_MS;
}

function markManualHandoff(senderId, at = Date.now()) {
  manualHandoff.set(senderId, at);
}

function isManualHandoff(senderId) {
  return isRecent(manualHandoff, senderId) || isRecent(humanTakeover, senderId);
}

function markHumanTakeover(senderId, at = Date.now()) {
  humanTakeover.set(senderId, at);
}

// When a team member last wrote by hand to this sender (ms), or 0.
function lastHumanAt(senderId) {
  return humanTakeover.get(senderId) || 0;
}

function isHumanTakeover(senderId) {
  return isRecent(humanTakeover, senderId);
}

// Instagram echoes back every message sent from the account, both the bot's and a
// human's. Recording the bot's own texts lets us tell the two apart.
function recordBotMessage(recipientId, text) {
  const texts = pendingBotTexts.get(recipientId) || [];
  texts.push(text.trim());
  pendingBotTexts.set(recipientId, texts);
}

function consumeBotMessage(recipientId, text) {
  const texts = pendingBotTexts.get(recipientId);
  if (!texts || !text) return false;
  const index = texts.indexOf(text.trim());
  if (index === -1) return false;
  texts.splice(index, 1);
  if (texts.length === 0) pendingBotTexts.delete(recipientId);
  return true;
}

function setLastTopic(senderId, topic) {
  const session = getOrCreateSession(senderId);
  session.lastTopic = topic;
}

function getLastTopic(senderId) {
  const session = getSession(senderId);
  return session ? session.lastTopic || null : null;
}

function hasSentTreatmentCta(senderId) {
  const session = getSession(senderId);
  return session ? Boolean(session.treatmentCtaSent) : false;
}

function markTreatmentCtaSent(senderId) {
  const session = getOrCreateSession(senderId);
  session.treatmentCtaSent = true;
}

module.exports = {
  HANDOFF_WINDOW_MS,
  hasSent,
  markSent,
  isFirstReply,
  markKnown,
  isKnown,
  markHistoryChecked,
  markManualHandoff,
  isManualHandoff,
  markHumanTakeover,
  isHumanTakeover,
  lastHumanAt,
  recordBotMessage,
  consumeBotMessage,
  setLastTopic,
  getLastTopic,
  hasSentTreatmentCta,
  markTreatmentCtaSent,
};
