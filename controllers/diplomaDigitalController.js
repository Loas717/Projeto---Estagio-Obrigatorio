const {
    ConfigurationError,
    verificarDiplomaDigital: processarVerificacao
} = require('../services/verificarDiplomaDigital');

async function verificarDiplomaDigital(req, res) {
    if (!req.file) {
        return res.status(400).json({
            tipo: 'mec-xml',
            status: 'invalido',
            motivo: 'Envie um arquivo XML do Diploma Digital.'
        });
    }

    try {
        const resultado = await processarVerificacao(req.file.buffer);
        return res.status(resultado.status === 'invalido' ? 422 : 200).json(resultado);
    } catch (error) {
        if (error instanceof ConfigurationError) {
            return res.status(503).json({
                tipo: 'mec-xml',
                status: 'inconclusivo',
                motivo: error.message
            });
        }

        console.error('Erro ao verificar Diploma Digital XML:', error);
        return res.status(500).json({
            tipo: 'mec-xml',
            status: 'inconclusivo',
            motivo: 'Erro interno ao verificar o Diploma Digital.'
        });
    }
}

module.exports = { verificarDiplomaDigital };
