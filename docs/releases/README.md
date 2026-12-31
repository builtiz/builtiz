# How to release a version

A release is a number, two images and notes. The images come first, then the tag, so a tag never points at images that do not exist.

No version is released yet. The first one's pull request also makes the Compose files run images by version, and teaches the self-host check to try images already built (`--images`). Until then the workflow in step 3 refuses every start.

1. **A pull request into `dev`** sets the new number in `compose.self-host.yml`, `compose.demo.yml`, the guide's and the README's `git clone` lines, and adds the notes in this folder. Merge it only when everything else is ready, and do steps 2 to 4 at once: until step 4, those lines name a version nobody can get.
2. **Wait for `dev`'s checks** on that merge, `self-host` included. Take the commit's full 40 characters.
3. **Run the Release images workflow** by hand, on `dev`, with the version and that commit. It refuses a commit that is not on `dev`, whose checks did not all pass, that names another version, or whose version is already published from another commit. It builds both images on an amd64 and an arm64 machine, runs the whole self-host check on them there, and collects the source of every Debian package inside from Debian, about 1 GB. It stops if one is missing, and names it. Only when both machines are done does it publish. The source goes out first, as `api` with the version and `-source`: licences such as FFmpeg's ask for it, so never delete it while either image is up. Its last job checks that anyone can download them.
4. **Release it on GitHub:** a new release with a new tag, `v` and the number, on that same commit, with the notes. The tag goes on the `dev` commit the images were built from.
5. **Show it on builtiz.com:** a pull request that sets `PUBLISHED_RELEASE` in `apps/web/lib/site-pages.ts` to the number, the day it was released, and the day you ran the page's commands on it. First check that the tag opens and both images download without signing in, and run the commands of `/docs/self-host` on that release. For the first release this shows the docs, the changelog and every link to them. Link https://builtiz.com/docs/self-host from the README in the same pull request. For a later one, set `FIRST_RELEASE_DAY` in `apps/web/lib/site-changelog.ts` and add the release's own entry there.

The pull request in step 1 changes the guide, so the web app's `self-host-page.test.ts` may fail there. It says which section of `/docs/self-host` to read again and what to change.

The first time only, step 3's last job fails, because GitHub keeps a new package private. An owner of the organization opens each package (`api` and `web`), makes it public in its settings, and runs that job again. A public package cannot be made private again.

The workflow never changes a published version. To fix one, release the next number. There is no `latest` image: a copy names its version, and moves when its owner decides.

If a run stops halfway, run it again with the same version and commit. Until its publish job, the images and their source are only files on the run's page, for one day. Names that end in `-amd64` and `-arm64` are its parts, not for anyone to use.
