import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';

export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'Internal Server Error';
    let message: string | string[] = 'An unexpected error occurred.';

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
        error = HttpStatus[statusCode] ?? 'Error';
      } else if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const resObj = exceptionResponse as {
          message?: string | string[];
          error?: string;
        };
        message = resObj.message ?? exception.message;
        error = resObj.error ?? HttpStatus[statusCode] ?? 'Error';
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        statusCode = HttpStatus.CONFLICT;
        error = 'Conflict';
        message = 'A record with this unique value already exists.';
      } else if (exception.code === 'P2025') {
        statusCode = HttpStatus.NOT_FOUND;
        error = 'Not Found';
        message = 'The requested record was not found.';
      } else if (isPostgresExclusionViolation(exception)) {
        statusCode = HttpStatus.CONFLICT;
        error = 'Conflict';
        message = 'The requested lease dates overlap an existing active or expiring lease.';
      } else {
        this.logger.error(`Prisma error ${exception.code} on ${request.method} ${request.url}`);
      }
    } else if (
      typeof exception === 'object' &&
      exception !== null &&
      'name' in exception &&
      exception.name === 'MulterError' &&
      'code' in exception
    ) {
      if (exception.code === 'LIMIT_FILE_SIZE') {
        statusCode = HttpStatus.PAYLOAD_TOO_LARGE;
        error = 'Payload Too Large';
        message = 'Uploaded file exceeds the maximum allowed size.';
      } else {
        statusCode = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Invalid file upload request.';
      }
    } else {
      const errMsg = exception instanceof Error ? exception.message : 'Unknown error';
      this.logger.error(`Unhandled exception on ${request.method} ${request.url}: ${errMsg}`);
    }

    const body: ErrorResponseBody = {
      statusCode,
      error,
      message,
      path: request.url,
      timestamp: new Date().toISOString(),
    };

    response.status(statusCode).json(body);
  }
}

export function isPostgresExclusionViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  const metaCode = (error.meta as { code?: unknown } | undefined)?.code;
  const msg = error.message ?? '';
  return (
    metaCode === '23P01' ||
    msg.includes('23P01') ||
    msg.includes('leases_no_overlapping_active_or_expiring')
  );
}
