const express = require('express');
const router = express.Router();

const { isAdmin, isStaff } = require('../middleware/auth');

const {
	getWarehouses,
	getAllRooms,
	getDashboardStats,
	addWarehouse,
	addRoom,
	updateRoom,
	deleteRoom,
} = require('../controllers/warehouseController');

router.get('/', isStaff, getWarehouses);
router.get('/rooms', isStaff, getAllRooms);
router.get('/dashboard', isStaff, getDashboardStats);

router.post('/', isAdmin, addWarehouse);
router.post('/rooms', isAdmin, addRoom);
router.patch('/rooms/:id', isStaff, updateRoom);
router.delete('/rooms/:id', isAdmin, deleteRoom);

module.exports = router;
