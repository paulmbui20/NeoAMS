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
INSERT INTO `counties` (`name`, `slug`)
SELECT
	`county_name`,
	CASE
		WHEN `rn` = 1 THEN `base_slug`
		ELSE `base_slug` || '-' || `rn`
	END
FROM (
	SELECT
		`county_name`,
		`base_slug`,
		row_number() OVER (PARTITION BY `base_slug` ORDER BY `county_name`) AS `rn`
	FROM (
		SELECT DISTINCT
			trim(`county`) AS `county_name`,
			CASE
				WHEN trim(replace(lower(trim(`county`)), ' ', '-'), '-') = '' THEN 'county'
				ELSE trim(replace(lower(trim(`county`)), ' ', '-'), '-')
			END AS `base_slug`
		FROM `properties`
		WHERE trim(coalesce(`county`, '')) != ''
	)
);
--> statement-breakpoint
INSERT INTO `towns` (`county_id`, `name`, `slug`)
SELECT
	`county_id`,
	`town_name`,
	CASE
		WHEN `rn` = 1 THEN `base_slug`
		ELSE `base_slug` || '-' || `rn`
	END
FROM (
	SELECT
		`county_id`,
		`town_name`,
		`base_slug`,
		row_number() OVER (PARTITION BY `base_slug` ORDER BY `county_id`, `town_name`) AS `rn`
	FROM (
		SELECT DISTINCT
			`c`.`id` AS `county_id`,
			trim(`p`.`town`) AS `town_name`,
			CASE
				WHEN trim(replace(lower(trim(`p`.`town`)), ' ', '-'), '-') = '' THEN 'town'
				ELSE trim(replace(lower(trim(`p`.`town`)), ' ', '-'), '-')
			END AS `base_slug`
		FROM `properties` AS `p`
		INNER JOIN `counties` AS `c` ON lower(`c`.`name`) = lower(trim(`p`.`county`))
		WHERE trim(coalesce(`p`.`town`, '')) != ''
	)
);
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
INNER JOIN `counties` AS `c` ON lower(`c`.`name`) = lower(trim(`p`.`county`))
INNER JOIN `towns` AS `t` ON `t`.`county_id` = `c`.`id` AND lower(`t`.`name`) = lower(trim(`p`.`town`));
--> statement-breakpoint
DROP TABLE `properties`;
--> statement-breakpoint
ALTER TABLE `__new_properties` RENAME TO `properties`;
--> statement-breakpoint
CREATE INDEX `properties_county_idx` ON `properties` (`county_id`);
--> statement-breakpoint
CREATE INDEX `properties_town_idx` ON `properties` (`town_id`);
