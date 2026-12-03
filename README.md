# ChordPro till PDF

Ett portabelt TypeScript-verktyg som gör utskriftsklara, svartvita ackordblad i A4 från ChordPro-text. Samma parser, layout och PDF-motor används av kommandoradsverktyget och av den statiska webbsidan som kan publiceras på GitHub Pages.

## Krav

- Node.js 20 eller senare
- npm

## Installera och köra lokalt

```sh
npm ci
npm run dev
```

Öppna adressen som Vite visar. Välj en `.cho`, `.chopro`, `.chordpro`, `.pro` eller `.txt`-fil, eller öppna **Klistra in / redigera** och skriv ChordPro-texten där. Förhandsvisningen visar samma sid- och kolumnindelning som PDF:en. Redigeraren ändrar bara texten i webbläsaren – filen på datorn påverkas inte. Förhandsvisningen ritas om när redigeringsfönstret stängs (**Använd**, krysset eller Esc); **Avbryt** kastar ändringarna. Fel visas samlat med radnummer och PDF skapas endast när texten är giltig.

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

## Publicera på GitHub Pages

1. Lägg repot på GitHub.
2. Öppna **Settings → Pages** och välj **GitHub Actions** som källa.
3. Pusha till `main`. Workflowen i `.github/workflows/pages.yml` kör testerna, bygger sidan och publicerar `dist/`.

Vite sätter automatiskt rätt basväg för projektets GitHub Pages-adress. För ett användar- eller organisationsrepo (`*.github.io`) används roten.

## Projektstruktur

```text
src/engine.ts   parser, layoutberäkning och PDF-rendering (delas av CLI och webb)
src/cli.ts      kommandoradsverktyget
src/web.ts      webbsidans gränssnitt
src/preview.ts  förhandsvisning av sidor och kolumner i webbläsaren
src/style.css   webbens stilar
tests/          parser-, layout- och PDF-tester (vitest)
```
