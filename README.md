# Intro (password-protected)

A slide deck hosted on GitHub Pages behind a password. Everything published
(the slides, every image and video) is encrypted with AES-256-GCM. The browser
decrypts it after the right password is typed. The original files never go into
this repository.

```
src/          the plain deck: slides, styles, media   (git-ignored, stays on this machine)
.password     the password used for the build          (git-ignored)
build.mjs     encrypts src/ into docs/
docs/         what GitHub Pages serves: index.html (login + viewer) and encrypted files
```

## Update the deck

1. Change files in `src/` (slides are in `src/slides/`, order in `src/deck.json`).
2. `node build.mjs`
3. Commit and push `docs/`.

## Change the password

Write the new one into `.password` (or set `DECK_PASSWORD`), delete `docs/meta.json`,
then run `node build.mjs`, commit and push. Old links keep working; the old password
stops working. Anyone who ticked "Remember on this device" is asked again.

## Publish on GitHub Pages

Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/docs`.

## Viewer keys

→ / Space next · ← back · F full screen · Home / End first / last. Links like
`…/#slide-3` open a given slide. Speaker notes are left out of the build.

## Limits

One shared password: anyone who has it can open the deck and share it. Someone
who downloads the encrypted files can try passwords offline, so keep it long
(the key derivation is PBKDF2-SHA256 with 600,000 rounds, which slows that down).

Slides marked as skipped in the deck (`<section … hidden>`) are left out of the build, and so is the media only they use.

Edited media: the Robotic hero video (`3838271b….mp4`) starts 3 s later than in the deck, and its poster is the new first frame. The untouched files are in `src/originals/`. Re-downloading that video from the deck undoes the trim.
