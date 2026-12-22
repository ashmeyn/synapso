# Supabase browser SDK vendoring

Official package `@supabase/supabase-js@2.121.0`, exact `package/dist/umd/supabase.js` from npm tarball, not modified. The browser bundle has no runtime CDN dependency.

- Source: https://registry.npmjs.org/@supabase/supabase-js/-/supabase-js-2.121.0.tgz
- Registry archive integrity: `sha512-SvsOszZwEBWk3UFlt8uaRcrKjPVnL56rj3qTEVk7FpoB4neJfZac4cc9yKSpvSeYamtJUAL23nkedcfzjAZavQ==`
- JS SHA-256: `4ec3b7e87b1e41c3b11e62ff3a5a066bb8f35cc18a9f06ea97e03ed58952b782` (223499 bytes)
- LICENSE SHA-256: `334dd6820e2eaeab2064e7c59001b810566728a28a41a7c1dbf69bbee17d0936` (MIT, included verbatim)

Reproduce: `npm pack @supabase/supabase-js@2.121.0 --ignore-scripts --json`; verify SHA-512 of the tarball against the pinned registry integrity before extracting only the two files; compare the above SHA-256 digests. Update only through reviewed dependency upgrade, not a floating version or untrusted CDN. Browser application uses the existing build inliner for this asset.
