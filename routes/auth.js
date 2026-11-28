const express = require('express');
const router = express.Router();
const { register, login, getProfile, getInstitutions, verifyEmail, resendVerificationEmail } = require('../controllers/authController');
const { verificarToken, apenasAdmin } = require('../middlewares/authMiddleware');

router.post('/register', register);
router.post('/registrar', register);
router.post('/login', login);
router.get('/institutions', getInstitutions);
router.post('/verify-email', verifyEmail);
router.post('/resend-verification', resendVerificationEmail);

router.get('/profile', verificarToken, getProfile)

module.exports = router;
