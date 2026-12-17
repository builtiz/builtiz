import parser from '@typescript-eslint/parser';
import hooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['**/.next/**', '**/coverage/**', '**/dist/**', '**/out/**', 'apps/web/next-env.d.ts', 'apps/web/lib/cn-tables.generated.ts'] },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { parser },
    plugins: { 'react-hooks': hooks },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-control-regex': 'error',
    },
  },
];
