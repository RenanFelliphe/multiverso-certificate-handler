// pdfDecrypt.js
// Etapa 7 (achado de QA, fora do plano original) — normalização do PDF de
// entrada antes de `lerCertificados`/`salvarPaginas`.
//
// O PDF assinado pelo Portal de Assinaturas Certisign volta criptografado
// (AES, senha de usuário vazia — abre sem pedir senha em qualquer leitor,
// mas o conteúdo das páginas está cifrado). `pdf-lib` com
// `ignoreEncryption: true` (usado em certificateReader.js e
// certificateWriter.js) só ignora o cabeçalho de criptografia para
// conseguir abrir o arquivo — ele NÃO decripta os content streams. O
// resultado: `salvarPaginas` copia bytes ainda cifrados para os PDFs
// individuais, que qualquer leitor (Preview, Acrobat, pdftoppm, etc.)
// mostra em branco / com erro de stream corrompido.
//
// A correção acontece aqui, uma única vez, no início do pipeline: usamos o
// binário `qpdf` (ferramenta madura e amplamente usada especificamente
// para isso — reescrever um PDF removendo a criptografia, mantendo o
// conteúdo idêntico) para gerar uma cópia temporária já decriptada do PDF
// de entrada. `separate.js`/`separateAssinado.js` passam a usar essa cópia
// para todo o resto do pipeline (leitura de texto E gravação de páginas),
// em vez do arquivo original.
//
// `qpdf --decrypt` é seguro de rodar mesmo se o PDF de entrada já não
// estiver criptografado (vira só uma cópia) — por isso este módulo sempre
// normaliza a entrada, sem tentar adivinhar antes se está ou não
// criptografada.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

/**
 * Roda `qpdf --decrypt <entrada> <saida>` e resolve/rejeita conforme o
 * resultado. qpdf usa código de saída 3 para "sucesso com avisos" (ex.:
 * PDF com alguma inconsistência menor, mas processável) — tratado aqui
 * como sucesso, já que o arquivo de saída é gerado normalmente nesse caso.
 */
function rodarQpdfDecrypt(caminhoEntrada, caminhoSaida) {
  return new Promise((resolve, reject) => {
    execFile('qpdf', ['--decrypt', caminhoEntrada, caminhoSaida], (err, stdout, stderr) => {
      if (err) {
        if (err.code === 'ENOENT') {
          reject(
            new Error(
              "comando 'qpdf' não encontrado no sistema. Instale-o para processar PDFs " +
                'criptografados (comum em arquivos assinados pelo Certisign): ' +
                'Ubuntu/Debian: "apt install qpdf" · macOS: "brew install qpdf" · ' +
                'Windows: https://qpdf.sourceforge.io'
            )
          );
          return;
        }
        // exitCode 3 = sucesso com avisos (qpdf ainda escreve o arquivo de saída).
        if (err.code === 3 && fs.existsSync(caminhoSaida)) {
          resolve();
          return;
        }
        reject(
          new Error(
            `falha ao decriptar PDF de entrada com qpdf (${caminhoEntrada}): ` +
              (stderr || err.message).trim()
          )
        );
        return;
      }
      resolve();
    });
  });
}

/**
 * Recebe o caminho do PDF de entrada (possivelmente criptografado) e
 * devolve o caminho de uma cópia temporária já decriptada, pronta para ser
 * usada por `lerCertificados`/`salvarPaginas`.
 *
 * Retorna `{ caminho, limpar }` — `caminho` é o arquivo a usar dali pra
 * frente; `limpar()` remove o arquivo temporário (chamar num `finally`,
 * já que o comando pode falhar no meio do lote e o temporário não deve
 * ficar para trás em nenhum dos dois casos).
 */
async function prepararEntradaDecriptada(caminhoPdfOriginal) {
  const pastaTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'certificados-decrypt-'));
  const caminhoDecriptado = path.join(pastaTmp, path.basename(caminhoPdfOriginal));

  await rodarQpdfDecrypt(caminhoPdfOriginal, caminhoDecriptado);

  return {
    caminho: caminhoDecriptado,
    limpar() {
      try {
        fs.rmSync(pastaTmp, { recursive: true, force: true });
      } catch {
        // limpeza de temporário nunca deve derrubar o comando principal
      }
    },
  };
}

module.exports = {
  prepararEntradaDecriptada,
};