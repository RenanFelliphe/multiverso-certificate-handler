-- =====================================================================
-- Fonte fixa Libre Baskerville (Google Fonts, licença OFL)
-- docs/templates/design.md §10
--
-- Instâncias estáticas 400/700, normal e itálico, em backend/design/fonts/.
-- A carga `pnpm --filter backend seed:templates` envia os arquivos ao
-- bucket template-assets.
-- =====================================================================

insert into public.fonts (family, source, regular_path, bold_path, italic_path, bold_italic_path)
values
  ('Libre Baskerville', 'builtin', 'fonts/builtin/LibreBaskerville-Regular.ttf', 'fonts/builtin/LibreBaskerville-Bold.ttf',
     'fonts/builtin/LibreBaskerville-Italic.ttf', 'fonts/builtin/LibreBaskerville-BoldItalic.ttf')
on conflict do nothing;
