const express = require('express');
const router = express.Router();
const multer = require('multer');
const { verificarJSON } = require('../controllers/verificacaoController');
const { verificarDiplomaDigital } = require('../controllers/diplomaDigitalController');

const upload = multer({ 
    dest: 'uploads/',
    limits: {
        fileSize: 10 * 1024 * 1024 //10MB
    }
});

const uploadXml = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter(req, file, callback) {
        if (!file.originalname.toLowerCase().endsWith('.xml')) {
            return callback(null, false);
        }
        return callback(null, true);
    }
});

router.post('/verificacao-json', upload.single('arquivo'), verificarJSON);
router.post('/diploma-digital', uploadXml.single('arquivo'), verificarDiplomaDigital);


module.exports = router;