// Sheets and screens read the safe area; the library ships a stand-in for tests.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
