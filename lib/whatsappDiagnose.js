const fetch = require('node-fetch');

// One-off check at startup: is the WhatsApp token valid, when does it expire, and
// which WhatsApp accounts can it reach? Logs facts only - never the token itself.
const BASE = 'https://graph.facebook.com/v21.0';

async function get(path, token) {
  const sep = path.includes('?') ? '&' : '?';
  const response = await fetch(`${BASE}/${path}${sep}access_token=${token}`);
  return { status: response.status, body: await response.json() };
}

async function diagnoseWhatsapp() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token) return console.log('WA-DIAG: WHATSAPP_ACCESS_TOKEN is not set');

  const debug = await get(`debug_token?input_token=${token}`, token);
  const d = (debug.body && debug.body.data) || {};
  console.log(
    `WA-DIAG token: http=${debug.status} valid=${d.is_valid} type=${d.type} app_id=${d.app_id} ` +
      `expires_at=${d.expires_at} data_access_expires_at=${d.data_access_expires_at} scopes=${(d.scopes || []).join(',')} ` +
      `error=${debug.body && debug.body.error ? debug.body.error.message : '-'}`
  );
  for (const g of d.granular_scopes || []) {
    console.log(`WA-DIAG scope ${g.scope} -> targets ${(g.target_ids || []).join(',')}`);
  }

  const phone = await get(`${phoneId}?fields=display_phone_number,verified_name,code_verification_status,quality_rating`, token);
  console.log(`WA-DIAG phone ${phoneId}: http=${phone.status} ${JSON.stringify(phone.body).slice(0, 300)}`);
}

module.exports = { diagnoseWhatsapp };
