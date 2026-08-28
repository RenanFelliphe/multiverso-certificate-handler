// merge.js
// Une certificados PDF separados em um único arquivo, preservando a ordem
// alfabética dos caminhos encontrados.
//
// Uso:
//   node src/merge.js --input=<pasta> [--output=<arquivo.pdf>]
//   npm run merge -- --input=<pasta> [--output=<arquivo.pdf>]

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { unificarPdfs } = require('./certificateWriter');

const OUTPUT_DIR_PADRAO = path.join(config.paths.outputDir, 'merge');
const OUTPUT_PADRAO = path.join(OUTPUT_DIR_PADRAO, 'certificados-merged.pdf');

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
      input = arg.slice('--input='.length);
    } else if (arg === '--output') {
      output = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--output=')) {
      output = arg.slice('--output='.length);
    }
  }

  if (input === undefined) input = process.env.npm_config_input;
  if (output === undefined) output = process.env.npm_config_output;

  return { input, output };
}

function validarArgumentos({ input, output }) {
  if (!input) {
    throw new Error('--input=<pasta> é obrigatório. Ex.: npm run merge -- --input=output/separados');
  }
  if (!fs.existsSync(input) || !fs.statSync(input).isDirectory()) {
    throw new Error(`--input deve apontar para uma pasta existente: ${input}`);
  }

  const caminhoSaida = output || OUTPUT_PADRAO;
  if (fs.existsSync(caminhoSaida) && fs.statSync(caminhoSaida).isDirectory()) {
    throw new Error(`--output deve apontar para um arquivo PDF, não uma pasta: ${caminhoSaida}`);
  }

  return { pastaInput: input, caminhoSaida };
}

function listarPdfsRecursivamente(pasta) {
  const encontrados = [];
  for (const entrada of fs.readdirSync(pasta, { withFileTypes: true })) {
    const caminho = path.join(pasta, entrada.name);
    if (entrada.isDirectory()) {
      encontrados.push(...listarPdfsRecursivamente(caminho));
    } else if (entrada.isFile() && path.extname(entrada.name).toLowerCase() === '.pdf') {
      encontrados.push(caminho);
    }
  }
  return encontrados.sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

async function executar() {
  const { pastaInput, caminhoSaida } = validarArgumentos(lerArgumentosBrutos());
  fs.mkdirSync(path.dirname(caminhoSaida), { recursive: true });
  const caminhoSaidaAbsoluto = path.resolve(caminhoSaida);
  const caminhosPdfs = listarPdfsRecursivamente(pastaInput).filter(
    (caminhoPdf) => path.resolve(caminhoPdf) !== caminhoSaidaAbsoluto
  );
  if (caminhosPdfs.length === 0) {
    throw new Error(`nenhum arquivo PDF encontrado em: ${pastaInput}`);
  }

  console.log(`Unificando ${caminhosPdfs.length} PDF(s) de: ${pastaInput}`);
  await unificarPdfs(caminhosPdfs, caminhoSaida);
  console.log(`PDF conjunto salvo em: ${caminhoSaida}`);
  return { caminho: caminhoSaida, quantidade: caminhosPdfs.length };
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
  listarPdfsRecursivamente,
};
