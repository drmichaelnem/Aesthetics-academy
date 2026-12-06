const fs = require('fs');
const path = require('path');

// Comment campaigns: for a specific post/reel, anyone who comments the keyword
// gets a private message (a "private reply"). Configured in comment-campaigns.json.
const CAMPAIGNS_PATH = path.join(__dirname, '..', 'comment-campaigns.json');

function loadCampaigns() {
  try {
    return JSON.parse(fs.readFileSync(CAMPAIGNS_PATH, 'utf8'));
  } catch (err) {
    console.error('Failed to read comment-campaigns.json:', err.message);
    return [];
  }
}

// Keep only letters and digits, so "פנים", "פנים!" and "פנים 🙂" all count as the keyword.
function normalize(text) {
  return (text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function findCampaign(mediaId, commentText) {
  if (!mediaId) return null;
  const comment = normalize(commentText);
  if (!comment) return null;
  return (
    loadCampaigns().find(
      (campaign) =>
        campaign.mediaId === mediaId &&
        campaign.keywords.some((keyword) => normalize(keyword) === comment)
    ) || null
  );
}

// Instagram echoes every message sent from the account. A campaign message is
// sent by the bot (or by a one-off backfill), not typed by a team member.
function isCampaignMessage(text) {
  if (!text) return false;
  const trimmed = text.trim();
  // Compare the opening only: the text read back from Instagram can differ slightly at the end.
  return loadCampaigns().some((campaign) => {
    const message = campaign.message.trim();
    return message === trimmed || trimmed.startsWith(message.slice(0, 40));
  });
}

module.exports = { findCampaign, isCampaignMessage };
