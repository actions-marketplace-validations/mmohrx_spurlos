<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="spurlos" height="64">
  </picture>
</h1>

[Deutsch](README.de.md) · **English**

*spurlos* is German for “without a trace”. It opens a website the way a first-time visitor does, before clicking anything, and shows you:

- **which third-party servers** get requests, such as Google Fonts, Tag Manager, YouTube or a CDN. Each of them learns the visitor's IP address. Trackers cloaked by CNAME behind a subdomain of the site count too. And whether the cookie banner offers a button to refuse right away, next to the one to agree.
- **which cookies and browser storage entries** are set before any consent, and whether known trackers or third-party cookies are among them.
- whether **email addresses or values from the page address** go to third-party servers, from a thank-you page `/thanks?email=…` to analytics, say, and whether ad servers swap their IDs (cookie syncing).
- whether scripts measure the browser by **fingerprinting**: canvas, graphics card via WebGL, audio, the IP address via WebRTC. That recognizes visitors without any cookie.
- whether scripts **ask for location, camera, microphone or notifications** right on load, or register a service worker.
- which **cookie banner** loads, such as Usercentrics, Cookiebot or Borlabs, whether trackers load before it anyway, and whether Google Consent Mode or the IAB TCF reports consent up front.
- whether the **legal notice (Impressum) and privacy policy** are linked and open, and whether the privacy policy names the services that load before the first click.
- whether **HTTPS** is set up properly: certificate, redirect from http, HSTS.
- which **security headers** are missing, and whether the Content-Security-Policy lets scripts through after all.
- whether **embedded files** come over unencrypted http, and whether third-party scripts and stylesheets are embedded without `integrity`.
- where **forms** send their data: encrypted to the site itself, to a third-party server, or unencrypted.
- whether headers or the page **reveal the software behind it, version included**, e.g. `X-Powered-By: PHP/8.1.2` or `WordPress 6.2`.
- whether the page **keeps search engines out** (`noindex` in `X-Robots-Tag` or `<meta name="robots">`), left over from before going live, say.
- whether the page fits **a phone**: viewport, scrolling sideways; with `--mobile` spurlos opens it as a phone for that, as some sites load other trackers there too.
- a few **accessibility basics**: the page's language, images without `alt`, form fields without a label, zooming locked, a link to an accessibility statement.
- **how much the page loads, and how long it takes**: requests and data on first load, how much of it goes to other domains, and when the first content showed and everything had loaded.

```
npx spurlos example-company.com --lang en
```

I checked 1000 German websites with it, from online shops to doctors' practices. On three in ten large shops, trackers were running while the cookie banner was still waiting for an answer: [What happens before the first click?](https://mohrwurm.de/en/articles/what-happens-before-the-first-click/)

On the left a page with problems, on the right a clean one:

![Colored output of spurlos for a page with problems and a clean page](examples/vorschau.png)

The full reports for both pages, as text in German and English and as JSON, are in [`examples/`](examples/), along with an HTML page each. Both pages come from the tests and run offline as `https://shop.example`; `pnpm examples` regenerates everything.

spurlos uses a real browser (Chromium via Playwright), so it also finds requests and cookies that only JavaScript creates. After loading, it moves the mouse once and scrolls a little, without clicking, as many sites hold scripts back until the first move; the report marks what comes only then. It opens the legal notice, the privacy policy and the http address separately; those visits do not count towards the page's requests and cookies. Whether http redirects to https is asked of the server directly rather than through the browser, since Chromium switches to https on its own.

Which user agent spurlos visits the site with and how it handles bot protection and logins is in [docs/en/how-it-works.md](docs/en/how-it-works.md).

## Installation

With Docker, no Node needed:

```
docker run --rm ghcr.io/mmohrx/spurlos example-company.com --lang en
```

With [Homebrew](https://brew.sh), on macOS or Linux:

```
brew install mmohrx/tap/spurlos
spurlos install-browser
spurlos <url> --lang en
```

Or with Node.js 22 or later:

```
npx spurlos install-browser
npx spurlos <url> --lang en
```

`install-browser` downloads the Chromium build that fits this version of spurlos, about 100 MB. It is needed once, and again if an update brings a newer browser; spurlos then says so.

| Option | |
|---|---|
| `<url> …` | one or more addresses; several are checked one after the other, with a report each |
| `--lang de\|en` | language of the report. Without it, `SPURLOS_LANG` applies, then the system language (`LC_ALL`, `LC_MESSAGES`, `LANG`), else `en` |
| `--verbose`, `-v` | details for the green checks too |
| `--json` | the full result as JSON |
| `--html` | the report as a self-contained HTML page, e.g. to pass on |
| `--pdf` | the report as a PDF |
| `--sarif` | the findings as SARIF, e.g. for GitHub code scanning, see [In CI](#in-ci) |
| `-o`, `--output <file>` | the report into a file instead of the output. Without `--json`, `--html`, `--pdf` or `--sarif` the extension decides: `spurlos example.com -o report.pdf` (`.pdf`, `.html`, `.json`, else text). Given more than once, one run writes several formats: `-o report.json -o report.html`; then each file's extension decides, and `--json`, `--html` and `--pdf` do not go with it |
| `--baseline <file>` | compare with an earlier output of `--json`, see [In CI](docs/en/ci.md) |
| `--auth <user:password>` | login by HTTP basic auth, e.g. for a staging site. Better through `SPURLOS_AUTH`, see [Sites behind a login](docs/en/how-it-works.md#sites-behind-a-login) |
| `--user-agent <string>` | your own user agent for every request |
| `--own <host>` | servers that belong to the site though on another domain, such as its CDN: `--own cdn-company.net`, subdomains included; repeated or comma-separated. See [Own servers on other domains](docs/en/checks.md#own-servers-on-other-domains) |
| `--mobile` | open the site as a phone: the screen of a Pixel 7, touch and the user agent of Chrome on Android. Some sites load other trackers and cookie banners there |
| `--gpc` | open the site with [Global Privacy Control](https://globalprivacycontrol.org), the signal against selling and sharing the data (`Sec-GPC: 1`), as Firefox, Brave and DuckDuckGo send it. See [Global Privacy Control](docs/en/how-it-works.md#global-privacy-control) |
| `--gpc-diff` | open the site twice without and twice with Global Privacy Control, and show at the top of the report which findings on tracking go away with the signal and how many stay. Not with `--gpc` or `--pages` |
| `--pages <n>` | check up to that many pages, 10 at most: the one given and subpages it links to, with a report each that says what the subpage adds, and an overview before them. See [Checking subpages](docs/en/how-it-works.md#checking-subpages) |
| `--help`, `-h` | help |

The summary comes first, then “What you can do”: at most five steps, the most important first, with how many servers and cookies go away. Below are the checks, red ones first. Red and yellow checks list every finding, green ones take a single line. Where there is a common fix, the report names it right away, such as serving fonts yourself or an example value for a missing header. These are technical hints, not legal advice. In a terminal the report is colored; with `-o`, in a pipe or with `NO_COLOR` set, it stays plain text. `--html` and `--pdf` go to the output too (`--pdf > report.pdf`), but spurlos does not write a PDF into the terminal. With Docker a file of `-o` stays in the container; redirect instead: `docker run --rm ghcr.io/mmohrx/spurlos example.com --pdf > report.pdf`.

| Environment variable | |
|---|---|
| `SPURLOS_LANG` | language of the report when `--lang` is missing |
| `SPURLOS_AUTH` | login as `user:password` when `--auth` is missing, see [Sites behind a login](docs/en/how-it-works.md#sites-behind-a-login) |
| `SPURLOS_NO_SANDBOX` | `1` starts Chromium without a sandbox right away, and without a note about it; the Docker image sets it, there the container is the boundary |
| `NO_COLOR` | no colors, even in a terminal |

The page itself may take up to 30 seconds to load. After that spurlos waits up to 10 seconds for it to stop loading more, and after the first move of the mouse up to 5 seconds again; if it still does, the report says so. Impressum, privacy policy and the request over http get 15 seconds each. A check ends after 2 minutes at most: a page that blocks its own rendering, with a script that never ends, cannot hold it longer.

spurlos itself does not phone home: no telemetry, no statistics. It requests only the page you check, with `--pages` also subpages it links to, plus whatever these load themselves, their legal notice, privacy policy and http address; on top, it asks your DNS about the subdomains they use.

## Lights

| Check | 🟢 | 🟡 | 🔴 |
|---|---|---|---|
| Third-party servers | none | only cookie banners and captchas (categories `consent` and `captcha`): the site needs them, they still learn the IP address; and servers that seem to belong to the site (`--own`, certificate, name), and those of the platform it runs on (Wix, Shopify, Squarespace, Webflow, IONOS MyWebsite); a cookie banner that agrees in one click but shows no button to refuse without a click; what could not be checked: a subdomain DNS gives no answer for, a banner whose TCF interface does not answer | at least one request to another domain that belongs to no cookie banner, no captcha and not to the site; a subdomain of the site that leads by CNAME to a known tracker, statistics service or tag manager; Google Consent Mode (`gcs=G101`, `G110`, `G111`) or the IAB TCF reports consent before any click |
| Cookies and storage | nothing set, or only known session and security cookies and those in which the cookie banner keeps the choice | first-party cookies or entries spurlos does not know or that belong to a service such as a chat or payment provider; a cookie without `Secure` on an https page; a session cookie without `HttpOnly`; a cookie that lasts longer than 13 months | a cookie of another domain that does not seem to belong to the site, or one of a known tracker |
| Data passed on | none | a value from the page query (other than `utm_…` and click IDs) goes to a third-party server, or an email address to a server that seems to belong to the site | an email address goes to a third-party server; the ID in a third-party server's cookie goes to yet another one (cookie syncing) |
| Fingerprinting | no script reads out canvas, graphics card, audio or the IP address via WebRTC | a script of the site itself, a captcha or a server that seems to belong to the site reads them out | a script of another domain reads them out |
| Browser access | no script asks for permissions, or only a service worker | a script asks for notifications or push on load; a script of the site itself (or of a server that seems to belong to it) for location, camera or microphone | a script of another domain asks for location, camera or microphone |
| Legal notice and privacy policy | both linked and reachable | a page turns spurlos away (`401`, `403`, `429`) or does not answer before the timeout, often a bot check | a link is missing or the page answers with another error, such as `404`; a PDF counts as reachable |
| Privacy policy text | names every known third-party service that loads before the first click; none loads; or it could not be read as text | a service is not in the text, neither by its name nor by a known other name | – |
| HTTPS | https, http redirects, HSTS, certificate valid for 14 days or more | no HSTS (or `max-age=0`), nothing or only an error answers on http (4xx, 5xx, often a bot check), certificate valid for less than 14 days | no https, http without redirect, certificate valid for less than 7 days or expired |
| Security headers | all set | one or more missing; the CSP lets scripts through | – |
| Embedded files | nothing to note | a script or stylesheet from a third-party server without `integrity`; an image, video or audio over http on an https page | a script, stylesheet or iframe over http on an https page |
| Forms | none, or all send encrypted to the site itself | one sends to a third-party server | one sends unencrypted over http |
| Software details | nothing, or only the software's name | a version number in `Server`, `X-Powered-By`, `X-AspNet-Version`, `X-AspNetMvc-Version`, `X-Generator` or `<meta name="generator">` | – |
| Search engines | no `noindex` | `noindex` or `none` in `X-Robots-Tag` or `<meta name="robots">` (also `googlebot`) | – |
| Mobile | viewport with `width=device-width`, the page fits the window | no viewport with `width=device-width`; the page is wider than the window, visitors have to scroll sideways (for phones with `--mobile`) | – |
| Accessibility | `lang` set, images with `alt`, form fields labelled, zooming allowed | one of these basics is missing | – |

The exact rules are in [docs/en/checks.md](docs/en/checks.md): which headers are checked, which cookies spurlos knows, when a server on another domain belongs to the site and how it tells the platform the site runs on.

## For AI assistants (MCP)

`spurlos mcp` starts an [MCP](https://modelcontextprotocol.io) server over stdio. An assistant like Claude can then check sites itself, e.g. when asked “Check example.com and explain what is red”. The server offers one tool, `scan`, with `url` and optionally `lang` (`de`, `en`), `format` (`text` or `json`), `own` (a list of host names, as with `--own`), `mobile` (`true` as with `--mobile`) and `gpc` (`true` as with `--gpc`). It runs on your machine, like the CLI: the assistant starts it itself and talks to it over stdin and stdout. There is no open port, so it needs no token either.

The server is listed on Glama too, with its tool and a rating: [![spurlos on Glama](https://glama.ai/mcp/servers/mmohrx/spurlos/badges/score.svg)](https://glama.ai/mcp/servers/mmohrx/spurlos)

In Claude Code:

```
claude mcp add spurlos -- npx spurlos mcp
```

In other clients, e.g. Claude Desktop, under `mcpServers`:

```json
{ "spurlos": { "command": "npx", "args": ["spurlos", "mcp"] } }
```

With Docker instead of Node: `"command": "docker", "args": ["run", "-i", "--rm", "ghcr.io/mmohrx/spurlos", "mcp"]`.

As with the CLI, the language follows `--lang`, `SPURLOS_LANG` or the system, and `--user-agent` applies to every request. There is no `--auth` there, as the assistant picks the addresses. At most two checks run at a time, others wait. Every report carries the note that it is not legal advice.

## In CI

```
npx spurlos https://staging.company.com --lang en || echo "new traces"
```

Exit code `0` without a red finding, `1` with one, `2` if a page could not be checked or did not finish loading, or the call was wrong. All cases, the JSON of `--json`, comparing with a baseline, the GitHub Action, a workflow that watches a site and opens an issue when something changes, and GitHub code scanning with `--sarif` are in [docs/en/ci.md](docs/en/ci.md).

## Adding known services

Which hosts and cookies belong to which service is in [`src/services.json`](src/services.json). Hosts include their subdomains, cookie names match as a prefix (`_ga` also covers `_ga_ABC123`), with a leading `*` as a suffix (`*-session`). `paths` holds parts of file paths by which spurlos recognizes a service on the site itself, on an unknown host, or on a host that only stands for its provider in general (reCAPTCHA under `www.google.com/recaptcha/`): ending in `/`, a directory anywhere in the path (`/wp-content/plugins/borlabs-cookie/`), otherwise the end of the path (`/klaro.js`). `aliases` holds other names a privacy policy may give the service (`Facebook` for `Meta Pixel`), `country` where its provider has its seat (of the parent company, as ISO code). If a service is missing, a pull request is welcome.

## What spurlos does not do

- It does not actively look for holes. It only evaluates what a normal visit to the page returns anyway; it never requests addresses like `/.env`, `/.git/` or `/phpinfo.php`. So you can run it against any site without probing it.
- It does not click the cookie banner. What it checks is the state before the visitor decides anything; spurlos names which banner loads, but not whether it is set up correctly.
- It does not read the legal notice, it only checks that it is linked and reachable. In the privacy policy it only looks for the names of the services it found; whether they are described correctly there, it does not judge.
- It is not legal advice. A green report does not mean a site complies with the GDPR, and a red one does not mean it doesn't.

## Development

```
pnpm install
pnpm exec playwright install chromium-headless-shell
pnpm test        # unit and browser tests against test/sites, no network
pnpm typecheck
pnpm build       # to dist/
node src/cli.ts <url>
```

## Contributing

A service is missing, a light seems wrong, or you have an idea: [`CONTRIBUTING.md`](CONTRIBUTING.md) explains how to contribute (issues and pull requests are welcome in English or German). Please report security holes not as an issue but as described in [`SECURITY.md`](SECURITY.md).

## Support

spurlos is a hobby project. If it helps you, you can support it on [Ko-fi](https://ko-fi.com/mmohrx) or through [GitHub Sponsors](https://github.com/sponsors/mmohrx). The help (`spurlos --help`) links there in its last line too; the reports do not, they are yours.

## License

MIT, © 2026 [Martin Mohr](https://mohrwurm.de/en/projects/spurlos/)
