const express = require('express');
const router = express.Router();

const { verifyToken, isCustomer } = require('../middleware/auth');

const {
  getMyDashboard,
  getMyParcels,
  getMyParcelDetail,
  updateMyProfile,
  changePassword,
} = require('../controllers/customerController');

// All customer routes are protected
router.use(verifyToken, isCustomer);

router.get('/dashboard', getMyDashboard);
router.get('/parcels', getMyParcels);
router.get('/parcels/:tracking_id', getMyParcelDetail);
router.patch('/profile', updateMyProfile);
router.post('/password', changePassword);

module.exports = router;
