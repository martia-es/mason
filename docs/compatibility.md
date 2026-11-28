# Control de compatibilidad

Al importar una versión, Mason la compara con su **predecesora**: la versión semver más alta, inferior a la nueva,
cuyo estado sea `published` o `deprecated` (de un borrador nadie depende). Si no hay predecesora, no hay comparación.

## Política

- `info.version` debe ser semver (`MAJOR.MINOR.PATCH[-pre][+build]`); si no, 422.
- Si hay cambios que **rompen** y la versión nueva no tiene permiso para romper, se rechaza con **409** y no se guarda nada:
  - desde 1.0.0, solo un **major** nuevo puede romper;
  - en 0.x basta un **minor** nuevo (la API es inestable por definición).
- Los cambios `warning` (p. ej. cambios en `oneOf/anyOf/allOf`) no bloquean: se informan para revisión humana.
- La respuesta de un import correcto incluye `compatibility` (contra qué versión y qué cambió).
- `GET /apis/{slug}/diff?from=1.0.0&to=2.0.0` compara dos versiones cualesquiera.

## Qué se considera cambio que rompe

Pregunta de cada regla: *¿un cliente escrito contra la versión vieja sigue funcionando con la nueva?*
Las peticiones pueden volverse más permisivas, no más estrictas; las respuestas pueden ganar información, no perderla ni ensancharla.

| Rompe | Es compatible |
|---|---|
| Quitar operación o ruta | Añadir operación |
| Parámetro nuevo obligatorio, o uno existente que pasa a obligatorio; quitar un parámetro | Parámetro nuevo opcional |
| Cuerpo de petición nuevo obligatorio o que pasa a obligatorio; quitar un tipo de contenido aceptado | Cuerpo opcional nuevo |
| Petición: propiedad nueva obligatoria, que pasa a obligatoria, tipo más estricto, `enum` que pierde valores o aparece | Petición: propiedad opcional nueva, tipo más amplio, `enum` con más valores |
| Respuesta: quitar código de estado o tipo de contenido, quitar una propiedad, que una propiedad obligatoria pase a opcional, cambiar el tipo a uno no contenido en el anterior | Respuesta: código o propiedad nuevos, tipo más estrecho |
| Respuesta: `enum` con valores nuevos (el cliente puede no conocerlos), o dejar de ser `enum` | Respuesta: `enum` con menos valores |
| Añadir autenticación a una operación pública; quitar una alternativa de auth | Quitar auth; añadir alternativas |

Los `$ref` locales se resuelven (un cambio en un esquema compartido afecta a todos sus usos); los ciclos no cuelgan el análisis.

## Límites

- Solo restricciones de tipo, `enum`, `required`, `properties`, `items`, parámetros, cuerpos, respuestas y seguridad.
  No compara `minimum/maxLength/pattern/format`, `additionalProperties` ni `discriminator`.
- `$ref` externos no se resuelven.
- La política no distingue contratos con `x-` extensiones ni cabeceras de respuesta.
