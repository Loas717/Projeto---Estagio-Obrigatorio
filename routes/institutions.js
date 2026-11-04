const express = require('express');
const router = express.Router();
const { verificarToken, apenasInstituicao } = require('../middlewares/authMiddleware');
const {
    getInstitutionProfile,
    compileContract,
    saveInstitutionContract,
    forgetInstitutionContract,
} = require('../controllers/institutionController');
const { credenciarInstituicao } = require('../controllers/institutionRegistryController');

router.post('/register_institution', verificarToken, apenasInstituicao, credenciarInstituicao);

router.get('/me', verificarToken, apenasInstituicao, getInstitutionProfile);
router.get('/contract-artifact', verificarToken, apenasInstituicao, compileContract);
router.post('/contract-address', verificarToken, apenasInstituicao, saveInstitutionContract);
router.delete('/contract-address', verificarToken, apenasInstituicao, forgetInstitutionContract);

module.exports = router;
