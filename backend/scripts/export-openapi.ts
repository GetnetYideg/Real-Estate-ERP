/**
 * Exports the NestJS OpenAPI / Swagger JSON spec offline (no database needed)
 * so the frontend can deterministically run `openapi-typescript`.
 *
 * Usage:
 *   cd backend && npm run build && npx ts-node scripts/export-openapi.ts
 */
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { writeFileSync } from 'fs';
import * as path from 'path';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/setup/app-setup';
import { PrismaService } from '../src/prisma/prisma.service';

async function main(): Promise<void> {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'openapi_export_secret_at_least_32_characters_long';
  process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/realestate_erp_test?schema=public';

  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({
      onModuleInit: async () => Promise.resolve(),
      onModuleDestroy: async () => Promise.resolve(),
      $queryRaw: async () => Promise.resolve([1]),
    })
    .compile();

  const app = mod.createNestApplication();
  configureApp(app, { enableSwagger: false });
  await app.init();

  const config = new DocumentBuilder()
    .setTitle('Real Estate Management ERP API')
    .setDescription('Full ERP REST API (Phases 1–8)')
    .setVersion('8.0.0')
    .addBearerAuth()
    .build();

  const doc = SwaggerModule.createDocument(app, config);
  const outPath = path.resolve(__dirname, '../openapi.json');
  writeFileSync(outPath, JSON.stringify(doc, null, 2));
  await app.close();
  console.log(`Exported OpenAPI spec (${Object.keys(doc.paths).length} paths) to ${outPath}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
