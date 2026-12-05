const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

const escapeHtml = (value = '') =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildPairingEmail = ({ toName, targetName, eventName }) => {
  const subject = `El teu amic invisible${eventName ? ` (${eventName})` : ''}`;
  const safeTo = escapeHtml(toName);
  const safeTarget = escapeHtml(targetName);
  const safeEvent = escapeHtml(eventName || 'Amic Invisible');

  const text = [
    `Hola, ${toName}!`,
    '',
    `Ja hi ha el sorteig de ${eventName || "l'amic invisible"}.`,
    `A tu et toca fer un regal a: ${targetName}.`,
    '',
    "Recorda mantenir el secret i no dir-ho a ningú!",
    '',
    "Que tinguis un bon Tió!",
  ].join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; color: #032c42; line-height: 1.5;">
      <h2 style="color: #032c42;">Hola, ${safeTo}!</h2>
      <p>Ja hi ha el sorteig de <strong>${safeEvent}</strong>.</p>
      <p style="font-size: 1.15em;">A tu et toca fer un regal a:</p>
      <p style="font-size: 1.6em; font-weight: bold; color: #de0000;">${safeTarget}</p>
      <p>Recorda mantenir el secret i no dir-ho a ningú!</p>
      <p>Que tinguis un bon Tió!</p>
    </div>
  `;

  return { subject, text, html };
};

const sendPairingEmail = async ({ to, toName, targetName, eventName }) => {
  const apiKey = process.env.BREVO_API_KEY;
  const fromEmail = process.env.MAIL_FROM;
  const fromName = process.env.MAIL_FROM_NAME || 'Amic Invisible';
  const dryRun = String(process.env.MAIL_DRY_RUN || '').toLowerCase() === 'true';

  if (!to) {
    throw new Error('El participant no té cap adreça de correu.');
  }

  if (dryRun) {
    console.log(`[MAIL_DRY_RUN] Correu simulat per a ${to} (${toName}) -> ${targetName}`);
    return { dryRun: true };
  }

  if (!apiKey) {
    throw new Error('Falta BREVO_API_KEY a la configuració.');
  }
  if (!fromEmail) {
    throw new Error('Falta MAIL_FROM a la configuració.');
  }

  const { subject, text, html } = buildPairingEmail({ toName, targetName, eventName });

  const response = await fetch(BREVO_ENDPOINT, {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: fromName, email: fromEmail },
      to: [{ email: to, name: toName }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Brevo ha respost ${response.status}: ${body.slice(0, 300)}`);
  }

  return { dryRun: false };
};

module.exports = { sendPairingEmail, buildPairingEmail };
