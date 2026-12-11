import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ANTIVIRUS_CONFIG } from './antivirus.constants';
import { buildAntivirusConfig } from './antivirus.config';
import { AntivirusService } from './antivirus.service';

/**
 * Global so the scan gate is available to every ingestion path without each module having to
 * remember to import it, which is what an exemption would look like.
 */
@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: ANTIVIRUS_CONFIG,
      inject: [ConfigService],
      useFactory: buildAntivirusConfig,
    },
    AntivirusService,
  ],
  exports: [AntivirusService, ANTIVIRUS_CONFIG],
})
export class AntivirusModule {}
