begin;

-- Existing listings are disposable test drafts. Seller accounts are not affected.
lock table public.canonical_listings in access exclusive mode;
delete from public.canonical_listings;

alter table public.canonical_listings
    alter column title set not null,
    alter column description set not null,
    alter column garment_type set not null,
    alter column size_system set not null,
    alter column size_label set not null,
    alter column condition set not null,
    alter column brand set not null,
    alter column price_usd_cents set not null,
    drop constraint canonical_listings_size_label_length,
    add constraint canonical_listings_size_label_check
        check (size_label in ('XS', 'S', 'M', 'L', 'XL')),
    -- Match JavaScript trim() independently of the database collation.
    add constraint canonical_listings_required_text_check check (
        btrim(title, U&'\0009\000A\000B\000C\000D\0020\00A0\1680'
            '\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A'
            '\2028\2029\202F\205F\3000\FEFF') <> ''
        and btrim(description, U&'\0009\000A\000B\000C\000D\0020\00A0\1680'
            '\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A'
            '\2028\2029\202F\205F\3000\FEFF') <> ''
        and btrim(brand, U&'\0009\000A\000B\000C\000D\0020\00A0\1680'
            '\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A'
            '\2028\2029\202F\205F\3000\FEFF') <> ''
    ),
    add column package_size text,
    add constraint canonical_listings_package_size_check
        check (package_size in ('xxs', 'xs', 's', 'm', 'l', 'xl'));

grant insert (package_size), update (package_size)
    on public.canonical_listings to authenticated;

commit;
