const fetch = require('node-fetch');
const { isCampaignMessage } = require('./commentCampaigns');

const GRAPH_API_BASE = 'https://graph.instagram.com/v21.0';

// Invisible character added to the end of every message the bot sends. After a
// restart the bot has no memory, so this is how it recognises its own earlier
// messages in the conversation history (instead of mistaking them for the team).
const BOT_MARK = '\u2063';

async function sendInstagramMessage(recipientId, text) {
  const accessToken = process.env.IG_PAGE_ACCESS_TOKEN;
  const url = `${GRAPH_API_BASE}/me/messages?access_token=${accessToken}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { text: text + BOT_MARK },
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Instagram send failed: ${response.status} ${errorBody}`);
  }

  return response.json();
}

async function sendPrivateReply(commentId, text) {
  const accessToken = process.env.IG_PAGE_ACCESS_TOKEN;
  const url = `${GRAPH_API_BASE}/me/messages?access_token=${accessToken}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { comment_id: commentId },
      message: { text },
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Instagram private reply failed: ${response.status} ${errorBody}`);
  }

  return response.json();
}

// A public reply under a comment (not a private message).
async function replyToComment(commentId, text) {
  const body = new URLSearchParams({ message: text, access_token: process.env.IG_PAGE_ACCESS_TOKEN });
  const response = await fetch(`${GRAPH_API_BASE}/${commentId}/replies`, { method: 'POST', body });
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Instagram comment reply failed: ${response.status} ${errorBody}`);
  }
  return response.json();
}

async function getUserProfileName(igsid) {
  const accessToken = process.env.IG_PAGE_ACCESS_TOKEN;
  const url = `${GRAPH_API_BASE}/${igsid}?fields=name,username&access_token=${accessToken}`;

  const response = await fetch(url);
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Instagram profile lookup failed: ${response.status} ${errorBody}`);
  }

  const data = await response.json();
  return data.name || data.username || null;
}

async function graphGet(pathAndQuery) {
  const accessToken = process.env.IG_PAGE_ACCESS_TOKEN;
  const separator = pathAndQuery.includes('?') ? '&' : '?';
  const response = await fetch(`${GRAPH_API_BASE}/${pathAndQuery}${separator}access_token=${accessToken}`);
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Instagram GET ${pathAndQuery.split('?')[0]} failed: ${response.status} ${errorBody}`);
  }
  return response.json();
}

// When the business side (a team member or an earlier bot reply) last wrote in the
// conversation with this sender, as a timestamp in ms, or null if it never did.
async function latestBusinessMessageTime(igsid) {
  const conversations = await graphGet(
    `me/conversations?platform=instagram&user_id=${igsid}&fields=messages.limit(10){from,created_time,message}`
  );
  const conversation = conversations.data && conversations.data[0];
  const messages = (conversation && conversation.messages && conversation.messages.data) || [];

  // The API returns the newest messages first.
  for (const message of messages) {
    if (message.from && message.from.id !== igsid) {
      if (message.message && message.message.endsWith(BOT_MARK)) continue; // the bot's own message
      if (isCampaignMessage(message.message)) continue; // sent by the campaign automation, not the team
      const at = new Date(message.created_time).getTime();
      return Number.isNaN(at) ? Date.now() : at;
    }
  }
  return null;
}

// Recent conversations with their latest messages (newest first), for the follow-up poller.
async function recentConversations(limit = 25) {
  const data = await graphGet(
    `me/conversations?platform=instagram&limit=${limit}&fields=participants,messages.limit(6){from,message,created_time}`
  );
  return data.data || [];
}

// The last messages of one conversation as chat history (oldest first). The bot's
// own messages and the team's become "assistant" turns; the customer's "user" turns.
async function recentHistory(igsid) {
  const conversations = await graphGet(
    `me/conversations?platform=instagram&user_id=${igsid}&fields=messages.limit(10){from,message,created_time}`
  );
  const conversation = conversations.data && conversations.data[0];
  const messages = ((conversation && conversation.messages && conversation.messages.data) || []).slice().reverse();
  return messages
    .filter((m) => m.message && m.message.trim())
    .map((m) => ({
      role: m.from && m.from.id === igsid ? 'user' : 'assistant',
      text: m.message.split(BOT_MARK).join('').trim(),
    }));
}

module.exports = {
  recentConversations,
  recentHistory,
  sendInstagramMessage,
  sendPrivateReply,
  replyToComment,
  getUserProfileName,
  latestBusinessMessageTime,
  BOT_MARK,
};
