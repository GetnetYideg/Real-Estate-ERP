import { BadRequestException } from '@nestjs/common';

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

const COMMON_PASSWORDS = new Set([
  '1234567890',
  '12345678901',
  '123456789012',
  '0123456789',
  '9876543210',
  'password123',
  'password1234',
  'password12345',
  'password123!',
  'p@ssword123',
  'p@ssw0rd123',
  'qwerty1234',
  'qwerty12345',
  'qwertyuiop',
  'qwertyuiop123',
  'letmein123',
  'letmein1234',
  'welcome123',
  'welcome1234',
  'welcome2024',
  'welcome2025',
  'welcome2026',
  'admin12345',
  'admin123456',
  'administrator',
  'iloveyou123',
  'sunshine123',
  'princess123',
  'football123',
  'baseball123',
  'dragon1234',
  'monkey1234',
  'superman123',
  'trustno1123',
  'abc1234567',
  'abcdefghij',
  'aaaaaaaaaa',
  '0000000000',
  '1111111111',
  'changeme123',
  'changeme1234',
  'realestate',
  'realestate1',
  'realestate123',
]);

export function validatePasswordStrength(password: string, email?: string): void {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new BadRequestException(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new BadRequestException(`Password must not exceed ${MAX_PASSWORD_LENGTH} characters.`);
  }

  const lower = password.toLowerCase();
  const stripped = lower.replace(/[\s_-]+/g, '');

  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(stripped)) {
    throw new BadRequestException('Password is too common. Please choose a stronger password.');
  }

  if (/^(.)\1+$/.test(password)) {
    throw new BadRequestException('Password is too weak. Avoid repeating a single character.');
  }

  if (email) {
    const localPart = email.split('@')[0]?.toLowerCase();
    if (localPart && localPart.length >= 4 && lower === localPart) {
      throw new BadRequestException('Password must not match your email address.');
    }
  }
}
