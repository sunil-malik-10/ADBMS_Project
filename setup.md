# 📦 ShipTrack — Complete Setup Guide

> A full-stack warehouse & shipment tracking system
> using PostgreSQL, MongoDB, Neo4j, and Ollama AI.

---

## 👥 Project Team

| Roll No | Name |
|---|---|
| 2024-CS-55 | Sunil Romi |
| 2024-CS-190 | Muhammad Umar Javed |
| 2024-CS-221 | Muhammad Hussnain |

---

## ⚙️ Step 1 — Install Required Software

Install all of these before anything else.

### 1. Node.js
- Download: https://nodejs.org
- Choose: LTS version
- After install, verify:
  node --version
  npm --version

### 2. PostgreSQL
- Download: https://www.postgresql.org/download/windows
- During install:
  - Remember the password you set
  - Default port: 5432
  - Default user: postgres
- After install, open pgAdmin to verify

### 3. MongoDB
- Download: https://www.mongodb.com/try/download/community
- Choose: Community Edition → Windows → msi
- Install with default settings
- MongoDB Compass installs automatically (GUI tool)

### 4. Neo4j Desktop
- Download: https://neo4j.com/download
- Install normally
- Open Neo4j Desktop after install:
  1. Click "New Project"
  2. Click "Add Database"
  3. Click "Create Local Database"
  4. Set a password (remember this!)
  5. Click "Start" — wait for green indicator

### 5. Ollama (Local AI)
- Download: https://ollama.ai/download
- Install normally
- After install, open Command Prompt and run:
  ollama pull qwen2.5:0.5b
- Wait for download to complete (about 400MB)
- Verify with:
  ollama list

---

## 📁 Step 2 — Get The Project

If you received a zip file:
1. Extract the zip file
2. You should see folder: adbms-lab-project
3. Open Command Prompt inside that folder

If you are cloning from Git:
  git clone [repository-url]
  cd adbms-lab-project

---

## 🗄️ Step 3 — Create PostgreSQL Database

1. Open pgAdmin (installed with PostgreSQL)
2. On left panel: Servers → PostgreSQL
3. Enter your PostgreSQL password if asked
4. Right click on "Databases"
5. Click "Create" → "Database"
6. Name: shipping_db
7. Click Save

That is all. Tables will be created automatically.

---

## 🔑 Step 4 — Create .env File

In the project root folder, create a new file named exactly:
.env

Copy and paste this content into it:

PORT=3000
PG_USER=postgres
PG_HOST=localhost
PG_DATABASE=shipping_db
PG_PASSWORD=YOUR_POSTGRESQL_PASSWORD_HERE
PG_PORT=5432
MONGO_URI=mongodb://localhost:27017/shipping_system
NEO4J_URI=bolt://localhost:7687
NEO4J_USER=neo4j
NEO4J_PASSWORD=YOUR_NEO4J_PASSWORD_HERE
JWT_SECRET=shiptrack_super_secret_key_2024
OLLAMA_HOST=http://localhost:11434
OLLAMA_MODEL=qwen2.5:0.5b

Replace these two values:
- YOUR_POSTGRESQL_PASSWORD_HERE → password you set during PostgreSQL install
- YOUR_NEO4J_PASSWORD_HERE → password you set when creating Neo4j database

---

## 📦 Step 5 — Install Dependencies

Open Command Prompt in project folder and run:

  npm install

Wait for it to complete.
You will see node_modules folder created.

---

## 🚀 Step 6 — Setup Databases

Make sure these are running first:
- PostgreSQL (runs automatically after install)
- MongoDB (runs automatically after install)
- Neo4j Desktop is open and database is STARTED (green)

Then run:

  npm run seed

You should see:

  ✅ Table created: warehouses
  ✅ Table created: rooms
  ✅ Table created: trucks
  ✅ Table created: parcels
  ✅ Table created: users
  ✅ Table created: riders
  ✅ Table created: pickup_requests
  ✅ Table created: rider_assignments
  ✅ Seeded 3 default users
  ✅ Seeded 2 riders
  ✅ Seeded 3 pickup requests
  ✅ SEED COMPLETE

---

## ▶️ Step 7 — Run The App

You need TWO terminal windows open:

Terminal 1 — Start AI:
  ollama serve

Terminal 2 — Start App:
  npm run dev

You should see in Terminal 2:
  Server running on port 3000
  PostgreSQL connected
  MongoDB connected
  Neo4j connected

---

## 🌐 Step 8 — Open In Browser

Open your browser and go to:
  http://localhost:3000

---

## 🔐 Login Credentials

Use these accounts to test:

| Role | Email | Password |
|---|---|---|
| Admin | admin@shiptrack.com | admin123 |
| Staff | staff@shiptrack.com | staff123 |
| Customer | customer@shiptrack.com | customer123 |
| Rider 1 | rider1@shiptrack.com | rider123 |
| Rider 2 | rider2@shiptrack.com | rider123 |

---

## 🗺️ App Pages

| URL | Who Can Access | Purpose |
|---|---|---|
| /login.html | Everyone | Login page |
| /register.html | Everyone | Register new account |
| /tracking.html | Everyone | Track any parcel |
| /admin/dashboard.html | Admin | Full control panel |
| /staff/dashboard.html | Staff | Operations panel |
| /customer/dashboard.html | Customer | My parcels |
| /rider/dashboard.html | Rider | My assignments |

---

## ❌ Common Errors and Fixes

### Error: Cannot connect to PostgreSQL
Fix:
- Open pgAdmin and make sure server is running
- Check PG_PASSWORD in .env matches your password
- Make sure shipping_db database exists

### Error: Cannot connect to MongoDB
Fix:
- Open Task Manager → Services
- Find MongoDB → Right click → Start
- Or run: net start MongoDB

### Error: Cannot connect to Neo4j
Fix:
- Open Neo4j Desktop
- Click Start on your database
- Wait for green indicator
- Make sure NEO4J_PASSWORD in .env is correct

### Error: npm install fails
Fix:
- Make sure Node.js is installed
- Run: node --version (should show version number)
- Delete node_modules folder and run npm install again

### Error: Ollama not working
Fix:
- Make sure ollama serve is running in Terminal 1
- Run: ollama list (should show qwen2.5:0.5b)
- If model missing: ollama pull qwen2.5:0.5b
- App still works without Ollama (AI uses fallback)

### Error: Port 3000 already in use
Fix:
- Open .env file
- Change PORT=3000 to PORT=3001
- Open app at http://localhost:3001

---

## ✅ Verify Everything Works

Run this command to check all databases:

  npm run verify

Expected output:
  ✅ VERIFY PASSED

---

## 🗃️ Database Overview

| Database | Purpose | Tool to View |
|---|---|---|
| PostgreSQL | Users, parcels, trucks, rooms, riders | pgAdmin |
| MongoDB | Parcel details, delivery attempts | MongoDB Compass |
| Neo4j | Parcel journey graphs | Neo4j Browser (localhost:7474) |

---

## 📋 All Commands

| Command | Purpose |
|---|---|
| npm install | Install all packages |
| npm run seed | Setup database with sample data |
| npm run dev | Start development server |
| npm start | Start production server |
| npm run verify | Test all features |
| ollama serve | Start AI service |
| ollama pull qwen2.5:0.5b | Download AI model |

---

## 📁 Project Structure

adbms-lab-project/
  backend/
    config/
      createTables.js
      mongo.js
      neo4j.js
      postgres.js
      runCreateTables.js
    controllers/
      adminController.js
      aiController.js
      authController.js
      customerController.js
      parcelsController.js
      pickupController.js
      reportsController.js
      ridersController.js
      trackingController.js
      trucksController.js
      warehouseController.js
    middleware/
      auth.js
    models/
      ParcelDetail.js
    routes/
      admin.js
      ai.js
      auth.js
      customer.js
      health.js
      parcels.js
      pickups.js
      reports.js
      riders.js
      tracking.js
      trucks.js
      warehouse.js
    services/
      ollamaService.js
    server.js
  frontend/
    admin/
    customer/
    rider/
    staff/
    css/
    js/
    shared/
    login.html
    register.html
    tracking.html
  .env
  package.json
  seed.js
  verify.js
  README.md
