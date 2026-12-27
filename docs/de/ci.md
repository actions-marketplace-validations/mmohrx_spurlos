# In der CI

**Deutsch** · [English](../en/ci.md)

```
npx spurlos https://staging.firma.de || echo "neue Spuren"
```

Exit-Code `0` ohne roten Befund, `1` mit rotem Befund, `2`, wenn sich eine Seite nicht prüfen ließ, sie zwar antwortete, aber nach 30 Sekunden nicht fertig geladen war (dann gibt es einen Bericht, der sagt, dass er unvollständig ist), oder der Aufruf falsch war (unbekannte Option, ungültige URL, unbekannte Sprache, mehr als eines von `--json`, `--html`, `--pdf`, `--sarif`, eines davon mit mehreren `-o`, eine Baseline, die sich nicht lesen lässt, eine Anmeldung für Adressen auf verschiedenen Servern, etwas anderes als ein Hostname bei `--own`, etwas anderes als eine Zahl von 1 bis 10 bei `--pages`) oder sich eine Datei von `-o` nicht schreiben oder das PDF nicht erstellen ließ. Auch eine fehlende oder abgelehnte Anmeldung endet mit `2`, ebenso eine Seite, die den Aufruf mit `403` oder `429` abweist, und eine, die Chromium gar nicht öffnet, weil ihr Zertifikat ungültig ist oder ihr Server nur veraltete TLS-Versionen wie 1.0 und 1.1 anbietet; die Meldung sagt dann, woran es lag. Bei mehreren Adressen gilt der schlechteste Fall; die Berichte der Seiten, die sich prüfen ließen, schreibt spurlos trotzdem.

Mit `--json` kommt das vollständige Ergebnis als JSON: `scan` enthält die Rohdaten (alle Anfragen samt übertragener Größe und dem, was sie vom Besucher tragen, Cookies, Speicher, ausgelesene Fingerprinting-Werte und Browser-Zugriffe samt Skript, die Grundlagen der Barrierefreiheit, die Breite von Seite und Fenster, `mobile: true` bei `--mobile`, `gpc: true` bei `--gpc`, die Ladezeiten unter `timing`, unter `policy` die Adresse der Datenschutzerklärung und die Dienste, die sie nennt, Header, Zertifikat samt den Namen darin, Links, Formulare, eingebundene Dateien, die Hosts von `--own`, unter `cnames` die CNAME-Ketten der eigenen Subdomains), `results` je Prüfung ein Objekt mit `check` (`third-party`, `cookies`, `leaks`, `fingerprinting`, `access`, `legal`, `policy`, `https`, `headers`, `resources`, `forms`, `disclosure`, `indexing`, `mobile`, `accessibility`), `level` (`green`, `yellow`, `red`) und den Befunden, `note` den Hinweis auf die fehlende Rechtsberatung. Ein bekannter Dienst trägt den Sitz seines Anbieters als `country` (ISO-Code), wo `src/services.json` ihn kennt. Server und Cookies, die zur Seite zu gehören scheinen, tragen `own` mit dem Grund (`option`, `certificate`, `name`, `platform`). Ein per CNAME getarnter Tracker trägt unter `cname` den Server, zu dem das DNS führt. Bei `third-party` stehen unter `selfHosted` die bekannten Dienste, die auf der eigenen Seite laufen, unter `consentMode` der Stand von Google Consent Mode, unter `tcf` der des IAB TCF, unter `banner` der Knopf des Cookie-Banners, der zustimmt (`accept`), und der, der ablehnt (`reject`, fehlt, wenn es keinen gibt), unter `embeds` die Videos, Karten und Beiträge, die schon beim Laden als Rahmen eingebettet sind. `scan.banner` enthält die Texte aller Knöpfe, die spurlos im Banner gefunden hat, `scan.tcf` die Antwort seiner TCF-Schnittstelle. `scan.incomplete` gibt es nur, wenn die Seite nicht fertig lud, `scan.status` nur, wenn die Seite mit einem Fehler antwortete (ab 400). Bei mehreren Adressen oder mit `--pages` ist es eine Liste solcher Objekte; eine Unterseite trägt unter `subpage`, was auf ihr dazukommt. Mit `--gpc-diff` steht unter `gpc`, was Global Privacy Control ändert (`gone`, `stays`, `new`). Die roten Prüfungen etwa:

```
npx spurlos https://staging.firma.de --json | jq -r '.results[] | select(.level == "red") | .check'
```

## Nur neue Spuren melden

Eine Seite ist selten ganz grün. Damit die CI trotzdem anschlägt, wenn etwas dazukommt, etwa ein neuer Tracker oder ein neues Cookie, vergleicht `--baseline` mit einer früheren Ausgabe von `--json`:

```
npx spurlos https://www.firma.de --json -o spurlos-baseline.json   # einmal, dann ins Repository
npx spurlos https://www.firma.de --baseline spurlos-baseline.json
```

Der Bericht markiert dann jeden Befund, der neu ist oder schlechter als vorher, mit `[neu]` und listet, was weggefallen ist. Exit-Code `1` gibt es nur noch bei einem neuen roten Befund. Mit `--json` steht der Vergleich unter `compare` (`baseline`, `new`, `gone`, je Befund `key` und `level`). Die Seiten findet spurlos in der Baseline über ihre Adresse; prüfst du eine einzige Seite gegen eine Baseline mit einer einzigen, gehören die beiden zusammen (nicht mit `--pages`, dort entscheidet immer die Adresse). Eine Seite, die die Baseline nicht kennt, hat nur neue Befunde. Die Server eines bekannten Dienstes zählen dabei als ein Befund, mit dem Eintrag aus `src/services.json` als Schlüssel (`third-party nmrodam.com`): Manche Dienste nutzen bei jedem Aufruf eine neue Subdomain, und das ist nichts Neues.

## GitHub Action

```yaml
name: spurlos
on:
  schedule:
    - cron: "0 6 * * 1"   # jeden Montag
  workflow_dispatch:

jobs:
  spurlos:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: mmohrx/spurlos@main   # besser auf ein Release festgelegt: @vX.Y.Z
        with:
          url: https://www.firma.de
          baseline: spurlos-baseline.json
          lang: de
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: spurlos
          path: ${{ runner.temp }}/spurlos/
```

Die Action installiert spurlos und Chromium aus ihrem eigenen Stand, prüft und schreibt den Bericht in die Zusammenfassung des Laufs. Dazu legt sie `report.json`, `report.html`, `report.txt` und `report.sarif` in `$RUNNER_TEMP/spurlos/` ab; die Pfade stehen auch in den Ausgaben `json`, `html` und `sarif`, der Exit-Code in `exit-code`. Der Schritt schlägt fehl, wie es der Exit-Code sagt.

| Eingabe | |
|---|---|
| `url` | die Adresse, oder mehrere, getrennt durch Leerzeichen oder Zeilenumbrüche |
| `baseline` | eine frühere Ausgabe von `--json` im Repository |
| `watch` | die Merkdatei zum Beobachten einer Seite, siehe unten; nicht zusammen mit `baseline` |
| `lang` | `de` oder `en`; ohne Angabe gelten dieselben Regeln wie in der CLI, auf den Runnern von GitHub also Englisch |
| `auth` | `benutzer:passwort` für HTTP Basic Auth, am besten aus einem Secret: `${{ secrets.STAGING_AUTH }}` |
| `own` | eigene Server auf anderen Domains wie bei `--own`, getrennt durch Leerzeichen oder Zeilenumbrüche |
| `user-agent` | eigene Browserkennung für alle Aufrufe |
| `args` | weitere Optionen, etwa `--verbose`, `--mobile`, `--gpc` oder `--pages 5`, getrennt an Leerzeichen; ohne `--json`, `--html`, `--pdf` und `--sarif`, die Dateien gehen nach ihrer Endung |

## Eine Seite beobachten und nur von Änderungen hören

Dieser Workflow prüft einmal in der Woche und öffnet ein Issue, wenn etwas dazukam oder wegfiel, etwa ein neuer Tracker nach einem Plugin-Update. Kopier ihn nach `.github/workflows/spurlos.yml` und trag deine Adressen ein:

```yaml
name: spurlos
on:
  schedule:
    - cron: "0 6 * * 1"   # jeden Montag
  workflow_dispatch:

permissions:
  contents: write   # für die Merkdatei
  issues: write     # für das Issue

concurrency: spurlos

jobs:
  watch:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - id: spurlos
        uses: mmohrx/spurlos@main   # besser auf ein Release festgelegt: @vX.Y.Z
        with:
          url: |
            https://www.firma.de
            https://www.firma.de/kontakt
          watch: spurlos-state.json
          lang: de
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

Der erste Lauf merkt sich nur den Stand, in `spurlos-state.json`. Danach gilt:

- Findet ein Lauf eine Änderung, prüft spurlos gleich ein zweites Mal. Gemeldet wird nur, was beide Prüfungen zeigen: Seiten mit Werbung laden bei jedem Aufruf etwas anderes.
- Das Issue nennt, was neu oder schlechter und was weg ist, rote wie gelbe Befunde. Danach wird die Merkdatei erneuert, dieselbe Änderung kommt also nicht noch einmal. Befunde, die nur eine von zwei Prüfungen sah, sind dort mit `sometimes` markiert und werden nicht als weg gemeldet. Die Datei hat eine Zeile je Befund: `git log -p spurlos-state.json` ist der Verlauf der Seite.
- Der Schritt schlägt nicht wegen roter Befunde fehl, nur mit `2`, wenn sich eine Seite in keinem von zwei Versuchen prüfen ließ. Eine Fehlerseite und eine, die nicht fertig lud, zählen als nicht geprüft und ändern nichts am gemerkten Stand.
- Mit `--pages` in `args` zählen die Befunde der Unterseiten zu der Adresse, auf der sie gefunden wurden.

Bedenke: In einem öffentlichen Repository sind auch die Issues und die Merkdatei öffentlich. Ist der Branch geschützt, kann der letzte Schritt nicht pushen; dann käme das Issue bei jedem Lauf wieder. In öffentlichen Repositorys schaltet GitHub geplante Workflows nach 60 Tagen ohne Aktivität im Repository ab; vorher kommt eine Mail, und ein Klick schaltet sie wieder ein.

## GitHub Code Scanning

Mit `--sarif` (oder `-o bericht.sarif`) schreibt spurlos die Befunde als SARIF 2.1.0. Die Action legt die Datei ohnehin ab; hochgeladen erscheinen die Befunde im Reiter „Security“ des Repositorys, wo GitHub sie über die Läufe hinweg verfolgt:

```yaml
    permissions:
      security-events: write
    steps:
      - uses: actions/checkout@v5
      - id: spurlos
        uses: mmohrx/spurlos@main
        with:
          url: https://www.firma.de
      - if: always()
        uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: ${{ steps.spurlos.outputs.sarif }}
          category: spurlos
```

Jede Prüfung ist eine Regel (`third-party`, `cookies` …), jeder rote Befund ein Fehler (`error`), jeder gelbe eine Warnung (`warning`); grüne fehlen. Als Ort steht die Adresse der Seite, denn eine Datei im Repository gibt es dazu nicht. Unter `partialFingerprints` steht der Schlüssel des Befunds wie bei `--baseline`, mit der geprüften Adresse davor, damit derselbe Befund derselbe bleibt. Mit `--baseline` sagt `baselineState`, ob ein Befund neu ist (`new`) oder schon bekannt (`unchanged`).
