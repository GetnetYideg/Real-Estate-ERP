import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream, existsSync } from 'fs';
import { mkdir, unlink, writeFile } from 'fs/promises';
import * as path from 'path';
import { Readable } from 'stream';
import { AppConfig } from '../../config/configuration';
import { StorageService } from './storage.interface';

const SAFE_STORED_NAME_REGEX = /^[a-f0-9-]{16,64}\.(pdf|jpg|png|webp)$/;

@Injectable()
export class LocalDiskStorageService implements StorageService {
  private readonly logger = new Logger(LocalDiskStorageService.name);
  private readonly rootDir: string;

  constructor(private readonly configService: ConfigService) {
    const storage = this.configService.get<AppConfig['storage']>('storage');
    this.rootDir = path.resolve(storage?.path ?? './uploads');
  }

  async save(storedName: string, content: Buffer): Promise<void> {
    const targetPath = this.resolveSafePath(storedName);
    await mkdir(this.rootDir, { recursive: true });
    await writeFile(targetPath, content, { flag: 'wx' });
  }

  async getStream(storedName: string): Promise<Readable> {
    const targetPath = this.resolveSafePath(storedName);
    if (!existsSync(targetPath)) {
      throw new NotFoundException('Stored document file was not found.');
    }
    return Promise.resolve(createReadStream(targetPath));
  }

  async delete(storedName: string): Promise<void> {
    const targetPath = this.resolveSafePath(storedName);
    try {
      await unlink(targetPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        this.logger.warn(`Stored file already absent during delete: ${storedName}`);
        return;
      }
      throw error;
    }
  }

  private resolveSafePath(storedName: string): string {
    if (!SAFE_STORED_NAME_REGEX.test(storedName)) {
      throw new BadRequestException('Invalid stored file identifier.');
    }
    const resolved = path.resolve(this.rootDir, storedName);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      throw new BadRequestException('Invalid storage path.');
    }
    return resolved;
  }
}
