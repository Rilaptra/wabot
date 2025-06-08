/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  clearMocks: true, // Automatically clear mock calls and instances between every test
  coverageProvider: "v8", // V8 is the JavaScript engine used by Node.js
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json", "node"],
  testMatch: [ // Patterns Jest uses to detect test files
    "**/__tests__/**/*.[jt]s?(x)",
    "**/?(*.)+(spec|test).[tj]s?(x)"
  ],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: 'tsconfig.json', // or your specific tsconfig file
    }],
  },
  testPathIgnorePatterns: [ // Add this to ignore specific files or directories
    "/node_modules/",
    "<rootDir>/src/commands/chat/user/test.ts"
  ],
  // transformIgnorePatterns might be needed for other ESM modules,
  // but chalk is now manually mocked.
  // transformIgnorePatterns: [
  //   "/node_modules/(?!(some-other-esm-module)/)",
  // ],
};
