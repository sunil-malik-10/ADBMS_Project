const express = require('express');
const router = express.Router();

const { isAdmin, isStaff } = require('../middleware/auth');

function allowRoles(...roles) {
  return (req, res, next) => {
    const role = req.user?.role;
    if (roles.includes(role)) return next();
    return res.status(403).json({ message: 'Forbidden' });
  };
}

const {
  addParcel,
  getAllParcels,
  getRecentParcels,
  getParcelByTracking,
  updateParcelStatus,
  addDeliveryAttempt,
  deleteParcel,
} = require('../controllers/parcelsController');

// All parcel routes are protected and require staff/admin
router.get('/', isStaff, getAllParcels);
// Customers can also create parcels (they will be linked to their account)
router.post('/', allowRoles('admin', 'staff', 'customer'), addParcel);
router.get('/recent', isStaff, getRecentParcels);
router.get('/:tracking_id', isStaff, getParcelByTracking);
router.patch('/:tracking_id/status', isStaff, updateParcelStatus);
router.post('/:tracking_id/attempt', isStaff, addDeliveryAttempt);

// Admin-only delete
router.delete('/:tracking_id', isAdmin, deleteParcel);

module.exports = router;
