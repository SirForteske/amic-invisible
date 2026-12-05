require('dotenv').config();

const path = require("path");
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const db = require('./src/db');
const auth = require('./src/auth');
const { sendPairingEmail } = require('./src/mailer');
const arrayUtils = require('./src/utils/arrayUtils');
const fastify = require("fastify")({
  // Set this to true for detailed logging:
  logger: false,
});

const EVENT_ID = Number(process.env.EVENT_ID || 1);

const seo = {
  title: 'Amic Invisible',
  description: "Sorteig de l'amic invisible",
  url: process.env.APP_BASE_URL || '',
  image: 'https://cdn.glitch.global/8973e475-94ec-40d1-a66d-1842342588c3/OIG.jpeg?v=1701716555400',
};

const publicUser = (user) => ({
  id: user.id,
  username: user.username,
  full_name: user.full_name,
  email: user.email || null,
});

const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// Setup our static files
fastify.register(require("@fastify/static"), {
  root: path.join(__dirname, "public"),
  prefix: "/", // optional: default '/'
});

// Formbody lets us parse incoming forms
fastify.register(require("@fastify/formbody"));
// View is a templating manager for fastify
fastify.register(require("@fastify/view"), {
  engine: {
    handlebars: require("handlebars"),
  },
});

fastify.post('/login', async (req, res) => {
  const { username, userpass } = req.body || {};

  try {
    const user = await db.getUserByUsername(username);

    if (!user) {
      res.status(401).send({ error: "Usuari no trobat" });
      return;
    }

    const isMatch = await bcrypt.compare(userpass, user.password);
    if (!isMatch) {
      res.status(401).send({ success: false, error: "Contrasenya incorrecta" });
      return;
    }

    if (!process.env.JWT_SECRET) {
      res.status(500).send({ error: "Falta configurar JWT_SECRET al servidor." });
      return;
    }

    const pairing = await db.getEventPairing(user.id, EVENT_ID);
    const targetUser = pairing ? await db.getUserById(pairing.target_id) : null;

    const token = jwt.sign(
      { id: user.id, username: user.username, full_name: user.full_name },
      process.env.JWT_SECRET,
      { expiresIn: '12h' }
    );

    res.send({
      success: true,
      token,
      user: publicUser(user),
      targetUser: targetUser ? publicUser(targetUser) : null,
      isAdmin: user.username === auth.ADMIN_USERNAME,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send({ error: "Error en la base de dades" });
  }
});

fastify.get("/", function (request, reply) {
  return reply.view("/src/pages/index.hbs", { seo });
});

// Estat complet de l'event per al panell d'administració.
fastify.get("/admin/status", {
  preHandler: [auth.verifyJWT, auth.verifyAdmin],
}, async (req, res) => {
  try {
    const event = await db.getEvent(EVENT_ID);
    const participants = await getParticipants();
    const pairings = await db.getEventPairings(EVENT_ID);
    const logs = await db.getEmailLog(EVENT_ID);
    const allUsers = await db.getAllUsers();

    const userById = new Map(allUsers.map((u) => [u.id, u]));
    const targetByOrigin = new Map(pairings.map((p) => [p.origin_id, p.target_id]));
    const logByUser = new Map(logs.map((l) => [l.user_id, l]));

    const rows = participants.map((user) => {
      const targetId = targetByOrigin.get(user.id);
      const target = targetId ? userById.get(targetId) : null;
      const log = logByUser.get(user.id);
      return {
        ...publicUser(user),
        target: target ? { id: target.id, full_name: target.full_name } : null,
        emailLog: log
          ? {
              status: log.status,
              error: log.error,
              sent_at: log.sent_at,
              attempts: log.attempts,
            }
          : null,
      };
    });

    const sentCount = rows.filter((r) => r.emailLog?.status === 'sent').length;

    res.send({
      event: event || null,
      participants: rows,
      pairingCount: pairings.length,
      sentCount,
      pendingCount: rows.length - sentCount,
      missingEmails: rows.filter((r) => !r.email).length,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send({ error: "No s'ha pogut carregar l'estat." });
  }
});

// Desa els correus electrònics editats des del panell.
fastify.post("/admin/emails", {
  preHandler: [auth.verifyJWT, auth.verifyAdmin],
}, async (req, res) => {
  const emails = Array.isArray(req.body?.emails) ? req.body.emails : null;

  if (!emails) {
    res.status(400).send({ error: "Format de correus incorrecte." });
    return;
  }

  const errors = [];
  let saved = 0;

  try {
    for (const entry of emails) {
      const userId = Number(entry.id);
      const email = String(entry.email || '').trim();

      if (!userId) {
        errors.push({ id: entry.id, error: 'Usuari no vàlid.' });
        continue;
      }
      if (email && !isValidEmail(email)) {
        errors.push({ id: userId, error: `Correu no vàlid: ${email}` });
        continue;
      }

      await db.updateUserEmail(userId, email || null);
      saved += 1;
    }

    res.send({ success: errors.length === 0, saved, errors });
  } catch (err) {
    console.error(err);
    res.status(500).send({ error: "No s'han pogut desar els correus." });
  }
});

// Regenera els aparellaments (només si l'admin ho demana explícitament).
fastify.post("/admin/pair", {
  preHandler: [auth.verifyJWT, auth.verifyAdmin],
}, async (req, res) => {
  try {
    let participants = await getParticipants();
    if (participants.length === 0) {
      participants = await db.getAllUsers();
    }

    if (participants.length < 2) {
      res.status(400).send({ error: "Calen com a mínim 2 participants per aparellar." });
      return;
    }

    await db.deleteEventPairings(EVENT_ID);
    // Els enviaments anteriors ja no corresponen als nous aparellaments.
    await db.deleteEmailLog(EVENT_ID);

    const shuffled = arrayUtils.shuffleArrayCopy(participants);
    for (let i = 0; i < shuffled.length; i++) {
      const origin = shuffled[i];
      const target = shuffled[(i + 1) % shuffled.length];
      await db.insertEventPairing(origin, target, EVENT_ID);
    }

    res.send({
      success: true,
      pairingCount: shuffled.length,
      pairings: shuffled.map((user, i) => ({
        origin: user.full_name,
        target: shuffled[(i + 1) % shuffled.length].full_name,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).send({ error: "No s'han pogut regenerar els aparellaments." });
  }
});

// Envia o reenvia correus.
// - Sense cos: envia només als pendents.
// - { resendAll: true }: reenvia a tots.
// - { userId: N }: reenvia només a aquest usuari.
fastify.post("/admin/notify", {
  preHandler: [auth.verifyJWT, auth.verifyAdmin],
}, async (req, res) => {
  const { resendAll, userId } = req.body || {};

  try {
    const participants = await getParticipants();
    const pairings = await db.getEventPairings(EVENT_ID);
    const logs = await db.getEmailLog(EVENT_ID);

    const targetByOrigin = new Map(pairings.map((p) => [p.origin_id, p.target_id]));
    const logByUser = new Map(logs.map((l) => [l.user_id, l]));
    const userById = new Map((await db.getAllUsers()).map((u) => [u.id, u]));

    let recipients;
    if (userId) {
      const participant = participants.find((p) => p.id === Number(userId));
      if (!participant) {
        res.status(404).send({ error: "Usuari no trobat en aquest event." });
        return;
      }
      recipients = [participant];
    } else if (resendAll) {
      recipients = participants;
    } else {
      recipients = participants.filter((p) => logByUser.get(p.id)?.status !== 'sent');
    }

    const results = [];

    for (const participant of recipients) {
      const base = { id: participant.id, full_name: participant.full_name, email: participant.email };

      if (!participant.email) {
        results.push({ ...base, status: 'skipped', error: 'Sense adreça de correu.' });
        continue;
      }

      const targetId = targetByOrigin.get(participant.id);
      const target = targetId ? userById.get(targetId) : null;

      if (!target) {
        await db.upsertEmailLog(EVENT_ID, participant.id, 'error', 'Sense aparellament assignat.');
        results.push({ ...base, status: 'error', error: 'Sense aparellament assignat.' });
        continue;
      }

      try {
        await sendPairingEmail({
          to: participant.email,
          toName: participant.full_name,
          targetName: target.full_name,
        });
        await db.upsertEmailLog(EVENT_ID, participant.id, 'sent', null);
        results.push({ ...base, status: 'sent', target: target.full_name });
      } catch (err) {
        console.error(`Error enviant a ${participant.email}:`, err.message);
        await db.upsertEmailLog(EVENT_ID, participant.id, 'error', err.message);
        results.push({ ...base, status: 'error', error: err.message });
      }
    }

    const summary = {
      sent: results.filter((r) => r.status === 'sent').length,
      failed: results.filter((r) => r.status === 'error').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
    };

    res.send({ success: summary.failed === 0, summary, results });
  } catch (err) {
    console.error(err);
    res.status(500).send({ error: "No s'han pogut enviar els correus." });
  }
});

async function getParticipants() {
  const participants = await db.getEventParticipants(EVENT_ID);
  if (participants.length > 0) return participants;
  return db.getAllUsers();
}

const start = async () => {
  await db.ensureSchema();

  fastify.listen(
    { port: process.env.PORT || 3000, host: "0.0.0.0" },
    function (err, address) {
      if (err) {
        console.error(err);
        process.exit(1);
      }
      console.log(`Your app is listening on ${address}`);
      console.log(`Base de dades: ${db.url}`);
      console.log(`Event: ${EVENT_ID}`);
    }
  );
};

start().catch((err) => {
  console.error("No s'ha pogut iniciar l'aplicació:", err);
  process.exit(1);
});
