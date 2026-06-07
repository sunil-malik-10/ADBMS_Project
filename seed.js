const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const pool = require('./backend/config/postgres');
const mongoose = require('mongoose');
const { driver, getSession } = require('./backend/config/neo4j');
const { createTables } = require('./backend/config/createTables');
const ParcelDetail = require('./backend/models/ParcelDetail');
const bcrypt = require('bcryptjs');

async function seed() {
  try {
    console.log('\n=== STARTING SEED PROCESS ===\n');

    // STEP 1: Create Tables
    console.log('STEP 1: Creating database tables...');
    await createTables();
    console.log('✓ Tables created successfully\n');

    // STEP 2: Insert warehouses, rooms, and trucks
    console.log('STEP 2: Inserting warehouses, rooms, and trucks...');
    
    const client = await pool.connect();
    try {
      // Clear existing relational data so the seed can be re-run safely
      await client.query(
        'TRUNCATE TABLE rider_assignments, pickup_requests, riders, parcels, rooms, trucks, warehouses, users RESTART IDENTITY CASCADE'
      );

      // Insert warehouses
      const warehouseRes = await client.query(
        'INSERT INTO warehouses (name, city) VALUES ($1, $2), ($3, $4) RETURNING id, name, city',
        ['LHR Warehouse', 'Lahore', 'KHI Warehouse', 'Karachi']
      );
      const warehouses = warehouseRes.rows;
      console.log('✓ Inserted 2 warehouses:', warehouses.map(w => `${w.name} (${w.city})`).join(', '));

      // Insert rooms
      const roomTypes = ['normal', 'normal', 'normal', 'fragile', 'fragile', 'cold', 'cold', 'oversized'];
      const roomCodes = ['A1', 'A2', 'A3', 'B1', 'B2', 'C1', 'C2', 'D1'];
      const roomInserts = [];
      
      for (let i = 0; i < roomCodes.length; i++) {
        const warehouseId = warehouses[i % 2].id;
        const roomCode = `${warehouses[i % 2].name.split(' ')[0]}-${roomCodes[i]}`;
        roomInserts.push([warehouseId, roomCode, roomTypes[i], 20, 0]);
      }

      const roomRes = await client.query(
        `INSERT INTO rooms (warehouse_id, room_code, room_type, capacity, current_count) 
         VALUES ${roomInserts.map((_, idx) => `($${idx * 5 + 1}, $${idx * 5 + 2}, $${idx * 5 + 3}, $${idx * 5 + 4}, $${idx * 5 + 5})`).join(', ')}
         RETURNING id, room_code, room_type`,
        roomInserts.flat()
      );
      const rooms = roomRes.rows;
      console.log(`✓ Inserted ${rooms.length} rooms across warehouses`);

      // Insert trucks
      const truckData = [
        { plate: 'LHR-1234', driver: 'Ahmed Khan' },
        { plate: 'KHI-5678', driver: 'Hassan Ali' },
        { plate: 'ISL-9012', driver: 'Muhammad Usman' }
      ];
      
      const truckRes = await client.query(
        `INSERT INTO trucks (license_plate, driver_name) VALUES 
         ($1, $2), ($3, $4), ($5, $6) RETURNING id, license_plate, driver_name`,
        [truckData[0].plate, truckData[0].driver, truckData[1].plate, truckData[1].driver, truckData[2].plate, truckData[2].driver]
      );
      const trucks = truckRes.rows;
      console.log('✓ Inserted 3 trucks:', trucks.map(t => `${t.license_plate} (${t.driver_name})`).join(', '));

      // TASK 8: Seed default users
      console.log('\nTASK 8: Seeding default users (admin/staff/customer)...');
      const defaults = [
        { full_name: 'ShipTrack Admin', email: 'admin@shiptrack.com', password: 'admin123', role: 'admin', phone: '0300-0000000' },
        { full_name: 'ShipTrack Staff', email: 'staff@shiptrack.com', password: 'staff123', role: 'staff', phone: '0300-0000001' },
        { full_name: 'ShipTrack Customer', email: 'customer@shiptrack.com', password: 'customer123', role: 'customer', phone: '0300-1234567' },
      ];

      for (const u of defaults) {
        const password_hash = await bcrypt.hash(u.password, 10);
        await client.query(
          `INSERT INTO users (full_name, email, password_hash, role, phone, is_active)
           VALUES ($1, $2, $3, $4, $5, TRUE)
           ON CONFLICT (email)
           DO UPDATE SET
             full_name = EXCLUDED.full_name,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             phone = EXCLUDED.phone,
             is_active = TRUE`,
          [u.full_name, u.email, password_hash, u.role, u.phone]
        );
      }
      console.log('✓ Seeded 3 default users');

      console.log('\nSTEP: Seeding 2 default riders...');
      const riderDefaults = [
        {
          full_name: 'Rider Ahmed',
          email: 'rider1@shiptrack.com',
          password: 'rider123',
          phone: '0300-1111111',
          vehicle_type: 'bike',
          area_covered: 'Lahore',
        },
        {
          full_name: 'Rider Hassan',
          email: 'rider2@shiptrack.com',
          password: 'rider123',
          phone: '0300-2222222',
          vehicle_type: 'bike',
          area_covered: 'Karachi',
        },
      ];

      for (const rider of riderDefaults) {
        const password_hash = await bcrypt.hash(rider.password, 10);
        const userRes = await client.query(
          `INSERT INTO users (full_name, email, password_hash, role, phone, is_active)
           VALUES ($1, $2, $3, 'rider', $4, TRUE)
           ON CONFLICT (email)
           DO UPDATE SET
             full_name = EXCLUDED.full_name,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             phone = EXCLUDED.phone,
             is_active = TRUE
           RETURNING id`,
          [rider.full_name, rider.email, password_hash, rider.phone]
        );

        await client.query(
          `INSERT INTO riders (user_id, vehicle_type, area_covered, current_status)
           VALUES ($1, $2, $3, 'available')`,
          [userRes.rows[0].id, rider.vehicle_type, rider.area_covered]
        );
      }
      console.log('âœ“ Seeded 2 riders');

      const customerUserRes = await client.query('SELECT id FROM users WHERE email = $1 LIMIT 1', [
        'customer@shiptrack.com',
      ]);
      const customerUserId = customerUserRes.rows[0]?.id ?? null;

      const riderRes = await client.query(
        `SELECT r.id, u.email
         FROM riders r
         JOIN users u ON u.id = r.user_id
         WHERE u.email IN ('rider1@shiptrack.com', 'rider2@shiptrack.com')
         ORDER BY u.email`
      );
      const rider1Id = riderRes.rows.find((r) => r.email === 'rider1@shiptrack.com')?.id || null;
      const rider2Id = riderRes.rows.find((r) => r.email === 'rider2@shiptrack.com')?.id || null;

      console.log('\nSTEP: Seeding 3 pickup requests...');
      const pickupRows = [
        [
          'PKT-PICKUP-2024-00001',
          customerUserId,
          'Fatima Khan',
          '0300-1234567',
          'House 12, Model Town',
          'Lahore',
          'Ali Ahmed',
          '0301-1234567',
          'Karachi',
          'Office 8, Clifton',
          2.5,
          true,
          'fragile',
          'Glass items for pickup',
          'pending',
          null,
          'Morning',
          null,
          null,
        ],
        [
          'PKT-PICKUP-2024-00002',
          customerUserId,
          'Hassan Malik',
          '0321-9876543',
          'Block B, Johar Town',
          'Lahore',
          'Zainab Hussain',
          '0322-9876543',
          'Islamabad',
          'Blue Area, Islamabad',
          5.0,
          false,
          'normal',
          'Assigned pickup sample',
          'assigned',
          rider1Id,
          'Afternoon',
          new Date(),
          null,
        ],
        [
          'PKT-PICKUP-2024-00003',
          customerUserId,
          'Muhammad Tariq',
          '0333-5555555',
          'Gulshan-e-Iqbal',
          'Karachi',
          'Saira Akhtar',
          '0334-5555555',
          'Lahore',
          'DHA Phase 5, Lahore',
          1.2,
          false,
          'normal',
          'Picked up sample',
          'picked_up',
          rider2Id,
          'Evening',
          new Date(),
          new Date(),
        ],
      ];

      await client.query(
        `INSERT INTO pickup_requests (
          pickup_tracking_id, customer_id, sender_name, sender_phone,
          pickup_address, pickup_city, receiver_name, receiver_phone,
          receiver_city, receiver_address, parcel_weight, is_fragile,
          room_type_needed, special_notes, status, rider_id, preferred_time,
          assigned_at, picked_up_at
        )
        VALUES ${pickupRows.map((_, idx) => {
          const base = idx * 19;
          return `(${Array.from({ length: 19 }, (_, i) => `$${base + i + 1}`).join(', ')})`;
        }).join(', ')}`,
        pickupRows.flat()
      );

      const assignedPickupRes = await client.query(
        `SELECT id, rider_id, status
         FROM pickup_requests
         WHERE rider_id IS NOT NULL`
      );
      for (const pickup of assignedPickupRes.rows) {
        await client.query(
          `INSERT INTO rider_assignments (rider_id, pickup_request_id, accepted_at, completed_at, status)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            pickup.rider_id,
            pickup.id,
            pickup.status === 'picked_up' ? new Date() : null,
            pickup.status === 'picked_up' ? new Date() : null,
            pickup.status === 'picked_up' ? 'completed' : 'assigned',
          ]
        );
      }
      console.log('âœ“ Seeded 3 pickup requests');

      // STEP 3: Insert parcels
      console.log('\nSTEP 3: Inserting 10 parcels into PostgreSQL...');
      
      const statuses = ['in_warehouse', 'in_warehouse', 'in_warehouse', 'in_warehouse', 'in_warehouse', 'in_transit', 'in_transit', 'in_transit', 'delivered', 'delivered'];
      const seededParcelContacts = [
        { senderName: 'Fatima Khan', senderCity: 'Islamabad', receiverName: 'ShipTrack Customer', receiverCity: 'Lahore', receiverPhone: '0300-1234567', receiverEmail: 'customer@shiptrack.com' },
        { senderName: 'Hassan Malik', senderCity: 'Karachi', receiverName: 'ShipTrack Customer', receiverCity: 'Peshawar', receiverPhone: '0300-1234567', receiverEmail: 'customer@shiptrack.com' },
        { senderName: 'Muhammad Tariq', senderCity: 'Lahore', receiverName: 'ShipTrack Customer', receiverCity: 'Karachi', receiverPhone: '0300-1234567', receiverEmail: 'customer@shiptrack.com' },
        { senderName: 'Rabia Nasir', senderCity: 'Peshawar', receiverName: 'ShipTrack Customer', receiverCity: 'Islamabad', receiverPhone: '0300-1234567', receiverEmail: 'customer@shiptrack.com' },
        { senderName: 'Sana Chaudhry', senderCity: 'Lahore', receiverName: 'ShipTrack Customer', receiverCity: 'Karachi', receiverPhone: '0300-1234567', receiverEmail: 'customer@shiptrack.com' },
        { senderName: 'Omar Farooq', senderCity: 'Karachi', receiverName: 'Ayesha Malik', receiverCity: 'Lahore', receiverPhone: '0300-3333333', receiverEmail: 'ayesha.unlinked@example.com' },
        { senderName: 'Nida Mirza', senderCity: 'Islamabad', receiverName: 'Bilal Hassan', receiverCity: 'Peshawar', receiverPhone: '0333-8888888', receiverEmail: 'bilal.unlinked@example.com' },
        { senderName: 'Junaid Ali', senderCity: 'Peshawar', receiverName: 'Mahira Khan', receiverCity: 'Karachi', receiverPhone: '0321-4444444', receiverEmail: 'mahira.unlinked@example.com' },
        { senderName: 'Amina Pasha', senderCity: 'Karachi', receiverName: 'Faisal Raza', receiverCity: 'Islamabad', receiverPhone: '0312-6666666', receiverEmail: 'faisal.unlinked@example.com' },
        { senderName: 'Khalid Naseem', senderCity: 'Lahore', receiverName: 'Maryam Riaz', receiverCity: 'Peshawar', receiverPhone: '0345-9999999', receiverEmail: 'maryam.unlinked@example.com' },
      ];
      const parcelInserts = [];
      
      for (let i = 1; i <= 10; i++) {
        const trackingId = `PKT-2024-${String(i).padStart(5, '0')}`;
        const roomId = rooms[i % rooms.length].id;
        const truckId = trucks[i % trucks.length].id;
        const status = statuses[i - 1];
        const customerId = i <= 5 ? customerUserId : null;
        const contact = seededParcelContacts[i - 1];
        parcelInserts.push([
          trackingId,
          truckId,
          roomId,
          status,
          customerId,
          contact.receiverPhone,
          contact.receiverEmail,
          contact.receiverName,
          contact.senderName,
          contact.senderCity,
          contact.receiverCity,
        ]);
      }

      const parcelRes = await client.query(
        `INSERT INTO parcels (
           tracking_id, truck_id, room_id, status, customer_id,
           receiver_phone, receiver_email, receiver_name,
           sender_name, sender_city, receiver_city
         ) VALUES 
         ${parcelInserts.map((_, idx) => {
           const base = idx * 11;
           return `(${Array.from({ length: 11 }, (_, i) => `$${base + i + 1}`).join(', ')})`;
         }).join(', ')}
         RETURNING id, tracking_id, status`,
        parcelInserts.flat()
      );
      const parcels = parcelRes.rows;
      console.log(`✓ Inserted 10 parcels (${statuses.filter(s => s === 'in_warehouse').length} in_warehouse, ${statuses.filter(s => s === 'in_transit').length} in_transit, ${statuses.filter(s => s === 'delivered').length} delivered)`);

      // Keep room current_count consistent with parcels that still occupy rooms
      await client.query(
        `UPDATE rooms r
         SET current_count = (
           SELECT COUNT(*)::int
           FROM parcels p
           WHERE p.room_id = r.id
             AND p.status NOT IN ('delivered', 'failed', 'returned')
         )`
      );

      const linkingCheck = await client.query(
        `SELECT
           COUNT(*)::int as total,
           COUNT(customer_id)::int as linked,
           (COUNT(*) - COUNT(customer_id))::int as unlinked
         FROM parcels`
      );
      if (linkingCheck.rows[0].total === 10 && linkingCheck.rows[0].linked === 5 && linkingCheck.rows[0].unlinked === 5) {
        console.log('✅ Parcel linking verified: 5 linked, 5 unlinked');
        console.log('✅ Parcel linking verified: 5 linked to customer account, 5 unlinked (track by ID only)');
      } else {
        console.log('⚠️ Parcel linking check:', linkingCheck.rows[0]);
      }

    } finally {
      client.release();
    }

    // STEP 4: Insert parcel details into MongoDB
    console.log('\nSTEP 4: Inserting parcel details into MongoDB...');
    
    await mongoose.connect(process.env.MONGO_URI);
    
    const parcelDetailsData = [
      {
        trackingId: 'PKT-2024-00001',
        senderName: 'Fatima Khan',
        senderCity: 'Islamabad',
        receiverName: 'ShipTrack Customer',
        receiverCity: 'Lahore',
        receiverPhone: '0300-1234567',
        receiverEmail: 'customer@shiptrack.com',
        receiverAddress: '123 Main Street, Lahore',
        weightKg: 2.5,
        isFragile: true,
        specialNotes: 'Handle with care - glass items',
        deliveryAttempts: []
      },
      {
        trackingId: 'PKT-2024-00002',
        senderName: 'Hassan Malik',
        senderCity: 'Karachi',
        receiverName: 'ShipTrack Customer',
        receiverCity: 'Peshawar',
        receiverPhone: '0300-1234567',
        receiverEmail: 'customer@shiptrack.com',
        receiverAddress: '456 Boulevard, Peshawar',
        weightKg: 5.0,
        isFragile: false,
        specialNotes: 'Fragile electronics - books and documents',
        deliveryAttempts: []
      },
      {
        trackingId: 'PKT-2024-00003',
        senderName: 'Muhammad Tariq',
        senderCity: 'Lahore',
        receiverName: 'ShipTrack Customer',
        receiverCity: 'Karachi',
        receiverPhone: '0300-1234567',
        receiverEmail: 'customer@shiptrack.com',
        receiverAddress: '789 Ocean Street, Karachi',
        weightKg: 1.2,
        isFragile: true,
        specialNotes: 'Urgent delivery - ceramics',
        deliveryAttempts: [
          { attemptAt: new Date('2024-01-15T10:00:00'), status: 'failed', notes: 'Address not found' },
          { attemptAt: new Date('2024-01-15T14:30:00'), status: 'failed', notes: 'Receiver not available' }
        ]
      },
      {
        trackingId: 'PKT-2024-00004',
        senderName: 'Rabia Nasir',
        senderCity: 'Peshawar',
        receiverName: 'ShipTrack Customer',
        receiverCity: 'Islamabad',
        receiverPhone: '0300-1234567',
        receiverEmail: 'customer@shiptrack.com',
        receiverAddress: '321 Capitol Road, Islamabad',
        weightKg: 3.8,
        isFragile: false,
        specialNotes: 'Clothing and textiles',
        deliveryAttempts: []
      },
      {
        trackingId: 'PKT-2024-00005',
        senderName: 'Sana Chaudhry',
        senderCity: 'Lahore',
        receiverName: 'ShipTrack Customer',
        receiverCity: 'Karachi',
        receiverPhone: '0300-1234567',
        receiverEmail: 'customer@shiptrack.com',
        receiverAddress: '654 Harbor Lane, Karachi',
        weightKg: 0.8,
        isFragile: true,
        specialNotes: 'Jewelry - handle with extreme care',
        deliveryAttempts: []
      },
      {
        trackingId: 'PKT-2024-00006',
        senderName: 'Omar Farooq',
        senderCity: 'Karachi',
        receiverName: 'Ayesha Malik',
        receiverCity: 'Lahore',
        receiverPhone: '0300-3333333',
        receiverEmail: 'ayesha.unlinked@example.com',
        receiverAddress: '987 Garden Road, Lahore',
        weightKg: 4.2,
        isFragile: false,
        specialNotes: 'General merchandise',
        deliveryAttempts: []
      },
      {
        trackingId: 'PKT-2024-00007',
        senderName: 'Nida Mirza',
        senderCity: 'Islamabad',
        receiverName: 'Bilal Hassan',
        receiverCity: 'Peshawar',
        receiverPhone: '0333-8888888',
        receiverEmail: 'bilal.unlinked@example.com',
        receiverAddress: '111 Mountain View, Peshawar',
        weightKg: 2.1,
        isFragile: false,
        specialNotes: 'Office supplies and stationery',
        deliveryAttempts: []
      },
      {
        trackingId: 'PKT-2024-00008',
        senderName: 'Junaid Ali',
        senderCity: 'Peshawar',
        receiverName: 'Mahira Khan',
        receiverCity: 'Karachi',
        receiverPhone: '0321-4444444',
        receiverEmail: 'mahira.unlinked@example.com',
        receiverAddress: '222 Riverside, Karachi',
        weightKg: 6.5,
        isFragile: false,
        specialNotes: 'Heavy machinery parts',
        deliveryAttempts: [
          { attemptAt: new Date('2024-01-16T09:00:00'), status: 'failed', notes: 'Recipient refused' }
        ]
      },
      {
        trackingId: 'PKT-2024-00009',
        senderName: 'Amina Pasha',
        senderCity: 'Karachi',
        receiverName: 'Faisal Raza',
        receiverCity: 'Islamabad',
        receiverPhone: '0312-6666666',
        receiverEmail: 'faisal.unlinked@example.com',
        receiverAddress: '333 Downtown, Islamabad',
        weightKg: 1.5,
        isFragile: true,
        specialNotes: 'Cosmetics and perfumes',
        deliveryAttempts: []
      },
      {
        trackingId: 'PKT-2024-00010',
        senderName: 'Khalid Naseem',
        senderCity: 'Lahore',
        receiverName: 'Maryam Riaz',
        receiverCity: 'Peshawar',
        receiverPhone: '0345-9999999',
        receiverEmail: 'maryam.unlinked@example.com',
        receiverAddress: '444 Valley Road, Peshawar',
        weightKg: 3.3,
        isFragile: false,
        specialNotes: 'Food items and groceries',
        deliveryAttempts: []
      }
    ];

    await ParcelDetail.deleteMany({});
    await ParcelDetail.insertMany(parcelDetailsData);
    console.log(`✓ Inserted ${parcelDetailsData.length} parcel details with 2 having delivery attempts`);

    // STEP 5: Create Neo4j nodes and relationships
    console.log('\nSTEP 5: Creating Neo4j nodes and relationships...');
    
    const session = getSession();
    
    try {
      // Clear Neo4j graph so seed is re-runnable
      await session.run(
        `MATCH (n) WHERE n:Parcel OR n:City OR n:Warehouse OR n:Room OR n:Truck OR n:Location OR n:StatusUpdate DETACH DELETE n`
      );

      // Create city nodes
      await session.run(
        `MERGE (c:City {name: $city})`,
        { city: 'Lahore' }
      );
      await session.run(
        `MERGE (c:City {name: $city})`,
        { city: 'Karachi' }
      );
      await session.run(
        `MERGE (c:City {name: $city})`,
        { city: 'Islamabad' }
      );
      await session.run(
        `MERGE (c:City {name: $city})`,
        { city: 'Peshawar' }
      );
      console.log('✓ Created 4 city nodes');

      // Create warehouse nodes
      const warehouseRes2 = await pool.query('SELECT id, name, city FROM warehouses');
      for (const wh of warehouseRes2.rows) {
        await session.run(
          `MERGE (w:Warehouse {id: $id})
           SET w.name = $name, w.city = $city
           MERGE (c:City {name: $city})
           MERGE (w)-[:LOCATED_IN]->(c)`,
          { id: wh.id.toString(), name: wh.name, city: wh.city }
        );
      }
      console.log('✓ Created warehouse nodes and relationships');

      // Create room nodes
      const roomRes2 = await pool.query('SELECT id, room_code, room_type, warehouse_id FROM rooms');
      for (const room of roomRes2.rows) {
        await session.run(
          `MERGE (r:Room {id: $id})
           SET r.code = $code, r.type = $type
           MERGE (w:Warehouse {id: $warehouse_id})
           MERGE (r)-[:IN_WAREHOUSE]->(w)`,
          { id: room.id.toString(), code: room.room_code, type: room.room_type, warehouse_id: room.warehouse_id.toString() }
        );
      }
      console.log('✓ Created room nodes');

      // Create parcel nodes and journey chains
      const parcelRes2 = await pool.query(`
        SELECT p.id, p.tracking_id, p.status,
               r.id AS room_id, r.room_code,
               t.id AS truck_id, t.driver_name, t.license_plate
        FROM parcels p
        LEFT JOIN rooms r ON p.room_id = r.id
        LEFT JOIN trucks t ON p.truck_id = t.id
      `);

      for (const parcel of parcelRes2.rows) {
        const trackingId = parcel.tracking_id;
        const status = parcel.status;
        
        // Create parcel node
        await session.run(
          `MERGE (p:Parcel {trackingId: $trackingId})
           SET p.status = $status`,
          { trackingId, status }
        );

        // Find sender and receiver cities from MongoDB
        const detail = await ParcelDetail.findOne({ trackingId });
        if (detail) {
          // Create relationship to sender city
          await session.run(
            `MERGE (p:Parcel {trackingId: $trackingId})
             MERGE (c:City {name: $city})
             MERGE (p)-[:FROM]->(c)`,
            { trackingId, city: detail.senderCity }
          );

          // Create relationship to receiver city
          await session.run(
            `MERGE (p:Parcel {trackingId: $trackingId})
             MERGE (c:City {name: $city})
             MERGE (p)-[:TO]->(c)`,
            { trackingId, city: detail.receiverCity }
          );

          // Create journey chain
          if (parcel.room_code) {
            await session.run(
              `MERGE (p:Parcel {trackingId: $trackingId})
               MERGE (r:Room {id: $roomId})
               SET r.code = $roomCode
               MERGE (p)-[:STORED_IN]->(r)`,
              { trackingId, roomId: parcel.room_id.toString(), roomCode: parcel.room_code }
            );
          }

          if (parcel.license_plate) {
            await session.run(
              `MERGE (p:Parcel {trackingId: $trackingId})
               MERGE (t:Truck {id: $truckId})
               SET t.licensePlate = $plate,
                   t.driver = $driver
               MERGE (p)-[:TRANSPORTED_BY]->(t)`,
              {
                trackingId,
                truckId: parcel.truck_id.toString(),
                plate: parcel.license_plate,
                driver: parcel.driver_name,
              }
            );
          }
        }
      }
      console.log('✓ Created 10 parcel nodes with full journey chains');

    } finally {
      await session.close();
    }

    // STEP 6: Complete
    console.log('\n=== SEED COMPLETE! ===\n');
    console.log('✓ All databases populated successfully');
    console.log('✓ PostgreSQL: 2 warehouses, 8 rooms, 3 trucks, 10 parcels');
    console.log('✓ MongoDB: 10 parcel details with 2 delivery attempts');
    console.log('✓ Neo4j: 4 cities, 2 warehouses, 8 rooms, 10 parcels with relationships\n');

    await mongoose.disconnect();
    await driver.close();
    process.exit(0);

  } catch (err) {
    console.error('❌ SEED ERROR:', err.message);
    console.error(err);
    process.exit(1);
  }
}

seed();
