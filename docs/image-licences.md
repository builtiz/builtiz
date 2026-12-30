# Licences in the images

Builtiz's two images, `ghcr.io/builtiz/api` and `ghcr.io/builtiz/web`, hold Builtiz and other people's software. This page says what, under which licence, and where the source is. Postgres is not in them: Compose downloads its own image.

**Builtiz** is AGPL-3.0-only. The text is in each image at `/app/LICENSE`. The source is this repository, at the tag with the image's version. The image also names its exact commit, in the label `org.opencontainers.image.revision`.

## In both images

- **Debian packages,** from the Node.js image they are built on. Each one's licence is in the image, at `/usr/share/doc/<package>/copyright`.
- **Node.js,** MIT, with its parts' own licences: [its licence file](https://github.com/nodejs/node/blob/main/LICENSE).
- **Packages from npm.** Most are MIT, ISC, BSD or Apache-2.0. In the API's image each keeps its own licence file, under `/app/node_modules/.pnpm`. For the web app, `/app/third-party-licences.txt` lists every package it may hold, with its licence and the text that came with it. A few came with no text.
- **sharp's image libraries** (libvips and others), LGPL-3.0-or-later. Their source: [sharp-libvips](https://github.com/lovell/sharp-libvips).
- **Sentry's command line tool** (`sentry` on npm), which Sentry's own packages bring into the API's image, and which the web app's list names too. It is under the Functional Source License, which is not an open source licence. Nothing in the images runs it.

## In the API's image only

- **FFmpeg,** from Debian, built with parts under the GNU GPL, such as x264 and x265. Builtiz starts it as a separate program and does not change it. Debian states its licence, the GPL included, at `/usr/share/doc/ffmpeg/copyright`.
- **libheif** (`libheif-js`), LGPL-3.0, which reads iPhone photos. Its source: [libheif-js](https://github.com/catdad-experiments/libheif-js).

## In the web app's image only

- **Fonts:** [Schibsted Grotesk](https://github.com/google/fonts/tree/main/ofl/schibstedgrotesk), [Figtree](https://github.com/google/fonts/tree/main/ofl/figtree) and [Fredoka](https://github.com/google/fonts/tree/main/ofl/fredoka), under the SIL Open Font License 1.1.
- **Emoji names** from Emojibase, MIT.

## The source of the Debian packages

Debian keeps the source of every version it has released. To list each package in an image with its source and version, with your version in place of `0.1.0`:

```bash
docker run --rm ghcr.io/builtiz/api:0.1.0 dpkg-query -W -f '${source:Package} ${source:Version}\n'
```

Then open `https://snapshot.debian.org/package/<source>/<version>/`.
