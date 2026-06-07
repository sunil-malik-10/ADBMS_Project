const express = require('express');
const router = express.Router();

const { isAdmin, isStaff } = require('../middleware/auth');

const {
  chatWithAgent,
  getQuickInsights,
  suggestRoomForParcel,
} = require('../controllers/aiController');

// Mounted under /api/ai with verifyToken in server.js
router.post('/chat', chatWithAgent);
router.get('/insights', isAdmin, getQuickInsights);
router.post('/suggest-room', isStaff, suggestRoomForParcel);

module.exports = router;
