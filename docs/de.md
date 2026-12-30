# Humanoit auf Deutsch

Der Editor startet auf Englisch. Öffne **Einstellungen → Allgemein → Editor** (Settings → General → Editor), wähle unter **Language** den Eintrag **Deutsch** und klicke auf **Save**. Die Oberfläche wechselt sofort, ohne das Projekt neu zu laden. Der Browser merkt sich die Auswahl. Mit **Cancel** verwirfst du die Änderung.

## Lokal starten

Du brauchst Node.js 22.12 oder neuer. Lege zuerst nach der [Browser-Vorschau](packages.md#browser-preview) ein privates Ressourcenverzeichnis an und setze in `.env.local` im Repository-Stamm `HUMANOIT_PREVIEW_HOME` auf den absoluten Pfad dieses Verzeichnisses. Private Ressourcen gehören außerhalb des Checkouts. Danach im Repository-Stamm:

```sh
npm ci
npm run dev
```

Öffne den [lokalen Editor](http://localhost:5848/) in Chrome oder Edge auf dem Desktop und klicke auf **New Project**. Beim ersten Besuch lädt der Browser etwa 83 MB Charakterdaten. Die Browser-Vorschau braucht kein Companion. Lokale Werkzeuge wie die Stoffsimulation brauchen eine eigene [Companion-Einrichtung](companion.md#optional-models-and-solvers).

## Schnell ausprobieren

1. Suche unter **Körper → Parameter** nach „Größe“ oder „Height“ und klicke auf den Wert, um ein Ziel zu setzen. Ist die Größe fixiert, kannst du andere Maße weiter ändern.
2. Probiere unter **Gesicht → Ausdruck** ein Lächeln. Mit **F** passt sich die ganze Figur an die Ansicht an.
3. Wähle unter **Einstellungen → Allgemein → Editor** die Maßeinheit. Speichere das bearbeitbare Projekt vor dem Export.

Die Übersetzung deckt die üblichen Panels, Hinweise, Einstellungen und Exportoptionen ab. Die eigenständige Companion-Freigabeseite, einige Fachwerkzeuge, Hinweise Dritter und Fehlermeldungen bleiben auf Englisch. Maßgeblich ist der Originaltext der Lizenzen.

## Übersetzung beitragen

Die Oberflächenbegriffe stehen in [de.json](../src/app/i18n/de.json). Dynamische Texte mit Zahlen setzt [de.js](../src/app/i18n/de.js) über Regeln zusammen, [engine.js](../src/app/i18n/engine.js) setzt nur die aktive Sprache um. Eine weitere Sprache: `de.js` oder `zh-CN.js` kopieren und übersetzen, dann in [locales.js](../src/app/i18n/locales.js) eine Zeile ergänzen. Die Sprachliste in den Einstellungen zeigt den Eintrag automatisch. Bei neuen sichtbaren Texten bleiben Programmkennungen, Tastenkürzel, Einheiten und Dateiendungen erhalten. Elemente mit Projektnamen oder anderem Rohinhalt können `translate="no"` tragen.

`npm run test:public` prüft die Begriffe. Nach der Installation von Chrome auf dem Desktop prüfen `npm run build:web` und `node scripts/qa/editor-locale.mjs` Sprachwechsel, gespeicherte Auswahl und dynamische Steuerelemente.
