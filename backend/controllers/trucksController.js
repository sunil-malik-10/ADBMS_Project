const pool = require('../config/postgres');
const { driver, getSession } = require('../config/neo4j');

// POST /api/trucks
const addTruck = async (req, res) => {
  const body = req.body || {};
  const license_plate = body.license_plate || body.licensePlate;
  const driver_name = body.driver_name || body.driver || body.driverName;

  if (!license_plate || !driver_name) {
    return res.status(400).json({ message: 'license_plate and driver_name are required' });
  }

  const pgClient = await pool.connect();
  let newTruck = null;
  let session = null;

  try {
    await pgClient.query('BEGIN');

    const result = await pgClient.query(
      `INSERT INTO trucks (license_plate, driver_name)
       VALUES ($1, $2)
       RETURNING *`,
      [license_plate, driver_name]
    );
    newTruck = result.rows[0];

    session = driver.session();
    await session.run(
      'MERGE (t:Truck {licensePlate: $licensePlate}) ' +
      'SET t.id = $id, ' +
      't.driverName = $driverName, ' +
      't.driver = $driverName, ' +
      't.arrivedAt = $arrivedAt',
      {
        id: String(newTruck.id),
        licensePlate: newTruck.license_plate,
        driverName: newTruck.driver_name,
        arrivedAt: new Date().toISOString(),
      }
    );

    await pgClient.query('COMMIT');
    return res.status(201).json(newTruck);
  } catch (err) {
    try {
      await pgClient.query('ROLLBACK');
    } catch (rollbackErr) {
      // ignore rollback failures
    }
    console.error('Add truck error', err);
    return res.status(500).json({ message: 'Failed to add truck' });
  } finally {
    if (session) {
      try {
        await session.close();
      } catch (closeErr) {
        // ignore session close failures
      }
    }
    pgClient.release();
  }
};

// GET /api/trucks
const getAllTrucks = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT t.*, COALESCE(COUNT(p.id), 0)::int AS parcel_count
       FROM trucks t
       LEFT JOIN parcels p ON p.truck_id = t.id
       GROUP BY t.id
       ORDER BY t.arrival_time DESC`
    );

    return res.json(result.rows);
  } catch (err) {
    console.error('Get trucks error', err);
    return res.status(500).json({ message: 'Failed to fetch trucks' });
  }
};

// GET /api/trucks/:id/parcels
const getTruckParcels = async (req, res) => {
  const { id } = req.params;

  try {
    const result = await pool.query(
      `SELECT p.*, r.room_code, r.room_type
       FROM parcels p
       LEFT JOIN rooms r ON p.room_id = r.id
       WHERE p.truck_id = $1
       ORDER BY p.created_at DESC`,
      [id]
    );

    return res.json(result.rows);
  } catch (err) {
    console.error('Get truck parcels error', err);
    return res.status(500).json({ message: 'Failed to fetch parcels for truck' });
  }
};

module.exports = {
  addTruck,
  getAllTrucks,
  getTruckParcels,
	updateTruck,
	deleteTruck,
};

// PUT /api/trucks/:id
async function updateTruck(req, res) {
  const { id } = req.params;
  const truckId = Number(id);
  if (!Number.isFinite(truckId) || truckId <= 0) {
    return res.status(400).json({ message: 'Invalid truck id' });
  }

  const body = req.body || {};
  const license_plate = body.license_plate || body.licensePlate;
  const driver_name = body.driver_name || body.driver || body.driverName;

  if (!license_plate || !driver_name) {
    return res.status(400).json({ message: 'license_plate and driver_name are required' });
  }

  try {
    const updated = await pool.query(
      `UPDATE trucks
       SET license_plate = $1,
           driver_name = $2
       WHERE id = $3
       RETURNING *`,
      [license_plate, driver_name, truckId]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ message: 'Truck not found' });
    }

    // Best-effort: keep Neo4j Truck node properties in sync
    const session = getSession();
    try {
      await session.run(
        `MERGE (t:Truck {id: $id})
         SET t.licensePlate = $plate,
             t.driver = $driver`,
        { id: String(truckId), plate: license_plate, driver: driver_name }
      );
    } catch (e) {
      console.warn('Neo4j update truck warning:', e?.message || String(e));
    } finally {
      await session.close();
    }

    return res.json(updated.rows[0]);
  } catch (err) {
    console.error('Update truck error', err);
    return res.status(500).json({ message: 'Failed to update truck' });
  }
}

// DELETE /api/trucks/:id
async function deleteTruck(req, res) {
  const { id } = req.params;
  const truckId = Number(id);
  if (!Number.isFinite(truckId) || truckId <= 0) {
    return res.status(400).json({ message: 'Invalid truck id' });
  }

  try {
    const countRes = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM parcels WHERE truck_id = $1',
      [truckId]
    );
    const cnt = countRes.rows[0]?.cnt ?? 0;
    if (cnt > 0) {
      return res.status(409).json({
        message: 'Cannot delete truck: parcels are assigned to it',
        parcelCount: cnt,
      });
    }

    const deleted = await pool.query('DELETE FROM trucks WHERE id = $1 RETURNING *', [truckId]);
    if (deleted.rows.length === 0) {
      return res.status(404).json({ message: 'Truck not found' });
    }

    // Best-effort: delete Neo4j Truck node
    const session = getSession();
    try {
      await session.run('MATCH (t:Truck {id: $id}) DETACH DELETE t', { id: String(truckId) });
    } catch (e) {
      console.warn('Neo4j delete truck warning:', e?.message || String(e));
    } finally {
      await session.close();
    }

    return res.json({ success: true, deleted: deleted.rows[0] });
  } catch (err) {
    console.error('Delete truck error', err);
    return res.status(500).json({ message: 'Failed to delete truck' });
  }
}
