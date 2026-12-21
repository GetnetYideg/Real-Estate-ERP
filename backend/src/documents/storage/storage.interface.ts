import { Readable } from 'stream';

export const STORAGE_SERVICE = Symbol('STORAGE_SERVICE');

export interface UploadedFilePayload {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface StorageService {
  save(storedName: string, content: Buffer): Promise<void>;
  getStream(storedName: string): Promise<Readable>;
  delete(storedName: string): Promise<void>;
}
