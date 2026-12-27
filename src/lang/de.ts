import type { PagesNote } from '../pages.ts'
import type { AccessApi, FingerprintApi, Step } from '../scan.ts'
import type { AccessibilityProblem, FormFinding, Leak, MobileProblem, HttpRedirect, LegalKind, Level, OwnReason, ResourceFinding, Result } from '../checks.ts'
import { AUTH_REJECTED, AUTH_REQUIRED, browserMissing, LOAD_TIMEOUT_MS, NO_RESPONSE, REFUSED, SCAN_TIMEOUT_MS, TIMED_OUT } from '../scan.ts'
import { plural } from './plural.ts'

// The reference language: its shape is the type every other language has to fill (Messages below).
// Deutsch mit „du“, Anführungszeichen als Paar „…“.

const de = {
  usage: (langs: string) => `spurlos <url> [<url> …] [--lang ${langs}] [--verbose] [--json | --html | --pdf | --sarif]
        [-o <datei> …] [--baseline <datei>] [--auth <benutzer:passwort>]
        [--user-agent <kennung>] [--own <host> …] [--mobile] [--gpc]
        [--gpc-diff] [--pages <n>]
spurlos mcp [--lang ${langs}] [--user-agent <kennung>]
spurlos install-browser

Ruft die Seite wie ein neuer Besucher auf, der nichts anklickt, und zeigt,
welche fremden Server dabei angefragt und welche Cookies gesetzt werden.
Mehrere Adressen prüft spurlos nacheinander, mit je einem Bericht.

  --lang        Sprache: ${langs}. Ohne Angabe gilt SPURLOS_LANG, dann
                die Sprache des Systems (LC_ALL, LC_MESSAGES, LANG), sonst en
  --verbose     Details auch zu den grünen Prüfungen
  --json        Ergebnis als JSON statt als Text
  --html        Bericht als HTML-Seite, etwa: spurlos <url> --html > bericht.html
  --pdf         Bericht als PDF, etwa: spurlos <url> --pdf > bericht.pdf
  --sarif       Befunde als SARIF, etwa für GitHub Code Scanning
  -o, --output  in eine Datei statt auf die Ausgabe, das Format nach der
                Endung (.pdf, .html, .json, .sarif, sonst Text): -o bericht.pdf;
                mehrmals für mehrere Formate aus einem Lauf, dann ohne
                --json, --html, --pdf und --sarif
  --baseline    mit einer früheren Ausgabe von --json vergleichen: Der
                Bericht markiert neue Befunde, Exit-Code 1 nur bei neuen
                roten Befunden
  --auth        Anmeldung per HTTP Basic Auth, nur an die geprüfte Adresse;
                besser über SPURLOS_AUTH, dann steht das Passwort nicht in
                der Shell-Historie
  --user-agent  eigene Browserkennung für alle Aufrufe
  --own         Server, die zur Seite gehören, etwa ihr CDN, samt
                Subdomains: --own cdn-firma.net; mehrmals oder mit Komma.
                Sie sind dann gelb statt rot
  --mobile      die Seite als Smartphone aufrufen: Bildschirm, Touch und
                Kennung von Chrome auf Android
  --gpc         mit Global Privacy Control aufrufen (Sec-GPC: 1), dem
                Signal gegen Verkauf und Weitergabe der Daten
  --gpc-diff    die Seite je zweimal ohne und mit Global Privacy Control
                aufrufen und zeigen, was mit dem Signal wegfällt
  --pages       bis zu so viele Seiten prüfen, höchstens 10: die angegebene
                und Unterseiten, auf die sie verlinkt, mit je einem Bericht
  --help        diese Hilfe

spurlos mcp startet einen MCP-Server über stdio: Ein KI-Assistent kann
damit selbst Seiten prüfen lassen, Einrichtung im README.

spurlos install-browser lädt den Browser, mit dem spurlos Seiten öffnet:
einmal vor der ersten Prüfung und wieder, wenn ein Update danach fragt.

Exit-Code: 0 ohne roten Befund, 1 mit rotem Befund, 2 bei einem Fehler.
Mit --baseline zählen nur neue rote Befunde.

Hilft dir spurlos? https://ko-fi.com/mmohrx`,
  disclaimer: 'Technische Vorprüfung – keine Rechtsberatung und keine Aussage darüber, ob die Seite DSGVO-konform ist.',
  openedAs: (url: string) => `aufgerufen als ${url}`,
  errorPage: (status: number) => `Achtung: Die Seite antwortet mit Status ${status}. Geprüft ist ihre Fehlerseite, nicht das, was dort stehen soll.`,
  incomplete: `Achtung: Die Seite war nach ${LOAD_TIMEOUT_MS / 1000} Sekunden nicht fertig geladen. Geprüft ist nur, was bis dahin kam: Server, Cookies und andere Befunde können fehlen, auch bei grünen Prüfungen.`,
  incompleteScan: (url: string) => `${url} lud nicht fertig, der Bericht ist unvollständig.`,
  asPhone: 'als Smartphone aufgerufen (--mobile)',
  withGpc: 'mit Global Privacy Control aufgerufen (--gpc)',
  unknownLang: (from: string, value: string, langs: string) => `${from} kennt nur ${langs}, nicht ${value}.`,
  invalidUrl: (arg: string) => `${arg} ist keine gültige Adresse.`,
  oneFormat: '--json, --html, --pdf und --sarif gehen nur einzeln.',
  formatWithOutputs: 'Mit mehreren -o entscheidet die Endung jeder Datei über ihr Format, ohne --json, --html, --pdf oder --sarif.',
  authOneOrigin: '--auth und SPURLOS_AUTH gelten nur für eine Adresse (Schema, Host, Port); mehrere Adressen müssen sie teilen.',
  pdfToTerminal: 'Das PDF gehört in eine Datei, nicht ins Terminal: spurlos <url> -o bericht.pdf',
  written: (file: string) => `Bericht in ${file} geschrieben.`,
  cannotWrite: (file: string, reason: string) => `${file} ließ sich nicht schreiben: ${reason}`,
  pdfFailed: (reason: string) => `Das PDF ließ sich nicht erstellen: ${reason}`,
  mcpOnly: (flags: string) => `spurlos mcp nimmt nur --lang und --user-agent, nicht ${flags}.`,
  installOnly: 'spurlos install-browser nimmt nichts außer --lang.',
  browserReady: 'Der Browser ist bereit. Jetzt: spurlos <url>',
  browserFailed: 'Der Browser ließ sich nicht installieren. Was schiefging, steht darüber.',
  notBoolean: (name: string) => `${name} ist true oder false.`,
  urlMissing: 'url fehlt: die Adresse der Seite als Text, etwa firma.de.',
  unknownFormat: (value: string) => `format kennt nur text und json, nicht ${value}.`,
  checkedAt: (date: string) => `geprüft am ${date}`,
  load: (n: number, size: string, foreign: number, foreignSize: string) =>
    `beim Aufruf ${plural(n, 'Anfrage', 'Anfragen')}, ${size}; ${foreign ? `davon ${foreign} mit ${foreignSize} an andere Domains` : 'keine an andere Domains'}`,
  timing: (paint: string | undefined, idle: string) => `${paint ? `erster Inhalt nach ${paint}, ` : ''}alles geladen nach ${idle}`,
  failed: (url: string, reason: string) =>
    `${url} ließ sich nicht prüfen: ${
      reason === NO_RESPONSE ? 'keine Antwort'
      : browserMissing(reason) ? 'Der Browser fehlt, oder ein Update von spurlos braucht einen neueren. So lädst du ihn: spurlos install-browser (mit npx: npx spurlos install-browser)'
      : reason === AUTH_REQUIRED ? 'Die Seite verlangt eine Anmeldung. --auth oder SPURLOS_AUTH gilt nur für genau die angegebene Adresse (Schema, Host, Port).'
      : reason === AUTH_REJECTED ? 'Die Anmeldung wurde abgelehnt.'
      : reason === TIMED_OUT ? `Die Prüfung dauerte länger als ${SCAN_TIMEOUT_MS / 60_000} Minuten und wurde abgebrochen. Oft blockiert die Seite dann ihre eigene Darstellung, etwa mit einem Skript, das nicht endet.`
      : /^page\.goto: Timeout \d+ms exceeded/.test(reason) ? `keine Antwort nach ${Number(/(\d+)ms/.exec(reason)?.[1]) / 1000} Sekunden`
      : /net::ERR_SSL_VERSION_OR_CIPHER_MISMATCH/.test(reason) ? 'Der Server bietet keine TLS-Version und Verschlüsselung an, die aktuelle Browser annehmen, oft nur das veraltete TLS 1.0 oder 1.1. Besucher bekommen eine Fehlerseite.'
      : /net::ERR_SSL_/.test(reason) ? `Der Server bricht die verschlüsselte Verbindung ab (${/ERR_SSL_\w+/.exec(reason)?.[0]}). Besucher bekommen eine Fehlerseite.`
      : /net::ERR_CERT_/.test(reason) ? `Das Zertifikat ist ungültig (${/ERR_CERT_\w+/.exec(reason)?.[0]}). Browser zeigen Besuchern eine Warnung statt der Seite.`
      : reason.startsWith(`${REFUSED} `) ? `Die Seite hat den Aufruf mit Status ${reason.slice(REFUSED.length + 1)} abgewiesen, oft wegen eines Bot-Schutzes. Ihre Fehlerseite sagt nichts darüber, was Besucher bekommen. Ist es deine Seite, lass spurlos im Bot-Schutz zu.`
      : reason
    }`,
  gpcDiffAlone: '--gpc-diff ruft die Seite selbst ohne und mit GPC auf und geht nicht zusammen mit --gpc oder --pages.',
  gpcVisits: 'zum Vergleich ohne und mit GPC',
  gpcFailed: (url: string, reason: string) => `${url} ließ sich nicht mit und ohne GPC vergleichen: ${reason}`,
  gpcDiff: (gone: number, stays: number, fresh: number) =>
    !gone && !stays && !fresh ? 'Mit Global Privacy Control: kein Unterschied, auch ohne das Signal gibt es keine Befunde zum Tracking.'
    : !gone && !fresh ? `Mit Global Privacy Control: kein Unterschied, ${stays === 1 ? 'der eine Befund zum Tracking bleibt' : `alle ${stays} Befunde zum Tracking bleiben`}.`
    : `Mit Global Privacy Control: ${plural(gone, 'Befund', 'Befunde')} zum Tracking weniger, ${stays} ${stays === 1 ? 'bleibt' : 'bleiben'}, ${fresh} neu.`,
  gpcGone: 'fällt mit GPC weg',
  gpcFresh: 'nur mit GPC',
  invalidPages: (value: string, max: number) => `--pages braucht eine Zahl von 1 bis ${max}, nicht ${value}.`,
  skipped: (url: string, reason: string) => `${url} ausgelassen, keine Unterseite zum Prüfen: ${reason}`,
  pagesNote: (n: PagesNote) =>
    n.kind === 'away' ? `leitet um auf ${n.to}, einen anderen Server.`
    : n.kind === 'known' ? `führt zu ${n.to}, das ist schon geprüft.`
    : n.kind === 'status' ? `antwortet mit Status ${n.status}.`
    : n.kind === 'few' ? `${n.url} verlinkt nur ${plural(n.found, 'passende Unterseite', 'passende Unterseiten')}, gefragt waren ${n.wanted}.`
    : `${n.url} leitet um auf ${n.to}. Die Anmeldung gilt dort nicht, deshalb prüft spurlos keine Unterseiten.`,
  isDownload: 'ist ein Download.',
  needsLogin: 'verlangt eine Anmeldung.',
  turnsAway: (status: string) => `weist den Aufruf mit Status ${status} ab.`,
  authFormat: '--auth und SPURLOS_AUTH brauchen benutzer:passwort.',
  invalidOwn: (value: string) => `--own braucht einen Hostnamen wie cdn.firma.de, nicht ${value}.`,
  authOverHttp: 'Die Adresse ist http://, das Passwort geht unverschlüsselt an den Server.',
  cannotRead: (file: string, reason: string) => `${file} ließ sich nicht lesen: ${reason}`,
  notBaseline: (file: string) => `${file} ist keine Ausgabe von spurlos --json.`,
  compared: (file: string, fresh: number, gone: number) => `verglichen mit ${file}: ${fresh} neu, ${gone} weg`,
  subpageOf: (url: string, n: number) => `Unterseite von ${url}: ${n ? `${plural(n, 'Befund', 'Befunde')} mehr oder schwerer als dort` : 'keine Befunde über die dort hinaus'}`,
  additional: 'zusätzlich',
  overview: (url: string, n: number) => `Übersicht: ${url} und ${plural(n, 'Unterseite', 'Unterseiten')}`,
  adds: (names: string[], more: number) => (names.length ? `zusätzlich ${names.join(', ')}${more ? ` und ${more} weitere` : ''}` : 'nichts zusätzlich'),
  incompleteShort: 'nicht fertig geladen',
  // the action's watch: its issue and its log
  watch: {
    title: (hosts: string, fresh: number, gone: number) => `spurlos: ${fresh} neu, ${gone} weg auf ${hosts}`,
    fresh: 'Neu oder schlechter als vorher',
    gone: 'Weg',
    morePages: (n: number) => `Dazu ${plural(n, 'weitere Seite', 'weitere Seiten')} mit Änderungen, zu sehen in der Merkdatei.`,
    updated: (from: string, to: string) => `spurlos selbst ist seit dem letzten Stand neuer (${from} → ${to}). Manches hier kann daher kommen, dass es mehr erkennt, nicht von der Seite.`,
    twice: 'Gemeldet wird nur, was zwei Prüfungen hintereinander zeigten. Der neue Stand ist gemerkt, dieselbe Änderung meldet spurlos nicht noch einmal.',
    broken: (file: string) => `${file} ist keine Merkdatei von spurlos. Lösch sie, dann fängt spurlos neu an.`,
    again: 'Es wird ein zweites Mal geprüft, denn nur was beide Male auftaucht, zählt.',
    started: (url: string) => `${url} ist neu in der Merkdatei. Ab jetzt meldet spurlos Änderungen.`,
    open: (url: string) => `${url} zeigte eine Änderung, ließ sich aber kein zweites Mal prüfen. Der nächste Lauf sieht wieder nach.`,
    nothing: 'Nichts Neues zu melden.',
  },
  stepsTitle: 'Was du tun kannst',
  stepsMore: (n: number) => `${n === 1 ? 'Ein weiterer Punkt steht' : `${n} weitere Punkte stehen`} unten bei den Prüfungen.`,
  others: (n: number) => `${n} weitere`,
  saved: { servers: (n: number) => `${n} Server`, cookies: (n: number) => plural(n, 'Cookie', 'Cookies'), storage: (n: number) => plural(n, 'Eintrag im Browser-Speicher', 'Einträge im Browser-Speicher') },
  // names and saved come as lists in words: "Google Fonts und jsDelivr", "2 Server und 1 Cookie"
  steps: {
    https: 'Die Seite über HTTPS ausliefern',
    certificate: 'Das Zertifikat erneuern',
    redirect: 'http:// auf https:// weiterleiten',
    'consent-signal': 'Zustimmung erst melden, wenn jemand im Cookie-Banner zugestimmt hat',
    email: 'Keine E-Mail-Adresse in die Adresse der Seite schreiben, sie geht sonst an fremde Server',
    banner: 'Im Cookie-Banner auch einen Knopf zum Ablehnen auf der ersten Ebene zeigen',
    noindex: 'noindex entfernen, wenn Suchmaschinen die Seite finden sollen',
    access: 'Erst nach einem Klick nach Standort, Kamera, Mikrofon oder Benachrichtigungen fragen',
    mobile: 'Die Seite an schmale Bildschirme anpassen',
    forms: (n: number) => `${n === 1 ? 'Ein Formular' : `${n} Formulare`} über https senden lassen`,
    insecure: (n: number) => `${plural(n, 'Datei', 'Dateien')} über https statt http einbinden`,
    cookies: (n: number) => `${plural(n, 'Cookie', 'Cookies')} mit Secure oder HttpOnly schützen`,
    versions: (n: number) => `${plural(n, 'Versionsnummer', 'Versionsnummern')} abschalten`,
    accessibility: (n: number) => `${plural(n, 'Grundlage', 'Grundlagen')} der Barrierefreiheit nachholen`,
    link: (pages: string) => `Auf der Seite verlinken: ${pages}`,
    reach: (pages: string) => `Den Link reparieren: ${pages}`,
    trackers: (names: string, saved: string) => `Erst nach der Zustimmung laden: ${names} (${saved} weniger)`,
    'self-host': (names: string, saved: string) => `Vom eigenen Server ausliefern: ${names} (${saved} weniger)`,
    embeds: (names: string, saved: string) => `Erst nach einem Klick laden: ${names} (${saved} weniger)`,
    captcha: (names: string, saved: string) => `Erst mit dem Formular laden: ${names} (${saved} weniger)`,
    review: (names: string, saved: string) => `Prüfen, ob die Seite das braucht: ${names} (${saved})`,
    'foreign-cookies': (names: string) => `Prüfen, ob die Seite diese Cookies braucht: ${names}`,
    headers: (names: string) => `Sicherheits-Header setzen: ${names}`,
    policy: (names: string) => `Mit der Datenschutzerklärung abgleichen, dort nicht gefunden: ${names}`,
  },
  isNew: 'neu',
  gone: 'weg',
  shotAlt: 'Bildschirmfoto der Seite beim ersten Aufruf',
  shotCaption: 'So sah die Seite beim ersten Aufruf aus, bevor jemand etwas anklickte.',
  title: {
    'third-party': 'Fremde Server',
    cookies: 'Cookies und Speicher',
    leaks: 'Weitergegebene Daten',
    fingerprinting: 'Fingerprinting',
    access: 'Browser-Zugriffe',
    mobile: 'Mobil',
    accessibility: 'Barrierefreiheit',
    legal: 'Impressum und Datenschutz',
    policy: 'Datenschutzerklärung',
    https: 'HTTPS',
    headers: 'Sicherheits-Header',
    forms: 'Formulare',
    disclosure: 'Verratene Details',
    indexing: 'Suchmaschinen',
    resources: 'Eingebundene Dateien',
  } satisfies Record<Result['check'], string>,
  summary: {
    red: (n: number) => plural(n, 'Mangel', 'Mängel'),
    yellow: (n: number) => plural(n, 'Hinweis', 'Hinweise'),
    green: (n: number) => `${n} in Ordnung`,
  } satisfies Record<Level, (n: number) => string>,
  none: 'keine',
  verbose: 'Details auch zu den grünen Prüfungen: --verbose',
  quote: (s: string) => `„${s}“`,
  unsettled: 'Hinweis: Die Seite lud noch nach, als die Messung endete. Später geladene Anfragen fehlen hier womöglich.',

  thirdPartyNone: 'Beim Aufruf ging keine Anfrage an einen anderen Server.',
  thirdParty: 'Jeder davon erfährt beim Aufruf die IP-Adresse des Besuchers, noch bevor er etwas anklickt.',
  requests: (n: number) => plural(n, 'Anfrage', 'Anfragen'),
  afterMove: 'erst nach der ersten Bewegung',
  afterMoveNote: '„Erst nach der ersten Bewegung“ kam, als spurlos die Maus bewegte und scrollte, ohne zu klicken. Optimierungen wie WP Rocket halten Skripte bis dahin zurück; jeder echte Besucher löst sie aus, lange bevor er im Cookie-Banner etwas wählt.',
  cname: (target: string) => `getarnt per CNAME auf ${target}`,
  cnameNote:
    '„Getarnt per CNAME“ heißt: Der Name gehört zur Domain der Seite, führt laut DNS aber zum Server des genannten Dienstes. Der erfährt die IP-Adresse wie jeder fremde Server und bekommt dazu die Cookies, die für die ganze Domain gelten. Browser und viele Blocker halten ihn für einen Teil der Seite.',
  preconnectOnly: 'nur preconnect, keine Anfrage',
  preconnectNote: 'Mit preconnect baut der Browser die Verbindung schon vorab auf; der Server erfährt die IP-Adresse dabei, auch wenn keine Anfrage folgt. Wird er nicht gebraucht, gehört der Hinweis weg.',
  thirdPartyHint: {
    fonts: 'Schriften lassen sich vom eigenen Server ausliefern, dann geht dafür keine Anfrage nach außen.',
    cdn: 'Bibliotheken von einem CDN lassen sich ebenso vom eigenen Server ausliefern.',
    consent: 'Den Cookie-Banner braucht die Seite, bevor jemand zustimmen kann. Es gibt auch Banner zum Selbsthosten, dann geht dafür keine Anfrage nach außen.',
    captcha: 'Ein Captcha lässt sich so einbinden, dass es erst mit dem Formular lädt, nicht auf jeder Seite.',
    embed: 'Videos, Karten, Chats und Beiträge aus sozialen Netzwerken lassen sich so einbinden, dass sie erst nach einem Klick laden.',
    tracking: 'Tracker lassen sich so einbinden, dass sie erst laden, wenn jemand im Cookie-Banner zustimmt.',
    tagManager: 'Ein Tag Manager lässt sich so einstellen, dass er Tracker erst nach der Zustimmung startet. Ganz ohne Anfrage an seinen Anbieter geht es nur, wenn er selbst erst nach der Zustimmung lädt.',
  },
  selfHosted: (names: string) => `Auf eigenen Servern erkannt: ${names}. Die IP-Adresse bleibt dabei bei der Seite.`,
  consentFound: (names: string) => `Cookie-Banner erkannt: ${names}.`,
  consentButTrackers: 'Die Tracker oben laden trotzdem schon, bevor jemand im Banner etwas wählt.',
  consentButTagManager:
    'Vor jeder Wahl im Banner lädt schon ein Tag Manager. Er zählt selbst nichts mit, startet aber Tracker, sobald die Seite es so einstellt, und sein Anbieter erfährt beim Laden die IP-Adresse.',
  consentNone: 'Keinen bekannten Cookie-Banner erkannt.',
  sessionReplay: (names: string) =>
    `Sitzungsaufzeichnung: ${names}. Solche Dienste zeichnen Mausbewegungen, Klicks und Scrollen auf, je nach Einstellung auch, was jemand in Formularfelder tippt, und spielen den Besuch später wie ein Video ab.`,
  bannerLabel: 'Cookie-Banner',
  bannerReject: (text: string) => `Ablehnen auf der ersten Ebene: „${text}“`,
  bannerNoReject: (text: string) => `„${text}“ auf der ersten Ebene, kein Knopf zum Ablehnen`,
  bannerNoRejectNote:
    'Der Banner zeigt ohne Klick einen Knopf zum Zustimmen, aber keinen zum Ablehnen; der steckt dann meist hinter „Einstellungen“ oder einem Link. spurlos erkennt die Knöpfe an ihren Wörtern und klickt keinen an. Heißt der Knopf anders, prüf es selbst.',
  embedded: (names: string) =>
    `Ohne Klick eingebettet: ${names}. Der Rahmen lädt mit der Seite, und der Anbieter erfährt die IP-Adresse, bevor jemand den Inhalt sehen will.`,
  embeddedNoCookie: 'youtube-nocookie.com setzt laut YouTube erst Cookies, wenn das Video abgespielt wird. Die IP-Adresse erfährt YouTube beim Laden trotzdem.',
  country: (code: string) => new Intl.DisplayNames(['de'], { type: 'region' }).of(code) ?? code,
  abroad: (names: string) =>
    `Anbieter mit Sitz außerhalb von EU und EWR – ${names}. Gemeint ist der Sitz des Unternehmens, nicht der Standort seiner Server.`,
  consentModeGranted: (ads: boolean, analytics: boolean) => `meldet Google Zustimmung zu ${ads && analytics ? 'Werbung und Analyse' : ads ? 'Werbung' : 'Analyse'}, bevor jemand etwas gewählt hat`,
  consentModeGrantedNote: 'Google Consent Mode sagt den Google-Tags, ob der Besucher zugestimmt hat. Steht es vorab auf „granted“, setzen sie Cookies und nutzen die Daten, als hätte er zugestimmt. Üblich ist „denied“, bis der Cookie-Banner die Wahl meldet.',
  consentModeDenied: (gcs: string) => `Google Consent Mode meldet Werbung und Analyse als abgelehnt (gcs=${gcs}). Die Google-Tags senden trotzdem schon, ohne Cookies, und erfahren dabei die IP-Adresse.`,
  tcfGranted: (purposes: number[]) => `meldet Zustimmung zu ${plural(purposes.length, 'Zweck', 'Zwecken')} (${purposes.join(', ')}), bevor jemand etwas gewählt hat`,
  tcfGrantedNote: 'Über das TCF des Werbeverbands IAB erfahren Werbe-Server, welchen Zwecken der Besucher zugestimmt hat; Zweck 1 ist das Speichern auf dem Gerät. Steht dort vorab Zustimmung, behandeln sie ihn, als hätte er zugestimmt. Üblich ist keine, bis der Cookie-Banner die Wahl meldet.',
  tcfOpen: 'antwortet nicht, der gemeldete Stand bleibt offen',
  tcfOpenNote: 'Der Cookie-Banner hat eine Schnittstelle nach dem IAB TCF, sie gab aber keine Antwort. Ob er vorab Zustimmung meldet, ließ sich so nicht prüfen; oft lädt der Banner nur langsam oder gar nicht, oder er läuft ohne das TCF und lässt nur den Platzhalter der Schnittstelle stehen.',
  unresolved: (n: number) => `CNAME von ${plural(n, 'Subdomain', 'Subdomains')} nicht zu klären`,
  unresolvedNote: 'Das DNS gab zu diesen Subdomains keine Antwort. Hier zählen sie zur Seite, es könnte sich aber ein Tracker per CNAME dahinter tarnen. Prüf es noch einmal, etwa ohne VPN oder in einem anderen Netz.',
  tcfDenied: 'Über das IAB TCF meldet die Seite vor jeder Wahl keine Zustimmung.',
  tcfNotApplied: 'Über das IAB TCF meldet der Cookie-Banner, die DSGVO gelte für diesen Besuch nicht. Oft richtet er sich nach dem Land der IP-Adresse; prüf dann von einem Anschluss in der EU aus.',
  ownBy: {
    option: 'gehört laut --own zur Seite',
    certificate: 'gehört laut Zertifikat zur Seite',
    name: 'gehört dem Namen nach zur Seite',
    platform: 'gehört zum Hoster der Seite',
  } satisfies Record<OwnReason, string>,
  platformNote: (name: string) =>
    `Die Seite läuft auf ${name}. Dessen Server sind gelb statt rot: Sie liefern die Seite ohnehin aus und kennen die IP-Adresse damit schon. Apps und Tracker auf der Seite zählen trotzdem.`,
  ownNote:
    'Gelb statt rot, wo ein Server zur Seite zu gehören scheint. Die IP-Adresse geht trotzdem an einen anderen Host; betreibt ihn ein Dienstleister, erfährt auch der sie. Eigene Server nennst du mit --own.',

  cookiesNone: 'nichts gesetzt',
  cookies: (c: number, s: number) => `${plural(c, 'Cookie', 'Cookies')}, ${plural(s, 'Eintrag', 'Einträge')} im Browser-Speicher`,
  cookiesBefore: 'Gesetzt beim ersten Aufruf, bevor jemand etwas anklickt.',
  cookieOwn: 'eigen',
  cookieForeign: 'fremd',
  session: 'bis Sitzungsende',
  underADay: 'unter 1 Tag',
  days: (n: number) => plural(n, 'Tag', 'Tage'),
  cookiesReview: 'Keine bekannten Tracker. Prüfe bei den gelb markierten Einträgen, ob sie technisch nötig sind.',
  unknown: 'unbekannt',
  cookieMissing: (attrs: string[]) => `ohne ${attrs.join(' und ')}`,
  cookieLong: 'länger als 13 Monate',
  cookieLongNote: 'Länger als 13 Monate muss sich kaum ein Cookie halten; Chrome kürzt jede Laufzeit ohnehin auf 400 Tage. Bei Trackern wiegt das schwerer, weil sie den Besucher so über lange Zeit wiedererkennen.',
  cookieSameSiteNote: 'SameSite=None: Der Browser schickt das Cookie auch mit, wenn andere Seiten die Seite einbetten oder Anfragen an sie stellen. Braucht es das nicht, ist SameSite=Lax die bessere Wahl.',
  cookieMissingNote: 'Secure: Das Cookie geht auch über unverschlüsseltes http. HttpOnly: Skripte auf der Seite können die Sitzung auslesen.',
  disclosureNone: 'Weder Header noch Seite nennen die Software dahinter.',
  disclosure: (versions: number) => (versions ? `${plural(versions, 'Angabe', 'Angaben')} mit Versionsnummer` : 'nur Namen, keine Versionen'),
  disclosureWhy: 'Mit der Versionsnummer lässt sich gezielt nach bekannten Lücken suchen.',
  disclosureHint: 'Versionsnummern lassen sich meist abschalten, etwa mit expose_php = Off in PHP oder server_tokens off in nginx.',
  indexingOk: 'dürfen die Seite aufnehmen',
  indexingNo: 'sollen die Seite nicht aufnehmen (noindex)',
  indexingNone: 'Weder X-Robots-Tag noch <meta name="robots"> sagen noindex.',
  indexingWhy: 'Mit noindex nehmen Suchmaschinen die Seite nicht auf. Gewollt auf einer Staging-Seite, auf einer öffentlichen meist ein Überbleibsel aus der Zeit vor dem Livegang.',
  leakNone: 'In den Anfragen an fremde Server steht keine E-Mail-Adresse, kein Wert aus der Adresse der Seite und keine ID aus dem Cookie eines anderen Servers.',
  leakEmail: 'bekommt eine E-Mail-Adresse',
  leakQuery: (param: string) => `bekommt den Wert von ${param} aus der Adresse`,
  leakId: (cookie: string, from: string) => `bekommt die ID aus dem Cookie ${cookie} von ${from}`,
  leakNote: {
    email: 'Steht eine E-Mail-Adresse in der Adresse der Seite, etwa auf einer Danke-Seite nach der Anmeldung, schicken Analytics und Pixel sie mit der Seitenadresse weiter. Besser gehört sie gar nicht in die Adresse.',
    id: 'Werbe-Server tauschen so ihre IDs für denselben Besucher aus (Cookie-Sync) und führen ihre Profile zusammen, noch bevor er etwas anklickt.',
    query: 'Werte aus der Adresse der Seite gehen mit ihr an die fremden Server, etwa als Seitenadresse an Analytics. Steht darin ein Token, ein Name oder eine Bestellnummer, erfahren sie den mit.',
  } satisfies Record<Leak['what'], string>,
  fingerprintNone: 'Kein Skript las Canvas, Grafikkarte, Audio oder die IP-Adresse über WebRTC so aus, wie es Fingerprinting tut.',
  fingerprintApi: {
    canvas: 'liest ein Canvas mit Text aus',
    webgl: 'liest die Grafikkarte über WebGL aus',
    audio: 'rechnet Audio im OfflineAudioContext',
    webrtc: 'fragt über WebRTC nach der IP-Adresse',
  } satisfies Record<FingerprintApi, string>,
  fingerprintWhy: 'Aus solchen Werten lässt sich ein Merkmal bilden, das den Browser auch ohne Cookie wiedererkennt, noch bevor jemand etwas anklickt.',
  fingerprintYellow: 'Gelb bei Captchas und eigenen Skripten: Bot- und Betrugserkennung lesen solche Werte auch. Prüfe, wozu das Skript sie braucht.',
  accessNone: 'Kein Skript fragte nach Standort, Kamera, Mikrofon oder Benachrichtigungen, keines registrierte einen Service Worker.',
  accessWorkerOnly: 'nur ein Service Worker',
  accessApi: {
    notifications: 'fragt, ob es Benachrichtigungen schicken darf',
    push: 'abonniert Push-Nachrichten',
    geolocation: 'fragt nach dem Standort',
    camera: 'fragt nach der Kamera',
    microphone: 'fragt nach dem Mikrofon',
    'service-worker': 'registriert einen Service Worker',
  } satisfies Record<AccessApi, string>,
  accessWhy: 'Gefragt schon beim Laden, bevor jemand etwas anklickt: Der Besucher weiß dann nicht, wozu die Seite das will. Firefox zeigt die Frage nach Benachrichtigungen ohne Klick gar nicht erst an.',
  accessWorker: 'Ein Service Worker bleibt im Browser und kann auch nach dem Besuch laufen, etwa für Push-Nachrichten oder damit die Seite offline geht.',
  mobileOk: 'in Ordnung',
  mobileValue: (n: number) => plural(n, 'Hinweis', 'Hinweise'),
  mobileViewport: 'Kein Viewport für Smartphones (width=device-width)',
  mobileNoViewport: 'kein <meta name="viewport">',
  mobileOverflow: (page: number, window: number) => `Die Seite ist ${page} Pixel breit, das Fenster ${window}: Besucher müssen quer scrollen`,
  mobileWhy: {
    viewport: 'Ohne width=device-width legen Smartphones die Seite 980 Pixel breit an und verkleinern sie; der Text wird winzig. Üblich ist <meta name="viewport" content="width=device-width, initial-scale=1">.',
    overflow: 'Meist ragt ein Bild, eine Tabelle oder ein Element mit fester Breite über den Rand.',
  } satisfies Record<MobileProblem, string>,
  mobileHint: 'Auf dem Handy prüft spurlos das mit --mobile; manche Seiten laden dort auch andere Tracker und Cookie-Banner.',
  a11yOk: 'Grundlagen in Ordnung',
  a11yValue: (n: number) => plural(n, 'Grundlage fehlt', 'Grundlagen fehlen'),
  a11yLang: 'Die Seite nennt ihre Sprache nicht (lang am <html>)',
  a11yImages: (n: number) => `${plural(n, 'Bild', 'Bilder')} ohne alt-Text`,
  a11yFields: (n: number) => `${plural(n, 'Formularfeld', 'Formularfelder')} ohne Beschriftung`,
  a11yZoom: 'Der Viewport verhindert das Vergrößern',
  a11yStatement: 'Erklärung zur Barrierefreiheit',
  a11yWhy: {
    lang: 'Ohne lang lesen Screenreader den Text womöglich mit der Aussprache einer anderen Sprache vor.',
    images: 'Ohne alt lesen Screenreader den Dateinamen vor. Bilder, die nur schmücken, bekommen alt="".',
    fields: 'Ohne <label>, aria-label oder title sagen Screenreader nicht, was in ein Feld gehört; ein placeholder ersetzt keine Beschriftung.',
    zoom: 'Mit user-scalable=no oder maximum-scale unter 2 lässt sich die Seite auf dem Handy nicht auf das Doppelte vergrößern.',
  } satisfies Record<AccessibilityProblem, string>,
  a11yNoStatement: 'Keine Erklärung zur Barrierefreiheit verlinkt.',
  a11yScope: 'Das sind nur Grundlagen, die sich ohne Klick prüfen lassen. Ob die Seite barrierefrei ist, sagt das nicht; dafür braucht es Werkzeuge wie axe und Menschen, die sie mit Screenreader und Tastatur bedienen.',
  cookiesNecessary: 'Nur bekannte Einträge, wie sie Frameworks und Proxys für den Betrieb setzen.',

  legal: (level: Level): string => ({ green: 'beide verlinkt und erreichbar', yellow: 'beide verlinkt, nicht alles prüfbar', red: 'nicht vollständig' })[level],
  policyUnread: 'nicht gelesen',
  policyUnreadWhy: 'Die Datenschutzerklärung ließ sich nicht als Text lesen: kein Link, nicht erreichbar, ein PDF oder eine Seite, die ihren Text erst per JavaScript lädt.',
  policyNothing: 'keine fremden Dienste zu nennen',
  policyAllNamed: 'nennt alle gefundenen Dienste',
  policyMissing: (n: number) => `${plural(n, 'Dienst', 'Dienste')} nicht im Text`,
  policyNamed: 'im Text genannt',
  policyNotNamed: 'im Text nicht gefunden',
  policyHow: 'spurlos sucht im Text der Datenschutzerklärung nur nach den Namen der Dienste, die vor dem ersten Klick laden. Ob sie dort richtig beschrieben sind, sagt das nicht; ein Dienst kann auch unter einem anderen Namen stehen, etwa dem seines Anbieters.',
  legalName: { impressum: 'Impressum', datenschutz: 'Datenschutzerklärung' } satisfies Record<LegalKind, string>,
  legalNoLink: 'kein Link auf der Seite gefunden',
  legalNotChecked: 'nicht geprüft',
  legalUnreachable: (error: string) => `nicht erreichbar (${error})`,
  noResponse: 'keine Antwort',
  step: { browser: 'Browser starten', load: 'Seite laden', move: 'Maus bewegen und scrollen', legal: 'Impressum, Datenschutz und http:// aufrufen' } satisfies Record<Step, string>,
  noSandbox: 'Hinweis: Chromium lief ohne Sandbox, weil das System keine erlaubt. Prüfe fremde Seiten dann am besten im Docker-Image.',
  legalOk: 'erreichbar',
  legalStatus: (status: number) => `antwortet mit Status ${status}`,
  legalTimeout: 'keine Antwort nach 15 Sekunden',
  legalBlocked: ', oft wegen eines Bot-Schutzes; ob Besucher sie öffnen können, ließ sich nicht prüfen',

  https: { green: 'in Ordnung', yellow: 'mit Hinweisen', red: 'mit Mängeln' } satisfies Record<Level, string>,
  noHttps: 'Die Seite wird ohne HTTPS ausgeliefert. Alles, was Besucher eingeben, geht unverschlüsselt durchs Netz.',
  certExpired: 'Das Zertifikat ist abgelaufen.',
  certDays: (n: number) => `Zertifikat gültig für noch ${plural(n, 'Tag', 'Tage')}.`,
  certRenew: ' Prüfe, ob es automatisch erneuert wird.',
  http: {
    redirects: 'http:// leitet auf https:// weiter.',
    'no-redirect': 'http:// liefert die Seite ohne Weiterleitung auf https:// aus.',
    unreachable: 'Über http:// antwortet nichts. Browser versuchen meist zuerst https, alte Links auf http:// laufen aber ins Leere.',
    refused: 'http:// antwortet mit einem Fehler, oft wegen eines Bot-Schutzes. Ob es auf https:// weiterleitet, ließ sich nicht prüfen.',
  } satisfies Record<HttpRedirect, string>,
  noHsts: 'Kein HSTS-Header (Strict-Transport-Security): Browser merken sich nicht, dass sie nur https nutzen sollen.',
  hstsExample: 'etwa Strict-Transport-Security: max-age=31536000',

  headersOk: 'alle gesetzt',
  headersMissing: (n: number, total: number) => `${n} von ${total} fehlen`,
  headerMissing: (h: string) => `${h} fehlt`,
  headerExample: {
    'Content-Security-Policy': 'erst als Content-Security-Policy-Report-Only ausprobieren',
    'X-Frame-Options': 'etwa SAMEORIGIN, oder frame-ancestors in der CSP',
    'X-Content-Type-Options': 'Wert: nosniff',
    'Referrer-Policy': 'etwa strict-origin-when-cross-origin',
    'Permissions-Policy': 'etwa camera=(), microphone=(), geolocation=()',
  } satisfies Record<string, string>,
  cspWeakValue: 'CSP mit Lücken',
  cspWeak: (w: string) => (w === 'no-script-src' ? 'Content-Security-Policy regelt keine Skripte (weder script-src noch default-src)' : `Content-Security-Policy erlaubt ${w}`),
  cspWeakNote: "Mit 'unsafe-inline', 'unsafe-eval' oder Quellen wie * und https: hält die CSP eingeschleuste Skripte kaum auf. Nonces oder Hashes lassen nur die eigenen Skripte zu.",

  resourcesNone: 'in Ordnung',
  resource: {
    insecure: 'über http auf einer https-Seite',
    'no-integrity': 'von einem fremden Server, ohne integrity',
  } satisfies Record<ResourceFinding['problem'], string>,
  resourcesInsecure: 'Skripte, Stylesheets und Frames über http blockiert der Browser auf einer https-Seite, Bilder und Videos lädt er über https oder gar nicht.',
  resourcesIntegrity:
    'Ohne integrity-Attribut kann der fremde Server die Datei jederzeit austauschen, und die Seite führt aus, was er liefert. Bei Dateien, die der Anbieter laufend ändert, etwa einem Tag Manager, geht das nicht; dann hilft nur, sie selbst auszuliefern.',

  formsNone: 'keine auf der Seite',
  form: {
    unencrypted: 'sendet unverschlüsselt über http',
    'third-party': 'sendet an einen fremden Server',
    ok: 'sendet verschlüsselt an die eigene Seite',
  } satisfies Record<NonNullable<FormFinding['problem']> | 'ok', string>,
}

export type Messages = typeof de
export default de
