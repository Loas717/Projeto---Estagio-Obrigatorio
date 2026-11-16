# Verificação do Diploma Digital do MEC

A rota `POST /verificacao/diploma-digital` recebe o campo multipart `arquivo` com um XML. O tamanho máximo é 10 MB. O fluxo valida o XSD v1.05, as assinaturas XMLDSig e a cadeia de certificados; ele não substitui a consulta oficial do MEC nem valida o carimbo do tempo.

## Preparação

1. Execute `npm run fetch:mec-xsd` para baixar o pacote XSD v1.05 dos arquivos publicados pelo [MEC](https://www.gov.br/mec/pt-br/diploma-digital/dados).
2. Baixe os certificados AC-Raiz e intermediários da [ICP-Brasil](https://www.gov.br/iti/pt-br/assuntos/repositorio/repositorio-ac-raiz) e coloque certificados individuais em formato PEM, CRT ou CER:
   - `ICP_BRASIL_ROOTS_DIR`: somente AC-Raiz que devem ser confiáveis.
   - `ICP_BRASIL_INTERMEDIATES_DIR`: certificados intermediários necessários para construir a cadeia; opcional quando já estão embutidos no XML.
3. Configure `ICP_BRASIL_CRL_DIR` com LCRs atualizadas em PEM, CRL ou DER. A verificação falha em modo inconclusivo se não houver uma LCR atual e assinada para cada emissor da cadeia.

Por padrão, o backend procura `schemas/diploma-digital-v1.05/DiplomaDigital_v1.05.xsd`. Para outro local, configure `MEC_DIPLOMA_XSD_PATH`. O restante do pacote XSD deve permanecer no mesmo diretório para que os `include` e `import` locais sejam resolvidos.

As LCRs e os certificados de confiança devem ser mantidos atualizados pelo operador. Esta integração não consulta OCSP, não valida carimbo do tempo e não verifica se o diploma consta em um registro do MEC. Resultados inconclusivos não devem ser tratados como aprovação.
