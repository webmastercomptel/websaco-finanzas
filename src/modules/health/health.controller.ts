// src/modules/health/health.controller.ts
import { Controller, Get } from '@nestjs/common';
import {
  HealthCheckService,
  HealthCheck,
  MongooseHealthIndicator,
} from '@nestjs/terminus';
import { Public } from '../casl/check-ability.decorator';
import { RedisHealthIndicator } from './redis.health';
import { CorreoHealthIndicator } from './correo.health';
import { FrontendUrlHealthIndicator } from './frontend-url.health';
import { IntegracionComptableHealthIndicator } from './integracion-comptable.health';
import { PqrEstadosHealthIndicator } from './pqr-estados.health';
import { CargosSinLlavesHealthIndicator } from './cargos-sin-llaves.health';

@Controller('health')
@Public()
export class HealthController {
  constructor(
    private health: HealthCheckService,
    private mongoose: MongooseHealthIndicator,
    private redis: RedisHealthIndicator,
    private integracionComptable: IntegracionComptableHealthIndicator,
    private correo: CorreoHealthIndicator,
    private frontendUrl: FrontendUrlHealthIndicator,
    private pqrEstados: PqrEstadosHealthIndicator,
    private cargosSinLlaves: CargosSinLlavesHealthIndicator,
  ) {}

  /**
   * Liveness: the process is up and can serve. No dependency checks — a slow
   * Mongo/Redis must NOT trigger a pod restart, only a readiness removal.
   */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /**
   * Readiness: safe to receive traffic — Mongo AND Redis reachable, and the
   * environment's manual configuration steps done (today: the Comptable
   * integration's URL and shared secret, and the SendGrid key and sender, when
   * each is enabled). Point the load
   * balancer / orchestrator readiness probe here.
   *
   * Both services are managed and remote, so this endpoint doubles as the
   * fastest answer to "are my connection strings right?" — which is exactly
   * what `/conectar-servicios` is meant to check.
   *
   * The Comptable configuration check lives only here, not in `check()`: a
   * wrong URL is fixed by editing the setting and redeploying, never by
   * restarting the instance, and the Dockerfile's HEALTHCHECK probes
   * `check()`, where a restart loop over a config mistake would be exactly the
   * wrong reaction (rule 4: dependency and environment checks belong in
   * readiness). It reads configuration only and never calls Comptable.
   */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.mongoose.pingCheck('mongodb'),
      () => this.redis.pingCheck('redis'),
      () => this.integracionComptable.check('integracion-comptable'),
      () => this.correo.check('correo'),
      () => this.frontendUrl.check('frontend-url'),
      () => this.pqrEstados.check('pqr-estados'),
      () => this.cargosSinLlaves.check('cargos-sin-llaves'),
    ]);
  }

  /**
   * Default endpoint — connectivity only (Mongo + Redis). Used by the
   * Dockerfile HEALTHCHECK, so it must not include per-environment
   * configuration checks; see `ready()`.
   */
  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      () => this.mongoose.pingCheck('mongodb'),
      () => this.redis.pingCheck('redis'),
    ]);
  }
}
