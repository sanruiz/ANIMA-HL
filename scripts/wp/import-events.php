<?php
/**
 * Import events into sanruiz-mall-core's `event` post type from a JSON payload.
 *
 * Not run directly: scripts/wp-import-events.py prepends the JSON as
 * $sanruiz_import_payload (base64) and pipes the whole file to
 * `wp eval-file -`, so nothing is ever written to the server's disk.
 *
 * Positional args:  [run] [slug]
 *   - without "run" it is a dry run: it validates and reports, writes nothing
 *   - with a slug, only that event is processed (the canary)
 *
 * Payload shape — see .claude/skills/cargar-contenido/SKILL.md:
 *   { "events": [ { "slug", "title", "content", "categories", "start_date",
 *                   "end_date", "start_time", "end_time", "place",
 *                   "image_id", "featured", "status" } ] }
 * Text fields take a plain string or { "es": "...", "en": "..." }.
 *
 * Why it writes the way it does (each one failed silently before):
 *   - every ACF value gets its companion `_field` meta with the field key, or
 *     WPGraphQL returns eventFields = null and the event shows with no date;
 *   - title/content are rewritten with $wpdb after wp_insert_post, because
 *     WP Multilang's save_post hook flattens the [:en]…[:es]…[:] markers;
 *   - post_date is left as "now": a future post_date turns a published post
 *     into `future`, and WPGraphQL stops returning it.
 */

global $wpdb;

$run  = isset( $args[0] ) && 'run' === $args[0];
$only = isset( $args[1] ) ? (string) $args[1] : '';

$data = json_decode( (string) base64_decode( (string) $sanruiz_import_payload ), true );
if ( ! is_array( $data ) || ! isset( $data['events'] ) || ! is_array( $data['events'] ) ) {
	WP_CLI::error( 'El JSON no tiene la forma { "events": [ ... ] }.' );
}

WP_CLI::log( sprintf( 'Sitio:  %s — %s', get_option( 'blogname' ), home_url() ) );
WP_CLI::log( 'Modo:   ' . ( $run ? 'ESCRITURA' : 'simulación (no se escribe nada)' ) );

$config_class = '\\Sanruiz\\MallCore\\Service\\Config\\Config';
if ( class_exists( $config_class ) ) {
	$revalidates = $config_class::has( 'revalidate_url' ) && $config_class::has( 'revalidate_secret' );
	WP_CLI::log( 'Revalidación: ' . ( $revalidates ? 'configurada' : 'NO configurada — el sitio no se actualizará solo' ) );
}

if ( ! post_type_exists( 'event' ) || ! taxonomy_exists( 'event_tag' ) ) {
	WP_CLI::error( 'No existe el tipo "event" o la taxonomía "event_tag": ¿está activo sanruiz-mall-core? (no uses --skip-plugins)' );
}
if ( ! function_exists( 'acf_get_field_groups' ) ) {
	WP_CLI::error( 'ACF no está cargado.' );
}

// Field keys are read from the site, not assumed: they changed once already
// (field_67c… → field_sanruiz_event_…) and two sites may run different versions.
$field_names = array( 'start_date', 'start_time', 'end_date', 'end_time', 'place', 'featured', 'gallery' );
$field_keys  = array();
foreach ( acf_get_field_groups( array( 'post_type' => 'event' ) ) as $group ) {
	foreach ( (array) acf_get_fields( $group ) as $field ) {
		if ( in_array( $field['name'], $field_names, true ) && ! isset( $field_keys[ $field['name'] ] ) ) {
			$field_keys[ $field['name'] ] = $field['key'];
		}
	}
}
$missing_fields = array_diff( array( 'start_date', 'start_time', 'end_date', 'end_time', 'place', 'featured' ), array_keys( $field_keys ) );
if ( $missing_fields ) {
	WP_CLI::error( 'Faltan campos ACF de evento en este sitio: ' . implode( ', ', $missing_fields ) );
}

$languages = function_exists( 'wpm_get_languages' ) ? array_map( 'strval', array_keys( (array) wpm_get_languages() ) ) : array();
WP_CLI::log( 'Idiomas: ' . ( $languages ? implode( ', ', $languages ) : 'sin WP Multilang (se guarda solo el español)' ) );
WP_CLI::log( '' );

$errors   = array();
$warnings = array();

/**
 * Turn a plain string or { lang: text } into the value WordPress stores.
 */
$to_text = function ( $value, string $where ) use ( $languages, &$errors ) {
	if ( null === $value ) {
		return '';
	}
	if ( is_string( $value ) ) {
		return trim( $value );
	}
	if ( ! is_array( $value ) ) {
		$errors[] = "$where: debe ser texto o { \"es\": …, \"en\": … }";
		return '';
	}
	$parts = array();
	foreach ( $value as $lang => $text ) {
		$text = trim( (string) $text );
		if ( '' !== $text ) {
			$parts[ (string) $lang ] = $text;
		}
	}
	if ( ! $parts ) {
		return '';
	}
	if ( ! $languages ) {
		return isset( $parts['es'] ) ? $parts['es'] : reset( $parts );
	}
	$unknown = array_diff( array_keys( $parts ), $languages );
	if ( $unknown ) {
		$errors[] = "$where: idioma desconocido en este sitio: " . implode( ', ', $unknown );
		return '';
	}
	if ( 1 === count( $parts ) ) {
		// No markers: WP Multilang shows the same text in every language.
		return reset( $parts );
	}
	$out = '';
	foreach ( $languages as $lang ) {
		if ( isset( $parts[ $lang ] ) ) {
			$out .= '[:' . $lang . ']' . $parts[ $lang ];
		}
	}
	return $out . '[:]';
};

$to_date = function ( $value, string $where ) use ( &$errors ) {
	$value = trim( (string) $value );
	if ( '' === $value ) {
		return '';
	}
	$date = DateTime::createFromFormat( '!Y-m-d', $value );
	if ( ! $date || $date->format( 'Y-m-d' ) !== $value ) {
		$errors[] = "$where: \"$value\" no es una fecha AAAA-MM-DD válida";
		return '';
	}
	return $date->format( 'Ymd' );
};

$to_time = function ( $value, string $where ) use ( &$errors ) {
	$value = trim( (string) $value );
	if ( '' === $value ) {
		return '';
	}
	if ( ! preg_match( '/^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/', $value, $m ) ) {
		$errors[] = "$where: \"$value\" no es una hora HH:MM de 24 h";
		return '';
	}
	return $m[1] . ':' . $m[2] . ':' . ( isset( $m[3] ) ? substr( $m[3], 1 ) : '00' );
};

// 1. Validate everything before writing anything.
$rows  = array();
$seen  = array();
$today = current_time( 'Ymd' );

foreach ( $data['events'] as $i => $event ) {
	$n    = $i + 1;
	$slug = isset( $event['slug'] ) ? (string) $event['slug'] : '';
	$at   = "evento $n ($slug)";

	if ( '' === $slug || sanitize_title( $slug ) !== $slug ) {
		$errors[] = "$at: slug vacío o inválido (solo minúsculas, números y guiones)";
		continue;
	}
	if ( isset( $seen[ $slug ] ) ) {
		$errors[] = "$at: slug repetido en el archivo";
		continue;
	}
	$seen[ $slug ] = true;

	if ( $only && $only !== $slug ) {
		continue;
	}

	$title = $to_text( isset( $event['title'] ) ? $event['title'] : null, "$at título" );
	if ( '' === $title ) {
		$errors[] = "$at: falta el título";
	}

	$start = $to_date( isset( $event['start_date'] ) ? $event['start_date'] : '', "$at start_date" );
	$end   = $to_date( isset( $event['end_date'] ) ? $event['end_date'] : '', "$at end_date" );
	if ( '' === $start && empty( $event['start_date'] ) ) {
		$errors[] = "$at: falta start_date (sin ella nunca se marca como pasado)";
	}
	if ( $start && $end && $end < $start ) {
		$errors[] = "$at: end_date es anterior a start_date";
	}
	if ( $start && ( $end ? $end : $start ) < $today ) {
		$warnings[] = "$at: ya pasó; se publicará directo en \"eventos pasados\"";
	}

	$term_ids = array();
	foreach ( (array) ( isset( $event['categories'] ) ? $event['categories'] : array() ) as $category ) {
		$term = get_term_by( 'slug', (string) $category, 'event_tag' );
		if ( ! $term ) {
			$errors[] = "$at: la categoría \"$category\" no existe en event_tag";
			continue;
		}
		$term_ids[] = (int) $term->term_id;
	}

	$image_id = isset( $event['image_id'] ) ? (int) $event['image_id'] : 0;
	if ( $image_id && 'attachment' !== get_post_type( $image_id ) ) {
		$errors[] = "$at: image_id $image_id no es una imagen de la biblioteca de medios";
	}

	$status = isset( $event['status'] ) ? (string) $event['status'] : 'publish';
	if ( ! in_array( $status, array( 'publish', 'draft' ), true ) ) {
		$errors[] = "$at: status debe ser \"publish\" o \"draft\"";
	}

	$rows[] = array(
		'slug'       => $slug,
		'title'      => $title,
		'content'    => $to_text( isset( $event['content'] ) ? $event['content'] : null, "$at contenido" ),
		'start_date' => $start,
		'end_date'   => $end,
		'start_time' => $to_time( isset( $event['start_time'] ) ? $event['start_time'] : '', "$at start_time" ),
		'end_time'   => $to_time( isset( $event['end_time'] ) ? $event['end_time'] : '', "$at end_time" ),
		'place'      => $to_text( isset( $event['place'] ) ? $event['place'] : null, "$at lugar" ),
		'featured'   => empty( $event['featured'] ) ? '0' : '1',
		'term_ids'   => $term_ids,
		'image_id'   => $image_id,
		'status'     => $status,
	);
}

if ( $only && ! isset( $seen[ $only ] ) ) {
	$errors[] = "No hay ningún evento con slug \"$only\" en el archivo";
}

if ( $errors ) {
	foreach ( $errors as $error ) {
		WP_CLI::log( "ERROR  $error" );
	}
	WP_CLI::error( count( $errors ) . ' error(es): corrige el JSON. No se escribió nada.' );
}

// 2. Report, and write when asked.
$created = 0;
$skipped = 0;
$author  = (int) current( get_users( array( 'role' => 'administrator', 'number' => 1, 'fields' => 'ID' ) ) );

foreach ( $rows as $row ) {
	$slug   = $row['slug'];
	$exists = $wpdb->get_var( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = 'event' AND post_name = %s AND post_status <> 'trash'", $slug ) );
	if ( $exists ) {
		WP_CLI::log( "SALTA  $slug — ya existe (ID $exists)" );
		$skipped++;
		continue;
	}

	// A sheet often copies a row and forgets to change the slug, or changes
	// only the slug: flag an existing event with the same date and title.
	$same_day = $wpdb->get_results( $wpdb->prepare( "SELECT p.ID, p.post_title FROM {$wpdb->posts} p JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = 'start_date' WHERE p.post_type = 'event' AND p.post_status <> 'trash' AND m.meta_value = %s", $row['start_date'] ) );
	foreach ( $same_day as $other ) {
		if ( 0 === strcasecmp( wp_strip_all_tags( $other->post_title ), wp_strip_all_tags( $row['title'] ) ) ) {
			$warnings[] = "$slug: ya hay un evento con el mismo título y fecha (ID {$other->ID}) — ¿duplicado?";
		}
	}

	WP_CLI::log( sprintf(
		'%s %s | %s%s %s%s | %s | cat=%s | img=%s | %s | %s',
		$run ? 'CREA  ' : 'CREARÍA',
		$slug,
		$row['start_date'],
		$row['end_date'] ? '–' . $row['end_date'] : '',
		$row['start_time'] ? substr( $row['start_time'], 0, 5 ) : '—',
		$row['end_time'] ? '–' . substr( $row['end_time'], 0, 5 ) : '',
		$row['place'] ? $row['place'] : '(sin lugar)',
		$row['term_ids'] ? implode( ',', $row['term_ids'] ) : '—',
		$row['image_id'] ? $row['image_id'] : '—',
		$row['status'],
		$row['title']
	) );

	if ( ! $run ) {
		continue;
	}

	$id = wp_insert_post(
		array(
			'post_type'    => 'event',
			'post_status'  => $row['status'],
			'post_author'  => $author,
			'post_name'    => $slug,
			'post_title'   => $row['title'],
			'post_content' => $row['content'],
		),
		true
	);
	if ( is_wp_error( $id ) ) {
		WP_CLI::warning( "$slug: " . $id->get_error_message() );
		continue;
	}

	$wpdb->update(
		$wpdb->posts,
		array( 'post_title' => $row['title'], 'post_content' => $row['content'], 'post_name' => $slug ),
		array( 'ID' => $id )
	);

	$meta = array( 'featured' => $row['featured'] );
	foreach ( array( 'start_date', 'start_time', 'end_date', 'end_time', 'place' ) as $name ) {
		if ( '' !== $row[ $name ] ) {
			$meta[ $name ] = $row[ $name ];
		}
	}
	foreach ( $meta as $name => $value ) {
		// $wpdb directly: update_post_meta runs through WP Multilang's filters.
		$wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => $name, 'meta_value' => $value ) );
		$wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => '_' . $name, 'meta_value' => $field_keys[ $name ] ) );
	}
	if ( isset( $field_keys['gallery'] ) ) {
		$wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => '_gallery', 'meta_value' => $field_keys['gallery'] ) );
	}
	if ( $row['image_id'] ) {
		$wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => '_thumbnail_id', 'meta_value' => (string) $row['image_id'] ) );
	}
	if ( $row['term_ids'] ) {
		wp_set_object_terms( $id, $row['term_ids'], 'event_tag' );
	}
	clean_post_cache( $id );
	WP_CLI::log( "       → ID $id" );
	$created++;
}

foreach ( array_unique( $warnings ) as $warning ) {
	WP_CLI::warning( $warning );
}

WP_CLI::log( '' );
if ( $run ) {
	WP_CLI::success( "$created creado(s), $skipped ya existía(n)." );
} else {
	WP_CLI::success( count( $rows ) - $skipped . " se crearían, $skipped ya existe(n). Nada se escribió." );
}
