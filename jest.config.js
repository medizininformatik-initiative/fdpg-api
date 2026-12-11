module.exports = {
  testMatch: ['**/*.spec.ts'],
  // Integration specs need a real container and are run by their own script, never by default.
  testPathIgnorePatterns: ['/node_modules/', '\\.int-spec\\.ts$'],
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': 'ts-jest',
    // sanitize-html's parser (htmlparser2 12 and its dom packages) ships ES modules only; Node 22 loads them, Jest
    // needs them compiled to CommonJS (FDPG-6).
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true } }],
  },
  transformIgnorePatterns: [
    '/node_modules/(?!(htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities)/)',
  ],
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: './',
  modulePaths: ['<rootDir>'],
  modulePathIgnorePatterns: ['<rootDir>/dist/'],
  setupFilesAfterEnv: ['<rootDir>/src/test/setup.ts'],
  collectCoverage: true,
  coverageReporters: ['json', 'lcov', 'text', 'cobertura', 'html'],
  coverageDirectory: 'reports/coverage-unit',
  coveragePathIgnorePatterns: [
    '\\.schema\\.ts',
    '\\.dto\\.ts',
    '\\.client\\.ts',
    '\\.interceptor\\.ts',
    '\\.email\\.ts',
  ],
  reporters: [
    'default',
    [
      'jest-junit',
      {
        outputDirectory: 'reports',
        outputName: 'junit-unit.xml',
      },
    ],
  ],
  collectCoverageFrom: [
    'src/**/*.{js,jsx,ts,tsx}',
    // do not cover types declarations
    '!src/**/*.d.ts',

    '!**/__mocks__/**',
    '!**/__tests__/**',
    '!**/__test__/**',
    '!**/*.spec.ts',
    '!**/*.mock.ts',
    '!**/*.module.ts',
    '!**/main.ts',
    '!**/telemetry.ts',
    '!**/migrations/index.ts',
    '!**/*.migration.ts',
    '!**/*.migration.constants.ts',

    // Libs where we assume that they are tested by the maintainer
    '!src/libs/**',
  ],
};
