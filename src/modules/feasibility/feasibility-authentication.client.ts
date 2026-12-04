import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SpanKind, SpanStatusCode, context, trace } from '@opentelemetry/api';
import axios, { AxiosInstance } from 'axios';
import { ITokenResult } from '../../shared/types/token-result.interface';
import { applyAxiosMonitoring } from 'src/monitoring/apply-axios-monitoring';
import { describeAuthError, maskSecret, safeStringify } from 'src/shared/utils/auth-client-error.util';

const FALLBACK_MESSAGE = 'Failed to obtain a keycloak access_token';

@Injectable()
export class FeasibilityAuthenticationClient {
  constructor(private configService: ConfigService) {
    this.configureService();
    this.configureClient();
    // Keep a final rejection handler in case an unexpected failure escapes obtainToken(),
    // preventing an unhandled rejection from the constructor's fire-and-forget call.
    void this.obtainToken().catch((error) =>
      this.logger.error(
        `Unhandled error obtaining initial Keycloak access_token: ${safeStringify(describeAuthError(error, FALLBACK_MESSAGE))}`,
      ),
    );
  }

  private readonly logger = new Logger(FeasibilityAuthenticationClient.name);

  public client: AxiosInstance;
  private keycloakHost: string;
  private tokenEndpoint: string;
  private clientId: string;
  private clientSecret: string;

  private configureService() {
    this.keycloakHost = this.configService.get('FEASIBILITY_KEYCLOAK_HOST') || this.configService.get('KEYCLOAK_HOST');
    const keycloakRealm = this.configService.get('KEYCLOAK_REALM');
    this.clientId = this.configService.get('KEYCLOAK_CLIENT_FOR_FEASIBILITY_ID');
    this.clientSecret = this.configService.get('KEYCLOAK_CLIENT_FOR_FEASIBILITY_SECRET');
    this.tokenEndpoint = `${this.keycloakHost}/auth/realms/${keycloakRealm}/protocol/openid-connect/token`;
  }

  private configureClient() {
    this.client = axios.create();

    applyAxiosMonitoring(this.client);
  }

  async obtainToken(): Promise<ITokenResult | undefined> {
    const tracer = trace.getTracer('basic');
    const span = tracer.startSpan('Feasibility Client - Obtain Token', {
      kind: SpanKind.CLIENT,
      root: true,
      attributes: {
        ['http.method']: 'POST',
        ['http.host']: this.keycloakHost,
        ['http.target']: this.tokenEndpoint,
        ['http.url']: this.tokenEndpoint,
        ['feasibilityClient.keycloakClientId']: this.clientId,
        ['feasibilityClient.keycloakClientSecret']: maskSecret(this.clientSecret),
      },
    });

    try {
      const tokenResult = await this.client.post<ITokenResult>(
        this.tokenEndpoint,
        new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          grant_type: 'client_credentials',
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-no-trace': true } },
      );
      trace.deleteSpan(context.active());

      return tokenResult.data;
    } catch (error) {
      try {
        const summary = describeAuthError(error, FALLBACK_MESSAGE);

        try {
          span.recordException({
            code: summary.status,
            name: summary.name,
            message: safeStringify(error?.response?.data),
            stack: new Error(summary.message).stack,
          });
          span.setStatus({ code: SpanStatusCode.ERROR, message: summary.name });
        } finally {
          // The span must be ended even if recording the exception above throws.
          span.end();
        }

        this.logger.error(safeStringify(summary));
      } catch {
        // If error reporting fails, fall back to a minimal log message to avoid another
        // exception escaping this error handler.
        this.logger.error(`${FALLBACK_MESSAGE}; error details could not be logged.`);
      }
    }

    return;
  }
}
