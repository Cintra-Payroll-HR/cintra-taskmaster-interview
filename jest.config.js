/** @type {import('jest').Config} */
module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    roots: ['<rootDir>/src'],
    testMatch: ['**/__tests__/**/*.test.ts'],
    testPathIgnorePatterns: [
        '/node_modules/',
        '/__tests__/integration/'  // Exclude integration tests by default
    ],
    collectCoverageFrom: [
        'src/**/*.ts',
        '!src/**/*.d.ts',
        '!src/**/__tests__/**'
    ],
    setupFilesAfterEnv: ['<rootDir>/src/__tests__/setup.ts'],
    forceExit: true,
    testTimeout: 120000, // Increased timeout for AI operations
    moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
    transform: {
        '^.+\\.tsx?$': ['ts-jest', {
            tsconfig: {
                module: 'commonjs',
                target: 'es2020',
                esModuleInterop: true,
                allowSyntheticDefaultImports: true
            }
        }],
        '^.+\\.m?jsx?$': ['ts-jest', {
            tsconfig: {
                module: 'commonjs',
                target: 'es2020',
                esModuleInterop: true,
                allowJs: true,
                allowSyntheticDefaultImports: true
            }
        }]
    },
    transformIgnorePatterns: [
        'node_modules/(?!(@modelcontextprotocol|@anthropic-ai|fastmcp)/)'
    ],
    clearMocks: true,
    coverageDirectory: 'coverage',
    coveragePathIgnorePatterns: [
        '/node_modules/',
        '/dist/'
    ]
}; 