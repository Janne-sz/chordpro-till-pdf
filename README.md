# ChordPro till PDF

Ett portabelt TypeScript-verktyg som gör utskriftsklara, svartvita ackordblad i A4 från ChordPro-text. Samma parser, layout och PDF-motor används av kommandoradsverktyget och av webbsidan. Den publicerade sajten har också ett personligt arkiv där du kan spara, hitta och radera dina låtar.

## Krav

- Node.js 20 eller senare
- npm

## Installera och köra lokalt

```sh
npm ci
npm run dev
```

Öppna adressen som Vite visar. Välj en `.cho`, `.chopro`, `.chordpro`, `.pro` eller `.txt`-fil, eller öppna **Klistra in / redigera** och skriv ChordPro-texten där. Förhandsvisningen visar samma sid- och kolumnindelning som PDF:en. Redigeraren ändrar bara texten i webbläsaren – filen på datorn påverkas inte. Förhandsvisningen ritas om när redigeringsfönstret stängs (**Använd**, krysset eller Esc); **Avbryt** kastar ändringarna. Fel visas samlat med radnummer och PDF skapas endast när texten är giltig.

Arkivet kräver Workern och en D1-databas. Bygg och starta den i stället för Vite:

```sh
npm run build
npm run dev:worker
```

Öppna `http://localhost:8787`. Wrangler skapar en lokal D1-databas i `.wrangler/` och använder utvecklingsklienten för Sign in with Freebuff (värdena i `wrangler.jsonc`). Den lokala servern körs av `workerd`, som kan blockeras av programkontroll på vissa datorer; då fungerar bara den publicerade sajten.

## Kontroller

```sh
npm run check   # TypeScript
npm test        # parser, layout och PDF
npm run build   # typkontroll + produktionsbygge till dist/
```

## Kommandorad

```sh
npm run cli -- exempel.cho
npm run cli -- exempel.cho utskrift.pdf
```

CLI:t skriver ut alla fel med radnummer, avslutar med statuskod 1 och skapar ingen PDF om texten är ogiltig. Vid lyckad körning anges sidantal och kolumnval.

## Format i v1

Titel krävs: `{title: Titel}` (alias `{t: ...}`). Artist anges med `{artist: Namn}` eller `{st: Namn}`, som många ChordPro-filer använder; om båda finns gäller `{artist: ...}`. Tempo `{tempo: 120}` eller `{bpm: 120}` är valfritt.

Ackord anges i hakparenteser och placeras ovanför den stavelse där de står:

```text
{title: Visa vid midsommartid}
{artist: Trad.}
{tempo: 92}

{comment: Vers}
[G]Nu är det [D]sommar och [Em]solen den [C]ler
```

Sektionsnamn kan anges med `{comment: Vers}` eller med markörer som `{start_of_verse}`/`{sov}`, `{start_of_chorus}`/`{soc}`, `{start_of_bridge}`, `{start_of_tab}` och motsvarande `end_of_*`. Alla `{start_of_…}`/`{end_of_…}` accepteras, även egna typer som `{start_of_outro}`; understreck blir mellanslag, så `{start_of_pre_chorus}` får namnet `Pre chorus`. Vers-, refräng- och bryggrubriker skrivs inte ut; mellan sektionerna blir det i stället lite större radavstånd. Om en sektion bara innehåller ackord, alltså är instrumental, skrivs dess namn ut, till exempel `Outro` från `{start_of_outro}`. Tomma rader direkt efter en sådan rubrik hoppas över.

Ackord som accepteras är exempelvis `C`, `Am`, `F#m7b5`, `G7sus4`, `Bb/D`, `Cadd9`, `(C)` och `N.C.`. Direktiv som varken är kända eller en `start_of_`/`end_of_`-markör, ogiltiga ackord, trasiga hakparenteser och omatchade sektionsmarkörer rapporteras som fel med radnummer. Kommentarsrader som börjar med `#` ignoreras och flera låtar i samma fil stöds inte.

## Layout

- Brödtexten sätts i Helvetica 10 pt och ackorden i Courier Bold 8,5 pt. Titeln är Helvetica Bold 20 pt.
- Artist och BPM står i versaler, något grå, högerställt på samma stödlinje som titeln.
- Titelavståndet minskas automatiskt med cirka 4 mm när det gör att låten får färre sidor eller går från två kolumner till en kolumn på en sida. Annars behålls det vanliga avståndet.
- Alla textrader har 21 pt radavstånd, även rader som saknar ackord. Ackordet är lyft ca 1 mm så att det blir luft mellan ackordet och radens höga bokstäver.
- En rad som bara innehåller ackord är 12 pt hög och alla ackord skrivs ut. Långa ackordrader delas i flera rader.
- Efter sista textraden eller ackordet reserveras inget tomt utrymme, så en låt som precis får plats stannar i en kolumn.
- En kolumn används när låten ryms på en sida.
- Längre låtar läggs i två kolumner som läses nedåt i vänster kolumn och fortsätter högst upp i höger kolumn. Layouten väljer det alternativ som ger färre sidor.
- När två kolumner används flyttas en hel låtdel (vers, refräng) hellre till nästa kolumn än att delas mitt i. Om flytten skulle ge en extra sida bryts låtdelen i stället.
- Text som är bredare än kolumnen delas på ordgräns (eller hårt vid behov) och fortsätter på nästa rad. En rad kan därför fortsätta över kolumn- och sidgränser.
- Titeln skrivs en gång på första sidan. Följande sidor får en mindre sidhuvudrad och sidnummer.
- Tecken som standardtypsnitten inte kan skriva (till exempel emoji) ersätts med `?`.

## Arkiv på servern

Den publicerade sajten har ett personligt arkiv:

- **Logga in med Freebuff** högst upp. Inloggningen sköts av `@freebuff/auth` (OIDC) och kräver inga hemligheter i projektet.
- **Spara i arkivet** sparar den redigerade ChordPro-texten på servern. Knappen aktiveras när texten är giltig och statusraden visar titeln från `{title: ...}`.
- **Arkiv** listar sparade låtar sorterat på senast ändrad, med sökning på titel och artist. Där kan du öppna en låt i editorn eller radera den.
- **Ladda ner allt som JSON** exporterar alla egna låtar, så arkivet inte blir inlåst.

Varje låt tillhör den inloggade användaren (`user.sub`); ingen annan kan läsa eller ändra den. Servern validerar texten med samma parser som webbläsaren och avvisar ogiltig ChordPro. Bara texten sparas – inga PDF:er – och gränsen är 200 000 tecken per låt. Förhandsvisning och PDF skapas fortfarande helt i webbläsaren. Ingenting sparas automatiskt: texten lämnar datorn först när du väljer **Spara i arkivet**.

API:t bakom arkivet:

| Metod | Sökväg | Beskrivning |
| --- | --- | --- |
| GET | `/api/songs` | Lista utan fulltext |
| GET | `/api/songs/:id` | En låt med text |
| PUT | `/api/songs/:id` | Skapa eller uppdatera (`{ "source": "..." }`) |
| DELETE | `/api/songs/:id` | Radera |
| GET | `/api/export` | Alla egna låtar som JSON |

Alla rutter kräver inloggning (401 annars), ändringar kräver samma origin (403 annars) och svaren är `private, no-store`. Tabellen `songs` skapas av Workern vid första anropet.

## Publicera

Sajten med arkiv publiceras på Freebuff Sites från den här datorn:

```sh
npm run build:site
```

Skriptet bygger den statiska appen till `dist/`, kopierar den till `work/site/public/` och paketerar `src/worker.ts` (inklusive `@freebuff/auth`) till `work/site/worker.js`. Därefter publiceras `work/site/manifest.json` med Sites-verktyget. `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` och `APP_ORIGIN` injiceras av Freebuff Sites vid deploy och får inte kopieras från `wrangler.jsonc`, som bara gäller lokalt.

GitHub Pages har kvar den statiska varianten utan arkiv. Workflowen i `.github/workflows/pages.yml` kör testerna och bygget vid push, men publicerar bara när den startas manuellt med **Run workflow**.

Vite sätter automatiskt rätt basväg för projektets GitHub Pages-adress. För ett användar- eller organisationsrepo (`*.github.io`) används roten.

## Projektstruktur

```text
src/parser.ts   ChordPro-parsern (delas av webb, Worker och CLI)
src/engine.ts   layoutberäkning och PDF-rendering
src/cli.ts      kommandoradsverktyget
src/web.ts      webbsidans gränssnitt, arkiv och inloggning
src/preview.ts  förhandsvisning av sidor och kolumner i webbläsaren
src/archive.ts  arkivets lagring, D1-adapter och API
src/worker.ts   Worker-entry: /api/*, /auth/freebuff/* och statiska filer
src/style.css   webbens stilar
scripts/        byggskript för Freebuff Sites
wrangler.jsonc  lokal Worker, D1 och utvecklingsinloggning
tests/          parser-, layout-, PDF- och arkivtester (vitest)
```
