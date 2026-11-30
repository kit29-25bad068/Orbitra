import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const DOMAIN_MODULES = [
  'audit',
  'health',
  'regions',
  // Reserved Phase 3+ module boundaries (architectural guard only):
  'auth',
  'preparedness',
  'alerts',
  'distress',
  'incidents',
  'prioritization',
  'resources',
  'assignments',
  'notifications'
];

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      'frontend/dev-dist/**',
      'docs/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ]
    }
  },
  // Enforce Modular Monolith Boundary Rule (02_SYSTEM_ARCHITECTURE.md §2):
  // Modules under backend/src/modules/<mod>/ MUST NOT reach into internals of sibling modules.
  // Leaf module `audit` MUST NOT depend on any domain module.
  ...DOMAIN_MODULES.map((mod) => {
    const forbiddenGroups = Array.from(
      new Set([
        '../**/internal/**',
        '../**/repositories/**',
        '../**/repo*',
        ...DOMAIN_MODULES.filter((other) => other !== mod).flatMap((other) => [
          `../${other}/*`,
          `../${other}/**`,
          `**/modules/${other}/*`,
          `**/modules/${other}/**`,
          ...(mod !== 'audit' ? [`!../${other}/index.js`, `!../${other}/index`] : [])
        ]),
        ...(mod === 'audit'
          ? DOMAIN_MODULES.filter((other) => other !== 'audit').map((other) => `../${other}`)
          : [])
      ])
    );

    return {
      files: [`backend/src/modules/${mod}/**/*.ts`],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: forbiddenGroups,
                message:
                  'Cross-module internal/SQL access is prohibited (02_SYSTEM_ARCHITECTURE.md §2). Import only approved public module barrel interfaces (`../<module>/index.js`), and keep `audit` a zero-module leaf.'
              }
            ]
          }
        ]
      }
    };
  }),
  // Frontend boundary: browser code must never import backend server code or secrets
  {
    files: ['frontend/src/**/*.ts', 'frontend/src/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/backend/**', '@orbitra/backend', '@orbitra/backend/*'],
              message: 'Frontend PWA must communicate exclusively via @orbitra/shared contracts and HTTPS REST APIs.'
            }
          ]
        }
      ]
    }
  }
);
