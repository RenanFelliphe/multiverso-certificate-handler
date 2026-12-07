// config.ts
// Central configuration for the certificate generator.
// Change positions, fonts, text or paths here — no need to touch the
// rest of the code.

import path from 'path';
import type { RgbColor } from './types';

interface ParagraphConfig {
  template: string;
  x: number;
  y: number;
  maxWidth: number;
  fontSize: number;
  lineHeight: number;
  color: RgbColor;
  align: 'left' | 'center';
  maxLines: number;
}

interface DateLineConfig {
  x: number;
  y: number;
  maxWidth: number;
  fontSize: number;
  color: RgbColor;
  align: 'left' | 'center';
}

interface SignatureConfig {
  name: string;
  role: string;
  x: number;
  y: number;
  maxWidth: number;
  fontSizeName: number;
  fontSizeRole: number;
  lineGap: number;
  color: RgbColor;
  align: 'left' | 'center';
}

interface AppConfig {
  paths: {
    template: string;
    dataDir: string;
    outputDir: string;
    fonts: {
      regular: string;
      bold: string;
    };
  };
  page: {
    width: number;
    height: number;
  };
  paragraph: ParagraphConfig;
  dateLine: DateLineConfig;
  signature: SignatureConfig;
}

const config: AppConfig = {
  // --- Input/output paths ---
  paths: {
    template: path.join(__dirname, '..', 'design', 'template', 'template.pdf'),
    dataDir: path.join(__dirname, '..', 'data'),
    outputDir: path.join(__dirname, '..', 'output'),
    fonts: {
      regular: path.join(__dirname, '..', 'design', 'fonts', 'Montserrat-Regular.ttf'),
      bold: path.join(__dirname, '..', 'design', 'fonts', 'Montserrat-Bold.ttf'),
    },
  },

  // --- Template page ---
  // Actual dimensions of the supplied PDF: 842 x 596 pt (landscape)
  page: {
    width: 842,
    height: 596,
  },

  // --- Main paragraph text template ---
  // {name}, {course} and {hours} are replaced with the student's data
  // and rendered in bold; the rest of the text is drawn in regular
  // weight. The wording itself is the certificate's actual printed
  // content (in Portuguese, for Brazilian students) and is intentionally
  // not translated.
  paragraph: {
    template:
      'Certificamos que {name} concluiu o curso {course} na Plataforma ' +
      'Multiverso - Rio Pomba Valley - Instituto Energisa com carga ' +
      'horária de {hours} horas.',
    // Position/reserved area for the paragraph (initial estimate — fine
    // tune based on the real template and a small sample run).
    x: 260,
    y: 380,
    maxWidth: 540,
    fontSize: 16,
    lineHeight: 24,
    color: { r: 0.2, g: 0.2, b: 0.2 },
    // 'left' or 'center' — alignment of each line within maxWidth.
    align: 'left',
    // Max number of lines that fit between the top of the paragraph (y)
    // and the date line, without overlapping. Derived from paragraph.y,
    // dateLine.y and lineHeight, with half a line of safety margin — not
    // a guessed value. Adjust with a small sample if needed.
    maxLines: 5,
  },

  // --- "Cataguases, {date}" line ---
  dateLine: {
    x: 260,
    y: 260,
    maxWidth: 520,
    fontSize: 14,
    color: { r: 0.2, g: 0.2, b: 0.2 },
    align: 'left',
  },

  // --- Signature block (fixed — the same for every certificate) ---
  signature: {
    name: 'Delania Azevedo Cavalcante',
    role: 'Gerente de Investimento Social Organizações Sociais do Grupo Energisa',
    x: 260,
    y: 160,
    maxWidth: 320,
    fontSizeName: 13,
    fontSizeRole: 11,
    lineGap: 16,
    color: { r: 0.2, g: 0.2, b: 0.2 },
    align: 'left',
  },
};

export default config;
