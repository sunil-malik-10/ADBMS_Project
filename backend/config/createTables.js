const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const pool = require('./postgres');

const createTables = async () => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(`
      CREATE TABLE IF NOT EXISTS warehouses (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        city VARCHAR(100) NOT NULL
      )
    `);
    console.log('Table created: warehouses');

    await client.query(`
      CREATE TABLE IF NOT EXISTS rooms (
        id SERIAL PRIMARY KEY,
        warehouse_id INT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
        room_code VARCHAR(20) NOT NULL,
        room_type VARCHAR(20) NOT NULL CHECK (room_type IN ('normal','fragile','cold','oversized')),
        capacity INT NOT NULL CHECK (capacity > 0),
        current_count INT NOT NULL DEFAULT 0 CHECK (current_count >= 0),
        maintenance BOOLEAN DEFAULT FALSE
      )
    `);

    // Backwards-compatible upgrade for older databases.
    await client.query(`
      ALTER TABLE rooms
      ADD COLUMN IF NOT EXISTS maintenance BOOLEAN DEFAULT FALSE
    `);
    console.log('Table created: rooms');

    await client.query(`
      CREATE TABLE IF NOT EXISTS trucks (
        id SERIAL PRIMARY KEY,
        license_plate VARCHAR(50) NOT NULL,
        driver_name VARCHAR(100) NOT NULL,
        arrival_time TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('Table created: trucks');

    await client.query(`
      CREATE TABLE IF NOT EXISTS parcels (
        id SERIAL PRIMARY KEY,
        tracking_id VARCHAR(50) NOT NULL UNIQUE,
        truck_id INT NOT NULL REFERENCES trucks(id),
        room_id INT NOT NULL REFERENCES rooms(id),
        status VARCHAR(30) NOT NULL DEFAULT 'in_warehouse',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        created_by INT,
        updated_by INT
      )
    `);

    // Backwards-compatible upgrades for older databases.
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()`);
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS created_by INT`);
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS updated_by INT`);
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS receiver_phone VARCHAR(20)`);
    console.log('✅ Table columns added: parcels.receiver_phone');
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS receiver_email VARCHAR(100)`);
    console.log('✅ Table columns added: parcels.receiver_email');
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS receiver_name VARCHAR(100)`);
    console.log('✅ Table columns added: parcels.receiver_name');
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS sender_name VARCHAR(100)`);
    console.log('✅ Table columns added: parcels.sender_name');
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS sender_city VARCHAR(100)`);
    console.log('✅ Table columns added: parcels.sender_city');
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS receiver_city VARCHAR(100)`);
    console.log('✅ Table columns added: parcels.receiver_city');
    await client.query(`UPDATE parcels SET updated_at = created_at WHERE updated_at IS NULL`);
    console.log('Table created: parcels');

    await client.query(`
      CREATE TABLE IF NOT EXISTS staff (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(100) NOT NULL UNIQUE,
        role VARCHAR(30) DEFAULT 'staff'
      )
    `);
    console.log('Table created: staff');

    // TASK 3: Users table for authentication/authorization
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        full_name VARCHAR(100) NOT NULL,
        email VARCHAR(100) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(20) DEFAULT 'customer'
          CHECK (role IN ('admin','staff','customer','rider')),
        phone VARCHAR(20),
        created_at TIMESTAMP DEFAULT NOW(),
        is_active BOOLEAN DEFAULT true
      )
    `);
    console.log('Table created: users');

    await client.query('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check');
    await client.query(`
      ALTER TABLE users
      ADD CONSTRAINT users_role_check
      CHECK (role IN ('admin','staff','customer','rider'))
    `);

    // TASK (Prompt 3): Link parcels to customers.
    // Important: users table must exist before we can add a foreign key.
    await client.query(`ALTER TABLE parcels ADD COLUMN IF NOT EXISTS customer_id INT`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_parcels_receiver_phone ON parcels(receiver_phone)`);
    console.log('✅ Index ready: idx_parcels_receiver_phone');
    await client.query(`CREATE INDEX IF NOT EXISTS idx_parcels_receiver_email ON parcels(receiver_email)`);
    console.log('✅ Index ready: idx_parcels_receiver_email');
    await client.query(`CREATE INDEX IF NOT EXISTS idx_parcels_customer_id ON parcels(customer_id)`);
    console.log('✅ Index ready: idx_parcels_customer_id');
    await client.query(`
      DO $$
      BEGIN
        ALTER TABLE parcels
          ADD CONSTRAINT parcels_customer_id_fkey
          FOREIGN KEY (customer_id)
          REFERENCES users(id);
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END $$;
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS riders (
        id SERIAL PRIMARY KEY,
        user_id INT REFERENCES users(id) ON DELETE CASCADE,
        vehicle_type VARCHAR(20) DEFAULT 'bike'
          CHECK (vehicle_type IN ('bike','car','van')),
        current_status VARCHAR(20) DEFAULT 'available'
          CHECK (current_status IN ('available','on_pickup','off_duty')),
        area_covered VARCHAR(100),
        total_pickups INT DEFAULT 0,
        rating DECIMAL(3,2) DEFAULT 5.00,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('Table created: riders');

    await client.query(`
      CREATE TABLE IF NOT EXISTS pickup_requests (
        id SERIAL PRIMARY KEY,
        pickup_tracking_id VARCHAR(50) UNIQUE NOT NULL,
        customer_id INT REFERENCES users(id),
        sender_name VARCHAR(100) NOT NULL,
        sender_phone VARCHAR(20) NOT NULL,
        pickup_address TEXT NOT NULL,
        pickup_city VARCHAR(100) NOT NULL,
        receiver_name VARCHAR(100) NOT NULL,
        receiver_phone VARCHAR(20) NOT NULL,
        receiver_city VARCHAR(100) NOT NULL,
        receiver_address TEXT NOT NULL,
        parcel_weight DECIMAL(8,2),
        is_fragile BOOLEAN DEFAULT false,
        room_type_needed VARCHAR(20) DEFAULT 'normal'
          CHECK (room_type_needed IN ('normal','fragile','cold','oversized')),
        special_notes TEXT,
        status VARCHAR(30) DEFAULT 'pending'
          CHECK (status IN ('pending','assigned','rider_on_way','picked_up','at_warehouse','cancelled')),
        rider_id INT REFERENCES riders(id),
        preferred_time VARCHAR(50),
        requested_at TIMESTAMP DEFAULT NOW(),
        assigned_at TIMESTAMP,
        pickup_scheduled_at TIMESTAMP,
        picked_up_at TIMESTAMP,
        arrived_warehouse_at TIMESTAMP,
        cancellation_reason TEXT
      )
    `);
    console.log('Table created: pickup_requests');

    await client.query(`
      CREATE TABLE IF NOT EXISTS rider_assignments (
        id SERIAL PRIMARY KEY,
        rider_id INT REFERENCES riders(id),
        pickup_request_id INT REFERENCES pickup_requests(id),
        assigned_at TIMESTAMP DEFAULT NOW(),
        accepted_at TIMESTAMP,
        completed_at TIMESTAMP,
        status VARCHAR(20) DEFAULT 'assigned'
          CHECK (status IN ('assigned','accepted','completed','rejected'))
      )
    `);
    console.log('Table created: rider_assignments');

    await client.query('COMMIT');
    console.log('All tables created successfully 🚀');

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error creating tables:', err);
  } finally {
    client.release();
  }
};

module.exports = { createTables };
// Note: createTables is exported for explicit use (do not auto-run on require)
