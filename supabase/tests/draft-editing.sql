\set ON_ERROR_STOP on

begin;

set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

insert into public.canonical_listings (
    id, title, description, garment_type, size_system, size_label, condition, brand, price_usd_cents
) values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', repeat('🧥', 160), 'Draft description',
    'shirt', 'UK', 'XS', 'Good', 'Draft brand', 29
);

insert into public.canonical_listings (
    id, title, description, garment_type, size_system, size_label, condition, brand, price_usd_cents,
    package_size
) values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'Packaged draft', 'Draft description',
    'shirt', 'UK', 'S', 'Good', 'Draft brand', 29, 'xxs'
);

do $$
begin
    if not exists (
        select 1 from public.canonical_listings
        where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
            and seller_id = '11111111-1111-4111-8111-111111111111'
            and revision = 1 and price_usd_cents = 29 and created_at = updated_at
            and size_label = 'XS' and package_size is null
    ) then
        raise exception 'Insert defaults or editable field grants failed';
    end if;
    if not exists (
        select 1 from public.canonical_listings
        where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2' and package_size = 'xxs'
    ) then
        raise exception 'Package size insert did not persist';
    end if;
end;
$$;

update public.canonical_listings
set title = 'Revised draft', description = 'Revised description', garment_type = 'dress',
    size_system = 'EU', size_label = 'M', condition = 'Fair', brand = 'Updated brand',
    price_usd_cents = 0, package_size = 'l'
where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' and revision = 1;

do $$
declare
    changed integer;
    field text;
begin
    if not exists (
        select 1 from public.canonical_listings
        where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
            and revision = 2 and title = 'Revised draft' and description = 'Revised description'
            and garment_type = 'dress' and size_system = 'EU' and size_label = 'M'
            and condition = 'Fair' and brand = 'Updated brand' and price_usd_cents = 0
            and package_size = 'l' and updated_at > created_at
    ) then
        raise exception 'Required field save or server metadata failed';
    end if;

  update public.canonical_listings set title = 'Stale overwrite'
  where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' and revision = 1;
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'Stale revision updated a row'; end if;

  begin
    update public.canonical_listings set revision = 500 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Revision update was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.canonical_listings set updated_at = now() where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Timestamp update was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.canonical_listings set seller_id = '22222222-2222-4222-8222-222222222222' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Ownership update was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.canonical_listings set id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Identity update was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.canonical_listings set created_at = now() where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Creation time update was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.canonical_listings (id, revision) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 500);
    raise exception 'Revision insert was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.canonical_listings (id, seller_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '22222222-2222-4222-8222-222222222222');
    raise exception 'Ownership insert was allowed';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.canonical_listings set garment_type = 'marketplace_category' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Unknown garment type was allowed';
  exception when check_violation then null;
  end;
  begin
    update public.canonical_listings set size_system = 'unknown' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Unknown size system was allowed';
  exception when check_violation then null;
  end;
  begin
    update public.canonical_listings set condition = 'Mint' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Unknown condition was allowed';
  exception when check_violation then null;
  end;
  begin
    update public.canonical_listings set price_usd_cents = -1 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Negative price was allowed';
  exception when check_violation then null;
  end;
  begin
    update public.canonical_listings set title = repeat('🧥', 161) where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Overlong codepoint title was allowed';
  exception when check_violation then null;
  end;

    foreach field in array array[
        'title', 'description', 'garment_type', 'size_system', 'size_label', 'condition',
        'brand', 'price_usd_cents'
    ] loop
        begin
            execute format(
                'update public.canonical_listings set %I = null where id = $1', field
            ) using 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid;
            raise exception 'Null % was allowed', field;
        exception when not_null_violation then null;
        end;
    end loop;

    foreach field in array array['title', 'description', 'brand'] loop
        begin
            execute format(
                'update public.canonical_listings set %I = $1 where id = $2', field
            ) using U&'\FEFF\202F\0009', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid;
            raise exception 'Whitespace-only % was allowed', field;
        exception when check_violation then null;
        end;
    end loop;

    begin
        update public.canonical_listings set size_label = '12'
        where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
        raise exception 'Nonstandard size label was allowed';
    exception when check_violation then null;
    end;
    begin
        update public.canonical_listings set package_size = 'XXL'
        where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
        raise exception 'Unknown package size was allowed';
    exception when check_violation then null;
    end;
    begin
        update public.canonical_listings set package_size = ''
        where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
        raise exception 'Empty package size was stored instead of null';
    exception when check_violation then null;
    end;

    update public.canonical_listings set package_size = null, size_system = 'One size'
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' and revision = 2;
    if not exists (
        select 1 from public.canonical_listings
        where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' and revision = 3
            and price_usd_cents = 0 and size_label = 'M' and size_system = 'One size'
            and package_size is null
    ) then
        raise exception 'Clearing package size changed required fields or did not persist';
    end if;
end;
$$;

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);

do $$
declare
  changed integer;
begin
  if exists (select 1 from public.canonical_listings where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') then
    raise exception 'Foreign Seller read a draft';
  end if;
  update public.canonical_listings set title = 'Foreign overwrite'
  where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' and revision = 3;
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'Foreign Seller updated a draft'; end if;
end;
$$;

reset role;
set local role anon;

do $$
begin
  begin
    perform 1 from public.canonical_listings;
    raise exception 'Anonymous read was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.canonical_listings set title = 'Anonymous overwrite' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    raise exception 'Anonymous update was allowed';
  exception when insufficient_privilege then null;
  end;
end;
$$;

rollback;
\echo Draft editing SQL checks passed. All test writes rolled back.
