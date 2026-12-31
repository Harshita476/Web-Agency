-- Run once in Supabase: SQL Editor > New query > paste > Run
create table cafe_bookings(id bigint generated always as identity primary key, token text, day text, slot text, table_no int, guests int, name text, phone text, note text, status text);
create unique index cafe_one_per_table on cafe_bookings(day, slot, table_no) where status <> 'Cancelled';
create table cafe_orders(id bigint generated always as identity primary key, token text, name text, phone text, mode text, table_no int, pay text, items text, total int, status text);
create table cafe_seats(id bigint generated always as identity primary key, token text, event_key text, seat_no int, unique(event_key, seat_no));
create table cafe_soldout(id bigint generated always as identity primary key, dish text unique);
-- Only your server (with the secret key) can read or write these
alter table cafe_bookings enable row level security;
alter table cafe_orders enable row level security;
alter table cafe_seats enable row level security;
alter table cafe_soldout enable row level security;
grant all on cafe_bookings, cafe_orders, cafe_seats, cafe_soldout to service_role;

-- Studio contact form enquiries
create table if not exists enquiries(id bigint generated always as identity primary key, name text, email text, service text, message text, created timestamptz not null default now());
alter table enquiries enable row level security;
grant all on enquiries to service_role;
