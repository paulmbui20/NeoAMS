CREATE TABLE `counties` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`slug` text NOT NULL UNIQUE,
	`image` text,
	`description` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `towns` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`county_id` integer NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL UNIQUE,
	`image` text,
	`description` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `fk_towns_county_id_counties_id_fk` FOREIGN KEY (`county_id`) REFERENCES `counties`(`id`) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX `towns_county_idx` ON `towns` (`county_id`);
--> statement-breakpoint
-- Counties and towns are global reference data shared across property
-- countries by design; each property keeps its own `country` value.
-- Legacy properties with blank, NULL or whitespace-only county/town are mapped
-- to 'Unspecified' so no existing property row is lost during the cutover.
CREATE TEMP TABLE `__legacy_property_locations` AS
SELECT
	`id`,
	coalesce(nullif(trim(replace(replace(replace(replace(replace(replace(coalesce(`county`, ''), char(9), ' '), char(10), ' '), char(13), ' '), char(11), ' '), char(12), ' '), char(160), ' ')), ''), 'Unspecified') AS `county_name`,
	coalesce(nullif(trim(replace(replace(replace(replace(replace(replace(coalesce(`town`, ''), char(9), ' '), char(10), ' '), char(13), ' '), char(11), ' '), char(12), ' '), char(160), ' ')), ''), 'Unspecified') AS `town_name`
FROM `properties`;
--> statement-breakpoint
CREATE TEMP TABLE `__legacy_county_groups` AS
SELECT
	lower(`county_name`) AS `canonical_key`,
	min(`county_name`) AS `display_name`,
	CASE
		WHEN trim(replace(lower(min(`county_name`)), ' ', '-'), '-') = '' THEN 'county'
		ELSE trim(replace(lower(min(`county_name`)), ' ', '-'), '-')
	END AS `base_slug`
FROM `__legacy_property_locations`
GROUP BY `canonical_key`;
--> statement-breakpoint
CREATE TEMP TABLE `__legacy_county_ranked` AS
SELECT
	`canonical_key`,
	`display_name`,
	`base_slug`,
	row_number() OVER (PARTITION BY `base_slug` ORDER BY `canonical_key`) AS `rn`
FROM `__legacy_county_groups`;
--> statement-breakpoint
-- Reserve all base slugs (rn = 1) and advance suffix k strictly per base_slug
-- so suffixed slugs never collide with any base slug or each other.
INSERT INTO `counties` (`name`, `slug`)
WITH RECURSIVE `alloc` (`canonical_key`, `display_name`, `base_slug`, `rn`, `k`, `slug`) AS (
	SELECT
		`canonical_key`,
		`display_name`,
		`base_slug`,
		`rn`,
		1 AS `k`,
		`base_slug` AS `slug`
	FROM `__legacy_county_ranked`
	WHERE `rn` = 1
	UNION ALL
	SELECT
		`r`.`canonical_key`,
		`r`.`display_name`,
		`r`.`base_slug`,
		`r`.`rn`,
		(
			WITH RECURSIVE `next_k` (`n`) AS (
				SELECT `a`.`k` + 1
				UNION ALL
				SELECT `n` + 1 FROM `next_k`
				WHERE EXISTS (
					SELECT 1 FROM `__legacy_county_ranked` AS `b`
					WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
				)
			)
			SELECT `n` FROM `next_k`
			WHERE NOT EXISTS (
				SELECT 1 FROM `__legacy_county_ranked` AS `b`
				WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
			)
			LIMIT 1
		) AS `k`,
		`r`.`base_slug` || '-' || (
			WITH RECURSIVE `next_k` (`n`) AS (
				SELECT `a`.`k` + 1
				UNION ALL
				SELECT `n` + 1 FROM `next_k`
				WHERE EXISTS (
					SELECT 1 FROM `__legacy_county_ranked` AS `b`
					WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
				)
			)
			SELECT `n` FROM `next_k`
			WHERE NOT EXISTS (
				SELECT 1 FROM `__legacy_county_ranked` AS `b`
				WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
			)
			LIMIT 1
		) AS `slug`
	FROM `alloc` AS `a`
	INNER JOIN `__legacy_county_ranked` AS `r`
		ON `r`.`base_slug` = `a`.`base_slug` AND `r`.`rn` = `a`.`rn` + 1
)
SELECT `display_name`, `slug` FROM `alloc`;
--> statement-breakpoint
CREATE TEMP TABLE `__legacy_town_groups` AS
SELECT
	`c`.`id` AS `county_id`,
	lower(`l`.`town_name`) AS `canonical_town_key`,
	min(`l`.`town_name`) AS `display_name`,
	CASE
		WHEN trim(replace(lower(min(`l`.`town_name`)), ' ', '-'), '-') = '' THEN 'town'
		ELSE trim(replace(lower(min(`l`.`town_name`)), ' ', '-'), '-')
	END AS `base_slug`
FROM `__legacy_property_locations` AS `l`
INNER JOIN `__legacy_county_groups` AS `cg`
	ON `cg`.`canonical_key` = lower(`l`.`county_name`)
INNER JOIN `counties` AS `c`
	ON lower(`c`.`name`) = `cg`.`canonical_key`
GROUP BY `c`.`id`, `canonical_town_key`;
--> statement-breakpoint
CREATE TEMP TABLE `__legacy_town_ranked` AS
SELECT
	`county_id`,
	`canonical_town_key`,
	`display_name`,
	`base_slug`,
	row_number() OVER (PARTITION BY `base_slug` ORDER BY `county_id`, `canonical_town_key`) AS `rn`
FROM `__legacy_town_groups`;
--> statement-breakpoint
INSERT INTO `towns` (`county_id`, `name`, `slug`)
WITH RECURSIVE `alloc` (`county_id`, `canonical_town_key`, `display_name`, `base_slug`, `rn`, `k`, `slug`) AS (
	SELECT
		`county_id`,
		`canonical_town_key`,
		`display_name`,
		`base_slug`,
		`rn`,
		1 AS `k`,
		`base_slug` AS `slug`
	FROM `__legacy_town_ranked`
	WHERE `rn` = 1
	UNION ALL
	SELECT
		`r`.`county_id`,
		`r`.`canonical_town_key`,
		`r`.`display_name`,
		`r`.`base_slug`,
		`r`.`rn`,
		(
			WITH RECURSIVE `next_k` (`n`) AS (
				SELECT `a`.`k` + 1
				UNION ALL
				SELECT `n` + 1 FROM `next_k`
				WHERE EXISTS (
					SELECT 1 FROM `__legacy_town_ranked` AS `b`
					WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
				)
			)
			SELECT `n` FROM `next_k`
			WHERE NOT EXISTS (
				SELECT 1 FROM `__legacy_town_ranked` AS `b`
				WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
			)
			LIMIT 1
		) AS `k`,
		`r`.`base_slug` || '-' || (
			WITH RECURSIVE `next_k` (`n`) AS (
				SELECT `a`.`k` + 1
				UNION ALL
				SELECT `n` + 1 FROM `next_k`
				WHERE EXISTS (
					SELECT 1 FROM `__legacy_town_ranked` AS `b`
					WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
				)
			)
			SELECT `n` FROM `next_k`
			WHERE NOT EXISTS (
				SELECT 1 FROM `__legacy_town_ranked` AS `b`
				WHERE `b`.`base_slug` = `r`.`base_slug` || '-' || `n`
			)
			LIMIT 1
		) AS `slug`
	FROM `alloc` AS `a`
	INNER JOIN `__legacy_town_ranked` AS `r`
		ON `r`.`base_slug` = `a`.`base_slug` AND `r`.`rn` = `a`.`rn` + 1
)
SELECT `county_id`, `display_name`, `slug` FROM `alloc`;
--> statement-breakpoint
CREATE TABLE `__new_properties` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`slug` text NOT NULL UNIQUE,
	`description` text,
	`country` text DEFAULT 'kenya' NOT NULL,
	`county_id` integer NOT NULL,
	`town_id` integer NOT NULL,
	`address` text,
	`phone` text,
	`email` text,
	`latitude` real,
	`longitude` real,
	`is_active` integer DEFAULT true NOT NULL,
	`check_in_time` text NOT NULL,
	`check_out_time` text NOT NULL,
	`deposit_percent` integer DEFAULT 30 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `properties_deposit_chk` CHECK("deposit_percent" BETWEEN 0 AND 100),
	CONSTRAINT `fk_properties_county_id_counties_id_fk` FOREIGN KEY (`county_id`) REFERENCES `counties`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_properties_town_id_towns_id_fk` FOREIGN KEY (`town_id`) REFERENCES `towns`(`id`) ON DELETE RESTRICT
);
--> statement-breakpoint
INSERT INTO `__new_properties` (
	`id`, `name`, `slug`, `description`, `country`, `county_id`, `town_id`,
	`address`, `phone`, `email`, `latitude`, `longitude`, `is_active`,
	`check_in_time`, `check_out_time`, `deposit_percent`, `created_at`, `updated_at`
)
SELECT
	`p`.`id`,
	`p`.`name`,
	`p`.`slug`,
	`p`.`description`,
	`p`.`country`,
	`c`.`id`,
	`t`.`id`,
	`p`.`address`,
	`p`.`phone`,
	`p`.`email`,
	`p`.`latitude`,
	`p`.`longitude`,
	`p`.`is_active`,
	`p`.`check_in_time`,
	`p`.`check_out_time`,
	`p`.`deposit_percent`,
	`p`.`created_at`,
	`p`.`updated_at`
FROM `properties` AS `p`
INNER JOIN `__legacy_property_locations` AS `l` ON `l`.`id` = `p`.`id`
INNER JOIN `counties` AS `c`
	ON lower(`c`.`name`) = lower(`l`.`county_name`)
INNER JOIN `towns` AS `t`
	ON `t`.`county_id` = `c`.`id`
	AND lower(`t`.`name`) = lower(`l`.`town_name`);
--> statement-breakpoint
-- Verify every legacy property row survived the backfill before dropping `properties`.
CREATE TEMP TABLE `__migration_guard` (`ok` integer NOT NULL CHECK (`ok` = 1));
--> statement-breakpoint
INSERT INTO `__migration_guard` (`ok`)
SELECT CASE
	WHEN (SELECT count(*) FROM `properties`) = (SELECT count(*) FROM `__new_properties`)
		AND NOT EXISTS (
			SELECT 1 FROM `properties` AS `p`
			WHERE NOT EXISTS (SELECT 1 FROM `__new_properties` AS `n` WHERE `n`.`id` = `p`.`id`)
		)
	THEN 1
	ELSE 0
END;
--> statement-breakpoint
DROP TABLE `__migration_guard`;
--> statement-breakpoint
DROP TABLE `__legacy_town_ranked`;
--> statement-breakpoint
DROP TABLE `__legacy_town_groups`;
--> statement-breakpoint
DROP TABLE `__legacy_county_ranked`;
--> statement-breakpoint
DROP TABLE `__legacy_county_groups`;
--> statement-breakpoint
DROP TABLE `__legacy_property_locations`;
--> statement-breakpoint
-- Preserve the AUTOINCREMENT high-water mark so previously assigned property
-- ids are never reused after the rebuild.
CREATE TEMP TABLE `__legacy_properties_seq` AS
SELECT coalesce(max(`seq`), 0) AS `seq`
FROM `sqlite_sequence`
WHERE `name` = 'properties';
--> statement-breakpoint
DROP TABLE `properties`;
--> statement-breakpoint
ALTER TABLE `__new_properties` RENAME TO `properties`;
--> statement-breakpoint
UPDATE `sqlite_sequence`
SET `seq` = max(`seq`, (SELECT `seq` FROM `__legacy_properties_seq`))
WHERE `name` = 'properties';
INSERT INTO `sqlite_sequence` (`name`, `seq`)
SELECT 'properties', (SELECT `seq` FROM `__legacy_properties_seq`)
WHERE (SELECT `seq` FROM `__legacy_properties_seq`) > 0
	AND NOT EXISTS (SELECT 1 FROM `sqlite_sequence` WHERE `name` = 'properties');
--> statement-breakpoint
CREATE INDEX `properties_county_idx` ON `properties` (`county_id`);
--> statement-breakpoint
CREATE INDEX `properties_town_idx` ON `properties` (`town_id`);
--> statement-breakpoint
DROP TABLE `__legacy_properties_seq`;
