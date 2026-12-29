import nx from '@nx/eslint-plugin';

export default [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: [
      '**/dist',
      '**/vite.config.*.timestamp*',
      '**/vitest.config.*.timestamp*',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: false,
          ignoredCircularDependencies: [
            ['generation', 'artifacts'],
            ['artifacts', 'documents'],
            ['documents', 'generation'],
            ['llm', 'artifacts'],
            ['artifacts', 'llm'],
            ['llm', 'directories'],
            ['directories', 'llm'],
            ['directories', 'documents'],
            ['documents', 'directories'],
          ],
          allow: ['^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$'],
          depConstraints: [
            {
              sourceTag: 'scope:shared',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
            {
              sourceTag: 'scope:backend',
              onlyDependOnLibsWithTags: ['scope:backend', 'scope:server', 'scope:shared'],
            },
            // Domain libraries may import only their declared supporting features.
            {
              sourceTag: 'feature:billing',
              onlyDependOnLibsWithTags: [
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:evaluations',
              onlyDependOnLibsWithTags: [
                'feature:artifacts',
                'feature:core',
                'feature:llm',
                'feature:billing',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:core',
              onlyDependOnLibsWithTags: [
                'feature:billing',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:agent',
              onlyDependOnLibsWithTags: [
                'feature:core',
                'feature:billing',
                'feature:directories',
                'feature:documents',
                'feature:generation',
                'feature:artifacts',
                'feature:llm',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:generation',
              onlyDependOnLibsWithTags: [
                'feature:documents',
                'feature:artifacts',
                'feature:core',
                'feature:billing',
                'feature:llm',
                'feature:directories',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:documents',
              onlyDependOnLibsWithTags: [
                'feature:core',
                'feature:billing',
                'feature:artifacts',
                'feature:directories',
                'feature:llm',
                'feature:generation',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:artifacts',
              onlyDependOnLibsWithTags: [
                'feature:llm',
                'feature:core',
                'feature:billing',
                'feature:directories',
                'feature:documents',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:llm',
              onlyDependOnLibsWithTags: [
                'feature:core',
                'feature:billing',
                'feature:artifacts',
                'feature:directories',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'feature:directories',
              onlyDependOnLibsWithTags: [
                'feature:core',
                'feature:documents',
                'feature:llm',
                'scope:shared',
                'scope:server',
              ],
            },
            {
              sourceTag: 'scope:server',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
            {
              sourceTag: 'scope:web',
              onlyDependOnLibsWithTags: [
                'scope:shared',
                'scope:ui',
                'scope:client-data',
              ],
            },
            {
              sourceTag: 'scope:admin',
              onlyDependOnLibsWithTags: ['scope:server', 'scope:shared', 'scope:ui'],
            },
            {
              sourceTag: 'scope:mobile-capture',
              onlyDependOnLibsWithTags: [
                'scope:shared',
                'scope:mobile-ui',
                'scope:client-data',
              ],
            },
            {
              sourceTag: 'scope:client-data',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
            {
              sourceTag: 'scope:extension',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      '**/*.ts',
      '**/*.tsx',
      '**/*.cts',
      '**/*.mts',
      '**/*.js',
      '**/*.jsx',
      '**/*.cjs',
      '**/*.mjs',
    ],
    // Override or add rules here
    rules: {},
  },
];
