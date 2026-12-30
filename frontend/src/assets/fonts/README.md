# Login title font

`archivo-login.woff2` is Archivo (SIL Open Font License 1.1, `Archivo-OFL.txt`), from
`google/fonts`, `ofl/archivo/Archivo[wdth,wght].ttf`, fixed at width 118 % and weight 800 and cut to Spanish and
Portuguese. With `fonttools` and `brotli`:

```sh
python -m fontTools.varLib.instancer 'Archivo[wdth,wght].ttf' wdth=118 wght=800 -o archivo-800-118.ttf
python -m fontTools.subset archivo-800-118.ttf --unicodes='U+0020-007E,U+00A0-00FF,U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026' \
  --layout-features=kern --flavor=woff2 --no-hinting --desubroutinize --name-IDs='0,1,2,4,6,13,14' --output-file=archivo-login.woff2
```

The fallback sizes in `src/styles/login.css` are measured against this file.
