// src/app.module.ts
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';

// Configuration
import { buildConfigModuleOptions } from './config/config-module-options';

// Core modules
import { DatabaseModule } from './database/database.module';
import { CommonModule } from './common/common.module';
import { FiltroExcepcionesSentry } from './common/sentry/filtro-sentry';
import { ProcesoModule } from './common/proceso/proceso.module';
import { CaslModule } from './modules/casl/casl.module';
import { AuthModule } from './modules/auth/auth.module';
import { InmueblesModule } from './modules/inmuebles/inmuebles.module';
import { TercerosModule } from './modules/terceros/terceros.module';
import { FacturacionModule } from './modules/facturacion/facturacion.module';
import { EntidadesModule } from './modules/entidades/entidades.module';
import { PlantillasDocumentoModule } from './modules/plantillas-documento/plantillas-documento.module';
import { CopropiedadesModule } from './modules/copropiedades/copropiedades.module';
import { RecibosModule } from './modules/recibos/recibos.module';
import { NotasCreditoModule } from './modules/notas-credito/notas-credito.module';
import { NotasDebitoModule } from './modules/notas-debito/notas-debito.module';
import { NotasContablesModule } from './modules/notas-contables/notas-contables.module';
import { NotasAnticipoModule } from './modules/notas-anticipo/notas-anticipo.module';
import { SaldosInicialesModule } from './modules/saldos-iniciales/saldos-iniciales.module';
import { ConceptosModule } from './modules/conceptos/conceptos.module';
import { UsuariosModule } from './modules/usuarios/usuarios.module';
import { EquipoModule } from './modules/equipo/equipo.module';
import { AccesoResidentesModule } from './modules/acceso-residentes/acceso-residentes.module';
import { ConsultasModule } from './modules/consultas/consultas.module';
import { PortalModule } from './modules/portal/portal.module';
import { RolesModule } from './modules/roles/roles.module';
import { OrganosModule } from './modules/organos/organos.module';
import { CatalogoPermisosModule } from './modules/catalogo-permisos/catalogo-permisos.module';
import { NotificacionesModule } from './modules/notificaciones/notificaciones.module';
import { TareasModule } from './modules/tareas/tareas.module';
import { MantenimientosModule } from './modules/mantenimientos/mantenimientos.module';
import { ActividadesModule } from './modules/actividades/actividades.module';
import { AnunciosModule } from './modules/anuncios/anuncios.module';
import { PqrModule } from './modules/pqr/pqr.module';
import { ZonasModule } from './modules/zonas/zonas.module';
import { DocumentosModule } from './modules/documentos/documentos.module';
import { FacturacionBloqueModule } from './modules/facturacion-bloque/facturacion-bloque.module';
import { ReservasModule } from './modules/reservas/reservas.module';
import { TecnicosModule } from './modules/tecnicos/tecnicos.module';
import { EquiposModule } from './modules/equipos/equipos.module';
import { AuditoriaModule } from './modules/auditoria/auditoria.module';
import { PanelControlModule } from './modules/panel-control/panel-control.module';
import { ConfiguracionModule } from './modules/configuracion/configuracion.module';
import { HealthModule } from './modules/health/health.module';
import { CatalogosModule } from './modules/catalogos/catalogos.module';
import { AdicionContabilidadModule } from './modules/adicion-contabilidad/adicion-contabilidad.module';
import { IntegracionesPanelModule } from './modules/integraciones-panel/integraciones-panel.module';
import { BusquedaModule } from './modules/busqueda/busqueda.module';
import { BusquedaAdministracionModule } from './modules/busqueda-administracion/busqueda-administracion.module';
import { InformeGestionModule } from './modules/informe-gestion/informe-gestion.module';
import { PanelAdministracionModule } from './modules/panel-administracion/panel-administracion.module';
import { EnvioFacturasModule } from './modules/envio-facturas/envio-facturas.module';
import { FacturaPublicaModule } from './modules/factura-publica/factura-publica.module';
import { IngresoPortalModule } from './modules/ingreso-portal/ingreso-portal.module';
import { RestablecerContrasenaModule } from './modules/restablecer-contrasena/restablecer-contrasena.module';
import { InterfazComptableModule } from './modules/interfaz-comptable/interfaz-comptable.module';

/**
 * Bootstrap module: config, the database connection and its schemas, the
 * cross-cutting providers (Redis, Firebase, tenant context) and the
 * authorization layer.
 *
 * `MongooseModule.forRoot` opens the connection; `DatabaseModule` registers the
 * models on it and is @Global, so a feature module injects any model without
 * importing anything.
 *
 * `BullModule.forRootAsync` opens the one shared Redis connection every
 * queue in the app reuses — feature modules only `registerQueue` their own
 * queue name on top of it (see `FacturacionModule`, the first consumer).
 */
@Module({
  imports: [
    ConfigModule.forRoot(buildConfigModuleOptions()),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('app.mongodbUri'),
      }),
    }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: { url: config.get<string>('app.redisUrl') },
      }),
      // No worker opens by itself: `ProcesoModule` opens them when APP_ROLE
      // says this process consumes queues.
      extraOptions: { manualRegistration: true },
    }),
    // Timers for the building-management housekeeping jobs (@Cron). Each one
    // runs under a Redis lock so only one instance executes it.
    ScheduleModule.forRoot(),
    ProcesoModule,
    DatabaseModule,
    CommonModule,
    CaslModule,
    AuthModule,
    InmueblesModule,
    TercerosModule,
    FacturacionModule,
    RecibosModule,
    NotasCreditoModule,
    NotasDebitoModule,
    NotasContablesModule,
    NotasAnticipoModule,
    SaldosInicialesModule,
    EntidadesModule,
    PlantillasDocumentoModule,
    CopropiedadesModule,
    ConceptosModule,
    UsuariosModule,
    EquipoModule,
    AccesoResidentesModule,
    ConsultasModule,
    PortalModule,
    RolesModule,
    OrganosModule,
    CatalogoPermisosModule,
    NotificacionesModule,
    TareasModule,
    MantenimientosModule,
    ActividadesModule,
    AnunciosModule,
    PqrModule,
    ZonasModule,
    DocumentosModule,
    FacturacionBloqueModule,
    ReservasModule,
    TecnicosModule,
    EquiposModule,
    AuditoriaModule,
    PanelControlModule,
    ConfiguracionModule,
    HealthModule,
    CatalogosModule,
    AdicionContabilidadModule,
    IntegracionesPanelModule,
    BusquedaModule,
    BusquedaAdministracionModule,
    InformeGestionModule,
    PanelAdministracionModule,
    InterfazComptableModule,
    EnvioFacturasModule,
    FacturaPublicaModule,
    IngresoPortalModule,
    RestablecerContrasenaModule,
  ],
  // Reports server-side failures when SENTRY_DSN is set (a no-op otherwise).
  providers: [{ provide: APP_FILTER, useClass: FiltroExcepcionesSentry }],
})
export class AppModule {}
