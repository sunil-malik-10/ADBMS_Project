const { getSession } = require('../config/neo4j');
const pool = require('../config/postgres');
const ParcelDetail = require('../models/ParcelDetail');

const pushUniqueStop = (journey, item) => {
  const key = `${item.type}::${item.stop}`;
  if (!journey.__seen) journey.__seen = new Set();
  if (journey.__seen.has(key)) return;
  journey.__seen.add(key);
  journey.push(item);
};

/**
 * getFullJourney (GET /api/tracking/:tracking_id)
 * - PostgreSQL: source-of-truth for parcel status + timestamps.
 * - MongoDB: stores sender/receiver + flexible extra details + deliveryAttempts.
 * - Neo4j: represents the parcel's journey as connected nodes/relationships.
 */
const getFullJourney = async (req, res) => {
  const { tracking_id } = req.params;

  if (!tracking_id) {
    return res.status(400).json({ success: false, message: 'tracking_id is required' });
  }

  let pgParcelRow;
  let mongoDoc;
  let journey = [];

  // Step 1 — PostgreSQL: get parcel status and basic info
  try {
    const pgRes = await pool.query(
      `SELECT tracking_id, status, created_at, updated_at, customer_id
       FROM parcels
       WHERE tracking_id = $1`,
      [tracking_id]
    );

    if (pgRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Parcel not found' });
    }

    pgParcelRow = pgRes.rows[0];
  } catch (err) {
    console.error('PostgreSQL error', err);
    return res.status(500).json({ success: false, message: 'PostgreSQL error' });
  }

  // Step 2 — MongoDB: get sender, receiver, delivery_attempts
  try {
    mongoDoc = await ParcelDetail.findOne({ trackingId: tracking_id }).lean();
  } catch (err) {
    console.error('MongoDB error', err);
    return res.status(500).json({ success: false, message: 'MongoDB error' });
  }

  const details = {
    sender: mongoDoc
      ? { name: mongoDoc.senderName, city: mongoDoc.senderCity }
      : null,
    receiver: mongoDoc
      ? {
          name: mongoDoc.receiverName,
          city: mongoDoc.receiverCity,
          phone: mongoDoc.receiverPhone,
          address: mongoDoc.receiverAddress,
        }
      : null,
    weight: mongoDoc ? mongoDoc.weightKg : null,
    isFragile: mongoDoc ? mongoDoc.isFragile : null,
    specialNotes: mongoDoc ? mongoDoc.specialNotes : null,
  };

  const deliveryAttempts = mongoDoc?.deliveryAttempts || mongoDoc?.delivery_attempts || [];

  // Step 3 — Neo4j query
  // Deterministic journey query: fetch known linked entities in stable order.
  // Supports both tracking_id and trackingId properties.
  const session = getSession();
  try {
    const cypher = `
      MATCH (p:Parcel)
      WHERE p.trackingId = $trackingId OR p.tracking_id = $trackingId
      OPTIONAL MATCH (p)-[:ORIGINATED_IN|FROM]->(origin:City)
      OPTIONAL MATCH (p)-[:CURRENTLY_IN|STORED_IN]->(room:Room)
      OPTIONAL MATCH (room)-[:IN_WAREHOUSE]->(wh:Warehouse)
      OPTIONAL MATCH (p)-[:TRANSPORTED_BY]->(truck:Truck)
      OPTIONAL MATCH (p)-[:DESTINED_FOR|TO]->(dest:City)
      RETURN origin, wh, room, truck, dest
      LIMIT 1
    `;

    const result = await session.run(cypher, { trackingId: tracking_id });
    const rec = result.records[0];

    // Pull ordered status events (if any). This is the most reliable ordering.
    const updatesResult = await session.run(
      `
        MATCH (p:Parcel)
        WHERE p.trackingId = $trackingId OR p.tracking_id = $trackingId
        OPTIONAL MATCH (p)-[:HAD_STATUS_UPDATE]->(e:StatusUpdate)-[:OCCURRED_AT]->(loc)
        WITH e, loc
        ORDER BY e.timestamp
        RETURN e.status AS status, e.timestamp AS timestamp, loc.name AS location, loc.type AS locationType
      `,
      { trackingId: tracking_id }
    );
    const statusUpdates = updatesResult.records
      .map((r) => ({
        status: r.get('status'),
        timestamp: r.get('timestamp') ? String(r.get('timestamp')) : null,
        location: r.get('location'),
        locationType: r.get('locationType'),
      }))
      .filter((e) => e.status && e.location);

    const eventsResult = await session.run(
      `
        MATCH (p:Parcel)
        WHERE p.trackingId = $trackingId OR p.tracking_id = $trackingId
        OPTIONAL MATCH (p)-[:STATUS_CHANGED]->(e:StatusEvent)
        WITH e
        ORDER BY e.timestamp
        RETURN e.status AS status, e.timestamp AS timestamp, e.note AS note
      `,
      { trackingId: tracking_id }
    );
    const statusEvents = eventsResult.records
      .map((r) => ({
        status: r.get('status'),
        timestamp: r.get('timestamp') ? String(r.get('timestamp')) : null,
        note: r.get('note') ? String(r.get('note')) : '',
      }))
      .filter((e) => e.status);

    // Step 4 — Format journey as array (ordered)
    const senderCity = mongoDoc?.senderCity || rec?.get('origin')?.properties?.name;
    const receiverCity = mongoDoc?.receiverCity || rec?.get('dest')?.properties?.name;
    const createdAt = pgParcelRow.created_at;
    const lastUpdatedAt = pgParcelRow.updated_at || pgParcelRow.created_at;

    if (senderCity) {
      pushUniqueStop(journey, {
        stop: senderCity,
        type: 'city',
        event: 'Shipped from',
        timestamp: createdAt,
      });
    }

    if (statusUpdates.length > 0) {
      statusUpdates.forEach((e) => {
        const t = e.locationType ? String(e.locationType) : 'location';
        pushUniqueStop(journey, {
          stop: String(e.location),
          type: t,
          event: `Status: ${String(e.status)}`,
          timestamp: e.timestamp || lastUpdatedAt,
        });
      });
    } else if (statusEvents.length > 0) {
      // Newer status events (Prompt 2) may not include location; still surface status progression.
      statusEvents.forEach((e) => {
        pushUniqueStop(journey, {
          stop: `Status ${String(e.status)}`,
          type: 'status',
          event: `Status: ${String(e.status)}`,
          timestamp: e.timestamp || lastUpdatedAt,
        });
      });
    }

    // Add structural nodes that are useful UI context even when no events exist.
    const whNode = rec?.get('wh');
    if (whNode?.properties?.name) {
      pushUniqueStop(journey, {
        stop: String(whNode.properties.name),
        type: 'warehouse',
        event: 'Received at',
        timestamp: createdAt,
      });
    }

    const roomNode = rec?.get('room');
    if (roomNode?.properties) {
      const code = roomNode.properties.code || roomNode.properties.room_code;
      if (code) {
        pushUniqueStop(journey, {
          stop: `Room ${String(code)}`,
          type: 'room',
          event: 'Stored in',
          timestamp: createdAt,
        });
      }
    }

    const truckNode = rec?.get('truck');
    if (truckNode?.properties) {
      const plate = truckNode.properties.licensePlate || truckNode.properties.license_plate || truckNode.properties.plate;
      if (plate) {
        pushUniqueStop(journey, {
          stop: `Truck ${String(plate)}`,
          type: 'truck',
          event: 'Loaded on',
          timestamp: lastUpdatedAt,
        });
      }
    }

    if (receiverCity) {
      pushUniqueStop(journey, {
        stop: receiverCity,
        type: 'city',
        event: 'Arrived at',
        timestamp: lastUpdatedAt,
      });
    }
    if (mongoDoc?.receiverName && mongoDoc?.receiverCity) {
      pushUniqueStop(journey, {
        stop: `${mongoDoc.receiverName}, ${mongoDoc.receiverCity}`,
        type: 'customer',
        event: 'Delivered to',
        timestamp: lastUpdatedAt,
      });
    }
  } catch (err) {
    console.error('Neo4j error', err);
    // If Neo4j fails, still return parcel + details + attempts with an empty journey.
    journey = [];
  } finally {
    await session.close();
  }

  // Remove internal seen-set if present.
  if (journey.__seen) delete journey.__seen;

  // Step 5 — Return combined
  return res.json({
    claimed: Boolean(pgParcelRow.customer_id),
    // New, frontend-friendly shape
    status: pgParcelRow.status,
    sender: details.sender,
    receiver: details.receiver,
    timeline: journey,
    attempts: deliveryAttempts,
    // Also keep the richer shape for other consumers
    parcel: {
      trackingId: pgParcelRow.tracking_id,
      status: pgParcelRow.status,
      createdAt: pgParcelRow.created_at,
      updatedAt: pgParcelRow.updated_at,
    },
    details,
    journey,
    deliveryAttempts,
  });
};

module.exports = {
  getFullJourney,
};
