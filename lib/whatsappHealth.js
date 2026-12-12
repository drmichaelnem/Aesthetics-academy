const fetch = require('node-fetch');

// One-off facts for the logs: what Meta says about the sending number and its
// WhatsApp accounts (limits, quality, health). Never logs the token.
const BASE = 'https://graph.facebook.com/v21.0';

async function get(path) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const response = await fetch(`${BASE}/${path}${path.includes('?') ? '&' : '?'}access_token=${token}`);
  return { status: response.status, body: await response.json() };
}

function show(label, result) {
  console.log(`WA-HEALTH ${label}: http=${result.status} ${JSON.stringify(result.body).slice(0, 900)}`);
}

// Every WhatsApp account the business owns (or has access to), with its numbers and health.
async function listAccounts() {
  const businessId = '116832416903769';
  for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
    const list = await get(`${businessId}/${edge}?fields=id,name,account_review_status,health_status{can_send_message}&limit=20`);
    show(edge, list);
    for (const account of (list.body && list.body.data) || []) {
      show(`account ${account.id} numbers`, await get(`${account.id}/phone_numbers?fields=id,display_phone_number,verified_name,status,quality_rating,account_mode,health_status{can_send_message}`));
      show(`account ${account.id} templates`, await get(`${account.id}/message_templates?fields=name,status,category&limit=10`));
    }
  }
}

async function whatsappHealth() {
  await listAccounts().catch((err) => console.log('WA-HEALTH accounts failed:', err.message));
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  show('phone', await get(`${phoneId}?fields=verified_name,name_status,quality_rating,messaging_limit_tier,status,account_mode,platform_type,code_verification_status,health_status`));
  for (const waba of ['1166928642702490', '409113562279747']) {
    show(`waba ${waba}`, await get(`${waba}?fields=name,account_review_status,business_verification_status,ownership_type,health_status,currency,timezone_id`));
    show(`waba ${waba} numbers`, await get(`${waba}/phone_numbers?fields=display_phone_number,verified_name,status,quality_rating,account_mode`));
  }
  show('templates', await get('1166928642702490/message_templates?fields=name,status,category,quality_score,rejected_reason&limit=20'));
}

module.exports = { whatsappHealth };
