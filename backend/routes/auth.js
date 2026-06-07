const express = require('express');
const { body } = require('express-validator');

const { register, login, getMe } = require('../controllers/authController');
const { verifyToken } = require('../middleware/auth');

const router = express.Router();

// POST /api/auth/register
router.post(
  '/register',
  [
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('full_name')
      .optional()
      .isString()
      .withMessage('full_name must be a string'),
    body('fullName')
      .optional()
      .isString()
      .withMessage('fullName must be a string'),
  ],
  register
);

// POST /api/auth/login
router.post(
  '/login',
  [
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').isLength({ min: 1 }).withMessage('Password is required'),
  ],
  login
);

// GET /api/auth/me (protected)
router.get('/me', verifyToken, getMe);

module.exports = router;
