# Licences in the images

Builtiz runs from two images: the API's (`Dockerfile`), which a release publishes as `ghcr.io/builtiz/api`, and the web app's (`Dockerfile.web`), as `ghcr.io/builtiz/web`. Both hold Builtiz and other people's software. This page says what, under which licence, and where the source is. Postgres is not in them: Compose downloads its own image. The versions published so far are on the [releases page](https://github.com/builtiz/builtiz/releases).

**Builtiz** is AGPL-3.0-only. The text is in each image at `/app/LICENSE`. The source is this repository, at the tag with the image's version. The image also names its exact commit, in the label `org.opencontainers.image.revision`.

## In both images

- **Debian packages,** from the Node.js image they are built on. Each one's licence is in the image, at `/usr/share/doc/<package>/copyright`. A release publishes their source: see below.
- **Node.js,** MIT, with its parts' own licences: [its licence file](https://github.com/nodejs/node/blob/main/LICENSE).
- **Packages from npm.** Most are MIT, ISC, BSD or Apache-2.0. In the API's image each keeps its own licence file, under `/app/node_modules/.pnpm`. For the web app, `/app/third-party-licences.txt` lists every package it may hold, with its licence and the text that came with it. A few came with no text.
- **sharp's image libraries** (libvips and others), LGPL-3.0-or-later. Their source: [sharp-libvips](https://github.com/lovell/sharp-libvips).

## In the API's image only

- **FFmpeg,** from Debian, built with parts under the GNU GPL, such as x264 and x265. Builtiz starts it as a separate program and does not change it. Debian states its licence, the GPL included, at `/usr/share/doc/ffmpeg/copyright`. A release publishes its source too: see below.
- **libheif** (`libheif-js`), LGPL-3.0, which reads iPhone photos. Its source: [libheif-js](https://github.com/catdad-experiments/libheif-js).

## In the web app's image only

- **Fonts,** under the SIL Open Font License 1.1. Google Fonts serves them when the image is built. Each one's licence is in the image, in `/app/font-licences`, copied unchanged from Google Fonts' own repository on 30 Dec 2026: [Schibsted Grotesk](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/schibstedgrotesk/OFL.txt), [Figtree](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/figtree/OFL.txt), [Fredoka](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/fredoka/OFL.txt) and [IBM Plex Mono](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/ibmplexmono/OFL.txt).
- **Emoji names** from Emojibase, MIT.

## The source of the Debian packages

A release publishes the source of every Debian package in both images, FFmpeg's included, at exactly the versions they hold, for both processors. That also covers sources that Debian says are built into a package. It is all in one place, next to the API's image, under the same version with `-source`. To copy it to a folder (about 1 GB), with your version in place of `VERSION`:

```bash
docker create --platform linux/amd64 --name builtiz-source ghcr.io/builtiz/api:VERSION-source none
```

```bash
docker cp builtiz-source:/source builtiz-source
```

```bash
docker rm builtiz-source
```

`SOURCES.txt` in that folder lists each source with its version and the images that need it. Each is a Debian source package: the original source, Debian's changes, and the rules it is built with. It is the same for every processor, so ignore the `linux/amd64` in the first command.
