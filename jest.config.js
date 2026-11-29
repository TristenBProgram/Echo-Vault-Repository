module.exports = {
  preset: 'jest-expo',
  collectCoverageFrom: ['src/lib/recommendations.ts'],
  coverageReporters: ['text', 'html', 'lcov', 'json-summary'],
  coverageThreshold: {
    './src/lib/recommendations.ts': {
      branches: 95,
      functions: 95,
      lines: 95,
      statements: 95,
    },
  },
};
