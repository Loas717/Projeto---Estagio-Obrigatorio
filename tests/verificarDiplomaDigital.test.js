const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
require('reflect-metadata');
const {
    BasicConstraintsExtension,
    KeyUsageFlags,
    KeyUsagesExtension,
    X509CertificateGenerator,
    X509CrlGenerator
} = require('@peculiar/x509');
const { SignedXml } = require('xml-crypto');
const {
    parseXml,
    validateXmlSchema,
    verifyXmlSignatures,
    validateCertificateChain
} = require('../services/verificarDiplomaDigital');

const namespace = 'https://portal.mec.gov.br/diplomadigital/arquivos-em-xsd';
const testSchema = `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"
  targetNamespace="${namespace}"
  xmlns="${namespace}"
  elementFormDefault="qualified">
  <xs:element name="Diploma">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="infDiploma" type="xs:string"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>`;

test('rejects DOCTYPE and entity declarations', () => {
    assert.throws(() => parseXml('<!DOCTYPE Diploma><Diploma/>'), /DOCTYPE|ENTITY/);
});

test('validates XML against the configured schema and reports invalid structure', (context) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mec-xsd-test-'));
    context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const schemaPath = path.join(directory, 'DiplomaDigital_v1.05.xsd');
    fs.writeFileSync(schemaPath, testSchema);

    const validXml = `<Diploma xmlns="${namespace}"><infDiploma>test</infDiploma></Diploma>`;
    const invalidXml = `<Diploma xmlns="${namespace}"><unexpected/></Diploma>`;

    assert.equal(validateXmlSchema(validXml, schemaPath).valid, true);
    assert.equal(validateXmlSchema(invalidXml, schemaPath).valid, false);
});

test('does not accept an unsigned XML document as a signed diploma', () => {
    const document = parseXml(`<Diploma xmlns="${namespace}"><infDiploma id="Dip123"/></Diploma>`);
    assert.throws(() => verifyXmlSignatures('', document), /Nenhuma assinatura/);
});

test('verifies the XML signature over the unique infDiploma block', async () => {
    const algorithm = {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256'
    };
    const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
    const certificate = await X509CertificateGenerator.createSelfSigned({
        name: 'CN=Test ICP',
        keys,
        signingAlgorithm: { name: algorithm.name, hash: algorithm.hash },
        extensions: []
    });
    const privateKeyDer = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
    const privateKey = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(privateKeyDer).toString('base64')}\n-----END PRIVATE KEY-----`;
    const publicCertificate = certificate.toString('pem');
    const xml = `<Diploma xmlns="${namespace}"><infDiploma id="Dip123">dados</infDiploma></Diploma>`;
    const signer = new SignedXml({
        privateKey,
        publicCert: publicCertificate,
        signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
        canonicalizationAlgorithm: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
    });
    signer.addReference({
        xpath: "//*[local-name(.)='infDiploma']",
        transforms: [
            'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
            'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
        ],
        digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256'
    });
    signer.computeSignature(xml);

    const signedXml = signer.getSignedXml();
    const signedDocument = parseXml(signedXml);
    const result = verifyXmlSignatures(signedXml, signedDocument);
    assert.equal(result.validas, 1);
    assert.equal(result.infoDiploma.getAttribute('id'), 'Dip123');

    const tamperedXml = signedXml.replace('>dados</infDiploma>', '>adulterado</infDiploma>');
    assert.throws(
        () => verifyXmlSignatures(tamperedXml, parseXml(tamperedXml)),
        /assinaturas XML não correspondem/
    );
});

test('requires a trusted chain and current CRL before confirming ICP-Brasil status', async (context) => {
    const algorithm = {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256'
    };
    const rootKeys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
    const signerKeys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
    const signingAlgorithm = { name: algorithm.name, hash: algorithm.hash };
    const root = await X509CertificateGenerator.createSelfSigned({
        name: 'CN=Test ICP Root',
        keys: rootKeys,
        signingAlgorithm,
        extensions: [
            new BasicConstraintsExtension(true),
            new KeyUsagesExtension(KeyUsageFlags.keyCertSign | KeyUsageFlags.cRLSign)
        ]
    });
    const signer = await X509CertificateGenerator.create({
        subject: 'CN=Test Signer',
        issuer: root.subject,
        publicKey: signerKeys.publicKey,
        signingKey: rootKeys.privateKey,
        signingAlgorithm,
        extensions: [new KeyUsagesExtension(KeyUsageFlags.digitalSignature)]
    });
    const now = new Date();
    const crl = await X509CrlGenerator.create({
        issuer: root.subject,
        thisUpdate: new Date(now.getTime() - 60_000),
        nextUpdate: new Date(now.getTime() + 60_000),
        signingAlgorithm,
        signingKey: rootKeys.privateKey
    });

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'icp-chain-test-'));
    context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const rootsDirectory = path.join(directory, 'roots');
    const crlsDirectory = path.join(directory, 'crls');
    fs.mkdirSync(rootsDirectory);
    fs.mkdirSync(crlsDirectory);
    fs.writeFileSync(path.join(rootsDirectory, 'root.pem'), root.toString('pem'));
    fs.writeFileSync(path.join(crlsDirectory, 'root.crl'), crl.toString('pem'));

    const originalRootsDirectory = process.env.ICP_BRASIL_ROOTS_DIR;
    const originalCrlDirectory = process.env.ICP_BRASIL_CRL_DIR;
    process.env.ICP_BRASIL_ROOTS_DIR = rootsDirectory;
    process.env.ICP_BRASIL_CRL_DIR = crlsDirectory;
    try {
        const result = await validateCertificateChain(signer, [signer]);
        assert.equal(result.status, 'valida');

        const revokedCrl = await X509CrlGenerator.create({
            issuer: root.subject,
            thisUpdate: new Date(now.getTime() - 1_000),
            nextUpdate: new Date(now.getTime() + 60_000),
            signingAlgorithm,
            signingKey: rootKeys.privateKey,
            entries: [{ serialNumber: signer.serialNumber }]
        });
        fs.writeFileSync(path.join(crlsDirectory, 'root-new.crl'), revokedCrl.toString('pem'));

        const revokedResult = await validateCertificateChain(signer, [signer]);
        assert.equal(revokedResult.status, 'revogada');
    } finally {
        if (originalRootsDirectory === undefined) delete process.env.ICP_BRASIL_ROOTS_DIR;
        else process.env.ICP_BRASIL_ROOTS_DIR = originalRootsDirectory;
        if (originalCrlDirectory === undefined) delete process.env.ICP_BRASIL_CRL_DIR;
        else process.env.ICP_BRASIL_CRL_DIR = originalCrlDirectory;
    }
});
