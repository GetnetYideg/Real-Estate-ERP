import { configuration } from './configuration';

describe('configuration', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('uses defaults when env vars are unset', () => {
    delete process.env.NODE_ENV;
    delete process.env.PORT;
    expect(configuration()).toEqual({ nodeEnv: 'development', port: 3000 });
  });
});
