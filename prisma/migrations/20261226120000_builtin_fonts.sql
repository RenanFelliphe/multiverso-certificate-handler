-- =====================================================================
-- Fontes fixas do editor de templates (M9 · fase T6)
-- docs/templates/design.md §10
--
-- A lista fixa passa de 1 para 10 famílias do Google Fonts (licença OFL:
-- uso comercial e embutir em PDF permitidos). Arquivos estáticos .ttf em
-- backend/design/fonts/; a carga `pnpm --filter backend seed:templates`
-- envia ao bucket template-assets os que ainda não estão lá (o navegador
-- lê de lá; a API lê a cópia do repositório).
--
-- Variação que a família não tem fica nula: o botão correspondente
-- (negrito/itálico) fica desativado no editor e o PDF nunca simula o estilo.
-- Cinzel não tem itálico; Great Vibes só tem a regular.
--
-- A Montserrat ganha itálico e negrito itálico. Regular e negrito não
-- mudam (são os arquivos do certificado atual).
-- =====================================================================

update public.fonts
   set italic_path = 'fonts/builtin/Montserrat-Italic.ttf',
       bold_italic_path = 'fonts/builtin/Montserrat-BoldItalic.ttf'
 where family = 'Montserrat' and source = 'builtin' and italic_path is null and bold_italic_path is null;

insert into public.fonts (family, source, regular_path, bold_path, italic_path, bold_italic_path)
values
  ('Lato', 'builtin', 'fonts/builtin/Lato-Regular.ttf', 'fonts/builtin/Lato-Bold.ttf',
     'fonts/builtin/Lato-Italic.ttf', 'fonts/builtin/Lato-BoldItalic.ttf'),
  ('Open Sans', 'builtin', 'fonts/builtin/OpenSans-Regular.ttf', 'fonts/builtin/OpenSans-Bold.ttf',
     'fonts/builtin/OpenSans-Italic.ttf', 'fonts/builtin/OpenSans-BoldItalic.ttf'),
  ('Poppins', 'builtin', 'fonts/builtin/Poppins-Regular.ttf', 'fonts/builtin/Poppins-Bold.ttf',
     'fonts/builtin/Poppins-Italic.ttf', 'fonts/builtin/Poppins-BoldItalic.ttf'),
  ('Raleway', 'builtin', 'fonts/builtin/Raleway-Regular.ttf', 'fonts/builtin/Raleway-Bold.ttf',
     'fonts/builtin/Raleway-Italic.ttf', 'fonts/builtin/Raleway-BoldItalic.ttf'),
  ('Playfair Display', 'builtin', 'fonts/builtin/PlayfairDisplay-Regular.ttf', 'fonts/builtin/PlayfairDisplay-Bold.ttf',
     'fonts/builtin/PlayfairDisplay-Italic.ttf', 'fonts/builtin/PlayfairDisplay-BoldItalic.ttf'),
  ('Merriweather', 'builtin', 'fonts/builtin/Merriweather-Regular.ttf', 'fonts/builtin/Merriweather-Bold.ttf',
     'fonts/builtin/Merriweather-Italic.ttf', 'fonts/builtin/Merriweather-BoldItalic.ttf'),
  ('EB Garamond', 'builtin', 'fonts/builtin/EBGaramond-Regular.ttf', 'fonts/builtin/EBGaramond-Bold.ttf',
     'fonts/builtin/EBGaramond-Italic.ttf', 'fonts/builtin/EBGaramond-BoldItalic.ttf'),
  ('Cinzel', 'builtin', 'fonts/builtin/Cinzel-Regular.ttf', 'fonts/builtin/Cinzel-Bold.ttf', null, null),
  ('Great Vibes', 'builtin', 'fonts/builtin/GreatVibes-Regular.ttf', null, null, null)
on conflict do nothing;
