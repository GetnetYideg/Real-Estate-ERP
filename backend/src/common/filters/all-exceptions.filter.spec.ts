import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AllExceptionsFilter, ErrorResponseBody } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  const filter = new AllExceptionsFilter();

  function createHost(url = '/api/v1/test') {
    const json = jest.fn<void, [ErrorResponseBody]>();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ url, method: 'POST' }),
      }),
    } as unknown as ArgumentsHost;
    return { host, status, json };
  }

  it('formats HttpException with consistent response shape', () => {
    const { host, status, json } = createHost('/api/v1/auth/login');
    filter.catch(new BadRequestException(['email must be an email']), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = json.mock.calls[0][0];
    expect(body.statusCode).toBe(400);
    expect(body.error).toBe('Bad Request');
    expect(body.message).toEqual(['email must be an email']);
    expect(body.path).toBe('/api/v1/auth/login');
    expect(typeof body.timestamp).toBe('string');
  });

  it('hides internal error details on unhandled exceptions', () => {
    const { host, status, json } = createHost('/api/v1/boom');
    filter.catch(new Error('secret database password leaked'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = json.mock.calls[0][0];
    expect(body.statusCode).toBe(500);
    expect(body.message).toBe('An unexpected error occurred.');
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('maps PostgreSQL exclusion constraint violation (23P01) to 409 Conflict', () => {
    const { host, status, json } = createHost('/api/v1/leases/123/activate');
    const err = new Prisma.PrismaClientKnownRequestError(
      'conflicting key value violates exclusion constraint "leases_no_overlapping_active_or_expiring"',
      { code: 'P2010', clientVersion: '6.19.3', meta: { code: '23P01' } },
    );

    filter.catch(err, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json.mock.calls[0][0].message).toMatch(/overlap/i);
  });
});
