import { BadRequestException } from '@nestjs/common';
import { validatePasswordStrength } from './password.util';

describe('password.util', () => {
  it('accepts strong passwords of at least 10 characters', () => {
    expect(() =>
      validatePasswordStrength('CorrectHorseBattery9!', 'alice@example.com'),
    ).not.toThrow();
  });

  it('rejects passwords shorter than 10 characters', () => {
    expect(() => validatePasswordStrength('Short1!ab')).toThrow(BadRequestException);
  });

  it('rejects common passwords', () => {
    expect(() => validatePasswordStrength('password123')).toThrow(/too common/i);
    expect(() => validatePasswordStrength('Qwerty12345')).toThrow(/too common/i);
  });

  it('rejects repeated single-character passwords', () => {
    expect(() => validatePasswordStrength('zzzzzzzzzzzz')).toThrow(/repeating/i);
  });

  it('rejects password equal to email local part', () => {
    expect(() =>
      validatePasswordStrength('alexander.smith', 'alexander.smith@example.com'),
    ).toThrow(/email/i);
  });
});
