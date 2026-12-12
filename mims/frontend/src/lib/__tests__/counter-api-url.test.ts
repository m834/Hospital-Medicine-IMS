describe('API base URL on an offline counter', () => {
  afterEach(() => {
    delete window.__MIMS_COUNTER_API_URL__;
    jest.resetModules();
  });

  it('uses the server URL from the build when the page is not on a counter', () => {
    jest.isolateModules(() => {
      const { API_BASE_URL, COUNTER_API_URL } = require('../constants');
      expect(COUNTER_API_URL).toBeUndefined();
      expect(API_BASE_URL).toBe(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1');
    });
  });

  it("targets the counter's own API when the counter app sets one", () => {
    window.__MIMS_COUNTER_API_URL__ = 'http://127.0.0.1:47321/api/v1';
    jest.isolateModules(() => {
      const { API_BASE_URL, COUNTER_API_URL } = require('../constants');
      expect(COUNTER_API_URL).toBe('http://127.0.0.1:47321/api/v1');
      expect(API_BASE_URL).toBe('http://127.0.0.1:47321/api/v1');
      expect(require('../api').default.defaults.baseURL).toBe('http://127.0.0.1:47321/api/v1');
    });
  });
});
