import { Module } from '@nestjs/common';
import { AntivirusModule } from '../antivirus/antivirus.module';
import { StorageService } from './storage.service';
import { PublicStorageService } from './public-storage.service';

@Module({
  imports: [AntivirusModule],
  providers: [StorageService, PublicStorageService],
  exports: [StorageService, PublicStorageService],
})
export class StorageModule {}
