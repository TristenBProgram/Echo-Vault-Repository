module.exports = {
  preset: 'jest-expo',
  // The microservices backend in services/ is its own Node project with its own tests.
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/services/'],
  modulePathIgnorePatterns: ['<rootDir>/services/'],
};
