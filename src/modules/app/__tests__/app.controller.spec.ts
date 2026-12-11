import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AppController } from '../app.controller';
import { AppService } from '../app.service';
import { HealthDto } from '../health.dto';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
      imports: [ConfigModule],
    }).compile();

    appController = moduleRef.get<AppController>(AppController);
  });

  describe('getHealth', () => {
    it('should return health', () => {
      const result = new HealthDto();
      jest.spyOn(appController, 'getHealth').mockReturnValue(result);
      expect(appController.getHealth()).toBe(result);
    });

    // The endpoint is unauthenticated. Scanner configuration and reachability tell an anonymous
    // caller when uploads are unprotected, so they stay in the logs and metrics instead.
    it('exposes nothing about the antivirus configuration or the scanner', () => {
      const health = appController.getHealth();

      expect(health).not.toHaveProperty('antivirus');
      expect(JSON.stringify(health)).not.toMatch(/antivirus|scanner|clamav/i);
      expect(Object.keys(health)).toEqual(['softwareVersion', 'releaseDate', 'releaseTime', 'releaseNoOfDate', 'env']);
    });
  });
});
