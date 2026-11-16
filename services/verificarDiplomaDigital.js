require('reflect-metadata');
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const libxml = require('libxmljs2');
const { DOMParser } = require('@xmldom/xmldom');
const { SignedXml } = require('xml-crypto');
const {
    BasicConstraintsExtension,
    KeyUsageFlags,
    KeyUsagesExtension,
    X509Certificate,
    X509ChainBuilder,
    X509Crl
} = require('@peculiar/x509');

const XMLDSIG_NAMESPACE = 'http://www.w3.org/2000/09/xmldsig#';
const DIPLOMA_NAMESPACE = 'https://portal.mec.gov.br/diplomadigital/arquivos-em-xsd';
const MAX_SIGNATURES = 50;
const MAX_REFERENCES_PER_SIGNATURE = 100;
const MAX_CERTIFICATES = 500;
const DEFAULT_XSD_PATH = path.join(__dirname, '..', 'schemas', 'diploma-digital-v1.05', 'DiplomaDigital_v1.05.xsd');

class ConfigurationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ConfigurationError';
    }
}

function parseXml(xml) {
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
        throw new Error('O XML contém declarações DOCTYPE ou ENTITY, que não são permitidas.');
    }

    const errors = [];
    const document = new DOMParser({
        onError(level, message) {
            if (level === 'error' || level === 'fatalError') {
                errors.push(message);
            }
        }
    }).parseFromString(xml, 'application/xml');

    if (errors.length || !document.documentElement) {
        throw new Error(errors[0] || 'O arquivo não contém um documento XML válido.');
    }

    return document;
}

function parseSchema(schemaPath) {
    if (!fs.existsSync(schemaPath)) {
        throw new ConfigurationError(
            `Esquema do MEC não encontrado. Baixe o pacote XSD v1.05 e configure MEC_DIPLOMA_XSD_PATH. Caminho esperado: ${schemaPath}`
        );
    }

    try {
        const schemaXml = fs.readFileSync(schemaPath, 'utf8');
        return libxml.parseXml(schemaXml, {
            nonet: true,
            noent: false,
            dtdload: false,
            xinclude: false,
            huge: false,
            baseUrl: pathToFileURL(schemaPath).href
        });
    } catch (error) {
        throw new ConfigurationError(`Não foi possível carregar o XSD do MEC: ${error.message}`);
    }
}

function validateXmlSchema(xml, schemaPath = process.env.MEC_DIPLOMA_XSD_PATH || DEFAULT_XSD_PATH) {
    let xmlDocument;
    try {
        xmlDocument = libxml.parseXml(xml, {
            nonet: true,
            noent: false,
            dtdload: false,
            xinclude: false,
            huge: false
        });
    } catch (error) {
        throw new Error(`XML malformado: ${error.message}`);
    }

    const schema = parseSchema(schemaPath);
    console.log(`Validating XML against XSD at: ${schemaPath}`);
    // Executa a validação do documento contra o XSD carregado
    const valid = xmlDocument.validate(schema);
    console.log(`Validation result: ${valid ? 'PASSED' : 'FAILED'}`);
    // Se falhou, imprime no console exatamente quais foram as falhas apontadas pelo motor C++ do libxml
    if (!valid) {
        console.error('--- ERROS DE VALIDAÇÃO XSD DO MEC ---');
        xmlDocument.validationErrors.forEach((err, idx) => {
            console.error(`[${idx + 1}] ${err.message.trim()} (Linha: ${err.line}, Coluna: ${err.column})`);
        });
    }

    return { 
        valid, 
        errors: (xmlDocument.validationErrors || []).map((error) => error.message.trim()) 
    };
}

function getIdTargets(document) {
    const targets = new Map();
    const elements = [document.documentElement, ...Array.from(document.getElementsByTagName('*'))];

    for (const element of elements) {
        if (!element.attributes) continue;

        for (const attribute of Array.from(element.attributes)) {
            if (!['id', 'Id', 'ID'].includes(attribute.name) || !attribute.value) continue;
            if (targets.has(attribute.value)) {
                targets.set(attribute.value, null);
            } else {
                targets.set(attribute.value, element);
            }
        }
    }

    return targets;
}

function getSignatureReferences(signature, idTargets, root) {
    const references = Array.from(signature.getElementsByTagNameNS(XMLDSIG_NAMESPACE, 'Reference'));
    if (references.length === 0 || references.length > MAX_REFERENCES_PER_SIGNATURE) {
        throw new Error('A assinatura não contém referências de conteúdo.');
    }

    return references.map((reference) => {
        const uri = reference.getAttribute('URI') || '';
        if (uri === '') return { uri, target: root };
        if (!uri.startsWith('#') || uri.length < 2) {
            throw new Error('A assinatura contém uma referência externa, que não é permitida.');
        }

        let id;
        try {
            id = decodeURIComponent(uri.slice(1));
        } catch {
            throw new Error('A assinatura contém uma referência XML inválida.');
        }

        const target = idTargets.get(id);
        if (!target) {
            throw new Error('A assinatura referencia um identificador ausente ou duplicado.');
        }

        return { uri, target };
    });
}

function pemFromCertificateElement(signature) {
    const certificateNodes = Array.from(signature.getElementsByTagNameNS(XMLDSIG_NAMESPACE, 'X509Certificate'));
    if (certificateNodes.length === 0) {
        throw new Error('A assinatura não contém certificado X.509.');
    }
    if (certificateNodes.length > 20) {
        throw new Error('A assinatura excede o limite de certificados X.509.');
    }

    const certificates = certificateNodes.map((certificateNode) => {
        const encoded = certificateNode.textContent.replace(/\s+/g, '');
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
            throw new Error('O certificado X.509 da assinatura não está em Base64 válido.');
        }
        return new X509Certificate(Buffer.from(encoded, 'base64'));
    });

    return { certificates, certificate: certificates[0], pem: certificates[0].toString('pem') };
}

function validateSignatureAlgorithms(signature) {
    const signatureMethods = Array.from(signature.getElementsByTagNameNS(XMLDSIG_NAMESPACE, 'SignatureMethod'));
    const digestMethods = Array.from(signature.getElementsByTagNameNS(XMLDSIG_NAMESPACE, 'DigestMethod'));
    const allowedSignatures = new Set([
        'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
        'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512'
    ]);
    const allowedDigests = new Set([
        'http://www.w3.org/2001/04/xmlenc#sha256',
        'http://www.w3.org/2001/04/xmlenc#sha512'
    ]);

    if (signatureMethods.length !== 1 || !allowedSignatures.has(signatureMethods[0].getAttribute('Algorithm'))) {
        throw new Error('A assinatura usa um algoritmo criptográfico não aceito para este verificador.');
    }
    if (digestMethods.length === 0 || digestMethods.some((method) => !allowedDigests.has(method.getAttribute('Algorithm')))) {
        throw new Error('A assinatura usa um algoritmo de resumo não aceito para este verificador.');
    }
}

function verifyXmlSignatures(xml, document) {
    const root = document.documentElement;
    const signatures = Array.from(document.getElementsByTagNameNS(XMLDSIG_NAMESPACE, 'Signature'));

    if (signatures.length === 0 || signatures.length > MAX_SIGNATURES) {
        throw new Error(signatures.length === 0
            ? 'Nenhuma assinatura XMLDSig foi encontrada.'
            : `O documento excede o limite de ${MAX_SIGNATURES} assinaturas.`);
    }

    if (root.localName !== 'Diploma' || root.namespaceURI !== DIPLOMA_NAMESPACE) {
        throw new Error('O elemento raiz não corresponde ao formato Diploma Digital do MEC.');
    }

    const idTargets = getIdTargets(document);
    const infoDiploma = Array.from(root.getElementsByTagNameNS(DIPLOMA_NAMESPACE, 'infDiploma'))[0];
    const diplomaId = infoDiploma?.getAttribute('id');
    if (!infoDiploma || !diplomaId || idTargets.get(diplomaId) !== infoDiploma) {
        throw new Error('O bloco infDiploma não possui um identificador único para validar sua assinatura.');
    }

    let diplomaBlockSigned = false;
    const certificates = [];
    const signatureCertificates = [];

    for (const signature of signatures) {
        validateSignatureAlgorithms(signature);
        const references = getSignatureReferences(signature, idTargets, root);
        if (references.some((reference) => reference.target === infoDiploma || (reference.uri === '' && reference.target === root))) {
            diplomaBlockSigned = true;
        }

        const { certificates: keyInfoCertificates, certificate, pem } = pemFromCertificateElement(signature);
        if (certificates.length + keyInfoCertificates.length > MAX_CERTIFICATES) {
            throw new Error(`O documento excede o limite de ${MAX_CERTIFICATES} certificados X.509.`);
        }
        const verifier = new SignedXml({ publicCert: pem });
        verifier.loadSignature(signature);
        if (!verifier.checkSignature(xml)) {
            throw new Error('Uma ou mais assinaturas XML não correspondem ao conteúdo do diploma.');
        }

        certificates.push(...keyInfoCertificates);
        signatureCertificates.push(certificate);
    }

    if (!diplomaBlockSigned) {
        throw new Error('Nenhuma assinatura válida cobre o bloco infDiploma.');
    }

    return { total: signatures.length, validas: signatures.length, certificates, signatureCertificates, infoDiploma };
}

function readCertificates(directory) {
    if (!directory) return [];
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
        throw new ConfigurationError(`Diretório de certificados não encontrado: ${directory}`);
    }

    const files = fs.readdirSync(directory).filter((name) => /\.(?:pem|crt|cer)$/i.test(name));
    if (files.length > MAX_CERTIFICATES) {
        throw new ConfigurationError(`O diretório de certificados excede o limite de ${MAX_CERTIFICATES} arquivos.`);
    }

    return files.map((name) => {
        try {
            return new X509Certificate(fs.readFileSync(path.join(directory, name)));
        } catch (error) {
            throw new ConfigurationError(`Certificado inválido em ${name}: ${error.message}`);
        }
    });
}

function readCrls(directory) {
    if (!directory) return [];
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
        throw new ConfigurationError(`Diretório de listas de revogação não encontrado: ${directory}`);
    }

    const files = fs.readdirSync(directory).filter((name) => /\.(?:pem|crl|der)$/i.test(name));
    if (files.length > MAX_CERTIFICATES) {
        throw new ConfigurationError(`O diretório de LCRs excede o limite de ${MAX_CERTIFICATES} arquivos.`);
    }

    return files.map((name) => {
        try {
            return new X509Crl(fs.readFileSync(path.join(directory, name)));
        } catch (error) {
            throw new ConfigurationError(`Lista de revogação inválida em ${name}: ${error.message}`);
        }
    });
}

async function validateCertificateChain(signer, embeddedCertificates) {
    const rootsDirectory = process.env.ICP_BRASIL_ROOTS_DIR;
    if (!rootsDirectory) {
        return { status: 'inconclusiva', motivo: 'Configure ICP_BRASIL_ROOTS_DIR com as AC-Raiz vigentes da ICP-Brasil.' };
    }

    const roots = readCertificates(rootsDirectory);
    if (roots.length === 0) {
        return { status: 'inconclusiva', motivo: 'Nenhum certificado raiz foi encontrado em ICP_BRASIL_ROOTS_DIR.' };
    }

    const intermediates = readCertificates(process.env.ICP_BRASIL_INTERMEDIATES_DIR);
    let chain;
    try {
        chain = await new X509ChainBuilder({
            certificates: [...embeddedCertificates, ...intermediates]
        }).buildToAnchor(signer, {
            trustAnchors: roots,
            limits: { maxDepth: 12, maxSearchSteps: 5000 }
        });
    } catch {
        return { status: 'invalida', motivo: 'Não foi possível construir uma cadeia até uma AC-Raiz ICP-Brasil confiável.' };
    }

    const now = new Date();
    const expired = chain.some((certificate) => now < certificate.notBefore || now > certificate.notAfter);
    if (expired) {
        return {
            status: 'inconclusiva',
            motivo: 'Há certificado fora do período de validade atual; o carimbo de tempo ainda não é validado.'
        };
    }

    for (let index = 0; index < chain.length; index += 1) {
        const certificate = chain[index];
        const keyUsage = certificate.getExtensions(KeyUsagesExtension)[0];
        const isSigner = index === 0;
        const requiredUsage = isSigner
            ? KeyUsageFlags.digitalSignature | KeyUsageFlags.nonRepudiation
            : KeyUsageFlags.keyCertSign;
        const basicConstraints = certificate.getExtensions(BasicConstraintsExtension)[0];
        const isCa = Boolean(basicConstraints?.ca);

        if (!keyUsage || (keyUsage.usages & requiredUsage) === 0) {
            return { status: 'invalida', motivo: 'A cadeia contém certificado sem uso de chave compatível com sua função.' };
        }
        if ((isSigner && isCa) || (!isSigner && !isCa)) {
            return { status: 'invalida', motivo: 'As restrições de CA da cadeia de certificados não são válidas.' };
        }
    }

    const crlDirectory = process.env.ICP_BRASIL_CRL_DIR;
    if (!crlDirectory) {
        return {
            status: 'inconclusiva',
            motivo: 'Configure ICP_BRASIL_CRL_DIR com as LCRs atualizadas das autoridades emissoras.'
        };
    }

    const crls = readCrls(crlDirectory);
    if (crls.length === 0) {
        return { status: 'inconclusiva', motivo: 'Nenhuma LCR foi encontrada em ICP_BRASIL_CRL_DIR.' };
    }

    for (let index = 0; index < chain.length - 1; index += 1) {
        const certificate = chain[index];
        const issuer = chain[index + 1];
        const candidateCrls = crls.filter((crl) => crl.issuer === issuer.subject);
        let currentCrl = null;

        for (const crl of candidateCrls) {
            if (!crl.nextUpdate || now < crl.thisUpdate || now > crl.nextUpdate) continue;
            if (await crl.verify({ publicKey: issuer })) {
                if (!currentCrl || crl.thisUpdate > currentCrl.thisUpdate) {
                    currentCrl = crl;
                }
            }
        }

        if (!currentCrl) {
            return {
                status: 'inconclusiva',
                motivo: `Não foi encontrada LCR válida e atual para ${certificate.issuer}.`
            };
        }

        if (currentCrl.findRevoked(certificate)) {
            return { status: 'revogada', motivo: 'Um certificado da cadeia consta como revogado na LCR da autoridade emissora.' };
        }
    }

    return { status: 'valida', motivo: 'Cadeia ICP-Brasil confiável e certificados ausentes das LCRs atuais fornecidas.' };
}

function firstText(parent, name) {
    const node = Array.from(parent.getElementsByTagNameNS(DIPLOMA_NAMESPACE, name))[0];
    return node?.textContent?.trim() || null;
}

function extractDiplomaDetails(infoDiploma) {
    const dadosDiploma = Array.from(infoDiploma.getElementsByTagNameNS(DIPLOMA_NAMESPACE, 'DadosDiploma'))[0];
    if (!dadosDiploma) return {};

    const diplomado = Array.from(dadosDiploma.getElementsByTagNameNS(DIPLOMA_NAMESPACE, 'Diplomado'))[0];
    const dadosCurso = Array.from(dadosDiploma.getElementsByTagNameNS(DIPLOMA_NAMESPACE, 'DadosCurso'))[0];
    const iesEmissora = Array.from(dadosDiploma.getElementsByTagNameNS(DIPLOMA_NAMESPACE, 'IesEmissora'))[0];

    return {
        aluno: diplomado ? firstText(diplomado, 'Nome') : null,
        curso: dadosCurso ? firstText(dadosCurso, 'NomeCurso') : null,
        instituicao: iesEmissora ? firstText(iesEmissora, 'Nome') : null,
        dataConclusao: firstText(dadosDiploma, 'DataConclusao'),
        dataExpedicao: firstText(infoDiploma, 'DataExpedicaoDiploma'),
        dataRegistro: firstText(infoDiploma, 'DataRegistroDiploma')
    };
}

async function verificarDiplomaDigital(buffer) {
    const xml = buffer.toString('utf8');
    const schemaPath = process.env.MEC_DIPLOMA_XSD_PATH || DEFAULT_XSD_PATH;
    let parsedDocument;
    let schemaResult;

    try {
        parsedDocument = parseXml(xml);
        console.log('XML parsed successfully.');
        schemaResult = validateXmlSchema(xml, schemaPath);
        console.log('XML schema validation completed.');
    } catch (error) {
        if (error instanceof ConfigurationError) throw error;
        return {
            tipo: 'mec-xml',
            status: 'invalido',
            motivo: error.message,
            validacoes: {
                esquema: { valido: false, versao: '1.05', erros: [] },
                assinaturas: { total: 0, validas: 0 },
                cadeiaIcpBrasil: { status: 'nao_avaliada' },
                revogacao: { status: 'nao_avaliada' },
                carimboTempo: { status: 'nao_verificado' }
            }
        };
    }

    const schemaErrors = schemaResult.errors.slice(0, 5);
    if (!schemaResult.valid) {
        return {
            tipo: 'mec-xml',
            status: 'invalido',
            motivo: 'O XML não está conforme o XSD do Diploma Digital do MEC.',
            validacoes: {
                esquema: { valido: false, versao: '1.05', erros: schemaErrors },
                assinaturas: { total: 0, validas: 0 },
                cadeiaIcpBrasil: { status: 'nao_avaliada' },
                revogacao: { status: 'nao_avaliada' },
                carimboTempo: { status: 'nao_verificado' }
            }
        };
    }

    let signatureResult;
    try {
        signatureResult = verifyXmlSignatures(xml, parsedDocument);
    } catch (error) {
        return {
            tipo: 'mec-xml',
            status: 'invalido',
            motivo: error.message,
            validacoes: {
                esquema: { valido: true, versao: '1.05', erros: [] },
                assinaturas: { total: Array.from(parsedDocument.getElementsByTagNameNS(XMLDSIG_NAMESPACE, 'Signature')).length, validas: 0 },
                cadeiaIcpBrasil: { status: 'nao_avaliada' },
                revogacao: { status: 'nao_avaliada' },
                carimboTempo: { status: 'nao_verificado' }
            }
        };
    }

    const embeddedCertificates = signatureResult.certificates;
    const chainResults = [];
    for (const signer of signatureResult.signatureCertificates) {
        chainResults.push(await validateCertificateChain(signer, embeddedCertificates));
    }

    const revoked = chainResults.some((result) => result.status === 'revogada');
    const chainValid = chainResults.every((result) => result.status === 'valida');
    const chainInvalid = chainResults.some((result) => result.status === 'invalida');
    const chainStatus = chainValid ? 'valida' : chainInvalid ? 'invalida' : 'inconclusiva';
    const revocationStatus = revoked ? 'revogada' : chainValid ? 'nao_revogada' : 'inconclusiva';
    const status = revoked || chainInvalid
        ? 'invalido'
        : chainValid
            ? 'assinatura_verificada'
            : 'inconclusivo';

    return {
        tipo: 'mec-xml',
        status,
        motivo: chainResults.find((result) => result.status !== 'valida')?.motivo || null,
        validacoes: {
            esquema: { valido: true, versao: '1.05', erros: [] },
            assinaturas: { total: signatureResult.total, validas: signatureResult.validas },
            cadeiaIcpBrasil: { status: chainStatus },
            revogacao: { status: revocationStatus },
            carimboTempo: { status: 'nao_verificado' }
        },
        detalhes: extractDiplomaDetails(signatureResult.infoDiploma)
    };
}

module.exports = {
    ConfigurationError,
    parseXml,
    validateXmlSchema,
    verifyXmlSignatures,
    validateCertificateChain,
    verificarDiplomaDigital
};
