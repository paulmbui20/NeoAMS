-- Upgrade guidance:
-- Before applying this migration, finish pending image attachments for all
-- property and room-type image records. Re-upload files left pending afterward.
-- Ownership is recovered only from attached property/room-type records; filenames
-- alone are never sufficient to assign an upload to a property.
CREATE TABLE `property_uploads` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`property_id` integer NOT NULL,
	`filename` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `fk_property_uploads_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `property_uploads_property_filename_uq` ON `property_uploads` (`property_id`,`filename`);--> statement-breakpoint
CREATE INDEX `property_uploads_filename_idx` ON `property_uploads` (`filename`);
--> statement-breakpoint
INSERT OR IGNORE INTO `property_uploads` (`property_id`, `filename`)
SELECT `property_images`.`property_id`, substr(`property_images`.`image_url`, 10)
FROM `property_images`
WHERE `property_images`.`image_url` LIKE '/uploads/%'
	AND instr(substr(`property_images`.`image_url`, 10), '/') = 0
UNION
SELECT `room_types`.`property_id`, substr(`room_type_images`.`image_url`, 10)
FROM `room_type_images`
INNER JOIN `room_types`
	ON `room_types`.`id` = `room_type_images`.`room_type_id`
WHERE `room_type_images`.`image_url` LIKE '/uploads/%'
	AND instr(substr(`room_type_images`.`image_url`, 10), '/') = 0;