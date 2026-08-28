// config.js
// Configuração central do gerador de certificados.
// Alterar posições, fontes, textos ou caminhos aqui — não é necessário mexer no código.

const path = require('path');

module.exports = {
  // --- Caminhos de entrada/saída ---
  paths: {
    template: path.join(__dirname, '..', 'design', 'template', 'template.pdf'),
    dataDir: path.join(__dirname, '..', 'data'),
    outputDir: path.join(__dirname, '..', 'output'),
    fonts: {
      regular: path.join(__dirname, '..', 'design', 'fonts', 'Montserrat-Regular.ttf'),
      bold: path.join(__dirname, '..', 'design', 'fonts', 'Montserrat-Bold.ttf'),
    },
  },

  // --- Página do template ---
  // Dimensões reais do PDF enviado: 842 x 596 pt (paisagem)
  page: {
    width: 842,
    height: 596,
  },

  // --- Texto-modelo do parágrafo principal ---
  // {nome}, {curso} e {cargaHoraria} são substituídos pelos dados do aluno
  // e renderizados em negrito; o restante do texto fica em peso regular.
  paragrafo: {
    template:
      'Certificamos que {nome} concluiu o curso {curso} na Plataforma ' +
      'Multiverso - Rio Pomba Valley - Instituto Energisa com carga ' +
      'horária de {cargaHoraria} horas.',
    // Posição/área reservada para o parágrafo (estimativa inicial —
    // ajuste fino com base no template real e em amostras reduzidas).
    x: 260,
    y: 380,
    maxWidth: 540,
    fontSize: 16,
    lineHeight: 24,
    color: { r: 0.2, g: 0.2, b: 0.2 },
    // 'left' ou 'center' — alinhamento de cada linha dentro de maxWidth.
    align: 'left',
    // Nº máximo de linhas que cabem entre o topo do parágrafo (y) e a linha
    // de data, sem sobrepor. Calculado a partir de paragrafo.y, dataLinha.y
    // e lineHeight, com uma margem de segurança de meia linha — não é um
    // valor "chutado". Ajuste com uma amostra reduzida se necessário.
    maxLinhas: 5,
  },

  // --- Linha "Cataguases, {data}" ---
  dataLinha: {
    x: 260,
    y: 260,
    maxWidth: 520,
    fontSize: 14,
    color: { r: 0.2, g: 0.2, b: 0.2 },
    align: 'left',
  },

  // --- Bloco de assinatura (fixo — igual em todos os certificados) ---
  assinatura: {
    nome: 'Delania Azevedo Cavalcante',
    cargo: 'Gerente de Investimento Social Organizações Sociais do Grupo Energisa',
    x: 260,
    y: 160,
    maxWidth: 320,
    fontSizeNome: 13,
    fontSizeCargo: 11,
    lineGap: 16,
    color: { r: 0.2, g: 0.2, b: 0.2 },
    align: 'left',
  },
};