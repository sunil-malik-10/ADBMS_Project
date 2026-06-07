require('dotenv').config();


const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const { verifyToken } = require('./middleware/auth');

require('./config/postgres');
require('./config/mongo');
require('./config/neo4j');

const authRoutes = require('./routes/auth');
const parcelsRoutes = require('./routes/parcels');
const trucksRoutes = require('./routes/trucks');
const warehouseRoutes = require('./routes/warehouse');
const trackingRoutes = require('./routes/tracking');
const adminRoutes = require('./routes/admin');
const customerRoutes = require('./routes/customer');
const aiRoutes = require('./routes/ai');
const reportsRoutes = require('./routes/reports');
const healthRoutes = require('./routes/health');
const ridersRoutes = require('./routes/riders');
const pickupsRoutes = require('./routes/pickups');

const app = express();
const PORT = process.env.PORT || 3000;
const frontendDir = path.join(__dirname, '..', 'frontend');

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  message: {
    message: 'Too many login/register attempts. Please wait 15 minutes and try again.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'http://localhost:11434', 'http://127.0.0.1:11434'],
      objectSrc: ["'none'"],
    },
  },
}));
app.use(cors());
app.use(express.json());
app.use('/api', apiLimiter);

app.use(express.static(frontendDir));

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/parcels', verifyToken, parcelsRoutes);
app.use('/api/trucks', verifyToken, trucksRoutes);
app.use('/api/warehouse', verifyToken, warehouseRoutes);
app.use('/api/tracking', trackingRoutes);
app.use('/api/admin', verifyToken, adminRoutes);
app.use('/api/customer', customerRoutes);
app.use('/api/ai', verifyToken, aiRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/riders', ridersRoutes);
app.use('/api/pickups', pickupsRoutes);
app.use('/api/health', verifyToken, healthRoutes);

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ message: 'API route not found' });
  }
  return res.status(404).sendFile(path.join(frontendDir, 'login.html'));
});

app.use((err, req, res, next) => {
  console.error('Unhandled server error', err);
  if (res.headersSent) return next(err);
  return res.status(err.status || 500).json({
    message: err.message || 'Internal server error',
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
