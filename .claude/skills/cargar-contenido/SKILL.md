---
name: cargar-contenido
description: Cargar eventos al WordPress de producción de este mall a partir de un CSV, Excel o Google Sheet ("aquí están los eventos de enero", "sube estos eventos", "carga la hoja"). Úsala siempre que alguien entregue una hoja con contenido para publicar en el sitio, antes de leerla.
---

# Cargar contenido desde una hoja

Quien te pide esto normalmente **no es desarrolladora**: es diseño/contenido.
Habla claro, en español, sin jerga, y **nunca escribas en producción sin que
ella haya visto y aprobado la tabla de lo que vas a cargar.**

Esto escribe en el **WordPress de producción**. Lo que cargues sale en el sitio
público en segundos.

## Este sitio

| | |
|---|---|
| Mall | Ánima Village |
| `blogname` que debe responder el servidor | `ANIMA-Headless` |
| Idiomas | español **e inglés** — los dos están publicados |
| Página de un evento | `https://www.animavillage.com/es/agenda/<slug>` y `/en/agenda/<slug>` |
| Listado | `https://www.animavillage.com/es/agenda` |

Usa siempre `www.` al verificar: el dominio sin `www` responde 308.

## Qué se puede cargar

- **Eventos:** sí, con `scripts/wp-import-events.py`. Es lo único con importador.
- **Marcas, promociones, novedades, vacantes u otro tipo:** todavía no hay
  importador. **No improvises** un script contra producción: dile que eso hay
  que verlo con Santiago. Un cambio puntual a uno o dos registros se hace en el
  wp-admin.
- **Editar o borrar eventos que ya existen:** el importador solo crea; si un
  slug ya existe lo salta. Las correcciones a eventos ya publicados van por el
  wp-admin.

## Antes de empezar: el acceso

```bash
python3 -I scripts/wp-ssh.py "wp option get blogname --allow-root --skip-themes"
```

Debe responder el `blogname` de la tabla de arriba. Si responde otro, **detente**:
el `.env.local` apunta al mall equivocado.

Si falla:
- `faltan variables` / `falta WORDPRESS_SSH_KEY` → a su `.env.local` le faltan
  las `WORDPRESS_SSH_*` (ver `docs/backend-ssh-access.md`). Las pide a Santiago.
- `Permission denied (publickey)` → su llave todavía no está autorizada en
  Hostinger para este sitio. Lo hace Santiago.
- `Connection reset` / `closed` tras varios intentos → Hostinger bloqueó por
  intentos fallidos. Espera unos minutos; no reintentes en bucle.

Nunca imprimas ni muestres el contenido de `.env.local`.

## Pasos

### 1. Leer la hoja

- CSV adjunto o ruta local: léelo tal cual.
- `.xlsx`: con `openpyxl` en un venv del scratchpad.
- Enlace de Google Sheets: con el conector de Google Drive si está; si no,
  pídele que la exporte como CSV (*Archivo → Descargar → CSV*) y te la pase.

### 2. Ver qué hay ya en WordPress

```bash
# categorías de eventos (slug → nombre)
python3 -I scripts/wp-ssh.py "wp term list event_tag --fields=term_id,slug,name --allow-root --skip-themes"

# eventos ya cargados en el mes (para no duplicar y copiar el estilo de los textos)
python3 -I scripts/wp-ssh.py "wp post list --post_type=event --post_status=any --posts_per_page=60 --orderby=date --order=DESC --fields=ID,post_name,post_status,post_title --allow-root --skip-themes"

# imágenes recientes de la biblioteca (para image_id)
python3 -I scripts/wp-ssh.py "wp post list --post_type=attachment --posts_per_page=40 --orderby=date --order=DESC --fields=ID,post_date,post_title --allow-root --skip-themes"
```

### 3. Armar el JSON

Escríbelo en **tu scratchpad, nunca dentro del repo** (este repo es público).

```json
{
  "events": [
    {
      "slug": "tai-chi-dec-1",
      "title":   { "es": "Tai Chi con Guillermo", "en": "Tai Chi with Guillermo" },
      "content": { "es": "Respiración, movimiento, presencia.", "en": "Breathe, move, be present." },
      "categories": ["wellness"],
      "start_date": "2026-12-01",
      "end_date": "",
      "start_time": "17:00",
      "end_time": "",
      "place": "Wellness Rooftop",
      "image_id": 149,
      "featured": false,
      "status": "publish"
    }
  ]
}
```

| Campo | Regla |
|---|---|
| `slug` | minúsculas y guiones; convención `<nombre>-<mes>-<día>` (`tai-chi-dec-1`). Para un evento de varios días, `<nombre>-<mes>` |
| `title`, `content`, `place` | `{ "es", "en" }` con **los dos idiomas** en este sitio. Un texto simple (sin objeto) sale igual en los dos: úsalo solo para nombres propios (`"MacStore"`, `"Wellness Rooftop"`) |
| `categories` | slugs que existen en `event_tag` (paso 2) |
| `start_date` | obligatoria, `AAAA-MM-DD`. Sin ella el evento nunca pasa a "eventos pasados" |
| `end_date` | solo si dura varios días |
| `start_time`, `end_time` | 24 h, `HH:MM`. "1-6PM" → `13:00` y `18:00`. Vacío si la hoja no da hora |
| `image_id` | ID de una imagen **que ya está** en la biblioteca de medios. Si hay que subir imágenes nuevas, ella las sube en wp-admin → Medios y te pasa los IDs (o los buscas con el comando del paso 2) |
| `status` | `publish` (sale ya) o `draft` (queda en WP sin publicarse) |

Trampas conocidas de estas hojas:
- Filas con el slug o la descripción **copiados de otro evento**. Fíate de
  nombre + fecha + hora + lugar, no del slug de la hoja.
- Filas **duplicadas**: sube una y pregúntale si la otra era de otro día.
- Filas **vacías** (sin fecha, hora o lugar): no las inventes; pregúntale.
- **Sin imagen**: pregúntale si publicar sin imagen, dejar en borrador o
  esperar a que suba las imágenes.
- Si traduces tú un texto al inglés porque la hoja no lo trae, díselo.

### 4. Enseñarle la tabla y esperar su OK

Antes de tocar el servidor, muéstrale una tabla (fecha, hora, título, lugar,
categoría, imagen sí/no, estado) y la lista de dudas del paso 3. **No sigas
hasta que ella diga que está bien.**

### 5. Simulación

```bash
python3 -I scripts/wp-import-events.py <scratchpad>/eventos.json
```

No escribe nada. Revisa que la primera línea diga el sitio correcto, que no
haya `ERROR` y lee cada `WARNING` (duplicados, eventos ya pasados). Si hay
errores, corrige el JSON y repite.

### 6. Canario: un solo evento

```bash
python3 -I scripts/wp-import-events.py <scratchpad>/eventos.json --only <slug> --run
```

Comprueba ese evento en el sitio real, en español y en inglés (abre la página
del evento de la tabla de arriba; debe tener título, fecha, hora y lugar
correctos). Si algo sale mal, **detente** y avísale; no sigas con el resto.

### 7. Todo lo demás

```bash
python3 -I scripts/wp-import-events.py <scratchpad>/eventos.json --run
```

El canario se salta solo (ya existe). El sitio se actualiza solo en segundos.
Comprueba que el listado muestra los eventos nuevos.

### 8. Contarle cómo quedó

En pocas líneas: cuántos se crearon, cuáles se saltaron y por qué, cuáles
quedaron en borrador o sin imagen, y las dudas que siguen abiertas.

## Si algo no sale

- **El evento sale sin fecha** → falta la clave companion de un campo ACF. El
  importador las escribe; si pasa, no lo arregles a mano: avísale a Santiago.
- **El listado no se actualiza en 2–3 minutos** → la revalidación no llegó.
  La simulación dice si está configurada (`Revalidación: …`). Avísale a Santiago.
- **El mismo error dos veces** → detente y dile que lo vea con Santiago. No
  pruebes un tercer camino contra producción.

## Nunca

- Escribir en producción sin la tabla aprobada, o saltarte la simulación o el canario.
- Usar `--skip-plugins` con wp-cli: los tipos `event`, `brand`, `deal` los
  registra `sanruiz-mall-core` y sin plugins "no existen".
- Poner `post_date` en el futuro: el evento queda "programado" y desaparece del sitio.
- Editar, borrar o "arreglar" eventos existentes con scripts.
- Guardar la hoja, el JSON o datos internos dentro del repo.
