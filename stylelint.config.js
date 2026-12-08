// Design-system guard: raw colours and lengths belong in src/styles/tokens.css only.
const RAW_COLOR = [/#[0-9a-f]{3,8}\b/i, /\b(?:rgb|hsl)a?\(/i]
const RAW_PX = /(?<![\w.#-])(?!(?:0|1)px\b)\d*\.?\d+px\b/

const ALLOWED = ['0', '1px', '100%', '50%', 'auto', 'inherit', 'initial', 'unset', 'normal']

export default {
  plugins: ['stylelint-declaration-strict-value'],
  ignoreFiles: [
    'src/styles/tokens.css',
    'dist/**',
    'node_modules/**',
    'wireframes/**',
    'src-tauri/**',
  ],
  overrides: [{ files: ['**/*.vue', '**/*.html'], customSyntax: 'postcss-html' }],
  rules: {
    'scale-unlimited/declaration-strict-value': [
      [
        '/color$/',
        'fill',
        'stroke',
        'border-radius',
        'font-size',
        '/^(padding|margin)(-.+)?$/',
        '/^(row-|column-)?gap$/',
      ],
      {
        ignoreKeywords: ['transparent', 'currentcolor', 'currentColor', 'none', ...ALLOWED],
        ignoreValues: ALLOWED,
        disableFix: true,
        message: 'Use a design token (var(--...)) instead of "${value}" for "${property}".',
      },
    ],
    'declaration-property-value-disallowed-list': [
      {
        '/.*/': RAW_COLOR,
        '/^(padding|margin|gap|row-gap|column-gap|font|font-size|border-radius)(-.+)?$/': [RAW_PX],
      },
      { message: 'Raw colour or length. Use a design token from src/styles/tokens.css.' },
    ],
  },
}
