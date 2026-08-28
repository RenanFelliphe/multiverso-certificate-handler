// reset.js
// Comando de limpeza da pasta de saída — atalho para não precisar abrir o
// gerenciador de arquivos, selecionar tudo dentro de output/ e excluir na
// mão toda vez que quiser reprocessar do zero.
//
// Uso:
//   npm run reset          -> apaga o CONTEÚDO de output/ (arquivos e
//                              subpastas), mas mantém a pasta output/ em si.
//   npm run reset --hard   -> apaga a pasta output/ inteira, inclusive ela
//                              mesma (o próximo `generate`/`separate`
//                              recria a pasta automaticamente).
//
// Isso cobre tanto os certificados de `generate` (output/{Curso}/...)
// quanto os de `separate`/`separate-assinado` (output/separados/,
// output/separados-assinados/, ou qualquer --output apontado para dentro
// de output/) — o comando não distingue a origem, só limpa tudo que está
// dentro da pasta configurada em `config.paths.outputDir`.

const fs = require('fs');
const path = require('path');
const config = require('./config');

/**
 * Lê a flag --hard tanto de `process.argv` (funciona com
 * `node src/reset.js --hard` ou `npm run reset -- --hard`) quanto da
 * variável de ambiente que o npm cria para flags soltas sem "--" (funciona
 * com `npm run reset --hard`) — mesmo padrão de `lerArgumentosBrutos` nos
 * outros comandos do projeto.
 */
function lerArgumentosBrutos() {
  const argv = process.argv.slice(2);
  let hard = argv.includes('--hard');

  if (!hard && process.env.npm_config_hard !== undefined) {
    hard = true;
  }

  return { hard };
}

/**
 * Remove todo o conteúdo de dentro de `pasta` (arquivos e subpastas),
 * mantendo a própria pasta. Retorna a lista de itens removidos (nomes, no
 * nível raiz de `pasta`). Se `pasta` não existir, não faz nada — já está
 * "limpa" por definição.
 */
function limparConteudo(pasta) {
  if (!fs.existsSync(pasta)) {
    return [];
  }

  const itens = fs.readdirSync(pasta);
  for (const item of itens) {
    fs.rmSync(path.join(pasta, item), { recursive: true, force: true });
  }
  return itens;
}

/**
 * Executa o reset: modo padrão limpa o conteúdo de output/ mantendo a
 * pasta; `--hard` remove a pasta output/ por completo.
 */
function executar() {
  const { hard } = lerArgumentosBrutos();
  const outputDir = config.paths.outputDir;

  if (!fs.existsSync(outputDir)) {
    console.log(`ℹ A pasta ${outputDir} não existe — nada para limpar.`);
    return { modo: hard ? 'hard' : 'conteudo', itensRemovidos: [], pastaRemovida: false };
  }

  const stats = fs.statSync(outputDir);
  if (!stats.isDirectory()) {
    throw new Error(`${outputDir} existe, mas não é uma pasta — abortando, nada foi apagado.`);
  }

  if (hard) {
    fs.rmSync(outputDir, { recursive: true, force: true });
    console.log(`✅ Pasta removida por completo (--hard): ${outputDir}`);
    console.log('A pasta será recriada automaticamente na próxima execução de generate/separate.');
    return { modo: 'hard', itensRemovidos: [], pastaRemovida: true };
  }

  const itens = limparConteudo(outputDir);
  console.log(`✅ Conteúdo removido de: ${outputDir}`);
  console.log(`Itens removidos (${itens.length}):`);
  if (itens.length === 0) {
    console.log('  (a pasta já estava vazia)');
  } else {
    itens.forEach((item) => console.log(`  - ${item}`));
  }

  return { modo: 'conteudo', itensRemovidos: itens, pastaRemovida: false };
}

if (require.main === module) {
  try {
    executar();
  } catch (err) {
    console.error('Erro fatal:', err.message);
    process.exit(1);
  }
}

module.exports = {
  executar,
  lerArgumentosBrutos,
  limparConteudo,
};