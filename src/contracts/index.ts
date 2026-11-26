import type { DatosReciboImpresion } from '../common/documentos/datos-impresion.types';

/**
 * API CONTRACT — the Spanish-shaped payloads this backend serves.
 *
 * THE LAW, in one sentence: persistence is in English, the API is in Spanish,
 * and a mapper is the only thing allowed to cross between them.
 *
 * Concretely:
 *  - Mongo schemas, fields and service code use English identifiers.
 *  - Every shape returned to a client is declared HERE, in Spanish.
 *  - Each module owns a `<module>.mapper.ts` of pure functions that turn its
 *    documents into these shapes. Controllers return mapper output, never a
 *    Mongoose document — leaking a document leaks the persistence model and
 *    ties the frontend to it forever.
 *
 * Conventions every shape follows:
 *  - `id` is the Mongo `_id` rendered as a string.
 *  - A human-readable identifier (invoice number, receipt number) lives in
 *    `codigo`, never in `id`.
 *  - Dates are ISO 8601 strings. Formatting for humans is the frontend's job.
 *  - Money is never a formatted string. See the note on Monto below.
 *  - References to things this system does not own (coproperties, units) are
 *    flat id strings, because there is no local collection to populate.
 *
 * The financial document shapes are added one at a time, together with their
 * Mongo schema, once the domain questions behind each has been answered.
 * `Factura`, `Recibo`, `NotaCredito` and `NotaDebito` are here now.
 */

/** An ISO 8601 timestamp, e.g. "2026-08-27T14:32:00.000Z". */
export type IsoDate = string;

/**
 * A monetary amount.
 *
 * Deliberately an alias rather than `number` so the representation can be
 * settled once, in one place, when the invoice schema is designed — floating
 * point pesos and integer centavos are both defensible and the choice must be
 * made deliberately, not inherited from whoever writes the first module.
 * Until then, code against `Monto` and the decision stays cheap.
 */
export type Monto = number;

/** Standard envelope for a paginated listing. */
export interface Paginado<T> {
  items: T[];
  total: number;
  pagina: number;
  porPagina: number;
}

/**
 * A `Paginado` listing that can also carry grand totals over the FULL
 * filtered set. `totales` is present only when the caller opted in
 * (`incluirTotales=true`) — the extra queries are never paid by default.
 * Kept apart from `Paginado` so listings that never offer totals keep their
 * exact shape.
 */
export interface PaginadoConTotales<T, Tot> extends Paginado<T> {
  totales?: Tot;
}

/** Grand totals of a Factura listing (anuladas excluded). */
export interface TotalesFacturas {
  /** Σ Factura.total over the filtered set. */
  total: Monto;
  /** Σ live `SaldoTotalDocumento.saldoPendiente` over the same set. */
  saldoPendiente: Monto;
}

/** Grand totals of a Recibo listing (anulados excluded). */
export interface TotalesRecibos {
  /** Σ Recibo.montoRecibido over the filtered set. */
  montoRecibido: Monto;
  /** Σ live `SaldoDocumentoOrigen.saldoDisponible` over the same set. */
  montoSinAplicar: Monto;
}

/** One unit's outstanding balance, as answered by `GET /inmuebles/saldos`. */
export interface SaldoInmueble {
  inmuebleId: string;
  /** Σ max(0, saldoPendiente) of its emitted FV/ND and active opening balances. */
  saldoPendiente: Monto;
}

/* ── Plantillas de Documento ───────────────────────────────────── */

/**
 * One platform-wide pdfmake template — the `docDefinition` JSON (with
 * `{{nombre}}`-style placeholders) the frontend fills in and renders for a
 * given document type. `docDefinition` is intentionally `Record<string,
 * unknown>` here rather than a typed pdfmake shape: this backend never reads
 * or validates its internals, only stores and returns it opaquely — see
 * `PlantillaDocumento` (schema) for the full reasoning.
 */
export interface PlantillaDocumento {
  tipoDocumento: 'FV' | 'RC' | 'NC' | 'ND' | 'NA' | 'NT';
  version: number;
  docDefinition: Record<string, unknown>;
  fechaActualizacion: IsoDate;
}

/* ── Inmuebles ─────────────────────────────────────────────────── */

/** The party responsible for a unit, as a unit listing needs to show them. */
export interface TitularResumen {
  id: string;
  nombre: string;
  identificacion: string | null;
}

export interface Inmueble {
  id: string;
  codigo: string;
  /** Free-text cross-reference to an external record — e.g. a cadastral id
   *  or the building-management system's own id for this unit, when there
   *  is one. Never used to look anything up internally. */
  referencia: string | null;
  bloque: string | null;
  zona: string | null;
  uso: string | null;
  /** Square metres. */
  area: number | null;
  /** Share of the building, as a percentage. */
  coeficiente: number | null;
  /**
   * Who answers for this unit's charges today. Null while nobody has been
   * recorded — a building is often loaded before its ownership papers are.
   */
  titular: TitularResumen | null;
  /** Current tenant, if any. The invoice stays the owner's (`titular`). */
  arrendatario: TitularResumen | null;
  tipoTitular: 'propietario' | 'arrendatario';
  estadoCartera: 'vigente' | 'juridico' | 'dificil_recaudo';
  /**
   * Whether this unit is billed going forward — `LotesFacturacionService`
   * only ever queries `inactivo` units OUT of a new cycle's preview
   * (product decision, 2026-09-21); a unit already billed keeps every past
   * Factura untouched, same as every other retire-not-delete state in this
   * domain. Not the same axis as `estadoCartera` (collections follow-up on
   * an ACTIVE unit) or `SaldoInicial`/delete (this unit never existed in
   * this system at all).
   */
  estado: 'activo' | 'inactivo';
  /** Free-text notes — see the note on `Inmueble.notes` in the schema. */
  observaciones: string | null;
  /** ISO 8601 — when this unit's record was last saved. */
  fechaActualizacion: IsoDate;
}

/** One row's outcome from a bulk import that could not be created. */
export interface ErrorImportacionInmueble {
  /** 1-based, matching the row order the file was uploaded in. */
  fila: number;
  codigo: string | null;
  mensaje: string;
}

/**
 * Result of importing a batch of units — and, inline, their titulares — at
 * once. The import is an UPSERT BY CODE that never deletes: a row of a known
 * code patches that unit, a row of a new code creates it. Rows are
 * independent: one bad row does not abort the rest, because a 400-unit file
 * with three typos should not have to be re-uploaded whole.
 */
export interface ResultadoImportacionInmuebles {
  total: number;
  /** Rows that created a NEW unit. */
  creados: number;
  /** Rows whose code already existed and patched that unit (also counts rows
   *  that changed nothing: the unit was matched and left as it was). */
  actualizados: number;
  errores: ErrorImportacionInmueble[];
  /** @deprecated Always 0 — an import never deletes. Kept for one release so
   *  a frontend deployed before this change keeps parsing the response. */
  eliminadosAntes: number;
  /** @deprecated Always empty — an import never deletes, so nothing is
   *  skipped for having a Factura. Kept for one release, same reason as
   *  `eliminadosAntes`. */
  bloqueadosPorFactura: string[];
  /** Non-blocking heads-ups about rows that WERE processed (today only
   *  `arrendatario-sin-correo`). Never changes a count. */
  advertencias: AdvertenciaVistaPreviaImportacion[];
}

/** A non-blocking heads-up from the import preview. Never changes a count. */
export interface AdvertenciaVistaPreviaImportacion {
  /** `codigo-parecido`: a different code that reads the same once case,
   *  separators and leading zeros are ignored (see `claveParecida`).
   *  `codigo-repetido-en-archivo`: the code already appeared earlier in the
   *  file — the import patches the same unit, so the last row wins.
   *  `arrendatario-sin-correo`: the row's tenant has no e-mail (neither in
   *  the row nor stored), so it cannot be matched by e-mail on a later import
   *  and it will have no portal access. Also reported by the import itself. */
  tipo:
    | 'codigo-parecido'
    | 'codigo-repetido-en-archivo'
    | 'arrendatario-sin-correo';
  /** 1-based, matching the row order the file was uploaded in. */
  fila: number;
  codigo: string;
  /** For `codigo-parecido`: the similar code. */
  parecidoA?: string;
  /** For `codigo-parecido`: where that similar code lives. */
  origen?: 'existente' | 'archivo';
}

/**
 * Response of `POST /inmuebles/importar/previsualizar`: what importing the
 * same body would do, computed without writing anything. Rows are classified
 * exactly like `importar` classifies them (same validators, same messages).
 *
 * Reconciling with the import's result: `importar` counts every later row of a
 * repeated code as `actualizados` (it patches the unit the first row just
 * created or patched), so a NEW code that appears twice gives `creados` 1 +
 * `actualizados` 1, while the preview reports `aCrear` 1 + `repetidasEnArchivo`
 * 1. `titularesNuevos` counts a NEW identification once however many rows share
 * it; titulares known only by name are not simulated across rows.
 */
export interface VistaPreviaImportacionInmuebles {
  total: number;
  /** Valid rows whose code is not in the coproperty yet. */
  aCrear: number;
  /** Valid rows whose code matches an existing unit. */
  aActualizar: number;
  /** Later occurrences of a code already seen in the file (compared trimmed,
   *  case-insensitive); not counted in `aCrear`/`aActualizar`. */
  repetidasEnArchivo: number;
  /** Counted rows whose titular would be created as a NEW Tercero. */
  titularesNuevos: number;
  /** Counted rows whose tenant would be created as a NEW Tercero (one per
   *  e-mail however many rows share it; tenants known only by name are not
   *  deduplicated across rows). */
  arrendatariosNuevos: number;
  /** Counted rows whose tenant is an EXISTING Tercero of the coproperty found
   *  by e-mail and not yet the unit's tenant — the import would link it. */
  arrendatariosAVincular: number;
  errores: ErrorImportacionInmueble[];
  /** Codes of the rows counted in `aCrear`, capped at 200. */
  codigosACrear: string[];
  codigosACrearTruncado: boolean;
  /** Capped at 500; see `advertenciasTotal`. */
  advertencias: AdvertenciaVistaPreviaImportacion[];
  /** Every warning found, before the cap. */
  advertenciasTotal: number;
  advertenciasTruncado: boolean;
  /** ACTIVE units of the coproperty whose code is not in the file. Rows with
   *  errors still count as present. Empty when `abortaImport`. */
  ausentes: {
    total: number;
    /** Capped at 500. */
    codigos: string[];
    truncado: boolean;
  };
  /** True when a row carries another coproperty's code: `importar` would
   *  abort the WHOLE file with zero writes, so everything else is empty. */
  abortaImport: boolean;
}

/** Response of `POST /inmuebles/dar-de-baja`. */
export interface ResultadoDarDeBajaInmuebles {
  /** Distinct codes requested (trimmed, case-insensitive). */
  solicitados: number;
  /** Units moved from active to inactive. */
  dadosDeBaja: number;
  /** Requested codes whose unit was already inactive. */
  yaInactivos: string[];
  /** Requested codes with no unit in the active coproperty. */
  noEncontrados: string[];
}

/**
 * One row of `GET /inmuebles/exportar-importacion`: a unit and its titular in
 * EXACTLY the column set and order `POST /inmuebles/importar` reads, so the
 * file a person downloads, edits and uploads again round-trips without
 * mapping. Strings are never null (absent → `""`), `area`/`coeficiente` are
 * numbers (absent → `""`). Titular columns
 * come from the joined Tercero and are all `""` for a unit without titular.
 *
 * `estado` is deliberately not a column: the import cannot carry it and never
 * touches it, so an inactive unit stays inactive when its exported row is
 * loaded back.
 */
export interface FilaExportacionInmueble {
  /** The coproperty's own code, repeated on every row — the import's
   *  whole-file safety check. */
  codigoCopropiedad: string;
  codigo: string;
  referencia: string;
  bloque: string;
  zona: string;
  uso: string;
  area: number | '';
  coeficiente: number | '';
  estadoCartera: string;
  contacto: string;
  observaciones: string;
  nom1Titular: string;
  nom2Titular: string;
  ape1Titular: string;
  ape2Titular: string;
  razonSocialTitular: string;
  /** DIAN code, as the import expects it. */
  tipoIdentificacionTitular: string;
  numeroIdentificacionTitular: string;
  digitoVerificacionTitular: string;
  /** Every address of the Tercero joined with `, ` — a separator the
   *  import's email parser splits on, so the round trip is lossless. */
  emailTitular: string;
  telefonoTitular: string;
  direccionTitular: string;
  /** DANE municipality CODE (not the name), as the import expects it. */
  ciudadTitular: string;
  /** The unit's current tenant (`""` when it has none), in the import's own
   *  columns: the import links it by e-mail, or creates it from these. */
  arrendatarioNombre: string;
  arrendatarioTelefono: string;
  /** Every address of the tenant joined with `, `, like `emailTitular`. */
  arrendatarioCorreo: string;
}

/** Response of `GET /inmuebles/exportar-importacion`. */
export interface ExportacionImportacionInmuebles {
  /** The active coproperty's own code. */
  copropiedadCodigo: string;
  /** Every unit of the coproperty (active and inactive), sorted by `codigo`. */
  filas: FilaExportacionInmueble[];
}

/** One column of the coproperty-wide "Listado de Inmuebles" roster — one
 *  recurring charge concept in the catalog. `intereses` is never included:
 *  it is computed from overdue balances, never a flat recurring amount. */
export interface ConceptoListadoInmuebles {
  conceptoId: string;
  nombre: string;
}

/** One unit's row in the roster — its recurring cargo amounts keyed by
 *  `conceptoId`, same "absent key reads as 0" convention as
 *  `DocumentoCarteraPorInmueble.cargosPorConcepto`. */
export interface ItemListadoInmuebles {
  codigo: string;
  titular: string | null;
  area: number | null;
  coeficiente: number | null;
  valores: Record<string, Monto>;
}

/** Response shape for GET /inmuebles/listado — the same roster
 *  `GET /inmuebles/listado.pdf` prints, as JSON: what the frontend's Excel
 *  export button builds its workbook from. */
export interface RespuestaListadoInmuebles {
  copropiedadCodigo: string;
  conceptos: ConceptoListadoInmuebles[];
  items: ItemListadoInmuebles[];
}

/* ── Terceros ──────────────────────────────────────────────────── */

/**
 * A person or company the system bills, collects from, or names on a
 * document — kept apart from Inmueble so correcting a typo today never
 * rewrites what an issued document says. See the note on the Tercero schema.
 */
export interface Tercero {
  id: string;
  tipoPersona: 'natural' | 'juridica';
  /** Full name for a person, trade name for a company. */
  nombre: string;
  /** Split name parts — see the note on `Tercero.nombre` in the schema.
   *  `nom1`/`ape1` for `natural`, `razonSocial` for `juridica`; null when
   *  the party was loaded without them (e.g. the Excel import). */
  nom1: string | null;
  nom2: string | null;
  ape1: string | null;
  ape2: string | null;
  razonSocial: string | null;
  tipoIdentificacion: string | null;
  numeroIdentificacion: string | null;
  digitoVerificacion: string | null;
  /** See the note on `Tercero.emails` (schema) — more than one inbox for
   *  the same party, never null, empty when none is on file. */
  emails: string[];
  telefono: string | null;
  direccion: string | null;
  ciudad: string | null;
  /** DANE municipio/departamento codes paired with `ciudad` — see the note
   *  on `Tercero.cityCode` in the schema. */
  ciudadCodigo: string | null;
  ciudadDepartamentoCodigo: string | null;
  /**
   * What the tax authority requires beyond a name and a general
   * identification. Kept separate from the fields above — see the note on
   * the schema for why collapsing them would be wrong.
   */
  facturacionElectronica: {
    tipoIdentificacion: string | null;
    numeroIdentificacion: string | null;
    digitoVerificacion: string | null;
    /** Economic-activity code (CIIU). */
    codigoCiiu: string | null;
    regimenVentas: string | null;
  };
  responsabilidadesFiscales: string[];
  retieneRenta: boolean;
  retieneIca: boolean;
  estado: 'activo' | 'inactivo';
}

/* ── Facturación ───────────────────────────────────────────────── */

/** The party a Factura was issued to, frozen at the moment of emission. */
export interface TitularFactura {
  nombre: string;
  tipoIdentificacion: string | null;
  numeroIdentificacion: string | null;
  digitoVerificacion: string | null;
  direccion: string | null;
  ciudad: string | null;
  email: string | null;
  telefono: string | null;
}

/** One invoice line, everything about its concept frozen at emission. */
export interface FacturaLinea {
  conceptoId: string;
  nombreConcepto: string;
  tipoConcepto: 'administracion' | 'intereses' | 'otro';
  origen: 'recurrente' | 'novedad' | 'interes';
  /**
   * Id of the NovedadLote this line came from or was overridden by, null for
   * a recurrente/interes line never edited manually. Only meaningful while
   * the parent Lote is still open — the Liquidación screen uses it to decide
   * whether editing this line means PATCHing this id or POSTing a brand-new
   * override.
   */
  novedadId: string | null;
  valorBase: Monto;
  tasaImpuesto: number;
  valorImpuesto: Monto;
  valorTotal: Monto;
  /** This concept's saldo de cartera immediately before/after this line —
   *  frozen at the moment the line was built, never recomputed later. */
  saldoAnterior: Monto;
  nuevoSaldo: Monto;
  /** How much of THIS line is still pending today — unlike
   *  saldoAnterior/nuevoSaldo above, this is live, not a frozen snapshot.
   *  What a Recibo's manual per-concepto distribution is validated and
   *  capped against. */
  saldoPendiente: Monto;
}

/**
 * A concept with pending balance that a Factura/Prefactura does NOT charge
 * this period — display-only ("Valor del mes" is always 0, "Nuevo saldo"
 * equals "Saldo anterior"). Deliberately separate from `lineas`: it is not a
 * charge, never reaches cartera, asiento or any application of payments.
 */
export interface SaldoInformativo {
  conceptoId: string;
  nombreConcepto: string;
  saldoAnterior: Monto;
  /** Always equal to `saldoAnterior` — nothing is charged. */
  nuevoSaldo: Monto;
}

/** One row of the "Cargos del Mes" table inside `DatosPlantillaFactura` —
 *  one concept's saldo anterior / cargos del mes / nuevo saldo, mirroring
 *  the old react-pdf `CuerpoFactura`'s own row shape now that rendering
 *  moved to the frontend (pdfmake). */
export interface CargoPlantillaFactura {
  nombre: string;
  saldoAnterior: Monto;
  cargosDelMes: Monto;
  nuevoSaldo: Monto;
}

/** The issuing coproperty's own header data, as a Factura/Prefactura's
 *  pdfmake template prints it — built directly from the `Copropiedad` the
 *  caller already has in hand, no extra query. Genuinely live/mutable (a
 *  coproperty can rename itself, change its NIT, or toggle its logo at any
 *  time) — exactly why `Factura.printSnapshot` exists: without it, viewing
 *  an old invoice today would show today's emisor data, not what was true
 *  when it was actually issued. */
export interface EmisorPlantillaFactura {
  nombre: string;
  nit: string | null;
  digitoVerificacion: string | null;
  direccion: string | null;
  ciudad: string | null;
  telefono: string | null;
  email: string | null;
  mostrarLogo: boolean;
  /**
   * Pre-composed, print-ready copies of `nit`/`digitoVerificacion` and
   * `direccion`/`ciudad` — additive, the raw fields above stay untouched
   * since other callers (`EncabezadoDocumento`) already rely on them.
   * Mirrors the exact composition the old react-pdf `EncabezadoDocumento`
   * did in-component (`nit-digitoVerificacion`, `direccion - ciudad`),
   * `'—'` when nothing is set — needed now that the pdfmake template can
   * only do plain `{{}}` substitution, no in-template fallback/join logic.
   */
  nitCompleto: string;
  direccionCompleta: string;
  /** `telefono`/`email` pre-composed to `'—'` when absent — same
   *  reasoning as `nitCompleto`/`direccionCompleta` above. */
  telefonoMostrado: string;
  emailMostrado: string;
}

/** A Factura's own frozen DIAN resolution, resolved for printing — `null`
 *  when the invoice was numbered through a plain consecutivo instead (see
 *  `Factura.resolucionId`). `prefijo` here is always the INVOICE's own
 *  frozen prefix, never the resolución's own (possibly since-edited) one —
 *  see `TituloDocumentoService.resolverFactura`'s own docblock. */
export interface ResolucionPlantillaFactura {
  numero: string;
  nombreVisible: string | null;
  prefijo: string;
  rangoDesde: number;
  rangoHasta: number;
  vigenteDesde: IsoDate;
  vigenteHasta: IsoDate | null;
}

/**
 * A conditional block's own gate, pdfmake-template style: the template can
 * only test "is this array empty or not" (via `$repeat` over a table row),
 * never a real `if`, so every optional block in the Factura/Prefactura
 * template is modeled as an array field that is `[]` when the condition is
 * false and `[<oneObject>]` when it's true — see `DatosPlantillaFactura`'s
 * own docblock. `FilaMarcadorFactura` is the shape for a block whose only
 * job is to exist or not (nothing inside it varies) — the WebSACO logo row.
 */
export type FilaMarcadorFactura = Record<string, never>;

/** One row of `DatosPlantillaFactura.referenciaPagoFilas` — see
 *  `FilaMarcadorFactura`'s own docblock. */
export interface ReferenciaPagoFilaFactura {
  referenciaPago: string;
}

/** One row of `DatosPlantillaFactura.ivaFilas` — see
 *  `FilaMarcadorFactura`'s own docblock. */
export interface IvaFilaFactura {
  etiquetaIva: string;
  totalIva: Monto;
}

/** One row of `DatosPlantillaFactura.anticiposFilas` — see
 *  `FilaMarcadorFactura`'s own docblock. */
export interface AnticiposFilaFactura {
  totalAnticipos: Monto;
}

/** One row of `DatosPlantillaFactura.notasFilas` — see
 *  `FilaMarcadorFactura`'s own docblock. */
export interface NotasFilaFactura {
  notas: string;
}

/** One row of `DatosPlantillaFactura.descuentoFilas` — see
 *  `FilaMarcadorFactura`'s own docblock. */
export interface DescuentoFilaFactura {
  fechaLimiteDescuento: IsoDate;
  totalConDescuento: Monto;
}

/** One row of `DatosPlantillaFactura.resolucionFilas` — `textoResolucion` is
 *  the WHOLE footer sentence, pre-composed server-side (including the
 *  conditional " vigente hasta …" tail): the template has no way to append
 *  text conditionally inside a single placeholder, so that branching has to
 *  happen before the data ever reaches it. See `FilaMarcadorFactura`'s own
 *  docblock and `FacturasService`'s own composing helper. */
export interface ResolucionFilaFactura {
  textoResolucion: string;
}

/**
 * Computed totals a Factura/Prefactura's pdfmake template needs beyond its
 * own frozen/previewed fields — relocated from the old react-pdf
 * `contenidoDocumentoFacturacion` (see `FacturasService.datosPlantilla`/
 * `datosPlantillaPreliminar`). For a Factura this travels once, in the same
 * response as `solicitar-generacion` — never re-derived on every `findOne`.
 * For a Prefactura (no issuance moment to freeze at) it is computed fresh on
 * every read, same as the rest of `DocumentoPrefactura`.
 *
 * `tituloDocumento`/`emisor`/`resolucion`/`titular` close a real
 * immutability gap: a live `datosPlantilla` recomputation would otherwise
 * show TODAY's coproperty data, TODAY's "Tabla de Documentos" title and
 * whichever resolución is active TODAY, even for an invoice issued months
 * ago under different values. `Factura.printSnapshot` freezes exactly this
 * shape at PDF-confirmation time so a re-read of an old invoice never drifts
 * — see `FacturasController.obtenerDocumento`.
 */
export interface DatosPlantillaFactura {
  cargos: CargoPlantillaFactura[];
  totalSaldoAnterior: Monto;
  totalCargosDelMes: Monto;
  totalNuevoSaldo: Monto;
  totalIva: Monto;
  etiquetaIva: string;
  /** The inmueble's own "uso" (residencial/comercial/…), read LIVE off
   *  `Inmueble.usage` on every call — unlike `titular`/`emisor`, this is
   *  never frozen into `printSnapshot`: a unit's declared use isn't part of
   *  what a Factura legally certifies at issuance, same category as
   *  `referenciaPago` (`DatosVisualesFactura`), not `titular`/`emisor`. */
  uso: string | null;
  totalAPagar: Monto;
  /** `totalAPagar` menos el descuento por pronto pago y el anticipo
   *  disponible — `null` cuando el documento no ofrece descuento. */
  totalConDescuento: Monto | null;
  referenciaPago: string | null;
  totalAnticipos: Monto;
  notas: string | null;
  /** "Factura de Venta" (from "Tabla de Documentos"), or literally
   *  "Prefactura" for a not-yet-issued preview — see
   *  `TituloDocumentoService`. */
  tituloDocumento: string;
  emisor: EmisorPlantillaFactura;
  /** `null` on a Prefactura (no issuance moment, nothing frozen yet to
   *  show) or when the invoice was numbered through a plain consecutivo. */
  resolucion: ResolucionPlantillaFactura | null;
  /** Equivalent to `totalConDescuento !== null` — a convenience flag so the
   *  template doesn't have to test the other field for `null` itself. */
  tieneDescuentoProntoPago: boolean;
  /** Convenience copy of the Factura's own `titular` (see `Factura.titular`)
   *  — duplicated here ON PURPOSE so the frontend can build a print page
   *  from `datos` alone, without also fetching the parent `Factura`. The
   *  general contract's own `titular` is unaffected and stays the
   *  authoritative one everywhere else. */
  titular: TitularFactura | null;
  /** `titular?.email`, pre-composed to `'—'` when absent — same reasoning
   *  as `EmisorPlantillaFactura.nitCompleto`: the pdfmake template can't do
   *  a `value ?? '—'` fallback itself. */
  titularEmailMostrado: string;
  /** `titular?.telefono`, pre-composed to `'—'` when absent — same
   *  reasoning as `titularEmailMostrado`. */
  titularTelefonoMostrado: string;
  /** `titular.tipoIdentificacion` + `titular.numeroIdentificacion`, joined
   *  and pre-composed to `'—'` when neither is set — same reasoning as
   *  `titularEmailMostrado`. */
  titularIdentificacionMostrada: string;
  /** `totalAPagar` menos `totalAnticipos` — what the template's "Total a
   *  Pagar" band actually prints, computed once here so the template never
   *  has to subtract two placeholders itself. */
  totalAPagarFinal: Monto;
  /** Gates the WebSACO logo inside the letterhead banner — `[{}]` exactly
   *  when `emisor.mostrarLogo` is true, `[]` otherwise. See
   *  `FilaMarcadorFactura`'s own docblock for why this is an array. */
  logoFilas: FilaMarcadorFactura[];
  /** Gates the "Referencia de Pago" line under the title — `[]` when
   *  `referenciaPago` is null. */
  referenciaPagoFilas: ReferenciaPagoFilaFactura[];
  /** Gates the bold IVA row in the totals table — `[]` when `totalIva` is
   *  0. */
  ivaFilas: IvaFilaFactura[];
  /** Gates the bold "Saldo a Favor" row in the totals table — `[]` when
   *  `totalAnticipos` is 0. */
  anticiposFilas: AnticiposFilaFactura[];
  /** Gates the copropiedad's billing-notes box — `[]` when `notas` is
   *  null. */
  notasFilas: NotasFilaFactura[];
  /** Gates the amber "Descuento Pronto Pago" box — `[]` when
   *  `tieneDescuentoProntoPago` is false. */
  descuentoFilas: DescuentoFilaFactura[];
  /** Gates the DIAN resolution footer line — `[]` when `resolucion` is
   *  null. */
  resolucionFilas: ResolucionFilaFactura[];
}

/** A sales invoice ("FV"), only ever created already numbered. */
export interface Factura {
  id: string;
  loteId: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  terceroId: string | null;
  titular: TitularFactura | null;
  prefijo: string;
  numero: number;
  numeroCompleto: string;
  fechaEmision: IsoDate;
  fechaVencimiento: IsoDate;
  periodoDesde: IsoDate;
  periodoHasta: IsoDate;
  lineas: FacturaLinea[];
  /** Conceptos con saldo pendiente que esta factura no cobra — solo se
   *  muestran; nunca suman al subtotal/total. Vacío en facturas anteriores. */
  saldosInformativos: SaldoInformativo[];
  subtotal: Monto;
  totalImpuestos: Monto;
  total: Monto;
  saldoPendiente: Monto;
  /** Early-payment discount this invoice offers — 0 when it has none (mora,
   *  or nothing configured on the lote). See `Factura.discountAmount`. */
  montoDescuento: Monto;
  /** Last date a Recibo still earns `montoDescuento` — null exactly when
   *  `montoDescuento` is 0. */
  fechaLimiteDescuento: IsoDate | null;
  estado: 'emitida' | 'anulada';
  motivoAnulacion: MotivoAnulacionFactura | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
}

/** One entry of `GET /lotes/:id/facturas/documentos` — a plain listing of a
 *  lote's invoices (id + unit code). There is no per-invoice presentation
 *  pointer any more: a lote's invoice run produces ONE combined PDF (one
 *  page per invoice, anchored on the Lote's own id), read via
 *  `GET /lotes/:id/url-lectura` — see `SolicitudGeneracionFacturaLote`. */
export interface DocumentoFacturaLote {
  id: string;
  inmuebleCodigo: string;
}

/** Response of `GET /lotes/:id/inmuebles/:inmuebleId/prefactura/documento`
 *  — a Prefactura has no issuance moment to freeze at, so this is computed
 *  fresh on every request instead of read from a stored field: the current
 *  template (`plantilla_documento` row for `FV`) plus this unit's computed
 *  totals. No `objectPath`/`generatedAt` — a Prefactura never gets a
 *  `presentacion_documento` row, since it is never issued. */
export interface DocumentoPrefactura {
  plantilla: PlantillaDocumento;
  datos: DatosPlantillaFactura;
}

/** Response of `GET /facturas/:id/documento` — a live-computed view of one
 *  already-issued Factura's PDF content: the current template
 *  (`plantilla_documento` row for `FV`) plus this invoice's own computed
 *  totals (`FacturasService.datosPlantilla`), recomputed on every call —
 *  never read from a stored file. The lote's invoice run produces ONE
 *  combined PDF for the whole batch (see `SolicitudGeneracionFacturaLote`/
 *  `LotesController`'s `:id/url-lectura`); reading that file to show a
 *  single invoice would leak every other unit's invoice to whoever is only
 *  entitled to see their own, so this route computes it live instead, same
 *  as `DocumentoPrefactura` above (same shape, on purpose). */
export interface DocumentoFactura {
  plantilla: PlantillaDocumento;
  datos: DatosPlantillaFactura;
}

/** One entry of `GET /lotes/:id/prefacturas/documentos` — same idea as
 *  `DocumentoFacturaLote`, but always computed live: a Prefactura reflects
 *  the lote's current previsualización, edits included, never cached. */
export interface DocumentoPrefacturaLote {
  inmuebleId: string;
  inmuebleCodigo: string;
  datos: DatosPlantillaFactura;
}

/** Response of `POST /lotes/:id/facturas/solicitar-generacion` — a lote's
 *  invoice run produces ONE combined PDF (one page per invoice), so this is
 *  anchored on the LOTE's own id, not any one Factura's: `objectPath`/
 *  `uploadUrl`/`expiresAt` are the single upload target the frontend renders
 *  that combined file to (hoisted to the top level, unlike the old
 *  per-invoice shape this replaced). `facturas` is just each invoice's own
 *  computed `datos` — one page's worth, in the order the combined PDF must
 *  render them. See `FacturasService.datosPlantilla`. */
export interface SolicitudGeneracionFacturaLote {
  plantilla: PlantillaDocumento;
  objectPath: string;
  uploadUrl: string;
  expiresAt: IsoDate;
  facturas: {
    facturaId: string;
    datos: DatosPlantillaFactura;
  }[];
}

/** Response of `POST /lotes-recibos/:id/recibos/solicitar-generacion` — a
 *  lote de recibos' combined PDF (one page per Recibo), same shape and same
 *  reasoning as `SolicitudGeneracionFacturaLote` above: anchored on the
 *  LOTE's own id as `documentoId`, under the SAME `'RC'` code every
 *  individual Recibo already uses — the lote's `_id` never collides with
 *  any Recibo's own `_id`, so no separate type code is needed. `recibos` is
 *  each row's already-computed `RecibosService.datosImpresion` — one page's
 *  worth, in the order the combined PDF renders them. */
export interface SolicitudGeneracionReciboLote {
  plantilla: PlantillaDocumento;
  objectPath: string;
  uploadUrl: string;
  expiresAt: IsoDate;
  recibos: {
    reciboId: string;
    datos: DatosReciboImpresion;
  }[];
}

/** Why a Factura was voided — same catalog as a Nota Crédito's void (no
 *  domain-specific list was requested for this document either). Voiding a
 *  Factura always creates a Nota Crédito behind the scenes (see
 *  `AnularFacturaService`) — this is the Factura's OWN void reason, distinct
 *  from that note's `motivo` (always `'anulacion_factura'` for this path). */
export type MotivoAnulacionFactura =
  | 'error_digitacion'
  | 'error_facturacion'
  | 'duplicado'
  | 'ajuste_contrato'
  | 'otro';

/**
 * One billing run. `previsualizacion` and `novedades` are intentionally NOT
 * sent in full here — only counts. The full `FacturaPreliminar` list is what
 * the (future) Liquidación screen needs and is out of scope for this
 * backend-only plan; exposing counts now avoids a large, unused payload
 * shape that would need revisiting anyway once that screen's real needs are
 * known (see spec §8).
 */
export interface LoteFacturacion {
  id: string;
  numero: number;
  estado: 'borrador' | 'liquidado' | 'consolidado';
  fechaFacturacion: IsoDate;
  fechaVencimiento: IsoDate;
  periodoDesde: IsoDate;
  periodoHasta: IsoDate;
  descuentoProntoPago: number;
  /** Mutually exclusive with `descuentoProntoPago` in practice — only used
   *  when the percentage is 0. See Parámetros de Facturación §4's rule. */
  valorFijoDescuentoProntoPago: number;
  diasGraciaDescuento: number;
  interesMora: number;
  /** Not a ceiling on the mora amount — the minimum overdue balance before
   *  mora is calculated at all. See the note on `lateInterestCap` in
   *  lote-facturacion.schema.ts. */
  topeInteresMora: number | null;
  fechaLimiteDescuento: IsoDate;
  fechaSuspension: IsoDate;
  /** Set only for a "Factura Individual" — a one-off, single-unit lote
   *  created outside the normal monthly cycle, always pinned to the current
   *  period. `null` for an ordinary whole-coproperty lote. See
   *  `LotesFacturacionService.crearIndividual`. */
  inmuebleId: string | null;
  totalNovedades: number;
  totalPrevisualizacion: number;
  resumen: {
    montoTotal: Monto;
    totalFacturas: number;
    totalInmuebles: number;
    tipoDocumento: 'FV';
    /** Número completo (prefijo + consecutivo) de la primera y la última
     *  factura emitidas en este lote — `null` en un lote consolidado antes
     *  de que este campo existiera. */
    primerNumero: string | null;
    ultimoNumero: string | null;
  } | null;
  /** Set while consolidar() is running this lote, null otherwise — lets the
   *  frontend poll and show "fila X de Y" instead of a frozen button. */
  progreso: { actual: number; total: number } | null;
}

/** One unit's computed invoice line as it stands in a Lote's previsualización. */
export interface FacturaPreliminar {
  inmuebleId: string;
  inmuebleCodigo: string;
  terceroId: string | null;
  titular: TitularFactura | null;
  lineas: FacturaLinea[];
  /** Ver `Factura.saldosInformativos`. */
  saldosInformativos: SaldoInformativo[];
  subtotal: Monto;
  totalImpuestos: Monto;
  total: Monto;
}

/**
 * `LoteFacturacion` plus the full previsualización array — what `GET
 * /lotes/:id` returns so the Liquidación screen can render its table.
 * `GET /lotes` (the listing) still returns lean `LoteFacturacion`, since
 * embedding every listed lote's full preview array would be wasted payload.
 */
export interface LoteFacturacionDetalle extends LoteFacturacion {
  previsualizacion: FacturaPreliminar[];
}

/** One row's outcome from consolidando a Lote that could not be numbered. */
export interface ErrorConsolidacion {
  /** 1-based, matching the row order in the Lote's `previsualizacion`. */
  fila: number;
  inmuebleCodigo: string;
  mensaje: string;
}

/**
 * Result of wiping every financial document (Lotes/Facturas, Recibos, Notas
 * Crédito/Débito/Anticipo/Contables, Saldos Iniciales, their derived
 * asientos/saldos, Adición a Contabilidad exports, generated-PDF records and
 * files, and in-progress saldos-iniciales import progress) of the ACTIVE
 * coproperty, so its billing cycle can be replayed from a blank slate.
 *
 * Platform-administrator only, with no coproperty whitelist (it can run on a
 * real client). It refuses with a 409 while a consolidación or a recibos
 * application is in flight, and writes an audit entry (`accion:
 * 'reiniciar'`). Every field is a count of what was deleted;
 * `archivosPdfEliminados` is storage objects, and is 0 when the best-effort
 * storage cleanup failed. See `ReiniciarCicloService`.
 */
export interface ResultadoReinicioCiclo {
  lotesEliminados: number;
  facturasEliminadas: number;
  recibosEliminados: number;
  loteRecibosEliminados: number;
  notasCreditoEliminadas: number;
  notasDebitoEliminadas: number;
  notasAnticipoEliminadas: number;
  notasContablesEliminadas: number;
  aplicacionesEliminadas: number;
  asientosEliminados: number;
  saldosEliminados: number;
  carteraPorDocumentoEliminada: number;
  saldosDocumentoOrigenEliminados: number;
  lotesContabilidadEliminados: number;
  /** "Interfaz a Comptable" lotes withdrawn from Comptable by this reset
   *  (`enviado`/`pendiente` ones), before anything was deleted here. */
  lotesComptableRetirados: number;
  /** `LoteComptable` rows deleted here, every state. */
  lotesComptableEliminados: number;
  /** Withdrawn lotes of this coproperty Comptable deleted from its own list
   *  after the withdrawal (this run's and earlier ones). */
  lotesComptablePurgados: number;
  /** Why that purge failed (the reset still happened), or null. */
  avisoComptable: string | null;
  /** "Envío a residentes" rows (`EnvioFactura`) deleted. */
  enviosFacturaEliminados: number;
  /** Residents' public invoice links (`EnlaceFactura`) deleted. */
  enlacesFacturaEliminados: number;
  saldosInicialesEliminados: number;
  lotesSaldoInicialEliminados: number;
  saldoTotalDocumentoEliminado: number;
  saldosInicialesAnticipoEliminados: number;
  lotesSaldoInicialAnticipoEliminados: number;
  /** `PresentacionDocumento` rows (generated-PDF pointers). */
  presentacionesEliminadas: number;
  /** `ProgresoImportacion` rows of the two saldos-iniciales imports. */
  progresosImportacionEliminados: number;
  /** Generated PDF objects deleted from storage (0 if cleanup failed). */
  archivosPdfEliminados: number;
}

/* ── Consulta de Facturación (reporte de lote) ────────────────────── */

/**
 * One concept's aggregate across a whole lote — dynamic, derived from
 * whichever ConceptoCobro rows actually appear on at least one Factura of
 * the lote. Never the legacy fixed twelve-slot list; a coproperty with 3
 * concepts gets 3 entries here, one with 20 gets 20.
 */
export interface TotalConceptoLote {
  conceptoId: string;
  nombreConcepto: string;
  monto: Monto;
  /** Sum of this concept's own `taxAmount` across the lote — 0 for a
   *  concept that never carries tax. Tells the frontend which concept
   *  column(s) need their own adjoining "IVA" column, so a taxed cargo's
   *  IVA shows right next to it instead of only in the aggregate below. */
  montoIva: Monto;
}

/**
 * One invoice row. `valoresPorConcepto` is keyed by `conceptoId` — the same
 * id space as `totalesPorConcepto` — so the frontend pivots into columns
 * without either side ever naming a concept. A concept this invoice has no
 * line for is simply absent from the map, not zero-filled.
 *
 * `valoresPorConcepto` carries each concept's BASE amount only — same
 * convention as the Factura PDF's "Cargos del Mes" column — so a taxed
 * concept's tax is never silently folded in there. `valoresIvaPorConcepto`
 * (same key space, same "absent means no line" rule) is what makes the
 * row's `total` reconcile with what's actually shown: sum of every
 * `valoresPorConcepto` entry plus every `valoresIvaPorConcepto` entry equals
 * `total`.
 */
export interface FilaConsultaFacturacion {
  /** The Factura's own id — lets the on-screen table link to `/facturas/:id`
   *  ("Ver"), the same way the Facturas list itself does. */
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  tipoDocumento: 'FV';
  prefijo: string;
  numero: number;
  numeroCompleto: string;
  fechaFactura: IsoDate;
  fechaVence: IsoDate;
  titular: TitularFactura | null;
  valoresPorConcepto: Record<string, Monto>;
  valoresIvaPorConcepto: Record<string, Monto>;
  subtotal: Monto;
  totalImpuestos: Monto;
  total: Monto;
  /** Live balance, same `SaldoTotalDocumento`-sourced figure the Facturas
   *  list itself shows — never a frozen field on the Factura. */
  saldoPendiente: Monto;
  estado: 'emitida' | 'anulada';
}

/** Response of `GET /lotes/:id/consulta-facturacion`. */
export interface RespuestaConsultaFacturacion {
  loteId: string;
  loteNumero: number;
  loteEstado: 'borrador' | 'liquidado' | 'consolidado';
  fechaFacturacion: IsoDate;
  fechaVencimiento: IsoDate;
  totalesPorConcepto: TotalConceptoLote[];
  subtotal: Monto;
  totalImpuestos: Monto;
  total: Monto;
  filas: FilaConsultaFacturacion[];
}

/* ── Recibos de Caja ───────────────────────────────────────────── */

/** How a receipt's money arrived. */
export type MedioPago = 'transferencia' | 'cheque' | 'pse' | 'efectivo';

/** Why a Recibo was voided — a fixed list, matching the mockup's
 *  voiding-reason options (design §4). */
export type MotivoAnulacionRecibo =
  | 'error_digitacion'
  | 'error_facturacion'
  | 'duplicado'
  | 'ajuste_contrato'
  | 'otro';

/**
 * A cash receipt ("RC"). `montoAplicado`/`montoSinAplicar` are the only
 * fields that move after creation — see the note on the Recibo schema.
 */
export interface Recibo {
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  terceroId: string;
  prefijo: string;
  numero: number;
  numeroCompleto: string;
  montoRecibido: Monto;
  fechaRecibo: IsoDate;
  medioPago: MedioPago;
  cuentaDestino: string;
  referencia: string | null;
  observaciones: string | null;
  montoAplicado: Monto;
  montoSinAplicar: Monto;
  /** Portion of a payment SURPLUS the user sent to Otros Ingresos instead
   *  of Anticipos (`destinoSobrante: 'otros_ingresos'`), manual mode only —
   *  0 in every other case. Distinct from `montoAplicado`: this money never
   *  touched cartera, so it can't be folded into it (see `RecibosService`'s
   *  own note on the bug this field fixes). */
  montoOtrosIngresos: Monto;
  estado: 'activo' | 'anulado';
  motivoAnulacion: MotivoAnulacionRecibo | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
  /** Set by `solicitarGeneracion` (pending upload) and confirmed by
   *  `confirmarGeneracion` — see `PresentacionDocumento`'s own docblock for
   *  the two-phase write this mirrors. Unlike Factura (batch-only, one
   *  combined PDF per lote — see `SolicitudGeneracionFacturaLote`), a Recibo
   *  is issued and stored one-to-one, so it keeps its own pointer here. */
  objectPath: string | null;
  generatedAt: IsoDate | null;
}

/**
 * One cruce: one application of a Recibo OR a Nota Crédito against a
 * document. `sourceType` discriminates which kind of document made the
 * application — the same row shape serves both, which is what lets the
 * (future) Confirmación y Cruce screen list them side by side (design §3.1).
 * Only `'FV'` (Factura) and `'ND'` (Nota Débito) are implemented as targets.
 */
/** This application's own share of one concepto of the target document —
 *  same breakdown the accounting ledger's per-line credit already uses, so
 *  a Recibo/Nota Crédito detail screen can show "cargo por cargo" exactly
 *  like a Factura's own line table does. */
export interface DetalleConceptoAplicacion {
  conceptoId: string;
  nombreConcepto: string;
  monto: Monto;
}

export interface AplicacionCartera {
  id: string;
  sourceType: 'RC' | 'NC' | 'NA';
  sourceId: string;
  tipoDocumento: 'FV' | 'ND' | 'SI';
  documentoId: string;
  /** The target document's own printed number (e.g. "FV-1") — resolved for
   *  display, never stored on this row itself. `null` when the document
   *  can no longer be resolved (in practice never expected, since financial
   *  documents are never deleted). */
  numeroDocumento: string | null;
  montoAplicado: Monto;
  /** Portion of `montoAplicado` that is early-payment discount, not real
   *  money — 0 in the normal case. See `AplicacionCartera.discountApplied`. */
  montoDescuento: Monto;
  detalleConceptos: DetalleConceptoAplicacion[];
  estado: 'activa' | 'revertida';
  fecha: IsoDate;
}

/**
 * `Recibo` plus the full list of applications it has made — what
 * `GET /recibos/:id` returns. `GET /recibos` (the listing) keeps using lean
 * `Recibo`, same pattern as `LoteFacturacionDetalle`.
 */
export interface ReciboDetalle extends Recibo {
  aplicaciones: AplicacionCartera[];
}

/** One entry of `GET /lotes-recibos/:id/documentos` — a batch's receipts,
 *  each with its own presentation pointer. See `Recibo.objectPath`/
 *  `generatedAt`. Unlike `DocumentoFacturaLote` (Factura moved to one
 *  combined PDF per lote), a Recibo is still stored one-to-one, so this
 *  keeps the per-row pointer. */
export interface DocumentoReciboLote {
  id: string;
  inmuebleCodigo: string;
  objectPath: string | null;
  generatedAt: IsoDate | null;
}

/** One row of a Recibos-por-lote upload. */
export interface LoteRecibosFila {
  inmuebleCodigo: string;
  inmuebleId: string | null;
  fechaPago: IsoDate;
  valorRecibido: Monto;
  reciboId: string | null;
  /** Resolved for display once this row becomes a real Recibo. */
  reciboNumeroCompleto: string | null;
  error: string | null;
}

/**
 * A batch of Recibos de Caja uploaded from a flat file — `borrador`
 * (created, nothing uploaded yet) → `cargado` (file parsed, rows validated,
 * waiting for the totalDigitado check to pass) → `aplicado` (every row
 * without an error became its own real Recibo). See `LoteRecibosService`.
 */
export interface LoteRecibos {
  id: string;
  numero: number;
  estado: 'borrador' | 'cargado' | 'aplicado';
  /** When this batch was created — a domain field the service sets
   *  explicitly, not Mongo's own `timestamps` bookkeeping. */
  creadoEn: IsoDate;
  codigo: string;
  medioPago: 'transferencia' | 'cheque' | 'pse' | 'efectivo';
  cuentaDestino: string | null;
  totalDigitado: Monto;
  /** Sum of `valorRecibido` across every row WITHOUT an error — what the
   *  frontend compares against `totalDigitado` to enable "Actualizar
   *  Cartera". */
  totalFilas: Monto;
  filas: LoteRecibosFila[];
}

/** One row's outcome from `aplicar()`ing a LoteRecibos — mirrors
 *  `ErrorConsolidacion`'s own "best-effort, report per row" shape. */
export interface ErrorAplicacionLoteRecibos {
  fila: number;
  inmuebleCodigo: string;
  mensaje: string;
}

/** One line of `aplicaciones` in `CrearReciboDto`/`AplicarReciboDto` — the
 *  caller's requested cruce against one document. */
export interface AplicacionSolicitada {
  tipoDocumento: 'FV' | 'ND' | 'SI';
  documentoId: string;
  montoAplicado: Monto;
}

/** One document FIFO auto-application could not apply, and why (design §6,
 *  "FIFO automatic mode is best-effort"). */
export interface ErrorAplicacion {
  documentoId: string;
  mensaje: string;
}

/**
 * Result of an application call — manual or FIFO. `errores` is only ever
 * populated in FIFO mode: manual mode either succeeds completely or the
 * whole request is rejected (design §6).
 */
export interface ResultadoAplicacion {
  aplicadas: AplicacionCartera[];
  montoSinAplicar: Monto;
  errores: ErrorAplicacion[];
}

/* ── Notas Crédito ─────────────────────────────────────────────── */

/** Why a Nota Crédito was issued — DIAN's own "Concepto de Corrección para
 *  Notas crédito" catalog (Anexo 1.8-2021 §13.3.4), not this app's own
 *  invention. See the schema's own docblock (`nota-credito.schema.ts`) for
 *  the full citation and the code-1-through-5 ordering these mirror.
 *  `anulacion_factura` ("Anulación de factura electrónica") is valid ONLY
 *  when `NotaCredito.tipoDocumentoAncla === 'FV'` — it names the dedicated
 *  `anularFactura()` flow, which has no Nota Débito equivalent
 *  (`NotasDebitoService.anular()` already covers a full void). Rejected
 *  server-side (`NotasCreditoService.crear()`) against a `'ND'` anchor. */
export type MotivoNotaCredito =
  | 'devolucion_parcial'
  | 'anulacion_factura'
  | 'descuento'
  | 'ajuste_precio'
  | 'otro';

/** Why a Nota Crédito was voided — same catalog as a Recibo's void (design
 *  §5/§8; no domain-specific list was requested for this document). */
export type MotivoAnulacionNotaCredito =
  | 'error_digitacion'
  | 'error_facturacion'
  | 'duplicado'
  | 'ajuste_contrato'
  | 'otro';

/** One line of `distribucion` — how much of `montoTotal` corrects a given
 *  concepto on the anchor invoice (design §3.2/§6, "per-concepto cap"). */
export interface DistribucionNotaCredito {
  conceptoId: string;
  monto: Monto;
}

/**
 * A credit note ("NC"), always issued against exactly one anchor document —
 * a Factura OR a Nota Débito (unlike `Recibo`, design §3.2, which never
 * requires one). `montoAplicado`/`montoSinAplicar` are the only fields that
 * move after creation, same pattern as `Recibo`.
 */
export interface NotaCredito {
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  terceroId: string | null;
  /** Which kind of document `documentoAnclaId` points to. */
  tipoDocumentoAncla: 'FV' | 'ND' | 'SI';
  /** The anchor document's own id — a Factura's or a Nota Débito's,
   *  according to `tipoDocumentoAncla`. */
  documentoAnclaId: string;
  /** The anchor document's own printed number ("FV-1"/"ND-1") — `null` on
   *  the lean listing (`GET /notas-credito`), which never resolves it;
   *  always set on the detail view (`GET /notas-credito/:id`). */
  numeroDocumentoAncla: string | null;
  prefijo: string;
  numero: number;
  numeroCompleto: string;
  /** The date the user declared for this note at creation, validated then
   *  against the coproperty's current billing period — see
   *  `NotaCredito.issueDate` (schema). Falls back to the document's own
   *  `createdAt` for notes created before this field existed. */
  fecha: IsoDate;
  motivo: MotivoNotaCredito;
  montoTotal: Monto;
  distribucion: DistribucionNotaCredito[];
  montoAplicado: Monto;
  montoSinAplicar: Monto;
  observaciones: string | null;
  estado: 'activo' | 'anulado';
  motivoAnulacion: MotivoAnulacionNotaCredito | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
  /** Set by `solicitarGeneracion` (pending upload) and confirmed by
   *  `confirmarGeneracion` — see `Recibo.objectPath`/`generatedAt` for the
   *  shared two-phase write this mirrors. Unlike the old `documentDefinition`
   *  (which `aplicar()` re-froze every time it ran), this is never
   *  re-requested once confirmed: nothing re-renders after issuance under
   *  the new model. */
  objectPath: string | null;
  generatedAt: IsoDate | null;
}

/**
 * `NotaCredito` plus the full list of applications it has made — what
 * `GET /notas-credito/:id` returns. `GET /notas-credito` (the listing) keeps
 * using lean `NotaCredito`, same pattern as `ReciboDetalle`.
 */
export interface NotaCreditoDetalle extends NotaCredito {
  aplicaciones: AplicacionCartera[];
}

/* ── Notas Débito ─────────────────────────────────────────────── */

/** Why a Nota Débito was issued — DIAN's own "Concepto de Corrección para
 *  Notas débito" catalog (Anexo 1.8-2021 §13.2.5), not this app's own
 *  invention. See the schema's own docblock (`nota-debito.schema.ts`) for
 *  the full citation and the code-1-through-4 ordering these mirror. */
export type MotivoNotaDebito =
  'intereses' | 'gastos_por_cobrar' | 'cambio_valor' | 'otro';

/** A debit note ("ND"), always issued against a concepto for an inmueble —
 *  used to charge amounts that are not part of a regular invoice (design §2). */
export interface NotaDebito {
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  terceroId: string | null;
  conceptoId: string;
  motivo: MotivoNotaDebito;
  descripcion: string | null;
  prefijo: string;
  numero: number;
  numeroCompleto: string;
  fechaEmision: IsoDate;
  fechaVencimiento: IsoDate;
  total: Monto;
  saldoPendiente: Monto;
  estado: 'emitida' | 'anulada';
  motivoAnulacion: MotivoAnulacionNotaCredito | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
  /** Set by `solicitarGeneracion` (pending upload) and confirmed by
   *  `confirmarGeneracion` — see `Recibo.objectPath`/`generatedAt`. */
  objectPath: string | null;
  generatedAt: IsoDate | null;
}

/**
 * `NotaDebito` plus the full list of applications it has received — what
 * `GET /notas-debito/:id` returns. `GET /notas-debito` (the listing) keeps
 * using lean `NotaDebito`, same pattern as `ReciboDetalle`.
 */
export interface NotaDebitoDetalle extends NotaDebito {
  aplicaciones: AplicacionCartera[];
}

/* ── Notas de Anticipo ────────────────────────────────────────── */

/** Why a Nota de Anticipo was voided — same shape as the other documents'
 *  void catalogs (design consistency, no domain-specific list requested). */
export type MotivoAnulacionNotaAnticipo =
  'error_digitacion' | 'ajuste_contrato' | 'otro';

/**
 * A "Nota de Anticipo" ("NA") — applies a leftover `montoSinAplicar` against
 * open cartera LATER, as its own auditable document, from the Anticipos
 * module (never from the origin document itself — see `Recibo`'s own note
 * on why there is no `/recibos/:id/aplicar`). `origenTipo` says which
 * collection `reciboOrigenId` points into: `'RC'` a real Recibo, or `'SI'`
 * an opening anticipo balance imported from the client's previous system
 * (`SaldoInicialAnticipo`).
 */
export interface NotaAnticipo {
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  terceroId: string | null;
  origenTipo: 'RC' | 'SI';
  reciboOrigenId: string;
  /** The origin document's number as a person knows it: the Recibo's own
   *  `numeroCompleto`, or — for `'SI'` — the previous system's document in
   *  the same hyphenated shape (`RC-1234`, `tipoDocumentoOriginal-numeroOriginal`).
   *  Never the internal `SI` tag. Resolved live; `null` only if the origin
   *  document can no longer be found. */
  origenNumeroCompleto: string | null;
  prefijo: string;
  numero: number;
  numeroCompleto: string;
  fechaEmision: IsoDate;
  montoAplicado: Monto;
  estado: 'activo' | 'anulado';
  motivoAnulacion: MotivoAnulacionNotaAnticipo | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
  /** Set by `solicitarGeneracion` (pending upload) and confirmed by
   *  `confirmarGeneracion` — see `Recibo.objectPath`/`generatedAt`. */
  objectPath: string | null;
  generatedAt: IsoDate | null;
}

/**
 * `NotaAnticipo` plus the cargo-por-cargo breakdown of what it applied —
 * what `GET /notas-anticipo/:id` returns, same pattern as
 * `NotaDebitoDetalle`.
 */
export interface NotaAnticipoDetalle extends NotaAnticipo {
  aplicaciones: AplicacionCartera[];
}

/* ── Saldos Iniciales (opening cartera balances) ──────────────── */

/** One cargo (concepto) line of a Saldo Inicial's own breakdown. */
export interface SaldoInicialLinea {
  conceptoId: string;
  nombreConcepto: string;
  monto: Monto;
}

/** Why a Saldo Inicial was voided — a narrower catalog than the other
 *  documents' (design consistency): an opening balance is only ever loaded
 *  once, right when a coproperty is onboarded, so the realistic reasons to
 *  undo one are a typo or a duplicate upload. */
export type MotivoAnulacionSaldoInicial =
  'error_digitacion' | 'duplicado' | 'otro';

/**
 * A THIRD cartera charge document, alongside Factura and Nota Débito — one
 * opening balance brought from the client's previous system, aged and
 * collectible exactly like a Factura, but never consuming its numbering.
 * `tipoDocumentoOriginal`/`numeroOriginal` are free text the client typed;
 * `saldoPendiente` is what a future Recibo/Nota Crédito can still collect.
 */
export interface SaldoInicial {
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  tipoDocumentoOriginal: string;
  numeroOriginal: string;
  fecha: IsoDate;
  fechaVencimiento: IsoDate;
  lineas: SaldoInicialLinea[];
  total: Monto;
  saldoPendiente: Monto;
  estado: 'activo' | 'anulado';
  motivoAnulacion: MotivoAnulacionSaldoInicial | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
}

/** One row of a bulk Saldos Iniciales import that could not be applied. */
export interface ErrorImportacionSaldoInicial {
  /** 1-based, matching the row order the file was uploaded in. */
  fila: number;
  inmuebleCodigo: string | null;
  mensaje: string;
}

/**
 * Result of importing a Saldos Iniciales file — rows are independent, one
 * bad row (an unknown código de copropiedad or inmueble, a total that
 * doesn't match its own cargos) never aborts the rest. Mirrors
 * `ResultadoImportacionValoresRecurrentes`'s own shape.
 */
export interface ResultadoImportacionSaldosIniciales {
  total: number;
  importados: number;
  errores: ErrorImportacionSaldoInicial[];
}

/* ── Saldos Iniciales de Anticipo (opening credit balances) ───── */

/** Same narrow catalog as `MotivoAnulacionSaldoInicial`, same reasoning: an
 *  opening anticipo balance is only ever loaded once, at onboarding. */
export type MotivoAnulacionSaldoInicialAnticipo =
  'error_digitacion' | 'duplicado' | 'otro';

/**
 * An opening ANTICIPO (credit) balance brought from the client's previous
 * system — a unit had already paid ahead, and `saldoDisponible` is what a
 * future Nota de Anticipo can still draw down against open cartera. Never a
 * synthetic Recibo (see `SaldoInicialAnticipo`'s own schema docblock) —
 * `tipoDocumentoOriginal`/`numeroOriginal` are the free text the client
 * typed for their own previous receipt (typically `'RC'` and its number).
 */
export interface SaldoInicialAnticipo {
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  tipoDocumentoOriginal: string;
  numeroOriginal: string;
  fecha: IsoDate;
  monto: Monto;
  saldoDisponible: Monto;
  estado: 'activo' | 'anulado';
  motivoAnulacion: MotivoAnulacionSaldoInicialAnticipo | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
}

/**
 * Result of importing a Saldos Iniciales de Anticipo file — same
 * independent-rows behavior as `ResultadoImportacionSaldosIniciales`.
 */
export interface ResultadoImportacionSaldosInicialesAnticipo {
  total: number;
  importados: number;
  errores: ErrorImportacionSaldoInicial[];
}

/* ── Notas Contables ──────────────────────────────────────────── */

/**
 * An accounting reclassification note ("NT") — moves an amount between two
 * ConceptoCobro balances within one inmueble's cartera. One-shot event: no
 * outstandingBalance, no application lifecycle (design §3).
 */
export interface NotaContable {
  id: string;
  inmuebleId: string;
  inmuebleCodigo: string;
  /** The specific Factura/NotaDebito this reclassification's per-document
   *  cartera effect landed on. Null on a note created before this field
   *  existed. */
  tipoDocumento: 'FV' | 'ND' | null;
  documentoId: string | null;
  conceptoOrigenId: string;
  conceptoDestinoId: string;
  fecha: IsoDate;
  monto: Monto;
  descripcion: string;
  prefijo: string;
  numero: number;
  numeroCompleto: string;
  estado: 'activo' | 'anulado';
  motivoAnulacion: MotivoAnulacionNotaCredito | null;
  detalleAnulacion: string | null;
  fechaAnulacion: IsoDate | null;
  /** Set by `solicitarGeneracion` (pending upload) and confirmed by
   *  `confirmarGeneracion` — see `Recibo.objectPath`/`generatedAt`. */
  objectPath: string | null;
  generatedAt: IsoDate | null;
}

/* ── Auxiliar de Cartera (kardex) ────────────────────────────── */

/** `'SI'` rows carry the client's own original code (e.g. "FV", "ND") from
 *  their previous system instead of the literal `'SI'` — see
 *  `SaldoInicial.tipoDocumentoOriginal`'s own schema docblock. The
 *  `(string & {})` member keeps autocomplete on the six real system codes
 *  while still accepting that free text. */
export type TipoDocumentoKardex =
  'FC' | 'RC' | 'NC' | 'ND' | 'NT' | 'NA' | 'SI' | (string & {});

/** One row in the chronological ledger for an inmueble. */
export interface MovimientoKardex {
  fecha: string;
  tipo: TipoDocumentoKardex;
  numeroCompleto: string;
  concepto: string;
  refCruce: string | null;
  debito: number | null;
  credito: number | null;
  saldo: number;
}

/** Response shape for GET /consultas/auxiliar-cartera. */
export interface RespuestaAuxiliarCartera {
  inmuebleId: string;
  inmuebleCodigo: string;
  propietario: string | null;
  desde: string;
  hasta: string;
  saldoInicial: number;
  movimientos: MovimientoKardex[];
  totalDebitos: number;
  totalCreditos: number;
  saldoFinal: number;
}

/* ── Vencimientos de Cartera (aging report) ───────────────────── */

/**
 * One aging bucket. Fixed, universal set (never a per-coproperty catalog
 * like ConceptoCobro) — this is the one place columns-per-bucket is fine,
 * unlike concepts, which are always rows (see ConceptoCobro's own schema
 * comment).
 */
export type RangoVencimiento =
  | 'sinVencer'
  | 'dias_1_30'
  | 'dias_31_60'
  | 'dias_61_90'
  | 'dias_91_120'
  | 'dias_121_180'
  | 'dias_181_360'
  | 'dias_361_720'
  | 'dias_720_mas';

/**
 * One pending Factura or Nota Débito, coproperty-wide, aged as of the
 * cut-off. Falls into exactly one `rango` — `saldo` is that document's full
 * pending amount, not split across buckets.
 */
export interface FilaVencimientoCartera {
  inmuebleId: string;
  inmuebleCodigo: string;
  propietario: string | null;
  /** The owner's phone — printed in the grouped PDF's per-inmueble
   *  header, same as Cartera por Conceptos. */
  celular: string | null;
  /** A Saldo Inicial row carries its own original code (e.g. "FV", "ND")
   *  here instead of the literal "SI" — see `TipoDocumentoKardex`'s own
   *  comment. */
  tipo: 'FV' | 'ND' | 'SI' | (string & {});
  numeroCompleto: string;
  fecha: string;
  vence: string;
  diasMora: number;
  saldo: number;
  rango: RangoVencimiento;
}

/** One aging bucket's total across every pending document. */
export interface RangoVencimientoCartera {
  rango: RangoVencimiento;
  etiqueta: string;
  valor: number;
}

/** Response shape for GET /consultas/vencimientos-cartera. */
export interface RespuestaVencimientosCartera {
  fechaCorte: string;
  filas: FilaVencimientoCartera[];
  rangos: RangoVencimientoCartera[];
  totalCartera: number;
}

/* ── Cartera por Inmueble (single-unit snapshot) ──────────────── */

/**
 * One pending Factura or Nota Débito for one inmueble as of a cut-off date.
 * `cargosPorConcepto` keys by `conceptoId` — one entry per concept charged
 * on this specific document, so the table can lay out one column per
 * concept the coproperty uses (a concept absent from this document simply
 * has no key, read as 0 on the frontend).
 */
export interface DocumentoCarteraPorInmueble {
  /** This document's own `_id` — what a Nota Contable's `documentoId` must
   *  reference to reclassify against it specifically. */
  documentoId: string;
  /** A Saldo Inicial row carries its own original code (e.g. "FV", "ND")
   *  here instead of the literal "SI" — see `TipoDocumentoKardex`'s own
   *  comment. */
  tipo: 'FV' | 'ND' | 'SI' | (string & {});
  numeroCompleto: string;
  fecha: string;
  vence: string | null;
  saldo: number;
  cargosPorConcepto: Record<string, number>;
}

/**
 * One row of the per-concept breakdown. Every concept in the coproperty's
 * catalog is included, zero-balance ones too — concepts are rows here, never
 * columns (see ConceptoCobro's own schema comment on why this codebase
 * replaced the old system's fixed twelve-column design).
 */
export interface CargoCarteraPorConcepto {
  conceptoId: string;
  nombre: string;
  monto: number;
}

/** Response shape for GET /consultas/cartera-por-inmueble. */
export interface RespuestaCarteraPorInmueble {
  inmuebleId: string;
  inmuebleCodigo: string;
  propietario: string | null;
  fechaCorte: string;
  documentos: DocumentoCarteraPorInmueble[];
  cargosPorConcepto: CargoCarteraPorConcepto[];
  saldoTotalCartera: number;
}

/* ── Cartera por Conceptos (coproperty-wide, grouped by inmueble) ── */

/** One column of the report — one charge concept in the coproperty's
 *  catalog. */
export interface ConceptoColumnaCarteraPorConceptos {
  conceptoId: string;
  nombre: string;
}

/** One pending Factura or Nota Débito for one inmueble, always "right now"
 *  — no historical `fecha`, unlike its per-unit sibling
 *  `DocumentoCarteraPorInmueble`. `cargosPorConcepto` keys by `conceptoId`,
 *  same convention: a concept absent from this document simply has no key,
 *  read as 0 on the frontend. */
export interface DocumentoCarteraPorConceptos {
  documentoId: string;
  /** A Saldo Inicial row carries its own original code (e.g. "FV", "ND")
   *  here instead of the literal "SI" — see `TipoDocumentoKardex`'s own
   *  comment. */
  tipo: 'FV' | 'ND' | 'SI' | (string & {});
  numeroCompleto: string;
  fecha: string;
  vence: string | null;
  saldo: number;
  cargosPorConcepto: Record<string, number>;
}

/** One inmueble's pending documents, sorted by fecha ascending (then tipo,
 *  then número as tie-breakers) — the table's grouping row. */
export interface GrupoInmuebleCarteraPorConceptos {
  inmuebleId: string;
  inmuebleCodigo: string;
  titular: string | null;
  celular: string | null;
  /** The inmueble's own collection status — 'vigente' reads as "Vigente" on
   *  screen, the label used everywhere the enum value isn't shown raw. */
  estadoCartera: 'vigente' | 'juridico' | 'dificil_recaudo';
  documentos: DocumentoCarteraPorConceptos[];
  saldoTotal: number;
}

/** Response shape for GET /consultas/cartera-por-conceptos. */
export interface RespuestaCarteraPorConceptos {
  conceptos: ConceptoColumnaCarteraPorConceptos[];
  grupos: GrupoInmuebleCarteraPorConceptos[];
}

/* ── Consecutivos (one document type, sequential, one period) ─── */

/** One column of the report — one charge concept referenced by at least one
 *  row, in the coproperty's own catalog order. */
export interface ConceptoColumnaConsecutivos {
  conceptoId: string;
  nombre: string;
}

/** One document of the chosen type ("código" from the Tabla de Documentos),
 *  issued within the period. `cargosPorConcepto` keys by `conceptoId` — a
 *  concept this specific document never touched simply has no key, read as
 *  0 on the frontend. For a Nota Contable (a pure reclassification) the
 *  origen concepto carries a NEGATIVE value and the destino a positive one,
 *  netting to zero — the honest picture of "moved from X to Y", not a new
 *  charge. */
export interface FilaConsecutivo {
  documentoId: string;
  tipoDocumento: string;
  numeroCompleto: string;
  inmuebleCodigo: string;
  fecha: string;
  /** For a Recibo (`esRecibo`) this is its Valor Recibido. */
  valorTotal: number;
  /** Recibo only, 0 otherwise: the part of the cash received that was not
   *  applied to cartera (nor sent to Otros Ingresos) — what went to
   *  anticipos. Lets the accountant reconcile a receipt: Valor Recibido =
   *  conceptos − Descuento + Otros Ingresos + Anticipos. */
  montoAnticipo: number;
  /** Recibo: the payment surplus sent to Otros Ingresos
   *  (`Recibo.montoOtrosIngresos`). Nota Débito: its whole `total` unless
   *  its motivo is "Cambio del valor". 0 otherwise. */
  montoOtrosIngresos: number;
  /** Recibo: early-payment discount across its active applications
   *  (`AplicacionCartera.montoDescuento`) — already part of
   *  `cargosPorConcepto`, which is why a Recibo's concepts can add up to
   *  more than the cash it received. Nota Crédito: its whole `montoTotal`
   *  when its motivo is "Rebaja o descuento". 0 otherwise. */
  montoDescuento: number;
  cargosPorConcepto: Record<string, number>;
}

/** Response shape for GET /consultas/consecutivos. */
export interface RespuestaConsecutivos {
  /** True when the código is a Recibo de Caja (categoría IN): the report then
   *  labels `valorTotal` "Valor Recibido" and adds the Otros Ingresos and
   *  Descuento columns. */
  esRecibo: boolean;
  /** Which optional amount columns this document type shows: Anticipos
   *  for Recibos when at least one row has one; Otros
   *  Ingresos for Recibos and Notas Débito; Descuento for Recibos and Notas
   *  Crédito. */
  columnas: { anticipos: boolean; otrosIngresos: boolean; descuento: boolean };
  conceptos: ConceptoColumnaConsecutivos[];
  filas: FilaConsecutivo[];
}

/* ── Cartera General (§3) ──────────────────────────────────────── */

/** Balance per charge concept, always "as of now". */
export interface CarteraPorConcepto {
  conceptoId: string;
  nombre: string;
  saldo: number;
}

/** Monthly collections flow (active applications only). */
export interface RecaudoMensual {
  anio: number;
  mes: number;
  monto: number;
}

/** One line of a Cartera General breakdown: an amount plus its share of
 *  `totalCartera` (0–100). */
export interface LineaParticipacionCartera {
  etiqueta: string;
  monto: number;
  porcentaje: number;
}

/** Response shape for GET /consultas/cartera-general. */
export interface RespuestaCarteraGeneral {
  totalCartera: number;
  totalVencido: number;
  totalPendiente: number;
  porcentajeVencido: number;
  /** `totalPendiente`'s share of `totalCartera` (0–100). */
  porcentajePendiente: number;
  totalCarteraMesAnterior: number | null;
  diasPromedioMora: number;
  carteraPorConcepto: CarteraPorConcepto[];
  tendenciaRecaudo: RecaudoMensual[];
  /** "Sin vencer" first, then the same fixed aging buckets as Vencimientos
   *  de Cartera (1-30 … +720), every bucket present even at 0. */
  analisisVencimientos: LineaParticipacionCartera[];
  /** Balance split by the owning unit's `estadoCartera` — always three
   *  lines, in order: Vigente, Prejurídico, Difícil Cobro. */
  carteraPorEstado: LineaParticipacionCartera[];
}

/* ── Estado de Cuenta (§4) ──────────────────────────────────────── */

/** One billed period available for an inmueble. */
export interface PeriodoFacturado {
  periodStart: string;
  periodEnd: string;
}

/** One movement line in an owner's statement. */
export interface MovimientoEstadoCuenta {
  fecha: string;
  /** Already carries its own type prefix (e.g. "FV-0012", "RC-001-001") —
   *  no separate "Tipo Doc." column needed alongside it. */
  numeroCompleto: string;
  /** The document's own type name (e.g. "Factura de Venta", "Recibo") —
   *  never repeats `numeroCompleto`. */
  concepto: string;
  cargo: number | null;
  abono: number | null;
  /** `'pago'` for Recibo/Nota de Anticipo applications, `'descuento'` for
   *  NC, `null` for Nota Contable rows (informational only, never summed). */
  categoria: 'pago' | 'descuento' | null;
}

/** One Recibo — or one active Saldo Inicial de Anticipo, which is an
 *  anticipo like any other — of this inmueble still carrying a pending
 *  balance. Same "pending anticipo" definition the Anticipos bandeja uses
 *  (`GET /recibos?conAnticipoDisponible=true` plus
 *  `GET /saldos-iniciales-anticipo?conSaldoDisponible=true`), here scoped to
 *  just this inmueble and shown alongside its statement. `numeroCompleto` is
 *  the Recibo's own number, or `RC-1234` for a Saldo Inicial de Anticipo
 *  (never the internal `SI` tag). `monto` is the LIVE unapplied balance
 *  (`SaldoDocumentoOrigen`), not what it printed at creation — a later Nota
 *  de Anticipo may have already consumed part of it. */
export interface AnticipoPendienteEstadoCuenta {
  numeroCompleto: string;
  fecha: string;
  monto: number;
}

/** Response shape for GET /consultas/estado-cuenta. */
export interface RespuestaEstadoCuenta {
  inmuebleCodigo: string;
  propietario: string | null;
  copropiedadTelefono: string | null;
  copropiedadEmail: string | null;
  periodStart: string;
  periodEnd: string;
  /** Kept for `escribirMarcaDuplicado`'s own use (the "DUPLICADO" stamp
   *  shows the original emission date) — no longer rendered as its own
   *  "Fecha de emisión:" line. */
  fechaEmision: string;
  saldoAnterior: number;
  cargosDelMes: number;
  /** Monto BRUTO (`Recibo.receivedAmount`, nunca el neto aplicado de una
   *  aplicación individual) de cada Recibo ACTIVO cuya `receivedDate` cae
   *  dentro del período — una sola vez por Recibo, sin importar contra
   *  cuántas facturas se cruzó ni cuántas veces. Un Recibo recibido en el
   *  período pero aún sin ningún cruce (parqueado como anticipo) también
   *  cuenta acá. */
  pagosDelMes: number;
  /** Suma de la porción en efectivo (`amountApplied - discountApplied`) de
   *  cada cruce de Nota de Anticipo dentro del período — el reaplicar más
   *  tarde el saldo sobrante de un Recibo YA contado en un `pagosDelMes`
   *  anterior, nunca una entrada de dinero nueva este período, por eso vive
   *  separado de `pagosDelMes` en vez de sumado a él. */
  anticiposAplicados: number;
  descuentosAjustes: number;
  /** `saldoAnterior + cargosDelMes - pagosDelMes - anticiposAplicados -
   *  descuentosAjustes`. Puede quedar negativo (saldo a favor del
   *  propietario) — no se recorta acá; el PDF/pantalla lo rotulan
   *  "(A Favor)" en vez de forzarlo a cero. */
  saldoActual: number;
  /** "Vencida" cuando al menos una Factura/Nota Débito de este inmueble
   *  (sin importar el período) sigue con saldo pendiente A LA FECHA DE
   *  CORTE (`periodEnd`) y ya había pasado su propio vencimiento a esa
   *  misma fecha — no el estado de un solo documento del período
   *  consultado, que era el cálculo anterior (bug real reportado: un
   *  inmueble con cartera vencida de un mes anterior podía marcar "al día"
   *  si la factura del período consultado en particular aún no vencía). */
  estado: 'al_dia' | 'vencido';
  /** El mayor número de días de mora entre los documentos que hacen
   *  `estado` "vencido" — `null` cuando `estado` es "al_dia". Siempre
   *  calculado a `periodEnd` (la fecha de corte del propio estado de
   *  cuenta), nunca a la fecha real de hoy — ver `estado`'s docblock. */
  diasMoraMaximo: number | null;
  movimientos: MovimientoEstadoCuenta[];
  /** Anticipos pendientes por aplicar de este inmueble, sin importar el
   *  período consultado — un anticipo vivo es un saldo actual, no un
   *  movimiento de un período específico. Vacío cuando no tiene ninguno. */
  anticipos: AnticipoPendienteEstadoCuenta[];
  /** Los documentos (Facturas, Notas Débito, Saldos Iniciales) fechados
   *  antes de `periodStart` que todavía debían algo a esa fecha — la
   *  relación que conforma `saldoAnterior`, calculada con la misma regla
   *  (cargo menos abonos cuyo documento de origen es anterior al período).
   *  Su suma más `ajusteSaldoAnterior` es exactamente `saldoAnterior`. */
  documentosSaldoAnterior: DocumentoSaldoAnteriorEstadoCuenta[];
  /** Lo que `saldoAnterior` incluye y no pertenece a ningún documento de
   *  la relación — p. ej. un abono fechado antes del período aplicado a un
   *  documento emitido después. Normalmente 0. */
  ajusteSaldoAnterior: number;
}

/** One document still owed as of `periodStart` — a line of the Estado de
 *  Cuenta's "saldo anterior" breakdown. */
export interface DocumentoSaldoAnteriorEstadoCuenta {
  /** A Saldo Inicial carries its own original code (e.g. "FV"). */
  tipo: string;
  numeroCompleto: string;
  fecha: string;
  vence: string | null;
  saldo: number;
}

/* ── Conciliación de Cartera (coproperty-wide) ──────────────────── */

/**
 * Which of the ten fixed kardex concepts a conciliación row summarizes.
 * Unlike `TipoDocumentoKardex`, a void/reversal is its own concept rather
 * than a flag on the original one — the printed reconciliation needs both
 * directions visible as separate rows, in the fixed order the format has
 * always used.
 */
export type ConceptoConciliacionCartera =
  | 'facturacion'
  | 'recibos_caja'
  | 'anulacion_recibos_caja'
  | 'notas_credito'
  | 'anulacion_notas_credito'
  | 'notas_debito'
  | 'anulacion_notas_debito'
  | 'notas_anticipo'
  | 'anulacion_notas_anticipo'
  | 'notas_contables';

/**
 * One row of the reconciliation table: one fixed concept's contribution to
 * cartera during the period, plus the first/last document number involved
 * (`desde`/`hasta`) so a mismatch can be traced back to specific documents.
 * `desde`/`hasta` are `null` when the concept had no movement in the period.
 */
export interface FilaConciliacionCartera {
  concepto: ConceptoConciliacionCartera;
  etiqueta: string;
  desde: string | null;
  hasta: string | null;
  valorDebito: number;
  valorCredito: number;
}

/** One Recibo — or Saldo Inicial de Anticipo, listed as `RC-1234` in
 *  `numeroRecibo` — still carrying an unapplied anticipo AS OF
 *  `periodEnd` — a historical snapshot (unlike `AnticipoPendienteEstadoCuenta`'s live-today
 *  one), matching this report's own point-in-time reasoning: what a
 *  reconciler closing out that period actually saw. */
export interface AnticipoPendienteConciliacion {
  inmuebleCodigo: string;
  fecha: string;
  numeroRecibo: string;
  valor: number;
}

/**
 * Response shape for GET /consultas/conciliacion-cartera — a coproperty-wide
 * control report, not per-inmueble (contrast Estado de Cuenta): it compares
 * a balance CALCULATED from the period's own movements — pure arithmetic,
 * `saldoAnterior + totalDebito - totalCredito` — against `saldoCarteraReal`,
 * read straight from the `SaldoCartera` table (the maintained running-balance
 * cache every other cartera screen trusts, NOT re-derived from documents).
 * `diferencia` is `saldoCarteraCalculado - saldoCarteraReal` and should read
 * 0 — anything else means the cache has drifted from the documents that are
 * supposed to maintain it (see `SaldoCartera`'s own schema docblock).
 */
export interface RespuestaConciliacionCartera {
  periodStart: string;
  periodEnd: string;
  saldoAnterior: number;
  conceptos: FilaConciliacionCartera[];
  totalDebito: number;
  totalCredito: number;
  saldoCarteraCalculado: number;
  saldoCarteraReal: number;
  diferencia: number;
  anticiposPendientes: AnticipoPendienteConciliacion[];
  /** Sum of `anticiposPendientes[].valor` — how much of `saldoCarteraReal`
   *  sits in unapplied advances as of `periodEnd`, at a glance. */
  totalAnticiposPendientes: number;
}

/* ── Identidad ─────────────────────────────────────────────────── */

/**
 * A coproperty as the picker needs it: enough to recognise and choose one.
 *
 * `codigo` is here because a managing company may run ten or more buildings
 * with similar names, and the code is what its staff actually say out loud.
 */
export interface CopropiedadResumen {
  id: string;
  codigo: string;
  nombre: string;
}

/** A coproperty the caller may operate, with the product modules it contracted. */
export interface CopropiedadAccesible extends CopropiedadResumen {
  /** Contracted modules (`finanzas`, `administracion`); drives the menu, never access. */
  modulos: string[];
  /** The caller holds a unit here as owner or tenant (portal access). */
  esResidente: boolean;
  /**
   * The caller's EFFECTIVE permission keys here (direct keys plus those of the
   * roles it names, unknown keys dropped — exactly what the guards evaluate). Empty for a
   * resident-only account and for a platform administrator (that one is told
   * apart by `AuthMe.esAdministradorPlataforma`). A courtesy for the client to
   * filter its menu: the server revalidates every request, so exposing it
   * grants nothing.
   */
  permisos: string[];
  /**
   * Profile the caller holds IN THIS coproperty, so the header can label them
   * without guessing from `AuthMe.alcance` (which only describes the first
   * assignment). `null` with no assignment here (a resident, a platform
   * administrator). Optional so a client that predates it keeps working.
   */
  perfil?: 'administrativo' | 'personal' | null;
  /**
   * Name of the staff member's Administración role in this coproperty (only
   * for `perfil: 'personal'`; null otherwise). Just the name — never the role's
   * keys or anything of another building.
   */
  rolNombre?: string | null;
}

/** One row's outcome from a bulk upload of one-off charges that could not be processed. */
export interface ErrorCargaNovedades {
  /** 1-based, matching the row order the file was uploaded in. */
  fila: number;
  mensaje: string;
}

/**
 * Result of uploading one-off charges for a billing run. Rows are independent:
 * one bad row does not abort the rest, because a file with a few typos should
 * not have to be re-uploaded whole.
 */
export interface ResultadoCargaNovedades {
  total: number;
  cargadas: number;
  errores: ErrorCargaNovedades[];
}

/* ── Entidades administradoras y copropiedades (platform config) ── */

/**
 * Platform-operator surface: who administers what. A customer's own
 * administrator never sees or edits these shapes — see PlatformAdminGuard on
 * the backend. This mirrors the 'Instalación' panel of the system this
 * replaces.
 */

/** A company that manages several coproperties. */
export interface EntidadAdministradora {
  id: string;
  codigo: string;
  nombre: string;
  nit: string | null;
  digitoVerificacion: string | null;
  email: string | null;
  telefono: string | null;
  estado: 'activo' | 'inactivo';
}

/** The full record of a coproperty, for the platform configuration screen. */
export interface Copropiedad {
  id: string;
  codigo: string;
  nombre: string;
  nit: string | null;
  digitoVerificacion: string | null;
  direccion: string | null;
  ciudad: string | null;
  telefono: string | null;
  email: string | null;
  /** Whether the WebSACO mark prints on this coproperty's own financial
   *  documents (Factura, Recibo, Nota Crédito/Débito/Contable/Anticipo).
   *  Default true — an opt-out, not an opt-in. */
  mostrarLogo: boolean;
  /** Null when the building has no managing company on file. */
  entidadAdministradora: { id: string; nombre: string } | null;
  /**
   * An internal label only — "Junta de copropietarios", "Portería" — never an
   * authorization record. Who actually administers this building directly
   * (when `entidadAdministradora` is null) is answered by Usuarios: an
   * Account holding an assignment scoped to this coproperty.
   */
  nombreAdministrador: string | null;
  /**
   * Who `nombreAdministrador`'s own note points to: the account(s) with an
   * active Asignación scoped directly to this coproperty (`entidadAdministradora`
   * null case only — an entidad grant covers the building through the
   * company, not through a per-building Asignación row). Several names,
   * comma-joined, when more than one account is assigned. Null when nobody
   * is, same as `entidadAdministradora`.
   */
  usuarioAdministrador: string | null;
  estado: 'activo' | 'inactivo';
  /** Whether this building ALSO uses the building-management system. */
  usaGestionEdificios: boolean;
  /** The coproperty's id in the building-management system; non-null only
   *  while `usaGestionEdificios` is true. Legacy documents read as null. */
  websaco3CopropiedadId: string | null;
  /** The Empresa in Comptable that keeps this coproperty's books — enables
   *  "Interfaz a Comptable". Validated against Comptable whenever it changes.
   *  Legacy documents read as null. */
  comptableEmpresaId: string | null;
  cuentaContableCartera: string | null;
  /** Cuenta de pasivo para dinero recibido pero aún no aplicado a ningún
   *  documento — el anticipo de un Recibo de Caja. */
  cuentaAnticipos: string | null;
  /** Cuenta de gasto/contra-ingreso que se debita al emitir una nota
   *  crédito — igual razonamiento y forma que cuentaAnticipos. */
  cuentaDevoluciones: string | null;
  /** Cuenta de activo para el saldo de notas débito emitidas — contraparte
   *  de cuentaContableCartera pero específico para ND. */
  cuentaNotasDebito: string | null;
  /**
   * The commercial plan (the effective one: a legacy document without a
   * stored plan derives it from its old module list). Editable only by a
   * platform administrator.
   */
  plan: 'W0' | 'W1' | 'A1' | 'A2' | 'A3';
  /**
   * Licence functions this coproperty holds (`finanzas`, `administracion`,
   * `envio-pdf`, `envio-correo`), derived from its commercial plan (legacy
   * documents without a plan derive it from the old two-module list).
   * Editable only by a platform administrator (these routes are all behind
   * `PlatformAdminGuard`).
   */
  modulosContratados: Array<
    'finanzas' | 'administracion' | 'envio-pdf' | 'envio-correo'
  >;
}

/* ── Conceptos de cobro ("Cargos") ─────────────────────────────────
 *
 * Qué se le puede cobrar a una copropiedad — cuota de administración,
 * intereses de mora, multas, parqueadero — reemplazando los doce slots fijos
 * ("Cargo 1".."Cargo 12") del sistema anterior con filas: una copropiedad
 * declara tantos como necesite. Ver el schema de ConceptoCobro.
 *
 * Editado hoy desde la pantalla de plataforma de la copropiedad
 * (PlatformAdminGuard), como primer paso: es un recurso de tenant (tiene
 * `copropiedadId`) y el CASL subject `ConceptoCobro` ya está reservado en
 * permission-map.ts para cuando el administrador de cada edificio lo
 * gestione con su propio permiso, sin pasar por PlatformAdminGuard.
 */
export interface ConceptoCobro {
  id: string;
  copropiedadId: string;
  nombre: string;
  tipo: 'administracion' | 'intereses' | 'otro';
  tasaImpuesto: number;
  orden: number;
  cuentaDebitoId: string | null;
  cuentaDebitoCodigo: string | null;
  cuentaCreditoId: string | null;
  cuentaCreditoCodigo: string | null;
  cuentaImpuestoId: string | null;
  cuentaImpuestoCodigo: string | null;
  liquidaMora: boolean;
  cargaXls: boolean;
  sistema: boolean;
}

/**
 * What one unit is charged for one concept, every billing cycle — the
 * standing template `LotesFacturacionService.liquidar()` reads to build each
 * month's invoice lines. See the note on `ValorRecurrente`'s schema: this
 * replaces the legacy "Datos Financieros" tab's twelve fixed columns with one
 * row per concept the building actually declared.
 *
 * One entry per concept in the coproperty's catalog, `intereses` included —
 * shown so the "Valores Recurrentes" screen can list it for context, but
 * never savable as a flat amount (see `tipoConcepto` below and the note on
 * `ValoresRecurrentesService.guardar`: saving a nonzero `monto` against an
 * `intereses` concepto is rejected, because `LotesFacturacionService`
 * already computes that line from overdue balances — a saved flat amount
 * would double-charge it, once as a recurring line and once as mora).
 * `monto: 0` means no `ValorRecurrente` row exists for that pair yet —
 * never that a zero-amount row was saved. Saving `monto: 0` back deletes
 * the row rather than persisting a zero.
 */
export interface ValorRecurrente {
  conceptoId: string;
  conceptoNombre: string;
  tipoConcepto: 'administracion' | 'intereses' | 'otro';
  monto: Monto;
}

/**
 * One unit's recurring amounts, for the coproperty-wide bulk export/import
 * screen ("Valores Recurrentes" en Inmuebles) — the per-unit `ValorRecurrente`
 * list above, keyed to the unit that owns it, `intereses` excluded (never a
 * flat amount, see the note above). `codigo` is what the file's rows are
 * matched by on import, `inmuebleId` is what the export uses to fetch each
 * unit's amounts in one shot instead of one request per unit.
 */
export interface ValorRecurrenteMasivo {
  inmuebleId: string;
  codigo: string;
  valores: { conceptoId: string; monto: Monto }[];
}

/** One row's outcome from a bulk valores-recurrentes load that could not be
 *  applied — almost always a `codigo` with no matching inmueble. */
export interface ErrorImportacionValorRecurrente {
  /** 1-based, matching the row order the file was uploaded in. */
  fila: number;
  codigo: string | null;
  mensaje: string;
}

/**
 * Result of a bulk valores-recurrentes load. Rows are independent: one bad
 * code does not abort the rest. Never creates, deletes or otherwise touches
 * an inmueble — only the `ValorRecurrente` rows of the ones it matched.
 */
export interface ResultadoImportacionValoresRecurrentes {
  total: number;
  actualizados: number;
  errores: ErrorImportacionValorRecurrente[];
}

/**
 * A coarse, throttled progress signal for a bulk import in flight — same
 * shape as `LoteFacturacion.progreso`, generalised beyond consolidar(). Null
 * means no import of that kind is currently running for the active
 * coproperty; the frontend's cue to stop polling.
 */
export interface ProgresoImportacion {
  actual: number;
  total: number;
}

/* ── Usuarios (platform config) ───────────────────────────────────
 *
 * Who may sign in and operate this system, and where. Platform-operator
 * surface, same as Entidades/Copropiedades — see PlatformAdminGuard.
 */

/**
 * One row of an account (an `Asignacion`) as the platform Usuarios screen lists
 * it: where the person may work and what they may do there. A person holds a
 * LIST of these that add up (a company plus extra buildings, several
 * buildings...), active AND inactive, of every profile; none replaces another.
 * The target (`alcance` + id) never changes for a row; `permisos` is the stored
 * list, unfiltered (it may hold keys no catalog offers any more).
 */
export interface AsignacionUsuario {
  /** The row's own id: what the per-row endpoints address. */
  id: string;
  alcance: 'copropiedad' | 'entidad';
  copropiedadId: string | null;
  copropiedadNombre: string | null;
  entidadId: string | null;
  entidadNombre: string | null;
  /** Who manages the row: `administrativo` from the platform Usuarios screen,
   *  `personal` from Equipo (read-only there). It never limits the keys: a
   *  `personal` row may hold Finanzas keys. A legacy row with no profile reads
   *  as `administrativo`. */
  perfil: 'administrativo' | 'personal';
  permisos: string[];
  estado: 'activo' | 'inactivo';
  /** `roleIds.length` on a `copropiedad` row; always 0 on an `entidad` row,
   *  where roles are ignored on read. */
  cantidadRoles: number;
}

/**
 * A person who signs in to operate Finanzas — always staff. Unit owners and
 * tenants are `Tercero` records and never reach this screen; see Tercero and
 * Account for why.
 *
 * `asignaciones` is EVERY row of the account, oldest first (ties by id), and
 * the only representation of them: a person holds a list of assignments that
 * add up, and no row is "the" primary or replaces another. It is `[]` for a
 * platform administrator (they need none — see `rulesFromPermissionKeys`) and
 * for a person nobody has assigned anywhere yet, which is a real, unremarkable
 * state: "authenticated but powerless" is the correct default the whole
 * authorization layer is built around.
 */
export interface Usuario {
  id: string;
  nombre: string;
  email: string;
  esAdministradorPlataforma: boolean;
  estado: 'activo' | 'inactivo';
  asignaciones: AsignacionUsuario[];
}

/**
 * Who the caller is, plus the coproperties they may work on.
 *
 * This is what the app asks for right after signing in, and it must not
 * require an active coproperty — it is what lets the caller choose one.
 *
 * An empty `copropiedades` is a real state, not an error: somebody with a valid
 * session and no assignment yet. The client must render that as its own thing,
 * distinct from a failed request.
 */
export interface AuthMe {
  uid: string;
  email: string;
  nombre: string | null;
  esAdministradorPlataforma: boolean;
  copropiedades: CopropiedadAccesible[];
  /**
   * Scope of one active assignment of the caller (the first the database
   * returns, which is arbitrary once there are several) — enough for the
   * header to label who is signed in, without the names or permissions of
   * `AsignacionUsuario`. Null for a platform administrator (that flag already
   * says enough) and for a person with no active assignment.
   */
  alcance: 'copropiedad' | 'entidad' | null;
  /**
   * The person still has to choose their own password (an identity created with
   * one nobody chose, or reset by an administrator): the app holds them on a
   * «crea tu contraseña» screen that calls `POST /auth/contrasena`.
   */
  debeCrearContrasena: boolean;
  /**
   * The identity has a password the person can change (`POST /auth/contrasena`).
   * False for a resident who enters only by e-mail link: there is no password to
   * change, and the profile says so instead of offering a field.
   */
  tieneContrasena: boolean;
}

/**
 * Response of `POST /auth/enlace/canjear` (public). The frontend route
 * `/auth/enlace?token=…` signs in with `signInWithCustomToken(customToken)`,
 * selects `copropiedadId` and navigates to `destino` (always a same-site path).
 */
export interface EnlaceCanjeado {
  customToken: string;
  copropiedadId: string;
  destino: string;
}

/**
 * Response of `POST /auth/portal/canjear` (public), the explicit redeem of a
 * resident's sign-in link. `sesion`: sign in with `signInWithCustomToken` and
 * go to the portal (the landing path is the page's own constant, never read
 * from here). `confirmado`: the address is proven but this account signs in
 * with its password (staff with Finanzas keys, platform admins); NO token of any
 * kind travels in that answer. Nothing else about the account, the party, the
 * units or the address is ever returned.
 */
export type CanjeIngresoPortal =
  { resultado: 'sesion'; customToken: string } | { resultado: 'confirmado' };

/* ── Consulta de Movimiento Contable (§12) ────────────────────── */

/** One debit or credit line within a journal entry card. */
export interface LineaMovimientoContable {
  cuenta: string;
  /** Resolved from the coproperty's chart of accounts by `cuenta` (code);
   *  falls back to the code itself if no matching CuentaContable exists. */
  nombreCuenta: string;
  tipo: 'debito' | 'credito';
  monto: number;
  descripcion: string;
  /** The inmueble's unit code — present only when this line's account
   *  requires a tercero. */
  tercero: string | null;
  /** The coproperty's cost centre — present only when this line's account
   *  requires one. */
  centroCosto: string | null;
  /** The coproperty's cash-flow code — present only when this line's
   *  account is flagged for cash-flow reporting. */
  flujoCaja: string | null;
  /** The taxable base this line's tax was computed from — present only on
   *  the tax-credit line a taxed Cargo splits out. */
  baseGravable: number | null;
  /** The FV/ND document this line settles (Recibo, Nota Crédito) or creates
   *  a receivable against (Factura, Nota Débito) — present only when this
   *  line's account is flagged `requiereDocumentoCruce`. */
  documentoCruce: { tipo: string; numero: string | number } | null;
}

/** One journal entry card in the accounting journal view. */
export interface MovimientoContable {
  id: string;
  fecha: string;
  /** Internal key — for filtering and picking the PDF route only, never
   *  shown. Display `codigoDocumento`. */
  tipoDocumento: 'FC' | 'RC' | 'NC' | 'ND' | 'NT' | 'NA';
  /** The document type as the coproperty's Tabla de Documentos calls it
   *  (e.g. "FV", "RC") — what the report shows. */
  codigoDocumento: string;
  /** The anchor document's own _id — links to its detail page. */
  documentoId: string;
  numeroDocumento: string;
  inmuebleCodigo: string | null;
  propietario: string | null;
  nit: string | null;
  lineas: LineaMovimientoContable[];
  totalDebito: number;
  totalCredito: number;
  cuadra: boolean;
}

/** Response shape for both GET /consultas/movimiento-contable endpoints. */
export interface RespuestaMovimientoContable {
  movimientos: MovimientoContable[];
}

/* ── Adición a Contabilidad ───────────────────────────────────── */

/** One "Adición a Contabilidad" export — see `LoteContabilidad` (backend
 *  schema) for what it records and why. */
export interface LoteContabilidad {
  id: string;
  numero: number;
  periodoDesde: IsoDate;
  periodoHasta: IsoDate;
  totalAsientos: number;
  fechaGeneracion: IsoDate;
  /** `desmarcado`: its entries were released and go into the next
   *  generation; its files can no longer be downloaded. */
  estado: 'generado' | 'desmarcado';
  fechaDesmarcado: IsoDate | null;
}

/** Response shape for `GET /adicion-contabilidad/lotes/:id/archivos` — a
 *  past lote's two files, rebuilt from the entries it stamped. */
export interface ArchivosLoteContabilidad {
  movmes: string;
  movmesdo: string;
}

/** Response shape for `POST /adicion-contabilidad/generar` — the two CSV
 *  files' full text content (small enough to embed directly; the frontend
 *  triggers the actual downloads from these strings, no second request). */
export interface RespuestaAdicionContabilidad {
  lote: LoteContabilidad;
  movmes: string;
  movmesdo: string;
}

/* ── Interfaz a Comptable ──────────────────────────────────────
 *
 * Manual, signed push of the same asientos MOVMES exports, straight to
 * Comptable's API (`modules/interfaz-comptable/`). The payload types below
 * are contract v1, whose canonical copy lives in Comptable's integration
 * design spec; key order matters (the shared fixture is compared as a
 * string).
 */

/** The document type as the coproperty's Tabla de Documentos names it
 *  (Comptable has no categories — it creates documents by tipo and/or
 *  prefijo). Free text, never a fixed internal key. */
export type DocumentoComptable = string;

/** The tercero of one line: the inmueble code as identification, the rest
 *  from the inmueble's titular (all null when it has none — such a lote is
 *  blocked before sending). */
export interface TerceroPayloadComptable {
  identificacion: string;
  tipoPersona: 'natural' | 'juridica' | null;
  nombre1: string | null;
  nombre2: string | null;
  apellido1: string | null;
  apellido2: string | null;
  razonSocial: string | null;
  tipoIdentificacion: string | null;
  digitoVerificacion: string | null;
  email: string | null;
  telefono: string | null;
  direccion: string | null;
  ciudad: string | null;
  /** DANE municipio code; Comptable takes the department from its own DANE
   *  catalog. Added 2026-10-22 (Comptable must be deployed first: it
   *  rejects unknown fields). */
  ciudadCodigo: string | null;
}

export interface MovimientoPayloadComptable {
  cuenta: string;
  /** Decimal string, two decimals ("350000.00"); "0" on the unused side. */
  debito: string;
  credito: string;
  detalle: string;
  tercero: TerceroPayloadComptable | null;
  /** Finanzas' centro de costo. */
  centroUtilidad: string | null;
  /** Always null. */
  centroDestino: null;
  flujoCaja: string | null;
  baseGravable: string | null;
  tipoDocCruce: 'FV' | 'ND' | 'SI' | null;
  numeroDocCruce: string | null;
}

export interface AsientoPayloadComptable {
  documento: DocumentoComptable;
  /** The anchor document's own prefix; "" when it has none. */
  prefijo: string;
  numero: number;
  /** yyyy-mm-dd */
  fecha: string;
  descripcion: string;
  movimientos: MovimientoPayloadComptable[];
}

export interface PayloadComptable {
  version: 1;
  origen: {
    sistema: 'websaco-finanzas';
    copropiedadId: string;
    /** The `LoteComptable` id — Comptable's idempotency key. `null` only in
     *  the preview of a selection no lote holds yet (assigned on "Enviar"). */
    loteOrigenId: string | null;
    /** Same: the next number in the preview, the lote's own once created. */
    numeroLote: number;
    periodoDesde: string;
    periodoHasta: string;
    generadoPor: { accountId: string; nombre: string };
  };
  asientos: AsientoPayloadComptable[];
}

export type EstadoLoteComptable =
  'pendiente' | 'enviado' | 'fallido' | 'retirado';

/** One lote of the Comptable channel, for the history. */
export interface LoteComptable {
  id: string;
  numero: number;
  periodoDesde: IsoDate;
  periodoHasta: IsoDate;
  totalAsientos: number;
  totalLineas: number;
  /** Pesos. */
  totalDebitos: number;
  totalCreditos: number;
  /**
   * `pendiente`: outcome unknown (timeout/no answer) — only "Reintentar";
   * `enviado`: in Comptable; `fallido`: rejected, nothing stamped (see
   * `motivoFallo`); `retirado`: withdrawn from Comptable, kept as history.
   */
  estado: EstadoLoteComptable;
  motivoFallo: string | null;
  /** Comptable's own lote id, once sent. */
  comptableLoteId: string | null;
  /** True once Comptable refused a retiro because the lote was edited
   *  there: it can no longer be withdrawn ("Modificado en Comptable"). */
  intervenido: boolean;
  /** Comptable's sentence, shown verbatim. */
  intervenidoMensaje: string | null;
  intervenidoEn: IsoDate | null;
  generadoPorNombre: string;
  fechaGeneracion: IsoDate;
  enviadoPorNombre: string | null;
  enviadoEn: IsoDate | null;
  retiradoPorNombre: string | null;
  retiradoEn: IsoDate | null;
}

/** `GET /interfaz-comptable/estado` — what the screen needs before anything
 *  else; never throws for a missing configuration. */
export interface EstadoInterfazComptable {
  /** COMPTABLE_API_URL + COMPTABLE_HMAC_SECRET present on this server. */
  configurado: boolean;
  /** The active coproperty's Empresa in Comptable, null when not linked. */
  comptableEmpresaId: string | null;
  /** The lote waiting for "Reintentar", if any (at most one). */
  lotePendiente: LoteComptable | null;
}

export interface ConteoDocumentoComptable {
  documento: DocumentoComptable;
  asientos: number;
  lineas: number;
}

/** `GET /interfaz-comptable/pendientes` — what "Enviar" would send now. When
 *  a lote is `pendiente`, this describes THAT lote (what "Reintentar" will
 *  re-send), not a fresh selection. */
export interface PendientesComptable {
  comptableEmpresaId: string;
  /** Bounds of the last consolidated billing period; null when there is
   *  none yet (then only entries released by a retiro can be pending). */
  periodoDesde: IsoDate | null;
  periodoHasta: IsoDate | null;
  totalAsientos: number;
  totalLineas: number;
  /** Pesos. */
  totalDebitos: number;
  totalCreditos: number;
  porDocumento: ConteoDocumentoComptable[];
  /** Inmueble codes with no titular: they block "Enviar". */
  inmueblesSinTitular: string[];
  lotePendiente: LoteComptable | null;
  /** The exact JSON (debug aid); null when there is nothing to send. */
  payload: PayloadComptable | null;
}

/** One rejected document, as Comptable reports it ("FV 4152"). */
export interface ErrorAsientoComptable {
  asiento: string;
  motivo: string;
}

/** Comptable's summary of a lote (simulated or real). */
export interface ResumenComptable {
  simulado: boolean;
  loteId: string | null;
  totalAsientos: number;
  totalLineas: number;
  totalDebitos: number | string;
  totalCreditos: number | string;
  tercerosNuevos: unknown[];
}

/** `POST /interfaz-comptable/simular`. `valido: false` carries Comptable's
 *  rejection verbatim; nothing is written on either side. */
export interface ResultadoSimulacionComptable {
  valido: boolean;
  resumen: ResumenComptable | null;
  mensaje: string | null;
  errores: ErrorAsientoComptable[];
}

/**
 * `POST /interfaz-comptable/enviar` and `…/lotes/:id/reintentar`.
 * - `enviado`: in Comptable, entries stamped (`resumen` may be null when
 *   Comptable answered "already received").
 * - `fallido`: Comptable rejected it; nothing stamped, `mensaje`/`errores`
 *   verbatim. The next "Enviar" opens a new lote.
 * - `pendiente`: no usable answer (timeout, network, 5xx): the lote stays
 *   pending and only "Reintentar" (same lote, same entries) applies.
 */
export interface ResultadoEnvioComptable {
  resultado: 'enviado' | 'fallido' | 'pendiente';
  lote: LoteComptable;
  resumen: ResumenComptable | null;
  mensaje: string | null;
  errores: ErrorAsientoComptable[];
}

/* ── Panel de Control / Auditoría (§13) ──────────────────────── */

/** A single audit log entry — the API shape, not the persistence model. */
export interface RegistroAuditoriaContract {
  id: string;
  actorNombre: string;
  accion:
    | 'crear'
    | 'actualizar'
    | 'revertir'
    | 'reiniciar'
    | 'desmarcar'
    | 'dar-de-baja'
    | 'retirar'
    | 'marcar-envio'
    | 'enviar'
    | 'eliminar'
    | 'restablecer';
  entidadTipo:
    | 'entidad-administradora'
    | 'copropiedad'
    | 'usuario'
    | 'lote-facturacion'
    | 'lote-contabilidad'
    | 'inmueble'
    | 'lote-comptable'
    | 'envio-factura'
    | 'rol'
    | 'acceso-residente'
    | 'integrante-organo';
  entidadEtiqueta: string;
  /** ISO 8601 — mirrors the document's createdAt. */
  fecha: string;
  /**
   * Permission keys the write added and removed (Equipo and Roles). `null` on
   * entries that carry none: those written before it existed and every action
   * that touches no keys.
   */
  detalle?: { agregadas: string[]; quitadas: string[] } | null;
}

/** Dashboard KPIs for the super-admin panel. */
export interface ResumenPanelControl {
  totalEntidades: number;
  totalCopropiedadesActivas: number;
  totalUsuariosActivos: number;
}

/* ── Configuración: Maestro de Cuentas Contables ─────────────── */

export interface CuentaContableContract {
  id: string;
  codigo: string;
  nombre: string;
  requiereTercero: boolean;
  esBanco: boolean;
  flujoCaja: boolean;
  centroUtilidad: boolean;
  centroDestino: boolean;
  requiereDocumentoCruce: boolean;
  aplicaImpuesto: boolean;
  tasaImpuesto: number;
  activo: boolean;
}

/** One row of a bulk cuentas-contables import that failed — same shape as
 *  `ErrorImportacionInmueble`, kept separate so each import endpoint's
 *  contract can evolve independently. */
export interface ErrorImportacionCuenta {
  /** 1-based, matching the row order the file was uploaded in. */
  fila: number;
  codigo: string | null;
  mensaje: string;
}

export interface ResultadoImportacionCuentas {
  total: number;
  creados: number;
  errores: ErrorImportacionCuenta[];
}

/* ── Configuración: Tabla de Documentos ──────────────────────── */

export interface DocumentoAdmin {
  categoria: 'FV' | 'IN' | 'NC' | 'ND' | 'NT';
  codigo: string;
  nombreDocumento: string | null;
  prefijo: string;
  numero: number;
  numeroE: number | null;
  comprob: string | null;
}

export interface ResolucionAdmin {
  id: string;
  numeroResolucion: string;
  prefijo: string;
  rangoDesde: number;
  rangoHasta: number;
  numeroSiguiente: number;
  vigenciaDesde: string;
  vigenciaHasta: string | null;
  estado: 'activa' | 'inactiva';
  nombreDocumento: string | null;
  comprob: string | null;
  numeroE: number | null;
}

/* ── Catálogos DIAN/DANE (solo lectura) ──────────────────────────
 *
 * Ya nacen en español porque no hay documento inglés detrás que traducir —
 * ver la nota en `catalogos.data.ts`. La API los reexporta tal cual.
 */

export interface TipoIdentificacionDian {
  codigo: string;
  nombre: string;
}

export interface DepartamentoDian {
  codigo: string;
  nombre: string;
}

export interface CiudadDian {
  codigo: string;
  nombre: string;
  departamentoCodigo: string;
}

/* ── Inicio (Copropiedad): resumen de KPIs ─────────────────────── */

/** One slice of a per-concepto pie breakdown (Facturado or Recibido). */
export interface MontoPorConcepto {
  conceptoId: string;
  nombre: string;
  monto: number;
}

/** Response shape for GET /consultas/inicio-resumen — the 3 landing-page KPI
 *  cards for a coproperty ("Total Facturado" and "Total Ingresos Recibidos";
 *  "Total de Cartera" is unchanged and sourced from `cartera-general`
 *  instead, no new field here). Both totals/breakdowns are scoped to the
 *  coproperty's own "último periodo facturado" — the `periodStart`/
 *  `periodEnd` of its most recently issued (non-anulada) Factura. */
export interface RespuestaInicioResumen {
  /** `null` when the coproperty has no Factura yet — a legitimate empty
   *  state for a brand-new coproperty, not an error. Both totals/charts
   *  below come back as `0`/`[]` in that case. */
  periodo: { periodStart: string; periodEnd: string } | null;
  totalFacturado: number;
  facturadoPorConcepto: MontoPorConcepto[];
  totalIngresosRecibidos: number;
  /** Includes a synthetic `conceptoId: 'anticipos'` entry (a sentinel that
   *  can never collide with a real Mongo ObjectId string) for the portion of
   *  received cash not yet applied to any charge — only when its `monto` is
   *  `> 0`, same "only show a slice if positive" convention
   *  `vencimientos-cartera` already uses for its rango slices. */
  recibidoPorConcepto: MontoPorConcepto[];
}

/* ── Pista de Auditoría ──────────────────────────────────────────── */

/** Fixed set of report labels — not a catalog, the 6 in-scope document
 *  types spelled out exactly as the design spec names them. */
export type TipoDocumentoPistaAuditoria =
  | 'Factura'
  | 'Recibo'
  | 'Nota Débito'
  | 'Nota Crédito'
  | 'Nota Contable'
  | 'Nota de Anticipo';

/**
 * One row per creation OR void EVENT — deliberately not one row per
 * document. A voided document produces TWO independent
 * `EventoAuditoria` rows: a `'crear'` row (`usuarioId` = the creator,
 * `fecha` = the document's own `createdAt`) and an `'anular'` row
 * (`usuarioId` = whoever voided it, `fecha` = `voidedAt`). Collapsing to
 * one row per document would make filtering by `usuarioId` ambiguous —
 * creator? voider? both? — see the design spec's "Event model" section.
 */
export interface EventoAuditoria {
  /** Genuine instant (`createdAt` for `'crear'`, `voidedAt` for
   *  `'anular'`) — format it in the viewer's own local timezone, never
   *  force UTC (opposite rule from the calendar-only business dates
   *  elsewhere in this contract, see the design spec's "Timestamp
   *  handling" section). */
  fecha: IsoDate;
  usuarioId: string;
  usuarioNombre: string;
  accion: 'crear' | 'anular';
  tipoDocumento: TipoDocumentoPistaAuditoria;
  numeroCompleto: string;
  inmuebleCodigo: string;
  valor: Monto;
  /** Link to the document's own detail page — same convention as
   *  `ActividadRecienteCopropiedad` (e.g. `/facturas/{id}`). */
  href: string;
}

/** Response shape for GET /consultas/pista-auditoria. */
export interface RespuestaPistaAuditoria {
  items: EventoAuditoria[];
  total: number;
  pagina: number;
  porPagina: number;
  /** Every distinct actor with activity in this coproperty — populates
   *  the frontend's own Usuario filter dropdown directly, without
   *  depending on `GET /usuarios` (`PlatformAdminGuard`-gated, unreachable
   *  for a regular coproperty administrator). Independent of whatever
   *  filters were applied to `items`, so the dropdown never shrinks as
   *  the user filters. */
  usuarios: { accountId: string; nombre: string }[];
}

/* ── Búsqueda global ───────────────────────────────────────────── */

/** Document kinds the global search can return (the Nota family included). */
export type TipoDocumentoBusqueda = 'FV' | 'RC' | 'NC' | 'ND' | 'NT' | 'NA';

/**
 * Slim hit of the global search. Deliberately NOT the heavy document
 * contract: the search box only needs enough to recognise the document and
 * link to its detail, so none of the lines/applications/PDF state is read.
 */
export interface ResultadoBusquedaDocumento {
  id: string;
  tipo: TipoDocumentoBusqueda;
  numeroCompleto: string;
  /** The document's own business date (see the mapper for each type's field). */
  fecha: IsoDate;
  inmuebleId: string;
  inmuebleCodigo: string;
  titularNombre: string | null;
  monto: Monto;
  /** Raw document state (`emitida`/`anulada`, `activo`/`anulado`) — anuladas
   *  are returned on purpose so the UI can mark them. */
  estado: string;
}

/** Unit hit of the global search. */
export interface ResultadoBusquedaInmueble {
  id: string;
  codigo: string;
  titularNombre: string | null;
  estado: 'activo' | 'inactivo';
}

/**
 * Response of `GET /busqueda`. A group the caller may not read is ABSENT
 * (key missing), never `[]` — so the client can tell "no permission" from
 * "no matches".
 */
export interface RespuestaBusqueda {
  facturas?: ResultadoBusquedaDocumento[];
  recibos?: ResultadoBusquedaDocumento[];
  notas?: ResultadoBusquedaDocumento[];
  inmuebles?: ResultadoBusquedaInmueble[];
}

// ── Integrations panel ───────────────────────────────────────────────────

/**
 * One record as the integrations panel sees it (`GET integraciones/panel/
 * registros`). Deliberately small: the panel only needs to recognise the
 * record and know what it is already linked to. `nit` is `nit-dv` when the
 * system keeps the check digit apart; `vinculos` lists only the set links,
 * named with the panel's system name (`comptable`).
 */
export interface RegistroPanel {
  id: string;
  nombre: string;
  nit: string | null;
  vinculos: { sistema: 'comptable'; registroId: string }[];
}

/**
 * A named bundle of Administración permissions, owned by one coproperty.
 * `permisos` are `modulo.accion` keys from the Administración catalog; the
 * editor lists them from `GET roles/permisos`.
 */
export interface Rol {
  id: string;
  codigo: string;
  nombre: string;
  descripcion: string;
  color: string;
  /** Active staff assignments that carry this role. */
  usuarios: number;
  permisos: string[];
  /** Pre-selected when creating a user; carries no authorization meaning. */
  esPredeterminado: boolean;
  fechaCreacion: string;
}

/** One assignable Administración permission, as the role editor lists it. */
export interface Permiso {
  id: string;
  nombre: string;
  descripcion: string;
  modulo: string;
}

/**
 * The Finanzas `modulo.accion` keys that exist for real (some route requires
 * what they grant), for the permission matrix of `/usuarios`: any other
 * module x verb pair is drawn as a dash. Served by `GET usuarios/permisos-finanzas`
 * (platform admin) and by `GET catalogo-permisos/finanzas` (the team screens of a
 * building, under either licence): the same list.
 */
export interface PermisosFinanzas {
  claves: string[];
}

/** One entry of the signed-in person's in-app inbox (the bell). */
export interface Notificacion {
  id: string;
  tipo:
    | 'pqr'
    | 'reserva'
    | 'mantenimiento'
    | 'pago'
    | 'documento'
    | 'tarea'
    | 'anuncio'
    | 'actividad';
  titulo: string;
  descripcion: string;
  fecha: string;
  leida: boolean;
}

/** A person a task is assigned to, as the board shows them. */
export interface TareaAsignado {
  /**
   * The assignee's account id — the same value `asignadosIds` takes and
   * `TareaAsignable.accountId` carries, so clients match people by id, never by name.
   */
  accountId: string;
  nombre: string;
  iniciales: string;
  /** No account carries a picture today: always null until one does. */
  avatar: string | null;
}

/**
 * A person a task can be assigned to — the answer of `GET /tareas/asignables`.
 * `accountId` is what `asignadosIds` takes; nothing else about the account
 * (email, profile) leaves the server.
 */
export interface TareaAsignable {
  accountId: string;
  nombre: string;
  iniciales: string;
}

/** One line of a task's audit trail. */
export interface TareaActividad {
  accion: string;
  usuario: string;
  fecha: string;
}

/** A free-text note left on a task. */
export interface TareaObservacion {
  texto: string;
  autorId: string;
  fecha: string;
}

/** A building-management task of the active coproperty (the kanban card). */
export interface Tarea {
  id: string;
  titulo: string;
  descripcion: string;
  categoria: 'limpieza' | 'seguridad' | 'admin' | 'mantenimiento';
  prioridad: 'alta' | 'normal' | 'baja';
  estado: 'pendiente' | 'en_progreso' | 'completado';
  asignados: TareaAsignado[];
  progreso?: number;
  fechaLimite?: string;
  historial?: TareaActividad[];
  observaciones?: TareaObservacion[];
  /** The PQRS it was created from, or null for a free-standing task. */
  pqr: { id: string; codigo: string } | null;
}

/** A task linked to a PQRS, as the PQRS detail lists it. */
export interface TareaDePqr {
  id: string;
  titulo: string;
  estado: 'pendiente' | 'en_progreso' | 'completado';
  /** Assignee names. */
  asignados: string[];
  fechaLimite: string | null;
}

/** A maintenance job of the active coproperty (list row and detail). */
export interface Mantenimiento {
  id: string;
  codigo: string;
  titulo: string;
  descripcion: string;
  tipo: 'preventivo' | 'correctivo';
  estado: 'programado' | 'en_progreso' | 'completado' | 'cancelado';
  prioridad?: 'urgente' | 'alta' | 'normal' | 'baja';
  fecha: string;
  horario?: string;
  proveedor: {
    nombre: string;
    iniciales: string;
  };
  tecnicoId: string | null;
  ubicacion: string;
  notas?: string;
  costoEstimado?: number;
  completadoEn?: string;
  /** Equipment the job is about; null when none (or the equipment no longer exists). */
  equipo: { id: string; nombre: string } | null;
  /** Repeat cadence; only preventive jobs carry one. */
  periodicidad: 'semanal' | 'mensual' | 'semestral' | 'anual' | null;
  /** Id of the occurrence generated when this one was completed. */
  siguienteId: string | null;
  /** Summary of that next occurrence; set only on the response that completed this job. */
  siguiente?: { id: string; codigo: string; fecha: string };
}

/**
 * Counters of the maintenance screen. The names suggest bounded ranges but the
 * counts are NOT bounded by date: `programadosSemana` counts every scheduled
 * job, `completadosMes` every completed one, ever. Kept as the system this was
 * ported from computed them; `enProgresoCorrective` keeps its mixed-language
 * name because the frontend already reads it.
 */
export interface MantenimientosStats {
  programadosSemana: number;
  enProgresoCorrective: number;
  completadosMes: number;
}

/** A community activity of the active coproperty. */
export interface Actividad {
  id: string;
  codigo: string;
  titulo: string;
  descripcion: string;
  categoria:
    | 'integracion'
    | 'salud'
    | 'asamblea'
    | 'cultural'
    | 'deportivo'
    | 'operativo';
  fecha: string;
  horario: string;
  ubicacion: string;
  imagen: string | null;
  destacado: boolean;
  tags: string[];
  asistentes: number;
  capacidad: number;
  estado: 'proximo' | 'en_curso' | 'finalizado' | 'cancelado';
  organizador: string;
  /** Only the resident portal fills it: whether the caller is signed up. */
  asistiendo?: boolean;
}

/** An attachment of a PQR. `pendiente` until the upload is verified. */
export interface PqrArchivoAdjunto {
  id: string;
  tipo: string;
  nombre: string;
  url: string | null;
  estado: 'pendiente' | 'listo';
}

/** Response of step 1 of the PQR attachment upload (signed write URL). */
export interface PqrAdjuntoSubidaIniciada {
  pqr: Pqr;
  uploadUrl: string;
  attachmentId: string;
  /**
   * Headers the browser MUST send verbatim on the PUT (`Content-Type` and the
   * create-only `x-goog-if-generation-match: 0` the URL was signed with).
   */
  encabezadosSubida: Record<string, string>;
}

/** One reply on a PQR thread. */
export interface PqrSeguimiento {
  id: string;
  autor: string;
  mensaje: string;
  fecha: string;
}

/** Who reported the PQR, with the role they held on the unit when they filed it. */
export interface PqrResidente {
  nombre: string;
  iniciales: string;
  rol: string;
}

/** The four stages of a PQR. */
export type EstadoPqr = 'radicada' | 'clasificada' | 'en_gestion' | 'cerrada';

/** Who answers a classified PQR. */
export type ResponsablePqr =
  'administracion' | 'consejo' | 'comite_convivencia';

/** One entry of a PQR's log (bitácora). */
export interface EventoPqrContrato {
  fecha: string;
  tipo: string;
  actor: string;
  detalle: string;
}

/** A petition, complaint or claim of the active coproperty. */
export interface Pqr {
  id: string;
  codigo: string;
  titulo: string;
  descripcion: string;
  descripcionCompleta: string;
  categoria: string;
  tipo:
    | 'peticiones'
    | 'quejas'
    | 'reclamos'
    | 'sugerencias'
    | 'felicitaciones'
    | 'denuncias';
  /** Always the stage, even when a legacy value is still stored. */
  estado: EstadoPqr;
  prioridad: 'alta' | 'media' | 'normal' | 'baja';
  unidad: string;
  residente: PqrResidente;
  fechaCreacion: string;
  archivosAdjuntos: PqrArchivoAdjunto[];
  seguimientos: PqrSeguimiento[];
  /** Name of the assigned technician, or null. */
  tecnicoAsignado: string | null;
  responsable: ResponsablePqr | null;
  /** `YYYY-MM-DD`: the confirmed response deadline, null until classified. */
  fechaLimite: string | null;
  /** `YYYY-MM-DD`: 15 business days after filing. */
  fechaLimiteSugerida: string;
  /** Open and past its deadline. */
  vencida: boolean;
  clasificadaEn: string | null;
  cerradaEn: string | null;
  bitacora: EventoPqrContrato[];
}

/**
 * What a resident sees of a PQR: the internal handling (responsible body,
 * deadlines, log) is never part of it.
 */
export type PqrPortal = Omit<
  Pqr,
  'responsable' | 'fechaLimite' | 'fechaLimiteSugerida' | 'vencida' | 'bitacora'
>;

/** An external technician or provider of the active coproperty. */
export interface Tecnico {
  id: string;
  nombre: string;
  especialidad: string;
  email: string;
}

/** A piece of equipment of the active coproperty (catalog entry). */
export interface Equipo {
  id: string;
  nombre: string;
  tipo: string;
  ubicacion: string;
  marca: string;
  modelo: string;
  serial: string;
  fechaInstalacion: string | null;
  estado: 'operativo' | 'fuera_de_servicio' | 'dado_de_baja';
  notas: string | null;
}

/** Reference to one maintenance in the hoja de vida summary. */
export interface HojaDeVidaReferencia {
  id: string;
  codigo: string;
  fecha: string;
}

/** Life sheet of an equipment: its data, a summary and its whole maintenance history. */
export interface HojaDeVidaEquipo {
  equipo: Equipo;
  resumen: {
    /** Latest completed maintenance by `fecha`. */
    ultimo: HojaDeVidaReferencia | null;
    /** Earliest scheduled/in-progress maintenance dated today (Bogotá) or later. */
    proximo: HojaDeVidaReferencia | null;
    /** Sum of `costoEstimado` over the completed maintenances. */
    costoAcumulado: number;
    totalMantenimientos: number;
  };
  /** Every maintenance of the equipment, any state, newest `fecha` first. */
  mantenimientos: Mantenimiento[];
}

/** A common area, as staff manage it. */
export interface ZonaComun {
  id: string;
  codigo: string;
  nombre: string;
  tipo: 'deportiva' | 'social' | 'recreativa' | 'servicios' | 'parqueadero';
  descripcion: string;
  capacidad: number;
  horario: string;
  estado: 'disponible' | 'ocupada' | 'mantenimiento' | 'cerrada';
  requiereReserva: boolean;
  costo: number | null;
  imagen: string | null;
  reglas: string[];
}

/**
 * A bookable common area, as the resident portal sees it. `estado` collapses to
 * the booking-oriented pair: only `mantenimiento` is "not bookable".
 */
export interface Espacio {
  id: string;
  nombre: string;
  descripcion: string;
  categoria: 'deportes' | 'social';
  imagen: string | null;
  horario: string;
  estado: 'disponible' | 'mantenimiento';
  costo: number | null;
  aforo: number;
}

/** Response of step 1 of an announcement's image upload: same shape as a common area's. */
export type ImagenAnuncioSubidaIniciada = ImagenZonaSubidaIniciada;

/** Response of step 1 of a common area's image upload (signed write URL). */
export interface ImagenZonaSubidaIniciada {
  uploadUrl: string;
  storagePath: string;
  /**
   * Headers the browser MUST send verbatim on the PUT (`Content-Type` and the
   * create-only `x-goog-if-generation-match: 0` the URL was signed with).
   */
  encabezadosSubida: Record<string, string>;
}

/**
 * A booking. `estado` is a DISPLAY state, not the stored one: `aprobada` reads
 * `confirmada`, `pendiente` reads `pendiente_aprobacion`, and `rechazada` and
 * `cancelada` both read `cancelada`. `ReservaSolicitud` carries the finer one.
 */
export interface Reserva {
  id: string;
  espacio: string;
  residente: string;
  /** Account that requested it; absent when staff registered it on someone's behalf. */
  residenteId?: string;
  inmueble: string;
  fecha: string;
  horario: string;
  estado: 'confirmada' | 'pendiente_aprobacion' | 'cancelada';
  motivo?: string;
}

/** A row of the approval queue. */
export interface ReservaSolicitud {
  id: string;
  residente: {
    nombre: string;
    unidad: string;
    iniciales: string;
  };
  area: string;
  fecha: string;
  horario: string;
  estado: 'pendiente' | 'aprobada' | 'rechazada';
  notas: string | null;
}

/** Counters of the reservations screen header. */
export interface ReservasStats {
  solicitudesPendientes: number;
  reservasHoy: {
    total: number;
    confirmadas: number;
    enCurso: number;
  };
  areaMasDemandada: {
    nombre: string;
    porcentaje: number;
  };
}

/** One occupied stretch of a day, as UTC `HH:MM`. */
export interface FranjaOcupada {
  inicio: string;
  fin: string;
}

/** What is taken on one day for one common area. */
export interface DisponibilidadEspacio {
  horarioOperacion: { inicio: string; fin: string };
  ocupados: FranjaOcupada[];
}

/* ── Administración: Documentos (biblioteca de la copropiedad) ───── */

/** Who a folder rule is about: a staff role of the coproperty, or unit holders. */
export type AudienciaCarpeta =
  | { tipo: 'rol'; rolId: string }
  | { tipo: 'residentes'; rol: 'propietario' | 'arrendatario' | 'todos' };

/**
 * One rule of a folder's ACL: the audience plus what it may do. A `residentes`
 * rule can only read (`puedeEscribir` is always false). There is no "administer"
 * flag: administering needs the `documentos-administracion.gestionar` permission.
 */
export type AclCarpetaAdministracion = AudienciaCarpeta & {
  puedeLeer: boolean;
  puedeEscribir: boolean;
};

/** The caller's effective access over a folder (computed per request). */
export interface PermisosCarpetaAdministracion {
  puedeLeer: boolean;
  puedeEscribir: boolean;
  /** True only for whoever holds `gestionar`; administering is not delegable per folder. */
  puedeAdministrar: boolean;
}

/** A file of the library. `tieneArchivo` is false while the upload is unconfirmed. */
export interface ArchivoAdministracion {
  id: string;
  codigo: string;
  nombre: string;
  tipo: 'pdf' | 'docx' | 'xlsx' | 'png' | 'jpg' | 'otro';
  /** Slug of the folder that holds it. */
  carpeta: string;
  /** Full folder path for display (e.g. "Contabilidad / 2024 / Balances"). */
  ubicacion: string;
  categoria: string;
  tamanoBytes: number;
  modificado: string;
  autor: string;
  destacado: boolean;
  etiquetas: string[];
  tieneArchivo: boolean;
}

/** A folder as staff see it, with its rules and the caller's effective access. */
export interface CarpetaAdministracion {
  id: string;
  slug: string;
  nombre: string;
  descripcion: string;
  icono: string;
  color: string;
  parentId: string | null;
  acls: AclCarpetaAdministracion[];
  archivos: number;
  actualizado: string;
  tamanoBytes: number;
  permisos: PermisosCarpetaAdministracion;
  /** Name of the ancestor whose rules this folder inherits (null when none). */
  heredaDe: string | null;
  /** The rules inherited from ancestors, ignoring this folder's own (editor prefill). */
  permisosHeredados: AclCarpetaAdministracion[];
}

/**
 * A folder as a resident sees it: no rules, no role ids, no permissions. A
 * resident only ever learns that they may read it.
 */
export interface CarpetaAdministracionPortal {
  id: string;
  slug: string;
  nombre: string;
  descripcion: string;
  icono: string;
  color: string;
  parentId: string | null;
  archivos: number;
  actualizado: string;
  tamanoBytes: number;
}

export interface RutaCarpetaAdministracion {
  id: string;
  slug: string;
  nombre: string;
}

/**
 * Step 1 of an upload: the pending record plus the URL to PUT the file to.
 * `encabezadosSubida` are the headers the browser must send on that PUT, exactly
 * as given (the URL is signed for them and create-only); without them Storage
 * answers 403.
 */
export interface SubidaArchivoIniciada {
  documento: ArchivoAdministracion;
  uploadUrl: string;
  encabezadosSubida: Record<string, string>;
}

export interface DescargaArchivo {
  url: string;
  nombre: string;
}

export interface EstadisticasArchivos {
  totalArchivos: number;
  espacioUsadoBytes: number;
  espacioTotalBytes: number;
}

/* ── Anuncios ──────────────────────────────────────────────────── */

/**
 * How far the delivery of an announcement got. The counts come from the ids
 * already recorded as delivered, so they cannot disagree with what was sent.
 */
export interface EntregaAnuncio {
  /** Audience size at the last delivery run. */
  destinatarios: number;
  /** Residents whose in-app notification was created. */
  notificados: number;
  /** Residents whose email the provider accepted. */
  correosEnviados: number;
  /** Whether the environment could send email at the last run; null before any run. */
  correoConfigurado: boolean | null;
}

/**
 * An announcement of the active coproperty. A resident only ever receives
 * published ones (`estado` other than `borrador`).
 */
export interface Anuncio {
  id: string;
  titulo: string;
  contenido: string;
  categoria: 'mantenimiento' | 'seguridad' | 'comunidad' | 'administracion';
  autor: string;
  /** Publication date, or the creation date while it is still a draft. */
  fecha: string;
  imagen: string | null;
  destacado: boolean;
  vistas: number;
  likes: number;
  estado: 'borrador' | 'enviando' | 'enviado' | 'fallido';
  /** Only the resident portal fills it: whether the caller liked it. */
  likedByMe?: boolean;
  /** Only the staff side fills it. */
  entrega?: EntregaAnuncio;
}

/* ── Facturación por bloque (adaptador transitorio) ─────────────── */

/**
 * TRANSITIONAL: PDFs produced outside this system, uploaded as ONE file per
 * period and cut per unit. Retired when the native invoice pipeline replaces it.
 * `recibo` is staff-only: residents are never offered one.
 */
export type TipoBloqueFacturacion = 'factura' | 'estado_cuenta' | 'recibo';

export type EstadoBloqueFacturacion =
  | 'pendiente'
  | 'procesando'
  | 'generado'
  | 'pendiente_envio'
  | 'enviado'
  | 'error';

/** A unit code found in the PDF that matches no unit of the coproperty. */
export interface UnidadNoRegistradaBloque {
  codigo: string;
  /** 1-indexed pages of the original. */
  paginas: number[];
}

/** How far the (explicit) send of a block got; counted from the recorded ids. */
export interface EntregaBloque {
  /** Unit-by-resident deliveries targeted at the last send run. */
  destinatarios: number;
  notificados: number;
  correosEnviados: number;
  /** Whether the environment could send email at the last run; null before any. */
  correoConfigurado: boolean | null;
}

/** Staff view of an uploaded block. */
export interface BloqueFacturacion {
  id: string;
  tipo: TipoBloqueFacturacion;
  periodo: string;
  nombre: string;
  estado: EstadoBloqueFacturacion;
  tamanoBytes: number;
  totalPaginas: number;
  /** Units that got their own document. */
  totalUnidades: number;
  /** Pages where no unit was recognised. */
  paginasSinMatch: number[];
  /** Codes in the PDF with no unit in the coproperty: reported, never sent. */
  unidadesNoRegistradas: UnidadNoRegistradaBloque[];
  /** Units with nobody to reach at the last send; null until a send ran. */
  unidadesSinDestinatario: string[] | null;
  /** Why the last ingest failed; null otherwise. */
  motivoError: string | null;
  subidoPor: string;
  /** Who pressed "send" (first time) and when; null while nothing was sent. */
  enviadoPor: string | null;
  enviadoEn: string | null;
  /** Only the detail and the send response fill it. */
  entrega?: EntregaBloque;
  creadoEn: string;
}

/** One unit's document inside a block (staff detail). */
export interface UnidadBloqueFacturacion {
  id: string;
  inmuebleId: string;
  codigoInmueble: string;
  paginas: number[];
  tamanoBytes: number;
}

export interface BloqueFacturacionDetalle extends BloqueFacturacion {
  unidades: UnidadBloqueFacturacion[];
}

/**
 * Step 1 of the upload: the record plus the signed URL the browser PUTs to.
 * `encabezadosSubida` are the headers the PUT must carry exactly as given (the
 * URL is signed for them and create-only); without them Storage answers 403.
 */
export interface SubidaBloqueIniciada {
  bloque: BloqueFacturacion;
  uploadUrl: string;
  encabezadosSubida: Record<string, string>;
}

/** What `confirmar` answers: the match report the admin reviews before sending. */
export interface ReporteIngestaBloque {
  id: string;
  estado: EstadoBloqueFacturacion;
  totalPaginas: number;
  totalUnidades: number;
  /** Codes of the units that got a document. */
  unidades: string[];
  paginasSinMatch: number[];
  unidadesNoRegistradas: UnidadNoRegistradaBloque[];
}

/** One document a resident may open: a unit's own PDF. */
export interface MiDocumentoBloque {
  id: string;
  tipo: 'factura' | 'estado_cuenta';
  periodo: string;
  inmuebleId: string;
  codigoInmueble: string;
  /** The caller's role on that unit. */
  rol: 'propietario' | 'arrendatario';
  cantidadPaginas: number;
  tamanoBytes: number;
  /** When the admin sent it. */
  fecha: string;
}

/* ── Panel de Administración (resumen del tablero) ──────────────── */

/** One counter of the Administración dashboard. */
export interface IndicadorPanel {
  valor: number;
}

/** One announcement head shown on the dashboard. */
export interface ComunicacionPanel {
  id: string;
  /** The announcement's `categoria`. */
  tipo: string;
  titulo: string;
  fecha?: IsoDate;
  descripcion?: string;
}

/**
 * Summary of the building-management (Administración) dashboard. Served in this
 * one shape to staff (`GET /panel-administracion/resumen`) and to residents
 * (`GET /portal/panel`), so a single screen renders both.
 *
 * Every block is optional on purpose: an ABSENT key means the caller may not
 * read that subject (staff) or the block does not exist for their profile
 * (residents); a PRESENT block with `valor: 0` / zeros is a real "nothing
 * yet". The client must never read an absent key as zero.
 *
 * Staff blocks are limited by the caller's abilities; the resident panel only
 * ever carries the resident's OWN PQRs and reservations and the published
 * announcements — never financial data and never another person's records.
 */
export interface ResumenPanelAdministracion {
  estadisticas: {
    /** Staff only. Active staff assignments to the active coproperty (needs read Usuario). */
    usuariosActivos?: IndicadorPanel;
    /** Needs read Anuncio (staff). Published announcements. */
    anunciosRecientes?: IndicadorPanel;
    /** Needs read Tarea (staff). A non-manager only counts tasks assigned to them. */
    tareasPendientes?: IndicadorPanel;
    /** Needs read Pqr (staff: all of the coproperty; resident: their own). */
    pqrAbiertas?: IndicadorPanel;
  };
  /** Needs read Pqr. Mon..Sat distribution (America/Bogota) of PQRs by creation day. */
  pqrSemanal?: Array<{ dia: string; valor: number }>;
  /** Needs read Reserva (staff: all; resident: their own). */
  reservas?: {
    /** Percentage (0-100) of approved bookings over all of them. */
    ocupacion: number;
    etiqueta: string;
  };
  /** Needs read Anuncio (staff). The three newest published announcements. */
  comunicaciones?: ComunicacionPanel[];
}

/* ── Búsqueda global de Administración ──────────────────────────── */

export type TipoResultadoBusquedaAdministracion =
  | 'tarea'
  | 'anuncio'
  | 'pqr'
  | 'mantenimiento'
  | 'actividad'
  | 'documento'
  | 'zonaComun'
  | 'reserva'
  | 'facturaBloque';

/** One hit of the Administración search, already resolved to a frontend route. */
export interface ResultadoBusquedaAdministracion {
  id: string;
  tipo: TipoResultadoBusquedaAdministracion;
  titulo: string;
  descripcion: string;
  /** Frontend path (with `?abrir=<id>` so the screen opens the record). */
  ruta: string;
}

/**
 * Response of `GET /busqueda-administracion`. Same contract as `RespuestaBusqueda`
 * (the financial search): a group the caller may not read is ABSENT (key
 * missing), never `[]`, so the client can tell "no permission" from "no
 * matches". The two responses have disjoint keys, so the unified search box
 * merges them with a plain object spread.
 */
export interface RespuestaBusquedaAdministracion {
  tareas?: ResultadoBusquedaAdministracion[];
  anuncios?: ResultadoBusquedaAdministracion[];
  pqr?: ResultadoBusquedaAdministracion[];
  mantenimientos?: ResultadoBusquedaAdministracion[];
  actividades?: ResultadoBusquedaAdministracion[];
  documentos?: ResultadoBusquedaAdministracion[];
  zonasComunes?: ResultadoBusquedaAdministracion[];
  reservas?: ResultadoBusquedaAdministracion[];
  facturasBloque?: ResultadoBusquedaAdministracion[];
}

/* ── Equipo de la copropiedad (personal con acceso) ─────────────── */

/**
 * Whether the invitation email went out, shared by every endpoint that sends
 * one. The two flags are separate on purpose: the email can be sent without a
 * button (the access link may not be issued for some accounts) and the screen
 * has to say so instead of promising a one-click sign-in.
 */
export interface ResultadoInvitacion {
  /** False when mail is not configured in this environment, or the send failed. */
  invitacionEnviada: boolean;
  /** True when the email carries the sign-in button; false when it went without. */
  enlaceIncluido: boolean;
  /**
   * True when, instead of a sign-in button, the e-mail carries «Crear mi
   * contraseña» (a resident with no password who now holds Finanzas keys).
   */
  enlaceContrasenaIncluido: boolean;
}

/** A role attached to a staff member, as the team screen lists it. */
export interface RolDeMiembro {
  id: string;
  nombre: string;
}

/**
 * One person with staff access to the ACTIVE coproperty. `id` is the id of
 * their assignment here, not of their account: an assignment belongs to exactly
 * one coproperty, so an id from another building simply does not exist.
 */
export interface MiembroEquipo {
  id: string;
  nombre: string;
  email: string;
  perfil: 'administrativo' | 'personal';
  estado: 'activo' | 'inactivo';
  roles: RolDeMiembro[];
  /** Keys granted directly, of any module (the roles' keys are not repeated here). */
  permisos: string[];
  esAdministradorPlataforma: boolean;
  /**
   * False for the rows a coproperty administrator may not touch: platform
   * administrators and `administrativo` assignments. They are managed from the
   * platform console.
   */
  editable: boolean;
  /** The person has not chosen their own password yet (see `AuthMe.debeCrearContrasena`). */
  contrasenaPendiente: boolean;
}

/** Response of `POST /equipo`. */
export interface MiembroEquipoCreado extends ResultadoInvitacion {
  miembro: MiembroEquipo;
  /** True when the email already had an account and it was linked, not created. */
  cuentaExistente: boolean;
}

/* ── Acceso de residentes al portal ─────────────────────────────── */

/** How a resident holds one unit. */
export interface UnidadDeResidente {
  inmuebleId: string;
  codigo: string;
  rol: 'propietario' | 'arrendatario';
}

/**
 * Where one ADDRESS of a resident stands in the portal (the new Residentes
 * list, one row per party and address). Precedence: `revocado` (an active
 * revocation of the address in this coproperty) > `ingreso` (the Account of
 * that address proved it) > `heredado` (a legacy `Tercero.accountId` link whose
 * account has that address) > `sin-ingreso`.
 */
export type EstadoResidenteCorreo =
  'sin-ingreso' | 'ingreso' | 'revocado' | 'heredado';

/**
 * Why a row asks staff to fix the record. `correo-con-espacios`: the stored
 * value has padding and matches nothing until its party is saved again.
 * `correo-compartido`: the address is on more party records than a person
 * reasonably has, so it derives no residency (a shared inbox).
 */
export type MotivoCorreccionResidente =
  'correo-con-espacios' | 'correo-compartido';

/**
 * One address of one owner or tenant of the active coproperty
 * (`GET /residentes/correos`). The address is shown to staff only; `clave` is
 * its identity in every action. The Account id never leaves.
 */
export interface ResidenteCorreo {
  terceroId: string;
  nombre: string;
  correo: string;
  /** `claveCorreo(correo)`: what the resend, revoke and re-allow name. */
  clave: string;
  unidades: UnidadDeResidente[];
  estado: EstadoResidenteCorreo;
  /** Last portal entry (ISO), when the Account of that address proved it; else null. */
  ultimoIngresoEn: string | null;
  requiereCorreccion: boolean;
  motivoCorreccion: MotivoCorreccionResidente | null;
}

/**
 * Response of `POST /residentes/correos/reenviar`. `enviado: false` carries the
 * reason; any other refusal (revoked, not eligible) is a 409 with its sentence.
 */
export interface ResultadoReenvioEnlace {
  enviado: boolean;
  motivo?: 'sin-correo-configurado' | 'limite';
}

/** Response of `POST /residentes/correos/revocar` and `/permitir`. */
export interface ResultadoAccionResidenteCorreo {
  terceroId: string;
  clave: string;
}

/* ── Envío de facturas a propietarios y arrendatarios ─────────────── */

/** Pipeline state of an invoice that was marked for sending (`generado` = no row). */
export type EstadoEnvioFactura = 'pendiente_envio' | 'enviado' | 'error';

/** Why a row is in `error`; the staff screen explains each one. */
export type MotivoErrorEnvioFactura =
  | 'sin_destinatarios'
  | 'factura_anulada'
  | 'factura_inexistente'
  | 'reintentos_agotados';

/** One invoice in the send queue (staff view). Never carries amounts or recipients' data. */
export interface EnvioFactura {
  id: string;
  facturaId: string;
  inmuebleId: string;
  codigoInmueble: string;
  numeroCompleto: string;
  loteId: string | null;
  estado: EstadoEnvioFactura;
  /** Who marked it for sending, and when. */
  marcadoPor: string;
  marcadoEn: IsoDate;
  /** Who ran the processor that handled it last; null before the first run. */
  procesadoPor: string | null;
  /** When residents could first open it in the portal; null while unreleased. */
  liberadaEn: IsoDate | null;
  /** When every recipient had been reached; null until then. */
  enviadoEn: IsoDate | null;
  /** E-mail ADDRESSES of the last attempt; `notificados` counts linked accounts notified in-app. */
  destinatarios: number;
  notificados: number;
  /** Legacy meaning kept for old rows: accounts e-mailed by the previous per-account flow. */
  correosEnviados: number;
  /**
   * Distinct addresses the provider accepted on this row. Absent for a row only
   * the previous flow wrote. "Accepted" is not "delivered": there is no bounce handling.
   */
  correosAceptados?: number;
  intentos: number;
  ultimoError: MotivoErrorEnvioFactura | null;
}

export interface PaginadoEnviosFactura {
  items: EnvioFactura[];
  total: number;
  pagina: number;
  porPagina: number;
}

/** Counts per pipeline state of the active coproperty. */
export interface ResumenEnvioFacturas {
  pendientes: number;
  /** Queued rows a live processor holds right now (a lease still inside its validity). */
  enCurso: number;
  /**
   * Queued rows nobody holds that are only waiting out their retry backoff after a
   * failed attempt. They become `pendientes` by themselves; a processor running
   * does NOT explain them, so the screen must not say "another process is sending".
   */
  enEspera: number;
  enviadas: number;
  conError: number;
}

/** What "mark for sending" did. Nothing is sent by it. */
export interface ResultadoMarcadoEnvio {
  /** Newly queued, or re-queued from `error`. */
  marcadas: number;
  /** Already queued: left as they were. */
  yaPendientes: number;
  /** Already sent: left as they were. */
  yaEnviadas: number;
  /** Voided invoices: never queued. */
  omitidasAnuladas: number;
}

/** What one call of the processor did, so the screen can call again until `hayMas` is false. */
export interface ResultadoProcesoEnvio {
  /** Rows this call took. */
  reclamadas: number;
  /** Rows that reached every recipient. */
  enviadas: number;
  /** Rows left queued because some recipient failed (they will be retried). */
  reintentables: number;
  /** Rows that ended in `error` (no recipients, voided, out of retries). */
  conError: number;
  /** Addresses the provider accepted in THIS call. */
  correosEnviados: number;
  /** Units with NO e-mail address on file for their owner or tenant this call. */
  unidadesSinDestinatario: string[];
  /** Queued rows ready to be processed now. */
  pendientes: number;
  /** Queued rows held right now by another processor (a live lease). */
  enCurso: number;
  /** Queued rows only waiting out their retry backoff (nobody holds them). */
  enEspera: number;
  /** True while another call can make progress. */
  hayMas: boolean;
}

/* ── Consejo y Comité ─────────────────────────────────────────── */

/** The two bodies a coproperty keeps a member list for. */
export type OrganoCopropiedad = 'consejo' | 'comite_convivencia';

/** A unit a member is tied to, and on which side. */
export interface UnidadDeIntegrante {
  codigo: string;
  rol: 'propietario' | 'arrendatario';
}

/** A member of a body, read live from the party record and its units. */
export interface IntegranteOrgano {
  id: string;
  organo: OrganoCopropiedad;
  terceroId: string;
  nombre: string;
  correos: string[];
  unidades: UnidadDeIntegrante[];
  /** Party active AND at least one active unit; else the member is kept but inert. */
  vigente: boolean;
}

/** Both bodies of a coproperty in one answer, so the screen needs a single request. */
export interface OrganosCopropiedad {
  consejo: IntegranteOrgano[];
  comiteConvivencia: IntegranteOrgano[];
}

/** An owner or tenant who can be added to a body. */
export interface CandidatoOrgano {
  terceroId: string;
  nombre: string;
  correos: string[];
  unidades: UnidadDeIntegrante[];
}
