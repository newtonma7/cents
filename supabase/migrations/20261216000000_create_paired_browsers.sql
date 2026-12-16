begin;

create table public.paired_browsers (
    id uuid primary key default gen_random_uuid(),
    seller_id uuid not null
        references auth.users (id) on delete cascade default auth.uid(),
    token_hash text not null unique
        check (token_hash ~ '^[0-9a-f]{64}$'),
    label text not null
        check (char_length(label) between 1 and 120),
    extension_version text not null
        check (char_length(extension_version) between 1 and 32),
    paired_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    revoked_at timestamptz
);

create unique index paired_browsers_one_active_per_seller_idx
    on public.paired_browsers (seller_id)
    where revoked_at is null;

alter table public.paired_browsers enable row level security;
alter table public.paired_browsers force row level security;

revoke all on public.paired_browsers from public, anon, authenticated;
grant select (id, seller_id, label, extension_version, paired_at, last_seen_at, revoked_at)
    on public.paired_browsers to authenticated;
grant update (revoked_at)
    on public.paired_browsers to authenticated;

create policy "Sellers can read their paired browsers"
    on public.paired_browsers
    for select
    to authenticated
    using (seller_id = (select auth.uid()));

create policy "Sellers can revoke their active paired browser"
    on public.paired_browsers
    for update
    to authenticated
    using (seller_id = (select auth.uid()) and revoked_at is null)
    with check (seller_id = (select auth.uid()) and revoked_at is not null);

create table public.pairing_codes (
    id uuid primary key default gen_random_uuid(),
    seller_id uuid not null
        references auth.users (id) on delete cascade default auth.uid(),
    code_hash text not null unique
        check (code_hash ~ '^[0-9a-f]{64}$'),
    expires_at timestamptz not null,
    consumed_at timestamptz,
    created_at timestamptz not null default now()
);

create index pairing_codes_seller_active_idx
    on public.pairing_codes (seller_id, created_at)
    where consumed_at is null;

alter table public.pairing_codes enable row level security;
alter table public.pairing_codes force row level security;

revoke all on public.pairing_codes from public, anon, authenticated;
grant select (id, seller_id, expires_at, consumed_at, created_at)
    on public.pairing_codes to authenticated;
grant insert (id, code_hash, expires_at)
    on public.pairing_codes to authenticated;
grant update (consumed_at)
    on public.pairing_codes to authenticated;

create policy "Sellers can read their pairing codes"
    on public.pairing_codes
    for select
    to authenticated
    using (seller_id = (select auth.uid()));

create policy "Sellers can create their pairing codes"
    on public.pairing_codes
    for insert
    to authenticated
    with check (seller_id = (select auth.uid()));

create policy "Sellers can invalidate their active pairing codes"
    on public.pairing_codes
    for update
    to authenticated
    using (seller_id = (select auth.uid()) and consumed_at is null)
    with check (seller_id = (select auth.uid()) and consumed_at is not null);

create function public.exchange_pairing_code(
    p_code_hash text,
    p_token_hash text,
    p_label text,
    p_extension_version text
)
returns table (
    id uuid,
    label text,
    extension_version text,
    paired_at timestamptz,
    last_seen_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code_id uuid;
    v_seller_id uuid;
    v_now timestamptz := clock_timestamp();
begin
    select pc.id, pc.seller_id
    into v_code_id, v_seller_id
    from public.pairing_codes pc
    where pc.code_hash = p_code_hash
        and pc.consumed_at is null
        and pc.expires_at > v_now
    for update;

    if not found then
        return;
    end if;

    update public.pairing_codes
    set consumed_at = v_now
    where public.pairing_codes.id = v_code_id;

    update public.paired_browsers
    set revoked_at = v_now
    where public.paired_browsers.seller_id = v_seller_id
        and public.paired_browsers.revoked_at is null;

    return query
    insert into public.paired_browsers (
        seller_id,
        token_hash,
        label,
        extension_version,
        paired_at,
        last_seen_at
    )
    values (
        v_seller_id,
        p_token_hash,
        p_label,
        p_extension_version,
        v_now,
        v_now
    )
    returning
        public.paired_browsers.id,
        public.paired_browsers.label,
        public.paired_browsers.extension_version,
        public.paired_browsers.paired_at,
        public.paired_browsers.last_seen_at;
end;
$$;

create function public.record_browser_heartbeat(
    p_token_hash text,
    p_extension_version text
)
returns table (
    id uuid,
    label text,
    extension_version text,
    paired_at timestamptz,
    last_seen_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_now timestamptz := clock_timestamp();
begin
    return query
    update public.paired_browsers pb
    set last_seen_at = v_now,
        extension_version = coalesce(nullif(p_extension_version, ''), pb.extension_version)
    where pb.token_hash = p_token_hash
        and pb.revoked_at is null
    returning
        pb.id,
        pb.label,
        pb.extension_version,
        pb.paired_at,
        pb.last_seen_at;
end;
$$;

revoke all on function public.exchange_pairing_code(text, text, text, text)
    from public, anon, authenticated;
revoke all on function public.record_browser_heartbeat(text, text)
    from public, anon, authenticated;

grant execute on function public.exchange_pairing_code(text, text, text, text)
    to anon, authenticated;
grant execute on function public.record_browser_heartbeat(text, text)
    to anon, authenticated;

commit;
