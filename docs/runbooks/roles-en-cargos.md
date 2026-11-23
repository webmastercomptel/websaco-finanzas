# Runbook: los roles pasan a ser «cargos» (sin permisos)

Código: `src/modules/roles/` (el servicio ya no guarda ni juzga llaves), el script
`src/seed/convertir-roles-en-cargos.ts` (reglas en
`src/seed/convertir-roles-en-cargos.nucleo.ts`) y el indicador de readiness
`src/modules/health/cargos-sin-llaves.health.ts`.

## Qué cambia

Desde el 2026-11-23 un rol es un **cargo**: un nombre (y descripción) sin ninguna
llave de permiso. La persona se ve con su cargo (por ejemplo «Contador») y las
carpetas de Documentos se comparten por cargo, pero lo que cada persona puede hacer
sale **solo de sus permisos directos** (las dos grillas de Colaboradores).

- `POST /roles` y `PATCH /roles/:id` solo aceptan `nombre`, `descripcion` y `color`;
  un `permisos` o `esPredeterminado` en el cuerpo es 400.
- Crear, renombrar y borrar un cargo lo puede hacer quien tiene `roles.gestionar`,
  `usuarios.crear` o `usuarios.editar`; listarlos, quien tiene `roles.ver`,
  `usuarios.ver` o `documentos-administracion.gestionar`. Ninguna escritura mueve
  llaves, así que no hay tope de delegación en los cargos.
- Un cargo con personas activas no se puede borrar (409).
- Crear a alguien exige al menos un permiso efectivo: un cargo solo no da acceso.

## Qué hay que convertir en los datos

Los roles de antes pueden seguir llevando llaves. Mientras las lleven **siguen
dando acceso** (nadie lo pierde), pero ninguna pantalla muestra de dónde viene y no
se pueden quitar desde la interfaz. El script pasa esas llaves a cada titular como
permisos directos (el rol se queda como su cargo) y deja los roles sin permisos.

## Pasos por ambiente

`<ambiente>` es el `--env=<ambiente>` del script (`.env.<ambiente>` en `backend/`).
El `--` antes de las banderas es obligatorio; en PowerShell de Windows, probar
`npm.cmd run ...`.

1. **Revisar, solo lectura:**
   `npm run convertir:roles-en-cargos -- --env=<ambiente>`.
   Lista los roles que aún llevan llaves y los accesos que las heredan. No escribe
   nada. Código de salida 1 si hay algo pendiente, 0 si no. Guardar la salida en el
   ticket del despliegue.
2. **Convertir:**
   `npm run convertir:roles-en-cargos -- --env=<ambiente> --aplicar`.
   Primero escribe las llaves en cada acceso y solo después vacía los roles. Si algún
   acceso cambió mientras corría, **no vacía ningún rol** (código de salida 1): se
   vuelve a ejecutar. Se puede repetir sin riesgo.
3. **Desplegar** backend y frontend, en ese orden. El script no depende del orden: antes
   del backend nuevo el viejo respeta las llaves directas; después, los roles
   conservan sus llaves hasta que se ejecute. Conviene correrlo **antes** de desplegar
   el frontend, para que nadie aparezca como «Sin permisos» en el listado mientras
   todavía los recibe por un rol.

## Qué detecta `/health/ready`

El indicador `cargos-sin-llaves` es **informativo y nunca falla** (como `pqr-estados`:
la readiness es la sonda de arranque de Cloud Run y el backend funciona con ambos
estados de los datos). Con algún rol que aún lleva llaves responde `up` con la nota
`pendiente` y el comando; si no puede consultar, `omitido`.

## Lo que NO hace

- No escribe entradas de auditoría (es una conversión de datos de una sola vez).
- No toca el esquema, índices ni variables de entorno.
- No cambia accesos de alcance `entidad` (ignoran `roleIds`) ni copia llaves de un rol
  de otro edificio (nunca contaron).
- Los cargos con personas no se borran; los roles sin titulares simplemente quedan
  como cargos disponibles.

## Reversa

Los datos antes del script quedan en el respaldo del ambiente; el script no guarda
una copia de las llaves de cada rol. Si hubiera que deshacerlo, las llaves de cada
persona siguen como permisos directos (no se perdió acceso) y los cargos se pueden
volver a crear a mano.
