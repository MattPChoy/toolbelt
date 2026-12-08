import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'
import prettier from 'eslint-config-prettier'

export default [
  { ignores: ['dist/**', 'src-tauri/**', 'wireframes/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: tseslint.parser, sourceType: 'module' },
    },
  },
  {
    // Plugin boundary: plugins may only use @toolbelt/api, vue, and their own files.
    files: ['plugins/**/*.{ts,vue}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/src/host/**', '@tauri-apps/*'],
              message: 'Plugins must go through @toolbelt/api (HostApi).',
            },
            {
              group: ['../../*', '../../../*'],
              message: 'Plugins must not import outside their own folder.',
            },
          ],
        },
      ],
    },
  },
  {
    // Off: TypeScript (vue-tsc) already reports undefined identifiers and knows the DOM/Node globals.
    files: ['**/*.{ts,vue}'],
    rules: { 'no-undef': 'off' },
  },
  prettier,
]
