import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { AppConfig } from '../config/configuration';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { LocalDiskStorageService } from './storage/local-disk-storage.service';
import { STORAGE_SERVICE } from './storage/storage.interface';

@Module({
  imports: [
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const storage = configService.get<AppConfig['storage']>('storage');
        // Omitting `dest`/`storage` configures Multer's in-memory storage so we can
        // verify magic bytes before persisting to StorageService.
        return {
          limits: {
            fileSize: storage?.maxUploadSizeBytes ?? 10 * 1024 * 1024,
            files: 1,
          },
        };
      },
    }),
  ],
  controllers: [DocumentsController],
  providers: [
    DocumentsService,
    {
      provide: STORAGE_SERVICE,
      useClass: LocalDiskStorageService,
    },
  ],
  exports: [DocumentsService],
})
export class DocumentsModule {}
