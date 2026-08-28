// index.js
// Etapa 4 — Orquestração e nomeação de arquivos.
// Etapa 5 — Tratamento de erros e resumo final.
// Etapa 9 — CLI (--quant / --all) e organização de saída por curso.
//
// Lê o CSV de alunos aprovados, gera um PDF de certificado por aluno e
// salva em output/{curso}/Nome do Aluno-Curso.pdf. Cada aluno é processado
// isoladamente: uma falha não interrompe o processamento dos demais. Ao
// final, imprime um resumo com total processado, sucessos e falhas (com
// motivo).

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const config = require('./config');
const { lerAlunos } = require('./csv');
const { gerarCertificado } = require('./generator');

/**
 * Sanitiza uma string para uso seguro como nome de arquivo ou de pasta:
 * remove caracteres inválidos em Windows/macOS/Linux, aparas espaços e
 * limita o comprimento para evitar nomes absurdamente longos.
 */
function sanitizarNomeArquivo(nome) {
  const semInvalidos = String(nome)
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (semInvalidos === '') {
    throw new Error('resultou em string vazia após sanitização');
  }

  const LIMITE = 150;
  return semInvalidos.length > LIMITE ? semInvalidos.slice(0, LIMITE).trim() : semInvalidos;
}

/**
 * Garante que uma pasta exista, criando-a (e pais) se necessário.
 */
function garantirPasta(caminho) {
  if (!fs.existsSync(caminho)) {
    fs.mkdirSync(caminho, { recursive: true });
  }
}

/**
 * Calcula um caminho de saída livre para o certificado do aluno:
 * output/{curso}/{nome}-{curso}.pdf
 * Organiza os PDFs em uma subpasta por curso (uma pasta nova é criada na
 * primeira vez que aquele curso aparece). Se, por algum motivo, o arquivo
 * já existir (ex.: linha duplicada no CSV), acrescenta um sufixo numérico
 * em vez de sobrescrever — nenhum certificado é perdido silenciosamente.
 */
function caminhoSaidaParaAluno(aluno, pastaOutput) {
  const nomeArquivo = sanitizarNomeArquivo(aluno.nome);
  const nomeCurso = sanitizarNomeArquivo(aluno.curso);

  const pastaCurso = path.join(pastaOutput, nomeCurso);
  garantirPasta(pastaCurso);

  const base = `${nomeArquivo}-${nomeCurso}`;
  let candidato = path.join(pastaCurso, `${base}.pdf`);
  let contador = 2;
  while (fs.existsSync(candidato)) {
    candidato = path.join(pastaCurso, `${base} (${contador}).pdf`);
    contador += 1;
  }

  return candidato;
}

/**
 * curso correspondente. Não captura exceções — quem chama decide como
 * tratar (permite reuso em scripts sem engolir o erro).
 */
async function processarAluno(aluno, pastaOutput = config.paths.outputDir) {
  const caminhoSaida = caminhoSaidaParaAluno(aluno, pastaOutput);

  const pdfBytes = await gerarCertificado(aluno);
  fs.writeFileSync(caminhoSaida, pdfBytes);

  return caminhoSaida;
}

function caminhoSaidaUnificado(pastaOutput) {
  const base = path.join(pastaOutput, 'certificados.pdf');
  if (!fs.existsSync(base)) {
    return base;
  }

  let contador = 2;
  let candidato = path.join(pastaOutput, `certificados (${contador}).pdf`);
  while (fs.existsSync(candidato)) {
    contador += 1;
    candidato = path.join(pastaOutput, `certificados (${contador}).pdf`);
  }
  return candidato;
}

function listarTabelas() {
  if (!fs.existsSync(config.paths.dataDir)) {
    throw new Error(`pasta de tabelas não encontrada: ${config.paths.dataDir}`);
  }

  return fs.readdirSync(config.paths.dataDir, { withFileTypes: true })
    .filter((entrada) => entrada.isFile() && path.extname(entrada.name).toLowerCase() === '.csv')
    .map((entrada) => entrada.name)
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function resolverCaminhoTabela(nomeTabela) {
  const tabelas = listarTabelas();
  if (tabelas.length === 0) {
    throw new Error(`nenhuma tabela CSV encontrada em: ${config.paths.dataDir}`);
  }

  if (!nomeTabela) {
    if (tabelas.length === 1) {
      return path.join(config.paths.dataDir, tabelas[0]);
    }
    throw new Error(
      `há mais de uma tabela CSV em ${config.paths.dataDir}. ` +
      `Informe uma com --table=<nome>. Opções: ${tabelas.join(', ')}`
    );
  }

  const nomeArquivo = path.basename(nomeTabela);
  if (nomeArquivo !== nomeTabela || !tabelas.includes(nomeArquivo)) {
    throw new Error(
      `tabela não encontrada: "${nomeTabela}". ` +
      `Opções disponíveis: ${tabelas.join(', ')}`
    );
  }

  return path.join(config.paths.dataDir, nomeArquivo);
}

// ---------------------------------------------------------------------
// CLI: parsing de argumentos e validações de quantidade
// ---------------------------------------------------------------------

/**
 * Lê --table/--csv, --quant, --all e --as-one tanto de `process.argv` quanto
 * das variáveis de ambiente que o npm cria para flags no formato
 * `--flag=valor`.
 */
function lerArgumentosBrutos() {
  const argv = process.argv.slice(2);
  let quant;
  let all = false;
  let asOne = false;
  let tabela;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--all') {
      all = true;
    } else if (arg === '--as-one') {
      asOne = true;
    } else if (arg === '--table' || arg === '--csv') {
      tabela = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--table=')) {
      tabela = arg.slice('--table='.length);
    } else if (arg.startsWith('--csv=')) {
      tabela = arg.slice('--csv='.length);
    } else if (arg === '--quant') {
      quant = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--quant=')) {
      quant = arg.split('=')[1];
    }
  }

  // Fallback: `npm run generate --quant=5` / `npm run generate --all`
  // (sem "--") expõe os valores via process.env.npm_config_*.
  if (quant === undefined && process.env.npm_config_quant !== undefined) {
    quant = process.env.npm_config_quant;
  }
  if (!all && process.env.npm_config_all !== undefined) {
    all = true;
  }
  if (!asOne && process.env.npm_config_as_one !== undefined) {
    asOne = true;
  }
  if (tabela === undefined) {
    tabela = process.env.npm_config_table || process.env.npm_config_csv;
  }

  return { quantBruto: quant, all, asOne, tabela };
}

/**
 * Valida e interpreta os argumentos brutos, sem ainda conhecer o total de
 * alunos no CSV (isso é validado depois, em `resolverQuantidade`).
 */
function validarArgumentos({ quantBruto, all, asOne = false }) {
  if (all && quantBruto !== undefined) {
    throw new Error(
      'Não é possível usar --quant e --all ao mesmo tempo. Escolha apenas um.'
    );
  }

  if (all) {
    return { modo: 'all', asOne };
  }

  if (quantBruto === undefined) {
    // Atalho: nenhuma quantidade definida -> gera só o primeiro certificado.
    console.log(
      'ℹ Quantidade não definida. Gerando apenas o primeiro certificado ' +
      '(atalho para --quant 1). Use --quant N para escolher a quantidade ' +
      'ou --all para gerar todos.'
    );
    return { modo: 'quant', quant: 1, asOne };
  }

  const quant = Number(quantBruto);
  if (!Number.isInteger(quant) || quant <= 0) {
    throw new Error(
      `Quantidade inválida: "${quantBruto}". Use um número inteiro maior que zero, ex: --quant 5.`
    );
  }

  return { modo: 'quant', quant, asOne };
}

/**
 * Pergunta S/N no terminal e resolve com `true` para respostas que começam
 * com "s" (sim) e `false` para qualquer outra coisa (inclusive Enter vazio).
 */
function perguntarSimNao(pergunta) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`${pergunta} (S/N): `, (resposta) => {
      rl.close();
      resolve(String(resposta).trim().toLowerCase().startsWith('s'));
    });
  });
}

/**
 * Dado o modo/quantidade pedidos e o total de alunos válidos disponíveis,
 * decide quantos certificados de fato serão gerados nesta execução —
 * perguntando ao usuário quando o pedido excede o disponível.
 */
async function resolverQuantidade(intencao, totalAlunos) {
  if (totalAlunos === 0) {
    throw new Error('Não há alunos válidos no CSV para gerar certificados.');
  }

  if (intencao.modo === 'all') {
    return totalAlunos;
  }

  if (intencao.quant > totalAlunos) {
    const confirmar = await perguntarSimNao(
      `Só existem ${totalAlunos} aluno(s) válido(s) na planilha (você pediu ${intencao.quant}). Deseja gerar todos os ${totalAlunos}?`
    );
    if (!confirmar) {
      console.log('Operação cancelada pelo usuário. Nenhum certificado foi gerado.');
      return 0;
    }
    return totalAlunos;
  }

  return intencao.quant;
}

/**
 * Executa o pipeline completo: lê o CSV, gera os certificados da quantidade
 * pedida (--quant N / --all / padrão = 1) e imprime o resumo final. Retorna
 * o resumo (útil para scripts e automação).
 */
async function executar() {
  const argumentos = lerArgumentosBrutos();
  const intencao = validarArgumentos(argumentos);
  const caminhoTabela = resolverCaminhoTabela(argumentos.tabela);

  garantirPasta(config.paths.outputDir);

  console.log(`Lendo alunos de: ${caminhoTabela}`);
  const { alunos: todosAlunos, erros: errosLeitura } = await lerAlunos(caminhoTabela);
  console.log(`Alunos válidos no CSV: ${todosAlunos.length}`);
  if (errosLeitura.length > 0) {
    console.log(`Linhas descartadas na leitura do CSV: ${errosLeitura.length}`);
  }

  const quantidade = await resolverQuantidade(intencao, todosAlunos.length);
  if (quantidade === 0) {
    return { sucessos: [], falhasGeracao: [], errosLeitura, cancelado: true };
  }

  const alunos = todosAlunos.slice(0, quantidade);
  console.log(`Gerando ${alunos.length} de ${todosAlunos.length} certificado(s) disponível(is).\n`);

  const sucessos = [];
  const falhasGeracao = [];
  const pdfs = [];
  const pastaOutput = path.join(
    config.paths.outputDir,
    intencao.asOne ? 'generate-as-one' : 'generate'
  );
  garantirPasta(pastaOutput);
  const caminhoUnificado = intencao.asOne ? caminhoSaidaUnificado(pastaOutput) : null;

  for (const aluno of alunos) {
    try {
      let caminho;
      if (intencao.asOne) {
        pdfs.push(await gerarCertificado(aluno));
        caminho = caminhoUnificado;
      } else {
        caminho = await processarAluno(aluno, pastaOutput);
      }
      sucessos.push({ nome: aluno.nome, caminho });
      console.log(`✅ ${aluno.nome} -> ${intencao.asOne ? 'PDF conjunto' : path.basename(caminho)}`);
    } catch (err) {
      falhasGeracao.push({ nome: aluno.nome, motivo: err.message });
      console.log(`❌ ${aluno.nome}: ${err.message}`);
    }
  }

  if (intencao.asOne && pdfs.length > 0) {
    const { unificarBytes } = require('./certificateWriter');
    await unificarBytes(pdfs, caminhoUnificado);
    console.log(`PDF conjunto salvo em: ${caminhoUnificado}`);
  }

  // --- Resumo final ---
  console.log('\n===== Resumo =====');
  console.log(`Linhas do CSV descartadas na leitura : ${errosLeitura.length}`);
  console.log(`Certificados gerados com sucesso     : ${sucessos.length}`);
  console.log(`Falhas na geração do PDF             : ${falhasGeracao.length}`);
  console.log(`Selecionados nesta execução (--quant/--all): ${alunos.length}`);
  console.log(`Total de alunos válidos no CSV       : ${todosAlunos.length}`);
  console.log(`Total de linhas no CSV (válidos+erro): ${todosAlunos.length + errosLeitura.length}`);

  if (errosLeitura.length > 0) {
    console.log('\nMotivos das linhas descartadas na leitura do CSV:');
    errosLeitura.forEach((e) => console.log(`  linha ${e.linha}: ${e.motivo}`));
  }

  if (falhasGeracao.length > 0) {
    console.log('\nMotivos das falhas na geração do PDF:');
    falhasGeracao.forEach((f) => console.log(`  ${f.nome}: ${f.motivo}`));
  }

  return { sucessos, falhasGeracao, errosLeitura };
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
  listarTabelas,
  resolverCaminhoTabela,
  sanitizarNomeArquivo,
  garantirPasta,
  processarAluno,
};
