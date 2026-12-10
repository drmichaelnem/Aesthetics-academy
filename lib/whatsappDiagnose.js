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

// The lead-alert template lives in the WhatsApp account of the sending number. If the
// account has no such template (e.g. after moving to a new number), create it.
const TEMPLATE_NAME = 'new_inquiry_instagram';

async function ensureTemplate() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const wabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '1166928642702490';
  const list = await get(`${wabaId}/message_templates?fields=name,status,language&limit=50`, token);
  const names = ((list.body && list.body.data) || []).map((t) => `${t.name}:${t.status}:${t.language}`);
  console.log(`WA-DIAG templates http=${list.status} ${names.join(' | ') || JSON.stringify(list.body).slice(0, 200)}`);
  if (list.status !== 200 || names.some((n) => n.startsWith(`${TEMPLATE_NAME}:`))) return;

  const response = await fetch(`${BASE}/${wabaId}/message_templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: TEMPLATE_NAME,
      language: 'he',
      category: 'UTILITY',
      parameter_format: 'NAMED',
      components: [
        {
          type: 'BODY',
          text: 'פנייה חדשה\nשם: {{instagram_name}}\nטלפון: {{phone_number}}\nנושא: {{topic}}\nהתראה פנימית לצוות המרפאה',
          example: { body_text_named_params: [
            { param_name: 'instagram_name', example: 'דנה' },
            { param_name: 'phone_number', example: '0501234567' },
            { param_name: 'topic', example: 'שפתיים' },
          ] },
        },
      ],
    }),
  });
  console.log(`WA-DIAG template create: http=${response.status} ${JSON.stringify(await response.json()).slice(0, 300)}`);
}

module.exports = { diagnoseWhatsapp, ensureTemplate };
