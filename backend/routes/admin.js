const express = require('express');

const {
  getDashboardStats,
  getAnalytics,
  getAllUsers,
  updateUser,
  getStaffActivity,
} = require('../controllers/adminController');

const { isAdmin } = require('../middleware/auth');

const router = express.Router();

router.get('/dashboard', isAdmin, getDashboardStats);
router.get('/analytics', isAdmin, getAnalytics);
router.get('/users', isAdmin, getAllUsers);
router.patch('/users/:id', isAdmin, updateUser);
router.get('/staff-activity', isAdmin, getStaffActivity);

module.exports = router;
