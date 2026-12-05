require('dotenv').config();

const path = require('path');
const { createClient } = require('@libsql/client');
const db = require('../src/db');

const legacyFileName = process.env.LEGACY_DB_FILE || '2026.db';
const legacyPath = path.resolve(__dirname, '..', legacyFileName);
const sourceUrl = `file:${legacyPath}`;

const targetUrl = db.url;

const tableExists = async (client, name) => {
  const result = await client.execute({
    sql: `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
    args: [name],
  });
  return result.rows.length > 0;
};

const getColumns = async (client, table) => {
  const result = await client.execute(`PRAGMA table_info(${table})`);
  return result.rows.map((row) => row.name);
};

const copyTable = async (source, target, table, columns) => {
  if (!(await tableExists(source, table))) {
    console.log(`- ${table}: no existeix a la base d'origen, s'omet.`);
    return 0;
  }

  const sourceColumns = await getColumns(source, table);
  const usableColumns = columns.filter((column) => sourceColumns.includes(column));
  const rows = await source.execute(
    `SELECT ${usableColumns.join(', ')} FROM ${table}`
  );

  if (rows.rows.length === 0) {
    console.log(`- ${table}: cap fila a copiar.`);
    return 0;
  }

  const placeholders = usableColumns.map(() => '?').join(', ');
  const sql = `INSERT OR IGNORE INTO ${table} (${usableColumns.join(', ')}) VALUES (${placeholders})`;

  await target.batch(
    rows.rows.map((row) => ({
      sql,
      args: usableColumns.map((column) => row[column] ?? null),
    })),
    'write'
  );

  console.log(`- ${table}: ${rows.rows.length} files copiades.`);
  return rows.rows.length;
};

const main = async () => {
  console.log(`Origen:  ${sourceUrl}`);
  console.log(`Destí:   ${targetUrl}`);

  await db.ensureSchema();
  console.log('Esquema assegurat a la base de dades de destí.');

  if (sourceUrl === targetUrl) {
    console.log("Origen i destí són la mateixa base de dades: no cal copiar dades.");
    return;
  }

  const eventId = Number(process.env.EVENT_ID || 1);
  const source = createClient({ url: sourceUrl });

  const targetHasRows = async (table, where, args) => {
    const result = await db.client.execute({
      sql: `SELECT COUNT(*) AS total FROM ${table} WHERE ${where}`,
      args,
    });
    return Number(result.rows[0]?.total || 0) > 0;
  };

  try {
    await copyTable(source, db.client, 'users', [
      'id', 'username', 'full_name', 'password', 'email',
    ]);
    await copyTable(source, db.client, 'events', ['id', 'name', 'date']);

    // Aquestes taules no tenen clau única per a totes les columnes: per evitar
    // duplicats en re-executar la migració, només s'omplen si són buides.
    if (await targetHasRows('event_users', 'event_id = ?', [eventId])) {
      console.log('- event_users: ja hi ha dades per a aquest event, s\'omet.');
    } else {
      await copyTable(source, db.client, 'event_users', ['id', 'event_id', 'user_id']);
    }

    if (await targetHasRows('event_pairings', 'event_id = ?', [eventId])) {
      console.log('- event_pairings: ja hi ha aparellaments per a aquest event, s\'omet.');
    } else {
      await copyTable(source, db.client, 'event_pairings', [
        'origin_id', 'target_id', 'event_id',
      ]);
    }
  } finally {
    source.close();
  }

  console.log('Migració completada. Els aparellaments existents s\'han conservat.');
};

main()
  .catch((err) => {
    console.error('Error durant la migració:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    db.client.close();
  });
