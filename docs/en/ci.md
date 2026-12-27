# In CI

[Deutsch](../de/ci.md) · **English**

```
npx spurlos https://staging.company.com --lang en || echo "new traces"
```

Exit code `0` without a red finding, `1` with one, `2` if a page could not be checked, answered but did not finish loading within 30 seconds (it still gets a report, which says it is incomplete), or the call was wrong (unknown option, invalid URL, unknown language, more than one of `--json`, `--html`, `--pdf`, `--sarif`, one of them with several `-o`, a baseline that cannot be read, a login for addresses on different servers, anything but a host name with `--own`, anything but a number from 1 to 10 with `--pages`) or a file of `-o` could not be written or the PDF could not be made. A missing or rejected login ends with `2` too, and so does a page that turns the request away with `403` or `429`, and one Chromium will not open at all because its certificate is invalid or its server offers only outdated TLS versions such as 1.0 and 1.1; the message then says why. With several addresses the worst case counts; spurlos still writes the reports of the pages it could check.

With `--json` you get the full result as JSON: `scan` holds the raw data (every request with its transferred size and what it carries of the visitor's, cookies, storage, fingerprinting reads and browser access with their script, the accessibility basics, the width of page and window, `mobile: true` with `--mobile`, `gpc: true` with `--gpc`, the load times under `timing`, under `policy` the address of the privacy policy and the services it names, headers, certificate with the names in it, links, forms, embedded files, the hosts of `--own`, the CNAME chains of the site's own subdomains under `cnames`), `results` one object per check with `check` (`third-party`, `cookies`, `leaks`, `fingerprinting`, `access`, `legal`, `policy`, `https`, `headers`, `resources`, `forms`, `disclosure`, `indexing`, `mobile`, `accessibility`), `level` (`green`, `yellow`, `red`) and the findings, `note` the note that this is not legal advice. A known service carries its provider's seat as `country` (ISO code) where `src/services.json` has it. Servers and cookies that seem to belong to the site carry `own` with the reason (`option`, `certificate`, `name`, `platform`), a tracker cloaked by CNAME carries as `cname` the server DNS leads to. Under `third-party`, `selfHosted` lists the known services running on the site itself, `consentMode` the state of Google Consent Mode, `tcf` that of the IAB TCF, `banner` the cookie banner's button that agrees (`accept`) and the one that refuses (`reject`, missing if there is none), `embeds` the videos, maps and posts embedded as a frame on load. `scan.banner` holds the texts of all buttons spurlos found in the banner, `scan.tcf` what its TCF interface answered. `scan.incomplete` is there only when the page did not finish loading, `scan.status` only when the page answered with an error (400 and up). With several addresses, or with `--pages`, it is a list of such objects; a subpage has under `subpage` what it adds. With `--gpc-diff`, `gpc` says what Global Privacy Control changes (`gone`, `stays`, `new`). The red checks, for example:

```
npx spurlos https://staging.company.com --json | jq -r '.results[] | select(.level == "red") | .check'
```

## Only report new traces

A site is rarely all green. To have CI still speak up when something is added, such as a new tracker or a new cookie, `--baseline` compares with an earlier output of `--json`:

```
npx spurlos https://www.company.com --json -o spurlos-baseline.json   # once, then into the repository
npx spurlos https://www.company.com --baseline spurlos-baseline.json
```

The report then marks every finding that is new or worse than before with `[new]` and lists what has gone. Exit code `1` comes only with a new red finding. With `--json` the comparison is under `compare` (`baseline`, `new`, `gone`, each finding with `key` and `level`). spurlos finds the pages in the baseline by their address; checking a single page against a baseline of a single page, the two belong together (not with `--pages`, where the address always decides). A page the baseline does not know has only new findings. The servers of a known service count as one finding, keyed by their entry in `src/services.json` (`third-party nmrodam.com`): some services pick a new subdomain on every visit, and that is nothing new.

## GitHub Action

```yaml
name: spurlos
on:
  schedule:
    - cron: "0 6 * * 1"   # every Monday
  workflow_dispatch:

jobs:
  spurlos:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: mmohrx/spurlos@main   # better pinned to a release: @vX.Y.Z
        with:
          url: https://www.company.com
          baseline: spurlos-baseline.json
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: spurlos
          path: ${{ runner.temp }}/spurlos/
```

The action installs spurlos and Chromium from its own checkout, checks, and writes the report into the run's summary. It also puts `report.json`, `report.html`, `report.txt` and `report.sarif` into `$RUNNER_TEMP/spurlos/`; the paths are in the outputs `json`, `html` and `sarif` too, the exit code in `exit-code`. The step fails as the exit code says.

| Input | |
|---|---|
| `url` | the address, or several, separated by spaces or new lines |
| `baseline` | an earlier output of `--json` in the repository |
| `watch` | the state file for watching a site, see below; not together with `baseline` |
| `lang` | `de` or `en`; without it the same rules as on the command line apply, so English on GitHub's runners |
| `auth` | `user:password` for HTTP basic auth, best from a secret: `${{ secrets.STAGING_AUTH }}` |
| `own` | own servers on other domains as with `--own`, separated by spaces or new lines |
| `user-agent` | your own user agent for every request |
| `args` | further options, such as `--verbose`, `--mobile`, `--gpc` or `--pages 5`, split at spaces; no `--json`, `--html`, `--pdf` or `--sarif`, the files go by their extension |

## Watch a site and hear only of changes

This workflow checks once a week and opens an issue when something was added or went away, such as a new tracker after a plugin update. Copy it to `.github/workflows/spurlos.yml` and enter your addresses:

```yaml
name: spurlos
on:
  schedule:
    - cron: "0 6 * * 1"   # every Monday
  workflow_dispatch:

permissions:
  contents: write   # to commit the state file
  issues: write     # to open the issue

concurrency: spurlos

jobs:
  watch:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - id: spurlos
        uses: mmohrx/spurlos@main   # better pinned to a release: @vX.Y.Z
        with:
          url: |
            https://www.company.com
            https://www.company.com/contact
          watch: spurlos-state.json
          lang: en
      - if: ${{ !cancelled() && steps.spurlos.outputs.changed == 'true' }}
        run: gh issue create --title "$TITLE" --body-file "$ISSUE"
        env:
          GH_TOKEN: ${{ github.token }}
          TITLE: ${{ steps.spurlos.outputs.title }}
          ISSUE: ${{ steps.spurlos.outputs.issue }}
      - if: ${{ !cancelled() }}
        run: |
          [ -f spurlos-state.json ] || exit 0
          git add spurlos-state.json
          git diff --cached --quiet && exit 0
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git commit -m "Update spurlos state"
          git push
```

The first run only notes how things are, in `spurlos-state.json`. After that:

- If a run finds a change, spurlos checks a second time right away. Only what both checks show is reported: pages with ads load something else on every visit.
- The issue lists what is new or worse and what is gone, red and yellow findings alike. Then the state file is updated, so the same change is not reported again. Findings that only one of two checks saw are marked `sometimes` there, and are not reported as gone. The file has one line per finding: `git log -p spurlos-state.json` is the history of the site.
- The step does not fail because of red findings, only with `2` if a page could not be checked in either of two attempts. An error page and one that did not finish loading count as not checked, and change nothing in the state.
- With `--pages` in `args`, the findings of the subpages count for the address they were found on.

Mind that in a public repository the issues and the state file are public too. If the branch is protected, the last step cannot push; then the issue would come again on every run. GitHub turns off scheduled workflows in public repositories after 60 days without activity in the repository; it sends a mail before, and one click turns them on again.

## GitHub code scanning

With `--sarif` (or `-o report.sarif`), spurlos writes the findings as SARIF 2.1.0. The action stores the file anyway; uploaded, the findings appear in the repository's “Security” tab, where GitHub follows them across runs:

```yaml
    permissions:
      security-events: write
    steps:
      - uses: actions/checkout@v5
      - id: spurlos
        uses: mmohrx/spurlos@main
        with:
          url: https://www.company.com
      - if: always()
        uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: ${{ steps.spurlos.outputs.sarif }}
          category: spurlos
```

Each check is a rule (`third-party`, `cookies` …), each red finding an error (`error`), each yellow one a warning (`warning`); green ones are left out. The location is the address of the page, as there is no file in the repository for it. Under `partialFingerprints` is the finding's key as with `--baseline`, with the address checked in front, so the same finding stays the same. With `--baseline`, `baselineState` says whether a finding is new (`new`) or known already (`unchanged`).
