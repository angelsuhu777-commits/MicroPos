# PostgreSQL migrations

This directory contains twelve additive, versioned PostgreSQL schema migrations:

- `0001_create_supplier_payments.sql`
- `0002_create_customer_payments.sql`
- `0003_add_business_mode.sql`
- `0004_restaurant_tables_orders_kots.sql`
- `0005_restaurant_payment_idempotency.sql`
- `0006_restaurant_kitchen_display.sql`
- `0007_restaurant_menu_variants_addons.sql`
- `0008_restaurant_takeaway_delivery_orders.sql`
- `0009_restaurant_table_move_merge.sql`
- `0010_restaurant_bill_options.sql`
- `0011_restaurant_reservations.sql`
- `0012_restaurant_inventory_recipes.sql`

The migration set extends an existing database baseline; it is not an initial-schema
migration. This README does not establish, inspect, or modify the state of any
database.

## File naming

Use a four-digit, zero-padded sequence followed by a lowercase description:

```text
0001_create_example_table.sql
0002_add_example_index.sql
```

The filename format is `NNNN_description.sql`, where `NNNN` is a four-digit
numeric version and the description contains lowercase letters, digits,
underscores, or hyphens. Files must use the `.sql` extension.

## Ordering and immutability

- Start at version `0001` and keep versions contiguous, with no duplicates or
  gaps.
- Add each schema change as a new migration file; never edit a migration after
  it has been applied to an environment.
- Migration discovery calculates a SHA-256 checksum from each file's exact
  UTF-8 contents.
- Keep this README as the only non-SQL file in this directory; unexpected
  entries and invalid SQL filenames are rejected by discovery.

## Execution safety

The migration CLI's `status` and `plan` commands inspect repository files only.
They do not connect to PostgreSQL or inspect migration history. An empty or
missing migration directory does not mean a database is fresh or uninitialized.
Migration execution remains disabled until a separate implementation phase
explicitly authorizes and validates it against the actual legacy database
baseline.
