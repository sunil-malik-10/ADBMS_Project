const express = require('express');

const { verifyToken, isAdmin } = require('../middleware/auth');
const {
  generateDailyReport,
  generateParcelReport,
} = require('../controllers/reportsController');

const router = express.Router();

router.get('/daily', verifyToken, isAdmin, generateDailyReport);
router.get('/parcel/:tracking_id', verifyToken, isAdmin, generateParcelReport);

module.exports = router;
