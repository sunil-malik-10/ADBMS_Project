# 📦 ShipTrack — Intelligent Warehouse Management

## What is ShipTrack?
ShipTrack is a full-stack warehouse and parcel management system for logistics teams. It handles parcel intake, truck arrivals, warehouse room allocation, customer shipment tracking, admin analytics, PDF reporting, and role-based dashboards in one application.

The system is designed for both operations staff and customers. Admins can manage parcels, rooms, trucks, users, reports, and AI insights, while customers can view their own parcels, track shipments, update their profile, and ask the AI assistant about their shipment status.

## Why 3 Databases?
PostgreSQL stores the core transactional data: users, parcels, trucks, warehouses, rooms, ownership, statuses, and audit fields. It is the source of truth for reliable relational operations and protected API workflows.

MongoDB stores flexible parcel details such as sender/receiver information, package notes, fragility, delivery attempts, and parcel history. This keeps variable shipment metadata easy to evolve without forcing schema-heavy migrations.

Neo4j stores the parcel journey graph: cities, warehouses, rooms, trucks, and status event relationships. This makes shipment routes and status timelines natural to query and visualize.

## AI Agent Feature
ShipTrack integrates a local Ollama model (Qwen) for warehouse insights, room recommendations, and conversational admin/customer assistance. The app receives live operational context from the system, and can summarize daily activity, highlight capacity risks, recommend rooms, and answer customer questions from their own scoped parcel data.

If Ollama is not running or the model is not available, ShipTrack returns deterministic data-based fallback responses so demos and verification flows continue to work.

## AI Setup (Ollama — Local & Free)
ShipTrack uses Ollama for local AI.
No API key needed. No internet required.

Setup:
1. Install Ollama: https://ollama.ai
2. Pull model: `ollama pull qwen2.5:0.5b`
3. Start Ollama: `ollama serve`
4. AI features work automatically

Check Ollama is running:
```bash
curl http://localhost:11434/api/tags
```

## Tech Stack
- Node.js
- Express.js
- PostgreSQL with `pg`
- MongoDB with Mongoose
- Neo4j with `neo4j-driver`
- JWT authentication
- bcrypt password hashing
- Ollama (local Qwen model)
- PDFKit PDF generation
- Chart.js
- Vanilla HTML, CSS, and JavaScript
- Helmet, CORS, and rate limiting
- Nodemon for development

## Setup Instructions
1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a `.env` file with database credentials, JWT secret, and Ollama config:
   ```env
   PORT=3000
   JWT_SECRET=your_secret
   POSTGRES_HOST=localhost
   POSTGRES_PORT=5432
   POSTGRES_DB=shiptrack
   POSTGRES_USER=postgres
   POSTGRES_PASSWORD=your_password
   MONGO_URI=mongodb://localhost:27017/shiptrack
   NEO4J_URI=bolt://localhost:7687
   NEO4J_USER=neo4j
   NEO4J_PASSWORD=your_password
   OLLAMA_HOST=http://localhost:11434
   OLLAMA_MODEL=qwen2.5:0.5b
   ```
3. Seed all databases:
   ```bash
   npm run seed
   ```
4. Start development server:
   ```bash
   npm run dev
   ```
5. Open:
   ```text
   http://localhost:3000
   ```

Default users:
- Admin: `admin@shiptrack.com` / `admin123`
- Staff: `staff@shiptrack.com` / `staff123`
- Customer: `customer@shiptrack.com` / `customer123`

## API Documentation
Auth:
- `POST /api/auth/register` — Public — Register a customer account.
- `POST /api/auth/login` — Public — Login and receive JWT.
- `GET /api/auth/me` — Auth required — Return current user profile.

Parcels:
- `GET /api/parcels` — Staff/Admin — List parcels with search, status, and pagination.
- `POST /api/parcels` — Admin/Staff/Customer — Create parcel.
- `GET /api/parcels/recent` — Staff/Admin — Recent parcel list.
- `GET /api/parcels/:tracking_id` — Staff/Admin — Parcel details from PostgreSQL and MongoDB.
- `PATCH /api/parcels/:tracking_id/status` — Staff/Admin — Update parcel status and Neo4j event.
- `POST /api/parcels/:tracking_id/attempt` — Staff/Admin — Add delivery attempt.
- `DELETE /api/parcels/:tracking_id` — Admin — Delete parcel across databases.

Trucks:
- `GET /api/trucks` — Auth required — List trucks with parcel counts.
- `POST /api/trucks` — Auth required — Add truck.
- `GET /api/trucks/:id/parcels` — Auth required — List parcels assigned to truck.
- `PUT /api/trucks/:id` — Auth required — Update truck.
- `DELETE /api/trucks/:id` — Auth required — Delete truck if no parcels assigned.

Warehouse:
- `GET /api/warehouse` — Staff/Admin — List warehouses and rooms.
- `GET /api/warehouse/rooms` — Staff/Admin — List rooms.
- `GET /api/warehouse/dashboard` — Staff/Admin — Warehouse dashboard metrics.
- `POST /api/warehouse` — Admin — Add warehouse.
- `POST /api/warehouse/rooms` — Admin — Add room.
- `PATCH /api/warehouse/rooms/:id` — Staff/Admin — Update capacity, type, or maintenance.
- `DELETE /api/warehouse/rooms/:id` — Admin — Delete empty room.

Tracking:
- `GET /api/tracking/:tracking_id` — Public — Full shipment tracking timeline.

Admin:
- `GET /api/admin/dashboard` — Admin — Admin dashboard stats.
- `GET /api/admin/analytics` — Admin — Parcel analytics series.
- `GET /api/admin/users` — Admin — User list with optional role filter.
- `PATCH /api/admin/users/:id` — Admin — Update user profile, role, or active status.
- `GET /api/admin/staff-activity` — Admin — Staff processing summary.

Customer:
- `GET /api/customer/dashboard` — Customer — Customer dashboard data.
- `GET /api/customer/parcels` — Customer — Customer parcel cards.
- `GET /api/customer/parcels/:tracking_id` — Customer owner — Customer parcel detail.
- `PATCH /api/customer/profile` — Customer — Update profile.
- `POST /api/customer/password` — Customer — Change password.

AI:
- `POST /api/ai/chat` — Auth required — Chat with ShipTrack AI in role-scoped context.
- `GET /api/ai/insights` — Admin — AI insight cards.
- `POST /api/ai/suggest-room` — Staff/Admin — AI room recommendation.

Reports:
- `GET /api/reports/daily` — Admin — Generate daily operations PDF.
- `GET /api/reports/parcel/:tracking_id` — Admin or owner customer — Generate parcel PDF.

Health:
- `GET /api/health` — Auth required — System health check.

## Features
- JWT authentication with admin, staff, and customer roles
- Admin dashboard with stats, charts, AI insights, and recent parcels
- Parcel search, filtering, status updates, detail expansion, deletion, and pagination
- Warehouse and room management with occupancy progress bars
- Mark and unmark room maintenance controls
- Truck management with inline edit, delete modal, and expandable parcel lists
- Customer dashboard, parcel cards, public tracking, profile editing, and password changes
- AI chat interfaces for admin and customer
- AI room recommendations during parcel creation
- Daily operations PDF reports with AI summary
- Parcel PDF reports from PostgreSQL, MongoDB, and Neo4j
- Public tracking timeline with delivery attempts and delivered confetti
- Shared toast notification system
- End-to-end seed and verification tooling
"# ADBMS_Project" 
