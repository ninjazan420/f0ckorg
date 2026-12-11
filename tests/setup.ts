// Vitest setup: jsdom-free Node environment is enough for these unit tests.
// React act environment flag to silence act warnings in render-free tests.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
