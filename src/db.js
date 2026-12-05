const path = require("path");
const { createClient } = require("@libsql/client");

// Si hi ha TURSO_DATABASE_URL, connectem a Turso (producció).
// Si no, fem servir un fitxer SQLite local (desenvolupament).
const legacyFile = process.env.DB_FILE || "2026.db";
const defaultUrl = `file:${path.resolve(__dirname, "..", legacyFile)}`;

const url = process.env.TURSO_DATABASE_URL || defaultUrl;
const authToken = process.env.TURSO_AUTH_TOKEN || undefined;

const client = createClient({ url, authToken });

const execute = async (sql, args = []) => {
  return client.execute({ sql, args });
};

const insertEventPairing = (userOrigin, userTarget, eventId) => {
  return execute(
    `INSERT OR REPLACE INTO event_pairings (origin_id, target_id, event_id) VALUES (?, ?, ?)`,
    [userOrigin.id, userTarget.id, eventId]
  );
};

const getUserById = async (id) => {
  const result = await execute(`SELECT * FROM users WHERE id = ?`, [id]);
  return result.rows[0];
};

const getUserByUsername = async (username) => {
  const result = await execute(`SELECT * FROM users WHERE username = ?`, [username]);
  return result.rows[0];
};

const getAllUsers = async () => {
  const result = await execute(`SELECT * FROM users ORDER BY full_name`);
  return result.rows;
};

const getEventPairings = async (eventId) => {
  const result = await execute(
    `SELECT * FROM event_pairings WHERE event_id = ?`,
    [eventId]
  );
  return result.rows;
};

const getEventPairing = async (userId, eventId) => {
  const result = await execute(
    `SELECT * FROM event_pairings WHERE origin_id = ? AND event_id = ?`,
    [userId, eventId]
  );
  return result.rows[0];
};

const deleteEventPairings = async (eventId) => {
  await execute(`DELETE FROM event_pairings WHERE event_id = ?`, [eventId]);
  return true;
};

const getEvent = async (eventId) => {
  const result = await execute(`SELECT * FROM events WHERE id = ?`, [eventId]);
  return result.rows[0];
};

const getEventUsers = async (eventId) => {
  const result = await execute(
    `SELECT u.*
       FROM users u
       JOIN event_users eu ON eu.user_id = u.id
      WHERE eu.event_id = ?
      ORDER BY u.full_name`,
    [eventId]
  );
  return result.rows;
};

// Participants reals d'un event: usuaris inscrits a l'event o que ja
// apareixen en algun aparellament. Així no es perd ningú encara que
// event_users estigui incomplet.
const getEventParticipants = async (eventId) => {
  const result = await execute(
    `SELECT DISTINCT u.*
       FROM users u
      WHERE u.id IN (SELECT user_id FROM event_users WHERE event_id = ?)
         OR u.id IN (SELECT origin_id FROM event_pairings WHERE event_id = ?)
         OR u.id IN (SELECT target_id FROM event_pairings WHERE event_id = ?)
      ORDER BY u.full_name`,
    [eventId, eventId, eventId]
  );
  return result.rows;
};

const updateUserEmail = async (userId, email) => {
  await execute(`UPDATE users SET email = ? WHERE id = ?`, [email, userId]);
  return true;
};

const getEmailLog = async (eventId) => {
  const result = await execute(
    `SELECT * FROM email_log WHERE event_id = ?`,
    [eventId]
  );
  return result.rows;
};

const deleteEmailLog = async (eventId) => {
  await execute(`DELETE FROM email_log WHERE event_id = ?`, [eventId]);
  return true;
};

const upsertEmailLog = async (eventId, userId, status, error) => {
  const now = Date.now();
  await execute(
    `INSERT INTO email_log (event_id, user_id, status, error, sent_at, attempts)
          VALUES (?, ?, ?, ?, ?, 1)
     ON CONFLICT (event_id, user_id) DO UPDATE SET
          status = excluded.status,
          error = excluded.error,
          sent_at = excluded.sent_at,
          attempts = email_log.attempts + 1`,
    [eventId, userId, status, error || null, now]
  );
  return true;
};

// Crea l'esquema necessari i afegeix la columna email a bases antigues.
const ensureSchema = async () => {
  await execute(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password TEXT NOT NULL,
      email TEXT
    )`);

  const columns = await execute(`PRAGMA table_info(users)`);
  const hasEmail = columns.rows.some((row) => row.name === "email");
  if (!hasEmail) {
    await execute(`ALTER TABLE users ADD COLUMN email TEXT`);
  }

  await execute(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      date INTEGER NOT NULL
    )`);

  await execute(`
    CREATE TABLE IF NOT EXISTS event_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL
    )`);

  await execute(`
    CREATE TABLE IF NOT EXISTS event_pairings (
      origin_id INTEGER NOT NULL,
      target_id INTEGER NOT NULL,
      event_id INTEGER NOT NULL,
      PRIMARY KEY (origin_id, target_id, event_id)
    )`);

  await execute(`
    CREATE TABLE IF NOT EXISTS email_log (
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      sent_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (event_id, user_id)
    )`);
};

module.exports = {
  client,
  url,
  legacyFile,
  execute,
  ensureSchema,
  getUserById,
  getUserByUsername,
  getAllUsers,
  getEvent,
  getEventUsers,
  getEventParticipants,
  getEventPairing,
  getEventPairings,
  insertEventPairing,
  deleteEventPairings,
  updateUserEmail,
  getEmailLog,
  deleteEmailLog,
  upsertEmailLog,
};
