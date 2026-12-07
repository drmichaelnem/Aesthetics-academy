const { recentConversations, sendInstagramMessage, BOT_MARK } = require('./instagramApi');
const { recordBotMessage } = require('./conversationState');
const { isAiAvailable } = require('./aiResponder');

// If the bot gave a price and the customer then went quiet, ask once - after
// 2 hours - whether a representative should get back to them. Stateless: every
// check re-reads the conversations, so a server restart loses nothing.
const NUDGE_TEXT = 'אפשר שנציגה תחזור אליך עם פרטים נוספים?';
const MIN_QUIET_MS = 2 * 60 * 60 * 1000;
const MAX_QUIET_MS = 23 * 60 * 60 * 1000; // Instagram allows replies for 24h after the customer's last message
const POLL_MS = 10 * 60 * 1000;
const nudged = new Set();

function israelHour() {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Jerusalem' }).format(new Date()));
}

function wantsNudge(messages) {
  const marked = (m) => m.message && m.message.endsWith(BOT_MARK);
  const last = messages[0];
  if (!last || !marked(last)) return false; // the customer (or the team) wrote last
  const age = Date.now() - new Date(last.created_time).getTime();
  if (age < MIN_QUIET_MS || age > MAX_QUIET_MS) return false;
  if (messages.some((m) => m.message && !marked(m) && m.from && m.from.id === last.from.id)) return false; // the team wrote by hand
  if (messages.some((m) => m.message && m.message.includes(NUDGE_TEXT))) return false; // already asked
  if (messages.some((m) => m.message && m.message.includes('מספר טלפון'))) return false; // already asked for details
  // Only when the bot's latest answer(s) gave a price.
  const head = [];
  for (const m of messages) {
    if (!marked(m)) break;
    head.push(m.message);
  }
  return head.some((t) => t.includes('₪'));
}

async function checkOnce() {
  if (!isAiAvailable()) return;
  const hour = israelHour();
  if (hour < 9 || hour >= 21) return; // no nudges at night
  const conversations = await recentConversations();
  for (const conversation of conversations) {
    const messages = (conversation.messages && conversation.messages.data) || [];
    if (!wantsNudge(messages)) continue;
    const businessId = messages[0].from.id;
    const customer = (conversation.participants && conversation.participants.data || []).find((p) => p.id !== businessId);
    if (!customer || nudged.has(customer.id)) continue;
    nudged.add(customer.id);
    try {
      recordBotMessage(customer.id, NUDGE_TEXT);
      await sendInstagramMessage(customer.id, NUDGE_TEXT);
      console.log('Follow-up question sent after a price answer with no reply');
    } catch (err) {
      console.error('Follow-up question failed:', err.message);
    }
  }
}

function startNudger() {
  const run = () => checkOnce().catch((err) => console.error('Nudger check failed:', err.message));
  setTimeout(run, 2 * 60 * 1000);
  setInterval(run, POLL_MS);
}

module.exports = { startNudger, wantsNudge };
