const express = require('express');
const router = express.Router();

const { verifyToken, isAdmin, isStaff, isRider } = require('../middleware/auth');
const {
  getAllRiders,
  getAvailableRiders,
  addRider,
  updateRiderStatus,
  updateRider,
  getRiderAssignments,
  getMyAssignments,
  updateMyStatus,
  getMyProfile,
  updateMyProfile,
  changeMyPassword,
} = require('../controllers/ridersController');

router.get('/', verifyToken, isStaff, getAllRiders);
router.get('/available', verifyToken, isStaff, getAvailableRiders);
router.get('/my-assignments', verifyToken, isRider, getMyAssignments);
router.patch('/my-status', verifyToken, isRider, updateMyStatus);
router.get('/my-profile', verifyToken, isRider, getMyProfile);
router.patch('/my-profile', verifyToken, isRider, updateMyProfile);
router.post('/my-password', verifyToken, isRider, changeMyPassword);
router.post('/', verifyToken, isAdmin, addRider);
router.patch('/:id', verifyToken, isAdmin, updateRider);
router.patch('/:id/status', verifyToken, isStaff, updateRiderStatus);
router.get('/:id/assignments', verifyToken, isStaff, getRiderAssignments);

module.exports = router;
