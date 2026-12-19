const express = require('express');
const { matchReply, matchCommentReply, detectTreatmentTopic } = require('../lib/replyEngine');
const {
  sendInstagramMessage,
  sendPrivateReply,
  replyToComment,
  getUserProfileName,
  latestBusinessMessageTime,
  recentHistory,
  BOT_MARK,
} = require('../lib/instagramApi');
const { sendLeadAlert } = require('../lib/whatsappApi');
const { extractPhoneNumber } = require('../lib/phoneDetector');
const { findCampaign, isCampaignMessage } = require('../lib/commentCampaigns');
const {
  HANDOFF_WINDOW_MS,
  markManualHandoff,
  isManualHandoff,
  lastHumanAt,
  getLastTopic,
  markHumanTakeover,
  isKnown,
  markHistoryChecked,
  recordBotMessage,
  consumeBotMessage,
} = require('../lib/conversationState');

const { generateReply, isAiAvailable } = require('../lib/aiResponder');

const router = express.Router();

// AI mode: gather the customer's burst of messages, wait a human-like moment,
// then answer once. BOT_MODE=keywords|off (Render env) is the kill switch.
const AI_DEBOUNCE_MS = Number(process.env.AI_DEBOUNCE_MS || 8000);
// First answer in a conversation looks like a person typing: 15-40s after the
// message. Later answers in the same conversation come faster: 5-10s.
const AI_MIN_DELAY_MS = Number(process.env.AI_MIN_DELAY_MS || 15000);
const AI_MAX_DELAY_MS = Number(process.env.AI_MAX_DELAY_MS || 40000);
const AI_FOLLOWUP_MIN_MS = Number(process.env.AI_FOLLOWUP_MIN_MS || 5000);
const AI_FOLLOWUP_MAX_MS = Number(process.env.AI_FOLLOWUP_MAX_MS || 10000);
const AI_FOLLOWUP_DEBOUNCE_MS = 2000;
const burstStart = new Map(); // senderId -> when the customer's latest burst began
const MAX_HISTORY = 20;
const transcripts = new Map(); // senderId -> [{ role, text }]
const aiTimers = new Map(); // senderId -> timeout

function pushTranscript(senderId, role, text) {
  const list = transcripts.get(senderId) || [];
  const last = list[list.length - 1];
  if (last && last.role === role) last.text += `\n${text}`;
  else list.push({ role, text });
  while (list.length > MAX_HISTORY) list.shift();
  while (list.length && list[0].role !== 'user') list.shift();
  transcripts.set(senderId, list);
}

// After a restart the bot remembers nothing, so load the last messages of the
// conversation (e.g. so "yes" is understood as an answer to the bot's question).
async function seedTranscript(senderId) {
  try {
    const history = await recentHistory(senderId);
    while (history.length && history[history.length - 1].role === 'user') history.pop(); // re-added below
    for (const m of history) pushTranscript(senderId, m.role, m.text);
  } catch (err) {
    console.error('Failed to load conversation history:', err.message);
  }
}

const generation = new Map(); // senderId -> counter; only the newest run may send
const assistMode = new Map(); // senderId -> true while a team member is in the conversation

async function scheduleAiReply(senderId, text, assist = false) {
  // Reload the real conversation at the start of every burst, so messages sent
  // outside the bot's memory (the nudge, team messages) are understood.
  if (!aiTimers.has(senderId)) transcripts.delete(senderId);
  if (!transcripts.has(senderId)) await seedTranscript(senderId);
  const answeredBefore = (transcripts.get(senderId) || []).some((m) => m.role === 'assistant');
  pushTranscript(senderId, 'user', text);
  assistMode.set(senderId, assist);
  generation.set(senderId, (generation.get(senderId) || 0) + 1);
  if (!aiTimers.has(senderId)) burstStart.set(senderId, Date.now());
  clearTimeout(aiTimers.get(senderId));
  const wait = answeredBefore ? AI_FOLLOWUP_DEBOUNCE_MS : AI_DEBOUNCE_MS;
  const timer = setTimeout(() => runAiReply(senderId), wait);
  aiTimers.set(senderId, timer);
}

// Tells the secretary (WhatsApp) that a customer needs a human answer. Uses the
// same approved template as the lead alert, so there is no phone number here.
const alertedMessages = new Set();
const TEAM_ALERTS_ENABLED = false;

async function alertTeam(senderId, customerText, topic) {
  // Turned off by the owner (Dec 2026): only leads with a phone number go to WhatsApp.
  if (!TEAM_ALERTS_ENABLED) return;
  const key = `${senderId}:${customerText}`;
  if (alertedMessages.has(key)) return;
  alertedMessages.add(key);
  let name = null;
  try {
    name = await getUserProfileName(senderId);
  } catch (err) {
    console.error('Failed to fetch Instagram profile name:', err.message);
  }
  const quote = String(customerText || '').replace(/\s+/g, ' ').trim().slice(0, 180);
  try {
    await sendLeadAlert('אין מספר - להשיב באינסטגרם', `דרושה נציגה (${topic || 'פנייה'}): "${quote}"`, name);
  } catch (err) {
    console.error('Failed to send team alert:', err.message);
  }
}

function tooSimilar(a, b) {
  const words = (t) => new Set(String(t).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1));
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  let common = 0;
  for (const w of x) if (y.has(w)) common += 1;
  return common / Math.min(x.size, y.size) > 0.7;
}

async function runAiReply(senderId) {
  aiTimers.delete(senderId);
  const myGeneration = generation.get(senderId);
  const history = transcripts.get(senderId) || [];
  if (!history.length || history[history.length - 1].role !== 'user') return;

  const assist = assistMode.get(senderId) === true;
  const result = await generateReply(history, { assist });
  if (assist) {
    // A team member is in this conversation: answer only a question the approved
    // info fully covers, quietly, and never over an answer the team gave meanwhile.
    if (!result || result.action !== 'reply' || !result.message || !result.message.trim()) return;
    const started = burstStart.get(senderId) || Date.now();
    const target = 45000 + Math.random() * 30000;
    const wait = target - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (aiTimers.has(senderId) || generation.get(senderId) !== myGeneration || lastHumanAt(senderId) > started) return;
    try {
      await replyToSender(senderId, result.message);
      pushTranscript(senderId, 'assistant', result.message);
    } catch (err) {
      console.error('Failed to send assisted AI reply:', err.message);
    }
    return;
  }
  if (!result) {
    // AI unavailable: fall back to the keyword engine on the last message.
    const last = history[history.length - 1].text;
    const reply = matchReply(last, senderId);
    if (reply && !isManualHandoff(senderId)) {
      await replyToSender(senderId, reply).catch((e) => console.error('Fallback reply failed:', e.message));
    }
    return;
  }
  if (result.action === 'handoff') console.log(`AI handoff (topic: ${result.topic || '-'})`);
  if (result.notify_team) await alertTeam(senderId, history[history.length - 1].text, result.topic);
  if (!result.message || !result.message.trim()) return; // nothing to say - left for the team

  const isFollowup = history.some((m) => m.role === 'assistant');
  const [min, max] = isFollowup ? [AI_FOLLOWUP_MIN_MS, AI_FOLLOWUP_MAX_MS] : [AI_MIN_DELAY_MS, AI_MAX_DELAY_MS];
  const target = min + Math.random() * (max - min);
  // Counted from when the customer's message arrived, so the model's own
  // thinking time is part of the delay instead of added on top.
  const remaining = target - (Date.now() - (burstStart.get(senderId) || Date.now()));
  if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
  // The team may have stepped in while we waited, or a newer message arrived.
  if (isManualHandoff(senderId) || aiTimers.has(senderId) || generation.get(senderId) !== myGeneration) return;
  const lastAnswer = [...history].reverse().find((m) => m.role === 'assistant');
  if (lastAnswer && tooSimilar(lastAnswer.text, result.message)) {
    console.log('AI reply skipped: nearly identical to the previous answer');
    return;
  }
  try {
    await replyToSender(senderId, result.message);
    pushTranscript(senderId, 'assistant', result.message);
    // The Dr. Diana benefit goes out as its own message right after the price.
    const followup = (result.followup_message || '').trim();
    if (followup) {
      await new Promise((r) => setTimeout(r, 2000 + Math.random() * 2000));
      if (!isManualHandoff(senderId) && !aiTimers.has(senderId) && generation.get(senderId) === myGeneration) {
        await replyToSender(senderId, followup);
        pushTranscript(senderId, 'assistant', followup);
      }
    }
  } catch (err) {
    console.error('Failed to send AI reply:', err.message);
  }
}

// Auto-replies to post/reel comments are paused until re-enabled.
const COMMENT_AUTO_REPLIES_ENABLED = false;

router.get('/', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  console.log('IG webhook verification attempt:', {
    mode,
    match: token === process.env.IG_VERIFY_TOKEN,
  });

  if (mode === 'subscribe' && token === process.env.IG_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

async function replyToSender(senderId, text) {
  recordBotMessage(senderId, text);
  await sendInstagramMessage(senderId, text);
}

// A sender the bot doesn't know yet (e.g. after a server restart) may be talking
// to the team right now, so check the conversation history once before replying.
// Only a team message from the last 48 hours counts: an older conversation is over
// and the bot may answer normally.
async function checkOngoingConversation(senderId) {
  if (isKnown(senderId)) return;
  try {
    const lastBusinessAt = await latestBusinessMessageTime(senderId);
    if (lastBusinessAt && Date.now() - lastBusinessAt < HANDOFF_WINDOW_MS) {
      markHumanTakeover(senderId, lastBusinessAt);
      return;
    }
  } catch (err) {
    console.error('Failed to read Instagram conversation history:', err.message);
  }
  markHistoryChecked(senderId);
}

async function handleMessagingEvent(event) {
  if (!event.message) return;

  if (event.message.is_echo) {
    // An echo the bot didn't send means someone from the team is answering by
    // hand - stay out of that conversation from here on.
    const echoText = (event.message.text || '').split(BOT_MARK).join('');
    if (isCampaignMessage(echoText)) return;
    const customerId = event.recipient.id;
    if (!consumeBotMessage(customerId, echoText)) {
      markHumanTakeover(customerId);
    }
    return;
  }

  const senderId = event.sender.id;
  const text = event.message.text;

  await checkOngoingConversation(senderId);

  // A phone number is a lead: the alert and the "received" confirmation always go
  // out - even after the conversation was handed off to a human (a team member
  // answering by hand, or the sender sent a photo first).
  const phoneNumber = extractPhoneNumber(text);
  if (phoneNumber) {
    const topic = detectTreatmentTopic(text) || getLastTopic(senderId) || 'פנייה כללית';

    let instagramName = null;
    try {
      instagramName = await getUserProfileName(senderId);
    } catch (err) {
      console.error('Failed to fetch Instagram profile name:', err.message);
    }

    // The "received" confirmation is a promise that the team was told. While the
    // WhatsApp alert is broken, say nothing instead of promising.
    let alerted = false;
    try {
      await sendLeadAlert(phoneNumber, topic, instagramName);
      alerted = true;
    } catch (err) {
      console.error('Failed to send WhatsApp lead alert:', err.message);
    }

    // Paused by the owner (Dec 2026) until WhatsApp alerts are confirmed to arrive:
    // no "received" reply to the customer. Set CONFIRM_PHONE_RECEIVED = true to restore.
    const CONFIRM_PHONE_RECEIVED = false;
    if (alerted && CONFIRM_PHONE_RECEIVED) {
      try {
        await replyToSender(senderId, 'קיבלתי 🙂\nנציגה שלנו תחזור אליך בהקדם האפשרי');
      } catch (err) {
        console.error('Failed to send phone-number confirmation reply:', err.message);
      }
    }
    return;
  }

  const isStoryReply = event.message.reply_to && event.message.reply_to.story;
  const hasAttachment = event.message.attachments && event.message.attachments.length > 0;
  if (isStoryReply || hasAttachment) {
    // A shared post/reel or a story reply gives us no reliable context to answer
    // from, so hand this whole conversation off to a human from here on.
    markManualHandoff(senderId);
    return;
  }

  if (isManualHandoff(senderId)) {
    // The team is in this conversation, but a question the bot can answer fully is welcome.
    if (text && isAiAvailable()) scheduleAiReply(senderId, text, true);
    return;
  }

  if (text && isAiAvailable()) {
    scheduleAiReply(senderId, text);
    return;
  }

  const reply = matchReply(text, senderId);
  if (reply) {
    try {
      await replyToSender(senderId, reply);
    } catch (err) {
      console.error('Failed to send Instagram reply:', err.message);
    }
  }
}

async function handleCommentChange(change) {
  console.log('IG comment webhook payload:', JSON.stringify(change));

  const comment = change.value;
  if (!comment || !comment.id) return;

  const commenterId = comment.from && comment.from.id;
  const commentText = comment.text;

  const reply = matchCommentReply(commentText, commenterId);
  if (reply) {
    try {
      if (commenterId) recordBotMessage(commenterId, reply);
      await sendPrivateReply(comment.id, reply);
    } catch (err) {
      console.error('Failed to send private reply to comment:', err.message);
    }
  }
}

// Comment campaigns: the keyword on a configured post gets a private message,
// whatever the general comment auto-reply switch says.
const campaignRepliedComments = new Set();

async function handleCommentCampaign(change, accountId) {
  const comment = change.value;
  if (!comment || !comment.id) return false;
  if (comment.from && comment.from.id === accountId) return false; // our own comment

  const campaign = findCampaign(comment.media && comment.media.id, comment.text);
  if (!campaign) return false;

  if (campaignRepliedComments.has(comment.id)) return true;
  campaignRepliedComments.add(comment.id);

  try {
    await sendPrivateReply(comment.id, campaign.message);
    console.log(`Comment campaign "${campaign.id}": private reply sent`);
  } catch (err) {
    console.error(`Comment campaign "${campaign.id}" failed:`, err.message);
    return true;
  }

  // Tell the commenter to look in their messages (a message from someone who
  // doesn't follow the clinic lands in Requests). The wording varies on purpose.
  const replies = campaign.publicReplies || [];
  if (replies.length) {
    const text = replies[Math.floor(Math.random() * replies.length)];
    try {
      await replyToComment(comment.id, text);
    } catch (err) {
      console.error(`Comment campaign "${campaign.id}": public reply failed:`, err.message);
    }
  }
  return true;
}

router.post('/', async (req, res) => {
  res.sendStatus(200);

  const entries = req.body.entry || [];
  for (const entry of entries) {
    for (const event of entry.messaging || []) {
      await handleMessagingEvent(event);
    }

    for (const change of entry.changes || []) {
      if (change.field !== 'comments') continue;
      if (await handleCommentCampaign(change, entry.id)) continue;
      if (COMMENT_AUTO_REPLIES_ENABLED) await handleCommentChange(change);
    }
  }
});

module.exports = router;
