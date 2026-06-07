const express = require('express');
const mongoose = require('mongoose');

const pool = require('../config/postgres');
const { getSession } = require('../config/neo4j');

const router = express.Router();

// GET /api/health
// Actively pings all 3 databases.
router.get('/', async (req, res) => {
  const report = {
    ok: false,
    postgres: { ok: false },
    mongo: { ok: false },
    neo4j: { ok: false },
    timestamp: new Date().toISOString(),
  };

  // Postgres
  try {
    await pool.query('SELECT 1 AS ok');
    report.postgres.ok = true;
  } catch (err) {
    report.postgres.error = err?.message || String(err);
  }

  // Mongo
  try {
    const readyState = mongoose.connection?.readyState;
    report.mongo.readyState = readyState;

    if (readyState === 1 && mongoose.connection?.db) {
      await mongoose.connection.db.admin().ping();
      report.mongo.ok = true;
    } else {
      report.mongo.error = 'MongoDB not connected (mongoose readyState != 1)';
    }
  } catch (err) {
    report.mongo.error = err?.message || String(err);
  }

  // Neo4j
  const session = getSession();
  try {
    await session.run('RETURN 1 AS ok');
    report.neo4j.ok = true;
  } catch (err) {
    report.neo4j.error = err?.message || String(err);
  } finally {
    try {
      await session.close();
    } catch (e) {
      // ignore
    }
  }

  report.ok = Boolean(report.postgres.ok && report.mongo.ok && report.neo4j.ok);
  return res.status(report.ok ? 200 : 503).json(report);
});

module.exports = router;
