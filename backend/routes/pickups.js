const express = require('express');
const router = express.Router();

const { verifyToken, isStaff } = require('../middleware/auth');
const {
  createPickupRequest,
  getAllPickupRequests,
  getMyPickupRequests,
  assignRider,
  updatePickupStatus,
  getPickupByTrackingId,
  cancelPickupRequest,
} = require('../controllers/pickupController');

router.post('/', verifyToken, createPickupRequest);
router.get('/', verifyToken, isStaff, getAllPickupRequests);
router.get('/my', verifyToken, getMyPickupRequests);
router.get('/track/:tracking_id', getPickupByTrackingId);
router.patch('/:id/assign', verifyToken, isStaff, assignRider);
router.patch('/:id/status', verifyToken, updatePickupStatus);
router.patch('/:id/cancel', verifyToken, cancelPickupRequest);

module.exports = router;
