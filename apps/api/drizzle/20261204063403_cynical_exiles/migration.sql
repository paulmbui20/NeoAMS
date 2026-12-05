PRAGMA foreign_keys=OFF;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `property_id` integer REFERENCES properties(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `guests` ADD `property_id` integer REFERENCES properties(id) ON DELETE CASCADE;--> statement-breakpoint
PRAGMA defer_foreign_keys=ON;--> statement-breakpoint
DROP INDEX IF EXISTS `guests_user_uq`;--> statement-breakpoint
DROP INDEX IF EXISTS `guests_id_uq`;--> statement-breakpoint
UPDATE audit_logs
SET property_id = (
	SELECT rooms.property_id
	FROM bookings
	INNER JOIN rooms ON rooms.id = bookings.room_id
	WHERE bookings.id = CAST(audit_logs.entity_id AS INTEGER)
		AND CAST(bookings.id AS TEXT) = audit_logs.entity_id
)
WHERE audit_logs.property_id IS NULL AND audit_logs.entity = 'booking';--> statement-breakpoint
UPDATE audit_logs
SET property_id = (
	SELECT rooms.property_id
	FROM payments
	INNER JOIN bookings ON bookings.id = payments.booking_id
	INNER JOIN rooms ON rooms.id = bookings.room_id
	WHERE payments.id = CAST(audit_logs.entity_id AS INTEGER)
		AND CAST(payments.id AS TEXT) = audit_logs.entity_id
)
WHERE audit_logs.property_id IS NULL AND audit_logs.entity = 'payment';--> statement-breakpoint
UPDATE audit_logs
SET property_id = CAST(audit_logs.entity_id AS INTEGER)
WHERE audit_logs.property_id IS NULL
	AND audit_logs.entity = 'property'
	AND EXISTS (
		SELECT 1 FROM properties
		WHERE properties.id = CAST(audit_logs.entity_id AS INTEGER)
	);--> statement-breakpoint
UPDATE audit_logs
SET property_id = (
	SELECT payment_options.property_id
	FROM payment_options
	WHERE payment_options.id = CAST(audit_logs.entity_id AS INTEGER)
		AND CAST(payment_options.id AS TEXT) = audit_logs.entity_id
)
WHERE audit_logs.property_id IS NULL
	AND audit_logs.entity = 'payment_option';--> statement-breakpoint
CREATE TEMP TABLE `guest_property_usage` AS
SELECT bookings.guest_id AS guest_id, rooms.property_id AS property_id
FROM bookings
INNER JOIN rooms ON rooms.id = bookings.room_id
UNION
SELECT additional_guests.guest_id AS guest_id, rooms.property_id AS property_id
FROM additional_guests
INNER JOIN bookings ON bookings.id = additional_guests.booking_id
INNER JOIN rooms ON rooms.id = bookings.room_id;--> statement-breakpoint
INSERT INTO guest_property_usage (guest_id, property_id)
SELECT guests.id AS guest_id,
	(SELECT id FROM properties ORDER BY id LIMIT 1) AS property_id
FROM guests
WHERE NOT EXISTS (
	SELECT 1 FROM guest_property_usage
	WHERE guest_property_usage.guest_id = guests.id
)
AND (SELECT count(*) FROM properties) = 1;--> statement-breakpoint
CREATE TEMP TABLE `guest_personal_map` (
	`old_guest_id` integer NOT NULL PRIMARY KEY,
	`personal_guest_id` integer NOT NULL
);--> statement-breakpoint
INSERT INTO guest_personal_map(old_guest_id, personal_guest_id)
SELECT guests.id,
	(SELECT coalesce(max(id), 0) FROM guests) + row_number() OVER (ORDER BY guests.id)
FROM guests
WHERE guests.user_id IS NOT NULL
	AND EXISTS (
		SELECT 1 FROM guest_property_usage
		WHERE guest_property_usage.guest_id = guests.id
	);--> statement-breakpoint
INSERT INTO guests(
	id, property_id, user_id, first_name, middle_name, last_name, email, phone,
	country, nationality, id_type, id_number, date_of_birth, gender, address,
	notes, created_at, updated_at
)
SELECT personal.personal_guest_id, NULL, guests.user_id,
	guests.first_name, guests.middle_name, guests.last_name, guests.email, guests.phone,
	guests.country, guests.nationality, NULL, NULL, guests.date_of_birth,
	guests.gender, guests.address, NULL, guests.created_at, guests.updated_at
FROM guest_personal_map AS personal
INNER JOIN guests ON guests.id = personal.old_guest_id;--> statement-breakpoint
CREATE TEMP TABLE `guest_property_map` (
	`old_guest_id` integer NOT NULL,
	`property_id` integer NOT NULL,
	`new_guest_id` integer NOT NULL,
	PRIMARY KEY (`old_guest_id`, `property_id`)
);--> statement-breakpoint
INSERT INTO guest_property_map(old_guest_id, property_id, new_guest_id)
SELECT guest_id, min(property_id), guest_id
FROM guest_property_usage
GROUP BY guest_id;--> statement-breakpoint
CREATE TEMP TABLE `guest_clone_plan` AS
SELECT usage.guest_id AS old_guest_id,
	usage.property_id AS property_id,
	(SELECT coalesce(max(id), 0) FROM guests)
		+ row_number() OVER (ORDER BY usage.guest_id, usage.property_id) AS new_guest_id
FROM guest_property_usage AS usage
INNER JOIN guest_property_map AS original
	ON original.old_guest_id = usage.guest_id
WHERE usage.property_id <> original.property_id;--> statement-breakpoint
INSERT INTO guest_property_map(old_guest_id, property_id, new_guest_id)
SELECT old_guest_id, property_id, new_guest_id
FROM guest_clone_plan;--> statement-breakpoint
UPDATE guests
SET property_id = (
	SELECT guest_property_map.property_id
	FROM guest_property_map
	WHERE guest_property_map.old_guest_id = guests.id
	ORDER BY guest_property_map.property_id
	LIMIT 1
),
user_id = NULL
WHERE EXISTS (
	SELECT 1 FROM guest_property_map
	WHERE guest_property_map.old_guest_id = guests.id
);--> statement-breakpoint
INSERT INTO guests(
	id, property_id, user_id, first_name, middle_name, last_name, email, phone,
	country, nationality, id_type, id_number, date_of_birth, gender, address,
	notes, created_at, updated_at
)
SELECT guest_clone_plan.new_guest_id, guest_clone_plan.property_id,
	NULL, guests.first_name, guests.middle_name, guests.last_name,
	guests.email, guests.phone, guests.country, guests.nationality, guests.id_type,
	guests.id_number, guests.date_of_birth, guests.gender, guests.address,
	guests.notes, guests.created_at, guests.updated_at
FROM guest_clone_plan
INNER JOIN guests ON guests.id = guest_clone_plan.old_guest_id;--> statement-breakpoint
UPDATE bookings
SET guest_id = (
	SELECT guest_property_map.new_guest_id
	FROM guest_property_map
	INNER JOIN rooms ON rooms.property_id = guest_property_map.property_id
	WHERE guest_property_map.old_guest_id = bookings.guest_id
		AND rooms.id = bookings.room_id
)
WHERE EXISTS (
	SELECT 1
	FROM guest_property_map
	INNER JOIN rooms ON rooms.property_id = guest_property_map.property_id
	WHERE guest_property_map.old_guest_id = bookings.guest_id
		AND rooms.id = bookings.room_id
);--> statement-breakpoint
UPDATE additional_guests
SET guest_id = (
	SELECT guest_property_map.new_guest_id
	FROM guest_property_map
	INNER JOIN bookings ON bookings.id = additional_guests.booking_id
	INNER JOIN rooms ON rooms.id = bookings.room_id
	WHERE guest_property_map.old_guest_id = additional_guests.guest_id
		AND rooms.property_id = guest_property_map.property_id
)
WHERE EXISTS (
	SELECT 1
	FROM guest_property_map
	INNER JOIN bookings ON bookings.id = additional_guests.booking_id
	INNER JOIN rooms ON rooms.id = bookings.room_id
	WHERE guest_property_map.old_guest_id = additional_guests.guest_id
		AND rooms.property_id = guest_property_map.property_id
);--> statement-breakpoint
DROP TABLE guest_clone_plan;--> statement-breakpoint
DROP TABLE guest_property_map;--> statement-breakpoint
DROP TABLE guest_personal_map;--> statement-breakpoint
DROP TABLE guest_property_usage;--> statement-breakpoint
CREATE TEMP TABLE `tenant_migration_preservation_guard` (
	`reason` text NOT NULL CHECK (`reason` = '')
);--> statement-breakpoint
INSERT INTO tenant_migration_preservation_guard(reason)
SELECT 'catalog rows require at least one property'
WHERE (SELECT count(*) FROM properties) = 0
	AND ((SELECT count(*) FROM amenities) > 0
		OR (SELECT count(*) FROM expense_categories) > 0);--> statement-breakpoint
DROP TABLE tenant_migration_preservation_guard;--> statement-breakpoint
CREATE TEMP TABLE `amenity_property_usage` AS
SELECT property_amenities.amenity_id AS amenity_id,
	property_amenities.property_id AS property_id
FROM property_amenities
UNION
SELECT room_type_amenities.amenity_id AS amenity_id,
	room_types.property_id AS property_id
FROM room_type_amenities
INNER JOIN room_types ON room_types.id = room_type_amenities.room_type_id;--> statement-breakpoint
INSERT INTO amenity_property_usage(amenity_id, property_id)
SELECT amenities.id, (SELECT id FROM properties ORDER BY id LIMIT 1)
FROM amenities
WHERE NOT EXISTS (
	SELECT 1 FROM amenity_property_usage
	WHERE amenity_property_usage.amenity_id = amenities.id
)
AND EXISTS (SELECT 1 FROM properties);--> statement-breakpoint
CREATE TEMP TABLE `amenity_property_map` (
	`old_amenity_id` integer NOT NULL,
	`property_id` integer NOT NULL,
	`new_amenity_id` integer NOT NULL,
	PRIMARY KEY (`old_amenity_id`, `property_id`)
);--> statement-breakpoint
INSERT INTO amenity_property_map(old_amenity_id, property_id, new_amenity_id)
SELECT amenity_id, min(property_id), amenity_id
FROM amenity_property_usage
GROUP BY amenity_id;--> statement-breakpoint
CREATE TEMP TABLE `amenity_clone_plan` AS
SELECT usage.amenity_id AS old_amenity_id,
	usage.property_id AS property_id,
	(SELECT coalesce(max(id), 0) FROM amenities)
		+ row_number() OVER (ORDER BY usage.amenity_id, usage.property_id) AS new_amenity_id
FROM amenity_property_usage AS usage
INNER JOIN amenity_property_map AS original
	ON original.old_amenity_id = usage.amenity_id
WHERE usage.property_id <> original.property_id;--> statement-breakpoint
INSERT INTO amenity_property_map(old_amenity_id, property_id, new_amenity_id)
SELECT old_amenity_id, property_id, new_amenity_id
FROM amenity_clone_plan;--> statement-breakpoint
UPDATE property_amenities
SET amenity_id = (
	SELECT amenity_property_map.new_amenity_id
	FROM amenity_property_map
	WHERE amenity_property_map.old_amenity_id = property_amenities.amenity_id
		AND amenity_property_map.property_id = property_amenities.property_id
)
WHERE EXISTS (
	SELECT 1 FROM amenity_property_map
	WHERE amenity_property_map.old_amenity_id = property_amenities.amenity_id
		AND amenity_property_map.property_id = property_amenities.property_id
);--> statement-breakpoint
UPDATE room_type_amenities
SET amenity_id = (
	SELECT amenity_property_map.new_amenity_id
	FROM amenity_property_map
	INNER JOIN room_types ON room_types.property_id = amenity_property_map.property_id
	WHERE amenity_property_map.old_amenity_id = room_type_amenities.amenity_id
		AND room_types.id = room_type_amenities.room_type_id
)
WHERE EXISTS (
	SELECT 1
	FROM amenity_property_map
	INNER JOIN room_types ON room_types.property_id = amenity_property_map.property_id
	WHERE amenity_property_map.old_amenity_id = room_type_amenities.amenity_id
		AND room_types.id = room_type_amenities.room_type_id
);--> statement-breakpoint
CREATE TABLE `__new_amenities` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`property_id` integer NOT NULL,
	`name` text NOT NULL,
	`icon` text,
	CONSTRAINT `fk_amenities_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE CASCADE
);--> statement-breakpoint
INSERT INTO `__new_amenities`(`id`, `property_id`, `name`, `icon`)
SELECT amenity_property_map.new_amenity_id, amenity_property_map.property_id,
	amenities.name, amenities.icon
FROM amenity_property_map
INNER JOIN amenities ON amenities.id = amenity_property_map.old_amenity_id;--> statement-breakpoint
DROP TABLE `amenities`;--> statement-breakpoint
ALTER TABLE `__new_amenities` RENAME TO `amenities`;--> statement-breakpoint
DROP TABLE amenity_clone_plan;--> statement-breakpoint
DROP TABLE amenity_property_map;--> statement-breakpoint
DROP TABLE amenity_property_usage;--> statement-breakpoint
CREATE TEMP TABLE `expense_category_usage` AS
SELECT expenses.category_id AS category_id, expenses.property_id AS property_id
FROM expenses
UNION
SELECT expense_categories.id AS category_id,
	(SELECT id FROM properties ORDER BY id LIMIT 1) AS property_id
FROM expense_categories
WHERE NOT EXISTS (
	SELECT 1 FROM expenses
	WHERE expenses.category_id = expense_categories.id
)
AND EXISTS (SELECT 1 FROM properties);--> statement-breakpoint
CREATE TEMP TABLE `expense_category_map` (
	`old_category_id` integer NOT NULL,
	`property_id` integer NOT NULL,
	`new_category_id` integer NOT NULL,
	PRIMARY KEY (`old_category_id`, `property_id`)
);--> statement-breakpoint
INSERT INTO expense_category_map(old_category_id, property_id, new_category_id)
SELECT category_id, min(property_id), category_id
FROM expense_category_usage
GROUP BY category_id;--> statement-breakpoint
CREATE TEMP TABLE `expense_category_clone_plan` AS
SELECT usage.category_id AS old_category_id,
	usage.property_id AS property_id,
	(SELECT coalesce(max(id), 0) FROM expense_categories)
		+ row_number() OVER (ORDER BY usage.category_id, usage.property_id) AS new_category_id
FROM expense_category_usage AS usage
INNER JOIN expense_category_map AS original
	ON original.old_category_id = usage.category_id
WHERE usage.property_id <> original.property_id;--> statement-breakpoint
INSERT INTO expense_category_map(old_category_id, property_id, new_category_id)
SELECT old_category_id, property_id, new_category_id
FROM expense_category_clone_plan;--> statement-breakpoint
UPDATE expenses
SET category_id = (
	SELECT expense_category_map.new_category_id
	FROM expense_category_map
	WHERE expense_category_map.old_category_id = expenses.category_id
		AND expense_category_map.property_id = expenses.property_id
)
WHERE EXISTS (
	SELECT 1 FROM expense_category_map
	WHERE expense_category_map.old_category_id = expenses.category_id
		AND expense_category_map.property_id = expenses.property_id
);--> statement-breakpoint
CREATE TABLE `__new_expense_categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`property_id` integer NOT NULL,
	`name` text NOT NULL,
	`description` text,
	CONSTRAINT `fk_expense_categories_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE CASCADE
);--> statement-breakpoint
INSERT INTO `__new_expense_categories`(`id`, `property_id`, `name`, `description`)
SELECT expense_category_map.new_category_id, expense_category_map.property_id,
	expense_categories.name, expense_categories.description
FROM expense_category_map
INNER JOIN expense_categories ON expense_categories.id = expense_category_map.old_category_id;--> statement-breakpoint
DROP TABLE `expense_categories`;--> statement-breakpoint
ALTER TABLE `__new_expense_categories` RENAME TO `expense_categories`;--> statement-breakpoint
DROP TABLE expense_category_clone_plan;--> statement-breakpoint
DROP TABLE expense_category_map;--> statement-breakpoint
DROP TABLE expense_category_usage;--> statement-breakpoint
CREATE UNIQUE INDEX `amenities_property_name_uq` ON `amenities` (`property_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `expense_categories_property_name_uq` ON `expense_categories` (`property_id`,`name`);--> statement-breakpoint
CREATE INDEX `audit_logs_property_idx` ON `audit_logs` (`property_id`);--> statement-breakpoint
CREATE INDEX `guests_property_idx` ON `guests` (`property_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `guests_property_user_uq` ON `guests` (`property_id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `guests_self_user_uq` ON `guests` (`user_id`) WHERE "guests"."property_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `guests_property_id_uq` ON `guests` (`property_id`,`id_type`,`id_number`);--> statement-breakpoint
PRAGMA foreign_keys=ON;
