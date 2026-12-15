begin;

create table public.listing_photos (
    id uuid primary key,
    listing_id uuid not null
        references public.canonical_listings (id) on delete cascade,
    seller_id uuid not null
        references auth.users (id) on delete cascade default auth.uid(),
    storage_key text not null unique,
    mime_type text not null
        check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
    byte_size integer not null
        check (byte_size > 0 and byte_size <= 10485760),
    status text not null default 'pending'
        check (status in ('pending', 'ready')),
    position integer,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint listing_photos_status_position_check check (
        (status = 'pending' and position is null)
        or (status = 'ready' and position between 0 and 9)
    ),
    constraint listing_photos_listing_position_unique
        unique (listing_id, position) deferrable initially deferred
);

create index listing_photos_listing_ready_idx
    on public.listing_photos (listing_id, position)
    where status = 'ready';

create index listing_photos_seller_pending_idx
    on public.listing_photos (seller_id, created_at)
    where status = 'pending';

alter table public.listing_photos enable row level security;
alter table public.listing_photos force row level security;

revoke all on public.listing_photos from public, anon, authenticated;
grant select, delete on public.listing_photos to authenticated;
grant insert (id, listing_id, storage_key, mime_type, byte_size)
    on public.listing_photos to authenticated;
grant update (status, position)
    on public.listing_photos to authenticated;

create policy "Sellers can read their listing photos"
    on public.listing_photos
    for select
    to authenticated
    using (seller_id = (select auth.uid()));

create policy "Sellers can create their listing photos"
    on public.listing_photos
    for insert
    to authenticated
    with check (
        seller_id = (select auth.uid())
        and exists (
            select 1
            from public.canonical_listings
            where id = listing_id
                and seller_id = (select auth.uid())
        )
    );

create policy "Sellers can update their listing photos"
    on public.listing_photos
    for update
    to authenticated
    using (seller_id = (select auth.uid()))
    with check (seller_id = (select auth.uid()));

create policy "Sellers can delete their listing photos"
    on public.listing_photos
    for delete
    to authenticated
    using (seller_id = (select auth.uid()));

create function public.set_listing_photo_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.id is distinct from old.id
        or new.listing_id is distinct from old.listing_id
        or new.seller_id is distinct from old.seller_id
        or new.storage_key is distinct from old.storage_key
        or new.mime_type is distinct from old.mime_type
        or new.byte_size is distinct from old.byte_size
        or new.created_at is distinct from old.created_at then
        raise exception 'Listing photo identity is immutable' using errcode = '42501';
    end if;
    if old.status = 'ready' and new.status <> 'ready' then
        raise exception 'Ready listing photo cannot revert to pending' using errcode = '22023';
    end if;
    new.updated_at = clock_timestamp();
    return new;
end;
$$;

create trigger listing_photos_set_updated_at
    before update on public.listing_photos
    for each row execute function public.set_listing_photo_updated_at();

create function public.confirm_listing_photo(
    p_listing_id uuid,
    p_photo_id uuid
)
returns public.listing_photos
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_photo public.listing_photos;
    v_next_position integer;
begin
    perform 1
    from public.canonical_listings
    where id = p_listing_id
    for update;

    if not found then
        return null;
    end if;

    select *
    into v_photo
    from public.listing_photos
    where id = p_photo_id
        and listing_id = p_listing_id
    for update;

    if not found then
        return null;
    end if;

    if v_photo.status = 'ready' then
        return v_photo;
    end if;

    select coalesce(max(position) + 1, 0)
    into v_next_position
    from public.listing_photos
    where listing_id = p_listing_id
        and status = 'ready';

    if v_next_position > 9 then
        raise exception 'Maximum of 10 photos per listing reached' using errcode = '22023';
    end if;

    update public.listing_photos
    set status = 'ready',
        position = v_next_position
    where id = p_photo_id
        and listing_id = p_listing_id
    returning * into v_photo;

    return v_photo;
end;
$$;

create function public.reorder_listing_photos(
    p_listing_id uuid,
    p_photo_ids uuid[]
)
returns setof public.listing_photos
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_ready_count integer;
    v_matched_count integer;
begin
    perform 1
    from public.canonical_listings
    where id = p_listing_id
    for update;

    if not found then
        return;
    end if;

    select count(*)
    into v_ready_count
    from public.listing_photos
    where listing_id = p_listing_id
        and status = 'ready';

    if coalesce(array_length(p_photo_ids, 1), 0) <> v_ready_count then
        raise exception 'Photo order must include every ready photo exactly once'
            using errcode = '22023';
    end if;

    select count(*)
    into v_matched_count
    from public.listing_photos lp
    join (
        select distinct id
        from unnest(p_photo_ids) as id
    ) req on req.id = lp.id
    where lp.listing_id = p_listing_id
        and lp.status = 'ready';

    if v_matched_count <> v_ready_count then
        raise exception 'Photo order contains invalid or duplicate photo ids'
            using errcode = '22023';
    end if;

    update public.listing_photos as lp
    set position = ord.pos - 1
    from unnest(p_photo_ids) with ordinality as ord(id, pos)
    where lp.id = ord.id
        and lp.listing_id = p_listing_id
        and lp.status = 'ready';

    return query
    select *
    from public.listing_photos
    where listing_id = p_listing_id
        and status = 'ready'
    order by position asc;
end;
$$;

create function public.delete_listing_photo(
    p_listing_id uuid,
    p_photo_id uuid
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_storage_key text;
begin
    perform 1
    from public.canonical_listings
    where id = p_listing_id
    for update;

    if not found then
        return null;
    end if;

    delete from public.listing_photos
    where id = p_photo_id
        and listing_id = p_listing_id
    returning storage_key into v_storage_key;

    if v_storage_key is null then
        return null;
    end if;

    with ranked as (
        select
            id,
            row_number() over (order by position asc) - 1 as new_position
        from public.listing_photos
        where listing_id = p_listing_id
            and status = 'ready'
    )
    update public.listing_photos as lp
    set position = ranked.new_position
    from ranked
    where lp.id = ranked.id;

    return v_storage_key;
end;
$$;

revoke all on function public.confirm_listing_photo(uuid, uuid) from public, anon, authenticated;
revoke all on function public.reorder_listing_photos(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.delete_listing_photo(uuid, uuid) from public, anon, authenticated;

grant execute on function public.confirm_listing_photo(uuid, uuid) to authenticated;
grant execute on function public.reorder_listing_photos(uuid, uuid[]) to authenticated;
grant execute on function public.delete_listing_photo(uuid, uuid) to authenticated;

commit;
