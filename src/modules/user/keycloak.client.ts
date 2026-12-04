import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SpanKind, SpanStatusCode, context, trace } from '@opentelemetry/api';
import axios, { AxiosError, AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { ITokenResult } from '../../shared/types/token-result.interface';
import { applyAxiosMonitoring } from 'src/monitoring/apply-axios-monitoring';
import { describeAuthError, maskSecret, safeStringify } from 'src/shared/utils/auth-client-error.util';

const FALLBACK_MESSAGE = 'Failed to obtain a keycloak access_token';

@Injectable()
export class KeycloakClient {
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
    this.configureInterceptors();
  }

  private readonly logger = new Logger(KeycloakClient.name);

  public client: AxiosInstance;
  private host: string;
  private adminBaseUrl: string;
  private tokenEndpoint: string;
  private clientId: string;
  private clientSecret: string;
  private currentAccessToken: string;

  private configureService() {
    const realm = this.configService.get('KEYCLOAK_REALM');
    this.host = this.configService.get('KEYCLOAK_HOST');
    this.clientId = this.configService.get('KEYCLOAK_CLIENT_ID');
    this.clientSecret = this.configService.get('KEYCLOAK_CLIENT_SECRET');
    this.tokenEndpoint = `${this.host}/auth/realms/${realm}/protocol/openid-connect/token`;

    this.adminBaseUrl = `${this.host}/auth/admin/realms/${realm}`;
  }

  private configureClient() {
    this.client = axios.create({
      baseURL: this.adminBaseUrl,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    applyAxiosMonitoring(this.client);
  }

  private async obtainToken() {
    const tracer = trace.getTracer('basic');
    const span = tracer.startSpan('Keycloak Client - Obtain Token', {
      kind: SpanKind.CLIENT,
      root: true,
      attributes: {
        ['http.method']: 'POST',
        ['http.host']: this.host,
        ['http.target']: this.tokenEndpoint,
        ['http.url']: this.tokenEndpoint,
        ['keycloakClient.keycloakClientId']: this.clientId,
        ['keycloakClient.keycloakClientSecret']: maskSecret(this.clientSecret),
      },
    });

    let tokenResult: AxiosResponse<ITokenResult, any>;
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
      this.currentAccessToken = tokenResult.data.access_token;
      trace.deleteSpan(context.active());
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

    // Get new token at the half of the lifetime of the token or retry after a minute
    setTimeout(this.obtainToken.bind(this), (tokenResult ? tokenResult.data.expires_in : 120 / 2) * 1_000);
  }

  private configureInterceptors() {
    this.client.interceptors.request.use(this.requestInterceptor.onFullfilled, this.requestInterceptor.onRejected);
  }

  private requestInterceptor = {
    onFullfilled: (config: InternalAxiosRequestConfig<any>) => {
      if (this.currentAccessToken) {
        const authHeader = `Bearer ${this.currentAccessToken}`;
        config.headers.set('Authorization', authHeader);
      }

      return Promise.resolve(config);
    },

    onRejected: (error: AxiosError) => Promise.reject(error),
  };
}
