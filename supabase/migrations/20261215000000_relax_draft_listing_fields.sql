begin;

alter table public.canonical_listings
    alter column title drop not null,
    alter column description drop not null,
    alter column garment_type drop not null,
    alter column size_system drop not null,
    alter column size_label drop not null,
    alter column condition drop not null,
    alter column brand drop not null,
    alter column price_usd_cents drop not null,
    drop constraint canonical_listings_required_text_check,
    add constraint canonical_listings_optional_text_check check (
        (title is null or btrim(title, U&'\0009\000A\000B\000C\000D\0020\00A0\1680'
            '\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A'
            '\2028\2029\202F\205F\3000\FEFF') <> '')
        and (description is null or btrim(description, U&'\0009\000A\000B\000C\000D\0020\00A0\1680'
            '\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A'
            '\2028\2029\202F\205F\3000\FEFF') <> '')
        and (brand is null or btrim(brand, U&'\0009\000A\000B\000C\000D\0020\00A0\1680'
            '\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A'
            '\2028\2029\202F\205F\3000\FEFF') <> '')
    );

commit;
