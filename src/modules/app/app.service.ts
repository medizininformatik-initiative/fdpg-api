import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthDto } from './health.dto';
import { getBuildInfo } from '../../shared/utils/build-info.util';

@Injectable()
export class AppService {
  health = new HealthDto();

  constructor(private readonly configService: ConfigService) {
    const { softwareVersion, releaseDate } = getBuildInfo();
    this.health.softwareVersion = softwareVersion;
    this.health.releaseDate = releaseDate;
    this.health.releaseTime = this.configService.get('BUILD_TIME');
    this.health.releaseNoOfDate = this.configService.get('BUILD_NO_OF_DATE');
    this.health.env = this.configService.get('ENV');
    this.health.env = this.configService.get('ENV');
  }

  getHealth(): HealthDto {
    return this.health;
  }

  getHello(): string {
    return 'Hello World!';
  }
}
