// separate.js
// Etapa 3 — Comando `separate`.
//
// Recorta um PDF de certificados unificado (uma página por certificado) em
// um arquivo por aluno, reaproveitando a leitura/extração de nome+curso
// (Etapa 1, certificateReader.js) e a resolução de nomes + gravação
// genérica de páginas (Etapa 2, certificateWriter.js). Não anexa páginas
// extras (protocolo/QR Code) — isso é o `separate-assinado` (Etapa 4).
//
// Uso:
//   node src/separate.js --input=<caminho.pdf> [--output=<pasta>]
//   npm run separate -- --input=<caminho.pdf> [--output=<pasta>]

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { lerCertificados } = require('./certificateReader');
const { resolverNomesArquivos, salvarPaginas } = require('./certificateWriter');
const { prepararEntradaDecriptada } = require('./pdfDecrypt');

const OUTPUT_DIR_PADRAO = path.join(config.paths.outputDir, 'separate');

function resolverCaminhoInput(caminhoInput) {
  const caminhoInformado = String(caminhoInput);
  const caminhoRelativoAoOutput = caminhoInformado.match(/^[/\\]output[/\\](.+)$/i);

  if (caminhoRelativoAoOutput) {
    const caminhoDoProjeto = path.join(config.paths.outputDir, caminhoRelativoAoOutput[1]);
    if (fs.existsSync(caminhoDoProjeto)) {
      return caminhoDoProjeto;
    }
  }

  return caminhoInformado;
}

/**
 * Lê --input e --output tanto de `process.argv` (funciona com
 * `node src/separate.js --input=<caminho>` ou
 * `node src/separate.js --input <caminho>`) quanto das variáveis de
 * ambiente que o npm cria para flags no formato `--flag=valor` (funciona
 * com `npm run separate --input=<caminho>`) — mesmo padrão de
 * `lerArgumentosBrutos` em `src/index.js`.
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
 * default `output/separados/` quando `--output` não foi passado).
 */
function validarArgumentos({ input, output }) {
  if (!input) {
    throw new Error(
      '--input=<caminho.pdf> é obrigatório. Ex.: node src/separate.js --input=CertificadosMultiverso-Manifesto.pdf'
    );
  }

  const caminhoInput = resolverCaminhoInput(input);
  if (!fs.existsSync(caminhoInput) || !fs.statSync(caminhoInput).isFile()) {
    throw new Error(`arquivo PDF de entrada não encontrado: ${caminhoInput}`);
  }

  const pastaOutput = output || OUTPUT_DIR_PADRAO;

  // Etapa 5: se já existir um arquivo (não uma pasta) nesse caminho, o erro
  // do fs.mkdirSync/fs.writeFileSync lá na frente (dentro do loop, um por
  // certificado) seria críptico e repetido a cada página. Falha cedo, com
  // uma mensagem única e clara.
  if (fs.existsSync(pastaOutput) && !fs.statSync(pastaOutput).isDirectory()) {
    throw new Error(
      `--output aponta para um arquivo já existente, não uma pasta: ${pastaOutput}`
    );
  }

  return {
    caminhoInput,
    pastaOutput,
  };
}

/**
 * Executa o pipeline completo do comando `separate`: lê o PDF unificado,
 * resolve nomes de arquivo (com numeração de duplicatas) e grava um PDF de
 * uma página por certificado. Páginas com `falhaExtracao: true` (Etapa 1)
 * são puladas e entram no resumo como falha, em vez de gerar um arquivo com
 * nome inválido. Uma falha isolada não interrompe o processamento das
 * demais páginas (mesmo espírito de `processarAluno`/resumo em
 * `src/index.js`). Retorna o resumo (útil para scripts e automação).
 */
async function executar() {
  const { caminhoInput, pastaOutput } = validarArgumentos(lerArgumentosBrutos());
  fs.mkdirSync(pastaOutput, { recursive: true });

  // Achado de QA (Etapa 7): o PDF de entrada pode vir criptografado (AES —
  // comum em arquivos assinados pelo Certisign). `lerCertificados`/
  // `salvarPaginas` abrem esse tipo de arquivo sem erro (`ignoreEncryption`),
  // mas o conteúdo das páginas fica cifrado nos PDFs gerados, que qualquer
  // leitor mostra em branco. Normalizamos a entrada uma única vez aqui —
  // ver src/pdfDecrypt.js para detalhes.
  console.log('Preparando PDF de entrada (removendo criptografia, se houver)...');
  const { caminho: caminhoDecriptado, limpar } = await prepararEntradaDecriptada(caminhoInput);

  try {
    console.log(`Lendo certificados de: ${caminhoInput}`);
    const certificados = await lerCertificados(caminhoDecriptado);
    console.log(`Páginas encontradas: ${certificados.length}`);

    const resolvidos = resolverNomesArquivos(certificados);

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
        await salvarPaginas(caminhoDecriptado, [cert.indice], caminhoSaida);
        sucessos.push({ pagina: cert.indice + 1, caminho: caminhoSaida });
        console.log(`✅ ${rotulo} -> ${path.basename(caminhoSaida)}`);
      } catch (err) {
        falhas.push({ pagina: cert.indice + 1, motivo: err.message });
        console.log(`❌ ${rotulo}: ${err.message}`);
      }
    }

    console.log('\n===== Resumo =====');
    console.log(`Total de páginas processadas : ${resolvidos.length}`);
    console.log(`Certificados gerados com sucesso : ${sucessos.length}`);
    console.log(`Falhas                        : ${falhas.length}`);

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