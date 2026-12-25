import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';

export const API_PREFIX = 'api/v1';

export function configureApp(app: INestApplication, options?: { enableSwagger?: boolean }): void {
  const configService = app.get(ConfigService);
  const corsOrigins = configService.get<string[]>('corsOrigins') ?? [
    'http://localhost:5173',
    'http://localhost:3000',
  ];

  app.setGlobalPrefix(API_PREFIX);

  app.use(helmet());
  app.use(cookieParser());

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  if (options?.enableSwagger !== false) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Real Estate Management ERP API')
      .setDescription(
        'Phase 1 (Foundation: Auth, Invitations, RBAC, Audit) + Phase 2 (Core Data: Owners, Tenants, Properties, Units, Documents) + Phase 3 (Lease Management, Deposits, Lifecycle Jobs, Lease PDFs) + Phase 4 (Rent & Billing: Invoices, Proration, Late Fees, Payments, Credits, Statements, Reports)',
      )
      .setVersion('4.0.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }
}
