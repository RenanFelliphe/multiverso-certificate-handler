// separateAssinado.js
// Etapa 4 — Comando `separate-assinado`.
//
// Mesma base de `separate` (Etapa 3): recorta o PDF de certificados
// unificado em um arquivo por aluno, reaproveitando a leitura/extração de
// nome+curso (Etapa 1, certificateReader.js) e a resolução de nomes +
// gravação genérica de páginas (Etapa 2, certificateWriter.js). A
// diferença é que cada arquivo de saída, além da página do certificado,
// recebe as duas últimas páginas do PDF de origem (protocolo de
// assinatura + QR Code do Portal de Assinaturas Certisign), que valem
// para o documento inteiro e não mudam de aluno para aluno.
//
// Uso:
//   node src/separateAssinado.js --input=<caminho.pdf> [--output=<pasta>]
//   npm run separate-assinado -- --input=<caminho.pdf> [--output=<pasta>]

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { lerCertificados } = require('./certificateReader');
const { resolverNomesArquivos, salvarPaginas } = require('./certificateWriter');
const { prepararEntradaDecriptada } = require('./pdfDecrypt');

const OUTPUT_DIR_PADRAO = path.join(config.paths.outputDir, 'separados-assinados');
const PAGINAS_FIXAS_FINAIS = 2; // protocolo + QR Code

/**
 * Lê --input e --output. Mesmo padrão de `separate.js`/`src/index.js`
 * (aceita `--flag=valor`, `--flag valor` e as variáveis `npm_config_*`).
 */
function lerArgumentosBrutos() {
  const argv = process.argv.slice(2);
  let input;
  let output;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input') {
      input = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--input=')) {
      input = arg.split('=').slice(1).join('=');
    } else if (arg === '--output') {
      output = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--output=')) {
      output = arg.split('=').slice(1).join('=');
    }
  }

  if (input === undefined && process.env.npm_config_input !== undefined) {
    input = process.env.npm_config_input;
  }
  if (output === undefined && process.env.npm_config_output !== undefined) {
    output = process.env.npm_config_output;
  }

  return { input, output };
}

/**
 * Valida os argumentos brutos e resolve o caminho de saída (usando o
 * default `output/separados-assinados/` quando `--output` não foi
 * passado).
 */
function validarArgumentos({ input, output }) {
  if (!input) {
    throw new Error(
      '--input=<caminho.pdf> é obrigatório. Ex.: node src/separateAssinado.js --input=CertificadosMultiverso-Manifesto.pdf'
    );
  }

  const pastaOutput = output || OUTPUT_DIR_PADRAO;

  // Etapa 5: mesma validação de separate.js — falha cedo e com mensagem
  // única se --output apontar para um arquivo já existente em vez de uma
  // pasta.
  if (fs.existsSync(pastaOutput) && !fs.statSync(pastaOutput).isDirectory()) {
    throw new Error(
      `--output aponta para um arquivo já existente, não uma pasta: ${pastaOutput}`
    );
  }

  return {
    caminhoInput: input,
    pastaOutput,
  };
}

/**
 * Executa o pipeline completo do comando `separate-assinado`: lê o PDF
 * unificado, calcula os índices das duas últimas páginas (protocolo e QR
 * Code — comuns a todo o documento assinado), resolve nomes de arquivo
 * apenas para as páginas de certificado (todas exceto as duas últimas) e
 * grava, para cada uma, um PDF de 3 páginas: [certificado, protocolo,
 * QR Code]. Páginas com `falhaExtracao: true` são puladas e entram no
 * resumo como falha, sem interromper o processamento das demais (mesmo
 * espírito de `separate.js`/`src/index.js`). Retorna o resumo.
 */
async function executar() {
  const { caminhoInput, pastaOutput } = validarArgumentos(lerArgumentosBrutos());

  // Achado de QA (Etapa 7): ver mesma nota em separate.js / src/pdfDecrypt.js
  // — o PDF assinado pelo Certisign volta criptografado (AES), e sem esta
  // normalização os PDFs individuais saem com o conteúdo das páginas
  // (certificado + protocolo + QR Code) cifrado e ilegível em qualquer leitor.
  console.log('Preparando PDF de entrada (removendo criptografia, se houver)...');
  const { caminho: caminhoDecriptado, limpar } = await prepararEntradaDecriptada(caminhoInput);

  try {
    console.log(`Lendo certificados de: ${caminhoInput}`);
    const certificados = await lerCertificados(caminhoDecriptado);
    const totalPaginas = certificados.length;
    console.log(`Páginas encontradas: ${totalPaginas}`);

    if (totalPaginas < PAGINAS_FIXAS_FINAIS + 1) {
      throw new Error(
        `PDF precisa ter no mínimo ${PAGINAS_FIXAS_FINAIS + 1} páginas ` +
          `(ao menos 1 certificado + protocolo + QR Code) — encontrado(s) ${totalPaginas}.`
      );
    }

    const indiceProtocolo = totalPaginas - 2;
    const indiceQrCode = totalPaginas - 1;

    // Apenas as páginas de certificado (todas exceto as duas últimas) entram
    // na resolução de nomes — protocolo/QR Code não são certificados e não
    // devem competir por nome de arquivo nem contar como falha de extração.
    const paginasCertificado = certificados.filter((cert) => cert.indice < indiceProtocolo);
    const resolvidos = resolverNomesArquivos(paginasCertificado);

    console.log(
      `Páginas fixas anexadas a cada arquivo: protocolo (página ${indiceProtocolo + 1}), ` +
        `QR Code (página ${indiceQrCode + 1})`
    );
    console.log(`Gravando certificados separados em: ${pastaOutput}\n`);

    const sucessos = [];
    const falhas = [];

    for (const cert of resolvidos) {
      const rotulo = `página ${cert.indice + 1}`;

      if (cert.falhaExtracao || !cert.caminhoSaida) {
        falhas.push({ pagina: cert.indice + 1, motivo: 'nome/curso não reconhecido no texto da página' });
        console.log(`❌ ${rotulo}: nome/curso não reconhecido no texto da página`);
        continue;
      }

      const caminhoSaida = path.join(pastaOutput, cert.caminhoSaida);
      try {
        await salvarPaginas(caminhoDecriptado, [cert.indice, indiceProtocolo, indiceQrCode], caminhoSaida);
        sucessos.push({ pagina: cert.indice + 1, caminho: caminhoSaida });
        console.log(`✅ ${rotulo} -> ${path.basename(caminhoSaida)}`);
      } catch (err) {
        falhas.push({ pagina: cert.indice + 1, motivo: err.message });
        console.log(`❌ ${rotulo}: ${err.message}`);
      }
    }

    console.log('\n===== Resumo =====');
    console.log(`Total de páginas de certificado processadas : ${resolvidos.length}`);
    console.log(`Certificados gerados com sucesso (3 páginas cada) : ${sucessos.length}`);
    console.log(`Falhas                                        : ${falhas.length}`);

    if (falhas.length > 0) {
      console.log('\nMotivos das falhas:');
      falhas.forEach((f) => console.log(`  página ${f.pagina}: ${f.motivo}`));
    }

    return { sucessos, falhas };
  } finally {
    limpar();
  }
}

if (require.main === module) {
  executar().catch((err) => {
    console.error('Erro fatal:', err.message);
    process.exit(1);
  });
}

module.exports = {
  executar,
  lerArgumentosBrutos,
  validarArgumentos,
};