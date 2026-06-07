const express = require('express');
const router = express.Router();

const {
	addTruck,
	getAllTrucks,
	getTruckParcels,
	updateTruck,
	deleteTruck,
} = require('../controllers/trucksController');
const { verifyToken, isAdmin, isStaff } = require('../middleware/auth');

router.post('/', verifyToken, isStaff, addTruck);
router.get('/', verifyToken, isStaff, getAllTrucks);
router.get('/:id/parcels', verifyToken, isStaff, getTruckParcels);
router.put('/:id', verifyToken, isStaff, updateTruck);
router.delete('/:id', verifyToken, isAdmin, deleteTruck);

module.exports = router;
