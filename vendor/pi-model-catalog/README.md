# Pinned pi model catalog

`models.all.json` is the exact catalog bytes for the revision recorded in
`vendor/pi/nix/model-catalog.json`:

    sha256-439c53478c84ed27a58f8b54e1c3bd45810e5a969515b4e3666a3898d51ee22f

It is committed so CI can hydrate the gitignored
`vendor/pi/packages/ai/src/providers/data/` directory without a network
request to pi.dev. Do not regenerate from the live API; update it only
together with the pin in `vendor/pi/nix/model-catalog.json`.
