// csv.js
// Etapa 2 — Leitura dos dados.
// Lê o CSV de alunos aprovados, valida campos obrigatórios e converte a
// data de conclusão (formato "M/D/AA HH:MM:SS", ex: Microsoft Forms/Excel)
// para o formato por extenso em português (ex: "14 de julho de 2026").

const fs = require('fs');
const csvParser = require('csv-parser');

const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

const CAMPOS_OBRIGATORIOS = ['nome', 'curso', 'cargaHoraria', 'dataConclusao'];

function normalizarTexto(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '')
    .replace(/[-_]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
}

function mapearCampo(nomeCampo) {
  const chave = normalizarTexto(nomeCampo);

  if (['nome', 'nomecompleto', 'aluno'].includes(chave)) return 'nome';
  if (['email', 'emailaddress', 'mail', 'e-mail'].includes(chave)) return 'email';
  if (['curso', 'nomecurso', 'formacao'].includes(chave)) return 'curso';
  if (['cargahoraria', 'horariadecarga', 'carga', 'cargahora'].includes(chave)) return 'cargaHoraria';
  if (['datadeconclusao', 'dataconclusao', 'data', 'datafinalizacao', 'datafinalizacao'].includes(chave)) return 'dataConclusao';

  return null;
}

function detectarSeparador(cabecalho) {
  if (!cabecalho || typeof cabecalho !== 'string') return ',';

  const candidatos = [',', ';', '\t', '|'];
  let melhor = ',';
  let maxCount = -1;

  for (const candidato of candidatos) {
    const count = cabecalho.split(candidato).length - 1;
    if (count > maxCount) {
      maxCount = count;
      melhor = candidato;
    }
  }

  return melhor;
}

function lerPrimeiraLinha(caminhoCsv) {
  const fd = fs.openSync(caminhoCsv, 'r');
  try {
    const buffer = Buffer.alloc(1024);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const conteudo = buffer.slice(0, bytes).toString('utf8');
    return conteudo.split(/\r?\n/)[0].replace(/^\uFEFF/, '') || '';
  } finally {
    fs.closeSync(fd);
  }
}

function formatarDataPorExtenso(valor) {
  if (!valor || typeof valor !== 'string') {
    throw new Error(`data de conclusão vazia ou inválida: "${valor}"`);
  }

  const somenteData = valor.trim().split(' ')[0];
  const partes = somenteData.split('/');

  if (partes.length !== 3) {
    throw new Error(`formato de data não reconhecido: "${valor}"`);
  }

  const mes = parseInt(partes[0], 10);
  const dia = parseInt(partes[1], 10);
  let ano = parseInt(partes[2], 10);

  if (Number.isNaN(mes) || Number.isNaN(dia) || Number.isNaN(ano)) {
    throw new Error(`data de conclusão não numérica: "${valor}"`);
  }

  if (mes < 1 || mes > 12) {
    throw new Error(`mês fora do intervalo (1-12) em "${valor}"`);
  }

  if (dia < 1 || dia > 31) {
    throw new Error(`dia fora do intervalo (1-31) em "${valor}"`);
  }

  if (ano < 100) {
    ano += 2000;
  }

  return `${dia} de ${MESES[mes - 1]} de ${ano}`;
}

function validarCampos(registro) {
  const erros = [];
  for (const campo of CAMPOS_OBRIGATORIOS) {
    const valor = registro[campo];
    if (valor === undefined || valor === null || String(valor).trim() === '') {
      erros.push(`campo obrigatório ausente: "${campo}"`);
    }
  }
  return erros;
}

function lerAlunos(caminhoCsv) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(caminhoCsv)) {
      reject(new Error(`arquivo CSV não encontrado: ${caminhoCsv}`));
      return;
    }

    const alunos = [];
    const erros = [];
    let numeroLinha = 1;
    const primeiraLinha = lerPrimeiraLinha(caminhoCsv);
    const separador = detectarSeparador(primeiraLinha);

    fs.createReadStream(caminhoCsv, { encoding: 'utf8' })
      .pipe(csvParser({ separator: separador }))
      .on('data', (registroBruto) => {
        numeroLinha += 1;
        const registro = {};
        for (const chave of Object.keys(registroBruto)) {
          const campoInterno = mapearCampo(chave.trim());
          if (!campoInterno) continue;
          registro[campoInterno] = (registroBruto[chave] || '').trim();
        }

        const errosCampo = validarCampos(registro);
        if (errosCampo.length > 0) {
          erros.push({ linha: numeroLinha, motivo: errosCampo.join('; ') });
          return;
        }

        let dataPorExtenso;
        try {
          dataPorExtenso = formatarDataPorExtenso(registro.dataConclusao);
        } catch (err) {
          erros.push({ linha: numeroLinha, motivo: err.message });
          return;
        }

        alunos.push({
          nome: registro.nome,
          curso: registro.curso,
          cargaHoraria: registro.cargaHoraria,
          dataConclusao: dataPorExtenso,
        });
      })
      .on('end', () => {
        resolve({ alunos, erros });
      })
      .on('error', (err) => {
        reject(new Error(`falha ao ler o CSV: ${err.message}`));
      });
  });
}

module.exports = {
  lerAlunos,
  formatarDataPorExtenso,
  validarCampos,
};
