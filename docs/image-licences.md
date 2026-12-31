# Licences in the images

Builtiz runs from two images: the API's (`Dockerfile`), which a release publishes as `ghcr.io/builtiz/api`, and the web app's (`Dockerfile.web`), as `ghcr.io/builtiz/web`. Both hold Builtiz and other people's software. This page says what, under which licence, and where the source is. Postgres is not in them: Compose downloads its own image. The versions published so far are on the [releases page](https://github.com/builtiz/builtiz/releases).

**Builtiz** is AGPL-3.0-only. The text is in each image at `/app/LICENSE`. The source is this repository, at the tag with the image's version. The image also names its exact commit, in the label `org.opencontainers.image.revision`.

## In both images

- **Debian packages,** from the Node.js image they are built on. Each one's licence is in the image, at `/usr/share/doc/<package>/copyright`.
- **Node.js,** MIT, with its parts' own licences: [its licence file](https://github.com/nodejs/node/blob/main/LICENSE).
- **Packages from npm.** Most are MIT, ISC, BSD or Apache-2.0. In the API's image each keeps its own licence file, under `/app/node_modules/.pnpm`. For the web app, `/app/third-party-licences.txt` lists every package it may hold, with its licence and the text that came with it. A few came with no text.
- **sharp's image libraries** (libvips and others), LGPL-3.0-or-later. Their source: [sharp-libvips](https://github.com/lovell/sharp-libvips).

## In the API's image only

- **FFmpeg,** from Debian, built with parts under the GNU GPL, such as x264 and x265. Builtiz starts it as a separate program and does not change it. Debian states its licence, the GPL included, at `/usr/share/doc/ffmpeg/copyright`. Its source comes with each release: see below.
- **libheif** (`libheif-js`), LGPL-3.0, which reads iPhone photos. Its source: [libheif-js](https://github.com/catdad-experiments/libheif-js).

## In the web app's image only

- **Fonts,** under the SIL Open Font License 1.1. Google Fonts serves them when the image is built. Each one's licence is in the image, in `/app/font-licences`, copied unchanged from Google Fonts' own repository on 30 Dec 2026: [Schibsted Grotesk](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/schibstedgrotesk/OFL.txt), [Figtree](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/figtree/OFL.txt), [Fredoka](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/fredoka/OFL.txt) and [IBM Plex Mono](https://github.com/google/fonts/blob/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/ibmplexmono/OFL.txt).
- **Emoji names** from Emojibase, MIT.

## The source of FFmpeg

Each release publishes the source of the FFmpeg in its image, and of every Debian package installed with it, at exactly the versions the image holds. It is next to the image, under the same version with `-source`. To copy it to a folder, with your version in place of `VERSION`:

```bash
docker create --name builtiz-source ghcr.io/builtiz/api:VERSION-source none
```

```bash
docker cp builtiz-source:/source ffmpeg-source
```

```bash
docker rm builtiz-source
```

`SOURCES.txt` in that folder lists the packages and their versions. Each is a Debian source package: the original source, Debian's changes, and the rules it is built with.

## The source of the other Debian packages

Debian keeps the source of every version it has released. To list each package in an image with its source and version, with your version in place of `VERSION`:

```bash
docker run --rm ghcr.io/builtiz/api:VERSION dpkg-query -W -f '${source:Package} ${source:Version}\n'
```

Then open `https://snapshot.debian.org/package/<source>/<version>/`.
