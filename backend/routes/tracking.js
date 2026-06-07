const express = require('express');
const router = express.Router();

const { getFullJourney } = require('../controllers/trackingController');

router.get('/:tracking_id', getFullJourney);

module.exports = router;
