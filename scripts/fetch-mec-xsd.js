const fs = require('fs');
const path = require('path');

const schemaDirectory = path.join(__dirname, '..', 'schemas', 'diploma-digital-v1.05');
const schemas = [
    {
        url: 'https://www.gov.br/mec/pt-br/diploma-digital/documentos/diplomadigital_v1.05.xsd',
        filename: 'DiplomaDigital_v1.05.xsd'
    },
    {
        url: 'https://www.gov.br/mec/pt-br/diploma-digital/documentos/leiautediplomadigital_v1.05.xsd',
        filename: 'leiauteDiplomaDigital_v1.05.xsd'
    },
    {
        url: 'https://www.gov.br/mec/pt-br/diploma-digital/documentos/tiposbasicos_v1.05.xsd',
        filename: 'tiposBasicos_v1.05.xsd'
    },
    {
        url: 'https://www.gov.br/mec/pt-br/diploma-digital/documentos/xmldsig-core-schema_v1-1.xsd',
        filename: 'xmldsig-core-schema_v1.1.xsd'
    }
];

async function downloadSchema(schema) {
    const response = await fetch(schema.url, { signal: AbortSignal.timeout(20000) });
    const hostname = new URL(response.url).hostname;
    if (!response.ok || (hostname !== 'www.gov.br' && !hostname.endsWith('.gov.br'))) {
        throw new Error(`Falha ao baixar o XSD do MEC (${response.status}): ${schema.url}`);
    }

    const content = await response.text();
    if (Buffer.byteLength(content, 'utf8') > 1024 * 1024 || !/<(?:\w+:)?schema\b/.test(content)) {
        throw new Error(`A resposta de ${schema.url} não parece ser um XSD válido.`);
    }

    const destination = path.join(schemaDirectory, schema.filename);
    const temporaryPath = `${destination}.download`;
    fs.writeFileSync(temporaryPath, content, 'utf8');
    fs.renameSync(temporaryPath, destination);
}

async function main() {
    fs.mkdirSync(schemaDirectory, { recursive: true });

    for (const schema of schemas) {
        await downloadSchema(schema);
    }

    console.log(`Pacote XSD v1.05 do MEC instalado em ${schemaDirectory}`);
}

main().catch((error) => {
    console.error(`Não foi possível instalar o pacote XSD do MEC: ${error.message}`);
    process.exitCode = 1;
});
